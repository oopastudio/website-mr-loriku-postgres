// Customer identity (spec section 5): individuals sign in with their email address and a one-time code sent
// to it; business, reseller and school users sign in with email and password. Business
// and reseller applications wait for staff approval. Sessions are a separate realm from staff sessions:
// their own table and cookie, and nothing in the back office reads them.

import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { writeAudit } from '@/lib/audit';
import { randomToken, sha256 } from '@/lib/crypto';
import { currentOrgId, withOrg, type Tx } from '@/lib/db/client';
import { allocate } from '@/lib/numbering';
import { enqueue } from '@/lib/outbox';
import { requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { companies, type Company } from '@/modules/customers/schema';
import { loginAttempts } from '@/modules/identity/schema';
import { hashSecret, passwordProblem, verifySecret } from '@/modules/identity/passwords';
import { companyAddresses, companyUsers, consents, customerAccounts, customerSessions, otpCodes, type CompanyUser, type CustomerAccount } from './schema';

export class PortalError extends Error {
  constructor(message: string, public code = 'invalid') { super(message); }
}
const fail = (m: string, code?: string): never => { throw new PortalError(m, code); };

export const CUSTOMER_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
export const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_LIMITS = { perEmail: 3, perIp: 10, window: '10 minutes', maxAttempts: 5 };
const LOCKOUT = { window: '15 minutes', perAccount: 5, perIp: 30 };
type Ctx = { ip?: string | null; userAgent?: string | null };

/** Timor-Leste numbers: 8 digits starting with 7 (mobile) or 3 (fixed), stored as +670XXXXXXXX. Other countries need the + form. */
export function normalisePhone(input: string): string | null {
  const d = input.replace(/[\s().-]/g, '');
  if (/^\+670[37]\d{6,7}$/.test(d)) return d;
  if (/^(00)?670[37]\d{6,7}$/.test(d)) return `+${d.replace(/^00/, '')}`;
  if (/^[37]\d{6,7}$/.test(d)) return `+670${d}`;
  if (/^\+[1-9]\d{7,14}$/.test(d)) return d;
  return null;
}
const normaliseEmail = (e: string) => e.trim().toLowerCase();
const emailOrFail = (e: string) => { const x = normaliseEmail(e); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x) ? x : fail('Enter an email address like name@example.com.', 'email'); };

async function newSession(tx: Tx, organisationId: number, accountId: number, ctx: Ctx) {
  const token = randomToken();
  await tx.insert(customerSessions).values({ organisationId, accountId, tokenHash: sha256(token), ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null });
  await tx.update(customerAccounts).set({ lastSignInAt: new Date() }).where(eq(customerAccounts.id, accountId));
  return token;
}

// ---- One-time codes ----

/**
 * Creates a code and queues it to the email address. Returns the code only to the caller (tests, and the
 * development screen when no provider is configured); the route never sends it back in production.
 */
