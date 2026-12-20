/**
 * Motor de Cumplimiento Fiscal — Providencia Administrativa SNAT/2026/00093
 * (Vigencia plena: 19 de abril de 2027)
 */

export const FOREIGN_PAYMENT_METHODS = new Set([
  'USD_EFECTIVO',
  'ZELLE',
  'CRIPTO',
  'EUR_EFECTIVO',
  'PAYPAL',
  'BINANCE_USDT',
]);

export const PAYMENT_METHOD_LABELS = {
  BS_EFECTIVO: 'Bolívares Efectivo',
  PAGO_MOVIL: 'Pago Móvil (Bs)',
  PUNTO_VENTA: 'Punto de Venta / Débito (Bs)',
  BIOPAGO: 'BiopagoBDV (Bs)',
  TRANSFERENCIA_BS: 'Transferencia Bancaria (Bs)',
  USD_EFECTIVO: 'Divisas Efectivo (USD)',
  ZELLE: 'Zelle (USD)',
  BINANCE_USDT: 'Cripto / USDT',
  PAYPAL: 'PayPal (USD)',
  EUR_EFECTIVO: 'Divisas Efectivo (EUR)',
};

export function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Formatea fecha y hora exacta en zona horaria de Venezuela (UTC-4)
 * según PA SNAT/2026/00093:
 * - Fecha: DDMMAAAA (8 dígitos)
 * - Hora: HH.MM.SS a.m. / p.m.
 */
export function getVenezuelaTimestamp(dateObj = new Date()) {
  const veDate = new Date(
    dateObj.toLocaleString('en-US', { timeZone: 'America/Caracas' })
  );
  const dd = String(veDate.getDate()).padStart(2, '0');
  const mm = String(veDate.getMonth() + 1).padStart(2, '0');
  const yyyy = String(veDate.getFullYear());

  let hours = veDate.getHours();
  const ampm = hours >= 12 ? 'p.m.' : 'a.m.';
  hours = hours % 12;
  if (hours === 0) hours = 12;

  const hh = String(hours).padStart(2, '0');
  const min = String(veDate.getMinutes()).padStart(2, '0');
  const ss = String(veDate.getSeconds()).padStart(2, '0');

  return {
    iso: dateObj.toISOString(),
    fechaISO: `${yyyy}-${mm}-${dd}`,
    fechaDDMMAAAA: `${dd}${mm}${yyyy}`,
    fechaLegible: `${dd}/${mm}/${yyyy}`,
    horaExacta: `${hh}.${min}.${ss} ${ampm}`,
    periodoAAAAMM: `${yyyy}${mm}`,
    periodoMes: `${yyyy}-${mm}`,
  };
}

/**
 * Valida y normaliza RIF venezolano (J-12345678-9) o Cédula (V-18456789) / Pasaporte
 */
export function validateBuyerId(docType, docNumber) {
  const raw = String(docNumber || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!raw) return { valid: false, error: 'Número de identificación requerido.' };

  if (docType === 'RIF') {
    const compact = raw.replace(/-/g, '');
    // En Venezuela el RIF estándar tiene 1 letra + 8 dígitos base + 1 dígito verificador (9 dígitos totales)
    const match9 = compact.match(/^([JGVEPC])(\d{8})(\d)$/);
    if (match9) {
      return {
        valid: true,
        normalized: `${match9[1]}-${match9[2]}-${match9[3]}`,
      };
    }
    const matchShort = compact.match(/^([JGVEPC])(\d{7,8})$/);
    if (matchShort) {
      return {
        valid: true,
        normalized: `${matchShort[1]}-${matchShort[2]}`,
      };
    }
    return {
      valid: false,
      error: 'Formato de RIF inválido (ej. J-12345678-9 o V-12345678-0).',
    };
  }

  if (docType === 'CEDULA') {
    const compact = raw.replace(/-/g, '');
    const match = compact.match(/^([VE])?(\d{6,9})$/);
    if (!match) {
      return { valid: false, error: 'Formato de Cédula inválido (ej. V-18456789).' };
    }
    const letter = match[1] || 'V';
    const digits = match[2];
    return { valid: true, normalized: `${letter}-${digits}` };
  }

  if (docType === 'PASAPORTE') {
    if (raw.length < 5 || !/^[A-Z0-9-]+$/.test(raw)) {
      return { valid: false, error: 'Número de pasaporte inválido (mín. 5 caracteres).' };
    }
    return { valid: true, normalized: raw };
  }

  return { valid: true, normalized: raw };
}

