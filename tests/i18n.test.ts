import { describe, expect, it } from 'vitest';
import { TET } from '@/lib/i18n/tet';
import * as areas from '@/lib/i18n/tet/areas';
import { makeTr } from '@/lib/i18n/tr';


describe('back-office Tetun', () => {
  // (Han, 4 Dec 2026) English only: new screens no longer need a Tetun entry, so that check is gone

  it('gives a text the same Tetun in every area file', () => {
    const seen = new Map<string, string>();
    const clash: string[] = [];
    for (const dict of Object.values(areas)) for (const [en, tet] of Object.entries(dict)) {
      if (seen.has(en) && seen.get(en) !== tet) clash.push(`${en}: ${seen.get(en)} / ${tet}`);
      seen.set(en, tet);
    }
    expect(clash).toEqual([]);
  });

  it('keeps the placeholders of the English', () => {
    const bad = Object.entries(TET).filter(([en, tet]) => (en.match(/\{\w+\}/g) ?? []).sort().join() !== (tet.match(/\{\w+\}/g) ?? []).sort().join());
    expect(bad).toEqual([]);
  });

  // English only for staff and customers (Han, 4 Dec 2026): even a Tetun choice reads English
  it('shows English whatever language is stored', () => {
    const tr = makeTr('tet');
    expect(tr.lang).toBe('en');
    expect(tr('Save changes')).toBe('Save changes');
    expect(tr('Page {n}', { n: 2 })).toBe('Page 2');
    expect(tr.msg('PO-26-0001 approved')).toBe('PO-26-0001 approved');
  });
});
