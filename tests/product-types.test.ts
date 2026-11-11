import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCT_TYPES, productType, productTypeParam } from '@/lib/product-types';

describe('shop-facing product types', () => {
  it('merges spellings and plurals of the same thing', () => {
    expect(productType('JB\'s Hoodie', 'Hoodie')).toBe('Hoodies and fleece');
    expect(productType('JB\'s Fleece', 'Fleeces')).toBe('Hoodies and fleece');
    expect(productType('Flash Tee', 'Tees')).toBe('T-shirts');
    expect(productType('Chef Works Tee', 'T-Shirts')).toBe('T-shirts');
    expect(productType('NNT Tee', 'Tees & T-Tops')).toBe('T-shirts');
  });

  it('reads keyword lists and vague or blank types from the title', () => {
    expect(productType('Womens Scrub Pant', 'scrub pants;aged care;nursing;healthwear')).toBe('Scrubs');
    expect(productType("Women's Sprint Tee", 'Clothes')).toBe('T-shirts');
    expect(productType('Hi-Vis Vest', 'Personal Protection - PPE')).toBe('Vests');
    expect(productType('Maxisafe Vehicle First Aid Kit', '')).toBe('First aid');
  });

  it('keeps a specific old type when the title does not name the item', () => {
    expect(productType('MAGNUM Strike Force 8.0 Side-Zip Wide', 'Boots')).toBe('Boots');
    expect(productType("JB's 1/2 ZIP FLEECY SWEAT", 'Fleeces')).toBe('Hoodies and fleece');
    expect(productType("Men's Crew Sport Socks", 'Socks')).toBe('Socks');
    expect(productType('Solid Dress Tie', 'Ties')).toBe('Ties and scarves');
  });

  it('lets a more specific title win', () => {
    expect(productType("Women's Mojave Chef Jacket", 'Jackets')).toBe('Chef wear');
    expect(productType('Quantum Composite Toe Work Boots 5"', 'Shoes')).toBe('Boots');
    expect(productType("Men's Delux Polo", 'Tees')).toBe('Polos');
    expect(productType('Short Sleeve Shirt', 'Shirts')).toBe('Shirts');
  });

  it('maps old filter links', () => {
    expect(productTypeParam('Tees')).toBe('T-shirts');
    expect(productTypeParam('Polos')).toBe('Polos');
  });

  it('gives every product in the catalogue export one of the types', () => {
    const products = JSON.parse(readFileSync(join(process.cwd(), 'data/products.json'), 'utf8')) as { title: string; product_type: string | null }[];
    const used = new Set(products.map((p) => productType(p.title, p.product_type ?? '')));
    expect(used.size).toBeLessThanOrEqual(PRODUCT_TYPES.length);
    for (const t of used) expect(PRODUCT_TYPES).toContain(t);
    expect(products.filter((p) => productType(p.title, p.product_type ?? '') === 'Other').length).toBeLessThan(25);
  });
});
