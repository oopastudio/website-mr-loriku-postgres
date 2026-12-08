// Changes to a customer's details (Han, 3 Dec 2026): customers can't edit their name, phone, email, company
// details or addresses themselves. They send a change request with a reason; the Owner and Managers get a
// notification with every detail and a link to the account, and make the change by hand in admin. No new table:
// the request lives in the notifications and the audit log. Rate-limited, and idempotent on the form's key.

import { and, eq, gt, sql } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { auditEvents } from '@/lib/audit/schema';
import { withOrg, type Tx } from '@/lib/db/client';
import { idempotent } from '@/lib/idempotency';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { PortalError, type CustomerSession } from './auth';

// (Han, 3 Dec 2026: what a customer can ask to change)
export const CHANGE_FIELDS = {
  name: 'Name',
  phone: 'Phone',
  email: 'Email',
  company: 'Company details',
  address_add: 'Add an address',
  address_change: 'Change an address',
  address_remove: 'Remove an address',
} as const;
export type ChangeField = keyof typeof CHANGE_FIELDS;

const LIMIT = { perAccount: 5, windowMs: 24 * 60 * 60_000 }; // (Han, 3 Dec 2026: rate-limited)
export const CHANGE_SENT = 'Request sent. We’ll email you when it’s done.';

const fail = (m: string): never => { throw new PortalError(m); };

export type ChangeRequest = { field: string; value: string; reason: string };

/** Sends a change request to the Owner and Managers (Han, 3 Dec 2026). `key` stops a double submit sending two. */
export async function requestDetailsChange(s: CustomerSession, input: ChangeRequest, opts: { key?: string } = {}) {
  const field = input.field as ChangeField;
  if (!(field in CHANGE_FIELDS)) fail('Choose what you want to change.');
  const value = input.value.trim();
  const reason = input.reason.trim();
  if (!value) fail(field === 'address_remove' ? 'Say which address to remove.' : 'Enter the new details.');
  if (!reason) fail('Tell us why you want the change.');
  if (value.length > 1000 || reason.length > 1000) fail('Keep each box under 1,000 characters.');
  const a = s.account;
  const orgId = a.organisationId;
  const request = { field, value, reason, account: a.id };
  const run = async (tx: Tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(auditEvents)
      .where(and(eq(auditEvents.action, 'account.change_request'), eq(auditEvents.entityType, 'customer_account'), eq(auditEvents.entityId, String(a.id)), gt(auditEvents.createdAt, new Date(Date.now() - LIMIT.windowMs))));
    if (n >= LIMIT.perAccount) fail('You’ve sent several requests today. We’ll deal with those first; WhatsApp us if it’s urgent.');
    const company = s.companyUser && s.company ? s.company : null;
    const who = company ? `${company.name} (${company.code}), ${a.name}` : `${a.name} (${a.code})`;
    const now = [
      `Now: name ${a.name}`, a.phone && `phone ${a.phone}`, a.email && `email ${a.email}`,
    ].filter(Boolean).join(', ');
    await notify(tx, orgId, await staffWithRoles(tx, ['owner', 'manager']), {
      type: 'account.change_request',
      title: `${who} asks to change: ${CHANGE_FIELDS[field]}`.slice(0, 200),
      body: [`New: ${value}`, `Reason: ${reason}`, now, `Account ${a.code}`, 'Make the change in admin, then email the customer.'].join(' · '),
      // Company accounts have an admin page; an individual's account is found by its code (Han, 3 Dec 2026)
      href: company ? `/staff/accounts/${company.id}` : '/staff/accounts',
      refType: company ? 'company' : 'customer_account', refId: company ? company.id : a.id,
    });
    await writeAudit(tx, { organisationId: orgId, action: 'account.change_request', entityType: 'customer_account', entityId: a.id, after: { field, value, reason, company: company?.code ?? null } });
    return { message: CHANGE_SENT };
  };
  // The idempotency key and the request are stored with the write, in the same transaction (Han, 3 Dec 2026)
  return withOrg(async (tx) => (opts.key ? (await idempotent(tx, orgId, 'account.change_request', opts.key, request, () => run(tx))).result : run(tx)), orgId);
}
