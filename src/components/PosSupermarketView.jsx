import React, { useState, useMemo, useEffect } from 'react';
import {
  Barcode,
  Plus,
  Minus,
  Trash2,
  ShoppingCart,
  CreditCard,
  CheckCircle2,
  User,
  Lock,
  Coins,
  Scale,
} from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';

const FOREIGN_METHODS = new Set([
  'USD_EFECTIVO',
  'ZELLE',
  'CRIPTO',
  'EUR_EFECTIVO',
  'PAYPAL',
  'BINANCE_USDT',
]);

/**
 * Decodificador de Etiquetas de Balanza Electrónica de Supermercado (Estándar EAN-13: Prefijos 20, 21 y 22)
 * - 20 / 21 + PPPPP (5 dígitos PLU) + WWWWW (5 dígitos peso en gramos, ej. 01375 = 1.375 Kg) + C (dígito control)
 * - 22 + PPPPP (5 dígitos PLU) + $$$$$ (5 dígitos precio total en centavos USD) + C
 */
function parseSupermarketScaleBarcode(rawCode, products) {
  const digits = String(rawCode || '').trim();
  if (!/^(20|21|22)\d{11}$/.test(digits)) return null;

  const prefix = digits.slice(0, 2);
  const plu = digits.slice(2, 7);
  const valueDigits = Number(digits.slice(7, 12));

  const matchedProduct = products.find((p) => {
    const prodDigits = String(p.code || '').replace(/\D/g, '');
    return p.plu === plu || prodDigits.endsWith(plu);
  });

  if (!matchedProduct) {
    return {
      matched: false,
      error: `Etiqueta de balanza detectada (PLU ${plu}), pero ningún producto tiene ese código PLU.`,
    };
  }

  let quantityKg = 0;
  if (prefix === '20' || prefix === '21') {
    quantityKg = Math.round((valueDigits / 1000) * 1000) / 1000;
  } else if (prefix === '22') {
    const totalUsd = valueDigits / 100;
    quantityKg =
      matchedProduct.priceUsd > 0
        ? Math.round((totalUsd / matchedProduct.priceUsd) * 1000) / 1000
        : 1;
  }

  return {
    matched: true,
    product: matchedProduct,
    quantityKg: quantityKg > 0 ? quantityKg : 0.1,
    plu,
  };
}

