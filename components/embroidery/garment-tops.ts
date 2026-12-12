// (Han, 11 Dec 2026) Every top in the embroidery preview is drawn from the polo photos' shape: the short-sleeve polo is
// traced from the photos (front, back, left side); the other tops share its torso, sleeves and proportions and add
// their own neck, collar, placket, pockets, cuffs, hems and tapes, in the same clean line style.
// Each view is a list of [class, path] drawn in order on the 200 × 220 card. The right side is the left mirrored.
import type { GarmentStyle, Sleeve } from '@/lib/embroidery-shared';

export type TopView = 'front' | 'back' | 'left';
type Part = [string, string];

export const POLO_BODY: Record<TopView, string> = {
  front: 'M100 9.6Q108 9.2 115.4 11.6L124.4 17.2L145.8 25.3L158.7 31.2L165 38.6L171.1 48.7L188.4 83.4L188.4 84.2L187.5 85.1L176.2 91L162.2 97.1L158.3 97.8L152.1 86L149.5 79.4L148.7 79.2L148 97.1L148.2 115.5L152.1 205.6L150.6 206.7L147.6 207.6L138.8 208.9L120.9 210L101.3 210.4L63.1 209.1L52.2 207.6L48 206L47.4 204.9L47.4 203.4L49.8 157.4L51.1 116.3L51.1 92.1L50.4 79.4L50 78.8L49.6 79.2L45 89.9L41.1 97.6L40.4 98L37.6 97.3L27.5 93.2L15.5 87.3L10.7 84.2L10.7 83.4L16.6 70.9L27.7 49.3L34.1 38.9L40.8 31L52 26L74.7 17.5L84.6 11.6Q92 9.2 100 9.6Z',
  back: 'M83.8 10.5L116.3 10.5L118.1 11.6L120.5 16.4L124 20.3L144.1 28.4L156.1 34.3L160.2 39.1L167 49.5L184.9 83.2L184.9 84L183.6 85.3L176.4 89.9L161.1 98L157.4 99.1L147.8 82.5L146.5 81.4L146 90.8L146.5 125.3L150.2 202.8L149.5 203.4L146.9 204.1L138.6 204.9L110.9 206L71 205.6L54.8 204.3L51.3 203.6L49.8 202.8L53.5 127.2L53.9 109.1L53.5 81.4L53.1 81.2L52.4 82.1L42.6 99.1L38.9 98L25.6 91L16.4 85.3L15.1 84L15.1 83.4L31 53L38.9 40.4L43 35.1L51.7 30.3L76 20.3L79.5 16.4L82.1 11.3L83.6 10.7Z',
  left: 'M114.4 18.4Q118 23.5 120.3 26.8L125.3 35.8L129.2 46.5L131.2 57L131.8 65.3L131.8 120.3L133.2 199.5L132.7 204.5L131.2 205.4L127.3 206.3L114.8 207.8L93 208.2L74.2 206.5L68.1 204.9L66.4 203.2L67.7 101.5L67.2 74.9L68.3 66.6L74.2 43.4L74.2 34.9L75.1 34L77.9 33.4Q95 25.6 114.4 18.4Z',
};

