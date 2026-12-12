import { describe, expect, it } from 'vitest';
import { logoFileName } from '@/lib/embroidery-shared';

// (Han, 11 Dec 2026) logo files are named by order, logo, spot and size
describe('logoFileName', () => {
  it('names a logo by order, logo number, spot and size', () => {
    expect(logoFileName('ORD-26-01042', 1, ['Left chest'], 8, 'png')).toBe('ORD-26-01042-L1-left-chest-8cm.png');
  });
  it('joins several spots and leaves out an unknown size', () => {
    expect(logoFileName('ORD-26-01042', 2, ['Back', 'Right sleeve'], null, 'png')).toBe('ORD-26-01042-L2-back+right-sleeve.png');
  });
  it('is safe for the staff download header', () => {
    expect(logoFileName('ORD-26-01042', 1, ['Left "chest"/../x'], 8, 'png')).toMatch(/^[A-Za-z0-9][A-Za-z0-9+-]*\.png$/);
  });
});

// (Han, 11 Dec 2026) text thread colours: the ones that stand out on the garment come first
import { threadChoices } from '@/lib/embroidery-shared';
import { textColours } from '@/modules/orders/embroidery';
describe('thread colours', () => {
  it('recommends light thread on a dark garment and dark thread on a light one', () => {
    expect(threadChoices('#1f2a44').recommended[0].name).toBe('White');
    expect(threadChoices('#ffffff').recommended[0].name).toBe('Black');
    expect(threadChoices('#e3f22a').recommended.map((t) => t.name)).toContain('Navy');
  });
  it('keeps every colour on offer', () => {
    const c = threadChoices('#ec6a1c');
    expect(c.recommended.length + c.others.length).toBe(12);
  });
  it('lists each text’s thread on the job', () => {
    expect(textColours({ own: false, items: '', count: 1, logos: [], note: '', texts: [{ text: 'ACME', names: [], size: 1, position: 'Left chest', colour: 'White' }] })).toBe('Left chest text: White');
  });
});