export default function PosSupermarketView({
  tenant,
  currentUser,
  products,
  customers,
  bcvRate,
  paymentMethods,
  onDocumentEmitted,
}) {
  const lockedBranchId =
    currentUser?.role === 'CASHIER' && currentUser?.assignedBranchId
      ? currentUser.assignedBranchId
      : '';

  const [barcodeInput, setBarcodeInput] = useState('');
  const [scaleNotice, setScaleNotice] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('TODAS');
  const [cart, setCart] = useState([]);
  const [branchId, setBranchId] = useState(
    lockedBranchId || tenant.branches?.[0]?.id || ''
  );

  useEffect(() => {
    setBranchId(lockedBranchId || tenant.branches?.[0]?.id || '');
  }, [lockedBranchId, tenant.id, tenant.branches]);

  const [buyer, setBuyer] = useState({
    docType: 'CEDULA',
    docNumber: 'V-18456789',
    name: 'Consumidor Final',
    address: '',
    phone: '',
    email: '',
  });

  const [payments, setPayments] = useState([
    { method: 'PAGO_MOVIL', amountUsd: 0, reference: '' },
  ]);
  const [autoFillPayment, setAutoFillPayment] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category || 'General'));
    return ['TODAS', ...Array.from(set)];
  }, [products]);

  const weightedProducts = useMemo(
    () => products.filter((p) => p.unit === 'KG' && Number(p.stock) > 0),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = barcodeInput.trim().toLowerCase();
    // Si está escribiendo un código EAN-13 de balanza (20...), no ocultar el grid
    if (/^(20|21|22)\d{5,}$/.test(q)) return products;
    return products.filter((p) => {
      const catOk = categoryFilter === 'TODAS' || p.category === categoryFilter;
      const queryOk =
        !q ||
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.plu && p.plu.includes(q));
      return catOk && queryOk;
    });
  }, [products, categoryFilter, barcodeInput]);

  const addToCart = (product, customQty = null) => {
    setError('');
    const maxStock = Number(product.stock || 0);
    if (maxStock <= 0) {
      setError(`"${product.name}" está agotado (Stock: 0).`);
      return;
    }

    const step =
      customQty !== null ? Number(customQty) : product.unit === 'KG' ? 0.5 : 1;

    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        const nextQty = Math.round((existing.quantity + step) * 1000) / 1000;
        if (nextQty > maxStock) {
          setError(
            `Stock máximo disponible para "${product.name}": ${maxStock} ${product.unit}.`
          );
          return prev;
        }
        return prev.map((i) =>
          i.productId === product.id ? { ...i, quantity: nextQty } : i
        );
      }
      if (step > maxStock) {
        setError(
          `Peso/cantidad (${step} ${product.unit}) supera el stock disponible (${maxStock}).`
        );
        return prev;
      }
      return [
        ...prev,
        {
          productId: product.id,
          code: product.code,
          name: product.name,
          unit: product.unit,
          unitPriceUsd: product.priceUsd,
          ivaRate: product.ivaRate,
          maxStock,
          quantity: step,
        },
      ];
    });
  };

  const processBarcodeScan = (codeStr) => {
    const q = String(codeStr || '').trim();
    if (!q) return;
    setScaleNotice('');

    // 1) Probar si es etiqueta EAN-13 de Balanza de Supermercado (20PPPPPWWWWWC)
    const scaleParsed = parseSupermarketScaleBarcode(q, products);
    if (scaleParsed) {
      if (!scaleParsed.matched) {
        setError(scaleParsed.error);
        return;
      }
      addToCart(scaleParsed.product, scaleParsed.quantityKg);
      setScaleNotice(
        `Balanza EAN-13 leída: ${scaleParsed.product.name} — ${scaleParsed.quantityKg.toFixed(
          3
        )} Kg (${fmtUsd(scaleParsed.quantityKg * scaleParsed.product.priceUsd)})`
      );
      setBarcodeInput('');
      return;
    }

    // 2) Código de barras estándar o búsqueda rápida
    const exact =
      products.find((p) => p.code.toLowerCase() === q.toLowerCase()) ||
      filteredProducts[0];
    if (exact) {
      addToCart(exact);
      setBarcodeInput('');
    }
  };

  const handleBarcodeKeyDown = (e) => {
    if (e.key === 'Enter' && barcodeInput.trim()) {
      e.preventDefault();
      processBarcodeScan(barcodeInput);
    }
  };

  const handleSimulateScaleScan = (prod) => {
    const plu =
      prod.plu ||
      String(prod.code || '')
        .replace(/\D/g, '')
        .slice(-5)
        .padStart(5, '0');
    // Simula un paquete pesado en charcutería/carnicería de 1.375 Kg (01375 gramos)
    const sampleBarcode = `20${plu}013758`;
    processBarcodeScan(sampleBarcode);
  };

  const updateQty = (productId, qty) => {
    setError('');
    const val = Number(qty);
    if (!Number.isFinite(val) || val <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) => {
        if (i.productId !== productId) return i;
        if (i.maxStock !== undefined && val > i.maxStock) {
          setError(`Solo hay ${i.maxStock} ${i.unit} disponibles de "${i.name}".`);
          return { ...i, quantity: i.maxStock };
        }
        return { ...i, quantity: val };
      })
    );
  };

  const totals = useMemo(() => {
    const isFormal = tenant.taxCondition === 'FORMAL';
    let exento = 0;
    let base16 = 0;
    let base8 = 0;
    for (const item of cart) {
      const sub = Math.round(item.quantity * item.unitPriceUsd * 100) / 100;
      const rate = isFormal ? 0 : Number(item.ivaRate);
      if (rate === 16) base16 += sub;
      else if (rate === 8) base8 += sub;
      else exento += sub;
    }
    const iva16 = Math.round(base16 * 0.16 * 100) / 100;
    const iva8 = Math.round(base8 * 0.08 * 100) / 100;
    const totalBeforeIgtf =
      Math.round((exento + base16 + base8 + iva16 + iva8) * 100) / 100;

    const firstIsForeign = FOREIGN_METHODS.has(payments[0]?.method);
    const autoExactAmount =
      firstIsForeign && tenant.igtfEnabled && !isFormal
        ? Math.round(totalBeforeIgtf * 1.03 * 100) / 100
        : totalBeforeIgtf;

    const effectivePayments = autoFillPayment
      ? [{ ...payments[0], amountUsd: autoExactAmount }]
      : payments;

    let foreignUsd = 0;
    let localUsd = 0;
    for (const p of effectivePayments) {
      const amt = Number(p.amountUsd || 0);
      if (amt <= 0) continue;
      if (FOREIGN_METHODS.has(p.method)) {
        foreignUsd += amt;
      } else {
        localUsd += amt;
      }
    }

    const igtfBase =
      tenant.igtfEnabled && !isFormal && foreignUsd > 0
        ? Math.min(foreignUsd, totalBeforeIgtf)
        : 0;
    const igtf = Math.round(igtfBase * 0.03 * 100) / 100;
    const grandTotal = Math.round((totalBeforeIgtf + igtf) * 100) / 100;
    const totalPaid = Math.round((foreignUsd + localUsd) * 100) / 100;

    const shortfall =
      totalPaid + 0.01 < grandTotal
        ? Math.round((grandTotal - totalPaid) * 100) / 100
        : 0;
    const change =
      totalPaid > grandTotal
        ? Math.round((totalPaid - grandTotal) * 100) / 100
        : 0;

    return {
      exento,
      base16,
      base8,
      totalIva: Math.round((iva16 + iva8) * 100) / 100,
      totalBeforeIgtf,
      igtf,
      grandTotal,
      totalPaid,
      shortfall,
      change,
      autoExactAmount,
      effectivePayments,
    };
  }, [cart, payments, autoFillPayment, tenant]);

  const handleSelectCustomer = (customerId) => {
    const c = customers.find((x) => x.id === customerId);
    if (!c) return;
    setBuyer({
      docType: c.docType,
      docNumber: c.docNumber,
      name: c.name,
      address: c.address || '',
      phone: c.phone || '',
      email: c.email || '',
    });
  };

  const handleQuickBillTender = (usdBill) => {
    setAutoFillPayment(false);
    setPayments([{ method: 'USD_EFECTIVO', amountUsd: usdBill, reference: 'Billete USD' }]);
  };

  const handleEmitPosInvoice = async () => {
    if (cart.length === 0) {
      setError('Agrega al menos un producto al carrito.');
      return;
    }
    if (totals.shortfall > 0.01) {
      setError(
        `El pago registrado no cubre el total. Faltan ${fmtUsd(
          totals.shortfall
        )} (${fmtBs(totals.shortfall * bcvRate)}).`
      );
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const doc = await api.emitDocument(tenant.id, {
        type: 'FACTURA',
        channel: 'POS_CAJA',
        branchId: lockedBranchId || branchId || tenant.branches?.[0]?.id,
        bcvRate,
        buyer,
        items: cart,
        payments: totals.effectivePayments,
      });
      setCart([]);
      setScaleNotice('');
      setPayments([{ method: 'PAGO_MOVIL', amountUsd: 0, reference: '' }]);
      setAutoFillPayment(true);
      onDocumentEmitted(doc);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const lockedBranchObj = lockedBranchId
    ? (tenant.branches || []).find((b) => b.id === lockedBranchId)
    : null;

  return (
    <div className="pos-layout">
      {/* Izquierda: Escáner, Balanza EAN-13 y Catálogo */}
      <div className="card">
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Barcode size={18} /> Caja Rápida / Supermercado (POS + Balanza EAN-13)
          </span>
          {lockedBranchObj ? (
            <span className="badge badge-blue" style={{ padding: '5px 10px' }}>
              <Lock size={11} /> Caja Fija: {lockedBranchObj.name} (
              {lockedBranchObj.series})
            </span>
          ) : (
            <select
              className="select"
              style={{ width: 'auto', fontSize: 12 }}
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
              {(tenant.branches || []).map((br) => (
                <option key={br.id} value={br.id}>
                  {br.name} ({br.series})
                </option>
              ))}
            </select>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input
            className="input"
            placeholder="Escanea código normal o etiqueta de balanza (20PPPPPWWWWWC) + Enter..."
            value={barcodeInput}
            onChange={(e) => setBarcodeInput(e.target.value)}
            onKeyDown={handleBarcodeKeyDown}
            autoFocus
          />
        </div>

        {/* Botones de prueba rápida de etiquetas de balanza para productos por KG */}
        {weightedProducts.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flexWrap: 'wrap',
              marginBottom: 10,
              fontSize: 11.5,
              color: '#475569',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
              <Scale size={13} color="#2563eb" /> Simular Etiqueta Balanza (1.375 Kg):
            </span>
            {weightedProducts.slice(0, 2).map((wp) => (
              <button
                key={wp.id}
                type="button"
                className="btn btn-outline btn-sm"
                style={{ padding: '2px 8px', fontSize: 11 }}
                onClick={() => handleSimulateScaleScan(wp)}
              >
                {wp.name} (PLU {wp.plu || '00020'})
              </button>
            ))}
          </div>
        )}

        {scaleNotice && (
          <div className="alert alert-success" style={{ padding: '7px 12px', fontSize: 12 }}>
            <span>
              <Scale size={14} style={{ verticalAlign: 'middle' }} /> {scaleNotice}
            </span>
          </div>
        )}

        <div className="tabs">
          {categories.map((cat) => (
            <button
              key={cat}
              className={`tab-btn ${categoryFilter === cat ? 'active' : ''}`}
              onClick={() => setCategoryFilter(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="product-grid">
          {filteredProducts.map((p) => {
            const outOfStock = Number(p.stock || 0) <= 0;
            return (
              <button
                key={p.id}
                className="product-tile"
                disabled={outOfStock}
                onClick={() => addToCart(p)}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span className="p-code">
                    {p.code}
                    {p.unit === 'KG' && p.plu ? ` · PLU ${p.plu}` : ''}
                  </span>
                  {outOfStock ? (
                    <span className="badge badge-rose">AGOTADO</span>
                  ) : (
                    <span
                      className={`badge ${
                        p.ivaRate === 0
                          ? 'badge-green'
                          : p.ivaRate === 8
                          ? 'badge-amber'
                          : 'badge-blue'
                      }`}
                    >
                      {tenant.taxCondition === 'FORMAL' || p.ivaRate === 0
                        ? 'Exento (E)'
                        : `IVA ${p.ivaRate}%`}
                    </span>
                  )}
                </div>
                <div className="p-name">{p.name}</div>
                <div className="p-price">
                  {fmtUsd(p.priceUsd)}{' '}
                  <span style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>
                    / {p.unit}
                  </span>
                </div>
                <div className="p-bs">
                  {fmtBs(p.priceUsd * bcvRate)} · Stock: {p.stock}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Derecha: Carrito, Vuelto y Pago */}
      <div className="card">
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShoppingCart size={18} /> Carrito de Caja ({cart.length})
          </span>
          {cart.length > 0 && (
            <button
              className="btn btn-outline btn-sm"
              onClick={() => {
                setCart([]);
                setScaleNotice('');
                setAutoFillPayment(true);
              }}
            >
              Limpiar
            </button>
          )}
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {/* Comprador */}
        <div
          style={{
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: 10,
            padding: 10,
            marginBottom: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 8,
            }}
          >
            <strong
              style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}
            >
              <User size={14} /> Datos del Comprador
            </strong>
            <select
              className="select"
              style={{ width: 'auto', fontSize: 11.5, padding: '4px 8px' }}
              defaultValue=""
              onChange={(e) => handleSelectCustomer(e.target.value)}
            >
              <option value="">Cargar cliente guardado...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.docNumber} — {c.name}
                </option>
              ))}
            </select>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '105px 1fr',
              gap: 6,
              marginBottom: 6,
            }}
          >
            <select
              className="select"
              value={buyer.docType}
              onChange={(e) => setBuyer({ ...buyer, docType: e.target.value })}
            >
              <option value="CEDULA">Cédula</option>
              <option value="RIF">RIF</option>
              <option value="PASAPORTE">Pasaporte</option>
            </select>
            <input
              className="input"
              placeholder="V-18456789 o J-12345678-9"
              value={buyer.docNumber}
              onChange={(e) => setBuyer({ ...buyer, docNumber: e.target.value })}
            />
          </div>
          <input
            className="input"
            placeholder="Nombre o Razón Social"
            value={buyer.name}
            onChange={(e) => setBuyer({ ...buyer, name: e.target.value })}
          />
          <input
            className="input"
            type="email"
            style={{ marginTop: 6 }}
            placeholder="Correo (opcional para envío automático de factura)"
            value={buyer.email}
            onChange={(e) => setBuyer({ ...buyer, email: e.target.value })}
          />
        </div>

        {/* Ítems */}
        {cart.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              padding: '24px 10px',
              color: '#64748b',
              fontSize: 13,
              border: '1px dashed #cbd5e1',
              borderRadius: 10,
              marginBottom: 12,
            }}
          >
            Escanea productos o etiquetas de balanza para comenzar a facturar.
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              marginBottom: 12,
            }}
          >
            {cart.map((item) => (
              <div
                key={item.productId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 10px',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700 }}>{item.name}</div>
                  <div style={{ fontSize: 11, color: '#64748b' }}>
                    {fmtUsd(item.unitPriceUsd)} / {item.unit} · Subt:{' '}
                    <strong>{fmtUsd(item.quantity * item.unitPriceUsd)}</strong>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() =>
                      updateQty(
                        item.productId,
                        Math.round(
                          (item.quantity - (item.unit === 'KG' ? 0.25 : 1)) * 1000
                        ) / 1000
                      )
                    }
                  >
                    <Minus size={12} />
                  </button>
                  <input
                    className="input"
                    type="number"
                    step={item.unit === 'KG' ? '0.005' : '1'}
                    style={{ width: 66, textAlign: 'center', padding: '4px 6px' }}
                    value={item.quantity}
                    onChange={(e) => updateQty(item.productId, e.target.value)}
                  />
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() =>
                      updateQty(
                        item.productId,
                        Math.round(
                          (item.quantity + (item.unit === 'KG' ? 0.25 : 1)) * 1000
                        ) / 1000
                      )
                    }
                  >
                    <Plus size={12} />
                  </button>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => updateQty(item.productId, 0)}
                  >
                    <Trash2 size={12} color="#e11d48" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pagos Mixtos + Vuelto */}
        <div
          style={{
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: 10,
            padding: 10,
            marginBottom: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 8,
              flexWrap: 'wrap',
              gap: 6,
            }}
          >
            <strong
              style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}
            >
              <CreditCard size={14} /> Forma de Pago y Vuelto
            </strong>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ padding: '3px 8px', fontSize: 11 }}
                onClick={() => {
                  setAutoFillPayment(true);
                  setPayments((prev) => [prev[0]]);
                }}
              >
                Monto Exacto
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ padding: '3px 8px', fontSize: 11 }}
                onClick={() => {
                  const currentFirst = autoFillPayment
                    ? { ...payments[0], amountUsd: totals.autoExactAmount }
                    : payments[0];
                  setAutoFillPayment(false);
                  setPayments([
                    currentFirst,
                    { method: 'USD_EFECTIVO', amountUsd: 0, reference: '' },
                  ]);
                }}
              >
                + Pago Mixto
              </button>
            </div>
          </div>

          {cart.length > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                marginBottom: 8,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: 11, color: '#64748b' }}>
                <Coins size={12} style={{ verticalAlign: 'middle' }} /> Billete USD:
              </span>
              {[5, 10, 20, 50, 100].map((bill) => (
                <button
                  key={bill}
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ padding: '2px 7px', fontSize: 11 }}
                  onClick={() => handleQuickBillTender(bill)}
                >
                  ${bill}
                </button>
              ))}
            </div>
          )}

          {payments.map((p, idx) => (
            <div
              key={idx}
              style={{
                display: 'grid',
                gridTemplateColumns:
                  payments.length > 1 ? '1.25fr 0.75fr 0.75fr auto' : '1.3fr 0.8fr 0.9fr',
                gap: 6,
                marginBottom: 6,
              }}
            >
              <select
                className="select"
                value={p.method}
                onChange={(e) => {
                  const val = e.target.value;
                  setPayments((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, method: val } : item
                    )
                  );
                }}
              >
                {Object.entries(paymentMethods || {}).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                className="input"
                type="number"
                step="0.01"
                min="0"
                placeholder="USD"
                value={
                  autoFillPayment && idx === 0
                    ? totals.autoExactAmount.toFixed(2)
                    : p.amountUsd
                }
                onChange={(e) => {
                  setAutoFillPayment(false);
                  const val = Number(e.target.value);
                  setPayments((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, amountUsd: val } : item
                    )
                  );
                }}
              />
              <input
                className="input"
                placeholder="Ref."
                value={p.reference}
                onChange={(e) => {
                  const val = e.target.value;
                  setPayments((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, reference: val } : item
                    )
                  );
                }}
              />
              {payments.length > 1 && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() =>
                    setPayments((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  <Trash2 size={12} color="#e11d48" />
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Totales */}
        <div
          style={{
            background: '#0f172a',
            color: '#f8fafc',
            borderRadius: 10,
            padding: 14,
            marginBottom: 12,
            fontSize: 13,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', opacity: 0.85 }}>
            <span>Exento (E):</span>
            <span>{fmtUsd(totals.exento)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', opacity: 0.85 }}>
            <span>Base Imponible + IVA:</span>
            <span>
              {fmtUsd(totals.base16 + totals.base8)} + {fmtUsd(totals.totalIva)}
            </span>
          </div>
          {totals.igtf > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#fcd34d' }}>
              <span>IGTF (3% divisas):</span>
              <span>{fmtUsd(totals.igtf)}</span>
            </div>
          )}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 18,
              fontWeight: 800,
              marginTop: 8,
              paddingTop: 8,
              borderTop: '1px solid rgba(255,255,255,0.15)',
            }}
          >
            <span>TOTAL A COBRAR:</span>
            <span>{fmtUsd(totals.grandTotal)}</span>
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 13.5,
              color: '#34d399',
              fontWeight: 700,
              marginTop: 2,
            }}
          >
            <span>Equivalente BCV ({bcvRate}):</span>
            <span>{fmtBs(totals.grandTotal * bcvRate)}</span>
          </div>

          {cart.length > 0 && totals.shortfall > 0 && (
            <div
              style={{
                marginTop: 8,
                padding: '6px 10px',
                borderRadius: 6,
                background: 'rgba(244, 63, 94, 0.2)',
                border: '1px solid #f43f5e',
                color: '#fecdd3',
                fontWeight: 700,
                fontSize: 12,
                display: 'flex',
                justifyContent: 'space-between',
              }}
            >
              <span>Falta por cubrir:</span>
              <span>
                {fmtUsd(totals.shortfall)} / {fmtBs(totals.shortfall * bcvRate)}
              </span>
            </div>
          )}

          {cart.length > 0 && totals.change > 0 && (
            <div
              style={{
                marginTop: 8,
                padding: '6px 10px',
                borderRadius: 6,
                background: 'rgba(16, 185, 129, 0.2)',
                border: '1px solid #10b981',
                color: '#a7f3d0',
                fontWeight: 800,
                fontSize: 12.5,
                display: 'flex',
                justifyContent: 'space-between',
              }}
            >
              <span>VUELTO A ENTREGAR:</span>
              <span>
                {fmtUsd(totals.change)} ó {fmtBs(totals.change * bcvRate)}
              </span>
            </div>
          )}
        </div>

        <button
          className="btn btn-emerald"
          style={{ width: '100%', padding: '12px 16px', fontSize: 14.5 }}
          disabled={submitting || cart.length === 0 || totals.shortfall > 0.01}
          onClick={handleEmitPosInvoice}
        >
          <CheckCircle2 size={18} />{' '}
          {submitting
            ? 'Timbrando con Imprenta Digital...'
            : 'Emitir Factura Digital PA 00093'}
        </button>
      </div>
    </div>
  );
}
