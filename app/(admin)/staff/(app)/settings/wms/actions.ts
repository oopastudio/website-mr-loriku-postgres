'use server';

import { redirect } from 'next/navigation';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { resyncSkus, WmsLinkError } from '@/modules/wms/sync';
import { resendOrder, WmsOrderError } from '@/modules/wms/orders';

// Branditall warehouse link: sync an item's SKU again, or every item not linked yet. The module checks
// settings.manage and writes the audit row; errors come back as ?error= on the page.

const PATH = '/staff/settings/wms';
const back = (p: Record<string, string>) => `${PATH}?${new URLSearchParams(p)}`;

export async function resyncSkuAction(f: FormData) {
  const { actor } = await requireStaff();
  const raw = String(f.get('stockItemId') ?? '');
  const id = raw === 'all' ? 'all' : Number(raw);
  let target: string;
  try {
    if (id !== 'all' && !Number.isSafeInteger(id)) throw new WmsLinkError('Item not found.');
    const r = await resyncSkus(actor, id, { ip: await clientIp() });
    if (id !== 'all' && r.refused.length) target = back({ error: r.refused[0] });
    else if (id === 'all') target = back({ ok: r.refused.length ? `${r.queued} queued to sync; ${r.refused.length} need their SKU fixed first.` : `${r.queued} queued to sync.` });
    else target = back({ ok: 'Queued to sync.' });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back({ error: 'not_allowed' });
    else if (e instanceof WmsLinkError) target = back({ error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function resendOrderAction(f: FormData) {
  const { actor } = await requireStaff();
  const poId = Number(f.get('poId'));
  let target: string;
  try {
    await resendOrder(actor, poId);
    target = back({ ok: 'Order queued to send again.' });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back({ error: 'not_allowed' });
    else if (e instanceof WmsOrderError) target = back({ error: e.message });
    else throw e;
  }
  redirect(target);
}