export async function requestCode(emailInput: string, ctx: Ctx = {}) {
  const email = emailOrFail(emailInput);
  return withOrg(async (tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(otpCodes).where(and(eq(otpCodes.email, email), sql`${otpCodes.createdAt} > now() - ${OTP_LIMITS.window}::interval`));
    if (n >= OTP_LIMITS.perEmail) fail('Too many codes for this address. Wait 10 minutes and try again.', 'rate_limited');
    if (ctx.ip) {
      const [{ m }] = await tx.select({ m: sql<number>`count(*)::int` }).from(otpCodes).where(and(eq(otpCodes.ip, ctx.ip), sql`${otpCodes.createdAt} > now() - ${OTP_LIMITS.window}::interval`));
      if (m >= OTP_LIMITS.perIp) fail('Too many codes from this connection. Wait 10 minutes and try again.', 'rate_limited');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const organisationId = currentOrgId();
    await tx.insert(otpCodes).values({ organisationId, email, codeHash: sha256(`${email}:${code}`), expiresAt: new Date(Date.now() + OTP_TTL_MS), ip: ctx.ip ?? null });
    await enqueue(tx, organisationId, 'email.send', { to: email, template: 'sign_in_code', params: { code } });
    return { email, code };
  });
}

/** Checks a code; signs in the account for that email address, creating an individual account the first time. */
export async function verifyCode(emailInput: string, code: string, opts: { name?: string; language?: string; emailOptIn?: boolean } = {}, ctx: Ctx = {}) {
  const email = emailOrFail(emailInput);
  return withOrg(async (tx) => {
    const [otp] = await tx.select().from(otpCodes).where(and(eq(otpCodes.email, email), isNull(otpCodes.usedAt), gt(otpCodes.expiresAt, new Date()))).orderBy(sql`${otpCodes.id} desc`).limit(1).for('update');
    if (!otp) return fail('That code has expired. Ask for a new one.', 'expired');
    if (otp.attempts >= OTP_LIMITS.maxAttempts) return fail('Too many wrong codes. Ask for a new one.', 'locked');
    if (otp.codeHash !== sha256(`${email}:${code.trim()}`)) {
      await tx.update(otpCodes).set({ attempts: otp.attempts + 1 }).where(eq(otpCodes.id, otp.id));
      return { ok: false as const };
    }
    await tx.update(otpCodes).set({ usedAt: new Date() }).where(eq(otpCodes.id, otp.id));
    let [acc] = await tx.select().from(customerAccounts).where(eq(customerAccounts.email, email));
    let created = false;
    if (!acc) {
      const { number } = await allocate(tx, otp.organisationId, 'customer');
      [acc] = await tx.insert(customerAccounts).values({ organisationId: otp.organisationId, code: number, type: 'individual', name: opts.name?.trim() || email, email, language: opts.language === 'en' ? 'en' : 'tet', emailOptIn: !!opts.emailOptIn }).returning();
      if (opts.emailOptIn) await tx.insert(consents).values({ organisationId: otp.organisationId, accountId: acc.id, kind: 'email', granted: true, source: 'portal' });
      created = true;
    }
    if (acc.status === 'suspended' || acc.status === 'deleted') return fail('This account is closed. Call or WhatsApp us for help.', 'closed');
    const token = await newSession(tx, otp.organisationId, acc.id, ctx);
    return { ok: true as const, token, account: acc, created };
  });
}

// ---- Email and password (business, reseller, school users) ----

async function tooManyFailures(tx: Tx, email: string, ip?: string | null) {
  const [{ a }] = await tx.select({ a: sql<number>`count(*)::int` }).from(loginAttempts).where(and(eq(loginAttempts.kind, 'customer'), eq(loginAttempts.identifier, email), eq(loginAttempts.success, false), sql`${loginAttempts.createdAt} > now() - ${LOCKOUT.window}::interval`));
  if (a >= LOCKOUT.perAccount) return true;
  if (!ip) return false;
  const [{ b }] = await tx.select({ b: sql<number>`count(*)::int` }).from(loginAttempts).where(and(eq(loginAttempts.kind, 'customer'), eq(loginAttempts.ip, ip), eq(loginAttempts.success, false), sql`${loginAttempts.createdAt} > now() - ${LOCKOUT.window}::interval`));
  return b >= LOCKOUT.perIp;
}

export async function signInWithPassword(emailInput: string, password: string, ctx: Ctx = {}) {
  const email = normaliseEmail(emailInput);
  return withOrg(async (tx) => {
    const organisationId = currentOrgId();
    if (await tooManyFailures(tx, email, ctx.ip)) return { ok: false as const, reason: 'locked' as const };
    const [acc] = await tx.select().from(customerAccounts).where(eq(customerAccounts.email, email));
    const good = !!acc && (await verifySecret(acc.passwordHash, password));
    await tx.insert(loginAttempts).values({ organisationId, kind: 'customer', identifier: email, ip: ctx.ip ?? null, success: good });
    if (!good || !acc) return { ok: false as const, reason: 'invalid' as const };
    if (acc.status === 'pending') return { ok: false as const, reason: 'pending' as const };
    if (acc.status !== 'active') return { ok: false as const, reason: 'closed' as const };
    return { ok: true as const, token: await newSession(tx, organisationId, acc.id, ctx), account: acc };
  });
}

export type Application = { type: 'business' | 'reseller'; companyName: string; taxNumber?: string; contactName: string; email: string; phone: string; password: string; address?: string; expectedVolume?: string; language?: string };

/** A business or reseller applies; the company and its first user (buyer admin) wait for staff approval. */
export async function applyForAccount(input: Application, ctx: Ctx = {}) {
  const email = normaliseEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter an email address like name@example.com.', 'email');
  const phone = normalisePhone(input.phone) ?? fail('Enter a phone number like 7723 4567.', 'phone');
  if (!input.companyName.trim()) fail('Enter the company name.', 'companyName');
  if (!input.contactName.trim()) fail('Enter your name.', 'contactName');
  const weak = passwordProblem(input.password);
  if (weak) fail(weak, 'password');
  const passwordHash = await hashSecret(input.password);
  return withOrg(async (tx) => {
    const organisationId = currentOrgId();
    const [taken] = await tx.select({ id: customerAccounts.id }).from(customerAccounts).where(eq(customerAccounts.email, email));
    if (taken) fail('An account with this email already exists. Sign in instead.', 'email');
    const series = input.type === 'reseller' ? 'reseller_account' : 'business_account';
    const { number: companyCode } = await allocate(tx, organisationId, series);
    const [company] = await tx.insert(companies).values({ organisationId, code: companyCode, name: input.companyName.trim(), type: input.type, status: 'applied', phone, email, address: input.address?.trim() || null, taxNumber: input.taxNumber?.trim() || null, expectedVolume: input.expectedVolume?.trim() || null, language: input.language === 'en' ? 'en' : 'tet' }).returning();
    const { number } = await allocate(tx, organisationId, 'customer');
    const [acc] = await tx.insert(customerAccounts).values({ organisationId, code: number, type: input.type, name: input.contactName.trim(), email, phone: null, passwordHash, status: 'pending', language: company.language }).returning();
    await tx.insert(companyUsers).values({ organisationId, companyId: company.id, accountId: acc.id, role: 'buyer_admin', approvalLimitCents: null });
    if (input.address?.trim()) await tx.insert(companyAddresses).values({ organisationId, companyId: company.id, label: 'Main address', address: input.address.trim(), contactName: input.contactName.trim(), contactPhone: phone });
    await notify(tx, organisationId, await staffWithRoles(tx, ['owner', 'manager']), { type: 'account.applied', title: `${input.type === 'reseller' ? 'Reseller' : 'Business'} application: ${company.name}`, href: `/admin/accounts/${company.id}`, refType: 'company', refId: company.id });
    await writeAudit(tx, { organisationId, action: 'account.apply', entityType: 'company', entityId: company.id, after: { code: companyCode, type: input.type, email }, ip: ctx.ip });
    return { company, account: acc };
  });
}

/** Staff approve or decline an application (account.approve: Owner, Manager). Approval activates its users. */
export async function decideApplication(actor: Actor, companyId: number, decision: 'approve' | 'decline', note?: string) {
  requirePermission(actor, 'account.approve');
  return withOrg(async (tx) => {
    const [c] = await tx.select().from(companies).where(eq(companies.id, companyId)).for('update');
    if (!c) return fail('Account not found.');
    if (c.status !== 'applied') fail(`This account is already ${c.status}.`);
    const status = decision === 'approve' ? 'approved' : 'declined';
    await tx.update(companies).set({ status }).where(eq(companies.id, companyId));
    const users = await tx.select({ id: customerAccounts.id, email: customerAccounts.email, name: customerAccounts.name }).from(companyUsers).innerJoin(customerAccounts, eq(customerAccounts.id, companyUsers.accountId)).where(eq(companyUsers.companyId, companyId));
    for (const u of users) {
      await tx.update(customerAccounts).set({ status: decision === 'approve' ? 'active' : 'suspended' }).where(eq(customerAccounts.id, u.id));
      if (u.email) await enqueue(tx, actor.organisationId, 'email.send', { to: u.email, template: decision === 'approve' ? 'account_approved' : 'account_declined', params: { name: u.name, company: c.name, note: note ?? '' } });
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: `account.${decision}`, actorStaffId: actor.staffId, entityType: 'company', entityId: companyId, before: { status: c.status }, after: { status, note } });
    return status;
  }, actor.organisationId);
}

