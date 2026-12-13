// Staff identity: sign-in with password then two-factor, sessions with a 12-hour idle expiry, till PINs,
// rate limiting and lockout, and the actor (roles + grants) that permission checks run against.
// Every function takes plain values, so it works from server actions, route handlers, scripts and tests.

import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { currentOrgId, withOrg, type Tx } from '@/lib/db/client';
import { decrypt, encrypt, randomToken, sha256 } from '@/lib/crypto';
import { writeAudit } from '@/lib/audit';
import type { Actor, Grant } from '@/lib/permissions';
import type { Effect, Permission, RoleKey, Rule } from '@/lib/permissions/matrix';
import { checkTotp, hashSecret, newTotpSecret, totpFor, verifySecret } from './passwords';
import { loginAttempts, rolePermissions, roles, staff, staffRoles, staffSessions, type Staff } from './schema';

export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000; // spec section 4
export const TWO_FACTOR_WINDOW_MS = 10 * 60 * 1000; // a password-only session must finish two-factor within this
// Lockout (spec section 10). Defaults recorded in NOTES.md.
export const LOCKOUT = { windowMs: 15 * 60_000, perAccount: 5, perIp: 30 };

type Ctx = { ip?: string | null; userAgent?: string | null; orgId?: number };
export type SignInResult =
  | { ok: true; token: string; next: 'enroll' | 'verify' }
  | { ok: false; reason: 'invalid' | 'locked' };

async function recentFailures(tx: Tx, orgId: number, kind: string, by: { identifier?: string; ip?: string | null }) {
  const where = [eq(loginAttempts.organisationId, orgId), eq(loginAttempts.kind, kind), eq(loginAttempts.success, false),
    gt(loginAttempts.createdAt, new Date(Date.now() - LOCKOUT.windowMs))];
  if (by.identifier) where.push(eq(loginAttempts.identifier, by.identifier));
  if (by.ip) where.push(eq(loginAttempts.ip, by.ip));
  const [r] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(loginAttempts).where(and(...where));
  return r.n;
}

async function locked(tx: Tx, orgId: number, kind: string, identifier: string, ip?: string | null) {
  if ((await recentFailures(tx, orgId, kind, { identifier })) >= LOCKOUT.perAccount) return true;
  return !!ip && (await recentFailures(tx, orgId, kind, { ip })) >= LOCKOUT.perIp;
}

const attempt = (tx: Tx, orgId: number, kind: string, identifier: string, success: boolean, ip?: string | null) =>
  tx.insert(loginAttempts).values({ organisationId: orgId, kind, identifier, success, ip: ip ?? null });

/** Step 1: email and password. Creates a session that still needs two-factor. */
export async function signIn(emailInput: string, password: string, ctx: Ctx = {}): Promise<SignInResult> {
  const email = emailInput.trim().toLowerCase();
  const orgId = ctx.orgId ?? currentOrgId();
  return withOrg(async (tx) => {
    if (await locked(tx, orgId, 'password', email, ctx.ip)) {
      await writeAudit(tx, { organisationId: orgId, action: 'auth.locked_out', entityType: 'staff', entityId: email, ip: ctx.ip });
      return { ok: false, reason: 'locked' };
    }
    const [s] = await tx.select().from(staff).where(eq(staff.email, email));
    // Verify even when the account doesn't exist, so timing doesn't reveal which emails are staff.
    const good = await verifySecret(s?.passwordHash ?? (await dummyHash()), password);
    if (!s || !good || s.status !== 'active') {
      await attempt(tx, orgId, 'password', email, false, ctx.ip);
      await writeAudit(tx, { organisationId: orgId, action: 'auth.sign_in_failed', actorStaffId: s?.id ?? null, entityType: 'staff', entityId: s?.id ?? email, ip: ctx.ip });
      return { ok: false, reason: 'invalid' };
    }
    await attempt(tx, orgId, 'password', email, true, ctx.ip);
    const token = randomToken();
    await tx.insert(staffSessions).values({ organisationId: orgId, staffId: s.id, tokenHash: sha256(token), ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null });
    return { ok: true, token, next: s.totpEnabledAt ? 'verify' : 'enroll' };
  }, orgId);
}

// A real Argon2id hash of a random string, so unknown emails take as long as wrong passwords.
let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashSecret(randomToken()));

