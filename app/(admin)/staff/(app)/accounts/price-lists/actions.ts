'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { savePriceList, setCompanyPriceList, setPriceListItem, SetupError } from '@/modules/orders/setup';
import { MONEY_INPUT_ERROR, moneyCentsOrNull, QUANTITY_MAX } from '@/lib/money-input';

// Price lists: the list itself, its prices and which companies buy from it. The module checks
// pricelist.manage and writes the audit row; errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (minor units); blank → null. */
const centsOrNull = (f: FormData, k: string) => moneyCentsOrNull(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;
const KINDS = ['company', 'reseller'] as const;
const kind = (f: FormData) => (KINDS as readonly string[]).includes(str(f, 'kind')) ? str(f, 'kind') as (typeof KINDS)[number] : 'company';

async function run(path: string, ok: string | ((r: unknown) => string), fn: () => Promise<unknown>, next?: (r: unknown) => string): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ? next(r) : path, { ok: typeof ok === 'function' ? ok(r) : ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof SetupError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

const list = (id: number) => `/staff/accounts/price-lists/${id}`;

export async function createPriceListAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/staff/accounts/price-lists', 'Price list added. Now add its prices.', () => savePriceList(actor, { name: str(f, 'name'), kind: kind(f), active: true }), (r) => list((r as { id: number }).id));
}

export async function updatePriceListAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'id');
  await run(list(id), 'Saved.', () => savePriceList(actor, { name: str(f, 'name'), kind: kind(f), active: f.get('active') === 'on' }, id));
}

export async function setPriceListItemAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'priceListId');
  const price = centsOrNull(f, 'price');
  // An error on "Add price" comes back to the same search (QA loop 2026-12-03, B4-19)
  const find = str(f, 'find');
  const path = find ? `${list(id)}?${new URLSearchParams({ find })}` : list(id);
  await run(path, price == null ? 'Price removed.' : 'Price saved.', async () => {
    // "Add price" with only spaces said "Price removed." (QA loop 2026-12-03, B4-18)
    if (price == null && str(f, 'adding') === '1') throw new SetupError('Enter the price like 12.50.');
    if (price != null && Number.isNaN(price)) throw new SetupError(MONEY_INPUT_ERROR); // (QA loop 2026-12-03, SO3-1)
    // A quantity is a whole number up to 100,000 (QA loop 2026-12-03, B5-2)
    const minQty = str(f, 'minQty') === '' ? 1 : /^\d+$/.test(str(f, 'minQty')) ? Number(str(f, 'minQty')) : NaN;
    if (!(Number.isInteger(minQty) && minQty >= 1 && minQty <= QUANTITY_MAX)) throw new SetupError('Enter the quantity as a whole number from 1 to 100,000.');
    return setPriceListItem(actor, id, { variantId: int(f, 'variantId'), minQty, priceCents: price });
  }, () => list(id));
}

export async function removePriceListItemAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'priceListId');
  await run(list(id), 'Price removed.', () => setPriceListItem(actor, id, { variantId: int(f, 'variantId'), minQty: int(f, 'minQty') || 1, priceCents: null }));
}

export async function assignCompanyAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'priceListId');
  const companyId = int(f, 'companyId');
  const remove = str(f, 'remove') === '1';
  await run(list(id), remove ? 'Removed from this list.' : 'Account now buys from this list.', () => setCompanyPriceList(actor, companyId, remove ? null : id));
}
