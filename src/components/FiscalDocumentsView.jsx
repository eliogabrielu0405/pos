import React, { useState, useMemo } from 'react';
import {
  FileText,
  Eye,
  FileMinus,
  FilePlus,
  Truck,
  ShieldCheck,
  Search,
  X,
} from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';

const TYPE_BADGES = {
  FACTURA: ['Factura', 'badge-blue'],
  NOTA_CREDITO: ['Nota Crédito', 'badge-rose'],
  NOTA_DEBITO: ['Nota Débito', 'badge-amber'],
  GUIA_DESPACHO: ['Guía Despacho', 'badge-slate'],
  RETENCION_IVA: ['Ret. IVA', 'badge-green'],
  RETENCION_ISLR: ['Ret. ISLR', 'badge-green'],
};

export default function FiscalDocumentsView({
  tenant,
  currentUser,
  documents,
  products,
  bcvRate,
  onInspectDocument,
  onDocumentEmitted,
}) {
  const [modalMode, setModalMode] = useState(null);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Filtros de búsqueda
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('TODOS');

  const canIssueNotes =
    currentUser?.role !== 'CASHIER' || Boolean(currentUser?.canIssueCreditNotes);

  // Estados para Nota de Crédito (devolución parcial/total + reponer stock) y Nota de Débito (cargo personalizado)
  const [noteReason, setNoteReason] = useState('');
  const [noteLines, setNoteLines] = useState([]);
  const [restoreStock, setRestoreStock] = useState(true);
  const [debitCustom, setDebitCustom] = useState({
    description: 'Ajuste de precio / diferencial cambiario o recargo',
    amountUsd: 5.0,
    ivaRate: 16,
  });

  const [guideForm, setGuideForm] = useState({
    docType: 'RIF',
    docNumber: 'J-31556677-8',
    name: 'Abastos La Esquina, C.A.',
    destinationAddress: 'Av. Lara, Barquisimeto, Edo. Lara',
    weight: '450 Kg',
    volume: '2.4 m³',
    capacity: '1500 Kg (Camión 350)',
    reason: 'Traslado de mercancía vendida',
    driverName: 'José Ramírez',
    vehiclePlate: 'A45BC8D',
    productId: products[0]?.id || '',
    quantity: 10,
  });

  const [retForm, setRetForm] = useState({
    type: 'RETENCION_IVA',
    docType: 'RIF',
    docNumber: 'J-40112233-5',
    name: 'Inversiones Valencia 2026, C.A.',
    relatedInvoiceNumber: '',
    relatedControlNumber: '',
    taxableBaseUsd: 100,
    ivaAmountUsd: 16,
    percentage: 75,
  });

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((d) => {
      if (typeFilter !== 'TODOS' && d.type !== typeFilter) return false;
      if (!q) return true;
      return (
        d.documentNumber?.toLowerCase().includes(q) ||
        d.controlNumber?.toLowerCase().includes(q) ||
        d.buyer?.name?.toLowerCase().includes(q) ||
        d.buyer?.docNumber?.toLowerCase().includes(q) ||
        d.timestamp?.fechaDDMMAAAA?.includes(q)
      );
    });
  }, [documents, searchQuery, typeFilter]);

  const openNoteModal = (invoice, type) => {
    setSelectedInvoice(invoice);
    setNoteReason(
      type === 'NOTA_CREDITO'
        ? 'Devolución de mercancía / Anulación conforme a PA SNAT/2026/00093'
        : 'Ajuste de precio / Cargo adicional sobre factura original'
    );
    setNoteLines(
      (invoice.fiscal?.items || []).map((it) => ({
        productId: it.productId || null,
        code: it.operationCode,
        name: it.description,
        unit: it.unit,
        maxQty: it.quantity,
        quantity: it.quantity,
        unitPriceUsd: it.unitPriceUsd,
        ivaRate: it.ivaRate,
      }))
    );
    setRestoreStock(true);
    setError('');
    setModalMode(type);
  };

  const handleEmitNote = async (e) => {
    e.preventDefault();
    if (!selectedInvoice) return;
    setSubmitting(true);
    setError('');
    try {
      const itemsPayload =
        modalMode === 'NOTA_CREDITO'
          ? noteLines.filter((l) => Number(l.quantity) > 0)
          : [
              {
                code: 'AJUSTE-ND',
                name: debitCustom.description,
                unit: 'SRV',
                quantity: 1,
                unitPriceUsd: Number(debitCustom.amountUsd),
                ivaRate: Number(debitCustom.ivaRate),
              },
            ];

      if (itemsPayload.length === 0) {
        setError('Selecciona al menos una unidad a devolver en la Nota de Crédito.');
        setSubmitting(false);
        return;
      }

      const doc = await api.emitDocument(tenant.id, {
        type: modalMode,
        channel: selectedInvoice.channel || 'POS_CAJA',
        branchId: selectedInvoice.branchId,
        bcvRate,
        relatedDocumentId: selectedInvoice.id,
        reason: noteReason,
        restoreStock: modalMode === 'NOTA_CREDITO' ? restoreStock : false,
        buyer: selectedInvoice.buyer,
        items: itemsPayload,
      });
      setModalMode(null);
      onDocumentEmitted(doc);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmitGuide = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    const prod =
      products.find((p) => p.id === guideForm.productId) || products[0];
    try {
      const doc = await api.emitDocument(tenant.id, {
        type: 'GUIA_DESPACHO',
        channel: 'DESPACHO',
        branchId: tenant.branches?.[0]?.id,
        bcvRate,
        buyer: {
          docType: guideForm.docType,
          docNumber: guideForm.docNumber,
          name: guideForm.name,
          address: guideForm.destinationAddress,
        },
        items: [
          {
            code: prod?.code || 'MERC-001',
            name: prod?.name || 'Mercancía para traslado',
            unit: prod?.unit || 'BLT',
            quantity: Number(guideForm.quantity || 1),
            unitPriceUsd: prod?.priceUsd || 10,
            ivaRate: prod?.ivaRate ?? 0,
          },
        ],
        dispatchInfo: {
          reason: guideForm.reason,
          weight: guideForm.weight,
          volume: guideForm.volume,
          capacity: guideForm.capacity,
          driverName: guideForm.driverName,
          vehiclePlate: guideForm.vehiclePlate,
          destinationAddress: guideForm.destinationAddress,
        },
      });
      setModalMode(null);
      onDocumentEmitted(doc);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmitRetention = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const doc = await api.emitDocument(tenant.id, {
        type: retForm.type,
        channel: 'FISCAL',
        branchId: tenant.branches?.[0]?.id,
        bcvRate,
        buyer: {
          docType: retForm.docType,
          docNumber: retForm.docNumber,
          name: retForm.name,
        },
        retentionInfo: {
          relatedInvoiceNumber: retForm.relatedInvoiceNumber,
          relatedControlNumber: retForm.relatedControlNumber,
          taxableBaseUsd: Number(retForm.taxableBaseUsd),
          ivaAmountUsd: Number(retForm.ivaAmountUsd),
          percentage: Number(retForm.percentage),
        },
      });
      setModalMode(null);
      onDocumentEmitted(doc);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="alert alert-info no-print">
        <div>
          <strong>Correlativos Independientes PA SNAT/2026/00093:</strong> Cada tipo de
          documento lleva su propia numeración secuencial (`Serie A-...`, `NC-Serie A-...`,
          `ND-Serie A-...`, `GD-Serie A-...`) compartiendo el lote de N° de Control.
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setError('');
              setModalMode('GUIA_DESPACHO');
            }}
          >
            <Truck size={14} /> Nueva Guía de Despacho
          </button>
          <button
            className="btn btn-emerald btn-sm"
            onClick={() => {
              setError('');
              setModalMode('RETENCION');
            }}
          >
            <ShieldCheck size={14} /> Comprobante Retención
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-title" style={{ flexWrap: 'wrap' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileText size={18} /> Documentos Fiscales ({filteredDocs.length} /{' '}
            {documents.length})
          </span>

          <div
            className="no-print"
            style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
          >
            <div style={{ position: 'relative', minWidth: 230 }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: 10,
                  color: '#64748b',
                }}
              />
              <input
                className="input"
                style={{ paddingLeft: 30, fontSize: 12.5 }}
                placeholder="Buscar N° Ctrl, Factura, RIF, Cliente..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <select
              className="select"
              style={{ width: 'auto', fontSize: 12.5 }}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="TODOS">Todos los tipos</option>
              <option value="FACTURA">Facturas</option>
              <option value="NOTA_CREDITO">Notas de Crédito</option>
              <option value="NOTA_DEBITO">Notas de Débito</option>
              <option value="GUIA_DESPACHO">Guías de Despacho</option>
              <option value="RETENCION_IVA">Retenciones IVA</option>
              <option value="RETENCION_ISLR">Retenciones ISLR</option>
            </select>
          </div>
        </div>

        {filteredDocs.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: 13 }}>
            No se encontraron documentos con ese criterio.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tipo / Estado</th>
                  <th>N° Documento / Control</th>
                  <th>Fecha / Operador</th>
                  <th>Comprador</th>
                  <th>Total USD / Bs</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredDocs.map((d) => {
                  const [label, cls] = TYPE_BADGES[d.type] || [d.type, 'badge-slate'];
                  const isAnnulled = d.fiscalStatus === 'ANULADA_NC';
                  const isPartial = d.fiscalStatus === 'DEVOLUCION_PARCIAL';
                  return (
                    <tr key={d.id}>
                      <td>
                        <span className={`badge ${cls}`}>{label}</span>
                        {isAnnulled && (
                          <div style={{ marginTop: 3 }}>
                            <span className="badge badge-rose">ANULADA (NC)</span>
                          </div>
                        )}
                        {isPartial && (
                          <div style={{ marginTop: 3 }}>
                            <span className="badge badge-amber">DEV. PARCIAL</span>
                          </div>
                        )}
                      </td>
                      <td>
                        <strong>{d.documentNumber}</strong>
                        <div
                          style={{
                            fontSize: 11.5,
                            color: '#b91c1c',
                            fontWeight: 700,
                          }}
                        >
                          Ctrl: {d.controlNumber}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontSize: 12 }}>
                          {d.timestamp.fechaDDMMAAAA} · {d.timestamp.horaExacta}
                        </div>
                        <div style={{ fontSize: 11, color: '#2563eb' }}>
                          {d.issuedBy?.name || 'Sistema'}
                        </div>
                      </td>
                      <td>
                        <strong>{d.buyer.name}</strong>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>
                          {d.buyer.docType}: {d.buyer.docNumber}
                        </div>
                      </td>
                      <td>
                        {d.fiscal ? (
                          <>
                            <strong>{fmtUsd(d.fiscal.totalsUsd.grandTotal)}</strong>
                            <div style={{ fontSize: 11.5, color: '#059669' }}>
                              {fmtBs(d.fiscal.totalsBs.grandTotal)}
                            </div>
                          </>
                        ) : d.retentionInfo ? (
                          <>
                            <strong>{fmtUsd(d.retentionInfo.retainedUsd)}</strong>
                            <div style={{ fontSize: 11.5, color: '#059669' }}>
                              {fmtBs(d.retentionInfo.retainedBs)}
                            </div>
                          </>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => onInspectDocument(d)}
                          >
                            <Eye size={13} /> Ver / QR
                          </button>
                          {d.type === 'FACTURA' && canIssueNotes && (
                            <>
                              <button
                                className="btn btn-rose btn-sm"
                                disabled={isAnnulled}
                                title={
                                  isAnnulled
                                    ? 'Factura ya anulada en su totalidad'
                                    : 'Emitir Nota de Crédito parcial o total'
                                }
                                onClick={() => openNoteModal(d, 'NOTA_CREDITO')}
                              >
                                <FileMinus size={13} /> NC
                              </button>
                              <button
                                className="btn btn-amber btn-sm"
                                title="Emitir Nota de Débito por cargo adicional"
                                onClick={() => openNoteModal(d, 'NOTA_DEBITO')}
                              >
                                <FilePlus size={13} /> ND
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal Nota de Crédito (Parcial/Total + Stock) o Nota de Débito (Cargo Personalizado) */}
      {(modalMode === 'NOTA_CREDITO' || modalMode === 'NOTA_DEBITO') && selectedInvoice && (
        <div className="modal-backdrop" onClick={() => setModalMode(null)}>
          <div
            className="modal-box"
            style={{ maxWidth: 580 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>
                Emitir{' '}
                {modalMode === 'NOTA_CREDITO'
                  ? 'Nota de Crédito (Devolución Total o Parcial)'
                  : 'Nota de Débito (Cargo / Ajuste)'}
              </strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setModalMode(null)}
              >
                <X size={14} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleEmitNote}>
              {error && <div className="alert alert-error">{error}</div>}
              <div className="alert alert-warn">
                Vinculada a Factura <strong>{selectedInvoice.documentNumber}</strong> · N°
                Control <strong>{selectedInvoice.controlNumber}</strong>
              </div>

              {modalMode === 'NOTA_CREDITO' ? (
                <>
                  <div style={{ marginBottom: 12 }}>
                    <strong style={{ fontSize: 12.5, display: 'block', marginBottom: 6 }}>
                      Cantidades a Devolver / Acreditar:
                    </strong>
                    {noteLines.map((line, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          border: '1px solid #e2e8f0',
                          borderRadius: 8,
                          padding: '6px 10px',
                          marginBottom: 6,
                        }}
                      >
                        <div style={{ fontSize: 12.5 }}>
                          <strong>{line.name}</strong> ({fmtUsd(line.unitPriceUsd)})
                          <div style={{ fontSize: 11, color: '#64748b' }}>
                            Facturado: {line.maxQty} {line.unit}
                          </div>
                        </div>
                        <input
                          className="input"
                          type="number"
                          min="0"
                          max={line.maxQty}
                          step={line.unit === 'KG' ? '0.1' : '1'}
                          style={{ width: 80 }}
                          value={line.quantity}
                          onChange={(e) => {
                            const val = Math.min(
                              line.maxQty,
                              Math.max(0, Number(e.target.value))
                            );
                            setNoteLines((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, quantity: val } : x
                              )
                            );
                          }}
                        />
                      </div>
                    ))}
                  </div>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12.5,
                      marginBottom: 12,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={restoreStock}
                      onChange={(e) => setRestoreStock(e.target.checked)}
                    />
                    Reingresar unidades devueltas al stock del inventario
                  </label>
                </>
              ) : (
                <div className="grid-3">
                  <div className="field" style={{ gridColumn: 'span 2' }}>
                    <label>Concepto del Cargo / Ajuste</label>
                    <input
                      className="input"
                      required
                      value={debitCustom.description}
                      onChange={(e) =>
                        setDebitCustom({ ...debitCustom, description: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>Monto USD (+IVA)</label>
                    <input
                      className="input"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={debitCustom.amountUsd}
                      onChange={(e) =>
                        setDebitCustom({ ...debitCustom, amountUsd: e.target.value })
                      }
                    />
                  </div>
                </div>
              )}

              <div className="field">
                <label>Motivo fiscal obligatorio</label>
                <textarea
                  className="textarea"
                  rows={2}
                  required
                  value={noteReason}
                  onChange={(e) => setNoteReason(e.target.value)}
                />
              </div>
              <button
                className="btn btn-primary"
                disabled={submitting}
                style={{ width: '100%' }}
              >
                {submitting ? 'Timbrando...' : 'Confirmar y Timbrar Documento'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Guía de Despacho */}
      {modalMode === 'GUIA_DESPACHO' && (
        <div className="modal-backdrop" onClick={() => setModalMode(null)}>
          <div
            className="modal-box"
            style={{ maxWidth: 600 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>Emitir Guía de Despacho / Orden de Entrega</strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setModalMode(null)}
              >
                <X size={14} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleEmitGuide}>
              {error && <div className="alert alert-error">{error}</div>}
              <div className="grid-2">
                <div className="field">
                  <label>RIF / Cédula Destinatario</label>
                  <input
                    className="input"
                    required
                    value={guideForm.docNumber}
                    onChange={(e) =>
                      setGuideForm({ ...guideForm, docNumber: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Razón Social Destinatario</label>
                  <input
                    className="input"
                    required
                    value={guideForm.name}
                    onChange={(e) => setGuideForm({ ...guideForm, name: e.target.value })}
                  />
                </div>
              </div>
              <div className="field">
                <label>Dirección de Destino (Alcabala)</label>
                <input
                  className="input"
                  required
                  value={guideForm.destinationAddress}
                  onChange={(e) =>
                    setGuideForm({ ...guideForm, destinationAddress: e.target.value })
                  }
                />
              </div>
              <div className="grid-3">
                <div className="field">
                  <label>Peso Total</label>
                  <input
                    className="input"
                    required
                    value={guideForm.weight}
                    onChange={(e) => setGuideForm({ ...guideForm, weight: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Volumen</label>
                  <input
                    className="input"
                    value={guideForm.volume}
                    onChange={(e) => setGuideForm({ ...guideForm, volume: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Capacidad Vehículo</label>
                  <input
                    className="input"
                    value={guideForm.capacity}
                    onChange={(e) =>
                      setGuideForm({ ...guideForm, capacity: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Conductor</label>
                  <input
                    className="input"
                    value={guideForm.driverName}
                    onChange={(e) =>
                      setGuideForm({ ...guideForm, driverName: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Placa del Vehículo</label>
                  <input
                    className="input"
                    value={guideForm.vehiclePlate}
                    onChange={(e) =>
                      setGuideForm({ ...guideForm, vehiclePlate: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Mercancía</label>
                  <select
                    className="select"
                    value={guideForm.productId}
                    onChange={(e) =>
                      setGuideForm({ ...guideForm, productId: e.target.value })
                    }
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Cantidad</label>
                  <input
                    className="input"
                    type="number"
                    min="1"
                    value={guideForm.quantity}
                    onChange={(e) =>
                      setGuideForm({ ...guideForm, quantity: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="field">
                <label>Motivo del Traslado</label>
                <input
                  className="input"
                  required
                  value={guideForm.reason}
                  onChange={(e) => setGuideForm({ ...guideForm, reason: e.target.value })}
                />
              </div>
              <button
                className="btn btn-primary"
                disabled={submitting}
                style={{ width: '100%' }}
              >
                {submitting ? 'Emitiendo...' : 'Emitir Guía de Despacho Digital'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Retención */}
      {modalMode === 'RETENCION' && (
        <div className="modal-backdrop" onClick={() => setModalMode(null)}>
          <div
            className="modal-box"
            style={{ maxWidth: 540 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>Comprobante de Retención (14 caracteres: AAAAMMSSSSSSSS)</strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setModalMode(null)}
              >
                <X size={14} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleEmitRetention}>
              {error && <div className="alert alert-error">{error}</div>}
              <div className="grid-2">
                <div className="field">
                  <label>Tipo de Retención</label>
                  <select
                    className="select"
                    value={retForm.type}
                    onChange={(e) =>
                      setRetForm({
                        ...retForm,
                        type: e.target.value,
                        percentage: e.target.value === 'RETENCION_IVA' ? 75 : 2,
                      })
                    }
                  >
                    <option value="RETENCION_IVA">Retención de IVA (75% / 100%)</option>
                    <option value="RETENCION_ISLR">Retención de ISLR</option>
                  </select>
                </div>
                <div className="field">
                  <label>Porcentaje (%)</label>
                  <input
                    className="input"
                    type="number"
                    value={retForm.percentage}
                    onChange={(e) =>
                      setRetForm({ ...retForm, percentage: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>RIF Sujeto Retenido</label>
                  <input
                    className="input"
                    required
                    value={retForm.docNumber}
                    onChange={(e) =>
                      setRetForm({ ...retForm, docNumber: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Razón Social</label>
                  <input
                    className="input"
                    required
                    value={retForm.name}
                    onChange={(e) => setRetForm({ ...retForm, name: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>N° Factura Afectada</label>
                  <input
                    className="input"
                    required
                    placeholder="Serie A-00001042"
                    value={retForm.relatedInvoiceNumber}
                    onChange={(e) =>
                      setRetForm({ ...retForm, relatedInvoiceNumber: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>N° Control Factura</label>
                  <input
                    className="input"
                    required
                    placeholder="00-00001001"
                    value={retForm.relatedControlNumber}
                    onChange={(e) =>
                      setRetForm({ ...retForm, relatedControlNumber: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Base Imponible (USD)</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    value={retForm.taxableBaseUsd}
                    onChange={(e) =>
                      setRetForm({ ...retForm, taxableBaseUsd: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>IVA Facturado (USD)</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    value={retForm.ivaAmountUsd}
                    onChange={(e) =>
                      setRetForm({ ...retForm, ivaAmountUsd: e.target.value })
                    }
                  />
                </div>
              </div>
              <button
                className="btn btn-emerald"
                disabled={submitting}
                style={{ width: '100%' }}
              >
                {submitting ? 'Generando...' : 'Emitir Comprobante de Retención'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