export type SessionInfo = { sessionId: number; staff: Staff; twoFactorPassed: boolean; actor: Actor };

/** Resolves a cookie token to a live session; refreshes the idle timer. Null when expired or revoked. */
export async function resolveSession(token: string | undefined, orgId?: number): Promise<SessionInfo | null> {
  if (!token) return null;
  return withOrg(async (tx) => {
    const [row] = await tx
      .select({ session: staffSessions, staff })
      .from(staffSessions)
      .innerJoin(staff, eq(staff.id, staffSessions.staffId))
      .where(and(eq(staffSessions.tokenHash, sha256(token)), isNull(staffSessions.revokedAt)));
    if (!row || row.staff.status !== 'active') return null;
    const now = Date.now();
    if (now - row.session.lastSeenAt.getTime() > SESSION_IDLE_MS) return null;
    if (!row.session.twoFactorPassed && now - row.session.createdAt.getTime() > TWO_FACTOR_WINDOW_MS) return null;
    if (now - row.session.lastSeenAt.getTime() > 60_000) {
      await tx.update(staffSessions).set({ lastSeenAt: new Date() }).where(eq(staffSessions.id, row.session.id));
    }
    return { sessionId: row.session.id, staff: row.staff, twoFactorPassed: row.session.twoFactorPassed, actor: await loadActor(tx, row.staff) };
  }, orgId);
}

/** The staff member's roles (with locations) and the grants those roles carry. */
export async function loadActor(tx: Tx, s: Pick<Staff, 'id' | 'name' | 'organisationId'>): Promise<Actor> {
  return (await loadActors(tx, [s]))[0];
}

/** loadActor for many staff in one query (the till bootstrap loads every PIN holder: one query each took
 *  1,330 round trips, pre-production test 13 Dec 2026, finding 11). Actors come back in the order given. */
export async function loadActors(tx: Tx, list: Pick<Staff, 'id' | 'name' | 'organisationId'>[]): Promise<Actor[]> {
  const rows = list.length ? await tx
    .select({ staffId: staffRoles.staffId, role: roles.key, locationId: staffRoles.locationId, permission: rolePermissions.permission, effect: rolePermissions.effect, rule: rolePermissions.rule })
    .from(staffRoles)
    .innerJoin(roles, eq(roles.id, staffRoles.roleId))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(list.length === 1 ? eq(staffRoles.staffId, list[0].id) : inArray(staffRoles.staffId, [...new Set(list.map((s) => s.id))]))
    .orderBy(asc(staffRoles.staffId), asc(staffRoles.id), asc(rolePermissions.permission)) : [];
  const byStaff = new Map<number, typeof rows>();
  for (const r of rows) {
    const mine = byStaff.get(r.staffId);
    if (mine) mine.push(r);
    else byStaff.set(r.staffId, [r]);
  }
  return list.map((s) => {
    const seen = new Set<string>();
    const actorRoles: Actor['roles'] = [];
    const grants: Grant[] = [];
    for (const r of byStaff.get(s.id) ?? []) {
      const k = `${r.role}@${r.locationId ?? '*'}`;
      if (!seen.has(k)) {
        seen.add(k);
        actorRoles.push({ role: r.role as RoleKey, locationId: r.locationId });
      }
      if (r.permission) grants.push({ role: r.role as RoleKey, permission: r.permission as Permission, effect: r.effect as Effect, rule: (r.rule as Rule) ?? null, locationId: r.locationId });
    }
    return { organisationId: s.organisationId, staffId: s.id, name: s.name, roles: actorRoles, grants };
  });
}

/** First sign-in: makes (or returns the pending) TOTP secret and the otpauth:// URI for the QR code. */
export async function startEnrollment(info: SessionInfo): Promise<{ secret: string; uri: string }> {
  if (info.staff.totpEnabledAt) throw new Error('Two-factor is already set up');
  return withOrg(async (tx) => {
    let secret = info.staff.totpSecret ? decrypt(info.staff.totpSecret) : null;
    if (!secret) {
      secret = newTotpSecret();
      await tx.update(staff).set({ totpSecret: encrypt(secret), updatedAt: new Date() }).where(eq(staff.id, info.staff.id));
    }
    return { secret, uri: totpFor(secret, info.staff.email).toString() };
  }, info.staff.organisationId);
}

