'use client';

// Front, back, left side and right side of the garment, with the chosen embroidery positions marked
// (Han, 3 Dec 2026: "there must be side view, left and right"). Sleeves are on the side views. Left and right
// are the wearer's: on the front view the wearer's left chest is on the viewer's right. Tapping a spot toggles
// the logo there; the chips under the views are the keyboard and screen-reader way to do the same.

import { useEffect, useRef, useState } from 'react';
import { placementCm, sizeFraction } from '@/lib/embroidery-shared';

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

export function Outline({ shape, view }: { shape: Shape; view: View }) {
  if (shape === 'cap') {
    if (view === 'front') return <><path d="M40 130 Q40 40 100 38 Q160 40 160 130 Z" /><path d="M32 130 Q100 118 168 130 Q100 172 32 130 Z" className="is-shade" /></>;
    if (view === 'back') return <><path d="M40 130 Q40 40 100 38 Q160 40 160 130 Z" /><path d="M84 130 Q100 108 116 130 Z" className="is-cut" /></>;
    const flip = view === 'right' ? 'translate(200 0) scale(-1 1)' : undefined;
    return <g transform={flip}><path d="M58 130 Q60 44 118 42 Q164 50 162 130 Z" /><path d="M58 124 L20 132 Q22 140 60 136 Z" className="is-shade" /></g>;
  }
  if (view === 'front' || view === 'back') {
    // (Han, 3 Dec 2026: a cleaner mockup.) A flat technical sketch of a polo, as embroidery placement sheets draw
    // it: no arms, short sleeves out at an angle with a hem band, set-in armhole seams, curved hem.
    const front = view === 'front';
    return (
      <>
        <path d={`M80 26 Q66 30 52 40 L18 86 L42 100 L60 80 L58 200 Q100 207 142 200 L140 80 L158 100 L182 86 L148 40 Q134 30 120 26 ${front ? 'Q100 42' : 'Q100 31'} 80 26 Z`} />
        <path d="M52 40 Q58 62 60 80" className="is-line" />
        <path d="M148 40 Q142 62 140 80" className="is-line" />
        <path d="M23 79 L46 93" className="is-line" />
        <path d="M177 79 L154 93" className="is-line" />
        <path d="M59 191 Q100 198 141 191" className="is-line is-soft" />
        {front ? (
          <>
            <path d="M80 26 Q100 17 120 26 Q100 33 80 26 Z" className="is-shade" />
            <path d="M95 40 L95 76 L105 76 L105 40" className="is-line" />
            <path d="M98.4 53 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0 Z" className="is-btn" />
            <path d="M98.4 65 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0 Z" className="is-btn" />
            <path d="M80 26 Q90 34 100 41 L89 52 Q81 40 77 29 Z" className="is-shade" />
            <path d="M120 26 Q110 34 100 41 L111 52 Q119 40 123 29 Z" className="is-shade" />
          </>
        ) : (
          <path d="M78 25 Q100 15 122 25 L123 33 Q100 40 77 33 Z" className="is-shade" />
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
      <path d="M84 24 Q74 27 72 40 Q66 66 68 96 L68 196 Q100 203 132 202 L132 92 Q133 52 127 34 Q122 25 116 24 Z" />
      <path d="M101 92 L101 186" className="is-line is-soft" />
      <path d="M101 186 L101 200 M98.5 186 L103.5 186" className="is-line" />
      <path d="M69 188 Q100 195 131 194" className="is-line is-soft" />
      <path d="M83 25 Q100 16 117 25 L117 31 Q100 24 83 32 Z" className="is-shade" />
      <path d="M83 30 L76 44 L90 35 Z" className="is-shade" />
      <path d="M88 31 Q101 19 115 30 Q120 56 123 83 Q100 93 77 87 Q81 58 88 31 Z" className="is-sleeve" />
      <path d="M78 79 Q100 86 122.4 76" className="is-line" />
      <path d="M93 38 Q90 56 89 72" className="is-line is-soft" />
      <path d="M113 40 Q116 56 117 70" className="is-line is-soft" />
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
const boxOf = (shape: Shape, v: View) => (shape === 'top' && (v === 'left' || v === 'right') ? SIDE_BOX : { x: 0, y: 0, w: 200, h: 220 });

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

export function GarmentViews({ shape, garmentType = null, positions, logo, textAt, onToggle, labels, images, zoomAt, marks, textSample, textFont, textPlaceholder = 'Your text', onZoomOut }: {
  shape: Shape;
  garmentType?: string | null; // for the real size of each spot's outline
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
  // Each view keeps the last spot it zoomed on, so zooming back out shrinks towards that same spot
  const last = useRef<Partial<Record<View, { x: number; y: number }>>>({});
  if (zoomed) last.current[zoomed.view] = zoomed;
  return (
    <div className={`ml-emb__views${zoomed ? ' is-zoomed' : ''}`}>
      {VIEWS.filter((v) => v.id === 'front' || positions.some((p) => spots[p]?.view === v.id)).map((v) => {
        const here = positions.filter((p) => spots[p]?.view === v.id);
        const big = zoomed?.view === v.id;
        const box = boxOf(shape, v.id);
        return (
          <figure key={v.id} className={`ml-emb__view${big ? ' is-zoomed' : ''}`} hidden={!!zoomed && !big} onClick={big ? onZoomOut : undefined}>
            <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true">
              <g className="ml-emb__zoom" style={{ transform: zoomTransform(last.current[v.id], big ? (box.w < 200 ? 1.2 : shape === 'top' && zoomAt === 'Back' ? ZOOM_WIDE : ZOOM[shape]) : 1, { x: box.x + box.w / 2, y: box.y + box.h / 2 }) }}>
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
                      <g key={p} className={`ml-emb__mark${on ? ' is-on' : ''}${text ? ' is-text' : ''}`} onClick={big ? undefined : () => onToggle(p)} style={big ? undefined : { cursor: 'pointer' }}>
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
                  const w = Math.max(10, sizeFraction(placementCm(100, p, garmentType), garmentType) * ACROSS[shape] * 0.85);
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
