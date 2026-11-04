import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { decrypt } from '@/lib/crypto';
import { withOrg } from '@/lib/db/client';
import { deactivateStaff } from '@/modules/identity/admin';
import { totpFor } from '@/modules/identity/passwords';
import { staff, staffSessions } from '@/modules/identity/schema';
import { LOCKOUT, resolveSession, signIn, startEnrollment, verifyPin, verifyTwoFactor } from '@/modules/identity/service';
import { freshStaff, seededActor, uid } from './helpers';

const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.1`;

describe('staff sign-in', () => {
  it('password, then two-factor enrollment, then a full session', async () => {
    const owner = await seededActor('owner');
    const { email, password, staff: s } = await freshStaff(owner, 'cashier');
    const ctx = { ip: ip() };

    const r = await signIn(email.toUpperCase(), password, ctx);
    expect(r).toMatchObject({ ok: true, next: 'enroll' });
    if (!r.ok) return;
    let info = (await resolveSession(r.token))!;
    expect(info.twoFactorPassed).toBe(false);

    const { secret, uri } = await startEnrollment(info);
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    info = (await resolveSession(r.token))!;
    expect(await verifyTwoFactor(info, '000000', ctx)).toBe('invalid');
    expect(await verifyTwoFactor(info, totpFor(secret, email).generate(), ctx)).toBe('ok');

    info = (await resolveSession(r.token))!;
    expect(info.twoFactorPassed).toBe(true);
    expect(info.actor.roles).toEqual([{ role: 'cashier', locationId: null }]);
    const [row] = await withOrg((tx) => tx.select().from(staff).where(eq(staff.id, s.id)));
    expect(row.totpEnabledAt).not.toBeNull();
    expect(decrypt(row.totpSecret!)).toBe(secret);
    expect(row.totpSecret).not.toContain(secret);
  });

  it('only a hash of the session token is stored', async () => {
    const owner = await seededActor('owner');
    const { email, password } = await freshStaff(owner, 'logistics');
    const r = await signIn(email, password, { ip: ip() });
    if (!r.ok) throw new Error('sign-in failed');
    const rows = await withOrg((tx) => tx.select({ h: staffSessions.tokenHash }).from(staffSessions));
    expect(rows.some((x) => x.h === r.token)).toBe(false);
  });

  it(`locks the account after ${LOCKOUT.perAccount} wrong passwords, even with the right one`, async () => {
    const owner = await seededActor('owner');
    const { email, password } = await freshStaff(owner, 'cashier');
    for (let i = 0; i < LOCKOUT.perAccount; i++) expect(await signIn(email, 'wrong-password!', { ip: ip() })).toEqual({ ok: false, reason: 'invalid' });
    expect(await signIn(email, password, { ip: ip() })).toEqual({ ok: false, reason: 'locked' });
  });

  it('unknown emails and wrong passwords get the same answer', async () => {
    expect(await signIn(`nobody-${uid()}@test.invalid`, 'whatever-password', { ip: ip() })).toEqual({ ok: false, reason: 'invalid' });
  });

  it('a deactivated staff member cannot sign in and their sessions end', async () => {
    const owner = await seededActor('owner');
    const { email, password, staff: s } = await freshStaff(owner, 'sales_staff');
    const r = await signIn(email, password, { ip: ip() });
    if (!r.ok) throw new Error('sign-in failed');
    await deactivateStaff(owner, s.id);
    expect(await resolveSession(r.token)).toBeNull();
    expect(await signIn(email, password, { ip: ip() })).toEqual({ ok: false, reason: 'invalid' });
  });

  it('till PIN: right PIN passes, repeated wrong PINs lock', async () => {
    const owner = await seededActor('owner');
    const { staff: s, pin } = await freshStaff(owner, 'cashier');
    const wrong = pin === '0000' ? '1111' : '0000';
    expect(await verifyPin(s.id, pin, { ip: ip() })).toBe('ok');
    for (let i = 0; i < LOCKOUT.perAccount; i++) expect(await verifyPin(s.id, wrong, { ip: ip() })).toBe('invalid');
    expect(await verifyPin(s.id, pin, { ip: ip() })).toBe('locked');
  });
});
