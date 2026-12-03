'use server';

import { redirect } from 'next/navigation';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { moneyCents } from '@/lib/money-input';
import { decideSpecialPrice, parseTarget, proposeSpecialPrice, SpecialPriceError } from '@/modules/portal/special-prices';

// Special prices (Han, 30 Nov 2026). Sales Staff propose and a Manager or Owner approves; a Manager or Owner
// sets one straight away. Everyone confirms in a pop-up first (ConfirmButton). The module checks the
// permissions, notifies, and writes the audit row; errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (p: Record<string, string>, keep = '') => `/admin/special-prices?${new URLSearchParams({ ...(keep ? { product: keep } : {}), ...p })}`;

async function run(keep: string, ok: string | ((r: unknown) => string), fn: () => Promise<unknown>) {
  let target: string;
  try {
    const r = await fn();
    target = back({ ok: typeof ok === 'string' ? ok : ok(r) }, keep);
  } catch (e) {
    if (e instanceof PermissionDenied) target = back({ error: 'not_allowed' }, keep);
    else if (e instanceof SpecialPriceError) target = back({ error: e.message }, keep);
    else throw e;
  }
  redirect(target);
}

/** Set (price) or remove (no price) a special price for an account or group on one product. */
export async function proposeSpecialPriceAction(f: FormData) {
  const { actor } = await requireStaff();
  const productId = Math.round(Number(str(f, 'productId')));
  const remove = str(f, 'remove') === '1';
  const raw = str(f, 'price');
  await run(str(f, 'keep'), (r) => ((r as { applied: boolean }).applied ? (remove ? 'Special price removed.' : 'Special price saved. It shows on the website now.') : 'Sent for approval. A Manager or Owner will decide.'), async () => {
    const target = parseTarget(str(f, 'target'));
    if (!target) throw new SpecialPriceError('Choose an account or group.');
    const priceCents = remove ? null : moneyCents(raw); // a decimal comma is read as one (QA loop 2026-12-03, SO3-1)
    if (!remove && (!raw || !Number.isFinite(priceCents))) throw new SpecialPriceError('Enter the price as a number, like 65.00.');
    return proposeSpecialPrice(actor, { target, productId, priceCents, reason: str(f, 'reason') }, { ip: await clientIp() });
  });
}

export async function decideSpecialPriceAction(f: FormData) {
  const { actor } = await requireStaff();
  const decision = str(f, 'decision') === 'approve' ? 'approve' : 'reject';
  await run('', decision === 'approve' ? 'Approved. The price shows on the website now.' : 'Rejected. The proposer has been told.', async () =>
    decideSpecialPrice(actor, Math.round(Number(str(f, 'id'))), decision, str(f, 'note') || undefined, { ip: await clientIp() }));
}
