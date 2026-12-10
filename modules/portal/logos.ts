import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import type { Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { requirePermission, type Actor } from '@/lib/permissions';
import { LOGO_PATH } from '@/app/api/embroidery/_logos';
import { companies } from '@/modules/customers/schema';
import { companyUsers, customerAccounts, customerLogos } from './schema';
import { normalisePhone } from './auth';

// (Han, 4 Dec 2026) Logos saved on a customer's account. A company user's logos belong to the company, so every
// user of it sees the same list. Customers upload them on their account page (or they are saved from an order);
// staff add the ones already digitised and mark a logo set up, after which it pays no setup fee.

export type LogoOwner = { accountId: number | null; companyId: number | null };
export type SavedLogo = { id: number; name: string; file: string; path: string; setUp: boolean; addedBy: string; createdAt: Date };

export const LOGO_NAME_MAX = 80;
export const MAX_SAVED_LOGOS = 50;

/** The owner of a signed-in customer's logos: their company for company users, else their own account. */
export const ownerOf = (s: { account: { id: number }; company?: { id: number } | null; companyUser?: unknown }): LogoOwner =>
  s.companyUser && s.company ? { accountId: null, companyId: s.company.id } : { accountId: s.account.id, companyId: null };

const mine = (o: LogoOwner) => (o.companyId ? eq(customerLogos.companyId, o.companyId) : eq(customerLogos.accountId, o.accountId ?? -1));

const shape = (r: typeof customerLogos.$inferSelect): SavedLogo => ({
  id: r.id, name: r.name, file: r.file, path: `${LOGO_PATH}${r.file}`, setUp: !!r.setUpAt, addedBy: r.addedBy, createdAt: r.createdAt,
});

/** The owner's saved logos, newest first. */
export async function savedLogos(tx: Tx, o: LogoOwner): Promise<SavedLogo[]> {
  const rows = await tx.select().from(customerLogos).where(and(mine(o), isNull(customerLogos.removedAt))).orderBy(desc(customerLogos.createdAt)).limit(MAX_SAVED_LOGOS);
  return rows.map(shape);
}

export class LogoError extends Error {}

/** Saves a logo file (already stored, `<uuid>.png`) on the owner's account. One row per file. */
export async function addLogo(tx: Tx, orgId: number, o: LogoOwner, input: { name: string; file: string; addedBy: 'customer' | 'order' | 'staff'; staffId?: number | null; setUp?: boolean }) {
  if (!o.accountId && !o.companyId) throw new LogoError('No account to save the logo on.');
  const name = input.name.trim().slice(0, LOGO_NAME_MAX) || 'Logo';
  const [dup] = await tx.select({ id: customerLogos.id }).from(customerLogos).where(and(mine(o), eq(customerLogos.file, input.file), isNull(customerLogos.removedAt))).limit(1);
  if (dup) return dup.id;
  const [{ n }] = await tx.select({ n: sql<number>`count(*)` }).from(customerLogos).where(and(mine(o), isNull(customerLogos.removedAt)));
  if (Number(n) >= MAX_SAVED_LOGOS) throw new LogoError(`You can save up to ${MAX_SAVED_LOGOS} logos. Remove one first.`);
  const setUp = input.setUp ? { setUpAt: new Date(), setUpBy: input.staffId ?? null } : {};
  const [{ id }] = await tx.insert(customerLogos).values({ organisationId: orgId, accountId: o.companyId ? null : o.accountId, companyId: o.companyId, name, file: input.file, addedBy: input.addedBy, staffId: input.staffId ?? null, ...setUp }).returning();
  return id;
}

/** Removes one of the owner's logos from their list (the file stays, for orders that used it). */
export async function removeLogo(tx: Tx, o: LogoOwner, id: number) {
  await tx.update(customerLogos).set({ removedAt: new Date() }).where(and(mine(o), eq(customerLogos.id, id), isNull(customerLogos.removedAt)));
}

/** Staff: marks a logo set up (digitised) or not. */
export async function setLogoSetUp(tx: Tx, actor: Actor, id: number, on: boolean) {
  requirePermission(actor, 'customisation.update_status');
  await tx.update(customerLogos).set(on ? { setUpAt: new Date(), setUpBy: actor.staffId } : { setUpAt: null, setUpBy: null }).where(eq(customerLogos.id, id));
  await writeAudit(tx, { organisationId: actor.organisationId, action: on ? 'logo.set_up' : 'logo.not_set_up', actorStaffId: actor.staffId, entityType: 'customer_logo', entityId: id });
}

/** Staff: removes a logo from a customer's list. */
export async function staffRemoveLogo(tx: Tx, actor: Actor, id: number) {
  requirePermission(actor, 'customisation.update_status');
  await tx.update(customerLogos).set({ removedAt: new Date() }).where(and(eq(customerLogos.id, id), isNull(customerLogos.removedAt)));
  await writeAudit(tx, { organisationId: actor.organisationId, action: 'logo.removed', actorStaffId: actor.staffId, entityType: 'customer_logo', entityId: id });
}

/** Staff: saves a logo on a customer's account, found by their email or code; usually one already set up. */
export async function staffAddLogo(tx: Tx, actor: Actor, q: string, input: { name: string; file: string; setUp: boolean }) {
  requirePermission(actor, 'customisation.update_status');
  const found = await findOwner(tx, q);
  if (!found) throw new LogoError('No customer with that email or code.');
  const id = await addLogo(tx, actor.organisationId, found.owner, { ...input, addedBy: 'staff', staffId: actor.staffId });
  await writeAudit(tx, { organisationId: actor.organisationId, action: 'logo.added', actorStaffId: actor.staffId, entityType: 'customer_logo', entityId: id, after: { owner: found.label, setUp: input.setUp } });
  return found.label;
}

/** Staff: finds the owner from a customer email or code (an account's, or a company's), or an account's phone
 *  (Han, 9 Dec 2026: the till looks customers up by the phone on the sale). */
export async function findOwner(tx: Tx, q: string): Promise<{ owner: LogoOwner; label: string } | null> {
  const v = q.trim();
  if (!v) return null;
  const [c] = await tx.select({ id: companies.id, name: companies.name, code: companies.code }).from(companies).where(or(eq(companies.code, v.toUpperCase()), eq(companies.email, v.toLowerCase()))).limit(1);
  if (c) return { owner: { accountId: null, companyId: c.id }, label: `${c.name} (${c.code})` };
  const phone = normalisePhone(v);
  const [a] = await tx.select({ id: customerAccounts.id, name: customerAccounts.name, code: customerAccounts.code }).from(customerAccounts)
    .where(or(eq(customerAccounts.code, v.toUpperCase()), eq(customerAccounts.email, v.toLowerCase()), phone ? eq(customerAccounts.phone, phone) : undefined)).limit(1);
  if (!a) return null;
  // A company user's logos belong to the company
  const [cu] = await tx.select({ companyId: companyUsers.companyId, name: companies.name, code: companies.code }).from(companyUsers).innerJoin(companies, eq(companies.id, companyUsers.companyId)).where(eq(companyUsers.accountId, a.id)).limit(1);
  if (cu) return { owner: { accountId: null, companyId: cu.companyId }, label: `${cu.name} (${cu.code})` };
  return { owner: { accountId: a.id, companyId: null }, label: `${a.name} (${a.code})` };
}

export type StaffLogoRow = SavedLogo & { owner: string; ownerHref: string | null };

/** Staff: every saved logo, newest first, with whose it is; `q` filters by logo name or customer. */
export async function allLogos(tx: Tx, q = '', limit = 100): Promise<StaffLogoRow[]> {
  const like = `%${q.trim()}%`;
  const rows = await tx.select({ l: customerLogos, accountName: customerAccounts.name, accountCode: customerAccounts.code, companyName: companies.name, companyCode: companies.code })
    .from(customerLogos)
    .leftJoin(customerAccounts, eq(customerAccounts.id, customerLogos.accountId))
    .leftJoin(companies, eq(companies.id, customerLogos.companyId))
    .where(and(isNull(customerLogos.removedAt), q.trim() ? or(sql`${customerLogos.name} ilike ${like}`, sql`${customerAccounts.name} ilike ${like}`, sql`${customerAccounts.code} ilike ${like}`, sql`${customerAccounts.email} ilike ${like}`, sql`${companies.name} ilike ${like}`, sql`${companies.code} ilike ${like}`) : undefined))
    .orderBy(desc(customerLogos.createdAt)).limit(limit);
  return rows.map((r) => ({
    ...shape(r.l),
    owner: r.l.companyId ? `${r.companyName ?? 'Company'} (${r.companyCode ?? ''})` : `${r.accountName ?? 'Customer'} (${r.accountCode ?? ''})`,
    ownerHref: r.l.companyId ? `/staff/accounts/${r.l.companyId}` : null,
  }));
}
