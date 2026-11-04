'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { randomToken } from '@/lib/crypto';
import { PermissionDenied, requirePermission } from '@/lib/permissions';
import { ConnectorError, disconnect, retryFailed, syncNow, updateConnector } from '@/modules/finance/connectors';
import { authorizeUrl, XERO_STATE_COOKIE, XeroError } from '@/modules/finance/xero';

// Server actions for Settings → Accounting. Each re-checks its permission in the module it calls.

const PATH = '/admin/finance/accounting';
const CALLBACK_PATH = '/admin/settings/accounting'; // the Xero redirect URI lives here, so the state cookie does too
const back = (p: Record<string, string>) => `${PATH}?${new URLSearchParams(p)}`;

async function run(ok: string | ((r: unknown) => string), fn: () => Promise<unknown>): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back({ ok: typeof ok === 'function' ? ok(r) : ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back({ error: 'not_allowed' });
    else if (e instanceof ConnectorError || e instanceof XeroError) target = back({ error: e.message });
    else throw e;
  }
  redirect(target);
}

/** Sends the Owner to Xero to sign in and pick the organisation; Xero returns to ./callback. */
export async function connectXeroAction() {
  const { actor } = await requireStaff();
  let url: string;
  try {
    requirePermission(actor, 'settings.manage');
    const state = randomToken(24);
    (await cookies()).set(XERO_STATE_COOKIE, state, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: CALLBACK_PATH, maxAge: 600 });
    url = authorizeUrl(state);
  } catch (e) {
    if (e instanceof PermissionDenied) redirect(back({ error: 'not_allowed' }));
    if (e instanceof XeroError) redirect(back({ error: e.message }));
    throw e;
  }
  redirect(url);
}

export async function connectorAction(f: FormData) {
  const { actor } = await requireStaff();
  const step = String(f.get('step') ?? '');
  if (step === 'sync') await run((n) => (n ? `${n} journal entr${n === 1 ? 'y' : 'ies'} queued for Xero.` : 'Nothing new to send.'), () => syncNow(actor));
  if (step === 'retry') await run((n) => `${n} queued again.`, () => retryFailed(actor));
  if (step === 'disconnect') await run('Xero disconnected. Nothing more is sent until it is connected again.', () => disconnect(actor));
  await run('Saved.', () => updateConnector(actor, { syncFrom: String(f.get('syncFrom') ?? ''), autoSync: f.get('autoSync') === 'on' }));
}
