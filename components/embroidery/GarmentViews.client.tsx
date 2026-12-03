'use client';

// Front, back, left side and right side of the garment, with the chosen embroidery positions marked
// (Han, 3 Dec 2026: "there must be side view, left and right"). Sleeves are on the side views. Left and right
// are the wearer's: on the front view the wearer's left chest is on the viewer's right. Tapping a spot toggles
// the logo there; the chips under the views are the keyboard and screen-reader way to do the same.

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { sizeFraction, spotAreaCm } from '@/lib/embroidery-shared';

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
const mirror = (d: string) => d.replace(/([ML]|^| )(-?[\d.]+) (-?[\d.]+)/g, (_, c, x, y) => `${c}${f(200 - Number(x))} ${y}`);

// Polo sleeve (viewer's left): shoulder 52,40 → cuff 18,86 → 42,100 → underarm 60,80; band line 23,79 → 46,93
const CUFF: P[] = [[18, 86], [42, 100]];
const BAND: P[] = [[23, 79], [46, 93]];
const SLEEVE_RIBS = ribs(CUFF, BAND, 14);
const SLEEVE_STITCH = offset(BAND[0], BAND[1], -1.8, 0.07);

/** Soft depth: shading from transparent black (and a faint highlight), so it suits every fabric colour. */
function Depth({ id, view }: { id: string; view: View }) {
  if (view === 'front' || view === 'back') {
    return (
      <>
        <defs>
          <clipPath id={`${id}-body`}><path d="M60 80 L58 200 Q100 207 142 200 L140 80 L148 40 Q134 30 120 26 Q100 34 80 26 Q66 30 52 40 Z" /></clipPath>
          <linearGradient id={`${id}-edge`} gradientUnits="userSpaceOnUse" x1="58" x2="142" y1="0" y2="0">
            <stop offset="0" stopOpacity=".1" /><stop offset=".2" stopOpacity="0" /><stop offset=".8" stopOpacity="0" /><stop offset="1" stopOpacity=".1" />
          </linearGradient>
          <radialGradient id={`${id}-neck`}><stop offset="0" stopOpacity=".1" /><stop offset="1" stopOpacity="0" /></radialGradient>
          <radialGradient id={`${id}-lit`}><stop offset="0" stopColor="#fff" stopOpacity=".09" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
          <linearGradient id={`${id}-hem`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="176" y2="204"><stop offset="0" stopOpacity="0" /><stop offset="1" stopOpacity=".06" /></linearGradient>
          <linearGradient id={`${id}-under-l`} gradientUnits="userSpaceOnUse" x1="51" y1="90" x2="43" y2="82.5"><stop offset="0" stopOpacity=".12" /><stop offset="1" stopOpacity="0" /></linearGradient>
          <linearGradient id={`${id}-under-r`} gradientUnits="userSpaceOnUse" x1="149" y1="90" x2="157" y2="82.5"><stop offset="0" stopOpacity=".12" /><stop offset="1" stopOpacity="0" /></linearGradient>
        </defs>
        <g clipPath={`url(#${id}-body)`} className="ml-emb__depth">
          <rect x="56" y="20" width="88" height="190" fill={`url(#${id}-edge)`} />
          <rect x="56" y="176" width="88" height="34" fill={`url(#${id}-hem)`} />
          <ellipse cx="100" cy="100" rx="40" ry="62" fill={`url(#${id}-lit)`} />
          <ellipse cx="100" cy={view === 'front' ? 36 : 31} rx="30" ry="12" fill={`url(#${id}-neck)`} />
        </g>
        <polygon className="ml-emb__depth" points="52,40 18,86 42,100 60,80" fill={`url(#${id}-under-l)`} />
        <polygon className="ml-emb__depth" points="148,40 182,86 158,100 140,80" fill={`url(#${id}-under-r)`} />
      </>
    );
  }
  return null;
}

export function Outline({ shape, view }: { shape: Shape; view: View }) {
  const id = `g${useId().replace(/[^a-zA-Z0-9]/g, '')}`; // (Han, 3 Dec 2026: better mockup) ids for gradients
  if (shape === 'cap') return <Cap id={id} view={view} />;
  if (view === 'front' || view === 'back') {
    // (Han, 3 Dec 2026: a cleaner mockup.) A flat technical sketch of a polo, as embroidery placement sheets draw
    // it: no arms, short sleeves out at an angle with a hem band, set-in armhole seams, curved hem.
    const front = view === 'front';
    return (
      <>
        <path d={`M80 26 Q66 30 52 40 L18 86 L42 100 L60 80 L58 200 Q100 207 142 200 L140 80 L158 100 L182 86 L148 40 Q134 30 120 26 ${front ? 'Q100 42' : 'Q100 31'} 80 26 Z`} />
        {/* (Han, 3 Dec 2026: better mockup) shading for volume, then seams, topstitching and rib knit */}
        <Depth id={id} view={view} />
        <path d="M52 40 Q58 62 60 80" className="is-line" />
        <path d="M148 40 Q142 62 140 80" className="is-line" />
        <path d="M54.4 42 Q60.2 62 62.3 79" className="is-stitch" />
        <path d="M145.6 42 Q139.8 62 137.7 79" className="is-stitch" />
        <path d="M78.5 29.6 Q66 33.4 55 41.6" className="is-line is-soft is-seam" />
        <path d="M121.5 29.6 Q134 33.4 145 41.6" className="is-line is-soft is-seam" />
        <path d="M23 79 L46 93" className="is-line" />
        <path d="M177 79 L154 93" className="is-line" />
        <path d={SLEEVE_RIBS + mirror(SLEEVE_RIBS)} className="is-rib" />
        <path d={SLEEVE_STITCH + mirror(SLEEVE_STITCH)} className="is-stitch" />
        <path d="M59 191 Q100 198 141 191" className="is-line is-soft" />
        <path d="M59.2 195.2 Q100 202.2 140.8 195.2" className="is-stitch" />
        {front ? (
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
        )}
      </>
    );
  }
  // Side views: the shirt from the wearer's side, front edge on the left, the short sleeve over the side seam.
  // The right side is the mirror image.
  const flip = view === 'right' ? 'translate(200 0) scale(-1 1)' : undefined;
  return (
    <g transform={flip}>
      {/* (Han, 3 Dec 2026: better side views) the body in profile, chest curving out at the front (left), the back
          dropping a little longer at the hem, a side seam with the polo's vent, the collar band and its point, and
          the short sleeve hanging from the shoulder, angled slightly forward, with its hem band */}
      <defs>
        {/* (Han, 3 Dec 2026: better mockup) shading: the body's front and back edges, the sleeve's shadow on the
            body, and the sleeve darker underneath */}
        <clipPath id={`${id}-sbody`}><path d="M84 24 Q74 27 72 40 Q66 66 68 96 L68 196 Q100 203 132 202 L132 92 Q133 52 127 34 Q122 25 116 24 Z" /></clipPath>
        <linearGradient id={`${id}-sedge`} gradientUnits="userSpaceOnUse" x1="68" x2="133" y1="0" y2="0">
          <stop offset="0" stopOpacity=".06" /><stop offset=".22" stopOpacity="0" /><stop offset=".78" stopOpacity="0" /><stop offset="1" stopOpacity=".07" />
        </linearGradient>
        <radialGradient id={`${id}-cast`}><stop offset="0" stopOpacity=".08" /><stop offset="1" stopOpacity="0" /></radialGradient>
        <linearGradient id={`${id}-sunder`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="90" y2="64"><stop offset="0" stopOpacity=".07" /><stop offset="1" stopOpacity="0" /></linearGradient>
        <linearGradient id={`${id}-slit`} gradientUnits="userSpaceOnUse" x1="80" x2="122" y1="0" y2="0"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset=".45" stopColor="#fff" stopOpacity=".1" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
      </defs>
      <path d="M84 24 Q74 27 72 40 Q66 66 68 96 L68 196 Q100 203 132 202 L132 92 Q133 52 127 34 Q122 25 116 24 Z" />
      <g clipPath={`url(#${id}-sbody)`} className="ml-emb__depth">
        <rect x="66" y="20" width="68" height="185" fill={`url(#${id}-sedge)`} />
        <ellipse cx="100" cy="92" rx="26" ry="8" fill={`url(#${id}-cast)`} />
      </g>
      <path d="M101 92 L101 186" className="is-line is-soft" />
      <path d="M101 186 L101 200 M98.5 186 L103.5 186" className="is-line" />
      <path d="M69 188 Q100 195 131 194" className="is-line is-soft" />
      <path d="M68.8 192.2 Q100 199.2 131.2 198.2" className="is-stitch" />
      <path d="M83 25 Q100 16 117 25 L117 31 Q100 24 83 32 Z" className="is-shade" />
      <path d={ribs([[83.4, 25.2], [100, 16.8], [116.6, 25.2]], [[83.4, 31.4], [100, 24.6], [116.6, 30.6]], 16, 0.04, 0.96)} className="is-rib" />
      <path d="M83 30 L76 44 L90 35 Z" className="is-shade" />
      <path d="M88 31 Q101 19 115 30 Q120 56 123 83 Q100 93 77 87 Q81 58 88 31 Z" className="is-sleeve" />
      <path d="M88 31 Q101 19 115 30 Q120 56 123 83 Q100 93 77 87 Q81 58 88 31 Z" className="is-tone" style={{ fill: `url(#${id}-slit)` }} />
      <path d="M88 31 Q101 19 115 30 Q120 56 123 83 Q100 93 77 87 Q81 58 88 31 Z" className="is-tone" style={{ fill: `url(#${id}-sunder)` }} />
      <path d={ribs([[77.6, 86.6], [100, 92.6], [122.6, 82.4]], [[78.4, 79.6], [100, 86.4], [122.2, 76.6]], 18, 0.04, 0.96)} className="is-rib" />
      <path d="M78 79 Q100 86 122.4 76" className="is-line" />
      <path d="M79.2 76.6 Q100 83.4 121.9 73.6" className="is-stitch" />
      <path d="M90.4 33.6 Q101 23.2 112.8 32.4" className="is-stitch" />
      <path d="M93 38 Q90 56 89 72" className="is-line is-soft" />
      <path d="M113 40 Q116 56 117 70" className="is-line is-soft" />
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
// (Han, 3 Dec 2026: better canvas) The other cards are framed closer on the garment too, still 10 : 11, so the
// drawing fills more of the card. The zoom scales down to match, so a zoomed view shows exactly what it did.
const FULL = { x: 0, y: 0, w: 200, h: 220 };
const FRAME: Record<Shape, { x: number; y: number; w: number; h: number }> = {
  top: { x: 10, y: 12, w: 180, h: 198 },
  cap: { x: 14, y: 14, w: 172, h: 189.2 },
};
// a cap's back and sides sit lower in the drawing than its front with the brim, so their cards are centred on them
const CAP_LOW = { x: 14, y: -6, w: 172, h: 189.2 };
const boxOf = (shape: Shape, v: View) => (shape === 'top' && (v === 'left' || v === 'right') ? SIDE_BOX : shape === 'cap' && v !== 'front' ? CAP_LOW : FRAME[shape]);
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

export function GarmentViews({ shape, garmentType = null, colour = '#ffffff', positions, logo, textAt, onToggle, labels, images, zoomAt, marks, textSample, textFont, textPlaceholder = 'Your text', onZoomOut }: {
  shape: Shape;
  garmentType?: string | null; // for the real size of each spot's outline
  colour?: string; // the fabric colour, as #rrggbb (Han, 3 Dec 2026: better mockup); see garmentHex
  positions: string[]; // the positions the garment offers
  logo: string[]; // where the logo goes
  textAt: string | null; // where the text or names go
  onToggle: (p: string) => void;
  labels?: Record<string, string>; // position -> which logo ("1", "2") when there are several
  images?: Record<string, string>; // position -> preview of the logo placed there
  zoomAt?: string | null; // the position zoomed in on (Han, 3 Dec 2026)
  marks?: Record<string, number>; // position -> the logo's or text's width as a share of the garment's width
  textSample?: string; // what the text says, for the real-size text
  textFont?: number; // the letters' height as a share of the garment's width (Han, 3 Dec 2026)
  textPlaceholder?: string; // shown faintly until the customer types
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
        const box = boxOf(shape, v.id);
        const side = box === SIDE_BOX;
        // the zoom, scaled to the card's frame so the zoomed view shows the same area as before the closer framing
        const k = side ? 1.2 : (shape === 'top' && zoomAt === 'Back' ? ZOOM_WIDE : ZOOM[shape]) * (box.w / FULL.w);
        const floor = FLOOR[shape][v.id];
        return (
          <figure key={v.id} className={`ml-emb__view${big ? ' is-zoomed' : ''}`} hidden={!!zoomed && !big} onClick={big ? onZoomOut : undefined}>
            <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true">
              <g className="ml-emb__zoom" style={{ transform: zoomTransform(last.current[v.id], big ? k : 1, { x: box.x + box.w / 2, y: box.y + box.h / 2 }) }}>
                {floor && <ellipse className="ml-emb__floor" {...floor} fill={`url(#${uid}-floor)`} />}
                <Outline shape={shape} view={v.id} />
                {here.map((p) => {
                  const s = spots[p];
                  const on = logo.includes(p);
                  const text = textAt === p;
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
                              const word = textSample || textPlaceholder;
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

export const garmentShape = (ownType: string | null): Shape | null =>
  ownType == null || ['shirt', 'jacket', 'vest', 'apron'].includes(ownType) ? 'top' : ownType === 'cap' ? 'cap' : null;
