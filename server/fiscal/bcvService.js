/**
 * Servicio de sincronización con la tasa oficial del BCV (Banco Central de Venezuela)
 * Consulta API pública con respaldo seguro y opción de actualización manual.
 */

let cachedBcv = {
  rate: 52.45,
  source: 'Tasa BCV Referencial (Sincronizable)',
  updatedAt: new Date().toISOString(),
  isLive: false,
};

export function getCurrentBcvRate() {
  return cachedBcv;
}

export function setManualBcvRate(rate, note = 'Actualización manual BCV') {
  const parsed = Number(rate);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error('La tasa BCV debe ser un número mayor a 0.');
  }
  cachedBcv = {
    rate: Math.round(parsed * 10000) / 10000,
    source: note,
    updatedAt: new Date().toISOString(),
    isLive: false,
  };
  return cachedBcv;
}

export async function syncLiveBcvRate() {
  const endpoints = [
    {
      url: 'https://ve.dolarapi.com/v1/dolares/oficial',
      parse: (data) => Number(data?.promedio || data?.venta || data?.precio),
      label: 'BCV Oficial (DolarAPI VE)',
    },
    {
      url: 'https://pydolarve.org/api/v1/dollar?page=bcv',
      parse: (data) => Number(data?.monitors?.usd?.price),
      label: 'BCV Oficial (PyDolarVE)',
    },
  ];

  for (const ep of endpoints) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(ep.url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timeout);
      if (!res.ok) continue;
      const json = await res.json();
      const rate = ep.parse(json);
      if (Number.isFinite(rate) && rate > 1) {
        cachedBcv = {
          rate: Math.round(rate * 10000) / 10000,
          source: ep.label,
          updatedAt: new Date().toISOString(),
          isLive: true,
        };
        return { synced: true, ...cachedBcv };
      }
    } catch {
      // Intenta el siguiente proveedor
    }
  }

  return {
    synced: false,
    warning: 'No se pudo contactar la API pública del BCV. Se mantiene la tasa vigente.',
    ...cachedBcv,
  };
}
