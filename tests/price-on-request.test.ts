import { describe, expect, it } from 'vitest';
import { buildListing } from '@/components/collection/listing';
import { hasPrice, priceText } from '@/lib/format';
import type { Product } from '@/lib/types';

const product = (handle: string, ...prices: string[]) =>
  ({
    handle, title: handle, vendor: 'V', product_type: 'Polos', tags: [], options: [],
    variants: prices.map((price, i) => ({ id: i + 1, price, compare_at_price: null, available: true })),
  }) as unknown as Product;

const titles = (sort: string, sp: Record<string, string> = {}) =>
  buildListing([product('a', '10.00'), product('free', '0.00'), product('b', '30.00', '0.00')], { sort_by: sort, ...sp }, {
    path: '/collections/all', perPage: 24, defaultSort: 'manual', sortOptions: [{ value: sort, name: sort }],
  }).products.map((p) => p.handle);

describe('$0 prices (price not set)', () => {
  it('shows "Price on request" instead of $0.00', () => {
    expect(hasPrice('0.00')).toBe(false);
    expect(priceText('0.00')).toBe('Price on request');
    expect(priceText(12.5)).toBe('$12.50');
  });

  it('sorts unpriced products last both ways, ignores $0 variants and leaves them out of price filters', () => {
    expect(titles('price-ascending')).toEqual(['a', 'b', 'free']);
    expect(titles('price-descending')).toEqual(['b', 'a', 'free']);
    expect(titles('manual', { 'filter.v.price.lte': '20' })).toEqual(['a']);
  });
});
