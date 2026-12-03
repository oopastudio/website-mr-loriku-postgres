'use server';

import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { deliveryDockets } from '@/modules/orders/schema';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { cancelDocket, dispatchDocket, FulfilmentError } from '@/modules/orders/fulfilment';

// Server actions for delivery dockets. Proof of delivery comes from the driver's phone through
// /api/dockets/<id>/deliver, not from here.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string, fn: () => Promise<unknown>): Promise<never> {
  let target: string;
  try {
    await fn();
    target = back(path, { ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof FulfilmentError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function dispatchDocketAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'docketId');
  // A second click after the docket left says so as success, not "Only a draft docket can be dispatched." (QA loop 2026-12-03, O2-8)
  await run(`/admin/dockets/${id}`, 'Dispatched: the stock has left and the customer is told.', async () => {
    try {
      return await dispatchDocket(actor, id, { vehicle: str(f, 'vehicle') || undefined });
    } catch (e) {
      const [d] = e instanceof FulfilmentError ? await withOrg((tx) => tx.select({ status: deliveryDockets.status }).from(deliveryDockets).where(eq(deliveryDockets.id, id)), actor.organisationId) : [];
      if (d && (d.status === 'dispatched' || d.status.startsWith('delivered'))) return null;
      throw e;
    }
  });
}

export async function cancelDocketAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'docketId');
  await run(`/admin/dockets/${id}`, 'Docket cancelled. Its items can go on another docket.', () => cancelDocket(actor, id));
}
