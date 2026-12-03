'use client';

// Front, back, left side and right side of the garment, with the chosen embroidery positions marked
// (Han, 3 Dec 2026: "there must be side view, left and right"). Sleeves are on the side views. Left and right
// are the wearer's: on the front view the wearer's left chest is on the viewer's right. Tapping a spot toggles
// the logo there; the chips under the views are the keyboard and screen-reader way to do the same.

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { defaultSleeve, ownStyle, sizeFraction, spotAreaCm, type GarmentStyle, type Sleeve } from '@/lib/embroidery-shared';

export type View = 'front' | 'back' | 'left' | 'right';
type Shape = 'top' | 'cap';
const VIEWS: { id: View; label: string }[] = [
  { id: 'front', label: 'Front' },
  { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left side' },
  { id: 'right', label: 'Right side' },
];

// Where each position sits: view and centre in the 200 × 220 drawing
const SPOTS: Record<Shape, Record<string, { view: View; x: number; y: number }>> = {
  top: {
    'Left chest': { view: 'front', x: 122, y: 66 },
    'Right chest': { view: 'front', x: 78, y: 66 },
    Chest: { view: 'front', x: 100, y: 78 },
    Pocket: { view: 'front', x: 100, y: 150 },
    Front: { view: 'front', x: 100, y: 110 },
    Back: { view: 'back', x: 100, y: 92 },
    'Back of neck': { view: 'back', x: 100, y: 46 },
    'Left arm': { view: 'left', x: 100, y: 54 },
    'Left sleeve': { view: 'left', x: 100, y: 54 },
    'Right arm': { view: 'right', x: 100, y: 54 },
    'Right sleeve': { view: 'right', x: 100, y: 54 },
  },
  cap: {
    Front: { view: 'front', x: 100, y: 95 },
    Back: { view: 'back', x: 100, y: 100 },
    Side: { view: 'left', x: 92, y: 98 },
  },
};

// ---------- (Han, 3 Dec 2026: better mockup) garment colour ----------

// Common garment colour names → fabric colour. Matched by the longest name found in the colour (its first part
// before a "/", so "Orange/Navy" is orange); hi-vis items get the fluoro shades. Unknown colours are white.
const COLOURS: Record<string, string> = {
  white: '#ffffff', 'off white': '#f4f1ea', ivory: '#f4f0e4', cream: '#f1ead8', natural: '#ece5d6',
  black: '#1d1d1f', charcoal: '#3c3e42', graphite: '#4a4c51', 'dark grey': '#55585d', 'dark gray': '#55585d',
  grey: '#9b9ea3', gray: '#9b9ea3', marle: '#b3b5b8', 'light grey': '#cdd0d3', 'light gray': '#cdd0d3', ash: '#d3d4d4', silver: '#c3c5c8', heather: '#b8babd',
  navy: '#1f2a44', midnight: '#1b2236', royal: '#2852a8', blue: '#2f5fb3', cobalt: '#1f4fa8', denim: '#3c5a7d',
  'sky': '#9cc4e8', 'light blue': '#a9cbe8', 'baby blue': '#b5d3ee', aqua: '#2fb5c0', turquoise: '#22a6b3', teal: '#11777b', petrol: '#1f5662',
  bottle: '#1e4a35', forest: '#244f39', green: '#2e7d46', kelly: '#2a9a4c', emerald: '#13835a', olive: '#5c5b35', army: '#4f5434', mint: '#a9dcc3', lime: '#9ccc3c',
  khaki: '#b8a678', stone: '#cbbf9f', sand: '#d7c9a6', beige: '#d9ccb2', taupe: '#8f8170', brown: '#5b3f2c', chocolate: '#4b3326', tan: '#b48a5f',
  red: '#c62a2a', 'vintage red': '#a5332f', scarlet: '#c8232c', cardinal: '#8c1c2c', maroon: '#6b1f2b', burgundy: '#6a1d2d', wine: '#651f30',
  orange: '#ec6a1c', rust: '#a8482a', yellow: '#f4d02c', gold: '#e0a628', mustard: '#d1a333',
  pink: '#f0a8c4', 'hot pink': '#e0408a', fuchsia: '#c41d73', magenta: '#c0237a', coral: '#f07a68', purple: '#5c2c87', violet: '#6c3c9c', lavender: '#bcaad8', lilac: '#c4b0db',
};
const FLUORO: Record<string, string> = { yellow: '#e3f22a', lime: '#d4f023', orange: '#ff6b12', green: '#9be22a', pink: '#ff4f9a' };

/** The fabric colour for a variant's colour name; `title` is the product's, to spot hi-vis items. */
export function garmentHex(colour: string | null | undefined, title = ''): string {
  const name = (colour ?? '').toLowerCase().split('/')[0].replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) return '#ffffff';
  const fluoro = /hi[\s-]?vis|fluoro|neon|safety/i.test(`${colour} ${title}`);
  const keys = Object.keys(fluoro ? { ...COLOURS, ...FLUORO } : COLOURS).filter((k) => new RegExp(`(^| )${k}( |$)`).test(name));
  const best = keys.sort((a, b) => b.length - a.length)[0];
  if (!best) return '#ffffff';
  return (fluoro && FLUORO[best]) || COLOURS[best];
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (hex: string, to: string, k: number) => `#${rgb(hex).map((c, i) => Math.round(c + (rgb(to)[i] - c) * k).toString(16).padStart(2, '0')).join('')}`;
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** CSS variables that colour the drawing: fabric, its lines and stitching, and the spot outlines and thread on it.
 *  Dark fabric gets lighter lines so the drawing stays readable. */
function palette(fill: string): CSSProperties {
  const white = fill.toLowerCase() === '#ffffff';
  const dark = luminance(fill) < 0.18;
  const ink = dark ? '#ffffff' : '#000000';
  return {
    '--g-fill': fill,
    '--g-shade': white ? '#f6f4f1' : mix(fill, '#000000', dark ? 0.22 : 0.05),
    '--g-inner': white ? '#ebe7e1' : mix(fill, '#000000', dark ? 0.35 : 0.14),
    '--g-sleeve': white ? '#fbfaf8' : mix(fill, '#000000', 0.02),
    '--g-line': white ? '#8a8a8a' : mix(fill, ink, dark ? 0.42 : 0.45),
    '--g-soft': white ? '#c4c4c4' : mix(fill, ink, dark ? 0.24 : 0.22),
    '--g-stitch': white ? '#bdbab5' : mix(fill, ink, dark ? 0.3 : 0.26),
    '--g-btn': white ? '#c4c4c4' : mix(fill, ink, dark ? 0.35 : 0.28),
    '--g-spot': white ? '#9a9a9a' : mix(fill, ink, dark ? 0.6 : 0.45),
    '--g-thread': dark ? '#ffffff' : '#111111',
    '--g-ph': white ? '#9a9a9a' : mix(fill, ink, dark ? 0.55 : 0.45),
    // (Han, 3 Dec 2026: garment styles) silver-grey reflective tape on hi-vis, and drawcords
    '--g-tape': '#c9ccd1',
    '--g-cord': white ? '#9a9a9a' : mix(fill, ink, dark ? 0.5 : 0.4),
  } as CSSProperties;
}

// ---------- (Han, 3 Dec 2026: better mockup) drawing helpers ----------

type P = [number, number];
const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const quad = (a: P, c: P, b: P, t: number): P => lerp(lerp(a, c, t), lerp(c, b, t), t);
const f = (n: number) => Math.round(n * 100) / 100;
/** Short lines across a band, from edge `a` to edge `b` (each a straight line or a quadratic curve): the rib knit. */
function ribs(a: P[], b: P[], n: number, from = 0.06, to = 0.94) {
  const at = (e: P[], t: number) => (e.length === 3 ? quad(e[0], e[1], e[2], t) : lerp(e[0], e[1], t));
  let d = '';
  for (let i = 0; i < n; i++) {
    const t = from + ((to - from) * i) / (n - 1);
    const p = at(a, t);
    const q = at(b, t);
    d += `M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}`;
  }
  return d;
}
/** A straight line from a to b moved `by` units sideways and trimmed at both ends: a row of topstitching. */
function offset(a: P, b: P, by: number, trim = 0.05) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nx = -(b[1] - a[1]) / len * by;
  const ny = (b[0] - a[0]) / len * by;
  const p = lerp(a, b, trim);
  const q = lerp(a, b, 1 - trim);
  return `M${f(p[0] + nx)} ${f(p[1] + ny)}L${f(q[0] + nx)} ${f(q[1] + ny)}`;
}

