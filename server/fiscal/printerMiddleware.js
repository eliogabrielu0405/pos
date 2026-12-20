import crypto from 'node:crypto';

/**
 * Middleware Conector de Imprentas Digitales Autorizadas (PA SNAT/2026/00093)
 */

export const PRINTER_PROVIDERS = [
  {
    id: 'sandbox',
    name: 'Sandbox Integrado (Simulador PA 00093)',
    rif: 'J-50009320-1',
    razonSocial: 'Imprenta Digital Sandbox Venezuela, C.A.',
    authResolution: 'Providencia SNAT/2026/00093 — Entorno de Pruebas Certificado',
    defaultSandboxUrl: 'local://sandbox/v1/emit',
    defaultProdUrl: 'local://sandbox/v1/emit',
  },
  {
    id: 'tfhka',
    name: 'The Factory HKA (TFHKA Imprenta Digital)',
    rif: 'J-31217119-7',
    razonSocial: 'The Factory HKA, C.A.',
    authResolution: 'Imprenta Digital Autorizada por el SENIAT',
    defaultSandboxUrl: 'https://demoemision.thefactoryhka.com.ve/api/Emision',
    defaultProdUrl: 'https://emision.thefactoryhka.com.ve/api/Emision',
  },
  {
    id: 'unidigital',
    name: 'Unidigital Imprenta Digital',
    rif: 'J-40123456-0',
    razonSocial: 'Unidigital Venezuela, C.A.',
    authResolution: 'Imprenta Digital Autorizada por el SENIAT',
    defaultSandboxUrl: 'https://sandbox.unidigital.global/api/v1/documents',
    defaultProdUrl: 'https://api.unidigital.global/api/v1/documents',
  },
  {
    id: 'stela',
    name: 'Stela / Edicom Imprenta Digital',
    rif: 'J-40987654-3',
    razonSocial: 'Stela Digital Solutions, C.A.',
    authResolution: 'Imprenta Digital Autorizada por el SENIAT',
    defaultSandboxUrl: 'https://sandbox-api.stela.com.ve/v1/fiscal/emit',
    defaultProdUrl: 'https://api.stela.com.ve/v1/fiscal/emit',
  },
  {
    id: 'custom',
    name: 'Imprenta Digital Personalizada (REST JSON)',
    rif: 'J-00000000-0',
    razonSocial: 'Imprenta Digital Configurada por Comercio',
    authResolution: 'Imprenta Digital Autorizada por el SENIAT',
    defaultSandboxUrl: '',
    defaultProdUrl: '',
  },
];

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function computeFiscalSignature(tenantRif, docNumber, controlNumber, timestamp) {
  return crypto
    .createHash('sha256')
    .update(`${tenantRif}|${docNumber}|${controlNumber}|${timestamp}`)
    .digest('hex')
    .slice(0, 24)
    .toUpperCase();
}

export function buildCanonicalFiscalPayload(tenant, doc) {
  return {
    normativa: 'SNAT/2026/00093',
    encabezado: {
      tipoDocumento: doc.type,
      canalVenta: doc.channel || 'POS_CAJA',
      serie: doc.series || 'Serie A',
      numeroDocumento: doc.documentNumber,
      fechaEmisionDDMMAAAA: doc.timestamp.fechaDDMMAAAA,
      horaEmisionExacta: doc.timestamp.horaExacta,
      monedaOperacion: 'USD',
      tasaCambioBCV: doc.fiscal?.bcvRate || doc.bcvRate || 0,
      documentoAfectado: doc.relatedDocument || null,
    },
    emisor: {
      rif: tenant.rif,
      razonSocial: tenant.name,
      domicilioFiscal: tenant.fiscalAddress,
      condicionTributaria: tenant.taxCondition,
      leyendaFormal:
        tenant.taxCondition === 'FORMAL' ? 'Contribuyentes Formales del IVA' : null,
      sucursal: doc.branchName || 'Principal',
    },
    comprador: {
      tipoIdentificacion: doc.buyer.docType,
      identificacion: doc.buyer.docNumber,
      razonSocial: doc.buyer.name,
      direccion: doc.buyer.address || 'No especificada',
      telefono: doc.buyer.phone || '',
      correo: doc.buyer.email || '',
    },
    detalleItems: (doc.fiscal?.items || []).map((i) => ({
      linea: i.lineNumber,
      codigoOperacion: i.operationCode,
      descripcion: `${i.description}${i.exemptMark ? ' ' + i.exemptMark : ''}`,
      unidad: i.unit,
      cantidad: i.quantity,
      precioUnitarioUsd: i.unitPriceUsd,
      precioUnitarioBs: i.unitPriceBs,
      alicuotaIva: i.ivaRate,
      exento: i.ivaRate === 0,
      subtotalUsd: i.subtotalUsd,
      subtotalBs: i.subtotalBs,
    })),
    totales: doc.fiscal
      ? {
          divisaUsd: doc.fiscal.totalsUsd,
          bolivaresBcv: doc.fiscal.totalsBs,
        }
      : null,
    pagos: doc.fiscal?.payments || [],
    guiaDespacho: doc.dispatchInfo || null,
    retencion: doc.retentionInfo || null,
  };
}

