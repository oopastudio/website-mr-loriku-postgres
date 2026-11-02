import { describe, expect, it } from 'vitest';
import { cleanBrand, cleanColour, cleanTitle, suggestCategory, withItemType } from '@/modules/catalogue/naming';

// The catalogue review rules: titles written one way, brands spelt one way, a home for uncategorised products.

describe('product titles', () => {
  it('fixes capitals, gender, abbreviations and brand prefixes', () => {
    expect(cleanTitle("JB's LADIES URBAN S/S POPLIN SHIRT").title).toBe("Women's Urban Short Sleeve Poplin Shirt");
    expect(cleanTitle('HI VIS L/S (D+N) 190G CLOSE FRONT SHIRT').title).toBe('Hi-Vis Long Sleeve Day/Night 190g Close Front Shirt');
    expect(cleanTitle('Bisley Flex & Move Stretch Cargo Utility Pant').title).toBe('Flex & Move Stretch Cargo Utility Pant');
    expect(cleanTitle('Voce Shirt Womens').title).toBe("Women's Voce Shirt");
    expect(cleanTitle('5.11® A/T™ Mid Boot').title).toBe('A/T Mid Boot');
  });
  it('keeps acronyms and model codes in titles that are not in capitals', () => {
    expect(cleanTitle('5.11 Stryke® LT PDU Rapid Short Sleeve Shirt').title).toBe('Stryke LT PDU Rapid Short Sleeve Shirt');
    expect(cleanTitle('ArcGuard Leather Welding Blanket 3m x 3m').confidence).toBe('unchanged');
  });
  it('drops a colour that belongs in the variant, and flags a title with no item type', () => {
    expect(cleanTitle('Grip 3000 Slip Resistant Canvas Safety Shoes - Black', { colours: new Set(['black']) }).title).toBe('Grip 3000 Slip Resistant Canvas Safety Shoes');
    const r = cleanTitle('A.T.A.C.® 2.0 6" SIDE ZIP DESERT');
    expect(r.title).toBe('A.T.A.C. 2.0 6" Side Zip Desert');
    expect(r.confidence).toBe('low');
  });
});

describe('brands', () => {
  it('spells each brand one way and flags shops that are not the maker', () => {
    expect(cleanBrand('Mr.Loriku').brand).toBe('Mr. Loriku');
    expect(cleanBrand('SYZMIK').brand).toBe('Syzmik');
    expect(cleanBrand('Bunnings Warehouse').note).toMatch(/not the brand/);
  });
});

describe('categories', () => {
  const c = (title: string, productType = '', vendor = '', currentPath: string | null = null) => suggestCategory({ title, productType, vendor, currentPath }).path;
  it('places uncategorised products by item and brand', () => {
    expect(c('Womens Pink V-Neck Scrub Top', 'scrubs', 'Biz Care')).toBe('UNI-HOS-SCR');
    expect(c('A.T.A.C.® 2.0 6" SIDE ZIP', 'Boots', '5.11')).toBe('FTW-DUT');
    expect(c('STRYKE® 11" SHORT', 'Shorts', '5.11')).toBe('UNI-TAC-PAN');
    expect(c('Mens Classic Pleat Pant', 'Pants', 'Biz Collection')).toBe('UNI-COR-TRS');
    expect(c('Hi-Vis Breathable Rain Trousers', 'Trousers', 'Portwest')).toBe('WRK-JKT-RAI');
    expect(c('Essential Vest Womens', 'Vests', 'Chef Works')).toBe('UNI-HOS-CHW');
    expect(c("JB's HV 1/2 ZIP FLEECY HOODIE", 'Hoodie', "JB's wear")).toBe('WRK-KNT');
    expect(c('Clearance', '', 'Mr.Loriku')).toBe('');
  });
  it('keeps a product where it is, except footwear moving out of PPE', () => {
    expect(c('Mens Ice Polo', 'Polos', 'Biz Collection', 'WRK-SHT-POS')).toBe('WRK-SHT-POS');
    expect(c('Steeler Safety Boot', 'Boots', "JB's wear", 'PPE-FOT-SAB')).toBe('FTW-SAB');
  });
});

describe('applying the rules', () => {
  it('adds the category item word to a title that has none, without repeating words', () => {
    expect(withItemType('Alpha Fury 8 Side Zip', 'FTW-DUT')).toBe('Alpha Fury 8 Side Zip Boot');
    expect(withItemType('Alpha Fury 8" Side Zip Safety', 'FTW-SAB')).toBe('Alpha Fury 8" Side Zip Safety Boot');
    expect(withItemType('Steeler Zip Safety Boot', 'FTW-SAB')).toBe('Steeler Zip Safety Boot');
    expect(withItemType('Classic 9"', null)).toBe('Classic 9"');
    expect(withItemType('Uniform Outer Carrier', 'UNI-TAC-GEA')).toBe('Uniform Outer Carrier');
    expect(withItemType('Corded Earplugs - Class 4', 'PPE-EAR-EAR')).toBe('Corded Earplugs - Class 4');
  });

  it('gives the same result when run again', () => {
    for (const t of ["Bisley 3M Taped Original Work Pant", "JB's HV S/S TRADITIONAL POLO", 'ALPHA FURY 8 SIDE ZIP', 'WOMEN PERFORMANCE POLO L/S']) {
      const once = withItemType(cleanTitle(t).title, 'FTW-DUT');
      expect(withItemType(cleanTitle(once).title, 'FTW-DUT'), t).toBe(once);
    }
    expect(cleanTitle('Bisley 3M Taped Original Work Pant').title).toBe('3M Taped Original Work Pant');
  });

  it('writes item words in capitals the normal way, and colours in Title Case', () => {
    expect(cleanTitle("JB's 210 POLO").title).toBe('210 Polo');
    expect(cleanTitle('Vengeance SR 8" Side-Zip Boot').title).toBe('Vengeance SR 8" Side-Zip Boot');
    expect(cleanColour('GREY GROUND/WHITE CHECK')).toBe('Grey Ground/White Check');
    expect(cleanColour('McKenzie Navy')).toBe('McKenzie Navy');
  });
});
