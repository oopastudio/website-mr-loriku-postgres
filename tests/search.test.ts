import { describe, expect, it } from 'vitest';
import { bySize } from '@/modules/catalogue/search';

// The item finders' order: product, colour, then size in wearing order.

describe('bySize', () => {
  it('puts sizes in wearing order within each colour', () => {
    const rows = ['Navy / XL', 'Navy / L', 'Green / S', 'Navy / 2XL', 'Navy / XS', 'Navy / M', 'Green / XS'].map((variant) => ({ product: 'Polo', variant }));
    expect(bySize(rows).map((r) => r.variant)).toEqual(['Green / XS', 'Green / S', 'Navy / XS', 'Navy / M', 'Navy / L', 'Navy / XL', 'Navy / 2XL']);
  });

  it('orders numeric sizes by number and keeps products apart', () => {
    const rows = [{ product: 'B', variant: 'Black / 10' }, { product: 'A', variant: 'Black / 8' }, { product: 'B', variant: 'Black / 4' }];
    expect(bySize(rows).map((r) => `${r.product} ${r.variant}`)).toEqual(['A Black / 8', 'B Black / 4', 'B Black / 10']);
  });
});