// ---- Sessions ----

export type CustomerSession = { sessionId: number; account: CustomerAccount; companyUser: CompanyUser | null; company: Company | null };

export async function resolveCustomerSession(token: string | undefined): Promise<CustomerSession | null> {
  if (!token) return null;
  return withOrg(async (tx) => {
    const [s] = await tx.select().from(customerSessions).where(and(eq(customerSessions.tokenHash, sha256(token)), isNull(customerSessions.revokedAt)));
    if (!s || Date.now() - s.lastSeenAt.getTime() > CUSTOMER_SESSION_MS) return null;
    const [account] = await tx.select().from(customerAccounts).where(eq(customerAccounts.id, s.accountId));
    if (!account || account.status !== 'active') return null;
    if (Date.now() - s.lastSeenAt.getTime() > 5 * 60 * 1000) await tx.update(customerSessions).set({ lastSeenAt: new Date() }).where(eq(customerSessions.id, s.id));
    const [cu] = await tx.select().from(companyUsers).where(and(eq(companyUsers.accountId, account.id), eq(companyUsers.active, true))).limit(1);
    const companyId = cu?.companyId ?? account.schoolId;
    const [company] = companyId ? await tx.select().from(companies).where(eq(companies.id, companyId)) : [];
    return { sessionId: s.id, account, companyUser: cu ?? null, company: company ?? null };
  });
}

