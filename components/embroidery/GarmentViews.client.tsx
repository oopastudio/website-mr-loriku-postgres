'use client';

// Front, back, left side and right side of the garment, with the chosen embroidery positions marked
// (Han, 3 Dec 2026: "there must be side view, left and right"). Sleeves are on the side views. Left and right
// are the wearer's: on the front view the wearer's left chest is on the viewer's right. Tapping a spot toggles
// the logo there; the chips under the views are the keyboard and screen-reader way to do the same.

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { POLO_BODY, topParts } from './garment-tops';
import { defaultSleeve, ownStyle, sizeFraction, spotAreaCm, type GarmentStyle, type Sleeve } from '@/lib/embroidery-shared';

export type View = 'front' | 'back' | 'left' | 'right';
type Shape = 'top' | 'cap' | 'toque' | 'beanie' | 'brimhat';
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
    Back: { view: 'back', x: 100, y: 68 }, // upper back (Han, 11 Dec 2026)
    'Back of neck': { view: 'back', x: 100, y: 46 },
    'Left arm': { view: 'left', x: 100, y: 54 },
    'Left sleeve': { view: 'left', x: 100, y: 54 },
    'Right arm': { view: 'right', x: 100, y: 54 },
    'Right sleeve': { view: 'right', x: 100, y: 54 },
  },
  cap: {
    Front: { view: 'front', x: 100, y: 92 },
    Back: { view: 'back', x: 100, y: 67 }, // above the strap opening (Han, 11 Dec 2026)
    'Left side': { view: 'left', x: 104, y: 93 },
    'Right side': { view: 'right', x: 96, y: 93 },
    Side: { view: 'left', x: 104, y: 93 }, // carts made before 11 Dec 2026
  },
  // (Han, 11 Dec 2026) the other hats are stitched on the front only: a chef's hat on its band, a beanie on its
  // cuff, a brimmed hat on its crown
  toque: { Front: { view: 'front', x: 100, y: 145 } },
  beanie: { Front: { view: 'front', x: 100, y: 134 } },
  brimhat: { Front: { view: 'front', x: 100, y: 96 } },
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
      {/* (Han, 11 Dec 2026) the hood is up, as worn: it rises over the head from behind the neck */}
      {style === 'hoodie' && <path d={front ? 'M73 40 C66 14 68 -10 84 -21 Q100 -31 116 -21 C132 -10 134 14 127 40 Z' : 'M74 36 C68 14 69 -9 83 -20 Q100 -31 117 -20 C131 -9 132 14 126 36 Z'} className="is-shade" />}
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
          {/* the hood up over the head, its centre seam from the crown to the nape, gathered where it meets the back */}
          <path d="M74 36 C68 14 69 -9 83 -20 Q100 -31 117 -20 C131 -9 132 14 126 36 Q100 42 74 36 Z" className="is-shade" />
          <path d="M100 -27.4 L100 38.6" className="is-line is-soft is-seam" />
          <path d="M98.4 -26.6 L98.4 38.2 M101.6 -26.6 L101.6 38.2" className="is-stitch" />
          <path d="M78 33 Q88 30 92 22 M122 33 Q112 30 108 22" className="is-line is-soft" />
        </>
      )}
      {style === 'hoodie' && front && (
        <>
          {/* the hood's lining, its edge with the drawcord channel, the cords; the kangaroo pocket */}
          {/* the face opening: the hood's lining inside, its edge with the drawcord channel crossing at the neck */}
          <path d="M80 34 C76 12 81 -9 100 -13 C119 -9 124 12 120 34 Q110 41 100 47 Q90 41 80 34 Z" className="is-inner" />
          <path d="M82.6 33.4 C79 12 84 -6.4 100 -10 C116 -6.4 121 12 117.4 33.4 Q109 39.4 100 44.4 Q91 39.4 82.6 33.4 Z" className="is-stitch" />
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
          {/* (Han, 11 Dec 2026) the hood up, as worn: over the head, the face opening at the front, the lining showing */}
          <path d="M80 44 C74 22 80 -16 104 -25 C127 -30 139 -8 137 14 C136 30 132 42 128 52 L120 34 Q102 28 88 33 Z" className="is-shade" />
          <path d="M80 44 C74 22 80 -16 104 -25 L102.6 -20 C88 -13 81.6 12 86.6 40 Z" className="is-inner" />
          <path d="M84 41 C79 14 86 -12 102 -21.4 M98 -24.4 C120 -27 134 -8 133.4 14 C133 28 130 38 127 46" className="is-stitch" />
          <path d="M92 33 Q106 29 120 35" className="is-line is-soft" />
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
  if (shape === 'toque') return <Toque id={id} />;
  if (shape === 'beanie') return <Beanie id={id} />;
  if (shape === 'brimhat') return <BrimHat id={id} />;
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

// ---------- (Han, 11 Dec 2026) the short-sleeve polo, drawn from the polo photos ----------
// "I like the structure of the photos, apply it to the drawing": the silhouettes are traced from the straight-on
// polo photos (front, back, left side) into the 200 × 220 card, with the collar, placket, seams and hems drawn on
// top in the drawing's own style. The right side is the left mirrored. Used by the embroidery preview only.
// Where the spots sit on this polo, and its chest width in card units
const POLO_SPOTS: Record<string, { view: View; x: number; y: number }> = {
  'Left chest': { view: 'front', x: 124, y: 72 },
  'Right chest': { view: 'front', x: 76, y: 72 },
  Chest: { view: 'front', x: 100, y: 83 },
  Pocket: { view: 'front', x: 100, y: 150 },
  Front: { view: 'front', x: 100, y: 109 },
  Back: { view: 'back', x: 100, y: 72 },
  'Back of neck': { view: 'back', x: 100, y: 34 },
  'Left arm': { view: 'left', x: 102, y: 68 },
  'Left sleeve': { view: 'left', x: 102, y: 68 },
  'Right arm': { view: 'right', x: 98, y: 68 },
  'Right sleeve': { view: 'right', x: 98, y: 68 },
};
const POLO_ACROSS = 101;
const POLO_FLOOR = { cx: 100, cy: 211, rx: 54, ry: 4.5 };
// The cards' framing, 10 : 11: the whole garment front and back (a hood up takes in the head); on the sides the
// shoulder and sleeve, a long sleeve down to its cuff
const TOP_HOOD = { x: -16, y: -42, w: 232, h: 255.2 };
const TOP_SIDE_LONG = { x: 14, y: 2, w: 168, h: 184.8 };
const TOP_SIDE_HOOD = { x: -6, y: -40, w: 212, h: 233.2 };
const topBox = (v: View, hood: boolean, long: boolean) =>
  v === 'front' || v === 'back' ? (hood ? TOP_HOOD : FULL) : hood ? TOP_SIDE_HOOD : long ? TOP_SIDE_LONG : SIDE_BOX;

function TopDrawing({ style, sleeve, view }: { style: GarmentStyle; sleeve: Sleeve; view: View }) {
  const v = view === 'right' ? 'left' : view;
  const drawn = topParts(style, sleeve, v).map(([c, d], i) => <path key={i} className={c || undefined} d={d === 'BODY' ? POLO_BODY[v] : d} />);
  // the wearer's right side is the left mirrored
  return view === 'right' ? <g transform={MIRROR}>{drawn}</g> : <>{drawn}</>;
}

/** (Han, 3 Dec 2026: better mockup) A structured five-panel cap: crown panels with seams and topstitching, a
 *  button on top, eyelets, a sweatband seam and a brim with rows of stitching; the back has the strap opening. */
// (Han, 11 Dec 2026) the cap's shapes and seams are measured from a structured six-panel cap he sent as a reference
// (proportions only; the reference image itself is not used), scaled into the 200 × 220 space
const CAP_FRONT = 'M37.9 130.7 C37.9 128.1 37.7 124.5 37.9 121.5 C38.1 118.4 38.4 115.3 38.8 112.3 C39.2 109.2 39.6 106.1 40.2 103.1 C40.8 100.0 41.7 97.1 42.5 93.9 C43.3 90.7 44.3 86.8 45.3 83.8 C46.3 80.7 47.2 77.9 48.5 75.5 C49.8 73.0 51.2 71.0 53.1 69.0 C54.9 67.0 57.2 65.1 59.5 63.5 C61.8 61.9 64.4 60.5 66.9 59.4 C69.3 58.2 71.3 57.5 74.2 56.6 C77.2 55.7 80.9 54.5 84.4 53.9 C87.8 53.2 91.5 52.7 94.9 52.5 C98.4 52.2 101.6 52.2 105.1 52.5 C108.5 52.7 112.2 53.2 115.6 53.9 C119.1 54.5 122.8 55.7 125.8 56.6 C128.7 57.5 130.7 58.2 133.1 59.4 C135.6 60.5 138.2 61.9 140.5 63.5 C142.8 65.1 145.1 67.0 146.9 69.0 C148.8 71.0 150.2 73.0 151.5 75.5 C152.8 77.9 153.7 80.7 154.7 83.8 C155.7 86.8 156.7 90.7 157.5 93.9 C158.3 97.1 159.2 100.0 159.8 103.1 C160.4 106.1 160.8 109.2 161.2 112.3 C161.6 115.3 161.9 118.4 162.1 121.5 C162.3 124.5 162.1 128.1 162.1 130.7 C162.1 133.3 166.3 135.7 162.1 137.1 C157.9 138.5 147.2 138.5 136.8 139.0 C126.5 139.4 112.3 139.9 100.0 139.9 C87.7 139.9 73.5 139.4 63.2 139.0 C52.8 138.5 42.1 138.5 37.9 137.1 C33.7 135.7 37.9 133.3 37.9 130.7 Z';
const CAP_FRONT_BRIM = 'M37.9 130.7 C39.0 129.5 42.1 129.8 44.8 128.8 C47.5 127.8 50.2 126.4 54.0 124.7 C57.8 123.0 63.2 120.4 67.8 118.7 C72.4 117.0 76.2 115.6 81.6 114.6 C87.0 113.6 93.9 112.7 100.0 112.7 C106.1 112.7 113.0 113.6 118.4 114.6 C123.8 115.6 127.6 117.0 132.2 118.7 C136.8 120.4 142.2 123.0 146.0 124.7 C149.8 126.4 152.5 127.8 155.2 128.8 C157.9 129.8 160.9 129.5 162.1 130.7 C163.3 131.9 162.6 134.1 162.6 136.2 C162.5 138.3 162.3 141.3 161.6 143.6 C160.9 145.8 161.0 149.5 158.4 149.5 C155.8 149.5 150.4 145.8 146.0 143.6 C141.6 141.3 136.8 138.2 132.2 136.2 C127.6 134.2 123.8 132.7 118.4 131.6 C113.0 130.5 106.1 129.6 100.0 129.8 C93.9 129.9 87.0 131.1 81.6 132.5 C76.2 133.9 72.4 135.9 67.8 138.0 C63.2 140.2 58.3 143.4 54.0 145.4 C49.7 147.4 44.6 150.3 42.0 150.0 C39.5 149.7 39.5 145.9 38.8 143.6 C38.1 141.3 38.1 138.3 37.9 136.2 C37.7 134.1 36.8 131.9 37.9 130.7 Z';
const CAP_FRONT_UNDER = 'M42.0 150.0 C43.4 148.7 49.7 147.4 54.0 145.4 C58.3 143.4 63.2 140.2 67.8 138.0 C72.4 135.9 76.2 133.9 81.6 132.5 C87.0 131.1 93.9 129.9 100.0 129.8 C106.1 129.6 113.0 130.5 118.4 131.6 C123.8 132.7 127.6 134.2 132.2 136.2 C136.8 138.2 141.6 141.3 146.0 143.6 C150.4 145.8 156.9 147.9 158.4 149.5 C160.0 151.1 158.8 152.4 155.2 153.2 C151.6 154.1 146.0 154.3 136.8 154.6 C127.6 154.9 112.3 155.1 100.0 155.1 C87.7 155.1 72.2 154.9 63.2 154.6 C54.2 154.3 49.2 154.0 45.7 153.2 C42.2 152.5 40.7 151.3 42.0 150.0 Z';
const CAP_BACK = 'M100.0 38.2 C102.3 38.2 103.5 38.2 106.9 38.6 C110.3 39.1 116.7 40.1 120.2 40.9 C123.8 41.8 125.2 42.3 128.1 43.7 C130.9 45.1 134.7 47.4 137.3 49.2 C139.8 51.0 141.4 52.9 143.2 54.7 C145.1 56.6 146.9 58.4 148.3 60.2 C149.7 62.1 150.7 63.9 151.5 65.8 C152.4 67.6 152.7 69.4 153.4 71.3 C154.0 73.1 154.7 74.5 155.2 76.8 C155.7 79.1 156.1 81.9 156.6 85.1 C157.0 88.3 157.6 92.7 158.0 96.1 C158.3 99.5 158.7 102.3 158.9 105.3 C159.0 108.4 158.8 111.8 158.9 114.5 C159.0 117.3 159.7 119.8 159.3 121.9 C159.0 123.9 158.8 125.7 156.6 126.9 C154.4 128.2 151.2 128.7 146.0 129.2 C140.8 129.8 133.0 129.9 125.3 130.2 C117.6 130.4 108.4 130.6 100.0 130.6 C91.6 130.6 82.4 130.4 74.7 130.2 C67.0 129.9 59.2 129.8 54.0 129.2 C48.8 128.7 45.7 128.2 43.4 126.9 C41.1 125.7 40.9 123.9 40.2 121.9 C39.5 119.8 39.4 117.3 39.3 114.5 C39.1 111.8 39.1 108.4 39.3 105.3 C39.4 102.3 39.8 99.5 40.2 96.1 C40.6 92.7 41.0 88.3 41.6 85.1 C42.1 81.9 42.8 79.1 43.4 76.8 C44.0 74.5 44.6 73.1 45.3 71.3 C45.9 69.4 46.6 67.6 47.6 65.8 C48.6 63.9 49.8 62.1 51.2 60.2 C52.7 58.4 54.5 56.6 56.3 54.7 C58.1 52.9 59.8 51.0 62.3 49.2 C64.7 47.4 68.1 45.1 71.0 43.7 C73.9 42.3 76.1 41.8 79.8 40.9 C83.4 40.1 89.7 39.1 93.1 38.6 C96.5 38.2 97.7 38.2 100.0 38.2 Z';
const CAP_BACK_OPEN = 'M71.5 130.6 C62.0 129.2 71.4 124.6 71.5 121.9 C71.6 119.2 71.8 116.8 71.9 114.5 C72.1 112.2 72.1 110.0 72.4 108.1 C72.7 106.2 73.2 104.6 73.8 103.0 C74.4 101.5 75.2 100.3 76.1 98.9 C77.0 97.5 77.9 96.1 79.3 94.7 C80.7 93.4 82.4 91.8 84.4 90.6 C86.4 89.4 88.7 88.2 91.3 87.4 C93.9 86.5 97.1 85.5 100.0 85.5 C102.9 85.5 106.1 86.5 108.7 87.4 C111.3 88.2 113.6 89.4 115.6 90.6 C117.6 91.8 119.3 93.4 120.7 94.7 C122.1 96.1 123.0 97.5 123.9 98.9 C124.8 100.3 125.6 101.5 126.2 103.0 C126.8 104.6 127.3 106.2 127.6 108.1 C127.9 110.0 127.9 112.2 128.1 114.5 C128.2 116.8 128.4 119.2 128.5 121.9 C128.6 124.6 138.0 129.2 128.5 130.6 C119.0 132.1 81.0 132.1 71.5 130.6 Z';
const CAP_SIDE_SHAPE = 'M47.5 101.4 C47.6 99.8 49.2 97.4 50.3 94.9 C51.4 92.5 52.7 89.5 54.0 86.6 C55.3 83.8 56.7 80.7 58.1 77.9 C59.6 75.1 61.1 72.2 62.7 69.6 C64.3 67.1 66.0 64.8 67.8 62.7 C69.5 60.6 71.4 58.8 73.3 57.2 C75.2 55.6 77.1 54.2 79.3 53.1 C81.4 51.9 83.8 51.1 86.2 50.3 C88.6 49.5 90.9 48.9 93.5 48.5 C96.1 48.0 98.9 47.7 101.8 47.5 C104.7 47.4 108.0 47.5 111.0 47.5 C114.1 47.6 117.5 47.8 120.2 48.0 C122.9 48.2 124.8 48.1 127.1 48.5 C129.4 48.8 132.0 49.6 134.0 50.3 C136.1 51.0 137.7 51.8 139.5 52.6 C141.4 53.4 143.2 54.4 145.1 55.4 C146.9 56.4 148.7 57.4 150.6 58.6 C152.4 59.7 154.3 60.9 156.1 62.3 C157.9 63.6 159.9 65.2 161.6 66.9 C163.3 68.5 164.8 70.3 166.2 72.4 C167.7 74.4 169.2 76.9 170.4 79.3 C171.5 81.7 172.4 84.0 173.1 86.6 C173.9 89.2 174.6 91.5 175.0 94.9 C175.3 98.3 175.4 102.7 175.4 106.9 C175.4 111.0 175.3 115.9 175.0 119.8 C174.6 123.6 173.9 127.5 173.1 129.9 C172.4 132.3 172.3 133.3 170.4 134.0 C168.4 134.8 165.0 134.6 161.6 134.5 C158.2 134.4 154.0 133.9 150.1 133.6 C146.3 133.3 142.5 133.0 138.6 132.6 C134.8 132.3 131.0 131.8 127.1 131.3 C123.3 130.7 119.5 130.1 115.6 129.4 C111.8 128.7 107.6 127.7 104.1 127.1 C100.7 126.5 97.6 126.4 94.9 125.7 C92.2 125.1 90.6 124.2 88.0 123.4 C85.5 122.7 82.5 122.0 79.7 121.1 C77.0 120.3 74.2 119.5 71.5 118.4 C68.7 117.3 65.9 116.2 63.2 114.7 C60.4 113.2 57.1 111.3 54.9 109.6 C52.7 108.0 51.1 106.0 49.8 104.6 C48.6 103.2 47.5 103.0 47.5 101.4 Z';
const CAP_SIDE_BRIM = 'M47.5 101.4 C46.2 101.0 44.3 101.8 42.0 102.3 C39.7 102.7 36.5 103.5 33.7 104.1 C31.0 104.7 28.2 105.3 25.5 106.0 C22.7 106.6 19.8 107.2 17.2 107.8 C14.6 108.4 11.8 108.9 9.8 109.6 C7.8 110.4 6.4 111.2 5.2 112.4 C4.0 113.6 3.1 115.2 2.5 117.0 C1.8 118.8 1.5 121.3 1.5 123.4 C1.6 125.6 2.1 128.0 2.9 129.9 C3.8 131.7 4.8 133.3 6.6 134.5 C8.4 135.6 10.7 136.2 13.5 136.8 C16.3 137.4 20.0 137.9 23.6 138.2 C27.2 138.4 31.3 138.4 35.1 138.2 C39.0 137.9 42.8 137.4 46.6 136.8 C50.5 136.2 54.3 135.4 58.1 134.5 C62.0 133.6 65.8 132.3 69.6 131.3 C73.5 130.2 76.9 129.0 81.1 128.0 C85.3 127.1 93.8 126.5 94.9 125.7 C96.1 125.0 90.6 124.2 88.0 123.4 C85.5 122.7 82.5 122.0 79.7 121.1 C77.0 120.3 74.2 119.5 71.5 118.4 C68.7 117.3 65.9 116.2 63.2 114.7 C60.4 113.2 57.1 111.3 54.9 109.6 C52.7 108.0 51.1 106.0 49.8 104.6 C48.6 103.2 48.8 101.7 47.5 101.4 Z';

function Cap({ id, view }: { id: string; view: View }) {
  const side = view === 'left' || view === 'right';
  const front = view === 'front';
  const CROWN = side ? CAP_SIDE_SHAPE : front ? CAP_FRONT : CAP_BACK;
  const defs = (
    <defs>
      <clipPath id={`${id}-crown`}><path d={CROWN} /></clipPath>
      <linearGradient id={`${id}-cedge`} gradientUnits="userSpaceOnUse" x1={side ? 2 : 36} x2={side ? 176 : 164} y1="0" y2="0">
        <stop offset="0" stopOpacity=".12" /><stop offset=".25" stopOpacity="0" /><stop offset=".75" stopOpacity="0" /><stop offset="1" stopOpacity=".12" />
      </linearGradient>
      <radialGradient id={`${id}-clit`} cx=".5" cy=".2" r=".65"><stop offset="0" stopColor="#fff" stopOpacity=".12" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      <linearGradient id={`${id}-cbase`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="100" y2="138"><stop offset="0" stopOpacity="0" /><stop offset="1" stopOpacity=".09" /></linearGradient>
      <linearGradient id={`${id}-brim`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="112" y2="155"><stop offset="0" stopOpacity=".02" /><stop offset="1" stopOpacity=".12" /></linearGradient>
    </defs>
  );
  const crownDepth = (
    <g clipPath={`url(#${id}-crown)`} className="ml-emb__depth">
      <rect x="0" y="30" width="200" height="128" fill={`url(#${id}-cedge)`} />
      <rect x="0" y="30" width="200" height="128" fill={`url(#${id}-clit)`} />
      <rect x="0" y="100" width="200" height="38" fill={`url(#${id}-cbase)`} />
    </g>
  );
  const eyelet = (x: number, y: number) => <path d={`M${x - 1.8} ${y} a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z`} className="is-eyelet" />;
  const button = (x: number, y: number) => <path d={`M${x - 5} ${y + 0.4} Q${x} ${y - 3.6} ${x + 5} ${y + 0.4} Q${x} ${y + 2.4} ${x - 5} ${y + 0.4} Z`} className="is-btn" />;
  if (front) {
    // a structured front: one smooth panel; the brim seen from the front, its top a band between the seam and its
    // curved front edge, whose ends drop lower than its middle; the inside of the cap dark under the brim
    return (
      <>
        {defs}
        <path d={CROWN} />
        {crownDepth}
        {eyelet(72.4, 62.6)}
        {eyelet(128.1, 62.6)}
        {button(100, 51.1)}
        <path d={CAP_FRONT_UNDER} className="is-inside" />
        <path d={CAP_FRONT_BRIM} className="is-shade" />
        <path d={CAP_FRONT_BRIM} className="is-tone" style={{ fill: `url(#${id}-brim)` }} />
        <path d="M41.5 148.7 C43.5 148.0 49.1 146.1 53.4 144.1 C57.7 142.2 62.6 139.0 67.2 136.8 C71.9 134.6 75.8 132.6 81.3 131.2 C86.7 129.8 93.7 128.5 100.0 128.4 C106.2 128.2 113.2 129.2 118.7 130.2 C124.1 131.3 128.1 132.9 132.7 134.9 C137.4 136.9 142.2 140.1 146.6 142.3 C151.0 144.6 157.0 147.3 159.0 148.3" className="is-line is-soft" />
        <path d="M40.9 147.0 C42.8 146.2 48.4 144.5 52.6 142.5 C56.9 140.5 61.7 137.3 66.4 135.1 C71.1 132.9 75.2 130.8 80.8 129.4 C86.4 128.0 93.5 126.7 99.9 126.5 C106.3 126.4 113.4 127.3 119.0 128.4 C124.6 129.6 128.7 131.2 133.5 133.2 C138.2 135.3 143.1 138.5 147.5 140.7 C151.8 142.9 157.8 145.6 159.8 146.6" className="is-stitch" />
        <path d="M39.9 144.4 C41.8 143.7 47.3 141.9 51.5 140.0 C55.7 138.0 60.5 134.8 65.3 132.6 C70.0 130.4 74.3 128.2 80.1 126.7 C85.9 125.3 93.3 123.9 99.9 123.8 C106.4 123.6 113.8 124.6 119.6 125.7 C125.4 126.9 129.7 128.6 134.6 130.7 C139.4 132.8 144.3 136.0 148.7 138.2 C153.1 140.5 159.0 143.2 161.0 144.2" className="is-stitch" />
      </>
    );
  }
  if (!side) {
    return (
      <>
        {defs}
        <path d={CROWN} />
        {crownDepth}
        {/* the centre seam, double-stitched, from the button to the top of the opening */}
        <path d="M97.7 39.1 L97.7 85.5 M102.3 39.1 L102.3 85.5" className="is-line is-soft is-seam" />
        <path d="M96.1 39.1 L96.1 84.5 M103.9 39.1 L103.9 84.5" className="is-stitch" />
        {eyelet(71.5, 58.4)}
        {eyelet(128.1, 58.4)}
        {button(100, 36.8)}
        {/* the arched opening, stitched round, with the strap across its foot and the slider on the right */}
        <path d={CAP_BACK_OPEN} className="is-inside" />
        <path d="M74.7 130.6 C74.7 129.2 74.6 124.6 74.7 122.0 C74.8 119.3 75.0 117.0 75.2 114.7 C75.3 112.5 75.3 110.3 75.6 108.6 C75.8 106.8 76.2 105.5 76.8 104.2 C77.3 102.9 78.0 101.9 78.8 100.7 C79.6 99.5 80.4 98.2 81.6 97.0 C82.8 95.8 84.3 94.4 86.0 93.3 C87.8 92.2 89.9 91.2 92.3 90.4 C94.6 89.7 97.4 88.8 100.0 88.8 C102.6 88.8 105.4 89.7 107.7 90.4 C110.1 91.2 112.2 92.2 114.0 93.3 C115.7 94.4 117.2 95.8 118.4 97.0 C119.6 98.2 120.4 99.5 121.2 100.7 C122.0 101.9 122.7 102.9 123.2 104.2 C123.8 105.5 124.2 106.8 124.4 108.6 C124.7 110.3 124.7 112.5 124.8 114.7 C125.0 117.0 125.2 119.3 125.3 122.0 C125.4 124.6 125.3 129.2 125.3 130.6" className="is-stitch" />
        <path d="M70.1 116.8 L129.9 116.8 L129.9 129.2 L70.1 129.2 Z" className="is-shade" />
        <path d="M71.7 118.8 L128.3 118.8 M71.7 127.2 L128.3 127.2" className="is-stitch" />
        <path d="M115.6 115.0 L119.8 115.0 L119.8 131.1 L115.6 131.1 Z" className="is-btn" />
      </>
    );
  }
  const flip = view === 'right' ? 'translate(200 0) scale(-1 1)' : undefined;
  // seen from the left: the crown rises steeply from the brim, domes over the button and rounds down to the strap;
  // the brim is long and nearly flat, its top edge sloping gently down to a rounded tip, stitched in rows that
  // follow its edge; the right side is the mirror image
  return (
    <g transform={flip}>
      {defs}
      <path d={CROWN} />
      {crownDepth}
      {/* the front panel's seam (double-stitched) and the rear panel seam, both from the button down */}
      <path d="M124.8 48.0 C123.3 48.3 118.5 48.8 115.6 49.8 C112.7 50.9 109.9 52.8 107.3 54.4 C104.8 56.1 102.4 58.1 100.4 60.0 C98.4 61.8 96.9 63.5 95.4 65.5 C93.8 67.5 92.5 69.8 91.2 71.9 C90.0 74.1 88.9 76.2 88.0 78.4 C87.1 80.5 86.4 82.7 85.7 84.8 C85.0 86.9 84.5 89.1 83.9 91.2 C83.3 93.4 82.7 95.5 82.0 97.7 C81.4 99.9 80.6 102.3 79.7 104.6 C78.9 106.9 77.9 109.2 77.0 111.5 C76.1 113.8 74.7 117.2 74.2 118.4" className="is-line is-soft is-seam" />
      <path d="M124.4 45.7 C122.8 46.1 117.9 46.6 114.8 47.7 C111.8 48.8 108.7 50.8 106.1 52.5 C103.4 54.3 101.0 56.3 98.9 58.3 C96.8 60.2 95.2 62.0 93.6 64.1 C92.0 66.2 90.5 68.5 89.2 70.8 C88.0 73.0 86.9 75.2 85.9 77.5 C85.0 79.7 84.2 81.9 83.5 84.1 C82.8 86.3 82.3 88.5 81.7 90.6 C81.1 92.8 80.5 94.8 79.8 97.0 C79.2 99.2 78.4 101.5 77.6 103.8 C76.7 106.1 75.8 108.3 74.8 110.6 C73.9 112.9 72.5 116.4 72.1 117.5" className="is-stitch" />
      <path d="M125.3 50.3 C123.8 50.5 119.2 51.0 116.4 52.0 C113.6 53.0 111.0 54.7 108.6 56.4 C106.2 58.0 103.9 59.9 102.0 61.7 C100.1 63.4 98.7 65.0 97.2 66.9 C95.7 68.8 94.4 71.0 93.2 73.1 C92.1 75.1 91.0 77.2 90.1 79.3 C89.2 81.3 88.6 83.4 87.9 85.5 C87.2 87.6 86.7 89.7 86.1 91.9 C85.5 94.0 84.9 96.1 84.2 98.4 C83.5 100.6 82.8 103.0 81.9 105.4 C81.0 107.7 80.0 110.0 79.1 112.3 C78.2 114.6 76.8 118.1 76.4 119.2" className="is-stitch" />
      <path d="M129.4 48.5 C129.6 49.6 130.3 52.5 130.3 55.4 C130.4 58.2 130.3 61.6 129.9 65.5 C129.4 69.3 128.4 73.9 127.6 78.4 C126.7 82.8 125.6 87.6 124.8 92.2 C124.1 96.8 123.5 101.5 123.0 106.0 C122.4 110.4 122.0 114.7 121.6 118.8 C121.2 123.0 120.8 128.8 120.7 130.8" className="is-line is-soft is-seam" />
      <path d="M127.6 48.7 C127.7 49.8 128.4 52.7 128.5 55.4 C128.6 58.2 128.5 61.5 128.1 65.3 C127.6 69.0 126.6 73.6 125.8 78.0 C124.9 82.4 123.8 87.2 123.0 91.9 C122.2 96.5 121.7 101.3 121.2 105.7 C120.6 110.2 120.2 114.5 119.8 118.7 C119.4 122.8 119.0 128.7 118.8 130.7" className="is-stitch" />
      {eyelet(120.2, 68.7)}
      {eyelet(161.6, 73.3)}
      {eyelet(83.4, 60.9)}
      {button(127.1, 47.1)}
      <path d="M97.2 123.4 C98.8 123.7 103.0 124.3 106.4 124.8 C109.9 125.4 114.1 126.0 117.9 126.7 C121.8 127.3 125.6 128.0 129.4 128.5 C133.3 129.0 137.1 129.5 140.9 129.9 C144.8 130.3 148.6 130.6 152.4 130.8 C156.3 131.0 160.8 131.3 163.9 131.3 C167.1 131.3 170.1 130.9 171.3 130.8" className="is-stitch" />
      {/* the brim, the same cloth as the crown, with rows of stitching that follow its edge */}
      <path d={CAP_SIDE_BRIM} />
      <path d={CAP_SIDE_BRIM} className="is-tone" style={{ fill: `url(#${id}-brim)` }} />
      <path d="M42.8 105.9 C41.4 106.2 37.3 107.1 34.5 107.7 C31.8 108.3 29.0 108.9 26.3 109.6 C23.5 110.2 20.5 110.8 18.0 111.4 C15.5 112.0 12.8 112.5 11.1 113.1 C9.4 113.7 8.7 114.2 7.8 115.0 C7.0 115.9 6.4 116.8 6.0 118.2 C5.5 119.5 5.2 121.6 5.2 123.3 C5.3 125.0 5.7 127.0 6.3 128.3 C6.8 129.7 7.3 130.6 8.6 131.4 C9.9 132.2 11.7 132.7 14.3 133.2 C16.8 133.7 20.4 134.3 23.9 134.5 C27.3 134.7 31.2 134.7 34.9 134.5 C38.6 134.3 42.3 133.7 46.0 133.1 C49.8 132.5 53.5 131.8 57.3 130.9 C61.0 130.0 64.8 128.8 68.6 127.7 C72.4 126.6 78.2 125.0 80.1 124.5" className="is-stitch" />
      <path d="M43.6 109.5 C42.2 109.8 38.1 110.7 35.3 111.3 C32.6 111.9 29.8 112.5 27.1 113.1 C24.3 113.8 21.3 114.4 18.9 115.0 C16.4 115.5 13.9 116.1 12.5 116.5 C11.1 116.9 10.9 117.1 10.4 117.6 C9.9 118.1 9.7 118.4 9.4 119.3 C9.2 120.3 8.9 121.9 8.9 123.2 C8.9 124.4 9.3 126.0 9.6 126.8 C9.9 127.7 9.7 127.9 10.6 128.3 C11.5 128.8 12.8 129.2 15.1 129.6 C17.3 130.0 20.8 130.6 24.1 130.8 C27.4 131.0 31.1 131.0 34.7 130.8 C38.2 130.6 41.8 130.1 45.5 129.5 C49.1 128.9 52.7 128.2 56.4 127.3 C60.1 126.4 63.8 125.2 67.6 124.2 C71.4 123.1 77.2 121.5 79.1 121.0" className="is-stitch" />
      <path d="M44.4 113.1 C43.0 113.4 38.9 114.3 36.1 114.9 C33.4 115.5 30.6 116.1 27.9 116.7 C25.1 117.3 22.1 118.0 19.7 118.5 C17.4 119.1 14.9 119.7 13.8 119.9 C12.7 120.2 13.2 120.1 13.0 120.2 C12.9 120.3 13.0 120.0 12.9 120.5 C12.9 121.0 12.6 122.2 12.6 123.0 C12.6 123.8 12.9 124.9 13.0 125.3 C13.0 125.6 12.2 125.1 12.6 125.2 C13.1 125.4 13.9 125.7 15.8 126.0 C17.8 126.3 21.2 127.0 24.3 127.1 C27.4 127.3 31.0 127.4 34.5 127.1 C37.9 126.9 41.4 126.4 44.9 125.9 C48.4 125.3 51.9 124.6 55.5 123.7 C59.2 122.9 62.9 121.7 66.6 120.6 C70.4 119.6 76.2 117.9 78.1 117.4" className="is-stitch" />
      <path d="M45.2 116.6 C43.8 117.0 39.7 117.9 36.9 118.5 C34.2 119.1 31.4 119.7 28.7 120.3 C25.9 120.9 22.8 121.6 20.6 122.1 C18.3 122.6 15.9 123.3 15.1 123.4 C14.3 123.5 15.4 123.1 15.6 122.8 C15.8 122.5 16.3 121.6 16.4 121.7 C16.5 121.7 16.3 122.6 16.3 122.9 C16.2 123.3 16.6 123.9 16.3 123.7 C16.0 123.6 14.6 122.4 14.6 122.2 C14.7 121.9 15.0 122.2 16.6 122.4 C18.3 122.6 21.6 123.3 24.6 123.5 C27.5 123.6 30.9 123.7 34.2 123.5 C37.5 123.3 40.9 122.8 44.3 122.2 C47.7 121.7 51.1 121.0 54.7 120.2 C58.2 119.3 61.9 118.1 65.7 117.1 C69.4 116.0 75.2 114.4 77.2 113.9" className="is-stitch" />
    </g>
  );
}

// (Han, 11 Dec 2026) Hats that aren't caps, drawn from the front at the cap's scale (6 units to the cm, 20 cm across)
// with the same soft shading: a chef's toque, a beanie and a wide-brimmed hat
function HatShade({ id, clip, y0, y1 }: { id: string; clip: string; y0: number; y1: number }) {
  return (
    <>
      <defs>
        <clipPath id={`${id}-hat`}><path d={clip} /></clipPath>
        <linearGradient id={`${id}-hedge`} gradientUnits="userSpaceOnUse" x1="30" x2="170" y1="0" y2="0">
          <stop offset="0" stopOpacity=".12" /><stop offset=".25" stopOpacity="0" /><stop offset=".75" stopOpacity="0" /><stop offset="1" stopOpacity=".12" />
        </linearGradient>
        <radialGradient id={`${id}-hlit`} cx=".5" cy=".2" r=".65"><stop offset="0" stopColor="#fff" stopOpacity=".12" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      </defs>
      <g clipPath={`url(#${id}-hat)`} className="ml-emb__depth">
        <rect x="0" y={y0} width="200" height={y1 - y0} fill={`url(#${id}-hedge)`} />
        <rect x="0" y={y0} width="200" height={y1 - y0} fill={`url(#${id}-hlit)`} />
      </g>
    </>
  );
}

const TOQUE_PUFF = 'M50 128 C40 118 30 100 34 80 C38 58 56 42 78 40 C86 32 114 32 122 40 C144 42 162 58 166 80 C170 100 160 118 150 128 Z';
const TOQUE_BAND = 'M46 126 Q100 121 154 126 L154 162 Q100 167 46 162 Z';
function Toque({ id }: { id: string }) {
  return (
    <>
      <path d={TOQUE_PUFF} />
      <HatShade id={id} clip={TOQUE_PUFF} y0={30} y1={130} />
      {/* the pleats, gathered into the band */}
      {[-48, -32, -16, 0, 16, 32, 48].map((dx) => (
        <path key={dx} d={`M${100 + dx * 0.86} 126 C${100 + dx * 1.05} 104 ${100 + dx * 1.2} 74 ${100 + dx * 0.9} 44`} className="is-line is-soft is-seam" />
      ))}
      <path d={TOQUE_BAND} />
      <HatShade id={`${id}b`} clip={TOQUE_BAND} y0={120} y1={168} />
      <path d="M48 130 Q100 125 152 130 M48 158 Q100 163 152 158" className="is-stitch" />
    </>
  );
}

const BEANIE_DOME = 'M42 122 C40 92 52 66 74 56 C90 49 110 49 126 56 C148 66 160 92 158 122 Z';
const BEANIE_CUFF = 'M38 118 Q100 112 162 118 L161 150 Q100 156 39 150 Z';
function Beanie({ id }: { id: string }) {
  return (
    <>
      <path d={BEANIE_DOME} />
      <HatShade id={id} clip={BEANIE_DOME} y0={46} y1={124} />
      {/* the crown seams meeting on top */}
      <path d="M100 51 L100 116 M100 51 C84 64 76 90 74 116 M100 51 C116 64 124 90 126 116" className="is-line is-soft is-seam" />
      <path d={BEANIE_CUFF} className="is-shade" />
      <HatShade id={`${id}c`} clip={BEANIE_CUFF} y0={110} y1={158} />
      {/* the folded cuff's ribbing */}
      {Array.from({ length: 21 }, (_, i) => 44 + i * 5.6).map((x) => (
        <path key={x} d={`M${x} ${119 - Math.abs(x - 100) * -0.02 - 2} L${x} ${150 + 3 - Math.abs(x - 100) * 0.05}`} className="is-line is-soft" style={{ strokeWidth: 0.5, opacity: 0.6 }} />
      ))}
    </>
  );
}

const BRIM_CROWN = 'M60 118 C58 96 60 74 66 66 C74 56 126 56 134 66 C140 74 142 96 140 118 Q100 125 60 118 Z';
const BRIM_BRIM = 'M8 124 C8 110 60 106 100 106 C140 106 192 110 192 124 C192 138 150 146 100 146 C50 146 8 138 8 124 Z';
function BrimHat({ id }: { id: string }) {
  return (
    <>
      <path d={BRIM_BRIM} className="is-shade" />
      <HatShade id={`${id}r`} clip={BRIM_BRIM} y0={104} y1={148} />
      <path d="M20 124 C20 114 62 112 100 112 C138 112 180 114 180 124" className="is-stitch" />
      <path d={BRIM_CROWN} />
      <HatShade id={id} clip={BRIM_CROWN} y0={54} y1={120} />
      <path d="M66 66 C80 72 120 72 134 66" className="is-line is-soft is-seam" />
      {/* the band round the foot of the crown */}
      <path d="M59.5 107 Q100 114 140.5 107 L140 118 Q100 125 60 118 Z" className="is-shade" />
      <path d="M60 109.5 Q100 116.5 140 109.5 M60 115.5 Q100 122.5 140 115.5" className="is-stitch" />
    </>
  );
}

// (Han, 3 Dec 2026: the logo size should show on the preview.) When a position is chosen or focused, its view
// zooms in on it (CSS scale with the origin at the spot) and the marks there are drawn at their real size: a share
// of the garment's width (sizeFraction) times the drawing's width across the chest, in drawing units.
const ACROSS: Record<Shape, number> = { top: 84, cap: 120, toque: 120, beanie: 120, brimhat: 120 }; // top: chest x 58–142; cap: front panel x 40–160
const ZOOM: Record<Shape, number> = { top: 1.6, cap: 1.3, toque: 1.3, beanie: 1.3, brimhat: 1.3 }; // (Han, 3 Dec 2026: keep the whole garment in sight)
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
  cap: { x: 14, y: 7, w: 172, h: 189.2 },
  toque: { x: 14, y: 6, w: 172, h: 189.2 },
  beanie: { x: 14, y: -4, w: 172, h: 189.2 },
  brimhat: { x: 4, y: 4, w: 192, h: 211.2 },
};
// a cap's back and sides sit lower in the drawing than its front with the brim, so their cards are centred on them
const CAP_LOW = { x: 14, y: -6, w: 172, h: 189.2 };
const CAP_SIDE = { x: -2.5, y: -6, w: 182, h: 200.2 };
const CAP_SIDE_R = { x: 20.5, y: -6, w: 182, h: 200.2 }; // the mirror image
// (Han, 11 Dec 2026) a hoodie's hood is worn up, so its cards take in the head too (still 10 : 11)
const HOOD_FRAME = { x: -2, y: -34, w: 204, h: 224.4 };
const HOOD_SIDE = { x: 2, y: -42, w: 196, h: 215.6 };
const boxOf = (shape: Shape, v: View, long = false, hood = false) =>
  shape === 'top' && (v === 'left' || v === 'right') ? (hood ? HOOD_SIDE : long ? SIDE_BOX_LONG : SIDE_BOX) : shape === 'cap' && v !== 'front' ? (v === 'back' ? CAP_LOW : v === 'right' ? CAP_SIDE_R : CAP_SIDE) : hood ? HOOD_FRAME : FRAME[shape];
// A soft shadow on the floor under the garment (not on the close-up side views of a top)
const FLOOR: Record<Shape, Partial<Record<View, { cx: number; cy: number; rx: number; ry: number }>>> = {
  top: { front: { cx: 100, cy: 205, rx: 50, ry: 5 }, back: { cx: 100, cy: 205, rx: 50, ry: 5 } },
  cap: { front: { cx: 100, cy: 155, rx: 64, ry: 5 }, back: { cx: 100, cy: 131, rx: 62, ry: 5 }, left: { cx: 88, cy: 139, rx: 84, ry: 5 }, right: { cx: 112, cy: 139, rx: 84, ry: 5 } },
  toque: { front: { cx: 100, cy: 166, rx: 60, ry: 5 } },
  beanie: { front: { cx: 100, cy: 155, rx: 66, ry: 5 } },
  brimhat: { front: { cx: 100, cy: 150, rx: 88, ry: 5 } },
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
  texts?: Record<string, { sample: string; placeholder: string; colour?: string | null }>; // colour: the thread (Han, 11 Dec 2026)
  onToggle: (p: string) => void;
  labels?: Record<string, string>; // position -> which logo ("1", "2") when there are several
  images?: Record<string, string>; // position -> preview of the logo placed there
  zoomAt?: string | null; // the position zoomed in on (Han, 3 Dec 2026)
  marks?: Record<string, number>; // position -> the logo's or text's width as a share of the garment's width
  textFont?: number; // the letters' height as a share of the garment's width (Han, 3 Dec 2026)
  onZoomOut?: () => void;
}) {
  // (Han, 11 Dec 2026) every top but the apron is drawn from the polo photos' shape (garment-tops), with its spots
  const polo = shape === 'top' && style !== 'apron';
  const sl: Sleeve = style === 'vest' ? 'none' : sleeve ?? defaultSleeve(style);
  const spots = polo ? { ...SPOTS.top, ...POLO_SPOTS } : SPOTS[shape];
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
        const across = polo ? POLO_ACROSS : ACROSS[shape];
        const box = polo ? topBox(v.id, style === 'hoodie', sl === 'long') : boxOf(shape, v.id, (sleeve ?? defaultSleeve(style)) === 'long' && style !== 'vest' && style !== 'apron', shape === 'top' && style === 'hoodie');
        const side = shape === 'top' && (v.id === 'left' || v.id === 'right');
        // the zoom, scaled to the card's frame so the zoomed view shows the same area as before the closer framing
        const k = side ? 1.2 * (box.w / SIDE_BOX.w) : (shape === 'top' && zoomAt === 'Back' ? ZOOM_WIDE : ZOOM[shape]) * (box.w / FULL.w);
        const floor = polo ? (v.id === 'front' || v.id === 'back' ? POLO_FLOOR : undefined) : FLOOR[shape][v.id];
        return (
          <figure key={v.id} className={`ml-emb__view${big ? ' is-zoomed' : ''}`} hidden={!!zoomed && !big} onClick={big ? onZoomOut : undefined}>
            <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true">
              <g className="ml-emb__zoom" style={{ transform: zoomTransform(last.current[v.id], big ? k : 1, { x: box.x + box.w / 2, y: box.y + box.h / 2 }) }}>
                {floor && <ellipse className="ml-emb__floor" {...floor} fill={`url(#${uid}-floor)`} />}
                {polo ? <TopDrawing style={style} sleeve={sl} view={v.id} /> : <Outline shape={shape} view={v.id} style={style} sleeve={sleeve} />}
                {here.map((p) => {
                  const s = spots[p];
                  const on = logo.includes(p);
                  const tx = texts[p];
                  const text = !!tx;
                  const textSample = tx?.sample ?? '';
                  const real = marks?.[p] && (on || text) ? marks[p] * across : 0; // real size in every view (Han, 3 Dec 2026) // real-size width, in drawing units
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
                              const fs = Math.min(textFont ? (textFont * across) / 0.7 : real * 0.22, real / (word.length * 0.58)); // cap height ≈ 0.7 em
                              return <text x={s.x} y={s.y + fs * 0.35} fontSize={fs} textAnchor="middle" className={textSample ? undefined : 'is-placeholder'} style={textSample && tx?.colour ? { fill: tx.colour } : undefined}>{word}</text>;
                            })()}
                      </g>
                    );
                  }
                  // (Han, 3 Dec 2026: the outline was oversized.) The dashed box is the area a logo is stitched in at
                  // that spot, at real scale; a larger clear area around it keeps it easy to tap.
                  const w = Math.max(10, sizeFraction(spotAreaCm(p, garmentType), garmentType) * across);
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
  ownType == null || ownStyle(ownType) ? 'top' : ownType === 'cap' || ownType === 'toque' || ownType === 'beanie' || ownType === 'brimhat' ? ownType : null;