// Each view drawn in order: [class, path]; BODY is the traced silhouette
export const POLO_PARTS: Record<TopView, Part[]> = {
 'front': [
  [
   '',
   'BODY'
  ],
  [
   'is-line',
   'M41 31.5 Q47 52 50.2 79 M159 31.5 Q153 52 149.8 79'
  ],
  [
   'is-stitch',
   'M43.4 33 Q49.2 53 52.4 79 M156.6 33 Q150.8 53 147.6 79'
  ],
  [
   'is-stitch',
   'M14.3 80 L41.8 93 M185.7 80 L158.2 93'
  ],
  [
   'is-line is-soft',
   'M53 86 Q57 96 55 108 M147 86 Q143 96 145 108'
  ],
  [
   'is-stitch',
   'M48.4 201.6 Q100 206.4 151.6 201.6'
  ],
  [
   'is-line',
   'M49.2 196 L48.6 205.6 M150.8 196 L151.4 205.6'
  ],
  [
   'is-plain',
   'M83.6 9.4 Q100 4.6 116.4 9.4 Q109.8 24.6 103.4 34.6 L96.6 34.6 Q90.2 24.6 83.6 9.4 Z'
  ],
  [
   'is-line',
   'M84 8 Q100 4.4 116 8'
  ],
  [
   '',
   'M95.6 33 L95.6 69 L104.4 69 L104.4 33 Z'
  ],
  [
   'is-stitch',
   'M97.2 35 L97.2 67.4 L102.8 67.4 L102.8 35'
  ],
  [
   'is-btn',
   'M98.3 41.5 a1.7 1.7 0 1 0 3.4 0 a1.7 1.7 0 1 0 -3.4 0 ZM98.3 52.5 a1.7 1.7 0 1 0 3.4 0 a1.7 1.7 0 1 0 -3.4 0 ZM98.3 63.5 a1.7 1.7 0 1 0 3.4 0 a1.7 1.7 0 1 0 -3.4 0 Z'
  ],
  [
   'is-collar',
   'M84 8 Q78.4 10.4 74.2 17.2 C72.4 25 74.4 34 78.6 40.8 Q88.4 38.4 96.6 34.4 Q90.2 24.6 85.6 11.6 Z'
  ],
  [
   'is-collar',
   'M116 8 Q121.6 10.4 125.8 17.2 C127.6 25 125.6 34 121.4 40.8 Q111.6 38.4 103.4 34.4 Q109.8 24.6 114.4 11.6 Z'
  ],
  [
   'is-stitch',
   'M76 18.6 C74.8 25.6 76.4 33 79.6 38.6 Q87.6 36.8 94 33.8 M124 18.6 C125.2 25.6 123.6 33 120.4 38.6 Q112.4 36.8 106 33.8'
  ]
 ],
 'back': [
  [
   '',
   'BODY'
  ],
  [
   'is-line',
   'M43.5 35.5 Q49.5 56 53.4 81 M156.5 35.5 Q150.5 56 146.6 81'
  ],
  [
   'is-stitch',
   'M45.8 37 Q51.6 57 55.6 81 M154.2 37 Q148.4 57 144.4 81'
  ],
  [
   'is-stitch',
   'M18.3 80.2 L43.6 93.6 M181.7 80.2 L156.4 93.6'
  ],
  [
   'is-line is-soft',
   'M56 88 Q60 98 58 110 M144 88 Q140 98 142 110'
  ],
  [
   'is-stitch',
   'M50.8 198.6 Q100 202.8 149.2 198.6'
  ],
  [
   'is-line',
   'M51.6 190 L51 203.4 M148.4 190 L149 203.4'
  ],
  [
   'is-collar',
   'M83.8 10.5 L116.2 10.5 Q120 14.6 124 20.3 Q100 25.6 76 20.3 Q80 14.6 83.8 10.5 Z'
  ],
  [
   'is-stitch',
   'M79.4 18.4 Q100 22.8 120.6 18.4'
  ],
  [
   'is-line is-soft',
   'M77 24.6 Q100 29 123 24.6'
  ]
 ],
 'left': [
  [
   '',
   'BODY'
  ],
  [
   'is-line is-soft',
   'M102 104 L102 199'
  ],
  [
   'is-line',
   'M102 199 L102 207.6'
  ],
  [
   'is-stitch',
   'M68.2 201.6 Q100 204.8 131.6 201.6'
  ],
  [
   '',
   'M74.6 33.6 L79.6 33.6 Q78.4 52 77.6 69 L69.6 69 Q71.4 50 74.6 33.6 Z'
  ],
  [
   'is-btn',
   'M75.1 43 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0 ZM73.3 57 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0 Z'
  ],
  [
   'is-collar',
   'M74.6 33.8 Q90 20.6 108.6 10.2 Q112.6 11.6 114.4 18.4 Q104 26 92 31.4 Q84 34.6 76.6 38.2 Z'
  ],
  [
   'is-stitch',
   'M78.4 35.4 Q92 28 112.4 17.6'
  ],
  [
   '',
   'M82.2 44 Q84 34.4 99 33.4 Q119 33 126.4 43.6 Q124.4 72 121.4 100.4 L82.6 100.4 Q80.8 72 82.2 44 Z'
  ],
  [
   'is-line is-soft',
   'M84 60 Q86 76 85.4 94 M118 64 Q116 80 117.6 96'
  ],
  [
   'is-stitch',
   'M83.2 95 L121.8 95'
  ]
 ]
};


// ---------- shared pieces, from the polo's proportions ----------

