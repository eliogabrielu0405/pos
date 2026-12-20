import React, { useState, useEffect, useCallback } from 'react';
import { BookOpen, Download, Printer } from 'lucide-react';
import { api, fmtBs, fmtUsd } from '../api.js';

export default function SalesBookView({ tenant }) {
  const defaultMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(defaultMonth);
  const [book, setBook] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadBook = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getSalesBook(tenant.id, month);
      setBook(res);
    } finally {
      setLoading(false);
    }
  }, [tenant.id, month]);

  useEffect(() => {
    loadBook();
  }, [loadBook]);

  const handleExportCsv = () => {
    if (!book) return;
    const headers = [
      'Nro Operacion',
      'Fecha',
      'RIF / Cedula Comprador',
      'Nombre o Razon Social',
      'Tipo Doc',
      'Nro Factura',
      'Nro Control',
      'Nota Credito',
      'Nota Debito',
      'Factura Afectada',
      'Comprobante Retencion',
      'Tasa BCV',
      'Total Ventas con IVA (Bs)',
      'Ventas Exentas (Bs)',
      'Base Imponible 16% (Bs)',
      'Impuesto IVA 16% (Bs)',
      'Base Imponible 8% (Bs)',
      'Impuesto IVA 8% (Bs)',
      'IGTF 3% Percibido (Bs)',
      'IVA Retenido por Comprador (Bs)',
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
      `LIBRO DE VENTAS SENIAT (PA SNAT/2026/00093);Periodo: ${book.month};Emisor: ${book.tenant.name};RIF: ${book.tenant.rif}`,
      headers.join(';'),
      ...book.rows.map((r) =>
        [
          r.operacionNro,
          r.fecha,
          r.rifComprador,
          r.nombreComprador,
          r.tipoDoc,
          r.numeroFactura,
          r.numeroControl,
          r.notaCredito,
          r.notaDebito,
          r.facturaAfectada,
          r.comprobanteRetencion,
          Number(r.tasaBcv || 0).toFixed(4),
          Number(r.totalVentasConIvaBs || 0).toFixed(2),
          Number(r.ventasExentasBs || 0).toFixed(2),
          Number(r.baseImponible16Bs || 0).toFixed(2),
          Number(r.impuestoIva16Bs || 0).toFixed(2),
          Number(r.baseImponible8Bs || 0).toFixed(2),
          Number(r.impuestoIva8Bs || 0).toFixed(2),
          Number(r.igtfPercibidoBs || 0).toFixed(2),
          Number(r.ivaRetenidoPorCompradorBs || 0).toFixed(2),
          Number(r.totalUsd || 0).toFixed(2),
        ]
          .map(escapeCsv)
          .join(';')
      ),
    ];

    // UTF-8 con BOM para que Microsoft Excel en español abra columnas y tildes directamente
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Libro_Ventas_SENIAT_${tenant.rif}_${book.month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading || !book) {
    return <div className="card">Generando Libro de Ventas SENIAT...</div>;
  }

  const s = book.summary;

  return (
    <div>
      <div className="alert alert-info no-print">
        <div>
          <strong>Libro de Ventas Mensual SENIAT (Art. 72 Reglamento Ley IVA + IGTF):</strong>{' '}
          Consolida automáticamente Facturas (+), Notas de Débito (+), Notas de Crédito
          (-) y Comprobantes de Retención de IVA del período seleccionado.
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
            <Download size={14} /> Descargar Excel / CSV SENIAT
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => window.print()}>
            <Printer size={14} /> Imprimir PDF Libro
          </button>
        </div>
      </div>

      {/* Resumen Fiscal del Mes */}
      <div className="grid-4" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="kpi-label">Total Ventas Netas (con IVA)</div>
          <div className="kpi-value" style={{ fontSize: 19 }}>
            {fmtBs(s.grandTotalBs)}
          </div>
          <div className="kpi-sub">
            Equiv: {fmtUsd(s.grandTotalUsd)} · {s.documentsCount} registros
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Débito Fiscal IVA (16% + 8%)</div>
          <div className="kpi-value" style={{ fontSize: 19, color: '#2563eb' }}>
            {fmtBs(s.totalDebitoFiscalBs)}
          </div>
          <div className="kpi-sub">
            Exento: {fmtBs(s.exentoBs)} · Base 16%: {fmtBs(s.base16Bs)}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">IVA Neto a Pagar SENIAT</div>
          <div className="kpi-value" style={{ fontSize: 19, color: '#059669' }}>
            {fmtBs(s.ivaNetoPagarBs)}
          </div>
          <div className="kpi-sub">
            Retenciones descontadas: {fmtBs(s.retainedIvaBs)}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">IGTF (3% Divisas) Percibido</div>
          <div className="kpi-value" style={{ fontSize: 19, color: '#d97706' }}>
            {fmtBs(s.igtfBs)}
          </div>
          <div className="kpi-sub">Equiv. Divisas: {fmtUsd(s.totalIgtfUsd)}</div>
        </div>
      </div>

      {/* Tabla Oficial Libro de Ventas */}
      <div className="card">
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookOpen size={18} /> LIBRO DE VENTAS — {book.tenant.name} ({book.tenant.rif})
            — Período {book.month}
          </span>
        </div>

        {book.rows.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: 13 }}>
            No existen operaciones fiscales registradas en el mes {book.month}.
          </p>
        ) : (
          <div className="table-wrap">
            <table style={{ fontSize: 11.5 }}>
              <thead>
                <tr>
                  <th>Op.</th>
                  <th>Fecha</th>
                  <th>RIF / ID</th>
                  <th>Razón Social</th>
                  <th>Factura / Nota</th>
                  <th>N° Control</th>
                  <th>Doc. Afectado</th>
                  <th>Total Bs.</th>
                  <th>Exento Bs.</th>
                  <th>Base 16% Bs.</th>
                  <th>IVA 16% Bs.</th>
                  <th>IGTF 3% Bs.</th>
                  <th>IVA Ret. Bs.</th>
                </tr>
              </thead>
              <tbody>
                {book.rows.map((r) => (
                  <tr
                    key={r.operacionNro}
                    style={{
                      color: r.tipoDoc === 'NOTA_CREDITO' ? '#be123c' : undefined,
                    }}
                  >
                    <td>{r.operacionNro}</td>
                    <td>{r.fecha}</td>
                    <td>
                      <strong>{r.rifComprador}</strong>
                    </td>
                    <td>{r.nombreComprador}</td>
                    <td>
                      <strong>
                        {r.numeroFactura ||
                          r.notaCredito ||
                          r.notaDebito ||
                          r.comprobanteRetencion}
                      </strong>
                      <div style={{ fontSize: 10, color: '#64748b' }}>{r.tipoDoc}</div>
                    </td>
                    <td>{r.numeroControl}</td>
                    <td>{r.facturaAfectada || '-'}</td>
                    <td>
                      <strong>{fmtBs(r.totalVentasConIvaBs)}</strong>
                    </td>
                    <td>{fmtBs(r.ventasExentasBs)}</td>
                    <td>{fmtBs(r.baseImponible16Bs)}</td>
                    <td>{fmtBs(r.impuestoIva16Bs)}</td>
                    <td>{fmtBs(r.igtfPercibidoBs)}</td>
                    <td>{fmtBs(r.ivaRetenidoPorCompradorBs)}</td>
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
