'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { isLogoPath, LOGO_PATH, readLogo } from '@/app/api/embroidery/_logos';
import { LogoError, setLogoSetUp, staffAddLogo, staffRemoveLogo } from '@/modules/portal/logos';

// (Han, 4 Dec 2026) Staff save customers' logos (most are already digitised) and mark them set up.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const PAGE = '/staff/customisation/logos';

async function run(ok: string | (() => string), fn: () => Promise<unknown>): Promise<never> {
  let target: string;
  try {
    await fn();
    target = `${PAGE}?${new URLSearchParams({ ok: typeof ok === 'function' ? ok() : ok })}`;
  } catch (e) {
    if (e instanceof PermissionDenied) target = `${PAGE}?error=not_allowed`;
    else if (e instanceof LogoError) target = `${PAGE}?${new URLSearchParams({ error: e.message })}`;
    else throw e;
  }
  redirect(target);
}

export async function staffAddLogoAction(f: FormData) {
  const { actor } = await requireStaff();
  const path = str(f, 'path');
  let who = '';
  await run(() => `Logo saved for ${who}.`, async () => {
    if (!isLogoPath(path) || !path.endsWith('.png') || !(await readLogo(path.slice(LOGO_PATH.length)))) throw new LogoError('Upload the logo as a PNG file.');
    who = await withOrg((tx) => staffAddLogo(tx, actor, str(f, 'owner'), { name: str(f, 'name'), file: path.slice(LOGO_PATH.length), setUp: f.get('setUp') === 'yes' }), actor.organisationId);
  });
}

export async function setLogoSetUpAction(f: FormData) {
  const { actor } = await requireStaff();
  const on = str(f, 'on') === 'yes';
  await run(on ? 'Marked set up: no setup fee from now on.' : 'Marked not set up: its next order pays the setup fee.', () => withOrg((tx) => setLogoSetUp(tx, actor, Number(str(f, 'id')), on), actor.organisationId));
}

export async function staffRemoveLogoAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('Logo removed from the customer’s account.', () => withOrg((tx) => staffRemoveLogo(tx, actor, Number(str(f, 'id'))), actor.organisationId));
}
