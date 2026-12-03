// Back-office administration: staff, role assignments, offboarding, devices and settings.
// Each function checks the actor's permission itself and writes its audit row in the same transaction,
// so the rule holds whether it's called from a page, an API route, a script or a test.

import { randomInt } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { approvalRequests } from '@/modules/approvals/schema';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { cashSessions } from '@/modules/sales/schema';
import { affectedRows, withOrg, type Tx } from '@/lib/db/client';
import { randomToken, sha256 } from '@/lib/crypto';
import { writeAudit } from '@/lib/audit';
import { allocate } from '@/lib/numbering';
import { PermissionDenied, requirePermission, type Actor, type Decision } from '@/lib/permissions';
import type { RoleKey } from '@/lib/permissions/matrix';
import { SETTINGS, type SettingDef, type SettingKey } from '@/lib/settings/defaults';
import { settings } from '@/modules/platform/schema';
import { hashSecret, isPin, passwordProblem, pinFields, pinLookup } from './passwords';
import { revokeAllSessions } from './service';
import { createTillForDevice } from '@/modules/sales/service';
import { devices, roles, staff, staffRoles } from './schema';

export class InputError extends Error {
  readonly status = 400;
}

/** A Manager's staff.manage is limited to some roles (spec section 4); everyone else is allow or deny. */
function assertRolesAllowed(d: Decision, keys: string[]) {
  if (d.outcome !== 'limited') return;
  const allowed = (d.rule.roles as string[] | undefined) ?? [];
  if (keys.some((k) => !allowed.includes(k))) throw new PermissionDenied('staff.manage');
}

/** Each staff member's PIN is unique (spec section 4). Only scripts and tests type a PIN now; the message
 *  doesn't say whose it is (QA loop 2026-12-03, B4-2). */
async function assertPinFree(tx: Tx, lookup: string, exceptStaffId?: number) {
  const [taken] = await tx.select({ id: staff.id }).from(staff).where(eq(staff.pinLookup, lookup));
  if (taken && taken.id !== exceptStaffId) throw new InputError('That PIN can’t be used. Choose another.');
}

/** A random 4-digit PIN nobody uses, skipping easy ones like 1111 or 1234. A typed PIN told a Manager whether
 *  someone else (the Owner included) already had it, so after at most 10,000 tries they knew every PIN
 *  (QA loop 2026-12-03, B4-2). The unique key on pin_lookup still stops two resets landing on the same one. */
export async function unusedPin(tx: Tx, organisationId: number): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const pin = String(randomInt(0, 10_000)).padStart(4, '0');
    const d = [...pin].map(Number);
    if (d.every((n) => n === d[0]) || d.every((n, k) => !k || n === d[k - 1] + 1) || d.every((n, k) => !k || n === d[k - 1] - 1)) continue;
    const [taken] = await tx.select({ id: staff.id }).from(staff).where(eq(staff.pinLookup, pinLookup(pin, organisationId)));
    if (!taken) return pin;
  }
  throw new InputError('Couldn’t find a free PIN. Try again.');
}

async function rolesOf(tx: Tx, staffId: number): Promise<string[]> {
  const rows = await tx.select({ key: roles.key }).from(staffRoles).innerJoin(roles, eq(roles.id, staffRoles.roleId)).where(eq(staffRoles.staffId, staffId));
  return rows.map((r) => r.key);
}

async function roleId(tx: Tx, key: string): Promise<number> {
  const [r] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, key));
  if (!r) throw new InputError(`Unknown role ${key}`);
  return r.id;
}

export type NewStaff = { name: string; email: string; password: string; pin?: string; language?: 'tet' | 'en'; role: RoleKey; locationId: number | null };

