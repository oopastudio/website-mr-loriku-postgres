'use client';

// Front, back, left side and right side of the garment, with the chosen embroidery positions marked
// (Han, 3 Dec 2026: "there must be side view, left and right"). Sleeves are on the side views. Left and right
// are the wearer's: on the front view the wearer's left chest is on the viewer's right. Tapping a spot toggles
// the logo there; the chips under the views are the keyboard and screen-reader way to do the same.

import { useEffect, useRef, useState } from 'react';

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
    'Left chest': { view: 'front', x: 124, y: 78 },
    'Right chest': { view: 'front', x: 76, y: 78 },
    Chest: { view: 'front', x: 100, y: 78 },
    Pocket: { view: 'front', x: 100, y: 150 },
    Front: { view: 'front', x: 100, y: 110 },
    Back: { view: 'back', x: 100, y: 105 },
    'Back of neck': { view: 'back', x: 100, y: 48 },
    'Left arm': { view: 'left', x: 108, y: 60 },
    'Left sleeve': { view: 'left', x: 108, y: 60 },
    'Right arm': { view: 'right', x: 92, y: 60 },
    'Right sleeve': { view: 'right', x: 92, y: 60 },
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
    // The polo as worn, seen from the front or the back: arms hang below short sleeves that angle down,
    // turned-down collar, button placket on the front. Drawn in the same style as the side views.
    const front = view === 'front';
    return (
      <>
        {/* arms coming out of the sleeves */}
        <path d="M28 94 Q24 130 30 162 Q36 176 46 172 Q54 168 54 156 Q56 126 58 98 Z" className="is-arm" />
        <path d="M172 94 Q176 130 170 162 Q164 176 154 172 Q146 168 146 156 Q144 126 142 98 Z" className="is-arm" />
        {/* torso with a curved hem; the back neckline sits higher */}
        <path d={`M78 24 Q66 26 56 34 L60 84 Q56 140 58 204 Q100 212 142 204 Q144 140 140 84 L144 34 Q134 26 122 24 ${front ? 'Q100 34' : 'Q100 27'} 78 24 Z`} />
        <path d="M59 195 Q100 203 141 195" className="is-line is-soft" />
        {/* short sleeves with a hem band */}
        <path d="M57 33 Q39 38 31 62 L23 94 Q42 103 62 97 L62 52 Q61 40 57 33 Z" className="is-sleeve" />
        <path d="M143 33 Q161 38 169 62 L177 94 Q158 103 138 97 L138 52 Q139 40 143 33 Z" className="is-sleeve" />
        <path d="M25 86 Q43 95 62 89" className="is-line" />
        <path d="M175 86 Q157 95 138 89" className="is-line" />
        <path d="M44 48 Q40 64 38 80" className="is-line is-soft" />
        <path d="M156 48 Q160 64 162 80" className="is-line is-soft" />
        {front ? (
          <>
            {/* collar stand behind the neck, the two collar points, and the placket with its buttons */}
            <path d="M78 24 Q100 14 122 24 Q100 31 78 24 Z" className="is-shade" />
            <path d="M94 40 L94 76 L106 76 L106 40" className="is-line" />
            <path d="M98.2 54 a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z" className="is-btn" />
            <path d="M98.2 67 a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z" className="is-btn" />
            <path d="M77 23 Q88 31 100 38 L88 50 Q78 38 73 27 Z" className="is-shade" />
            <path d="M123 23 Q112 31 100 38 L112 50 Q122 38 127 27 Z" className="is-shade" />
          </>
        ) : (
          // the collar folded down over the back of the neck
          <path d="M76 23 Q100 13 124 23 L126 31 Q100 39 74 31 Z" className="is-shade" />
        )}
      </>
    );
  }
  // Side views: the shirt seen from the wearer's side, facing left (front edge on the left), with the short
  // sleeve hanging from the shoulder and the arm coming out below it. The right side is the mirror image.
  const flip = view === 'right' ? 'translate(200 0) scale(-1 1)' : undefined;
  return (
    <g transform={flip}>
      {/* torso: chest curve at the front (left), back on the right, curved hem */}
      <path d="M72 28 Q54 44 51 82 Q48 124 53 164 L55 204 Q102 213 149 204 L151 154 Q154 104 149 62 Q145 36 128 26 Q102 19 82 23 Q76 25 72 28 Z" />
      <path d="M103 104 L103 206" className="is-line is-soft" />
      <path d="M56 195 Q102 203 149 195" className="is-line is-soft" />
      {/* turned-down polo collar, its point at the front */}
      <path d="M74 30 Q82 13 104 12 Q124 13 133 26 L128 31 Q112 22 99 23 Q86 25 79 38 Z" className="is-shade" />
      <path d="M74 30 L64 48 L80 39 Z" className="is-shade" />
      {/* arm coming out of the sleeve */}
      <path d="M86 96 Q108 103 129 97 Q127 130 121 160 Q115 176 103 174 Q92 172 90 160 Q86 130 86 96 Z" className="is-arm" />
      {/* short sleeve: rounded at the shoulder, flaring to the opening */}
      <path d="M88 30 Q106 17 123 29 Q135 54 141 91 Q108 104 75 95 Q79 58 88 30 Z" className="is-sleeve" />
      <path d="M76 87 Q108 97 140 83" className="is-line" />
      <path d="M95 44 Q99 62 96 80" className="is-line is-soft" />
      <path d="M124 46 Q130 64 130 80" className="is-line is-soft" />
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
const zoomTransform = (at: { x: number; y: number } | undefined, k: number) => {
  if (!at) return 'none';
  const to = k === 1 ? at : { x: 100, y: 110 }; // the middle of the 200 × 220 drawing
  return `translate(${to.x}px, ${to.y}px) scale(${k}) translate(${-at.x}px, ${-at.y}px)`;
};

/** The view a position is drawn on, or null when the garment has no spot for it. */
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

export function GarmentViews({ shape, positions, logo, textAt, onToggle, labels, images, zoomAt, marks, textSample, onZoomOut }: {
  shape: Shape;
  positions: string[]; // the positions the garment offers
  logo: string[]; // where the logo goes
  textAt: string | null; // where the text or names go
  onToggle: (p: string) => void;
  labels?: Record<string, string>; // position -> which logo ("1", "2") when there are several
  images?: Record<string, string>; // position -> preview of the logo placed there
  zoomAt?: string | null; // the position zoomed in on (Han, 3 Dec 2026)
  marks?: Record<string, number>; // position -> the logo's or text's width as a share of the garment's width
  textSample?: string; // what the text says, for the real-size text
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
        return (
          <figure key={v.id} className={`ml-emb__view${big ? ' is-zoomed' : ''}`} hidden={!!zoomed && !big} onClick={big ? onZoomOut : undefined}>
            <svg viewBox="0 0 200 220" aria-hidden="true">
              <g className="ml-emb__zoom" style={{ transform: zoomTransform(last.current[v.id], big ? (shape === 'top' && zoomAt === 'Back' ? ZOOM_WIDE : ZOOM[shape]) : 1) }}>
                <Outline shape={shape} view={v.id} />
                {here.map((p) => {
                  const s = spots[p];
                  const on = logo.includes(p);
                  const text = textAt === p;
                  const real = big && marks?.[p] ? marks[p] * ACROSS[shape] : 0; // real-size width, in drawing units
                  if (real) {
                    const img = on ? images?.[p] : undefined;
                    const h = img ? real / (aspects[img] ?? 1) : on ? real * 0.6 : real * 0.22;
                    return (
                      <g key={p} className={`ml-emb__mark${on ? ' is-on' : ''}${text ? ' is-text' : ''}`}>
                        {img ? <image href={img} x={s.x - real / 2} y={s.y - h / 2} width={real} height={h} preserveAspectRatio="xMidYMid meet" />
                          : on ? <rect x={s.x - real / 2} y={s.y - h / 2} width={real} height={h} rx={1} />
                          : <text x={s.x} y={s.y + h * 0.35} fontSize={h} textAnchor="middle" textLength={real} lengthAdjust="spacingAndGlyphs">{textSample || 'Aa'}</text>}
                      </g>
                    );
                  }
                  return (
                    <g key={p} className={`ml-emb__spot${on ? ' is-on' : ''}${text ? ' is-text' : ''}`} onClick={big ? undefined : () => onToggle(p)}>
                      <rect x={s.x - 17} y={s.y - 12} width={34} height={24} rx={6} />
                      {on && images?.[p] && <image href={images[p]} x={s.x - 14} y={s.y - 9} width={28} height={18} preserveAspectRatio="xMidYMid meet" />}
                      {on && labels?.[p] && <text className="ml-emb__spot-n" x={s.x + 17} y={s.y - 12} textAnchor="middle">{labels[p]}</text>}
                      {text && <text x={s.x} y={s.y + (on ? 24 : 4)} textAnchor="middle">Aa</text>}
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
