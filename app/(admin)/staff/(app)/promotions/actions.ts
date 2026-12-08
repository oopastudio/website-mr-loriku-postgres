'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { PromotionError, savePromotion, type PromotionInput } from '@/modules/orders/promotions';
import { MONEY_INPUT_ERROR, moneyCents, moneyCentsOrNull } from '@/lib/money-input';

// Server actions for promotions. The module checks promotion.manage and writes the audit row; errors come
// back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
// A count is a whole number as typed: "2.5" was rounded to 3; anything else is NaN and the module refuses it (QA loop 2026-12-03, B5-11)
const optInt = (f: FormData, k: string) => (str(f, k) === '' ? null : /^-?\d+$/.test(str(f, k)) ? Number(str(f, k)) : NaN);
/** "12.50" → 1250 (cents). */
const cents = (f: FormData, k: string) => moneyCents(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
/** A whole percent: "15" only, so "12.5", "12,5" and "1e1" are refused, not rounded (QA loop 2026-12-03, B4-9). */
const percent = (f: FormData, k: string) => (/^\d{1,3}$/.test(str(f, k)) ? Number(str(f, k)) : NaN);
/** A blank amount is NaN, so the module refuses it rather than saving $0 off (B4-1, B4-9). */
const amount = (f: FormData, k: string) => moneyCentsOrNull(str(f, k)) ?? NaN;
const ids = (f: FormData, k: string) => f.getAll(k).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;
/** A date field as a moment in Dili (UTC+9): the start of the first day or the end of the last. */
const diliDate = (v: string, end: boolean) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T${end ? '23:59:59' : '00:00:00'}+09:00`) : null);

function promotionInput(f: FormData): PromotionInput {
  const kind = str(f, 'kind') as PromotionInput['kind'];
  return {
    name: str(f, 'name'), code: str(f, 'code') || null, kind,
    // A percentage is whole percent; a fixed amount and a bundle price are entered in dollars
    value: kind === 'percent' ? percent(f, 'value') : kind === 'buy_x_get_y' ? 0 : amount(f, 'value'),
    buyQty: kind === 'buy_x_get_y' || kind === 'bundle' ? optInt(f, 'buyQty') : null, getQty: kind === 'buy_x_get_y' ? optInt(f, 'getQty') : null,
    scope: { categoryIds: ids(f, 'categoryIds'), collectionIds: ids(f, 'collectionIds'), variantIds: ids(f, 'variantIds'), accountTypes: f.getAll('accountTypes').map(String) },
    startsAt: diliDate(str(f, 'startsOn'), false), endsAt: diliDate(str(f, 'endsOn'), true), minSpendCents: str(f, 'minSpend') ? cents(f, 'minSpend') : 0,
    usageLimit: optInt(f, 'usageLimit'), perCustomerLimit: optInt(f, 'perCustomerLimit'), stackable: f.get('stackable') === 'on', channels: f.getAll('channels').map(String), active: f.get('active') === 'on',
  };
}

export async function savePromotionAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = str(f, 'id') ? int(f, 'id') : undefined;
  const path = id ? `/staff/promotions/${id}` : '/staff/promotions';
  let target: string;
  try {
    const input = promotionInput(f);
    // A blank or unreadable value falls to the module's own message for the kind (QA loop 2026-12-03, B4-1, B4-9)
    if ((input.kind === 'fixed' || input.kind === 'bundle') && str(f, 'value') !== '' && Number.isNaN(input.value)) throw new PromotionError(MONEY_INPUT_ERROR);
    if (Number.isNaN(input.minSpendCents)) throw new PromotionError(MONEY_INPUT_ERROR);
    await savePromotion(actor, input, id);
    target = back('/staff/promotions', { ok: id ? 'Promotion saved.' : 'Promotion added.' });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof PromotionError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}
