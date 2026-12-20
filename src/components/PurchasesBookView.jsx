import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ShoppingBag,
  Download,
  Printer,
  Plus,
  ShieldCheck,
  PackagePlus,
} from 'lucide-react';
import { api, fmtBs, fmtUsd } from '../api.js';

export default function PurchasesBookView({
  tenant,
  products,
  bcvRate,
  onPurchaseSaved,
  onInspectDocument,
}) {
  const defaultMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(defaultMonth);
  const [book, setBook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const isEspecial = tenant.taxCondition === 'ESPECIAL';

  const [form, setForm] = useState({
    supplierRif: 'J-30112233-4',
    supplierName: '',
    invoiceNumber: '',
    controlNumber: '',
    invoiceDate: new Date().toISOString().slice(0, 10),
    description: 'Compra de mercancía / reposición inventario',
    exentoUsd: '0',
    base16Usd: '',
    base8Usd: '0',
    restockProductId: '',
    restockQty: '',
    emitRetentionIva: isEspecial,
    retentionPercentage: 75,
  });

  const loadBook = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getPurchasesBook(tenant.id, month);
      setBook(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [tenant.id, month]);

  useEffect(() => {
    loadBook();
  }, [loadBook]);

  const preview = useMemo(() => {
    const ex = Number(form.exentoUsd || 0);
    const b16 = Number(form.base16Usd || 0);
    const b8 = Number(form.base8Usd || 0);
    const iva = Math.round((b16 * 0.16 + b8 * 0.08) * 100) / 100;
    const total = Math.round((ex + b16 + b8 + iva) * 100) / 100;
    const retained = form.emitRetentionIva
      ? Math.round(iva * (Number(form.retentionPercentage || 75) / 100) * 100) / 100
      : 0;
    return { iva, total, retained, netPaySupplier: Math.round((total - retained) * 100) / 100 };
  }, [
    form.exentoUsd,
    form.base16Usd,
    form.base8Usd,
    form.emitRetentionIva,
    form.retentionPercentage,
  ]);

  const handleCreatePurchase = async (e) => {
    e.preventDefault();
    setError('');
    setMsg('');
    setSubmitting(true);
    try {
      const restockItems =
        form.restockProductId && Number(form.restockQty) > 0
          ? [{ productId: form.restockProductId, quantity: Number(form.restockQty) }]
          : [];

      const res = await api.createPurchase(tenant.id, {
        ...form,
        bcvRate,
        restockItems,
      });

      setForm((f) => ({
        ...f,
        supplierName: '',
        invoiceNumber: '',
        controlNumber: '',
        exentoUsd: '0',
        base16Usd: '',
        base8Usd: '0',
        restockProductId: '',
        restockQty: '',
      }));

      setMsg(
        res.retentionDocument
          ? `Compra registrada y Comprobante de Retención ${res.retentionDocument.documentNumber} timbrado automáticamente.`
          : 'Factura de compra registrada en el Libro de Compras SENIAT.'
      );

      await loadBook();
      if (onPurchaseSaved) await onPurchaseSaved();
      if (res.retentionDocument && onInspectDocument) {
        onInspectDocument(res.retentionDocument);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportCsv = () => {
    if (!book) return;
    const headers = [
      'Nro Operacion',
      'Fecha Factura',
      'RIF Proveedor',
      'Nombre o Razon Social Proveedor',
      'Nro Factura',
      'Nro Control',
      'Tasa BCV',
      'Total Compras con IVA (Bs)',
      'Compras Exentas (Bs)',
      'Base Imponible 16% (Bs)',
      'Credito Fiscal IVA 16% (Bs)',
      'Base Imponible 8% (Bs)',
      'Credito Fiscal IVA 8% (Bs)',
      'IVA Retenido al Proveedor (Bs)',
      'Nro Comprobante Retencion (14 digitos)',
      'Equivalente Total (USD)',
    ];

    const escapeCsv = (val) => {
      const s = String(val ?? '');
      if (s.includes(';') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const lines = [
      `LIBRO DE COMPRAS SENIAT (PA SNAT/2026/00093);Periodo: ${book.month};Contribuyente: ${book.tenant.name};RIF: ${book.tenant.rif}`,
      headers.join(';'),
      ...book.rows.map((r) =>
        [
          r.operacionNro,
          r.invoiceDate,
          r.supplierRif,
          r.supplierName,
          r.invoiceNumber,
          r.controlNumber,
          Number(r.bcvRate || 0).toFixed(4),
          Number(r.totalBs || 0).toFixed(2),
          Number(r.exentoBs || 0).toFixed(2),
          Number(r.base16Bs || 0).toFixed(2),
          Number(r.iva16Bs || 0).toFixed(2),
          Number(r.base8Bs || 0).toFixed(2),
          Number(r.iva8Bs || 0).toFixed(2),
          Number(r.retainedIvaBs || 0).toFixed(2),
          r.retentionComprobante || '',
          Number(r.totalUsd || 0).toFixed(2),
        ]
          .map(escapeCsv)
          .join(';')
      ),
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Libro_Compras_SENIAT_${tenant.rif}_${book.month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading || !book) {
    return <div className="card">Cargando Libro de Compras y Conciliación SENIAT...</div>;
  }

  const rec = book.reconciliation;
  const s = book.summary;

  return (
    <div>
      {msg && <div className="alert alert-success no-print">{msg}</div>}
      {error && <div className="alert alert-error no-print">{error}</div>}

      {/* Barra superior y selector de mes */}
      <div className="alert alert-info no-print">
        <div>
          <strong>Libro de Compras y Conciliación IVA Mensual SENIAT:</strong> Registra
          facturas de proveedores, suma mercancía al inventario automáticamente y cruza{' '}
          <strong>Débito Fiscal (Ventas) − Crédito Fiscal (Compras)</strong>.
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="month"
            className="input"
            style={{ width: 'auto', padding: '5px 10px' }}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
          <button className="btn btn-emerald btn-sm" onClick={handleExportCsv}>
            <Download size={14} /> Excel / CSV Compras
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => window.print()}>
            <Printer size={14} /> Imprimir PDF
          </button>
        </div>
      </div>

      {/* Conciliación Fiscal Mensual SENIAT (Ventas vs Compras) */}
      <div className="grid-4" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="kpi-label">Débito Fiscal (IVA Ventas)</div>
          <div className="kpi-value" style={{ fontSize: 18 }}>
            {fmtBs(rec.debitoFiscalVentasBs)}
          </div>
          <div className="kpi-sub">IVA cobrado en el período {book.month}</div>
        </div>

        <div className="card">
          <div className="kpi-label">Crédito Fiscal (IVA Compras)</div>
          <div className="kpi-value" style={{ fontSize: 18, color: '#2563eb' }}>
            {fmtBs(rec.creditoFiscalComprasBs)}
          </div>
          <div className="kpi-sub">
            Total compras: {fmtBs(s.totalComprasBs)} ({fmtUsd(s.totalComprasUsd)})
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Cuota IVA Neto a Declarar</div>
          <div className="kpi-value" style={{ fontSize: 18, color: '#059669' }}>
            {fmtBs(rec.cuotaTributariaIvaPagarBs)}
          </div>
          <div className="kpi-sub">
            {rec.excedenteCreditoFiscalProximoMesBs > 0
              ? `Excedente a favor: ${fmtBs(rec.excedenteCreditoFiscalProximoMesBs)}`
              : `Desc. Ret. Clientes: ${fmtBs(rec.retencionesAplicadasPorClientesBs)}`}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Retenciones a Enterar SENIAT</div>
          <div className="kpi-value" style={{ fontSize: 18, color: '#d97706' }}>
            {fmtBs(rec.retencionesProveedoresPorEnterarBs)}
          </div>
          <div className="kpi-sub">
            + IGTF 3% Ventas: {fmtBs(rec.igtfVentasPorEnterarBs)}
          </div>
        </div>
      </div>

      {/* Formulario Cargar Factura de Proveedor */}
      <form className="card no-print" style={{ marginBottom: 18 }} onSubmit={handleCreatePurchase}>
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Plus size={18} /> Registrar Factura de Compra de Proveedor
          </span>
        </div>

        <div className="grid-4">
          <div className="field">
            <label>RIF Proveedor</label>
            <input
              className="input"
              required
              placeholder="J-30112233-4"
              value={form.supplierRif}
              onChange={(e) => setForm({ ...form, supplierRif: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Razón Social Proveedor</label>
            <input
              className="input"
              required
              placeholder="Ej. Alimentos Polar Comercial, C.A."
              value={form.supplierName}
              onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
            />
          </div>
          <div className="field">
            <label>N° Factura Proveedor</label>
            <input
              className="input"
              required
              placeholder="Ej. FAC-009821"
              value={form.invoiceNumber}
              onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })}
            />
          </div>
          <div className="field">
            <label>N° Control Proveedor</label>
            <input
              className="input"
              required
              placeholder="Ej. 00-00481920"
              value={form.controlNumber}
              onChange={(e) => setForm({ ...form, controlNumber: e.target.value })}
            />
          </div>
        </div>

        <div className="grid-4">
          <div className="field">
            <label>Fecha Emisión</label>
            <input
              type="date"
              className="input"
              required
              value={form.invoiceDate}
              onChange={(e) => setForm({ ...form, invoiceDate: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Compras Exentas (USD)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              className="input"
              value={form.exentoUsd}
              onChange={(e) => setForm({ ...form, exentoUsd: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Base Imponible 16% (USD)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              className="input"
              placeholder="0.00"
              value={form.base16Usd}
              onChange={(e) => setForm({ ...form, base16Usd: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Base Imponible 8% (USD)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              className="input"
              value={form.base8Usd}
              onChange={(e) => setForm({ ...form, base8Usd: e.target.value })}
            />
          </div>
        </div>

        <div className="grid-3" style={{ alignItems: 'end' }}>
          <div className="field">
            <label>
              <PackagePlus size={13} style={{ verticalAlign: 'middle' }} /> Sumar
              Mercancía al Stock (Opcional)
            </label>
            <select
              className="select"
              value={form.restockProductId}
              onChange={(e) =>
                setForm({ ...form, restockProductId: e.target.value })
              }
            >
              <option value="">Solo gasto / sin movimiento de inventario</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Actual: {p.stock} {p.unit})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Cantidad Recibida (+Stock)</label>
            <input
              type="number"
              step="0.1"
              min="0"
              className="input"
              disabled={!form.restockProductId}
              placeholder="Ej. 50"
              value={form.restockQty}
              onChange={(e) => setForm({ ...form, restockQty: e.target.value })}
            />
          </div>

          <div
            style={{
              border: '1px solid #cbd5e1',
              borderRadius: 8,
              padding: '8px 12px',
              marginBottom: 10,
              background: '#f8fafc',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={form.emitRetentionIva}
                onChange={(e) =>
                  setForm({ ...form, emitRetentionIva: e.target.checked })
                }
              />
              <ShieldCheck size={14} color="#059669" /> Emitir Retención IVA
            </label>
            {form.emitRetentionIva && (
              <select
                className="select"
                style={{ width: 'auto', padding: '3px 8px', fontSize: 12 }}
                value={form.retentionPercentage}
                onChange={(e) =>
                  setForm({
                    ...form,
                    retentionPercentage: Number(e.target.value),
                  })
                }
              >
                <option value={75}>75%</option>
                <option value={100}>100%</option>
              </select>
            )}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            background: '#0f172a',
            color: 'white',
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 12.5,
          }}
        >
          <div>
            Crédito IVA: <strong>{fmtUsd(preview.iva)}</strong> · Total Factura:{' '}
            <strong>{fmtUsd(preview.total)}</strong> (
            <strong>{fmtBs(preview.total * bcvRate)}</strong>)
            {form.emitRetentionIva && preview.retained > 0 && (
              <span style={{ color: '#34d399', marginLeft: 10 }}>
                | Retención {form.retentionPercentage}%: {fmtUsd(preview.retained)} → Neto
                a pagar proveedor: {fmtUsd(preview.netPaySupplier)}
              </span>
            )}
          </div>

          <button
            className="btn btn-emerald btn-sm"
            disabled={submitting || preview.total <= 0}
          >
            {submitting
              ? 'Guardando...'
              : form.emitRetentionIva && preview.iva > 0
              ? 'Guardar Compra y Timbrar Retención'
              : 'Guardar Factura de Compra'}
          </button>
        </div>
      </form>

      {/* Tabla Libro de Compras SENIAT */}
      <div className="card">
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShoppingBag size={18} /> LIBRO DE COMPRAS — {book.tenant.name} (
            {book.tenant.rif}) — Período {book.month}
          </span>
        </div>

        {book.rows.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: 13 }}>
            No hay compras registradas en el período {book.month}.
          </p>
        ) : (
          <div className="table-wrap">
            <table style={{ fontSize: 11.5 }}>
              <thead>
                <tr>
                  <th>Op.</th>
                  <th>Fecha</th>
                  <th>RIF Proveedor</th>
                  <th>Razón Social</th>
                  <th>N° Factura / Ctrl</th>
                  <th>Total Bs.</th>
                  <th>Exento Bs.</th>
                  <th>Base 16% Bs.</th>
                  <th>Crédito IVA Bs.</th>
                  <th>IVA Retenido Bs.</th>
                  <th>N° Comprobante</th>
                </tr>
              </thead>
              <tbody>
                {book.rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.operacionNro}</td>
                    <td>{r.invoiceDate}</td>
                    <td>
                      <strong>{r.supplierRif}</strong>
                    </td>
                    <td>{r.supplierName}</td>
                    <td>
                      <strong>{r.invoiceNumber}</strong>
                      <div style={{ fontSize: 10.5, color: '#64748b' }}>
                        Ctrl: {r.controlNumber}
                      </div>
                    </td>
                    <td>
                      <strong>{fmtBs(r.totalBs)}</strong>
                    </td>
                    <td>{fmtBs(r.exentoBs)}</td>
                    <td>{fmtBs(r.base16Bs)}</td>
                    <td style={{ color: '#2563eb', fontWeight: 700 }}>
                      {fmtBs(r.creditoFiscalBs)}
                    </td>
                    <td style={{ color: '#059669', fontWeight: 700 }}>
                      {fmtBs(r.retainedIvaBs)}
                    </td>
                    <td>{r.retentionComprobante || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
