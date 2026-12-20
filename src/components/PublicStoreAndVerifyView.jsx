import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  AlertOctagon,
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  ArrowLeft,
  Store,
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
 * Vista Pública del Verificador Fiscal por Código QR (?verificar=00-00001001&rif=J-...)
 */
export function PublicVerifyView({ control, rif, onBackToApp }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .verifyPublicDocument(control, rif)
      .then(setResult)
      .catch((err) => setError(err.message));
  }, [control, rif]);

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#0f172a',
        padding: '32px 16px',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
      }}
    >
      <div className="card" style={{ maxWidth: 560, width: '100%', padding: 24 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
          }}
        >
          <strong>Verificador Fiscal PA SNAT/2026/00093</strong>
          <button className="btn btn-outline btn-sm" onClick={onBackToApp}>
            <ArrowLeft size={14} /> Ir a Plataforma
          </button>
        </div>

        {error ? (
          <div className="alert alert-error">
            <div>
              <AlertOctagon size={16} style={{ verticalAlign: 'middle' }} />{' '}
              <strong>Documento No Verificado:</strong> {error}
            </div>
          </div>
        ) : !result ? (
          <p>Consultando registro de Imprenta Digital...</p>
        ) : (
          <div>
            <div className="alert alert-success">
              <div>
                <ShieldCheck size={18} style={{ verticalAlign: 'middle' }} />{' '}
                <strong>DOCUMENTO FISCAL AUTÉNTICO Y TIMBRADO</strong>
              </div>
              <span
                className={`badge ${
                  result.document.fiscalStatus === 'ANULADA_NC'
                    ? 'badge-rose'
                    : 'badge-green'
                }`}
              >
                {result.document.fiscalStatus}
              </span>
            </div>

            <div style={{ display: 'grid', gap: 8, fontSize: 13.5 }}>
              <div>
                <strong>Tipo / N° Documento:</strong> {result.document.type} ·{' '}
                {result.document.documentNumber}
              </div>
              <div>
                <strong>Número de Control:</strong>{' '}
                <span style={{ color: '#b91c1c', fontWeight: 800 }}>
                  {result.document.controlNumber}
                </span>
              </div>
              <div>
                <strong>Emisor:</strong> {result.document.emisorName} (
                {result.document.emisorRif})
              </div>
              <div>
                <strong>Comprador:</strong> {result.document.buyerName} (
                {result.document.buyerId})
              </div>
              <div>
                <strong>Fecha y Hora (VE):</strong> {result.document.fechaDDMMAAAA} —{' '}
                {result.document.horaExacta}
              </div>
              <div>
                <strong>Monto Total:</strong>{' '}
                <strong>{fmtUsd(result.document.grandTotalUsd)}</strong> /{' '}
                <strong>{fmtBs(result.document.grandTotalBs)}</strong>
              </div>
              <div>
                <strong>Imprenta Digital:</strong> {result.document.printerName} (
                {result.document.printerRif})
              </div>
              <div style={{ fontSize: 11.5, color: '#64748b' }}>
                <strong>Firma Digital SHA-256:</strong>{' '}
                <code>{result.document.fiscalSignature}</code>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Tienda Online Pública Bimoneda (?tienda=techstore-ve) para que clientes finales hagan pedidos reales
 */
export function PublicStorefrontView({ slug, onBackToApp }) {
  const [storeData, setStoreData] = useState(null);
  const [error, setError] = useState('');
  const [cart, setCart] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [orderCreated, setOrderCreated] = useState(null);

  const [buyer, setBuyer] = useState({
    docType: 'CEDULA',
    docNumber: '',
    name: '',
    phone: '58412',
    email: '',
    address: '',
  });
  const [deliveryMethod, setDeliveryMethod] = useState('Delivery / Envío Nacional');
  const [paymentMethod, setPaymentMethod] = useState('PAGO_MOVIL');
  const [paymentReference, setPaymentReference] = useState('');

  useEffect(() => {
    api
      .getPublicStore(slug)
      .then(setStoreData)
      .catch((err) => setError(err.message));
  }, [slug]);

  const bcvRate = storeData?.bcv?.rate || 52.45;
  const store = storeData?.store;

  const addItem = (prod) => {
    setCart((prev) => {
      const found = prev.find((i) => i.productId === prod.id);
      if (found) {
        if (found.quantity + 1 > prod.stock) return prev;
        return prev.map((i) =>
          i.productId === prod.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [
        ...prev,
        {
          productId: prod.id,
          name: prod.name,
          priceUsd: prod.priceUsd,
          ivaRate: prod.ivaRate,
          unit: prod.unit,
          maxStock: prod.stock,
          quantity: 1,
        },
      ];
    });
  };

  const changeQty = (productId, nextQty) => {
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) =>
        i.productId === productId
          ? { ...i, quantity: Math.min(i.maxStock, nextQty) }
          : i
      )
    );
  };

  const totals = useMemo(() => {
    if (!store) return { subtotal: 0, iva: 0, igtf: 0, grandTotal: 0 };
    const isFormal = store.taxCondition === 'FORMAL';
    let subtotal = 0;
    let iva = 0;
    for (const it of cart) {
      const line = it.quantity * it.priceUsd;
      subtotal += line;
      if (!isFormal && it.ivaRate > 0) {
        iva += line * (it.ivaRate / 100);
      }
    }
    const beforeIgtf = subtotal + iva;
    const isForeign = FOREIGN_METHODS.has(paymentMethod);
    const igtf =
      store.igtfEnabled && !isFormal && isForeign ? beforeIgtf * 0.03 : 0;
    return {
      subtotal: Math.round(subtotal * 100) / 100,
      iva: Math.round(iva * 100) / 100,
      igtf: Math.round(igtf * 100) / 100,
      grandTotal: Math.round((beforeIgtf + igtf) * 100) / 100,
    };
  }, [cart, store, paymentMethod]);

  const handleCheckout = async (e) => {
    e.preventDefault();
    if (cart.length === 0) return;
    setError('');
    setSubmitting(true);
    try {
      const ord = await api.submitPublicStoreOrder(slug, {
        buyer,
        deliveryMethod,
        paymentMethod,
        paymentReference,
        items: cart.map((c) => ({
          productId: c.productId,
          quantity: c.quantity,
        })),
      });
      setOrderCreated(ord);
      setCart([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (error && !storeData) {
    return (
      <div style={{ padding: 40, maxWidth: 600, margin: '0 auto' }}>
        <div className="alert alert-error">{error}</div>
        <button className="btn btn-primary" onClick={onBackToApp}>
          Ir al Panel SaaS
        </button>
      </div>
    );
  }

  if (!storeData) {
    return <div style={{ padding: 40, textAlign: 'center' }}>Cargando tienda...</div>;
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9' }}>
      <header
        style={{
          background: '#0f172a',
          color: 'white',
          padding: '16px 24px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="brand-icon">
            <Store size={20} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{store.tradeName}</h2>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>
              {store.rif} · Tienda Online Oficial · Tasa BCV: Bs. {bcvRate.toFixed(2)} /
              USD
            </div>
          </div>
        </div>
        <button className="btn btn-outline btn-sm" onClick={onBackToApp}>
          <ArrowLeft size={13} /> Acceso Comercio / POS
        </button>
      </header>

      <div style={{ maxWidth: 1180, margin: '0 auto', padding: '22px 18px' }}>
        {orderCreated && (
          <div className="alert alert-success">
            <div>
              <CheckCircle2 size={18} style={{ verticalAlign: 'middle' }} />{' '}
              <strong>¡Pedido #{orderCreated.orderNumber} recibido con éxito!</strong> El
              comercio verificará tu pago y te enviará tu Factura Digital PA
              SNAT/2026/00093 por WhatsApp/Correo.
            </div>
          </div>
        )}

        {error && <div className="alert alert-error">{error}</div>}

        <div className="pos-layout">
          {/* Catálogo Público */}
          <div className="card">
            <div className="card-title">Catálogo Online Disponible</div>
            <div className="product-grid">
              {storeData.products.map((p) => (
                <div key={p.id} className="product-tile" onClick={() => addItem(p)}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span className="p-code">{p.category}</span>
                    <span className="badge badge-blue">
                      {store.taxCondition === 'FORMAL' || p.ivaRate === 0
                        ? 'Exento'
                        : `+IVA ${p.ivaRate}%`}
                    </span>
                  </div>
                  <div className="p-name">{p.name}</div>
                  <div className="p-price">{fmtUsd(p.priceUsd)}</div>
                  <div className="p-bs">
                    {fmtBs(p.priceUsd * bcvRate)} · Disp: {p.stock}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ width: '100%', marginTop: 8 }}
                  >
                    <Plus size={13} /> Agregar
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Checkout del Comprador */}
          <form className="card" onSubmit={handleCheckout}>
            <div className="card-title">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShoppingCart size={18} /> Tu Pedido Online ({cart.length})
              </span>
            </div>

            {cart.length === 0 ? (
              <p style={{ color: '#64748b', fontSize: 13 }}>
                Selecciona uno o varios productos del catálogo para comprar.
              </p>
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  marginBottom: 14,
                }}
              >
                {cart.map((it) => (
                  <div
                    key={it.productId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      border: '1px solid #e2e8f0',
                      borderRadius: 8,
                      padding: '7px 10px',
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: 12.5 }}>{it.name}</strong>
                      <div style={{ fontSize: 11, color: '#64748b' }}>
                        {fmtUsd(it.priceUsd)} c/u
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => changeQty(it.productId, it.quantity - 1)}
                      >
                        <Minus size={11} />
                      </button>
                      <strong>{it.quantity}</strong>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => changeQty(it.productId, it.quantity + 1)}
                      >
                        <Plus size={11} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => changeQty(it.productId, 0)}
                      >
                        <Trash2 size={11} color="#e11d48" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid-2">
              <div className="field">
                <label>Tipo Documento</label>
                <select
                  className="select"
                  value={buyer.docType}
                  onChange={(e) => setBuyer({ ...buyer, docType: e.target.value })}
                >
                  <option value="CEDULA">Cédula</option>
                  <option value="RIF">RIF Fiscal</option>
                  <option value="PASAPORTE">Pasaporte</option>
                </select>
              </div>
              <div className="field">
                <label>N° Cédula / RIF</label>
                <input
                  className="input"
                  required
                  placeholder="V-18456789"
                  value={buyer.docNumber}
                  onChange={(e) => setBuyer({ ...buyer, docNumber: e.target.value })}
                />
              </div>
            </div>

            <div className="field">
              <label>Nombre Completo o Razón Social (para tu Factura)</label>
              <input
                className="input"
                required
                value={buyer.name}
                onChange={(e) => setBuyer({ ...buyer, name: e.target.value })}
              />
            </div>

            <div className="grid-2">
              <div className="field">
                <label>WhatsApp</label>
                <input
                  className="input"
                  required
                  value={buyer.phone}
                  onChange={(e) => setBuyer({ ...buyer, phone: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Correo</label>
                <input
                  className="input"
                  type="email"
                  value={buyer.email}
                  onChange={(e) => setBuyer({ ...buyer, email: e.target.value })}
                />
              </div>
            </div>

            <div className="field">
              <label>Dirección de Entrega / Agencia MRW o Zoom</label>
              <input
                className="input"
                required
                value={buyer.address}
                onChange={(e) => {
                  setBuyer({ ...buyer, address: e.target.value });
                  setDeliveryMethod(`Entrega en: ${e.target.value}`);
                }}
              />
            </div>

            <div
              style={{
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: 8,
                padding: 10,
                fontSize: 12,
                marginBottom: 10,
              }}
            >
              <strong>Datos de Pago del Comercio:</strong>
              <div>{store.storePaymentInfo}</div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Método de Pago</label>
                <select
                  className="select"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                >
                  {Object.entries(storeData.paymentMethods || {}).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>N° Referencia Pago</label>
                <input
                  className="input"
                  required
                  placeholder="Ref. Pago Móvil / Zelle"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                />
              </div>
            </div>

            <div
              style={{
                background: '#0f172a',
                color: 'white',
                borderRadius: 10,
                padding: 12,
                marginBottom: 12,
                fontSize: 12.5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Subtotal + IVA:</span>
                <span>
                  {fmtUsd(totals.subtotal)} + {fmtUsd(totals.iva)}
                </span>
              </div>
              {totals.igtf > 0 && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    color: '#fcd34d',
                  }}
                >
                  <span>IGTF (3% pago en divisas):</span>
                  <span>{fmtUsd(totals.igtf)}</span>
                </div>
              )}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 17,
                  fontWeight: 800,
                  marginTop: 6,
                }}
              >
                <span>Total a Pagar:</span>
                <span>
                  {fmtUsd(totals.grandTotal)} · {fmtBs(totals.grandTotal * bcvRate)}
                </span>
              </div>
            </div>

            <button
              className="btn btn-emerald"
              disabled={submitting || cart.length === 0}
              style={{ width: '100%', padding: '11px 16px' }}
            >
              {submitting ? 'Enviando pedido...' : 'Confirmar Pedido y Solicitar Factura'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