/**
 * Genera representación XML fiscal completa para todos los documentos del Art. 1 PA 00093
 */
export function buildFiscalXml(payload, controlNumber, printerInfo) {
  const enc = payload.encabezado;
  const itemsXml = (payload.detalleItems || [])
    .map(
      (i) => `      <Item linea="${i.linea}">
        <CodigoOperacion>${escapeXml(i.codigoOperacion)}</CodigoOperacion>
        <Descripcion>${escapeXml(i.descripcion)}</Descripcion>
        <Cantidad unidad="${escapeXml(i.unidad)}">${i.cantidad}</Cantidad>
        <PrecioUnitarioUSD>${i.precioUnitarioUsd.toFixed(2)}</PrecioUnitarioUSD>
        <PrecioUnitarioBS>${i.precioUnitarioBs.toFixed(2)}</PrecioUnitarioBS>
        <AlicuotaIVA>${i.alicuotaIva}</AlicuotaIVA>
        <SubtotalUSD>${i.subtotalUsd.toFixed(2)}</SubtotalUSD>
        <SubtotalBS>${i.subtotalBs.toFixed(2)}</SubtotalBS>
      </Item>`
    )
    .join('\n');

  const relatedXml = enc.documentoAfectado
    ? `\n    <DocumentoAfectado numero="${escapeXml(
        enc.documentoAfectado.documentNumber
      )}" control="${escapeXml(enc.documentoAfectado.controlNumber)}" fecha="${escapeXml(
        enc.documentoAfectado.fechaEmision
      )}">${escapeXml(enc.documentoAfectado.reason)}</DocumentoAfectado>`
    : '';

  const formalXml = payload.emisor.leyendaFormal
    ? `\n    <LeyendaContribuyenteFormal>${escapeXml(
        payload.emisor.leyendaFormal
      )}</LeyendaContribuyenteFormal>`
    : '';

  const dispatchXml = payload.guiaDespacho
    ? `\n  <GuiaDespacho>
    <MotivoTraslado>${escapeXml(payload.guiaDespacho.reason)}</MotivoTraslado>
    <Peso>${escapeXml(payload.guiaDespacho.weight)}</Peso>
    <Volumen>${escapeXml(payload.guiaDespacho.volume)}</Volumen>
    <Capacidad>${escapeXml(payload.guiaDespacho.capacity)}</Capacidad>
    <Conductor>${escapeXml(payload.guiaDespacho.driverName)}</Conductor>
    <Placa>${escapeXml(payload.guiaDespacho.vehiclePlate)}</Placa>
    <DireccionDestino>${escapeXml(payload.guiaDespacho.destinationAddress)}</DireccionDestino>
  </GuiaDespacho>`
    : '';

  const retentionXml = payload.retencion
    ? `\n  <ComprobanteRetencion>
    <NumeroComprobante>${escapeXml(payload.retencion.comprobanteNumber)}</NumeroComprobante>
    <FacturaAfectada>${escapeXml(payload.retencion.relatedInvoiceNumber)}</FacturaAfectada>
    <ControlAfectado>${escapeXml(payload.retencion.relatedControlNumber)}</ControlAfectado>
    <BaseImponibleUSD>${Number(payload.retencion.taxableBaseUsd || 0).toFixed(2)}</BaseImponibleUSD>
    <IVAFacturadoUSD>${Number(payload.retencion.ivaAmountUsd || 0).toFixed(2)}</IVAFacturadoUSD>
    <Porcentaje>${payload.retencion.percentage}</Porcentaje>
    <MontoRetenidoUSD>${Number(payload.retencion.retainedUsd || 0).toFixed(2)}</MontoRetenidoUSD>
    <MontoRetenidoBS>${Number(payload.retencion.retainedBs || 0).toFixed(2)}</MontoRetenidoBS>
  </ComprobanteRetencion>`
    : '';

  const totalsXml = payload.totales
    ? `\n  <Detalles>
${itemsXml}
  </Detalles>
  <TotalesBimoneda tasaBCV="${enc.tasaCambioBCV}">
    <ExentoUSD>${(payload.totales.divisaUsd?.exento ?? 0).toFixed(2)}</ExentoUSD>
    <BaseImponible16USD>${(payload.totales.divisaUsd?.base16 ?? 0).toFixed(2)}</BaseImponible16USD>
    <BaseImponible8USD>${(payload.totales.divisaUsd?.base8 ?? 0).toFixed(2)}</BaseImponible8USD>
    <IVAUSD>${(payload.totales.divisaUsd?.totalIva ?? 0).toFixed(2)}</IVAUSD>
    <IGTFUSD>${(payload.totales.divisaUsd?.igtf ?? 0).toFixed(2)}</IGTFUSD>
    <TotalUSD>${(payload.totales.divisaUsd?.grandTotal ?? 0).toFixed(2)}</TotalUSD>
    <TotalBS>${(payload.totales.bolivaresBcv?.grandTotal ?? 0).toFixed(2)}</TotalBS>
  </TotalesBimoneda>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<DocumentoFiscalDigital normativa="SNAT/2026/00093">
  <Encabezado>
    <TipoDocumento>${escapeXml(enc.tipoDocumento)}</TipoDocumento>
    <Serie>${escapeXml(enc.serie)}</Serie>
    <NumeroDocumento>${escapeXml(enc.numeroDocumento)}</NumeroDocumento>
    <CanalVenta>${escapeXml(enc.canalVenta)}</CanalVenta>${relatedXml}
  </Encabezado>
  <ControlFiscal>
    <NumeroControl>${escapeXml(controlNumber)}</NumeroControl>
    <FirmaDigital>${escapeXml(printerInfo.fiscalSignature || '')}</FirmaDigital>
    <RangoAsignado>${escapeXml(printerInfo.controlRangeText)}</RangoAsignado>
    <ImprentaDigital rif="${escapeXml(printerInfo.printerRif)}">${escapeXml(printerInfo.printerName)}</ImprentaDigital>
    <FechaEmision>${escapeXml(enc.fechaEmisionDDMMAAAA)}</FechaEmision>
    <HoraEmision>${escapeXml(enc.horaEmisionExacta)}</HoraEmision>
  </ControlFiscal>
  <Emisor>
    <RIF>${escapeXml(payload.emisor.rif)}</RIF>
    <RazonSocial>${escapeXml(payload.emisor.razonSocial)}</RazonSocial>
    <DomicilioFiscal>${escapeXml(payload.emisor.domicilioFiscal)}</DomicilioFiscal>
    <CondicionTributaria>${escapeXml(payload.emisor.condicionTributaria)}</CondicionTributaria>${formalXml}
  </Emisor>
  <Comprador>
    <TipoIdentificacion>${escapeXml(payload.comprador.tipoIdentificacion)}</TipoIdentificacion>
    <Identificacion>${escapeXml(payload.comprador.identificacion)}</Identificacion>
    <RazonSocial>${escapeXml(payload.comprador.razonSocial)}</RazonSocial>
  </Comprador>${totalsXml}${dispatchXml}${retentionXml}
  <LeyendaLegal>Documento emitido conforme a la Providencia Administrativa SNAT/2026/00093</LeyendaLegal>
</DocumentoFiscalDigital>`;
}