export async function signOutCustomer(token: string | undefined) {
  if (!token) return;
  await withOrg((tx) => tx.update(customerSessions).set({ revokedAt: new Date() }).where(eq(customerSessions.tokenHash, sha256(token))));
}

/** A parent joins their school's storefront with the school's code. */
export async function joinSchool(accountId: number, code: string) {
  return withOrg(async (tx) => {
    const [school] = await tx.select().from(companies).where(and(eq(companies.type, 'school'), sql`upper(${companies.joinCode}) = ${code.trim().toUpperCase()}`, eq(companies.status, 'approved')));
    if (!school) return fail('No school has that code. Check it with the school.', 'code');
    await tx.update(customerAccounts).set({ schoolId: school.id }).where(eq(customerAccounts.id, accountId));
    return school;
  });
}

/** Company users (buyer admin only): add a buyer or viewer with an approval limit and optional branches. */
export async function setCompanyUser(admin: CustomerSession, input: { email: string; name: string; role: 'buyer_admin' | 'buyer' | 'viewer'; approvalLimitCents: number | null; addressIds?: number[] | null; password?: string; active?: boolean }) {
  if (admin.companyUser?.role !== 'buyer_admin' || !admin.company) fail('Only a buyer admin can manage company users.', 'not_allowed');
  const email = normaliseEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter an email address like name@example.com.', 'email');
  return withOrg(async (tx) => {
    const company = admin.company!;
    let [acc] = await tx.select().from(customerAccounts).where(eq(customerAccounts.email, email));
    if (!acc) {
      if (!input.password) return fail('Set a first password for the new user.', 'password');
      const weak = passwordProblem(input.password);
      if (weak) fail(weak, 'password');
      const { number } = await allocate(tx, company.organisationId, 'customer');
      [acc] = await tx.insert(customerAccounts).values({ organisationId: company.organisationId, code: number, type: company.type, name: input.name.trim() || email, email, passwordHash: await hashSecret(input.password), language: company.language }).returning();
    }
    const values = { role: input.role, approvalLimitCents: input.role === 'buyer' ? input.approvalLimitCents : null, addressIds: input.addressIds?.length ? input.addressIds : null, active: input.active ?? true };
    await tx.insert(companyUsers).values({ organisationId: company.organisationId, companyId: company.id, accountId: acc.id, ...values })
      .onConflictDoUpdate({ target: [companyUsers.organisationId, companyUsers.companyId, companyUsers.accountId], set: values });
    await writeAudit(tx, { organisationId: company.organisationId, action: 'company_user.set', entityType: 'company', entityId: company.id, after: { accountId: acc.id, ...values, by: admin.account.id } });
    return acc;
  });
}

