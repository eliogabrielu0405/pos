import React, { useMemo } from 'react';

/**
 * Genera una matriz visual estilo QR determinística (21x21 con patrones finder oficiales)
 * a partir de los datos fiscales del documento (N° Control + RIF + Firma) con enlace directo
 * al verificador público fiscal PA SNAT/2026/00093.
 */
function buildDeterministicQrMatrix(seedText) {
  const size = 21;
  const grid = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));

  function drawFinder(r0, c0) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        reserved[rr][cc] = true;
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        grid[rr][cc] = inBox && (border || inner);
      }
    }
  }

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    reserved[6][i] = true;
    reserved[i][6] = true;
    grid[6][i] = i % 2 === 0;
    grid[i][6] = i % 2 === 0;
  }

  // Hash FNV-1a stream para celdas de datos
  let hash = 2166136261;
  const str = String(seedText || 'PA00093');
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (reserved[r][c]) continue;
      const ch = str.charCodeAt((r * size + c) % str.length);
      hash ^= ch + r * 31 + c * 17;
      hash = Math.imul(hash, 16777619);
      grid[r][c] = (hash >>> 3) % 2 === 0;
    }
  }

  return grid;
}

export default function QrCodeSvg({ value, size = 84, href }) {
  const matrix = useMemo(() => buildDeterministicQrMatrix(value), [value]);
  const cells = matrix.length;

  const svg = (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${cells + 2} ${cells + 2}`}
      style={{
        background: 'white',
        border: '1px solid #cbd5e1',
        borderRadius: 6,
        display: 'block',
      }}
    >
      <rect width={cells + 2} height={cells + 2} fill="#ffffff" />
      {matrix.map((row, r) =>
        row.map((on, c) =>
          on ? (
            <rect
              key={`${r}-${c}`}
              x={c + 1}
              y={r + 1}
              width={1}
              height={1}
              fill="#0f172a"
            />
          ) : null
        )
      )}
    </svg>
  );

  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        title="Abrir Verificador Fiscal Público PA SNAT/2026/00093"
        style={{ display: 'inline-block' }}
      >
        {svg}
      </a>
    );
  }
  return svg;
}