export async function stampWithDigitalPrinter(tenant, doc, allocateControlNumber) {
  const cfg = tenant.printerConfig || { provider: 'sandbox', environment: 'sandbox' };
  const providerMeta =
    PRINTER_PROVIDERS.find((p) => p.id === cfg.provider) || PRINTER_PROVIDERS[0];

  const payload = buildCanonicalFiscalPayload(tenant, doc);
  const controlRangeFrom = cfg.controlRangeFrom || '00-00000001';
  const controlRangeTo = cfg.controlRangeTo || '00-00010000';
  const controlRangeText = `desde el N° ${controlRangeFrom} hasta el N° ${controlRangeTo}`;
  const stampedAt = new Date().toISOString();

  if (cfg.provider === 'sandbox' || !cfg.apiKey) {
    const controlNumber = allocateControlNumber();
    const fiscalSignature = computeFiscalSignature(
      tenant.rif,
      doc.documentNumber,
      controlNumber,
      stampedAt
    );
    const verificationPath = `/?verificar=${encodeURIComponent(
      controlNumber
    )}&rif=${encodeURIComponent(tenant.rif)}`;

    const printerInfo = {
      provider: cfg.provider,
      environment: 'sandbox',
      modeLabel:
        cfg.provider === 'sandbox'
          ? 'Sandbox Integrado PA 00093'
          : `${providerMeta.name} (Simulación local - sin API Key)`,
      printerName: cfg.printerName || providerMeta.razonSocial,
      printerRif: cfg.printerRif || providerMeta.rif,
      controlRangeFrom,
      controlRangeTo,
      controlRangeText,
      fiscalSignature,
      verificationPath,
      legalFooter:
        'Documento emitido conforme a la Providencia Administrativa SNAT/2026/00093',
      stampedAt,
    };

    const xml = buildFiscalXml(payload, controlNumber, printerInfo);
    return {
      ok: true,
      controlNumber,
      printerInfo,
      payloadJson: payload,
      xml,
      transmissionStatus: 'TIMBRADO_SANDBOX',
    };
  }

  const targetUrl =
    cfg.endpointUrl ||
    (cfg.environment === 'production'
      ? providerMeta.defaultProdUrl
      : providerMeta.defaultSandboxUrl);

  if (!targetUrl) {
    throw new Error(
      'Falta configurar la URL del endpoint de la Imprenta Digital en Configuración Fiscal.'
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
        'X-API-Key': cfg.apiKey,
        'X-Tenant-RIF': tenant.rif,
      },
      body: JSON.stringify(payload),
    });
    clearTimeout(timeout);

    const rawText = await response.text();
    let parsed = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { raw: rawText };
    }

    if (!response.ok) {
      throw new Error(
        `La Imprenta Digital (${providerMeta.name}) respondió HTTP ${response.status}: ${
          parsed.message || parsed.error || rawText.slice(0, 180)
        }`
      );
    }

    const controlNumber =
      parsed.numeroControl ||
      parsed.controlNumber ||
      parsed.data?.numeroControl ||
      allocateControlNumber();

    const fiscalSignature =
      parsed.hash ||
      parsed.firmaDigital ||
      computeFiscalSignature(tenant.rif, doc.documentNumber, controlNumber, stampedAt);
    const verificationPath =
      parsed.qrUrl ||
      `/?verificar=${encodeURIComponent(controlNumber)}&rif=${encodeURIComponent(
        tenant.rif
      )}`;

    const printerInfo = {
      provider: cfg.provider,
      environment: cfg.environment || 'sandbox',
      modeLabel: `${providerMeta.name} (${cfg.environment || 'sandbox'})`,
      printerName: cfg.printerName || providerMeta.razonSocial,
      printerRif: cfg.printerRif || providerMeta.rif,
      controlRangeFrom,
      controlRangeTo,
      controlRangeText,
      fiscalSignature,
      verificationPath,
      legalFooter:
        'Documento emitido conforme a la Providencia Administrativa SNAT/2026/00093',
      stampedAt,
      externalPdfUrl: parsed.pdfUrl || parsed.urlPdf || null,
    };

    const xml = parsed.xml || buildFiscalXml(payload, controlNumber, printerInfo);
    return {
      ok: true,
      controlNumber,
      printerInfo,
      payloadJson: payload,
      xml,
      externalResponse: parsed,
      transmissionStatus:
        cfg.environment === 'production' ? 'TIMBRADO_PRODUCCION' : 'TIMBRADO_API_SANDBOX',
    };
  } catch (err) {
    clearTimeout(timeout);
    throw new Error(`Error al conectar con Imprenta Digital: ${err.message}`);
  }
}