/** Step 2: checks a six-digit code (enrolling on first use) and marks the session as fully signed in. */
export async function verifyTwoFactor(info: SessionInfo, code: string, ctx: Ctx = {}): Promise<'ok' | 'invalid' | 'locked'> {
  const s = info.staff;
  return withOrg(async (tx) => {
    const id = String(s.id);
    if (await locked(tx, s.organisationId, 'totp', id, ctx.ip)) {
      await tx.update(staffSessions).set({ revokedAt: new Date() }).where(eq(staffSessions.id, info.sessionId));
      await writeAudit(tx, { organisationId: s.organisationId, action: 'auth.locked_out', actorStaffId: s.id, entityType: 'staff', entityId: s.id, ip: ctx.ip });
      return 'locked';
    }
    const good = !!s.totpSecret && checkTotp(decrypt(s.totpSecret), code.replace(/\s/g, ''));
    await attempt(tx, s.organisationId, 'totp', id, good, ctx.ip);
    if (!good) {
      await writeAudit(tx, { organisationId: s.organisationId, action: 'auth.two_factor_failed', actorStaffId: s.id, entityType: 'staff', entityId: s.id, ip: ctx.ip });
      return 'invalid';
    }
    if (!s.totpEnabledAt) {
      await tx.update(staff).set({ totpEnabledAt: new Date(), updatedAt: new Date() }).where(eq(staff.id, s.id));
      await writeAudit(tx, { organisationId: s.organisationId, action: 'auth.two_factor_enrolled', actorStaffId: s.id, entityType: 'staff', entityId: s.id, ip: ctx.ip });
    }
    await tx.update(staffSessions).set({ twoFactorPassed: true, lastSeenAt: new Date() }).where(eq(staffSessions.id, info.sessionId));
    await tx.update(staff).set({ lastLoginAt: new Date() }).where(eq(staff.id, s.id));
    await writeAudit(tx, { organisationId: s.organisationId, action: 'auth.sign_in', actorStaffId: s.id, entityType: 'staff', entityId: s.id, ip: ctx.ip });
    return 'ok';
  }, s.organisationId);
}

export async function signOut(token: string | undefined, ctx: Ctx = {}) {
  if (!token) return;
  await withOrg(async (tx) => {
    const [row] = await tx.select({ id: staffSessions.id, staffId: staffSessions.staffId, organisationId: staffSessions.organisationId }).from(staffSessions)
      .where(and(eq(staffSessions.tokenHash, sha256(token)), isNull(staffSessions.revokedAt))).for('update');
    if (row) await tx.update(staffSessions).set({ revokedAt: new Date() }).where(eq(staffSessions.id, row.id));
    if (row) await writeAudit(tx, { organisationId: row.organisationId, action: 'auth.sign_out', actorStaffId: row.staffId, entityType: 'staff', entityId: row.staffId, ip: ctx.ip });
  }, ctx.orgId);
}

/** Till PIN check (rate limited the same way). The till itself arrives in M3; this is the shared check. */
export async function verifyPin(staffId: number, pin: string, ctx: Ctx = {}): Promise<'ok' | 'invalid' | 'locked'> {
  const orgId = ctx.orgId ?? currentOrgId();
  return withOrg(async (tx) => {
    const id = String(staffId);
    if (await locked(tx, orgId, 'pin', id, ctx.ip)) return 'locked';
    const [s] = await tx.select({ pinHash: staff.pinHash, status: staff.status }).from(staff).where(eq(staff.id, staffId));
    const good = !!s && s.status === 'active' && (await verifySecret(s.pinHash, pin));
    await attempt(tx, orgId, 'pin', id, good, ctx.ip);
    if (!good) await writeAudit(tx, { organisationId: orgId, action: 'auth.pin_failed', actorStaffId: staffId, entityType: 'staff', entityId: staffId, ip: ctx.ip });
    return good ? 'ok' : 'invalid';
  }, orgId);
}

/** Offboarding (spec section 12): one action ends sessions, disables PIN and two-factor, keeps history. */
export async function revokeAllSessions(tx: Tx, staffId: number) {
  await tx.update(staffSessions).set({ revokedAt: new Date() }).where(and(eq(staffSessions.staffId, staffId), isNull(staffSessions.revokedAt)));
}
