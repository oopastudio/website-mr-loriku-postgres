'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { PromotionError, savePromotion, type PromotionInput } from '@/modules/orders/promotions';
import { moneyCents } from '@/lib/money-input';

// Server actions for promotions. The module checks promotion.manage and writes the audit row; errors come
// back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
const optInt = (f: FormData, k: string) => (str(f, k) === '' ? null : int(f, k));
/** "12.50" → 1250 (cents). */
const cents = (f: FormData, k: string) => moneyCents(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
const ids = (f: FormData, k: string) => f.getAll(k).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;
/** A date field as a moment in Dili (UTC+9): the start of the first day or the end of the last. */
const diliDate = (v: string, end: boolean) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T${end ? '23:59:59' : '00:00:00'}+09:00`) : null);

function promotionInput(f: FormData): PromotionInput {
  const kind = str(f, 'kind') as PromotionInput['kind'];
  return {
    name: str(f, 'name'), code: str(f, 'code') || null, kind,
    // A percentage is whole percent; a fixed amount and a bundle price are entered in dollars
    value: kind === 'percent' ? int(f, 'value') : kind === 'buy_x_get_y' ? 0 : cents(f, 'value'),
    buyQty: kind === 'buy_x_get_y' || kind === 'bundle' ? optInt(f, 'buyQty') : null, getQty: kind === 'buy_x_get_y' ? optInt(f, 'getQty') : null,
    scope: { categoryIds: ids(f, 'categoryIds'), collectionIds: ids(f, 'collectionIds'), variantIds: ids(f, 'variantIds'), accountTypes: f.getAll('accountTypes').map(String) },
    startsAt: diliDate(str(f, 'startsOn'), false), endsAt: diliDate(str(f, 'endsOn'), true), minSpendCents: str(f, 'minSpend') ? cents(f, 'minSpend') : 0,
    usageLimit: optInt(f, 'usageLimit'), perCustomerLimit: optInt(f, 'perCustomerLimit'), stackable: f.get('stackable') === 'on', channels: f.getAll('channels').map(String), active: f.get('active') === 'on',
  };
}

export async function savePromotionAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = str(f, 'id') ? int(f, 'id') : undefined;
  const path = id ? `/admin/promotions/${id}` : '/admin/promotions';
  let target: string;
  try {
    const input = promotionInput(f);
    if (Number.isNaN(input.value) || Number.isNaN(input.minSpendCents)) throw new PromotionError('Enter amounts as numbers, like 12.50.');
    await savePromotion(actor, input, id);
    target = back('/admin/promotions', { ok: id ? 'Promotion saved.' : 'Promotion added.' });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof PromotionError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}