const num = (n: number) => Math.round(n * 100) / 100;
/** The same path seen in a mirror (x → 200 − x). Absolute M, L, Q, C and Z commands only. */
export function mirror(d: string) {
  let i = 0;
  return d.replace(/-?\d*\.?\d+/g, (m) => (i++ % 2 === 0 ? String(num(200 - Number(m))) : m));
}
const both = (d: string) => `${d} ${mirror(d)}`;
/** A round button at (x, y). */
const btn = (x: number, y: number, r = 1.7) => `M${num(x - r)} ${y} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
/** n short lines across a band, from edge a (a0 → a1) to edge b (b0 → b1): the ribs of a knitted cuff or hem. */
function ribs(a0: number[], a1: number[], b0: number[], b1: number[], n: number) {
  let d = '';
  for (let k = 1; k < n; k++) {
    const t = k / n;
    d += `M${num(a0[0] + (a1[0] - a0[0]) * t)} ${num(a0[1] + (a1[1] - a0[1]) * t)}L${num(b0[0] + (b1[0] - b0[0]) * t)} ${num(b0[1] + (b1[1] - b0[1]) * t)}`;
  }
  return d;
}

// The torso, front or back: shoulders from the neck points (74.7, 17.5) / (125.3, 17.5) to the shoulder points,
// armholes, sides and hem. `neck` runs from the right neck point back to the left one; `hem` from the left side to
// the right one.
const HEM_STRAIGHT = 'L47.6 204 Q48.6 207.4 63 209 Q100 211.6 137 209 Q151.4 207.4 152.4 204';
const HEM_SHIRT = 'L48 186 Q49.6 199 62 204 Q80 211.4 100 211.6 Q120 211.4 138 204 Q150.4 199 152 186';
const torso = (neck: string, hem = HEM_STRAIGHT) => `M74.7 17.5 L41 31.4 Q47 52 50.4 79 L51.2 116 ${hem} L148.8 116 L149.6 79 Q153 52 159 31.4 L125.3 17.5 ${neck} Z`;
// set-in sleeve seams over the armholes, and the soft drape under the arms
const ARMHOLES: Part[] = [['is-line', both('M41 31.5 Q47 52 50.2 79')], ['is-stitch', both('M43.4 33 Q49.2 53 52.4 79')]];
const DRAPE: Part = ['is-line is-soft', both('M53 86 Q57 96 55 108')];
// the hem: stitched, with side vents on a polo
const HEM_STITCH: Part = ['is-stitch', 'M49.4 201 Q100 208 150.6 201'];
const SHIRT_HEM_STITCH: Part = ['is-stitch', 'M51.4 185.6 Q52.6 196.4 63.6 200.6 Q81 207.8 100 208 Q119 207.8 136.4 200.6 Q147.4 196.4 148.6 185.6'];
// a knitted band round the bottom of a jacket or hoodie, drawn over the torso
const BAND_HEM = (top: number): Part[] => [
  ['', `M48.2 ${top} L151.8 ${top} L152.4 204 Q151.4 207.4 137 209 Q100 211.6 63 209 Q48.6 207.4 47.6 204 Z`],
  ['is-rib', ribs([48.2, top], [151.8, top], [47.6, 205], [152.4, 205], 26)],
];

// Short sleeve (the polo's), with a stitched hem or a turned-up cuff
const SHORT = 'M41 31.4 Q29.6 38 24 54 L10.7 83.6 Q12.4 86.6 15.6 87.6 L40.2 98 Q44.4 91 50.4 79 Q47 52 41 31.4 Z';
const SHORT_HEM: Part = ['is-stitch', both('M13.4 80.6 L42 94')];
const SHORT_CUFF: Part[] = [['', both('M13.6 77.2 L43.6 91 L40.2 98 L15.6 87.6 Q12.4 86.6 10.7 83.6 Z')], ['is-stitch', both('M12.8 81 L41.6 94.4')]];
// Long sleeve, hanging to the wrist, with a knitted or a buttoned cuff
const LONG = 'M41 31.4 C31 38 25.6 56 23.4 84 L17.4 162 L16.8 175.6 L35.2 176.4 L35.6 163 L39.6 116 Q43 94 50.4 79 Q47 52 41 31.4 Z';
const LONG_RIB: Part[] = [['', both('M17.4 162.4 L35.6 163.2 L35.2 176.4 L16.8 175.6 Z')], ['is-rib', both(ribs([17.4, 162.4], [35.6, 163.2], [16.8, 175.6], [35.2, 176.4], 8))]];
const LONG_HEM: Part = ['is-stitch', both('M17.2 171.6 L35.4 172.4')];
const LONG_SHIRT_CUFF: Part[] = [
  ['', both('M17.6 160.4 L35.8 161.2 L35.2 176.4 L16.8 175.6 Z')],
  ['is-stitch', both('M17.4 163 L35.6 163.8 M17 173.2 L35.2 174')],
  ['is-line is-soft', both('M30 161 L31.4 150')], // the cuff's slit
  ['is-btn', btn(31, 168.4, 1.4) + btn(169, 168.4, 1.4)],
];
const sleeves = (sleeve: Sleeve, cuff: 'hem' | 'rib' | 'shirt'): Part[] => {
  if (sleeve === 'none') return [];
  if (sleeve === 'long') return [['', both(LONG)], ...(cuff === 'rib' ? LONG_RIB : cuff === 'shirt' ? LONG_SHIRT_CUFF : [LONG_HEM])];
  return [['', both(SHORT)], ...(cuff === 'shirt' ? SHORT_CUFF : [SHORT_HEM])];
};

// ---------- collars and necks ----------

// The polo's collar: two wings from the neck over the shoulders, the line of its back across the top, and the
// placket below (its length differs: a work shirt's runs to the hem)
const NECK_UNDER_COLLAR = 'L115.4 11.6 Q108 9.2 100 9.6 Q92 9.2 84.6 11.6';
const collar = (placketTo: number, buttons: number[]): Part[] => [
  ['is-plain', 'M83.6 9.4 Q100 4.6 116.4 9.4 Q109.8 24.6 103.4 34.6 L96.6 34.6 Q90.2 24.6 83.6 9.4 Z'],
  ['is-line', 'M84 8 Q100 4.4 116 8'],
  ['', `M95.6 33 L95.6 ${placketTo} L104.4 ${placketTo} L104.4 33 Z`],
  ['is-stitch', `M97.2 35 L97.2 ${placketTo - 1.6} ${placketTo < 100 ? `L102.8 ${placketTo - 1.6}` : `M102.8 ${placketTo - 1.6}`} L102.8 35`],
  ['is-btn', buttons.map((y) => btn(100, y)).join('')],
  ['is-collar', 'M84 8 Q78.4 10.4 74.2 17.2 C72.4 25 74.4 34 78.6 40.8 Q88.4 38.4 96.6 34.4 Q90.2 24.6 85.6 11.6 Z'],
  ['is-collar', 'M116 8 Q121.6 10.4 125.8 17.2 C127.6 25 125.6 34 121.4 40.8 Q111.6 38.4 103.4 34.4 Q109.8 24.6 114.4 11.6 Z'],
  ['is-stitch', both('M76 18.6 C74.8 25.6 76.4 33 79.6 38.6 Q87.6 36.8 94 33.8')],
];
// a collar seen from behind: a band round the neck, folded over at its top
const COLLAR_BACK: Part[] = [
  ['is-collar', 'M83.6 8 L116.4 8 Q120.6 12.8 125 18.6 Q100 24.6 75 18.6 Q79.4 12.8 83.6 8 Z'],
  ['is-stitch', 'M78.6 16.6 Q100 21.6 121.4 16.6'],
  ['is-line is-soft', 'M77.6 22.6 Q100 27.6 122.4 22.6'],
];
// a T-shirt's crew neck: the shoulders run on to a wider neck; a knitted band round the front, the back of the neck
// seen across the opening as a single line
const CREW_NECK = 'L118 14.4 Q100 41 82 14.4';
const CREW: Part[] = [
  ['is-plain', 'M82 14.4 Q100 20.4 118 14.4 Q100 41 82 14.4 Z'],
  ['is-line', 'M82 14.4 Q100 20.4 118 14.4'],
  ['is-collar', 'M82 14.4 Q100 41 118 14.4 L122.6 16.4 Q100 48 77.4 16.4 Z'],
  ['is-stitch', 'M76.2 18.4 Q100 52 123.8 18.4'],
];
const CREW_BACK_NECK = 'L118 14.4 Q100 21 82 14.4';
const CREW_BACK: Part[] = [['is-collar', 'M82 14.4 Q100 21 118 14.4 L122.6 16.4 Q100 25.8 77.4 16.4 Z'], ['is-stitch', 'M76.2 18.4 Q100 28.4 123.8 18.4']];
// a jacket's stand collar and full zip
const STAND_NECK = 'L115.4 11.6 Q100 20 84.6 11.6';
const STAND: Part[] = [
  ['is-collar', 'M82.6 16.4 L83 3.6 Q100 0.4 117 3.6 L117.4 16.4 Q108.6 21.6 100 22.4 Q91.4 21.6 82.6 16.4 Z'],
  ['is-stitch', 'M84.6 6 Q100 3 115.4 6'],
  ['is-line', 'M100 2 L100 22.4'],
];
const STAND_BACK: Part[] = [['is-collar', 'M82.6 16.4 L83 3.6 Q100 0.4 117 3.6 L117.4 16.4 Q100 20.4 82.6 16.4 Z'], ['is-stitch', 'M84.6 6 Q100 3 115.4 6']];
const ZIP = (to: number): Part[] => [
  ['is-line', `M100 22.4 L100 ${to}`],
  ['is-stitch', `M97.6 23 L97.6 ${to - 1} M102.4 23 L102.4 ${to - 1}`],
  ['', 'M98.4 23.4 L101.6 23.4 L101.2 31 L98.8 31 Z'], // the pull
];
// a hoodie's hood, worn up: its outside rises behind the head; the opening shows the card through it
const HOOD_NECK = 'L115.4 11.6 Q100 30 84.6 11.6';
const HOOD: Part[] = [
  ['', 'M80 18 C69 0 70 -26 87 -34.6 Q100 -40.4 113 -34.6 C130 -26 131 0 120 18 Q100 26 80 18 Z'],
  ['is-cut', 'M87 19.6 C80 2 83.6 -22 100 -27 C116.4 -22 120 2 113 19.6 Q100 34 87 19.6 Z'],
  ['is-stitch', 'M84.6 19 C77 1 81 -24.6 100 -30.6 C119 -24.6 123 1 115.4 19'],
  ['is-line', 'M93.6 27.6 L92.4 52 M106.4 27.6 L107.6 52'], // drawstrings
  ['', 'M91.2 51.6 L93.6 51.6 L93.4 56.4 L91.4 56.4 Z M106.4 51.6 L108.8 51.6 L108.6 56.4 L106.6 56.4 Z'],
];
const HOOD_BACK: Part[] = [
  ['', 'M77.6 24 C67 2 69 -27 86.6 -35 Q100 -41 113.4 -35 C131 -27 133 2 122.4 24 Q100 30.4 77.6 24 Z'],
  ['is-line is-soft', 'M100 -39.6 L100 27.4'],
  ['is-stitch', 'M80.6 21.4 Q100 27.2 119.4 21.4'],
];
const KANGAROO: Part[] = [
  ['', 'M71 146 L129 146 Q132.6 164 146.6 172 L147 192 L53 192 L53.4 172 Q67.4 164 71 146 Z'],
  ['is-stitch', 'M72.6 148.4 L127.4 148.4 M55.6 174 Q68.6 166 72.6 148.4 M144.4 174 Q131.4 166 127.4 148.4'],
];
// a work shirt's chest pockets: flaps with a button, the pocket below (the pair is mirrored)
const POCKET = 'M59.4 58 L87.4 58 L87.4 90 L73.4 94 L59.4 90 Z';
const FLAP = 'M58.4 55.6 L88.4 55.6 L88.4 66.6 L73.4 70.4 L58.4 66.6 Z';
const POCKETS: Part[] = [
  ['', both(POCKET)],
  ['is-stitch', both('M61.2 68 L61.2 88.6 L73.4 92 L85.6 88.6 L85.6 68')],
  ['', both(FLAP)],
  ['is-stitch', both('M60.2 57.6 L86.6 57.6')],
  ['is-btn', btn(73.4, 66.4, 1.4) + btn(126.6, 66.4, 1.4)],
];
const YOKE: Part = ['is-line is-soft', 'M43.2 42 Q100 47.4 156.8 42'];
// hi-vis tapes: braces over the shoulders and two bands round the body
const TAPES_V = (top: number) => both(`M65.4 ${top} L73.4 ${top - 2.6} L73.4 146 L65.4 146 Z`);
const TAPES_H = 'M59.6 146 L140.4 146 L140.4 154 L59.6 154 Z M59.4 168 L140.6 168 L140.6 176 L59.4 176 Z';

// The hi-vis vest: no sleeves, deeper armholes, a V neck closed by a zip
const VEST_FRONT = 'M88 12 L58.4 21.6 Q54.6 58 60.4 92 L58.4 204 Q59.4 207.4 72 209 Q100 211.6 128 209 Q140.6 207.4 141.6 204 L139.6 92 Q145.4 58 141.6 21.6 L112 12 L100 52 Z';
const VEST_BACK = 'M88 12 L58.4 21.6 Q54.6 58 60.4 92 L58.4 204 Q59.4 207.4 72 209 Q100 211.6 128 209 Q140.6 207.4 141.6 204 L139.6 92 Q145.4 58 141.6 21.6 L112 12 Q100 17.6 88 12 Z';

// ---------- side views ----------
// The polo's side body (front edge on the left), its sleeve, and the other tops' necks, sleeves and hems
const SIDE_BODY = POLO_BODY.left;
// without the polo's placket step at the front of the neck: for tops with no placket
const SIDE_ROUND_BODY = POLO_BODY.left.replace('L74.2 43.4L74.2 34.9L75.1 34L77.9 33.4', 'L74.2 43.4 Q74.8 36.4 77.9 33.4');
const SIDE_CREW_BODY = POLO_BODY.left
  .replace(/^M114\.4 18\.4Q118 23\.5 120\.3 26\.8L125\.3 35\.8/, 'M76.4 34.6 Q98 20 123.4 27.6 Q124.8 31 125.3 35.8')
  .replace(/L74\.2 43\.4L74\.2 34\.9L75\.1 34L77\.9 33\.4Q95 25\.6 114\.4 18\.4Z$/, 'L74.2 43.4 Q74.6 38 76.4 34.6 Z');
const SIDE_SHIRT_BODY = POLO_BODY.left.replace(/L133\.2 199\.5.*Z$/, 'L133.2 196 C124 205.6 108 204 102 189 C96 204 80 205.6 66.4 197 Z');
const SIDE_SHORT = 'M82.2 44 Q84 34.4 99 33.4 Q119 33 126.4 43.6 Q124.4 72 121.4 100.4 L82.6 100.4 Q80.8 72 82.2 44 Z';
const SIDE_LONG = 'M82.2 44 Q84 34.4 99 33.4 Q119 33 126.4 43.6 Q125 80 119.6 120 L114.4 162 L113.8 175.6 L94.4 175.6 L93.6 162 L87.6 120 Q81 80 82.2 44 Z';
const sideSleeve = (sleeve: Sleeve, cuff: 'hem' | 'rib' | 'shirt'): Part[] => {
  if (sleeve === 'none') return [];
  if (sleeve === 'long') {
    const end: Part[] = cuff === 'rib'
      ? [['', 'M93.7 163 L114.3 163 L113.8 175.6 L94.4 175.6 Z'], ['is-rib', ribs([93.7, 163], [114.3, 163], [94.4, 175.6], [113.8, 175.6], 9)]]
      : cuff === 'shirt'
        ? [['', 'M93.6 160.6 L114.5 160.6 L113.8 175.6 L94.4 175.6 Z'], ['is-stitch', 'M93.8 163.2 L114.2 163.2 M94.2 173 L114 173'], ['is-btn', btn(97.6, 168.2, 1.4)]]
        : [['is-stitch', 'M94 171.6 L114 171.6']];
    return [['', SIDE_LONG], ['is-line is-soft', 'M86 62 Q88 84 89.6 110 M120 66 Q119 90 116.6 116'], ...end];
  }
  if (cuff === 'shirt') return [['', SIDE_SHORT], ['', 'M82.4 90.4 L121.9 90.4 L121.4 100.4 L82.6 100.4 Z'], ['is-stitch', 'M82.6 93 L121.6 93']];
  return [['', SIDE_SHORT], ['is-line is-soft', 'M84 60 Q86 76 85.4 94 M118 64 Q116 80 117.6 96'], ['is-stitch', 'M83.2 95 L121.8 95']];
};
const SIDE_HEM: Part = ['is-stitch', 'M68.2 201.6 Q100 204.8 131.6 201.6'];
const SIDE_SEAM: Part[] = [['is-line is-soft', 'M102 104 L102 199']];
const SIDE_POLO_COLLAR: Part[] = [
  ['is-collar', 'M74.6 33.8 Q90 20.6 108.6 10.2 Q112.6 11.6 114.4 18.4 Q104 26 92 31.4 Q84 34.6 76.6 38.2 Z'],
  ['is-stitch', 'M78.4 35.4 Q92 28 112.4 17.6'],
];
const SIDE_PLACKET = (to: number, buttons: number[][]): Part[] => [
  ['', `M74.6 33.6 L79.6 33.6 Q78.4 52 77.6 ${to} L69.6 ${to} Q71.4 50 74.6 33.6 Z`],
  ['is-btn', buttons.map(([x, y]) => btn(x, y, 1.5)).join('')],
];
const SIDE_CREW: Part[] = [
  ['is-collar', 'M76.4 34.6 Q98 20 123.4 27.6 L124.7 32.4 Q98 24.8 75.1 39.6 Z'],
  ['is-stitch', 'M74.8 42.4 Q98 28.4 125.1 35.4'],
];
const SIDE_STAND: Part[] = [['is-collar', 'M76.4 36.4 L75.4 24 Q94 14 114.6 8.4 L116.4 20.6 Q95 27 76.4 36.4 Z'], ['is-stitch', 'M77.2 27 Q95 17.6 114.4 11.4']];
const SIDE_ZIP: Part = ['is-stitch', 'M76.6 38 L76.2 43.6 L70.4 66.8 L69.4 75 L69.8 101.5 L68.6 202'];
const SIDE_BAND = (top: number): Part[] => [
  ['', `M67 ${top} L132.9 ${top} L133.2 199.5 L132.7 204.5 L131.2 205.4 L127.3 206.3 L114.8 207.8 L93 208.2 L74.2 206.5 L68.1 204.9 L66.4 203.2 Z`],
  ['is-rib', ribs([67, top], [132.9, top], [66.6, 204.6], [132.8, 204.6], 14)],
];
const SIDE_HOOD: Part[] = [
  ['', 'M76 36 C64 16 72 -22 98 -32.6 C114 -38 128 -28 130.6 -10 C132.4 6 126 24 117.6 30 Q100 32 76 36 Z'],
  ['is-line is-soft', 'M98 -32.4 C112 -26 120 -8 118 12'],
  ['is-stitch', 'M79.4 33.6 C70 14 76 -18 97.6 -28.4'],
  ['is-line', 'M80.4 36.6 L79.2 58'],
];
const SIDE_KANGAROO: Part[] = [['is-line', 'M67.4 150 Q78 160 80 192'], ['is-stitch', 'M69.4 150.6 Q79.6 161 82 192']];
const SIDE_VEST: Part[] = [
  ['is-cut', 'M80.6 42 Q100 31 122 43.6 Q125.4 70 116.6 94 Q100 100.4 86 94 Q78 70 80.6 42 Z'],
  ['is-stitch', 'M82.8 44 Q100 34 119.8 45.4 Q122.8 70 114.8 92 Q100 97.6 87.6 92 Q80.6 70 82.8 44 Z'],
  ['is-tape', 'M67.4 146 L132.6 146 L132.7 154 L67.3 154 Z M67.2 168 L132.8 168 L132.9 176 L67.1 176 Z'],
];

// ---------- every top ----------

/** The parts of a top's view, in drawing order. */
export function topParts(style: GarmentStyle, sleeve: Sleeve, view: TopView): Part[] {
  const front = view === 'front';
  if (style === 'polo' && sleeve === 'short') return POLO_PARTS[view];
  if (view === 'left') return sideParts(style, sleeve);
  switch (style) {
    case 'polo':
      return [...sleeves(sleeve, 'rib'), ['', torso(NECK_UNDER_COLLAR)], ...ARMHOLES, DRAPE, HEM_STITCH, ['is-line', both('M49.2 196 L48.6 205.6')],
        ...(front ? collar(69, [41.5, 52.5, 63.5]) : COLLAR_BACK)];
    case 'tshirt':
      return [...sleeves(sleeve, 'hem'), ['', torso(front ? CREW_NECK : CREW_BACK_NECK)], ...ARMHOLES, DRAPE, HEM_STITCH, ...(front ? CREW : CREW_BACK)];
    case 'workshirt':
      return [...sleeves(sleeve, 'shirt'), ['', torso(NECK_UNDER_COLLAR, HEM_SHIRT)], ...ARMHOLES, DRAPE, SHIRT_HEM_STITCH,
        ...(front ? [...collar(211.4, [41.5, 70, 98.5, 127, 155.5, 184]), ...POCKETS] : [YOKE, ['is-line is-soft', 'M100 44.6 L100 52'] as Part, ...COLLAR_BACK])];
    case 'jacket':
      return [...sleeves(sleeve, 'rib'), ['', torso(STAND_NECK)], ...ARMHOLES, DRAPE, ...BAND_HEM(194),
        ...(front ? [...ZIP(209.6), ['is-line', both('M60 150 L66 180')] as Part, ['is-stitch', both('M62.4 149.6 L68.4 179.6')] as Part, ...STAND] : [YOKE, ...STAND_BACK])];
    case 'hoodie':
      return [...(front ? HOOD.slice(0, 1) : []), ...sleeves(sleeve, 'rib'), ['', torso(HOOD_NECK)], ...ARMHOLES, DRAPE, ...BAND_HEM(192),
        ...(front ? [...KANGAROO, ...HOOD.slice(1)] : [HOOD_BACK[0], HOOD_BACK[1], HOOD_BACK[2]])];
    case 'vest':
      return front
        ? [['', VEST_FRONT], ['is-plain', 'M88.6 12.6 Q100 18 111.4 12.6 L100 51 Z'], ['is-line', 'M88 12 Q100 17.6 112 12'], ['is-stitch', both('M60.8 24 Q57.2 58 62.8 92')],
          ['is-tape', TAPES_V(21.6) + ' ' + TAPES_H], ['is-line', 'M100 52 L100 209.8'], ['is-stitch', 'M98 54 L98 208 M102 54 L102 208'], ['is-stitch', 'M60.6 201.4 Q100 208 139.4 201.4']]
        : [['', VEST_BACK], ['is-stitch', both('M60.8 24 Q57.2 58 62.8 92')], ['is-tape', TAPES_V(21.6) + ' ' + TAPES_H], ['is-stitch', 'M60.6 201.4 Q100 208 139.4 201.4']];
    default:
      return [];
  }
}

function sideParts(style: GarmentStyle, sleeve: Sleeve): Part[] {
  switch (style) {
    case 'polo':
      return [['', SIDE_BODY], ...SIDE_SEAM, ['is-line', 'M102 199 L102 207.6'], SIDE_HEM, ...SIDE_PLACKET(69, [[76.6, 43], [74.8, 57]]), ...SIDE_POLO_COLLAR, ...sideSleeve(sleeve, 'rib')];
    case 'tshirt':
      return [['', SIDE_CREW_BODY], ...SIDE_SEAM, SIDE_HEM, ...SIDE_CREW, ...sideSleeve(sleeve, 'hem')];
    case 'workshirt':
      return [['', SIDE_SHIRT_BODY], ['is-line is-soft', 'M102 104 L102 189'], ['is-stitch', 'M68.6 194.4 C80 202.6 95.6 200 100.6 186.4 M103.4 186.4 C108.4 200 122 202.6 131 193.4'],
        ...SIDE_PLACKET(196, [[76.6, 43], [71.2, 70], [69.6, 98.5], [69.8, 127], [69.8, 155.5], [69.4, 184]]), ...SIDE_POLO_COLLAR, ...sideSleeve(sleeve, 'shirt')];
    case 'jacket':
      return [['', SIDE_ROUND_BODY], ...SIDE_SEAM, ...SIDE_BAND(194), SIDE_ZIP, ...SIDE_STAND, ...sideSleeve(sleeve, 'rib')];
    case 'hoodie':
      return [SIDE_HOOD[0], ['', SIDE_ROUND_BODY], ...SIDE_SEAM, ...SIDE_BAND(192), ...SIDE_KANGAROO, ...SIDE_HOOD.slice(1), ...sideSleeve(sleeve, 'rib')];
    case 'vest':
      return [['', SIDE_ROUND_BODY], ...SIDE_SEAM, ...SIDE_VEST, ['is-stitch', 'M68.2 201.6 Q100 204.8 131.6 201.6']];
    default:
      return [];
  }
}
