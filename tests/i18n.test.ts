import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TET } from '@/lib/i18n/tet';
import * as areas from '@/lib/i18n/tet/areas';
import { makeTr } from '@/lib/i18n/tr';

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : []; });
const source = ['app/(admin)', 'app/(till)'].flatMap(files);

describe('back-office Tetun', () => {
  it('every tr() text has a Tetun entry', () => {
    const missing = new Set<string>();
    for (const f of source) {
      const s = readFileSync(f, 'utf8');
      for (const m of s.matchAll(/(?:\btr|staffTr\(\)\))\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) {
        const en = m[2].replace(/\\(['"\\])/g, '$1');
        if (!TET[en]) missing.add(`${f}: ${en}`);
      }
    }
    expect([...missing]).toEqual([]);
  });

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

  it('translates finished messages, with their variable parts', () => {
    const tr = makeTr('tet');
    expect(tr('Save changes')).toBe('Rai mudansa');
    expect(tr('Page {n}', { n: 2 })).toBe('Pájina 2');
    expect(tr.msg('Page 3')).toBe('Pájina 3');
    expect(tr.msg('Something only the English has')).toBe('Something only the English has');
    expect(tr.msg('Send it to the supplier.')).toBe('Haruka ba fornesedór.');
    expect(tr.msg('PO-26-0001 approved')).toBe('PO-26-0001 aprova ona');
    expect(tr.msg('Goods were all approved')).toBe('Goods were all approved');
    expect(makeTr('en')('Save changes')).toBe('Save changes');
  });
});
