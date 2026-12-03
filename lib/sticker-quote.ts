// (Han, 3 Dec 2026: stickers go to the quote form.) The product page's Customize studio hands a finished sticker
// design to the quote form (components/sections/ml-quote.client.tsx reads it once from sessionStorage) instead of
// adding a priced cart line.
export const QUOTE_PAGE = '/pages/request-for-quote';
export const QUOTE_PREFILL = 'ml-quote-prefill';
export type QuotePrefill = { handle: string; title: string; variantId: number | null; quantity: number; notes: string };
export const QUOTED_NOTE = 'Stickers are priced by quote. We’ll reply with a price.';