export async function createStaff(actor: Actor, input: NewStaff, ctx: { ip?: string | null } = {}) {
  const d = requirePermission(actor, 'staff.manage');
  assertRolesAllowed(d, [input.role]);
  const email = input.email.trim().toLowerCase();
  if (!input.name.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new InputError('Enter a name and a valid email.');
  const pw = passwordProblem(input.password);
  if (pw) throw new InputError(pw);
  if (input.pin && !isPin(input.pin)) throw new InputError('The PIN must be 4 digits.');
  const passwordHash = await hashSecret(input.password);
  const pin = input.pin ? await pinFields(input.pin, actor.organisationId) : { pinHash: null, pinLookup: null, pinOffline: null };
  return withOrg(async (tx) => {
    const [dupe] = await tx.select({ id: staff.id }).from(staff).where(eq(staff.email, email));
    if (dupe) throw new InputError('A staff member already uses that email.');
    if (pin.pinLookup) await assertPinFree(tx, pin.pinLookup);
    const { number: code } = await allocate(tx, actor.organisationId, 'staff');
    const [{ id: newId }] = await tx.insert(staff).values({ organisationId: actor.organisationId, code, name: input.name.trim(), email, passwordHash, ...pin, language: input.language ?? 'tet' }).$returningId();
    const [s] = await tx.select().from(staff).where(eq(staff.id, newId));
    await tx.insert(staffRoles).values({ organisationId: actor.organisationId, staffId: s.id, roleId: await roleId(tx, input.role), locationId: input.locationId });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'staff.create', actorStaffId: actor.staffId, entityType: 'staff', entityId: s.id, after: { code, name: s.name, email, role: input.role, locationId: input.locationId }, ip: ctx.ip });
    return s;
  }, actor.organisationId);
}

export async function assignRole(actor: Actor, staffId: number, role: RoleKey, locationId: number | null, ctx: { ip?: string | null } = {}) {
  const d = requirePermission(actor, 'staff.manage');
  return withOrg(async (tx) => {
    assertRolesAllowed(d, [...(await rolesOf(tx, staffId)), role]);
    const id = await roleId(tx, role);
    // The unique key doesn't stop a second "all locations" row (NULL), so check first (QA loop 2026-12-03, L1 F-15)
    const [same] = await tx.select({ id: staffRoles.id }).from(staffRoles).where(and(eq(staffRoles.staffId, staffId), eq(staffRoles.roleId, id), locationId == null ? isNull(staffRoles.locationId) : eq(staffRoles.locationId, locationId))).limit(1);
    if (same) throw new InputError('They already have that role there.');
    const inserted = affectedRows(await tx.insert(staffRoles).ignore().values({ organisationId: actor.organisationId, staffId, roleId: id, locationId }));
    if (inserted) await writeAudit(tx, { organisationId: actor.organisationId, action: 'role.assign', actorStaffId: actor.staffId, entityType: 'staff', entityId: staffId, after: { role, locationId }, ip: ctx.ip });
  }, actor.organisationId);
}

export async function removeRole(actor: Actor, staffRoleId: number, ctx: { ip?: string | null } = {}) {
  const d = requirePermission(actor, 'staff.manage');
  return withOrg(async (tx) => {
    const [row] = await tx.select({ staffId: staffRoles.staffId, role: roles.key, locationId: staffRoles.locationId }).from(staffRoles).innerJoin(roles, eq(roles.id, staffRoles.roleId)).where(eq(staffRoles.id, staffRoleId));
    if (!row) return;
    assertRolesAllowed(d, await rolesOf(tx, row.staffId));
    if (row.staffId === actor.staffId && row.role === 'owner') throw new InputError('You can’t remove your own Owner role.');
    await tx.delete(staffRoles).where(eq(staffRoles.id, staffRoleId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'role.remove', actorStaffId: actor.staffId, entityType: 'staff', entityId: row.staffId, before: { role: row.role, locationId: row.locationId }, ip: ctx.ip });
  }, actor.organisationId);
}

