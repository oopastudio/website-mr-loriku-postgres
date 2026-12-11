import { describe, expect, it } from 'vitest';

// (Han, 11 Dec 2026) store caps get the cap drawing and spots
import { isCapItem, CAP_POSITIONS } from '@/lib/embroidery-shared';
import { offeredPositions } from '@/modules/orders/embroidery';
describe('store caps', () => {
  it('tells caps from other items', () => {
    expect(isCapItem('Unisex Nitro Cap')).toBe(true);
    expect(isCapItem('Trucker snapback')).toBe(true);
    expect(isCapItem('Sun hat')).toBe(true);
    expect(isCapItem('V-Gard Hard Hat')).toBe(false);
    expect(isCapItem('Hi-vis polo')).toBe(false);
  });
  it('accepts the cap spots on a store cap order', () => {
    const p = offeredPositions({ own: false, items: 'Unisex Nitro Cap: Black/Royal/White × 2' });
    for (const c of CAP_POSITIONS) expect(p).toContain(c);
    expect(offeredPositions({ own: false, items: 'Hi-vis polo: Orange × 2' })).not.toContain('Left side');
  });
});

// (Han, 11 Dec 2026) every item that can be embroidered shows its own kind of drawing
import { garmentStyle, hasNoDrawing, hatKind, hatPositions } from '@/lib/embroidery-shared';
describe('store item drawings', () => {
  it('draws each kind of hat', () => {
    expect(hatKind('Chef Hat- White')).toBe('toque');
    expect(hatKind('Le Toque - European Style')).toBe('toque');
    expect(hatKind('Unisex Flat Top Chef Hats')).toBe('beanie');
    expect(hatKind('Corvallis Beanie')).toBe('beanie');
    expect(hatKind('Straw Hat')).toBe('brimhat');
    expect(hatKind('Baseball Cap')).toBe('cap');
    expect(hatKind('LADIES WOOL BLEND STRETCH CAP SLEEVE DRESS')).toBeNull();
    expect(hatPositions('toque')).toEqual(['Front']);
  });
  it('draws tops that used to fall back to a polo', () => {
    expect(garmentStyle('JB\'s HV COTTON SINGLET')).toEqual({ style: 'tshirt', sleeve: 'none' });
    expect(garmentStyle('Mens Avery V-Neck Scrub Top').style).toBe('tshirt');
    expect(garmentStyle('Vienna Womens Short Sleeve Blouse')).toEqual({ style: 'workshirt', sleeve: 'short' });
    expect(garmentStyle('DUTY RAIN SHELL').style).toBe('jacket');
    expect(garmentStyle('JB\'s RUGBY')).toEqual({ style: 'polo', sleeve: 'long' });
    expect(garmentStyle('JB\'s LADIES KNITTED JUMPER')).toEqual({ style: 'tshirt', sleeve: 'long' });
    expect(garmentStyle('Womens Zip Front Short Sleeve Knit Cardigan')).toEqual({ style: 'jacket', sleeve: 'short' });
    expect(garmentStyle('JB\'s FLEECY HOODIE').style).toBe('hoodie');
  });
  it('stops offering items it has no drawing for', () => {
    expect(hasNoDrawing('Basic Chef Pants', 'Chef wear')).toBe(true);
    expect(hasNoDrawing('Bisley Coveralls Regular Weight', 'Coveralls and overalls')).toBe(true);
    expect(hasNoDrawing('Delta Dress', 'Dresses')).toBe(true);
    expect(hasNoDrawing('Mens Spot Tie', 'Ties and scarves')).toBe(true);
    expect(hasNoDrawing('Hi Vis (D+N) Long Line Jacket + Pants', 'Rainwear')).toBe(false);
    expect(hasNoDrawing('Womens Button Front Knit Cardigan', 'Jumpers and cardigans')).toBe(false);
    expect(hasNoDrawing('Chef Hat', 'Chef wear')).toBe(false);
  });
});

// (Han, 11 Dec 2026: "the search engine is not accurate") whole words, "5.11" as one word, titles first
import { searchProducts } from '@/lib/catalog';
import { canEmbroider } from '@/lib/embroidery';
describe('product search', () => {
  it('finds 5.11 hats for embroidery', () => {
    const top = searchProducts('5.11 hat').filter(canEmbroider).slice(0, 4);
    expect(top.length).toBe(4);
    for (const p of top) expect(hatKind(p.title, p.product_type)).not.toBeNull();
  });
  it('matches whole words, not parts of words', () => {
    expect(searchProducts('hat').slice(0, 10).every((p) => /\b(hats?|caps?|beanies?|boonies?)\b/i.test(`${p.title} ${p.product_type}`))).toBe(true);
  });
  it('does not take boots or helmets for hats', () => {
    expect(hatKind('Tradie Gusset Steel Cap Safety Boots With Scuff Cap')).toBeNull();
    expect(hatKind('V-Gard Elite Cap - 4 Point Unvented Push-Key Suspension')).toBeNull();
    expect(hatKind('5.11 BOONIE HAT')).toBe('brimhat');
  });
});