// ---------- (Han, 3 Dec 2026: garment styles) a drawing for each kind of top and each sleeve length ----------
// Every style keeps the same chest (x 58–142), shoulders and neck as the polo, so the shared spots land on the garment
// and the real-size maths stay true. The wearer's right half is drawn once and mirrored for the left.

const MIRROR = 'translate(200 0) scale(-1 1)';
/** The viewer's-left half, then the same mirrored for the right. */
function Both({ children }: { children: ReactNode }) {
  return <>{children}<g transform={MIRROR}>{children}</g></>;
}

// Short sleeves (viewer's left): shoulder 52,40 → hem → underarm 60,80. The polo's hem band is CUFF → BAND.
const CUFF: P[] = [[18, 86], [42, 100]];
const BAND: P[] = [[23, 79], [46, 93]];
const SLEEVE_RIBS = ribs(CUFF, BAND, 14);
const SLEEVE_STITCH = offset(BAND[0], BAND[1], -1.8, 0.07);
const SHORT_D = 'M52 40 L18 86 L42 100 L60 80 L62 60 Z';
// A work shirt's short sleeve is a little longer and looser, with a plain turned hem
const SHIRT_HEM: P[] = [[15.5, 90.5], [42.6, 104]];
const SHIRT_SHORT_D = 'M52 40 L15.5 90.5 L42.6 104 L60 80 L62 60 Z';
// Long sleeves angle down beside the body to the wrist; the cuff is LONG_CUFF_TOP → LONG_CUFF_BOT
const LONG_D = 'M52 40 Q36 64 30 150 L27.4 180.5 L47 182.5 L49.4 150 Q53 112 60 80 L62 60 Z';
const LONG_CUFF_TOP: P[] = [[28.6, 166], [48.2, 167.4]];
const LONG_CUFF_BOT: P[] = [[27.4, 180.5], [47, 182.5]];
const LONG_RIBS = ribs(LONG_CUFF_BOT, LONG_CUFF_TOP, 10, 0.08, 0.92);

const seg = (e: P[]) => `M${e[0][0]} ${e[0][1]}L${e[1][0]} ${e[1][1]}`;

/** One sleeve, viewer's left, with its hem or cuff for the style. */
function Sleeve({ id, style, sleeve }: { id: string; style: GarmentStyle; sleeve: Sleeve }) {
  if (sleeve === 'none') return null;
  if (sleeve === 'long') {
    const rib = style !== 'workshirt';
    return (
      <>
        <path d={LONG_D} />
        <path d={LONG_D} className="is-tone ml-emb__depth" style={{ fill: `url(#${id}-under-long)` }} />
        {/* an elbow crease */}
        <path d="M37.6 118 Q42 121 46.6 119.4" className="is-line is-soft" />
        <path d={seg(LONG_CUFF_TOP)} className="is-line" />
        {rib ? (
          <>
            <path d={LONG_RIBS} className="is-rib" />
            <path d={offset(LONG_CUFF_TOP[0], LONG_CUFF_TOP[1], 1.8, 0.06)} className="is-stitch" />
          </>
        ) : (
          <>
            {/* a buttoned shirt cuff, the sleeve placket above it with its button, and two pleats */}
            <path d={offset(LONG_CUFF_TOP[0], LONG_CUFF_TOP[1], -1.6, 0.06) + offset(LONG_CUFF_BOT[0], LONG_CUFF_BOT[1], 1.6, 0.06)} className="is-stitch" />
            <path d="M38.6 166.6 L39.6 142" className="is-line is-soft" />
            <path d="M40.4 166.4 L41.3 143.4" className="is-stitch" />
            <path d="M42.6 167 L43.2 160.4 M45 167.2 L45.5 161" className="is-line is-soft" />
            <path d="M31.2 174 a1.7 1.7 0 1 0 3.4 0 a1.7 1.7 0 1 0 -3.4 0 Z" className="is-btn" />
            <path d="M38.2 152 a1.2 1.2 0 1 0 2.4 0 a1.2 1.2 0 1 0 -2.4 0 Z" className="is-btn" />
          </>
        )}
      </>
    );
  }
  if (style === 'workshirt') {
    return (
      <>
        <path d={SHIRT_SHORT_D} />
        <polygon className="ml-emb__depth" points="52,40 15.5,90.5 42.6,104 60,80" fill={`url(#${id}-under)`} />
        <path d={offset(SHIRT_HEM[0], SHIRT_HEM[1], -3.4, 0.05)} className="is-stitch" />
      </>
    );
  }
  return (
    <>
      <path d={SHORT_D} />
      <polygon className="ml-emb__depth" points="52,40 18,86 42,100 60,80" fill={`url(#${id}-under)`} />
      {style === 'tshirt' ? (
        // a plain hem with double-needle stitching
        <path d={offset(CUFF[0], CUFF[1], -2.6, 0.05) + offset(CUFF[0], CUFF[1], -4, 0.05)} className="is-stitch" />
      ) : (
        <>
          <path d={seg(BAND)} className="is-line" />
          <path d={SLEEVE_RIBS} className="is-rib" />
          <path d={SLEEVE_STITCH} className="is-stitch" />
        </>
      )}
    </>
  );
}

// The body from the front or back: neck depth by style; a work shirt has a curved shirt-tail hem
const NECK_FRONT: Partial<Record<GarmentStyle, number>> = { polo: 42, tshirt: 54, workshirt: 40, jacket: 36, hoodie: 40 };
function bodyPath(style: GarmentStyle, front: boolean) {
  if (style === 'vest') {
    const sides = 'L61 29 C64 52 64 82 52 100 L55 200 Q100 205 145 200 L148 100 C136 82 136 52 139 29 L116 24';
    return front ? `M100 76 L84 24 ${sides} Z` : `M84 24 ${sides} Q100 32 84 24 Z`;
  }
  if (style === 'apron') return APRON_D;
  const hem = style === 'workshirt' ? 'L58.3 183 C60 200 78 206 100 206 C122 206 140 200 141.7 183' : 'L58 200 Q100 207 142 200';
  return `M80 26 Q66 30 52 40 Q58 62 60 80 ${hem} L140 80 Q142 62 148 40 Q134 30 120 26 Q100 ${front ? NECK_FRONT[style] ?? 42 : 31} 80 26 Z`;
}