/** Offboarding (spec section 12): sessions end, PIN and two-factor are cleared, history is kept. */
export async function deactivateStaff(actor: Actor, staffId: number, ctx: { ip?: string | null } = {}) {
  const d = requirePermission(actor, 'staff.manage');
  if (staffId === actor.staffId) throw new InputError('You can’t deactivate yourself.');
  return withOrg(async (tx) => {
    assertRolesAllowed(d, await rolesOf(tx, staffId));
    const [before] = await tx.select({ status: staff.status }).from(staff).where(eq(staff.id, staffId));
    if (!before || before.status !== 'active') return;
    await tx.update(staff).set({ status: 'deactivated', deactivatedAt: new Date(), pinHash: null, pinLookup: null, pinOffline: null, totpSecret: null, totpEnabledAt: null, updatedAt: new Date() }).where(eq(staff.id, staffId));
    await revokeAllSessions(tx, staffId);
    // Open approval requests they made are withdrawn; an open cash session is flagged to Managers
    await tx.update(approvalRequests).set({ status: 'cancelled' }).where(and(eq(approvalRequests.requestedBy, staffId), inArray(approvalRequests.status, ['pending', 'approved', 'approved_with_changes'])));
    const open = await tx.select({ id: cashSessions.id, number: cashSessions.number }).from(cashSessions).where(and(eq(cashSessions.openedBy, staffId), eq(cashSessions.status, 'open')));
    if (open.length) await notify(tx, actor.organisationId, await staffWithRoles(tx, ['owner', 'manager']), { type: 'staff.offboarded', title: `Close cash session ${open.map((o) => o.number).join(', ')}: opened by someone just deactivated`, href: '/admin/cash-sessions' });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'staff.deactivate', actorStaffId: actor.staffId, entityType: 'staff', entityId: staffId, before, after: { status: 'deactivated' }, ip: ctx.ip });
  }, actor.organisationId);
}

/** Sets a new temporary password and/or PIN, and (optionally) makes them set up two-factor again. The PIN is
 *  never typed: the system picks an unused one and returns it to show once (QA loop 2026-12-03, B4-2). */
export async function resetCredentials(actor: Actor, staffId: number, input: { password?: string; newPin?: boolean; resetTwoFactor?: boolean }, ctx: { ip?: string | null } = {}): Promise<{ pin: string | null }> {
  const d = requirePermission(actor, 'staff.manage');
  if (input.password) {
    const pw = passwordProblem(input.password);
    if (pw) throw new InputError(pw);
  }
  if (!input.password && !input.newPin && !input.resetTwoFactor) throw new InputError('Choose what to reset.');
  const set: Partial<typeof staff.$inferInsert> = { updatedAt: new Date() };
  if (input.password) set.passwordHash = await hashSecret(input.password);
  if (input.resetTwoFactor) Object.assign(set, { totpSecret: null, totpEnabledAt: null });
  return withOrg(async (tx) => {
    assertRolesAllowed(d, await rolesOf(tx, staffId));
    // A stale tab can't hand a deactivated person a PIN or password again (QA loop 2026-12-03, L1 F-14)
    const [who] = await tx.select({ status: staff.status }).from(staff).where(eq(staff.id, staffId)).for('update');
    if (!who || who.status !== 'active') throw new InputError('This person has been deactivated, so they can’t be given a new PIN or password.');
    const pin = input.newPin ? await unusedPin(tx, actor.organisationId) : null;
    if (pin) Object.assign(set, await pinFields(pin, actor.organisationId));
    await tx.update(staff).set(set).where(eq(staff.id, staffId));
    if (input.password || input.resetTwoFactor) await revokeAllSessions(tx, staffId);
    // The audit row says a PIN was reset, never the PIN itself
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'staff.reset_credentials', actorStaffId: actor.staffId, entityType: 'staff', entityId: staffId, after: { password: !!input.password, pin: !!pin, twoFactor: !!input.resetTwoFactor }, ip: ctx.ip });
    return { pin };
  }, actor.organisationId);
}

/** Registers a till, tablet or computer. Returns the device token once; only its hash is stored. */
export async function registerDevice(actor: Actor, input: { name: string; type: 'till' | 'tablet' | 'computer'; locationId: number | null }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'device.manage', { locationId: input.locationId });
  if (!input.name.trim()) throw new InputError('Give the device a name.');
  const token = randomToken();
  return withOrg(async (tx) => {
    const { number: code } = await allocate(tx, actor.organisationId, 'device');
    const [{ id: devId }] = await tx.insert(devices).values({ organisationId: actor.organisationId, code, name: input.name.trim(), type: input.type, locationId: input.locationId, tokenHash: sha256(token), registeredBy: actor.staffId }).$returningId();
    const [dev] = await tx.select().from(devices).where(eq(devices.id, devId));
    if (input.type === 'till') {
      if (!input.locationId) throw new InputError('A till belongs to one location.');
      await createTillForDevice(tx, actor.organisationId, dev.id, input.locationId, dev.name);
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'device.register', actorStaffId: actor.staffId, entityType: 'device', entityId: dev.id, after: { code, name: dev.name, type: dev.type, locationId: dev.locationId }, locationId: dev.locationId, ip: ctx.ip });
    return { device: dev, token };
  }, actor.organisationId);
}

