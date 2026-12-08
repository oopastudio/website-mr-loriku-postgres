'use server';

import { redirect } from 'next/navigation';
import { clearStaffCookie, clientContext, getStaffSession, setStaffCookie, staffToken } from '@/lib/auth/staff';
import { signIn, signOut, verifyTwoFactor } from '@/modules/identity/service';

// Server actions are POST-only and Next checks their Origin against the host (CSRF protection).

export async function signInAction(form: FormData) {
  const r = await signIn(String(form.get('email') ?? ''), String(form.get('password') ?? ''), await clientContext());
  if (!r.ok) redirect(`/staff/login?error=${r.reason}`);
  await setStaffCookie(r.token);
  redirect('/staff/two-factor');
}

export async function twoFactorAction(form: FormData) {
  const s = await getStaffSession();
  if (!s) redirect('/staff/login');
  const r = await verifyTwoFactor(s, String(form.get('code') ?? ''), await clientContext());
  if (r === 'locked') {
    await clearStaffCookie();
    redirect('/staff/login?error=locked');
  }
  if (r === 'invalid') redirect('/staff/two-factor?error=invalid');
  redirect('/staff');
}

export async function signOutAction() {
  await signOut(await staffToken(), await clientContext());
  await clearStaffCookie();
  redirect('/staff/login');
}