/**
 * Calcula totales fiscales bimoneda (USD + Bs a tasa BCV) conforme a Art. 8 num. 12:
 * - Discrimina Exento (E), Base Imponible 16%, Base Imponible 8%
 * - Si el emisor es Contribuyente Formal, IVA = 0 y aplica leyenda obligatoria
 * - Calcula IGTF (3%) exclusivamente sobre el monto pagado en divisas/cripto
 * - Calcula total pagado, vuelto (cambio) y faltante para validación estricta en caja
 */
export function calculateFiscalTotals({
  items = [],
  payments = [],
  bcvRate = 36.5,
  taxCondition = 'ORDINARIO',
  igtfEnabled = true,
}) {
  const isFormal = taxCondition === 'FORMAL';
  const rate = Number(bcvRate) > 0 ? Number(bcvRate) : 36.5;

  let exentoUsd = 0;
  let base16Usd = 0;
  let base8Usd = 0;

  const normalizedItems = items.map((item, idx) => {
    const qty = Number(item.quantity);
    const unitUsd = Number(item.unitPriceUsd);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error(
        `Cantidad inválida en la línea ${idx + 1} (${item.name || 'Producto'}). Debe ser mayor a 0.`
      );
    }
    if (!Number.isFinite(unitUsd) || unitUsd < 0) {
      throw new Error(
        `Precio unitario inválido en la línea ${idx + 1} (${item.name || 'Producto'}).`
      );
    }

    const lineSubtotalUsd = round2(qty * unitUsd);
    const rawTaxRate = isFormal ? 0 : Number(item.ivaRate ?? 16);
    const taxRate = rawTaxRate === 8 ? 8 : rawTaxRate === 16 ? 16 : 0;
    const isExempt = taxRate === 0;

    if (isExempt) {
      exentoUsd = round2(exentoUsd + lineSubtotalUsd);
    } else if (taxRate === 8) {
      base8Usd = round2(base8Usd + lineSubtotalUsd);
    } else {
      base16Usd = round2(base16Usd + lineSubtotalUsd);
    }

    const lineTaxUsd = round2(lineSubtotalUsd * (taxRate / 100));
    const lineTotalUsd = round2(lineSubtotalUsd + lineTaxUsd);

    return {
      lineNumber: idx + 1,
      productId: item.productId || null,
      operationCode: item.code || item.sku || `OP-${String(idx + 1).padStart(3, '0')}`,
      description: item.name || item.description || 'Producto/Servicio',
      unit: item.unit || 'UND',
      quantity: qty,
      unitPriceUsd: round2(unitUsd),
      unitPriceBs: round2(unitUsd * rate),
      subtotalUsd: lineSubtotalUsd,
      subtotalBs: round2(lineSubtotalUsd * rate),
      ivaRate: taxRate,
      exemptMark: isExempt ? '(E)' : '',
      taxUsd: lineTaxUsd,
      taxBs: round2(lineTaxUsd * rate),
      totalUsd: lineTotalUsd,
      totalBs: round2(lineTotalUsd * rate),
    };
  });

  const subtotalUsd = round2(exentoUsd + base16Usd + base8Usd);
  const iva16Usd = round2(base16Usd * 0.16);
  const iva8Usd = round2(base8Usd * 0.08);
  const totalIvaUsd = round2(iva16Usd + iva8Usd);
  const totalBeforeIgtfUsd = round2(subtotalUsd + totalIvaUsd);

  let foreignPaidUsd = 0;
  let localPaidUsd = 0;

  const normalizedPayments = (payments || [])
    .filter((p) => Number(p.amountUsd || 0) > 0)
    .map((p) => {
      const amountUsd = round2(Number(p.amountUsd || 0));
      if (amountUsd < 0) {
        throw new Error('Los montos de pago no pueden ser negativos.');
      }
      const isForeign = FOREIGN_PAYMENT_METHODS.has(p.method);
      if (isForeign) {
        foreignPaidUsd = round2(foreignPaidUsd + amountUsd);
      } else {
        localPaidUsd = round2(localPaidUsd + amountUsd);
      }
      return {
        method: p.method,
        label: PAYMENT_METHOD_LABELS[p.method] || p.method,
        reference: p.reference || '',
        isForeign,
        amountUsd,
        amountBs: round2(amountUsd * rate),
      };
    });

  // La base imponible de IGTF 3% es la porción de la factura efectivamente pagada en divisas
  const remainingAfterLocalUsd = Math.max(0, round2(totalBeforeIgtfUsd - localPaidUsd));
  const igtfBaseUsd =
    igtfEnabled && foreignPaidUsd > 0
      ? round2(Math.min(foreignPaidUsd, totalBeforeIgtfUsd))
      : 0;
  const igtfUsd = round2(igtfBaseUsd * 0.03);
  const grandTotalUsd = round2(totalBeforeIgtfUsd + igtfUsd);

  const totalPaidUsd = round2(foreignPaidUsd + localPaidUsd);
  const shortfallUsd =
    totalPaidUsd + 0.01 < grandTotalUsd ? round2(grandTotalUsd - totalPaidUsd) : 0;
  const changeUsd =
    totalPaidUsd > grandTotalUsd ? round2(totalPaidUsd - grandTotalUsd) : 0;

  return {
    bcvRate: rate,
    isFormalContributor: isFormal,
    formalLegend: isFormal ? 'Contribuyentes Formales del IVA' : null,
    items: normalizedItems,
    payments: normalizedPayments,
    remainingAfterLocalUsd,
    totalsUsd: {
      exento: exentoUsd,
      base16: base16Usd,
      base8: base8Usd,
      subtotal: subtotalUsd,
      iva16: iva16Usd,
      iva8: iva8Usd,
      totalIva: totalIvaUsd,
      totalBeforeIgtf: totalBeforeIgtfUsd,
      igtfBase: igtfBaseUsd,
      igtf: igtfUsd,
      grandTotal: grandTotalUsd,
      foreignPaid: foreignPaidUsd,
      localPaid: localPaidUsd,
      totalPaid: totalPaidUsd,
      shortfall: shortfallUsd,
      change: changeUsd,
    },
    totalsBs: {
      exento: round2(exentoUsd * rate),
      base16: round2(base16Usd * rate),
      base8: round2(base8Usd * rate),
      subtotal: round2(subtotalUsd * rate),
      iva16: round2(iva16Usd * rate),
      iva8: round2(iva8Usd * rate),
      totalIva: round2(totalIvaUsd * rate),
      totalBeforeIgtf: round2(totalBeforeIgtfUsd * rate),
      igtfBase: round2(igtfBaseUsd * rate),
      igtf: round2(igtfUsd * rate),
      grandTotal: round2(grandTotalUsd * rate),
      totalPaid: round2(totalPaidUsd * rate),
      shortfall: round2(shortfallUsd * rate),
      change: round2(changeUsd * rate),
    },
  };
}

/**
 * Genera número de comprobante de retención IVA/ISLR de 14 caracteres: AAAAMMSSSSSSSS
 */
export function generateRetentionNumber(sequenceNumber, dateObj = new Date()) {
  const { periodoAAAAMM } = getVenezuelaTimestamp(dateObj);
  const seq = String(sequenceNumber).padStart(8, '0').slice(-8);
  return `${periodoAAAAMM}${seq}`;
}