export async function revokeDevice(actor: Actor, deviceId: number, ctx: { ip?: string | null } = {}) {
  return withOrg(async (tx) => {
    const [dev] = await tx.select().from(devices).where(and(eq(devices.id, deviceId), isNull(devices.revokedAt)));
    if (!dev) return;
    requirePermission(actor, 'device.manage', { locationId: dev.locationId });
    await tx.update(devices).set({ status: 'revoked', revokedAt: new Date(), tokenHash: null }).where(eq(devices.id, deviceId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'device.revoke', actorStaffId: actor.staffId, entityType: 'device', entityId: dev.id, before: { status: dev.status }, after: { status: 'revoked' }, locationId: dev.locationId, ip: ctx.ip });
  }, actor.organisationId);
}

/** Validates against the setting's definition, saves, audits the before and after values. */
/** Checks and converts a setting's form value; throws InputError when it isn't valid. */
export function parseSetting(key: SettingKey, raw: string): unknown {
  const def = SETTINGS[key];
  if (!def) throw new InputError('Unknown setting');
  let value: unknown;
  if (def.type === 'number') {
    // Whole numbers unless the setting allows decimals, always within its range (29 Nov test, R2-M9)
    const d = def as Extract<SettingDef, { type: 'number' }>;
    const n = raw.trim() === '' ? NaN : Number(raw);
    const range = d.min != null && d.max != null ? ` from ${d.min} to ${d.max}` : d.min != null ? ` of at least ${d.min}` : '';
    if (!Number.isFinite(n) || (!d.decimal && !Number.isInteger(n)) || (d.min != null && n < d.min) || (d.max != null && n > d.max)) throw new InputError(`${def.label}: enter a ${d.decimal ? 'number' : 'whole number'}${range}.`);
    value = n;
  } else if (def.type === 'list') {
    value = raw.split(',').map((s) => s.trim()).filter(Boolean);
  } else {
    const v = raw.trim();
    const d = def as Extract<SettingDef, { type: 'text' }>;
    if (d.options && !d.options.includes(v)) throw new InputError(`${def.label}: choose one of ${d.options.join(', ')}.`);
    if (d.pattern && (!new RegExp(d.pattern).test(v) || (key === 'business_hours' && v.slice(0, 2) >= v.slice(3)))) throw new InputError(`${def.label}: enter ${d.patternHelp ?? 'a valid value'}.`);
    value = v;
  }
  return value;
}

export async function updateSetting(actor: Actor, key: SettingKey, raw: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'settings.manage');
  const def = SETTINGS[key];
  const value = parseSetting(key, raw);
  return withOrg(async (tx) => {
    const [before] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
    // A setting never saved is at its default: saving the default unchanged isn't a change (29 Nov test, Low)
    if (JSON.stringify(before ? before.value : def.default) === JSON.stringify(value)) return;
    await tx.insert(settings).values({ organisationId: actor.organisationId, key, value: value as object, updatedBy: actor.staffId })
      .onDuplicateKeyUpdate({ set: { value: value as object, updatedBy: actor.staffId, updatedAt: new Date() } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'settings.update', actorStaffId: actor.staffId, entityType: 'setting', entityId: key, before: before?.value ?? null, after: value, ip: ctx.ip });
  }, actor.organisationId);
}

export async function setLanguage(actor: Actor, lang: 'tet' | 'en') {
  await withOrg((tx) => tx.update(staff).set({ language: lang }).where(eq(staff.id, actor.staffId)), actor.organisationId);
}