/** Everything held about a customer, for the data export the portal offers (spec section 8 privacy). */
export async function exportCustomerData(accountId: number) {
  return withOrg(async (tx) => {
    const [account] = await tx.select().from(customerAccounts).where(eq(customerAccounts.id, accountId));
    const data: Record<string, unknown> = { account: { ...account, passwordHash: undefined, totpSecret: undefined } };
    data.addresses = await tx.select().from(companyAddresses).where(eq(companyAddresses.accountId, accountId));
    data.consents = await tx.select().from(consents).where(eq(consents.accountId, accountId));
    data.orders = await tx.execute(sql`select number, created_at, status, payment_status, fulfilment_status, total_cents from orders where account_id = ${accountId} order by id`);
    return data;
  });
}

/** Erasure on request: personal details removed; orders and invoices are kept (tax records) without them. */
export async function deleteCustomerAccount(accountId: number, ctx: Ctx = {}) {
  return withOrg(async (tx) => {
    const [a] = await tx.select().from(customerAccounts).where(eq(customerAccounts.id, accountId)).for('update');
    if (!a) return;
    await tx.update(customerAccounts).set({ status: 'deleted', name: 'Deleted customer', phone: null, email: null, passwordHash: null, totpSecret: null, deletedAt: new Date() }).where(eq(customerAccounts.id, accountId));
    await tx.update(customerSessions).set({ revokedAt: new Date() }).where(eq(customerSessions.accountId, accountId));
    await tx.update(companyAddresses).set({ active: false, address: '(removed)', contactName: null, contactPhone: null }).where(eq(companyAddresses.accountId, accountId));
    await tx.execute(sql`update orders set customer_name = null, customer_phone = null, customer_email = null, delivery_address = null where account_id = ${accountId}`);
    await writeAudit(tx, { organisationId: a.organisationId, action: 'customer.erase', entityType: 'customer_account', entityId: accountId, ip: ctx.ip });
  });
}

// ---- Password reset (business, reseller, school users) ----
// A signed link, valid for an hour, that stops working once the password changes (the signature covers
// the current password hash). Nothing to store; the response is the same whether or not the email exists.

const RESET_TTL_MS = 60 * 60 * 1000;
const resetSig = (accountId: number, expires: number, passwordHash: string) =>
  createHmac('sha256', process.env.APP_SECRET ?? '').update(`${accountId}.${expires}.${passwordHash}`).digest('base64url');

export async function requestPasswordReset(emailInput: string) {
  const email = normaliseEmail(emailInput);
  return withOrg(async (tx) => {
    const [acc] = await tx.select().from(customerAccounts).where(eq(customerAccounts.email, email));
    if (!acc?.passwordHash || acc.status === 'deleted') return null;
    const expires = Date.now() + RESET_TTL_MS;
    const token = `${acc.id}.${expires}.${resetSig(acc.id, expires, acc.passwordHash)}`;
    await enqueue(tx, acc.organisationId, 'email.send', { to: email, template: 'password_reset', params: { name: acc.name, link: `/account/reset?token=${token}` } });
    return token;
  });
}

export async function resetPassword(token: string, password: string) {
  const [id, exp, sig] = token.split('.');
  const accountId = Number(id), expires = Number(exp);
  if (!accountId || !expires || !sig || expires < Date.now()) fail('This link has expired. Ask for a new one.', 'expired');
  const weak = passwordProblem(password);
  if (weak) fail(weak, 'password');
  const passwordHash = await hashSecret(password);
  return withOrg(async (tx) => {
    const [acc] = await tx.select().from(customerAccounts).where(eq(customerAccounts.id, accountId)).for('update');
    const want = acc?.passwordHash ? resetSig(accountId, expires, acc.passwordHash) : '';
    if (!acc || want.length !== sig.length || !timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return fail('This link has expired. Ask for a new one.', 'expired');
    await tx.update(customerAccounts).set({ passwordHash }).where(eq(customerAccounts.id, accountId));
    await tx.update(customerSessions).set({ revokedAt: new Date() }).where(and(eq(customerSessions.accountId, accountId), isNull(customerSessions.revokedAt)));
    await writeAudit(tx, { organisationId: acc.organisationId, action: 'customer.password_reset', entityType: 'customer_account', entityId: accountId });
  });
}
