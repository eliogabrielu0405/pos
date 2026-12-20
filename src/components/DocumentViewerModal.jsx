import React, { useState, useEffect } from 'react';
import { Printer, MessageCircle, Mail, X, Code, FileText } from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';
import QrCodeSvg from './QrCodeSvg.jsx';

const DOC_TYPE_TITLES = {
  FACTURA: 'FACTURA DIGITAL',
  NOTA_CREDITO: 'NOTA DE CRÉDITO DIGITAL',
  NOTA_DEBITO: 'NOTA DE DÉBITO DIGITAL',
  GUIA_DESPACHO: 'GUÍA DE DESPACHO / ORDEN DE ENTREGA',
  RETENCION_IVA: 'COMPROBANTE DE RETENCIÓN DE IVA',
  RETENCION_ISLR: 'COMPROBANTE DE RETENCIÓN DE ISLR',
};

export default function DocumentViewerModal({ doc, tenant, onClose }) {
  const [format, setFormat] = useState('carta');
  const [sendingMail, setSendingMail] = useState(false);
  const [mailToast, setMailToast] = useState('');

  useEffect(() => {
    document.body.classList.add('printing-fiscal-modal');
    return () => {
      document.body.classList.remove('printing-fiscal-modal');
    };
  }, []);

  if (!doc || !tenant) return null;

  const title = DOC_TYPE_TITLES[doc.type] || doc.type;
  const isThermal = format === 'thermal80' || format === 'thermal58';
  const verifyHref =
    doc.printerInfo?.verificationPath ||
    `/?verificar=${encodeURIComponent(doc.controlNumber)}&rif=${encodeURIComponent(
      tenant.rif
    )}`;
  const fullVerifyUrl = `${window.location.origin}${verifyHref}`;

  const handlePrint = () => {
    window.print();
  };

  const handleWhatsApp = () => {
    const phone = String(doc.buyer?.phone || '').replace(/\D/g, '');
    const totalLine = doc.fiscal
      ? `Total: ${fmtUsd(doc.fiscal.totalsUsd.grandTotal)} (${fmtBs(
          doc.fiscal.totalsBs.grandTotal
        )} a tasa BCV ${doc.fiscal.bcvRate})`
      : doc.retentionInfo
      ? `Monto Retenido: ${fmtUsd(doc.retentionInfo.retainedUsd)} (${fmtBs(
          doc.retentionInfo.retainedBs
        )})`
      : '';
    const text = encodeURIComponent(
      `Hola ${doc.buyer.name}, le enviamos su ${title} de ${tenant.name} (${tenant.rif}).\n` +
        `N° Documento: ${doc.documentNumber}\n` +
        `N° Control: ${doc.controlNumber}\n` +
        `Fecha: ${doc.timestamp.fechaDDMMAAAA} ${doc.timestamp.horaExacta}\n` +
        `${totalLine}\n` +
        `Verificar autenticidad QR: ${fullVerifyUrl}\n` +
        `Emitido conforme a la Providencia SNAT/2026/00093.`
    );
    window.open(`https://wa.me/${phone}?text=${text}`, '_blank');
  };

  const handleEmail = async () => {
    const dest = window.prompt(
      'Correo electrónico del comprador para envío fiscal automático:',
      doc.buyer?.email || ''
    );
    if (!dest) return;
    setSendingMail(true);
    setMailToast('');
    try {
      const res = await api.sendDocumentEmail(tenant.id, doc.id, dest);
      setMailToast(res.message);
    } catch (err) {
      setMailToast(`Error: ${err.message}`);
    } finally {
      setSendingMail(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <strong>
              {title} · {doc.documentNumber}
            </strong>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              N° Control: <strong>{doc.controlNumber}</strong> ·{' '}
              {doc.transmissionStatus}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-primary btn-sm" onClick={handlePrint}>
              <Printer size={14} /> Imprimir / PDF
            </button>
            <button className="btn btn-emerald btn-sm" onClick={handleWhatsApp}>
              <MessageCircle size={14} /> WhatsApp
            </button>
            <button
              className="btn btn-outline btn-sm"
              disabled={sendingMail}
              onClick={handleEmail}
            >
              <Mail size={14} /> {sendingMail ? 'Enviando...' : 'Enviar Correo'}
            </button>
            <button className="btn btn-outline btn-sm" onClick={onClose}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {mailToast && <div className="alert alert-success">{mailToast}</div>}

          <div className="tabs" style={{ marginBottom: 14 }}>
            <button
              className={`tab-btn ${format === 'carta' ? 'active' : ''}`}
              onClick={() => setFormat('carta')}
            >
              <FileText size={13} /> PDF Digital (Carta)
            </button>
            <button
              className={`tab-btn ${format === 'thermal80' ? 'active' : ''}`}
              onClick={() => setFormat('thermal80')}
            >
              Térmica 80mm
            </button>
            <button
              className={`tab-btn ${format === 'thermal58' ? 'active' : ''}`}
              onClick={() => setFormat('thermal58')}
            >
              Térmica 58mm
            </button>
            <button
              className={`tab-btn ${format === 'xml' ? 'active' : ''}`}
              onClick={() => setFormat('xml')}
            >
              <Code size={13} /> XML Fiscal
            </button>
            <button
              className={`tab-btn ${format === 'json' ? 'active' : ''}`}
              onClick={() => setFormat('json')}
            >
              <Code size={13} /> JSON Imprenta
            </button>
          </div>

          {format === 'xml' && <div className="code-block">{doc.xml}</div>}
          {format === 'json' && (
            <div className="code-block">
              {JSON.stringify(doc.payloadJson, null, 2)}
            </div>
          )}

          {(format === 'carta' || isThermal) && (
            <div
              id="printable-fiscal-doc"
              className={`fiscal-paper ${
                format === 'thermal80'
                  ? 'thermal-80'
                  : format === 'thermal58'
                  ? 'thermal-58'
                  : ''
              }`}
            >
              {doc.fiscalStatus === 'ANULADA_NC' && (
                <div
                  style={{
                    background: '#ffe4e6',
                    color: '#9f1239',
                    border: '1px solid #f43f5e',
                    padding: '4px 8px',
                    borderRadius: 6,
                    fontWeight: 800,
                    textAlign: 'center',
                    marginBottom: 8,
                  }}
                >
                  FACTURA ANULADA MEDIANTE NOTA DE CRÉDITO
                </div>
              )}

              <div style={{ textAlign: isThermal ? 'center' : 'left' }}>
                <div style={{ fontWeight: 800, fontSize: isThermal ? 13 : 17 }}>
                  {tenant.name}
                </div>
                <div>
                  <strong>RIF:</strong> {tenant.rif} · Condición: {tenant.taxCondition}
                </div>
                <div>{tenant.fiscalAddress}</div>
                {tenant.phone && <div>Tel: {tenant.phone}</div>}
                {tenant.taxCondition === 'FORMAL' && (
                  <div
                    style={{
                      marginTop: 6,
                      fontWeight: 800,
                      border: '1px solid #0f172a',
                      padding: '3px 6px',
                      display: 'inline-block',
                    }}
                  >
                    Contribuyentes Formales del IVA
                  </div>
                )}
              </div>

              <hr className="fiscal-divider" />

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexDirection: isThermal ? 'column' : 'row',
                  gap: 6,
                }}
              >
                <div>
                  <div style={{ fontWeight: 800, fontSize: isThermal ? 12 : 14 }}>
                    {title}
                  </div>
                  <div>
                    <strong>N° Documento:</strong> {doc.documentNumber} ({doc.series})
                  </div>
                  <div>
                    <strong>N° Control:</strong>{' '}
                    <span style={{ color: '#b91c1c', fontWeight: 800 }}>
                      {doc.controlNumber}
                    </span>
                  </div>
                  <div>
                    <strong>Caja / Canal:</strong> {doc.branchName} · {doc.channel}
                  </div>
                  {doc.issuedBy?.name && (
                    <div>
                      <strong>Cajero / Operador:</strong> {doc.issuedBy.name}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: isThermal ? 'left' : 'right' }}>
                  <div>
                    <strong>Fecha (DDMMAAAA):</strong> {doc.timestamp.fechaDDMMAAAA}
                  </div>
                  <div>
                    <strong>Hora Exacta:</strong> {doc.timestamp.horaExacta}
                  </div>
                  {doc.fiscal && (
                    <div>
                      <strong>Tasa BCV (Art. 8 num. 12):</strong> Bs.{' '}
                      {doc.fiscal.bcvRate.toFixed(4)} / USD
                    </div>
                  )}
                </div>
              </div>

              <hr className="fiscal-divider" />

              <div>
                <div>
                  <strong>Cliente / Sujeto:</strong> {doc.buyer.name}
                </div>
                <div>
                  <strong>{doc.buyer.docType}:</strong> {doc.buyer.docNumber}
                </div>
                {doc.buyer.address && (
                  <div>
                    <strong>Dirección:</strong> {doc.buyer.address}
                  </div>
                )}
              </div>

              {doc.relatedDocument && (
                <>
                  <hr className="fiscal-divider" />
                  <div style={{ background: '#fef3c7', padding: 8, borderRadius: 6 }}>
                    <strong>DOCUMENTO AFECTADO:</strong> Factura{' '}
                    {doc.relatedDocument.documentNumber} | N° Control:{' '}
                    {doc.relatedDocument.controlNumber} | Fecha:{' '}
                    {doc.relatedDocument.fechaEmision}
                    <div>
                      <strong>Motivo:</strong> {doc.relatedDocument.reason}
                    </div>
                  </div>
                </>
              )}

              {doc.dispatchInfo && (
                <>
                  <hr className="fiscal-divider" />
                  <div style={{ background: '#eff6ff', padding: 8, borderRadius: 6 }}>
                    <strong>DATOS DE TRASLADO (ALCABALAS):</strong>
                    <div>Motivo: {doc.dispatchInfo.reason}</div>
                    <div>
                      Peso: {doc.dispatchInfo.weight} | Volumen:{' '}
                      {doc.dispatchInfo.volume} | Capacidad:{' '}
                      {doc.dispatchInfo.capacity}
                    </div>
                    <div>
                      Conductor: {doc.dispatchInfo.driverName || 'N/A'} | Placa:{' '}
                      {doc.dispatchInfo.vehiclePlate || 'N/A'}
                    </div>
                    <div>Destino: {doc.dispatchInfo.destinationAddress}</div>
                  </div>
                </>
              )}

              {doc.retentionInfo && (
                <>
                  <hr className="fiscal-divider" />
                  <div style={{ background: '#ecfdf5', padding: 10, borderRadius: 6 }}>
                    <div>
                      <strong>N° Comprobante (14 dígitos):</strong>{' '}
                      {doc.retentionInfo.comprobanteNumber}
                    </div>
                    <div>
                      <strong>Factura Afectada:</strong>{' '}
                      {doc.retentionInfo.relatedInvoiceNumber} (Control:{' '}
                      {doc.retentionInfo.relatedControlNumber})
                    </div>
                    <div>
                      <strong>Base Imponible:</strong>{' '}
                      {fmtUsd(doc.retentionInfo.taxableBaseUsd)} |{' '}
                      <strong>IVA Factura:</strong>{' '}
                      {fmtUsd(doc.retentionInfo.ivaAmountUsd)}
                    </div>
                    <div>
                      <strong>Porcentaje Retenido:</strong>{' '}
                      {doc.retentionInfo.percentage}%
                    </div>
                    <div style={{ fontWeight: 800, marginTop: 4 }}>
                      TOTAL RETENIDO: {fmtUsd(doc.retentionInfo.retainedUsd)} /{' '}
                      {fmtBs(doc.retentionInfo.retainedBs)}
                    </div>
                  </div>
                </>
              )}

              {doc.fiscal && (
                <>
                  <hr className="fiscal-divider" />
                  <table style={{ fontSize: isThermal ? 10 : 12 }}>
                    <thead>
                      <tr>
                        <th>Cód.</th>
                        <th>Descripción</th>
                        <th>Cant.</th>
                        <th>USD</th>
                        <th>Bs.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {doc.fiscal.items.map((it) => (
                        <tr key={it.lineNumber}>
                          <td>{it.operationCode}</td>
                          <td>
                            {it.description} <strong>{it.exemptMark}</strong>
                          </td>
                          <td>
                            {it.quantity} {it.unit}
                          </td>
                          <td>{fmtUsd(it.subtotalUsd)}</td>
                          <td>{fmtBs(it.subtotalBs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <hr className="fiscal-divider" />

                  <div style={{ display: 'grid', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Monto Exento (E):</span>
                      <span>
                        {fmtUsd(doc.fiscal.totalsUsd.exento)} /{' '}
                        {fmtBs(doc.fiscal.totalsBs.exento)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Base Imponible IVA 16%:</span>
                      <span>
                        {fmtUsd(doc.fiscal.totalsUsd.base16)} /{' '}
                        {fmtBs(doc.fiscal.totalsBs.base16)}
                      </span>
                    </div>
                    {doc.fiscal.totalsUsd.base8 > 0 && (
                      <div
                        style={{ display: 'flex', justifyContent: 'space-between' }}
                      >
                        <span>Base Imponible IVA 8%:</span>
                        <span>
                          {fmtUsd(doc.fiscal.totalsUsd.base8)} /{' '}
                          {fmtBs(doc.fiscal.totalsBs.base8)}
                        </span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Total IVA:</span>
                      <span>
                        {fmtUsd(doc.fiscal.totalsUsd.totalIva)} /{' '}
                        {fmtBs(doc.fiscal.totalsBs.totalIva)}
                      </span>
                    </div>
                    {doc.fiscal.totalsUsd.igtf > 0 && (
                      <div
                        style={{ display: 'flex', justifyContent: 'space-between' }}
                      >
                        <span>IGTF (3% sobre divisas):</span>
                        <span>
                          {fmtUsd(doc.fiscal.totalsUsd.igtf)} /{' '}
                          {fmtBs(doc.fiscal.totalsBs.igtf)}
                        </span>
                      </div>
                    )}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontWeight: 800,
                        fontSize: isThermal ? 12 : 14,
                        borderTop: '1px solid #0f172a',
                        paddingTop: 6,
                        marginTop: 4,
                      }}
                    >
                      <span>TOTAL A PAGAR:</span>
                      <span>
                        {fmtUsd(doc.fiscal.totalsUsd.grandTotal)} ·{' '}
                        {fmtBs(doc.fiscal.totalsBs.grandTotal)}
                      </span>
                    </div>

                    {doc.fiscal.totalsUsd.change > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          color: '#059669',
                          fontWeight: 700,
                        }}
                      >
                        <span>Vuelto Entregado:</span>
                        <span>
                          {fmtUsd(doc.fiscal.totalsUsd.change)} /{' '}
                          {fmtBs(doc.fiscal.totalsBs.change)}
                        </span>
                      </div>
                    )}
                  </div>

                  {doc.fiscal.payments?.length > 0 && (
                    <div style={{ marginTop: 8, fontSize: isThermal ? 10 : 11.5 }}>
                      <strong>Recibido:</strong>{' '}
                      {doc.fiscal.payments
                        .map(
                          (p) =>
                            `${p.label}: ${fmtUsd(p.amountUsd)}${
                              p.reference ? ` (Ref: ${p.reference})` : ''
                            }`
                        )
                        .join(' | ')}
                    </div>
                  )}
                </>
              )}

              <hr className="fiscal-divider" />

              <div
                style={{
                  display: 'flex',
                  flexDirection: isThermal ? 'column' : 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ textAlign: 'center' }}>
                  <QrCodeSvg
                    value={fullVerifyUrl}
                    size={isThermal ? 72 : 84}
                    href={verifyHref}
                  />
                  <div style={{ fontSize: 9, color: '#64748b', marginTop: 2 }}>
                    Verificar QR
                  </div>
                </div>

                <div
                  style={{
                    flex: 1,
                    fontSize: isThermal ? 9.5 : 10.5,
                    color: '#334155',
                    textAlign: isThermal ? 'center' : 'left',
                  }}
                >
                  <div>
                    <strong>Imprenta Digital:</strong> {doc.printerInfo?.printerName} —
                    RIF: {doc.printerInfo?.printerRif}
                  </div>
                  <div>
                    Números de Control asignados: {doc.printerInfo?.controlRangeText}
                  </div>
                  {doc.printerInfo?.fiscalSignature && (
                    <div>
                      Firma Digital: <code>{doc.printerInfo.fiscalSignature}</code>
                    </div>
                  )}
                  <div style={{ fontWeight: 700, marginTop: 3 }}>
                    {doc.printerInfo?.legalFooter ||
                      'Documento emitido conforme a la Providencia Administrativa SNAT/2026/00093'}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
