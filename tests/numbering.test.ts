import { describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { allocate, formatTillSale, normaliseNumber } from '@/lib/numbering';
import { ORG } from './helpers';

describe('numbering', () => {
  it('formats numbers as the spec shows them', () => {
    expect(formatTillSale('DIL-01-T1', 42, new Date('2026-10-26T03:00:00Z'))).toBe('S-T1-26-000042');
    expect(normaliseNumber('inv-2026-00042')).toBe('INV202600042');
  });

  it('gives gap-free, unique invoice numbers to 40 concurrent transactions', async () => {
    const results = await Promise.all(Array.from({ length: 40 }, () => withOrg((tx) => allocate(tx, ORG, 'invoice'))));
    const values = results.map((r) => r.value).sort((a, b) => a - b);
    expect(new Set(values).size).toBe(40);
    expect(values.at(-1)! - values[0]).toBe(39);
    expect(results[0].number).toMatch(/^INV-\d{4}-\d{5}$/);
  });

  it('a rolled-back document gives its number back', async () => {
    let taken = 0;
    await expect(
      withOrg(async (tx) => {
        taken = (await allocate(tx, ORG, 'credit_note')).value;
        throw new Error('cancel');
      }),
    ).rejects.toThrow('cancel');
    const again = await withOrg((tx) => allocate(tx, ORG, 'credit_note'));
    expect(again.value).toBe(taken);
  });
});
