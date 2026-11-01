'use server';

import { redirect } from 'next/navigation';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { CatalogueError, setBarcode, setProductCategory } from '@/modules/catalogue/service';
import { ADJUST_KINDS, adjustStock, createCount, decideCount, InventoryError, removeCountLine, setCountLine, submitCount, type AdjustKind } from '@/modules/inventory/service';
import { IdempotencyConflict } from '@/lib/idempotency';

// Thin wrappers: read the form, call the service (which checks permissions, writes ledger and audit),
// come back with a message.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const num = (f: FormData, k: string) => (str(f, k) === '' ? null : Number(str(f, k)));
const back = (path: string, params: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`;

async function run(path: string, ok: string, fn: (ip: string | null) => Promise<unknown>, okPath?: () => string): Promise<never> {
  let target: string;
  try {
    await fn(await clientIp());
    target = back(okPath?.() ?? path, { ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof InventoryError || e instanceof CatalogueError) target = back(path, { error: e.message });
    else if (e instanceof IdempotencyConflict) target = back(path, { error: 'That form was already submitted.' });
    else throw e;
  }
  redirect(target);
}

export async function adjustStockAction(f: FormData) {
  const { actor } = await requireStaff();
  const stockItemId = Number(str(f, 'stockItemId'));
  const kind = str(f, 'kind') as AdjustKind;
  await run(`/admin/inventory/${stockItemId}`, 'Stock updated.', (ip) => {
    if (!(kind in ADJUST_KINDS)) throw new InventoryError('Choose what kind of change this is.');
    const lot = str(f, 'lotId');
    return adjustStock(actor, {
      stockItemId, locationId: Number(str(f, 'locationId')), kind, quantity: Number(str(f, 'quantity')), note: str(f, 'note'),
      lotId: lot && lot !== 'new' ? Number(lot) : null,
      newLot: lot === 'new' ? { code: str(f, 'lotCode') || undefined, supplierLot: str(f, 'supplierLot') || undefined, expiresOn: str(f, 'expiresOn') || null } : undefined,
      expectedVersion: Number(str(f, 'version')), idempotencyKey: str(f, 'key'),
    }, { ip });
  });
}

export async function createCountAction(f: FormData) {
  const { actor } = await requireStaff();
  let id = 0;
  await run('/admin/inventory/counts', 'Count started.', async (ip) => { id = (await createCount(actor, Number(str(f, 'locationId')), str(f, 'note'), { ip })).id; }, () => `/admin/inventory/counts/${id}`);
}

export async function setCountLineAction(f: FormData) {
  const { actor } = await requireStaff();
  const countId = Number(str(f, 'countId'));
  await run(`/admin/inventory/counts/${countId}`, 'Saved.', () => {
    const lot = str(f, 'lotId');
    const counted = num(f, 'counted');
    if (counted == null) throw new InventoryError('Enter the counted quantity.');
    return setCountLine(actor, countId, {
      stockItemId: Number(str(f, 'stockItemId')), counted,
      lotId: lot && lot !== 'new' ? Number(lot) : null,
      newLot: lot === 'new' || !lot ? { code: str(f, 'lotCode') || undefined, supplierLot: str(f, 'supplierLot') || undefined, expiresOn: str(f, 'expiresOn') || null } : undefined,
    });
  });
}

export async function removeCountLineAction(f: FormData) {
  const { actor } = await requireStaff();
  const countId = Number(str(f, 'countId'));
  await run(`/admin/inventory/counts/${countId}`, 'Line removed.', () => removeCountLine(actor, countId, Number(str(f, 'lineId'))));
}

export async function submitCountAction(f: FormData) {
  const { actor } = await requireStaff();
  const countId = Number(str(f, 'countId'));
  await run(`/admin/inventory/counts/${countId}`, 'Submitted for approval.', (ip) => submitCount(actor, countId, { ip }));
}

export async function decideCountAction(f: FormData) {
  const { actor } = await requireStaff();
  const countId = Number(str(f, 'countId'));
  const decision = str(f, 'decision') === 'approve' ? 'approve' : 'reject';
  await run(`/admin/inventory/counts/${countId}`, decision === 'approve' ? 'Approved: stock updated.' : 'Rejected.', (ip) => decideCount(actor, countId, decision, str(f, 'note'), { ip }));
}

export async function setCategoryAction(f: FormData) {
  const { actor } = await requireStaff();
  const ids = f.getAll('productId').map(Number).filter(Boolean);
  const to = str(f, 'back') || '/admin/products';
  await run(to, `Moved ${ids.length === 1 ? 'the product' : `${ids.length} products`}.`, (ip) => {
    if (!str(f, 'categoryId')) throw new CatalogueError('Choose a category.');
    return setProductCategory(actor, ids, Number(str(f, 'categoryId')), { ip });
  });
}

export async function setBarcodeAction(f: FormData) {
  const { actor } = await requireStaff();
  await run(`/admin/products/${str(f, 'productId')}`, 'Barcode saved.', (ip) => setBarcode(actor, Number(str(f, 'variantId')), str(f, 'barcode'), { ip }));
}