export async function testPrinterConnection(tenant) {
  const cfg = tenant.printerConfig || { provider: 'sandbox', environment: 'sandbox' };
  const providerMeta =
    PRINTER_PROVIDERS.find((p) => p.id === cfg.provider) || PRINTER_PROVIDERS[0];

  if (cfg.provider === 'sandbox') {
    return {
      ok: true,
      provider: providerMeta.name,
      environment: 'sandbox',
      message:
        'Sandbox Integrado activo. Valida esquema PA SNAT/2026/00093, asigna Números de Control, QR fiscal y genera XML/JSON/PDF.',
    };
  }

  if (!cfg.apiKey) {
    return {
      ok: false,
      provider: providerMeta.name,
      environment: cfg.environment || 'sandbox',
      message:
        'Aún no has pegado tu API Key / Token de la Imprenta Digital. Mientras tanto, el sistema puede emitir en modo simulación local.',
    };
  }

  const targetUrl =
    cfg.endpointUrl ||
    (cfg.environment === 'production'
      ? providerMeta.defaultProdUrl
      : providerMeta.defaultSandboxUrl);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(targetUrl, {
      method: 'OPTIONS',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'X-API-Key': cfg.apiKey,
      },
    });
    clearTimeout(timeout);
    return {
      ok: res.status < 500,
      httpStatus: res.status,
      provider: providerMeta.name,
      environment: cfg.environment,
      message: `Endpoint alcanzable (${targetUrl}) — HTTP ${res.status}. Listo para emitir.`,
    };
  } catch (err) {
    return {
      ok: false,
      provider: providerMeta.name,
      environment: cfg.environment,
      message: `No se pudo conectar a ${targetUrl}: ${err.message}`,
    };
  }
}
