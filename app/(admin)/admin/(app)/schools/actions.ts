'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { resetJoinCode, setSchoolItem, SetupError } from '@/modules/orders/setup';

// School storefront setup: join codes and the items a school sells. The module checks
// school_storefront.manage and writes the audit row; errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (minor units); blank → NaN so the module asks for it. */
const cents = (f: FormData, k: string) => { const t = str(f, k).replace(/[,\s$]/g, ''); const v = t === '' ? NaN : Number(t); return Number.isFinite(v) ? Math.round(v * 100) : NaN; };
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string, fn: () => Promise<unknown>): Promise<never> {
  let target = back(path, { ok });
  try {
    await fn();
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof SetupError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function resetJoinCodeAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'schoolId');
  await run(`/admin/schools/${id}`, 'New code made. The old code no longer works.', () => resetJoinCode(actor, id));
}

export async function setSchoolItemAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'schoolId');
  const limit = str(f, 'nameMaxChars');
  const service = str(f, 'service');
  await run(`/admin/schools/${id}`, 'Item saved.', () => setSchoolItem(actor, id, {
    variantId: int(f, 'variantId'),
    priceCents: cents(f, 'price'),
    nameMaxChars: limit ? int(f, 'nameMaxChars') : null,
    service: service === 'embroidery' || service === 'printing' ? service : null,
    active: f.get('active') === 'on',
  }));
}
