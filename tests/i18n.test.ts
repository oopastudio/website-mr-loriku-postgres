import { describe, expect, it } from 'vitest';
import { makeTr } from '@/lib/i18n/tr';

describe('page text', () => {
  // English only for staff and customers: the text is its own key, with {placeholders} filled
  it('shows the English, placeholders filled', () => {
    const tr = makeTr();
    expect(tr('Save changes')).toBe('Save changes');
    expect(tr('Page {n}', { n: 2 })).toBe('Page 2');
    expect(tr('{a} and {b}', { a: 'x' })).toBe('x and {b}');
    expect(tr.msg('PO-26-0001 approved')).toBe('PO-26-0001 approved');
  });
});