/** Soft depth: shading from transparent black (and a faint highlight), so it suits every fabric colour. */
function Depth({ id, view, wide = false }: { id: string; view: View; wide?: boolean }) {
  const [a, b] = wide ? [48, 152] : [56, 144];
  return (
    <>
      <defs>
        <linearGradient id={`${id}-edge`} gradientUnits="userSpaceOnUse" x1={a + 2} x2={b - 2} y1="0" y2="0">
          <stop offset="0" stopOpacity=".1" /><stop offset=".2" stopOpacity="0" /><stop offset=".8" stopOpacity="0" /><stop offset="1" stopOpacity=".1" />
        </linearGradient>
        <radialGradient id={`${id}-neck`}><stop offset="0" stopOpacity=".1" /><stop offset="1" stopOpacity="0" /></radialGradient>
        <radialGradient id={`${id}-lit`}><stop offset="0" stopColor="#fff" stopOpacity=".09" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
        <linearGradient id={`${id}-hem`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="176" y2="206"><stop offset="0" stopOpacity="0" /><stop offset="1" stopOpacity=".06" /></linearGradient>
      </defs>
      <g clipPath={`url(#${id}-body)`} className="ml-emb__depth">
        <rect x={a} y="10" width={b - a} height="200" fill={`url(#${id}-edge)`} />
        <rect x={a} y="176" width={b - a} height="34" fill={`url(#${id}-hem)`} />
        <ellipse cx="100" cy="100" rx="40" ry="62" fill={`url(#${id}-lit)`} />
        {!wide && <ellipse cx="100" cy={view === 'front' ? 36 : 31} rx="30" ry="12" fill={`url(#${id}-neck)`} />}
      </g>
    </>
  );
}

/** Gradients the sleeves share (userSpaceOnUse, so they suit the mirrored sleeve too). */
const SleeveDefs = ({ id }: { id: string }) => (
  <defs>
    <linearGradient id={`${id}-under`} gradientUnits="userSpaceOnUse" x1="51" y1="90" x2="43" y2="82.5"><stop offset="0" stopOpacity=".12" /><stop offset="1" stopOpacity="0" /></linearGradient>
    <linearGradient id={`${id}-under-long`} gradientUnits="userSpaceOnUse" x1="56" y1="112" x2="42" y2="110"><stop offset="0" stopOpacity=".1" /><stop offset="1" stopOpacity="0" /></linearGradient>
  </defs>
);

// Reflective tape on the hi-vis vest: two bands around the body and braces over the shoulders, 5 cm wide
const TAPE_BANDS = [142, 166];
const TAPE_W = 7.5;
function Tape({ id }: { id: string }) {
  const band = (y: number) => `M40 ${y} L160 ${y} L160 ${y + TAPE_W} L40 ${y + TAPE_W} Z`;
  const brace = (x: number) => `M${x} 10 L${x + TAPE_W} 10 L${x + TAPE_W} ${TAPE_BANDS[0]} L${x} ${TAPE_BANDS[0]} Z`;
  const edges = (x1: number, y1: number, x2: number, y2: number, across: boolean) =>
    across ? `M${x1} ${y1 + 1.2} L${x2} ${y1 + 1.2} M${x1} ${y2 - 1.2} L${x2} ${y2 - 1.2}` : `M${x1 + 1.2} ${y1} L${x1 + 1.2} ${y2} M${x2 - 1.2} ${y1} L${x2 - 1.2} ${y2}`;
  return (
    <g clipPath={`url(#${id}-body)`}>
      <Both>
        <path d={brace(63)} className="is-tape" />
        <path d={`M66.75 10 L66.75 ${TAPE_BANDS[0]}`} className="is-tape-shine" />
        <path d={edges(63, 10, 63 + TAPE_W, TAPE_BANDS[0], false)} className="is-stitch" />
      </Both>
      {TAPE_BANDS.map((y) => (
        <g key={y}>
          <path d={band(y)} className="is-tape" />
          <path d={`M40 ${y + TAPE_W / 2} L160 ${y + TAPE_W / 2}`} className="is-tape-shine" />
          <path d={edges(40, y, 160, y + TAPE_W, true)} className="is-stitch" />
        </g>
      ))}
    </g>
  );
}

// Bib apron: bib, curved sides to the waist, a skirt to the hem
const APRON_D = 'M72 46 L128 46 L128 54 Q131 92 152 104 L150 204 Q100 208 50 204 L48 104 Q69 92 72 54 Z';
function Apron({ id }: { id: string }) {
  return (
    <>
      <defs><clipPath id={`${id}-body`}><path d={APRON_D} /></clipPath></defs>
      {/* neck strap behind the bib, and the waist ties */}
      <path d="M75 46 L84 19 Q100 13 116 19 L125 46 L120.4 46 L112.4 23.6 Q100 18.6 87.6 23.6 L79.6 46 Z" className="is-shade" />
      <path d="M77.6 44 L85.6 21.2 Q100 15.8 114.4 21.2 L122.4 44" className="is-stitch" />
      <Both>
        <path d="M49.4 103 L31 107 Q24 109 24.6 118 L27 168 L32.4 168 L30.2 119 Q30.2 113.4 35 112.6 L49.6 109.6 Z" className="is-shade" />
        <path d="M27.4 164.6 L32 164.6" className="is-stitch" />
      </Both>
      <path d={APRON_D} />
      <Depth id={id} view="front" wide />
      {/* hems with topstitching, bar tacks where the strap and ties join */}
      <path d="M73.6 49.2 L126.4 49.2" className="is-stitch" />
      <Both>
        <path d="M74.2 54 Q71.6 93.8 50.6 106.4 M51 109 L52.6 200" className="is-stitch" />
        <path d="M73.8 47.6 L78.4 47.6 L78.4 52.4 L73.8 52.4 Z M51.4 104.6 L55.6 102.6 L56.4 107.4 L52 109 Z" className="is-stitch" />
      </Both>
      <path d="M52.6 200.4 Q100 204.2 147.4 200.4" className="is-stitch" />
      {/* the front pocket, with a pen slot */}
      <path d="M64 130 L136 130 L136 170 Q100 172.4 64 170 Z" className="is-tone ml-emb__depth" style={{ fill: 'rgba(0,0,0,.025)' }} />
      <path d="M64 130 L136 130 L136 170 Q100 172.4 64 170 Z" className="is-line" />
      <path d="M65.6 133 L134.4 133 M65.6 131.6 L65.6 168.6 M134.4 131.6 L134.4 168.6 M65.6 168.6 Q100 171 134.4 168.6 M121 133.6 L121 170.6" className="is-stitch" />
    </>
  );
}

/** A top from the front or back: sleeves, body, shading, then seams, hems, the neck and the style's details. */
function Top({ id, view, style, sleeve }: { id: string; view: 'front' | 'back'; style: GarmentStyle; sleeve: Sleeve }) {
  if (style === 'apron') return <Apron id={id} />;
  const front = view === 'front';
  const body = bodyPath(style, front);
  const sleeved = style !== 'vest' && sleeve !== 'none';
  const band = style === 'jacket' || style === 'hoodie'; // a rib hem band
  return (
    <>
      <defs><clipPath id={`${id}-body`}><path d={body} /></clipPath></defs>
      <SleeveDefs id={id} />
      {/* behind the body: the hoodie's hood, the vest's back seen through its V-neck */}
      {style === 'hoodie' && front && <path d="M72 40 Q62 14 100 14 Q138 14 128 40 Z" className="is-shade" />}
      {style === 'vest' && front && <path d="M84 24 Q100 32 116 24 L100 76 Z" className="is-inner" />}
      {sleeved && <Both><Sleeve id={id} style={style} sleeve={sleeve} /></Both>}
      <path d={body} />
      <Depth id={id} view={view} />
      {sleeved && (
        <>
          <path d="M52 40 Q58 62 60 80 M148 40 Q142 62 140 80" className="is-line" />
          <path d="M54.4 42 Q60.2 62 62.3 79 M145.6 42 Q139.8 62 137.7 79" className="is-stitch" />
          <path d="M78.5 29.6 Q66 33.4 55 41.6 M121.5 29.6 Q134 33.4 145 41.6" className="is-line is-soft is-seam" />
        </>
      )}
      {/* hem */}
      {style === 'polo' && <><path d="M59 191 Q100 198 141 191" className="is-line is-soft" /><path d="M59.2 195.2 Q100 202.2 140.8 195.2" className="is-stitch" /></>}
      {style === 'tshirt' && <path d="M59.2 194 Q100 201 140.8 194 M59.3 196.4 Q100 203.4 140.7 196.4" className="is-stitch" />}
      {style === 'workshirt' && <path d="M58.6 180 C60.8 196.6 78 202.6 100 202.6 C122 202.6 139.2 196.6 141.4 180" className="is-stitch" />}
      {band && (
        <>
          <path d={ribs([[58.2, 187], [100, 194], [141.8, 187]], [[58, 200], [100, 207], [142, 200]], 44, 0.01, 0.99)} className="is-rib" />
          <path d="M58.2 187 Q100 194 141.8 187" className="is-line" />
          <path d="M58.4 184.4 Q100 191.4 141.6 184.4" className="is-stitch" />
        </>
      )}
      {style === 'vest' && (
        <>
          <Tape id={id} />
          {/* bound edges: neck, armholes, hem; the front opening */}
          <Both><path d="M62.8 31 C65.8 53 65.8 82 54.4 99" className="is-stitch" /></Both>
          <path d="M57.4 196.4 Q100 201.2 142.6 196.4" className="is-stitch" />
          {front ? (
            <>
              <path d="M100 76 L100 202.6" className="is-line" />
              <path d="M86.4 26.4 L98.4 66 M113.6 26.4 L101.6 66" className="is-stitch" />
            </>
          ) : <path d="M85.6 27.4 Q100 34.4 114.4 27.4" className="is-stitch" />}
        </>
      )}
      {style === 'polo' && <PoloNeck front={front} />}
      {style === 'tshirt' && (front ? (
        <>
          {/* crew neck: the inside of the back neck, its rib band, and the front rib band with double-needle stitching */}
          <path d="M84 27.6 Q100 33 116 27.6 Q100 44 84 27.6 Z" className="is-inner" />
          <path d="M80 26 Q100 30 120 26 L116 27.6 Q100 33 84 27.6 Z" className="is-shade" />
          <path d={ribs([[80.8, 26.3], [100, 30], [119.2, 26.3]], [[84.4, 27.7], [100, 33], [115.6, 27.7]], 16, 0.05, 0.95)} className="is-rib" />
          <path d="M80 26 Q100 54 120 26 L116 27.6 Q100 44 84 27.6 Z" className="is-shade" />
          <path d={ribs([[80.4, 26.6], [100, 53.4], [119.6, 26.6]], [[84, 27.8], [100, 44.4], [116, 27.8]], 22, 0.04, 0.96)} className="is-rib" />
          <path d="M79.4 29.4 Q100 57 120.6 29.4 M79 31.4 Q100 59.4 121 31.4" className="is-stitch" />
        </>
      ) : (
        <>
          <path d="M80 26 Q100 31 120 26 L119.4 29.6 Q100 35 80.6 29.6 Z" className="is-shade" />
          <path d={ribs([[80.6, 26.4], [100, 31], [119.4, 26.4]], [[81, 29.4], [100, 34.8], [119, 29.4]], 22, 0.03, 0.97)} className="is-rib" />
          <path d="M81.2 31.6 Q100 37.2 118.8 31.6" className="is-stitch" />
        </>
      ))}
      {style === 'workshirt' && (front ? (
        <>
          {/* the collar stand behind, the button placket to the hem, two chest pockets with flaps */}
          <path d="M79 26 Q100 15 121 26 Q100 33 79 26 Z" className="is-shade" />
          <path d="M81.6 24.4 Q100 16.8 118.4 24.4" className="is-stitch" />
          <path d="M95.5 37 L95.5 205.9 M104.5 37 L104.5 205.9" className="is-line" />
          <path d="M96.9 40 L96.9 204 M103.1 40 L103.1 204" className="is-stitch" />
          {[50, 74, 98, 122, 146, 170, 194].map((y) => <path key={y} d={`M98.1 ${y} a1.9 1.9 0 1 0 3.8 0 a1.9 1.9 0 1 0 -3.8 0 Z`} className="is-btn" />)}
          <Both>
            <path d="M64 64 L92 64 L92 92.6 L89 96 L67 96 L64 92.6 Z" className="is-line" />
            <path d="M65.6 65 L65.6 92 L67.8 94.4 L88.2 94.4 L90.4 92 L90.4 65" className="is-stitch" />
            <path d="M63.4 57 L92.6 57 L92.6 65.6 L78 72 L63.4 65.6 Z" className="is-shade" />
            <path d="M65 58.6 L91 58.6 M65 64.6 L78 70.2 L91 64.6" className="is-stitch" />
            <path d="M76.6 67 a1.4 1.4 0 1 0 2.8 0 a1.4 1.4 0 1 0 -2.8 0 Z" className="is-btn" />
            {/* the pointed collar on its stand */}
            <path d="M80 26 Q90 33 99.2 36.6 L86.4 52 Q79.4 41 76.6 29 Z" className="is-shade is-collar" />
            <path d="M78.4 30.4 Q81 41 86.2 48.6 M88.4 49 L97 38.6" className="is-stitch" />
          </Both>
          <path d="M98.4 33.4 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0 Z" className="is-btn" />
        </>
      ) : (
        <>
          {/* the collar from the back, the back yoke and a box pleat under it */}
          <path d="M78 25 Q100 19 122 25 L123.4 34 Q100 40 76.6 34 Z" className="is-shade" />
          <path d="M77.4 31.6 Q100 37.6 122.6 31.6" className="is-stitch" />
          <path d="M54.6 54 Q100 59 145.4 54" className="is-line is-soft is-seam" />
          <path d="M55 56.2 Q100 61.2 145 56.2" className="is-stitch" />
          <path d="M95.6 59 L96.4 72 M104.4 59 L103.6 72" className="is-line is-soft" />
        </>
      ))}
      {style === 'jacket' && (front ? (
        <>
          {/* the stand collar zipped up, the inside of its back above; zip to the hem; side pockets */}
          <path d="M78.5 16 Q100 11 121.5 16 Q100 22 78.5 16 Z" className="is-inner" />
          <path d="M79.5 27 Q100 37 120.5 27 L121.5 16 Q100 22 78.5 16 Z" className="is-shade" />
          <path d="M79.4 19.4 Q100 25.4 120.6 19.4" className="is-stitch" />
          <Zip from={21} />
          <path d="M54.6 54 Q76 57 97.6 57 M102.4 57 Q124 57 145.4 54" className="is-line is-soft is-seam" />
          <path d="M55 56.2 Q76 59.2 97.4 59.2 M102.6 59.2 Q124 59.2 145 56.2" className="is-stitch" />
          <Both>
            <path d="M64.4 134 L70 132.4 L76.6 163 L71 164.6 Z" className="is-shade" />
            <path d="M66.2 135.4 L72.2 162.4" className="is-stitch" />
          </Both>
        </>
      ) : (
        <>
          <path d="M78 16 Q100 11 122 16 L121 27 Q100 32 79 27 Z" className="is-shade" />
          <path d="M79.4 24.4 Q100 29 120.6 24.4" className="is-stitch" />
          <path d="M54.6 54 Q100 59 145.4 54" className="is-line is-soft is-seam" />
          <path d="M55 56.2 Q100 61.2 145 56.2" className="is-stitch" />
        </>
      ))}
      {style === 'hoodie' && !front && (
        <>
          {/* the hood lying down over the upper back, with its centre seam */}
          <path d="M77 27 Q100 34 123 27 Q131 50 112 70 Q100 78 88 70 Q69 50 77 27 Z" className="is-shade" />
          <path d="M100 32.4 L100 76" className="is-line is-soft is-seam" />
          <path d="M98.4 33 L98.4 74.6 M101.6 33 L101.6 74.6" className="is-stitch" />
          <path d="M79.6 30.4 Q72.6 50 89.6 67.6 Q100 74.8 110.4 67.6 Q127.4 50 120.4 30.4" className="is-stitch" />
        </>
      )}
      {style === 'hoodie' && front && (
        <>
          {/* the hood's lining, its edge with the drawcord channel, the cords; the kangaroo pocket */}
          <path d="M80 30 Q80 18 100 18 Q120 18 120 30 Q110 40 100 47 Q90 40 80 30 Z" className="is-inner" />
          <path d="M82.4 30.4 Q82.6 21 100 20.6 Q117.4 21 117.6 30.4 Q109 38.6 100 44.4 Q91 38.6 82.4 30.4 Z" className="is-stitch" />
          <path d="M92.6 40.4 a1.4 1.4 0 1 0 2.8 0 a1.4 1.4 0 1 0 -2.8 0 Z M104.6 40.4 a1.4 1.4 0 1 0 2.8 0 a1.4 1.4 0 1 0 -2.8 0 Z" className="is-eyelet" />
          <path d="M94 41 Q93 60 91.6 80 M106 41 Q107 60 108.4 80" className="is-cord" />
          <path d="M90.4 80 L92.8 80 L92.6 85.6 L90.6 85.6 Z M107.2 80 L109.6 80 L109.4 85.6 L107.4 85.6 Z" className="is-btn" />
          <path d="M74 138 L126 138 Q128 160 139 166 L139 187.2 Q100 194 61 187.2 L61 166 Q72 160 74 138 Z" className="is-shade" />
          <path d="M75.4 140.4 L124.6 140.4 M76.4 139.4 Q74.4 160.6 62.4 167.4 M123.6 139.4 Q125.6 160.6 137.6 167.4" className="is-stitch" />
        </>
      )}
    </>
  );
}

/** The jacket's zip: tape, teeth and the pull. */
function Zip({ from }: { from: number }) {
  return (
    <>
      <path d={`M98.6 ${from} L98.6 203.4 M101.4 ${from} L101.4 203.4`} className="is-line is-soft" />
      <path d={ribs([[99.2, from + 6], [99.2, 202]], [[100.8, from + 6], [100.8, 202]], 70, 0, 1)} className="is-rib" />
      <path d={`M98.2 ${from} L101.8 ${from} L101.4 ${from + 5} L98.6 ${from + 5} Z M99.1 ${from + 5} L100.9 ${from + 5} L100.7 ${from + 12} L99.3 ${from + 12} Z`} className="is-btn" />
    </>
  );
}

/** The polo's collar and placket (front) or its collar from the back. */
function PoloNeck({ front }: { front: boolean }) {
  return front ? (
    <>
      <path d="M80 26 Q100 33 120 26 Q100 42 80 26 Z" className="is-inner" />
      <path d="M80 26 Q100 17 120 26 Q100 33 80 26 Z" className="is-shade" />
      <path d={ribs([[82, 26], [100, 18.6], [118, 26]], [[82, 26.4], [100, 31.6], [118, 26.4]], 16, 0.08, 0.92)} className="is-rib" />
      <path d="M95 40 L95 76 L105 76 L105 40" className="is-line" />
      <path d="M96.6 42 L96.6 74.4 L103.4 74.4 L103.4 42" className="is-stitch" />
      <path d="M98.4 53 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0 Z" className="is-btn" />
      <path d="M98.4 65 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0 Z" className="is-btn" />
      <path d="M80 26 Q90 34 100 41 L89 52 Q81 40 77 29 Z" className="is-shade is-collar" />
      <path d="M120 26 Q110 34 100 41 L111 52 Q119 40 123 29 Z" className="is-shade is-collar" />
      <path d="M79.4 30.4 Q83 40.6 89.2 49.4 M120.6 30.4 Q117 40.6 110.8 49.4" className="is-stitch" />
    </>
  ) : (
    <>
      <path d="M78 25 Q100 15 122 25 L123 33 Q100 40 77 33 Z" className="is-shade" />
      <path d={ribs([[78.4, 25.6], [100, 16.2], [121.6, 25.6]], [[77.6, 32.6], [100, 39.2], [122.4, 32.6]], 22, 0.03, 0.97)} className="is-rib" />
      <path d="M80 36.4 Q100 43.4 120 36.4" className="is-stitch" />
    </>
  );
}

// ---------- side views ----------
// (Han, 3 Dec 2026: redraw the side views) the shirt from the wearer's left: body in profile and the sleeve
const SIDE_BODY = 'M84 30 Q78 34 77 46 Q75 70 76 100 L77 194 Q100 200 123.4 199 L124 100 Q125 60 122.4 38 Q120.4 27.4 116 24 Q100 22 84 30 Z';
// (Han, 3 Dec 2026: garment styles) a work shirt's shirt-tail hem rises to the side seam
const SIDE_BODY_SHIRT = 'M84 30 Q78 34 77 46 Q75 70 76 100 L77 197 C91 197 99 188 101 185.6 C103 188 110 199.6 123.4 199.6 L124 100 Q125 60 122.4 38 Q120.4 27.4 116 24 Q100 22 84 30 Z';
const SIDE_SLEEVE = 'M86 34 Q101 27 118 32 Q123 56 126 80 Q102 90 78 84 Q81 58 86 34 Z';
// A long sleeve hangs from the same armhole to a cuff at the wrist (SIDE_CUFF_TOP → SIDE_CUFF_BOT)
// (Han, 3 Dec 2026: better long sleeves) an arm is narrower than the body is deep: the sleeve hangs from the
// armhole, tapers past the elbow to the wrist and leans a little forward, with the body showing either side
const SIDE_LONG = 'M86 34 Q101 27 118 32 Q120 50 118 74 Q117 96 115 118 L113 158 L112.6 172 Q103 175 93.4 172 L93 158 L90 118 Q88 96 86.6 74 Q84 50 86 34 Z';
const SIDE_CUFF_TOP: P[] = [[93, 158], [103, 160.4], [113, 158]];
const SIDE_CUFF_BOT: P[] = [[93.4, 172], [103, 175], [112.6, 172]];

function Side({ id, style, sleeve }: { id: string; style: GarmentStyle; sleeve: Sleeve }) {
  const body = style === 'workshirt' ? SIDE_BODY_SHIRT : SIDE_BODY;
  const band = style === 'jacket' || style === 'hoodie';
  const long = sleeve === 'long' && style !== 'vest';
  const arm = style === 'vest' || sleeve === 'none' ? null : long ? SIDE_LONG : SIDE_SLEEVE;
  return (
    <>
      {/* (Han, 3 Dec 2026: redraw the side views) the body in profile is narrower than from the front (a chest is
          about half as deep as it is wide), front edge on the left with the chest curving out, the back neck higher
          than the front. The sleeve hangs from the armhole seam below the shoulder, so the shoulder shows between
          the collar and the sleeve. */}
      <defs>
        <clipPath id={`${id}-sbody`}><path d={body} /></clipPath>
        <linearGradient id={`${id}-sedge`} gradientUnits="userSpaceOnUse" x1="75" x2="125" y1="0" y2="0">
          <stop offset="0" stopOpacity=".08" /><stop offset=".25" stopOpacity="0" /><stop offset=".75" stopOpacity="0" /><stop offset="1" stopOpacity=".09" />
        </linearGradient>
        <radialGradient id={`${id}-cast`}><stop offset="0" stopOpacity=".1" /><stop offset="1" stopOpacity="0" /></radialGradient>
        <linearGradient id={`${id}-sunder`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={long ? 176 : 88} y2={long ? 120 : 60}><stop offset="0" stopOpacity=".08" /><stop offset="1" stopOpacity="0" /></linearGradient>
        <linearGradient id={`${id}-slit`} gradientUnits="userSpaceOnUse" x1="78" x2="126" y1="0" y2="0"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset=".45" stopColor="#fff" stopOpacity=".1" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
      </defs>
      {/* the hoodie's hood lies behind the neck */}
      {style === 'hoodie' && (
        <>
          <path d="M86 30 Q83 8 106 5.6 Q130 4.6 131 30 Q131 44 124.4 52 L123.4 36 Q121 27 116 24 Z" className="is-shade" />
          <path d="M88.8 28.6 Q86.6 10.6 106 8.2 Q127.6 7.4 128.4 30" className="is-stitch" />
        </>
      )}
      <path d={body} />
      <g clipPath={`url(#${id}-sbody)`} className="ml-emb__depth">
        <rect x="70" y="10" width="60" height="195" fill={`url(#${id}-sedge)`} />
        {arm && <ellipse cx="102" cy={long ? 120 : 88} rx={long ? 16 : 24} ry={long ? 44 : 7} fill={`url(#${id}-cast)`} />}
      </g>
      {/* side seam down from the underarm and the hem: the polo's vent, a shirt's curved tail, a rib band */}
      {style === 'polo' && <path d="M101 186 L101 198 M98.5 186 L103.5 186" className="is-line" />}
      <path d={`M101 88 L101 ${band ? 184 : style === 'workshirt' ? 185.6 : 186}`} className="is-line is-soft" />
      {style === 'polo' && <><path d="M77.5 189 Q100 195 123.2 194" className="is-line is-soft" /><path d="M77.6 193 Q100 198.6 123.2 197.8" className="is-stitch" /></>}
      {style === 'vest' && <path d="M77.6 195.4 Q100 199.6 123.2 199" className="is-stitch" />}
      {style === 'tshirt' && <path d="M77.6 192.4 Q100 198 123.2 197.2 M77.6 190.2 Q100 195.8 123.2 195" className="is-stitch" />}
      {style === 'workshirt' && <path d="M77.4 194.2 C91 194 98.4 185.6 100 183.4 M102 183.4 C103.6 185.6 110 196.8 123.2 196.8" className="is-stitch" />}
      {band && (
        <>
          <path d={ribs([[76.95, 184], [100, 190], [123.45, 189]], [[77, 194], [100, 200], [123.4, 199]], 18, 0.02, 0.98)} className="is-rib" />
          <path d="M76.95 184 Q100 190 123.45 189" className="is-line" />
          <path d="M77 181.6 Q100 187.6 123.4 186.6" className="is-stitch" />
        </>
      )}
      {style === 'vest' && (
        <g clipPath={`url(#${id}-sbody)`}>
          {TAPE_BANDS.map((y) => <path key={y} d={`M70 ${y} L130 ${y} L130 ${y + TAPE_W} L70 ${y + TAPE_W} Z`} className="is-tape" />)}
          <path d="M70 10 L130 10" className="is-tape" />
        </g>
      )}
      {/* shoulder seam from the neck to the top of the sleeve */}
      <path d="M100 23 L101 30.5" className="is-line is-soft is-seam" />
      <SideNeck style={style} />
      {/* the sleeve */}
      {arm && (
        <>
          <path d={arm} className="is-sleeve" />
          <path d={arm} className="is-tone" style={{ fill: `url(#${id}-slit)` }} />
          <path d={arm} className="is-tone" style={{ fill: `url(#${id}-sunder)` }} />
          <path d="M88.4 35.6 Q101.6 28.8 116.4 33.4" className="is-stitch" />
          <path d={long ? 'M92 42 Q90 56 89.6 68 M112.6 42 Q114.6 54 115.4 64' : 'M91 42 Q88 58 86.6 70 M114 41 Q117.4 56 119.4 66'} className="is-line is-soft" />
          {long ? (
            <>
              {/* folds at the elbow, then the cuff */}
              <path d="M90.4 112 Q94 114.4 98 113 M107 115 Q111 113.4 115.4 114" className="is-line is-soft" />
              <path d={`M${SIDE_CUFF_TOP[0].join(' ')} Q${SIDE_CUFF_TOP[1].join(' ')} ${SIDE_CUFF_TOP[2].join(' ')}`} className="is-line" />
              {style === 'workshirt' ? (
                <>
                  <path d="M93.6 160.4 Q103 162.8 112.6 160.4 M94 169.6 Q103 172.6 112.2 169.6" className="is-stitch" />
                  <path d="M108.6 157.4 L110 132 M106.8 157.6 L108.2 133" className="is-line is-soft" />
                  <path d="M105.4 165.2 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0 Z M107.2 143.6 a1.1 1.1 0 1 0 2.2 0 a1.1 1.1 0 1 0 -2.2 0 Z" className="is-btn" />
                </>
              ) : (
                <>
                  <path d={ribs(SIDE_CUFF_BOT, SIDE_CUFF_TOP, 14, 0.04, 0.96)} className="is-rib" />
                  <path d="M92.6 155.4 Q103 157.8 113.4 155.4" className="is-stitch" />
                </>
              )}
            </>
          ) : style === 'tshirt' ? (
            <path d="M79 80.6 Q102 86.4 125.4 76.8 M79.4 78.4 Q102 84.2 125.2 74.6" className="is-stitch" />
          ) : style === 'workshirt' ? (
            <path d="M79.2 80 Q102 85.8 125.3 76.2" className="is-stitch" />
          ) : (
            <>
              <path d={ribs([[78.6, 84], [102, 89.6], [125.8, 80]], [[79.4, 77], [102, 82.6], [125, 73]], 18, 0.04, 0.96)} className="is-rib" />
              <path d="M79.4 77 Q102 82.6 125 73" className="is-line" />
              <path d="M80 74.4 Q102 80 124.6 70.4" className="is-stitch" />
            </>
          )}
        </>
      )}
      {style === 'hoodie' && (
        <>
          <path d="M82 33 Q77.6 48 78.4 64" className="is-cord" />
          <path d="M77.2 64 L79.6 64 L79.4 69.4 L77.4 69.4 Z" className="is-btn" />
        </>
      )}
    </>
  );
}

/** The neck from the side: the polo's ribbed collar, a T-shirt's rib band, a shirt's collar on its stand, a
 *  jacket's stand collar with the zip pull. */
function SideNeck({ style }: { style: GarmentStyle }) {
  if (style === 'polo') {
    return (
      <>
        <path d="M84 30 Q100 22 116 24 L116.6 16.6 Q100 14 85.4 22.4 Z" className="is-shade" />
        <path d={ribs([[85.6, 22.8], [100, 15.4], [116.2, 17.2]], [[84.6, 29.4], [100, 22.8], [115.8, 23.6]], 14, 0.05, 0.95)} className="is-rib" />
        <path d="M85.4 22.4 L79 39 L93 29 Z" className="is-shade is-collar" />
        <path d="M85.6 26 L81.4 36.4" className="is-stitch" />
      </>
    );
  }
  if (style === 'tshirt') {
    return (
      <>
        <path d="M84 30 Q100 22 116 24 L116.4 20.2 Q100 18.2 85.4 26.4 Z" className="is-shade" />
        <path d={ribs([[85.4, 26.4], [100, 18.2], [116.4, 20.2]], [[84, 30], [100, 22], [116, 24]], 16, 0.04, 0.96)} className="is-rib" />
      </>
    );
  }
  if (style === 'workshirt') {
    return (
      <>
        <path d="M84 30 Q100 22 116 24 L116.6 16 Q100 13.4 85.4 21.6 Z" className="is-shade" />
        <path d="M86 24.6 Q100 17.4 116.2 19" className="is-stitch" />
        <path d="M85.4 21.6 L77.2 43 L95 29.6 Z" className="is-shade is-collar" />
        <path d="M85.8 25.2 L80.4 39.4 M82 40.4 L92.4 31" className="is-stitch" />
      </>
    );
  }
  if (style === 'jacket') {
    return (
      <>
        <path d="M84 30 Q100 22 116 24 L117 12 Q100 9.6 84.6 16.4 Z" className="is-shade" />
        <path d="M85 19.6 Q100 13.4 116.6 15.4" className="is-stitch" />
        <path d="M78.4 36 Q76.6 70 77.6 100 L78.2 182" className="is-line is-soft" />
        <path d="M84.4 17 L86.6 17 L86.4 24 L84.6 24 Z" className="is-btn" />
      </>
    );
  }
  if (style === 'vest') return <path d="M84 30 Q100 22 116 24" className="is-stitch" />;
  return null;
}

export function Outline({ shape, view, style = 'polo', sleeve }: { shape: Shape; view: View; style?: GarmentStyle; sleeve?: Sleeve }) {
  const id = `g${useId().replace(/[^a-zA-Z0-9]/g, '')}`; // (Han, 3 Dec 2026: better mockup) ids for gradients
  if (shape === 'cap') return <Cap id={id} view={view} />;
  const sl = sleeve ?? defaultSleeve(style);
  // (Han, 3 Dec 2026: a cleaner mockup.) Flat technical sketches, as embroidery placement sheets draw them
  if (view === 'front' || view === 'back') return <Top id={id} view={view} style={style} sleeve={sl} />;
  // Side views: the garment from the wearer's side, front edge on the left. The right side is the mirror image.
  if (style === 'apron') return <Apron id={id} />;
  return (
    <g transform={view === 'right' ? MIRROR : undefined}>
      <Side id={id} style={style} sleeve={sl} />
    </g>
  );
}

/** (Han, 3 Dec 2026: better mockup) A structured five-panel cap: crown panels with seams and topstitching, a
 *  button on top, eyelets, a sweatband seam and a brim with rows of stitching; the back has the strap opening. */
function Cap({ id, view }: { id: string; view: View }) {
  const defs = (
    <defs>
      <clipPath id={`${id}-crown`}><path d={view === 'left' || view === 'right' ? 'M58 130 Q60 44 118 42 Q164 50 162 130 Z' : 'M40 130 Q40 40 100 38 Q160 40 160 130 Z'} /></clipPath>
      <linearGradient id={`${id}-cedge`} gradientUnits="userSpaceOnUse" x1="40" x2="160" y1="0" y2="0">
        <stop offset="0" stopOpacity=".12" /><stop offset=".25" stopOpacity="0" /><stop offset=".75" stopOpacity="0" /><stop offset="1" stopOpacity=".12" />
      </linearGradient>
      <radialGradient id={`${id}-clit`} cx=".5" cy=".3" r=".6"><stop offset="0" stopColor="#fff" stopOpacity=".1" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      <linearGradient id={`${id}-cbase`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="104" y2="132"><stop offset="0" stopOpacity="0" /><stop offset="1" stopOpacity=".08" /></linearGradient>
      <linearGradient id={`${id}-brim`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="120" y2="170"><stop offset="0" stopOpacity=".1" /><stop offset="1" stopOpacity="0" /></linearGradient>
    </defs>
  );
  const crownDepth = (
    <g clipPath={`url(#${id}-crown)`} className="ml-emb__depth">
      <rect x="20" y="30" width="160" height="104" fill={`url(#${id}-cedge)`} />
      <rect x="20" y="30" width="160" height="104" fill={`url(#${id}-clit)`} />
      <rect x="20" y="100" width="160" height="34" fill={`url(#${id}-cbase)`} />
    </g>
  );
  const eyelet = (x: number, y: number) => <path d={`M${x - 1.8} ${y} a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z`} className="is-eyelet" />;
  if (view === 'front' || view === 'back') {
    const front = view === 'front';
    return (
      <>
        {defs}
        <path d="M40 130 Q40 40 100 38 Q160 40 160 130 Z" />
        {crownDepth}
        <path d="M98 39 Q70 52 64 129 M102 39 Q130 52 136 129" className="is-line is-soft is-seam" />
        <path d="M95.4 41.4 Q68.4 54 61.4 128 M104.6 41.4 Q131.6 54 138.6 128" className="is-stitch" />
        {eyelet(front ? 58 : 60, 72)}
        {eyelet(front ? 142 : 140, 72)}
        <path d="M42.4 124.4 Q100 113 157.6 124.4" className="is-stitch" />
        <path d="M93 38.2 Q100 34 107 38.2 Q100 40.6 93 38.2 Z" className="is-btn" />
        {front ? (
          <>
            <path d="M32 130 Q100 118 168 130 Q100 172 32 130 Z" className="is-shade" />
            <path d="M32 130 Q100 118 168 130 Q100 172 32 130 Z" className="is-tone" style={{ fill: `url(#${id}-brim)` }} />
            {[1, 2, 3, 4].map((k) => <path key={k} d={`M${32 + 6.5 * k} ${130 + 0.9 * k} Q100 ${172 - 7.5 * k} ${168 - 6.5 * k} ${130 + 0.9 * k}`} className="is-stitch" />)}
          </>
        ) : (
          <>
            <path d="M84 130 Q100 108 116 130 Z" className="is-cut" />
            <path d="M81 129 Q100 104 119 129" className="is-stitch" />
            <path d="M76 121.5 Q100 117 124 121.5 L124 127 Q100 122.5 76 127 Z" className="is-shade" />
            <path d="M104 118.8 L111 118.4 L111 124.6 L104 125 Z" className="is-btn" />
          </>
        )}
      </>
    );
  }
  const flip = view === 'right' ? 'translate(200 0) scale(-1 1)' : undefined;
  return (
    <g transform={flip}>
      {defs}
      <path d="M58 130 Q60 44 118 42 Q164 50 162 130 Z" />
      {crownDepth}
      <path d="M118 43 Q74 56 64 128 M118 43 Q146 76 146 129" className="is-line is-soft is-seam" />
      <path d="M115.4 45.4 Q76 59 67 128 M120.6 45.4 Q148.6 77 149 128" className="is-stitch" />
      {eyelet(124, 66)}
      <path d="M60.4 125.6 L160 125.6" className="is-stitch" />
      <path d="M112 42.2 Q118 38.4 124 42.6 Q118 44.6 112 42.2 Z" className="is-btn" />
      <path d="M58 124 L20 132 Q22 140 60 136 Z" className="is-shade" />
      <path d="M58 124 L20 132 Q22 140 60 136 Z" className="is-tone" style={{ fill: `url(#${id}-brim)` }} />
      <path d="M56.6 127.4 L25 134 Q26.4 137 58.6 133.4 M57 130.4 L31 135.2" className="is-stitch" />
    </g>
  );
}

// (Han, 3 Dec 2026: the logo size should show on the preview.) When a position is chosen or focused, its view
// zooms in on it (CSS scale with the origin at the spot) and the marks there are drawn at their real size: a share
// of the garment's width (sizeFraction) times the drawing's width across the chest, in drawing units.
const ACROSS: Record<Shape, number> = { top: 84, cap: 120 }; // top: chest x 58–142; cap: front panel x 40–160
const ZOOM: Record<Shape, number> = { top: 1.6, cap: 1.3 }; // (Han, 3 Dec 2026: keep the whole garment in sight)
const ZOOM_WIDE = 1.15; // a top's back: a large logo there needs more of the garment around it

/** Scale `k` about the spot (transform-origin at the spot), and bring the spot to the middle of the view so the
 *  area around it shows. Written out as one translate–scale–translate so that moving from one spot to another
 *  pans smoothly instead of jumping; at k = 1 it's no change at all. */
const zoomTransform = (at: { x: number; y: number } | undefined, k: number, mid = { x: 100, y: 110 }) => {
  if (!at) return 'none';
  const to = k === 1 ? at : mid; // the middle of what the view shows
  return `translate(${to.x}px, ${to.y}px) scale(${k}) translate(${-at.x}px, ${-at.y}px)`;
};

/** The view a position is drawn on, or null when the garment has no spot for it. */
// (Han, 3 Dec 2026: better side views) A shirt seen from the side is narrow and its only spot is the sleeve, so the
// side cards frame the shoulder, sleeve and upper body: the same 10 : 11 shape as the other cards, closer in.
const SIDE_BOX = { x: 40, y: 4, w: 120, h: 132 };
// (Han, 3 Dec 2026: garment styles) a long sleeve is shown whole, from the shoulder to the cuff, still 10 : 11; its
// zoom is larger by as much, so a zoomed arm shows the same area as on a short sleeve
const SIDE_BOX_LONG = { x: 20, y: 4, w: 160, h: 176 };
// (Han, 3 Dec 2026: better canvas) The other cards are framed closer on the garment too, still 10 : 11, so the
// drawing fills more of the card. The zoom scales down to match, so a zoomed view shows exactly what it did.
const FULL = { x: 0, y: 0, w: 200, h: 220 };
const FRAME: Record<Shape, { x: number; y: number; w: number; h: number }> = {
  top: { x: 10, y: 12, w: 180, h: 198 },
  cap: { x: 14, y: 14, w: 172, h: 189.2 },
};
// a cap's back and sides sit lower in the drawing than its front with the brim, so their cards are centred on them
const CAP_LOW = { x: 14, y: -6, w: 172, h: 189.2 };
const boxOf = (shape: Shape, v: View, long = false) =>
  shape === 'top' && (v === 'left' || v === 'right') ? (long ? SIDE_BOX_LONG : SIDE_BOX) : shape === 'cap' && v !== 'front' ? CAP_LOW : FRAME[shape];
// A soft shadow on the floor under the garment (not on the close-up side views of a top)
const FLOOR: Record<Shape, Partial<Record<View, { cx: number; cy: number; rx: number; ry: number }>>> = {
  top: { front: { cx: 100, cy: 205, rx: 50, ry: 5 }, back: { cx: 100, cy: 205, rx: 50, ry: 5 } },
  cap: { front: { cx: 100, cy: 150, rx: 70, ry: 7 }, back: { cx: 100, cy: 130, rx: 62, ry: 6 }, left: { cx: 98, cy: 135, rx: 72, ry: 5 }, right: { cx: 102, cy: 135, rx: 72, ry: 5 } },
};

export const spotView = (shape: Shape, p: string): View | null => SPOTS[shape][p]?.view ?? null;

/** Width ÷ height of each image, once loaded, so a logo is drawn whole at its real proportions. */
function useAspects(urls: string[]) {
  const [aspects, setAspects] = useState<Record<string, number>>({});
  const key = [...new Set(urls)].sort().join('\n');
  useEffect(() => {
    for (const u of key ? key.split('\n') : []) {
      if (aspects[u]) continue;
      const im = new Image();
      im.onload = () => im.naturalWidth && im.naturalHeight && setAspects((a) => ({ ...a, [u]: im.naturalWidth / im.naturalHeight }));
      im.src = u;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return aspects;
}

export function GarmentViews({ shape, style = 'polo', sleeve, garmentType = null, colour = '#ffffff', positions, logo, texts = {}, onToggle, labels, images, zoomAt, marks, textFont, onZoomOut }: {
  shape: Shape;
  style?: GarmentStyle; // (Han, 3 Dec 2026: garment styles) which top to draw
  sleeve?: Sleeve; // and its sleeves; the style's usual sleeves when not given
  garmentType?: string | null; // for the real size of each spot's outline
  colour?: string; // the fabric colour, as #rrggbb (Han, 3 Dec 2026: better mockup); see garmentHex
  positions: string[]; // the positions the garment offers
  logo: string[]; // where the logo goes
  // position -> what the text there says (or the name shown) and its faint placeholder until the customer types
  // (Han, 3 Dec 2026: one spot per logo or text: several texts, each on its own spot)
  texts?: Record<string, { sample: string; placeholder: string }>;
  onToggle: (p: string) => void;
  labels?: Record<string, string>; // position -> which logo ("1", "2") when there are several
  images?: Record<string, string>; // position -> preview of the logo placed there
  zoomAt?: string | null; // the position zoomed in on (Han, 3 Dec 2026)
  marks?: Record<string, number>; // position -> the logo's or text's width as a share of the garment's width
  textFont?: number; // the letters' height as a share of the garment's width (Han, 3 Dec 2026)
  onZoomOut?: () => void;
}) {
  const spots = SPOTS[shape];
  const aspects = useAspects(Object.values(images ?? {}));
  const zoomed = zoomAt ? spots[zoomAt] ?? null : null;
  const uid = `m${useId().replace(/[^a-zA-Z0-9]/g, '')}`; // (Han, 3 Dec 2026: better mockup)
  const fabric = /^#[0-9a-f]{6}$/i.test(colour) ? colour : '#ffffff';
  // Each view keeps the last spot it zoomed on, so zooming back out shrinks towards that same spot
  const last = useRef<Partial<Record<View, { x: number; y: number }>>>({});
  if (zoomed) last.current[zoomed.view] = zoomed;
  return (
    <div className={`ml-emb__views${zoomed ? ' is-zoomed' : ''}`} style={palette(fabric)}>
      {/* (Han, 3 Dec 2026: better mockup) Placed logos and text look stitched: a faint satin-thread texture and a
          small soft shadow, as if raised off the fabric. Only the marks are filtered, never the whole garment. */}
      <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
        <filter id={`${uid}-stitch`} x="-10%" y="-15%" width="120%" height="140%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="2.6 0.45" numOctaves={1} seed={7} result="n" />
          <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  .36 0 0 0 -.12" result="t" />
          <feComposite in="t" in2="SourceAlpha" operator="in" result="tex" />
          <feComposite in="tex" in2="SourceGraphic" operator="over" result="thread" />
          <feGaussianBlur in="SourceAlpha" stdDeviation=".35" result="b" />
          <feOffset in="b" dy=".35" result="o" />
          <feComponentTransfer in="o" result="sh"><feFuncA type="linear" slope=".38" /></feComponentTransfer>
          <feMerge><feMergeNode in="sh" /><feMergeNode in="thread" /></feMerge>
        </filter>
        <radialGradient id={`${uid}-floor`}><stop offset="0" stopOpacity=".18" /><stop offset=".6" stopOpacity=".07" /><stop offset="1" stopOpacity="0" /></radialGradient>
      </svg>
      {VIEWS.filter((v) => v.id === 'front' || positions.some((p) => spots[p]?.view === v.id)).map((v) => {
        const here = positions.filter((p) => spots[p]?.view === v.id);
        const big = zoomed?.view === v.id;
        const box = boxOf(shape, v.id, (sleeve ?? defaultSleeve(style)) === 'long' && style !== 'vest' && style !== 'apron');
        const side = box === SIDE_BOX || box === SIDE_BOX_LONG;
        // the zoom, scaled to the card's frame so the zoomed view shows the same area as before the closer framing
        const k = side ? 1.2 * (box.w / SIDE_BOX.w) : (shape === 'top' && zoomAt === 'Back' ? ZOOM_WIDE : ZOOM[shape]) * (box.w / FULL.w);
        const floor = FLOOR[shape][v.id];
        return (
          <figure key={v.id} className={`ml-emb__view${big ? ' is-zoomed' : ''}`} hidden={!!zoomed && !big} onClick={big ? onZoomOut : undefined}>
            <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true">
              <g className="ml-emb__zoom" style={{ transform: zoomTransform(last.current[v.id], big ? k : 1, { x: box.x + box.w / 2, y: box.y + box.h / 2 }) }}>
                {floor && <ellipse className="ml-emb__floor" {...floor} fill={`url(#${uid}-floor)`} />}
                <Outline shape={shape} view={v.id} style={style} sleeve={sleeve} />
                {here.map((p) => {
                  const s = spots[p];
                  const on = logo.includes(p);
                  const tx = texts[p];
                  const text = !!tx;
                  const textSample = tx?.sample ?? '';
                  const real = marks?.[p] && (on || text) ? marks[p] * ACROSS[shape] : 0; // real size in every view (Han, 3 Dec 2026) // real-size width, in drawing units
                  if (real) {
                    const img = on ? images?.[p] : undefined;
                    const h = img ? real / (aspects[img] ?? 1) : on ? real * 0.6 : real * 0.22;
                    return (
                      <g key={p} className={`ml-emb__mark${on ? ' is-on' : ''}${text ? ' is-text' : ''}`} onClick={big ? undefined : () => onToggle(p)} style={big ? undefined : { cursor: 'pointer' }}
                        filter={img || (text && textSample) ? `url(#${uid}-stitch)` : undefined}>
                        {img ? <image href={img} x={s.x - real / 2} y={s.y - h / 2} width={real} height={h} preserveAspectRatio="xMidYMid meet" />
                          : on ? <rect x={s.x - real / 2} y={s.y - h / 2} width={real} height={h} rx={1} />
                          : (() => {
                              // (Han, 3 Dec 2026) The actual words at their real letter height, in their natural width;
                              // squeezed only when longer than the spot allows, as the embroiderer would
                              const word = textSample || tx?.placeholder || 'Your text';
                              // too long for the spot: smaller letters, never squashed ones
                              const fs = Math.min(textFont ? (textFont * ACROSS[shape]) / 0.7 : real * 0.22, real / (word.length * 0.58)); // cap height ≈ 0.7 em
                              return <text x={s.x} y={s.y + fs * 0.35} fontSize={fs} textAnchor="middle" className={textSample ? undefined : 'is-placeholder'}>{word}</text>;
                            })()}
                      </g>
                    );
                  }
                  // (Han, 3 Dec 2026: the outline was oversized.) The dashed box is the area a logo is stitched in at
                  // that spot, at real scale; a larger clear area around it keeps it easy to tap.
                  const w = Math.max(10, sizeFraction(spotAreaCm(p, garmentType), garmentType) * ACROSS[shape]);
                  const bh = w * 0.62;
                  return (
                    <g key={p} className={`ml-emb__spot${on ? ' is-on' : ''}${text ? ' is-text' : ''}`} onClick={big ? undefined : () => onToggle(p)}>
                      <rect className="ml-emb__hit" x={s.x - Math.max(w, 30) / 2} y={s.y - Math.max(bh, 22) / 2} width={Math.max(w, 30)} height={Math.max(bh, 22)} />
                      <rect x={s.x - w / 2} y={s.y - bh / 2} width={w} height={bh} rx={2.5} />
                      {on && images?.[p] && <image href={images[p]} x={s.x - w / 2 + 1} y={s.y - bh / 2 + 1} width={w - 2} height={bh - 2} preserveAspectRatio="xMidYMid meet" />}
                      {on && labels?.[p] && <text className="ml-emb__spot-n" x={s.x + w / 2} y={s.y - bh / 2} textAnchor="middle">{labels[p]}</text>}
                      {text && <text x={s.x} y={s.y + (on ? bh / 2 + 10 : 3)} fontSize={Math.min(10, bh * 0.8)} textAnchor="middle">Aa</text>}
                    </g>
                  );
                })}
              </g>
            </svg>
            <figcaption>{v.label}</figcaption>
          </figure>
        );
      })}
    </div>
  );
}

// (Han, 3 Dec 2026: garment styles) every own-item top type, and the legacy "shirt", is drawn as a top
export const garmentShape = (ownType: string | null): Shape | null =>
  ownType == null || ownStyle(ownType) ? 'top' : ownType === 'cap' ? 'cap' : null;
