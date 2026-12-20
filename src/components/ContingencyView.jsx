import React, { useState, useMemo } from 'react';
import { AlertTriangle, Send, Printer, CheckCircle } from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';

export default function ContingencyView({
  tenant,
  currentUser,
  records,
  bcvRate,
  onChanged,
}) {
  const isManager = currentUser?.role !== 'CASHIER';
  const isFormal = tenant.taxCondition === 'FORMAL';

  const [form, setForm] = useState({
    incidentReason: 'Falla de servicio eléctrico / caída de internet',
    paperInvoiceNumber: '',
    paperControlNumber: '',
    buyerDocNumber: 'V-18456789',
    buyerName: '',
    description: 'Venta registrada en talonario físico de contingencia',
    exentoUsd: '0',
    base16Usd: '',
    igtfUsd: '0',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const preview = useMemo(() => {
    const exento = Number(form.exentoUsd || 0);
    const base16 = Number(form.base16Usd || 0);
    const iva16 = isFormal ? 0 : Math.round(base16 * 0.16 * 100) / 100;
    const igtf = isFormal ? 0 : Number(form.igtfUsd || 0);
    const totalUsd = Math.round((exento + base16 + iva16 + igtf) * 100) / 100;
    return { exento, base16, iva16, igtf, totalUsd };
  }, [form.exentoUsd, form.base16Usd, form.igtfUsd, isFormal]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await api.createContingency(tenant.id, {
        ...form,
        totalUsd: preview.totalUsd,
        bcvRate,
      });
      setForm((f) => ({
        ...f,
        paperInvoiceNumber: '',
        paperControlNumber: '',
        buyerName: '',
        exentoUsd: '0',
        base16Usd: '',
        igtfUsd: '0',
      }));
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransmit = async (recordId) => {
    setError('');
    try {
      await api.transmitContingency(tenant.id, recordId);
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="grid-2">
      <div className="card no-print">
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={18} color="#d97706" /> Registrar Facturas de Contingencia
            (Art. 7)
          </span>
        </div>
        <div className="alert alert-warn" style={{ fontSize: 12.5 }}>
          Transcribe cada factura emitida en talonario físico con su desglose de Base
          Imponible, Exento e IGTF para generar el reporte PDF oficial y remitirlo a la
          Imprenta Digital al restablecerse el servicio.
        </div>
        {error && <div className="alert alert-error">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Motivo de la Contingencia</label>
            <input
              className="input"
              required
              value={form.incidentReason}
              onChange={(e) => setForm({ ...form, incidentReason: e.target.value })}
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label>N° Factura (Talonario Físico)</label>
              <input
                className="input"
                required
                placeholder="Ej. 000451"
                value={form.paperInvoiceNumber}
                onChange={(e) =>
                  setForm({ ...form, paperInvoiceNumber: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>N° Control (Talonario Físico)</label>
              <input
                className="input"
                required
                placeholder="Ej. 00-00099123"
                value={form.paperControlNumber}
                onChange={(e) =>
                  setForm({ ...form, paperControlNumber: e.target.value })
                }
              />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>RIF / Cédula Comprador</label>
              <input
                className="input"
                required
                value={form.buyerDocNumber}
                onChange={(e) => setForm({ ...form, buyerDocNumber: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Nombre / Razón Social</label>
              <input
                className="input"
                required
                placeholder="Ej. Comercial Central, C.A."
                value={form.buyerName}
                onChange={(e) => setForm({ ...form, buyerName: e.target.value })}
              />
            </div>
          </div>

          <div className="grid-3">
            <div className="field">
              <label>Monto Exento USD</label>
              <input
                className="input"
                type="number"
                step="0.01"
                min="0"
                value={form.exentoUsd}
                onChange={(e) => setForm({ ...form, exentoUsd: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Base Imponible 16% USD</label>
              <input
                className="input"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={form.base16Usd}
                onChange={(e) => setForm({ ...form, base16Usd: e.target.value })}
              />
            </div>
            <div className="field">
              <label>IGTF 3% Cobrado USD</label>
              <input
                className="input"
                type="number"
                step="0.01"
                min="0"
                value={form.igtfUsd}
                onChange={(e) => setForm({ ...form, igtfUsd: e.target.value })}
              />
            </div>
          </div>

          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              borderRadius: 8,
              padding: 10,
              fontSize: 12.5,
              marginBottom: 10,
            }}
          >
            IVA 16% Calculado: <strong>{fmtUsd(preview.iva16)}</strong> · Total Factura:{' '}
            <strong>{fmtUsd(preview.totalUsd)}</strong> (
            <strong>{fmtBs(preview.totalUsd * bcvRate)}</strong> a tasa BCV {bcvRate})
          </div>

          <div className="field">
            <label>Descripción / Detalle</label>
            <input
              className="input"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <button
            className="btn btn-amber"
            disabled={submitting || preview.totalUsd <= 0}
            style={{ width: '100%' }}
          >
            {submitting ? 'Registrando...' : 'Guardar Transcripción de Contingencia'}
          </button>
        </form>
      </div>

      <div className="card">
        <div className="card-title">
          <span>
            Reporte Oficial de Contingencia Art. 7 — {tenant.name} ({records.length})
          </span>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={13} /> Imprimir / Guardar PDF Art. 7
          </button>
        </div>
        {records.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: 13 }}>
            No hay facturas de contingencia registradas para este comercio.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {records.map((rec) => (
              <div
                key={rec.id}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 10,
                  padding: 12,
                  background: '#f8fafc',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 6,
                  }}
                >
                  <strong>
                    Factura Papel #{rec.paperInvoiceNumber} · Ctrl{' '}
                    {rec.paperControlNumber}
                  </strong>
                  <span
                    className={`badge ${
                      rec.status === 'REMITIDO_A_IMPRENTA_DIGITAL'
                        ? 'badge-green'
                        : 'badge-amber'
                    }`}
                  >
                    {rec.status === 'REMITIDO_A_IMPRENTA_DIGITAL'
                      ? 'Remitido a Imprenta'
                      : 'Pendiente de Envío'}
                  </span>
                </div>
                <div style={{ fontSize: 12.5 }}>
                  <strong>{rec.buyerName}</strong> ({rec.buyerDocNumber}) · Total:{' '}
                  <strong>{fmtUsd(rec.totalUsd)}</strong> ({fmtBs(rec.totalBs)})
                </div>
                {(rec.base16Usd > 0 || rec.exentoUsd > 0) && (
                  <div style={{ fontSize: 11.5, color: '#334155', marginTop: 2 }}>
                    Exento: {fmtUsd(rec.exentoUsd)} | Base 16%: {fmtUsd(rec.base16Usd)} |
                    IVA: {fmtUsd(rec.iva16Usd)} | IGTF: {fmtUsd(rec.igtfUsd)}
                  </div>
                )}
                <div style={{ fontSize: 11.5, color: '#64748b', margin: '4px 0 8px' }}>
                  Fecha: {rec.incidentDate} · Motivo: {rec.incidentReason}
                </div>
                {rec.status !== 'REMITIDO_A_IMPRENTA_DIGITAL' ? (
                  isManager ? (
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() => handleTransmit(rec.id)}
                    >
                      <Send size={13} /> Remitir PDF a API de Imprenta Digital
                    </button>
                  ) : (
                    <span style={{ fontSize: 11.5, color: '#d97706' }}>
                      Pendiente de transmisión por el Gerente
                    </span>
                  )
                ) : (
                  <div style={{ fontSize: 11.5, color: '#059669', fontWeight: 600 }}>
                    <CheckCircle size={13} style={{ verticalAlign: 'middle' }} /> Acuse
                    Imprenta: {rec.transmissionReceipt}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
