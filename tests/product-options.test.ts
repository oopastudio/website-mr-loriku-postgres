import { describe, expect, it } from 'vitest';
import { bySize, colourFamily, facetParam, productFacets, sizeLabel } from '@/lib/product-options';
import type { Product } from '@/lib/types';

const product = (type: string, options: [string, string[]][]) =>
  ({ product_type: type, options: options.map(([name, values]) => ({ name, values })) }) as unknown as Product;

describe('colour families', () => {
  it('groups shades and spellings under one colour, by the main colour of a two-tone', () => {
    for (const v of ['Navy', 'Dark Navy', 'Midnight Navy', 'NAVY', 'Ink Navy', 'Marine']) expect(colourFamily(v)).toBe('Navy');
    expect(colourFamily('Orange/Navy')).toBe('Orange');
    expect(colourFamily('Yellow/Navy')).toBe('Yellow');
    expect(colourFamily('Black / Red')).toBe('Black');
    expect(colourFamily('Black Graphite')).toBe('Black');
    expect(colourFamily('Steel Blue')).toBe('Blue');
    expect(colourFamily('Silver Tan')).toBe('Khaki and tan');
    expect(colourFamily('Coyote')).toBe('Brown');
    expect(colourFamily('TDU Green')).toBe('Green');
    expect(colourFamily('MultiCam Black')).toBe('Camo');
    expect(colourFamily('Check')).toBe('Other');
  });
});

describe('sizes', () => {
  it('cleans spellings, fittings and spreadsheet-mangled ranges', () => {
    expect(sizeLabel('XXL')).toBe('2XL');
    expect(sizeLabel('Small')).toBe('S');
    expect(sizeLabel('4Xl')).toBe('4XL');
    expect(sizeLabel('OSFA')).toBe('One size');
    expect(sizeLabel('Fit for All')).toBe('One size');
    expect(sizeLabel('97R')).toBe('97');
    expect(sizeLabel('7.5-W')).toBe('7.5');
    expect(sizeLabel('04-Jun')).toBe('4-6');
    expect(sizeLabel('Logo Setup Fee (Small)')).toBeNull();
    expect(sizeLabel('5x5 cm')).toBeNull();
  });

  it('sorts like a size chart', () => {
    expect(['XL', '2XL', 'S', 'One size', '10', 'M', 'XS', '8'].sort(bySize)).toEqual(['XS', 'S', 'M', 'XL', '2XL', 'One size', '8', '10']);
  });

  it('splits garment sizes, waists and shoe sizes', () => {
    expect(productFacets(product('Pants', [['Size', ['77R', '82S', '87', 'XL']]]))).toMatchObject({ waist: ['77', '82', '87'], size: ['XL'] });
    expect(productFacets(product('Pants', [['Size', ['6', '8', '10']]]))).toMatchObject({ size: ['6', '8', '10'], waist: [] });
    expect(productFacets(product('Boots', [['Size', ['7', '7.5', '8']], ['Colour', ['Black']]]))).toMatchObject({ shoe_size: ['7', '7.5', '8'], color: ['Black'] });
    expect(productFacets(product('Shirts', [['Size', ['38', '39', 'M']]]))).toMatchObject({ size: ['M'] });
  });

  it('maps old filter links', () => {
    expect(facetParam('color', 'Dark Navy')).toBe('Navy');
    expect(facetParam('size', 'XXL')).toBe('2XL');
    expect(facetParam('style', 'Slim')).toBe('Slim');
  });
});
