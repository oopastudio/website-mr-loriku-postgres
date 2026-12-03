// Embroidery order flow (Han, 3 Dec 2026): embroidery is an add-on to a store product or to the customer's own
// garment (dropped off at the Dili shop). Types and fixed lists shared by the wizard, the cart and checkout.
// Prices come from the "Embroidery - Logo" and "Embroidery - Name / Plain Text" products (lib/embroidery.ts);
// no extra fees, no quantity discounts. UV DTF stickers stay with hard-surface items and aren't part of this.

export type EmbSize = { id: number; title: string; label: string; price: number }; // price in cents
export type EmbPrices = {
  logo: EmbSize[]; // smallest first
  setup: Record<number, EmbSize>; // logo size variant id -> its one-off setup fee
  text: EmbSize[];
};

export type LogoSource = 'upload' | 'on-file' | 'email';

/** One logo in the order (Han, 3 Dec 2026: an order can have several, e.g. the company logo on the chest and
 *  a client's logo on the sleeve). Each has its own file, size and positions, and a new logo its own setup fee. */
export type EmbLogo = {
  source: LogoSource;
  file: string | null; // staff path of the uploaded logo
  size: number | null; // logo size variant id
  positions: string[]; // no position is used by two logos
};

/** What travels on the cart (the "_Job" property of the group's first service line) and reaches checkout. */
export type EmbJob = {
  own: boolean; // the customer's own items, dropped off at the shop
  items: string; // "Navy polo × 10" or "Hi Vis Polo – L × 4, XL × 2"
  count: number; // garments in the group
  logos: EmbLogo[]; // empty when it's text only
  text: string; // the same text on every item ('' when none, or when each item has its own name)
  textSize: number | null;
  names: EmbName[]; // a different name on each item (crews); empty otherwise
  textPosition: string;
  note: string;
};

/** One item's name: the store variant it goes on (null for the customer's own items) and a label like "M #2". */
export type EmbName = { v: number | null; item: string; name: string };

export const EMB_GROUP = '_Embroidery';
export const EMB_JOB = '_Job';

/** Garments customers can bring in, and where each can be embroidered. */
export const OWN_TYPES: { id: string; label: string; positions: string[] }[] = [
  { id: 'shirt', label: 'Shirt, polo or T-shirt', positions: ['Left chest', 'Right chest', 'Left arm', 'Right arm', 'Back', 'Back of neck'] },
  { id: 'jacket', label: 'Jacket or hoodie', positions: ['Left chest', 'Right chest', 'Left arm', 'Right arm', 'Back'] },
  { id: 'vest', label: 'Hi-vis vest', positions: ['Left chest', 'Right chest', 'Back'] },
  { id: 'cap', label: 'Cap or hat', positions: ['Front', 'Side', 'Back'] },
  { id: 'apron', label: 'Apron', positions: ['Chest', 'Pocket'] },
  { id: 'bag', label: 'Bag', positions: ['Front'] },
  { id: 'other', label: 'Something else', positions: ['Front', 'Back'] },
];

export const TEXT_MAX = 40;
export const NAME_MAX = 30;
export const NOTE_MAX = 300;
export const MAX_POSITIONS = 4; // per logo
export const MAX_LOGOS = 4;
export const MAX_ITEMS = 500;

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
