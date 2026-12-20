import React, { useState, useEffect } from 'react';
import {
  Globe,
  Plus,
  FileCheck2,
  Send,
  Truck,
  ExternalLink,
  Copy,
  Trash2,
  X,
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

function estimateOrderFiscalTotal(order, tenant) {
  const isFormal = tenant.taxCondition === 'FORMAL';
  let beforeIgtf = 0;
  for (const it of order.items || []) {
    const sub = Number(it.quantity || 1) * Number(it.unitPriceUsd || 0);
    const iva = isFormal ? 0 : sub * (Number(it.ivaRate || 0) / 100);
    beforeIgtf += sub + iva;
  }
  const isForeign = FOREIGN_METHODS.has(order.paymentMethod);
  const igtf =
    tenant.igtfEnabled && !isFormal && isForeign ? beforeIgtf * 0.03 : 0;
  return {
    beforeIgtf: Math.round(beforeIgtf * 100) / 100,
    grandTotal: Math.round((beforeIgtf + igtf) * 100) / 100,
  };
}

export default function OnlineInvoicingView({
  tenant,
  products,
  orders,
  bcvRate,
  paymentMethods,
  onOrderCreated,
  onInvoiceEmitted,
}) {
  const [showNewModal, setShowNewModal] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [copiedMsg, setCopiedMsg] = useState('');

  const [form, setForm] = useState({
    docType: 'CEDULA',
    docNumber: 'V-25102938',
    name: '',
    address: '',
    phone: '58414',
    email: '',
    deliveryMethod: 'MRW / Zoom Nacional',
    paymentMethod: 'ZELLE',
    paymentReference: '',
    selectedProductId: '',
    selectedQty: 1,
    lines: [],
  });

  useEffect(() => {
    if (products.length > 0 && !form.selectedProductId) {
      setForm((f) => ({ ...f, selectedProductId: products[0].id }));
    }
  }, [products, form.selectedProductId]);

  const publicStoreUrl = `${window.location.origin}/?tienda=${
    tenant.slug || tenant.id
  }`;

  const handleCopyStoreLink = () => {
    navigator.clipboard?.writeText(publicStoreUrl);
    setCopiedMsg('¡Link de tu Tienda Online Pública copiado al portapapeles!');
    setTimeout(() => setCopiedMsg(''), 3500);
  };

  const handleAddLineToOrder = () => {
    const prod =
      products.find((p) => p.id === form.selectedProductId) || products[0];
    if (!prod) return;
    const qty = Math.max(1, Number(form.selectedQty || 1));
    setForm((prev) => {
      const existing = prev.lines.find((l) => l.productId === prod.id);
      const nextLines = existing
        ? prev.lines.map((l) =>
            l.productId === prod.id ? { ...l, quantity: l.quantity + qty } : l
          )
        : [
            ...prev.lines,
            {
              productId: prod.id,
              code: prod.code,
              name: prod.name,
              unit: prod.unit,
              quantity: qty,
              unitPriceUsd: prod.priceUsd,
              ivaRate: prod.ivaRate,
            },
          ];
      return { ...prev, lines: nextLines, selectedQty: 1 };
    });
  };

  const handleCreateOrder = async (e) => {
    e.preventDefault();
    setError('');
    let itemsToSend = form.lines;
    if (itemsToSend.length === 0) {
      const prod =
        products.find((p) => p.id === form.selectedProductId) || products[0];
      if (!prod) {
        setError('Agrega al menos un producto al catálogo primero.');
        return;
      }
      itemsToSend = [
        {
          productId: prod.id,
          code: prod.code,
          name: prod.name,
          unit: prod.unit,
          quantity: Number(form.selectedQty || 1),
          unitPriceUsd: prod.priceUsd,
          ivaRate: prod.ivaRate,
        },
      ];
    }

    try {
      const created = await api.createOnlineOrder(tenant.id, {
        deliveryMethod: form.deliveryMethod,
        paymentMethod: form.paymentMethod,
        paymentReference: form.paymentReference,
        buyer: {
          docType: form.docType,
          docNumber: form.docNumber,
          name: form.name,
          address: form.address,
          phone: form.phone,
          email: form.email,
        },
        items: itemsToSend,
      });
      setShowNewModal(false);
      setForm((f) => ({ ...f, name: '', paymentReference: '', lines: [] }));
      onOrderCreated(created);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleInvoiceOrder = async (order) => {
    setError('');
    setBusyId(order.id);
    try {
      const { grandTotal } = estimateOrderFiscalTotal(order, tenant);
      const doc = await api.emitDocument(tenant.id, {
        type: 'FACTURA',
        channel: 'ONLINE',
        branchId: tenant.branches?.[0]?.id,
        bcvRate,
        onlineOrderId: order.id,
        buyer: order.buyer,
        items: order.items,
        payments: [
          {
            method: order.paymentMethod || 'PAGO_MOVIL',
            amountUsd: grandTotal,
            reference: order.paymentReference || order.orderNumber,
          },
        ],
      });
      onInvoiceEmitted(doc);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      {/* Banner Tienda Pública Real */}
      <div className="alert alert-info">
        <div>
          <strong>Tu Tienda Online Pública (Link para Clientes):</strong>{' '}
          <code style={{ background: 'white', padding: '2px 6px', borderRadius: 4 }}>
            {publicStoreUrl}
          </code>
          <div style={{ fontSize: 12, marginTop: 2 }}>
            Tus clientes pueden abrir ese enlace desde su celular, armar su carrito con
            varios productos, reportar su pago y el pedido caerá automáticamente aquí.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className="btn btn-outline btn-sm" onClick={handleCopyStoreLink}>
            <Copy size={13} /> Copiar Link
          </button>
          <a
            href={publicStoreUrl}
            target="_blank"
            rel="noreferrer"
            className="btn btn-emerald btn-sm"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={13} /> Abrir Tienda Pública
          </a>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setShowNewModal(true)}
          >
            <Plus size={14} /> Pedido Manual
          </button>
        </div>
      </div>

      {copiedMsg && <div className="alert alert-success">{copiedMsg}</div>}
      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Globe size={18} /> Bandeja de Pedidos Online & Delivery ({orders.length})
          </span>
        </div>

        {orders.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: 13 }}>
            No hay pedidos online todavía. Abre tu <strong>Tienda Pública</strong> o
            registra un pedido manual.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Comprador</th>
                  <th>Productos & Total Fiscal</th>
                  <th>Entrega / Pago</th>
                  <th>Estado</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((ord) => {
                  const est = estimateOrderFiscalTotal(ord, tenant);
                  return (
                    <tr key={ord.id}>
                      <td>
                        <strong>{ord.orderNumber}</strong>
                        <div style={{ fontSize: 11, color: '#64748b' }}>
                          {new Date(ord.createdAt).toLocaleString('es-VE')}
                        </div>
                      </td>
                      <td>
                        <strong>{ord.buyer.name}</strong>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>
                          {ord.buyer.docType}: {ord.buyer.docNumber}
                        </div>
                      </td>
                      <td>
                        {ord.items.map((it, idx) => (
                          <div key={idx} style={{ fontSize: 12 }}>
                            {it.quantity}x {it.name} ({fmtUsd(it.unitPriceUsd)})
                          </div>
                        ))}
                        <div
                          style={{
                            fontSize: 11.5,
                            color: '#059669',
                            fontWeight: 700,
                            marginTop: 2,
                          }}
                        >
                          Total c/IVA+IGTF: {fmtUsd(est.grandTotal)} ·{' '}
                          {fmtBs(est.grandTotal * bcvRate)}
                        </div>
                      </td>
                      <td>
                        <div
                          style={{
                            fontSize: 12,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <Truck size={13} /> {ord.deliveryMethod}
                        </div>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>
                          {paymentMethods?.[ord.paymentMethod] || ord.paymentMethod}{' '}
                          {ord.paymentReference ? `(${ord.paymentReference})` : ''}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            ord.status === 'FACTURADO' ? 'badge-green' : 'badge-amber'
                          }`}
                        >
                          {ord.status === 'FACTURADO'
                            ? 'Facturado Digital'
                            : 'Pendiente Facturar'}
                        </span>
                      </td>
                      <td>
                        {ord.status === 'FACTURADO' ? (
                          <span
                            style={{ fontSize: 12, color: '#059669', fontWeight: 600 }}
                          >
                            <FileCheck2 size={14} style={{ verticalAlign: 'middle' }} />{' '}
                            Emitida
                          </span>
                        ) : (
                          <button
                            className="btn btn-emerald btn-sm"
                            disabled={busyId === ord.id}
                            onClick={() => handleInvoiceOrder(ord)}
                          >
                            <Send size={13} />{' '}
                            {busyId === ord.id ? 'Timbrando...' : 'Facturar Online'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showNewModal && (
        <div className="modal-backdrop" onClick={() => setShowNewModal(false)}>
          <div
            className="modal-box"
            style={{ maxWidth: 580 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>Registrar Pedido Online / Venta por WhatsApp</strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setShowNewModal(false)}
              >
                <X size={14} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleCreateOrder}>
              <div className="grid-2">
                <div className="field">
                  <label>Tipo ID Comprador</label>
                  <select
                    className="select"
                    value={form.docType}
                    onChange={(e) => setForm({ ...form, docType: e.target.value })}
                  >
                    <option value="CEDULA">Cédula</option>
                    <option value="RIF">RIF</option>
                    <option value="PASAPORTE">Pasaporte</option>
                  </select>
                </div>
                <div className="field">
                  <label>N° Cédula / RIF</label>
                  <input
                    className="input"
                    required
                    value={form.docNumber}
                    onChange={(e) => setForm({ ...form, docNumber: e.target.value })}
                  />
                </div>
              </div>

              <div className="field">
                <label>Nombre / Razón Social</label>
                <input
                  className="input"
                  required
                  placeholder="Ej. Luis Rodríguez"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>WhatsApp (con 58)</label>
                  <input
                    className="input"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Correo Electrónico</label>
                  <input
                    className="input"
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                </div>
              </div>

              {/* Selector Multi-Producto */}
              <div
                style={{
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  padding: 10,
                  marginBottom: 10,
                }}
              >
                <label style={{ fontSize: 12, fontWeight: 600 }}>
                  Productos del Pedido
                </label>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 80px auto',
                    gap: 6,
                    marginTop: 6,
                  }}
                >
                  <select
                    className="select"
                    value={form.selectedProductId}
                    onChange={(e) =>
                      setForm({ ...form, selectedProductId: e.target.value })
                    }
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({fmtUsd(p.priceUsd)})
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    type="number"
                    min="1"
                    value={form.selectedQty}
                    onChange={(e) =>
                      setForm({ ...form, selectedQty: e.target.value })
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={handleAddLineToOrder}
                  >
                    + Añadir
                  </button>
                </div>

                {form.lines.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    {form.lines.map((l) => (
                      <div
                        key={l.productId}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 12,
                          padding: '4px 0',
                        }}
                      >
                        <span>
                          {l.quantity}x {l.name} ({fmtUsd(l.unitPriceUsd)})
                        </span>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ padding: '1px 6px' }}
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              lines: prev.lines.filter(
                                (x) => x.productId !== l.productId
                              ),
                            }))
                          }
                        >
                          <Trash2 size={11} color="#e11d48" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>Método de Pago</label>
                  <select
                    className="select"
                    value={form.paymentMethod}
                    onChange={(e) =>
                      setForm({ ...form, paymentMethod: e.target.value })
                    }
                  >
                    {Object.entries(paymentMethods || {}).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Referencia de Pago</label>
                  <input
                    className="input"
                    placeholder="Ref. Zelle / Pago Móvil"
                    value={form.paymentReference}
                    onChange={(e) =>
                      setForm({ ...form, paymentReference: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="field">
                <label>Envío / Dirección</label>
                <input
                  className="input"
                  value={form.deliveryMethod}
                  onChange={(e) =>
                    setForm({ ...form, deliveryMethod: e.target.value })
                  }
                />
              </div>

              <button className="btn btn-primary" style={{ width: '100%' }}>
                Registrar Pedido Online
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
