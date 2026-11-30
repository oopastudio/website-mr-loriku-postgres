// Code 128 (set B) barcodes as SVG, for labels. Scanners read it from any ASCII text such as SKUs and lot codes.

const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const STOP = 106;

/** Bar widths (alternating bar, space) for the text, including start, checksum and stop. */
export function code128Widths(text: string): number[] {
  const codes = [...text].map((ch) => {
    const c = ch.charCodeAt(0) - 32;
    if (c < 0 || c > 94) throw new Error('Code 128 set B only encodes printable ASCII');
    return c;
  });
  const check = (START_B + codes.reduce((sum, c, i) => sum + c * (i + 1), 0)) % 103;
  return [START_B, ...codes, check, STOP].flatMap((c) => [...PATTERNS[c]].map(Number));
}

/** An SVG barcode scaled to fill width × height (in any unit). */
export function code128Svg(text: string, width = 100, height = 30): string {
  const widths = code128Widths(text);
  const quiet = 10;
  const total = widths.reduce((a, b) => a + b, 0) + quiet * 2;
  let x = quiet;
  const bars: string[] = [];
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${w}" height="1"/>`);
    x += w;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 1" preserveAspectRatio="none" width="${width}" height="${height}" shape-rendering="crispEdges">${bars.join('')}</svg>`;
}

// ---- Per-variant label codes (29 Nov test, R2-M13) ----
// Imported SKUs are shared across sizes, so a label without a barcode can't fall back to the SKU. It uses an
// internal code made from the variant id instead: "ML" + the id, at least 6 digits (ML000123). The till and the
// stock finders read it back with variantIdFromCode.

const INTERNAL = /^ML(\d{6,})$/i;

/** The code printed on a variant's label: its barcode, or the internal per-variant code. */
export function variantLabelCode(v: { id: number; barcode?: string | null }): string {
  const bc = v.barcode?.trim();
  return bc || `ML${String(v.id).padStart(6, '0')}`;
}

/** The variant id in an internal label code (ML000123 → 123), or null when it isn't one. */
export function variantIdFromCode(code: string): number | null {
  const m = INTERNAL.exec(code.trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
