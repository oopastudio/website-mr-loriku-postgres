// Approval requests and notifications (spec section 4, brief A4.4). A request stands in for an action the
// requester's role may only do with approval. An approval is single-use, tied to one reference and amount,
// and expires 30 minutes after the decision or when the shift ends. Nobody approves their own request.

import { and, desc, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { affectedRows, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { allocate } from '@/lib/numbering';
import { enqueue } from '@/lib/outbox';
import { decide, PermissionDenied, type Actor } from '@/lib/permissions';
import { cell, effectOf, type Permission } from '@/lib/permissions/matrix';
import { roles, staff, staffRoles } from '@/modules/identity/schema';
import { settings } from '@/modules/platform/schema';
import { approvalRequests, notifications, type ApprovalRequest } from './schema';

export class ApprovalError extends Error {
  readonly status: number = 400;
}

export const APPROVAL_TTL_MS = 30 * 60 * 1000;

export const TYPES = {
  discount: { permission: 'discount.apply', label: 'Discount' },
  custom_item: { permission: 'sale.custom_item', label: 'Custom item or price override' },
  void: { permission: 'sale.void', label: 'Void a sale' },
  cash_movement: { permission: 'cash.session.adjust', label: 'Cash in or out' },
  stock_adjust: { permission: 'stock.adjust', label: 'Stock adjustment' },
  export: { permission: 'data.export', label: 'Large data export' },
  deposit_change: { permission: 'deposit.change', label: 'Deposit change' },
  return: { permission: 'return.create', label: 'Return or exchange' },
} as const satisfies Record<string, { permission: Permission; label: string }>;
export type ApprovalType = keyof typeof TYPES;

export const REASONS: Record<ApprovalType, string[]> = {
  discount: ['Loyal customer', 'Bulk purchase', 'Damaged packaging', 'Price match', 'Staff purchase', 'Free-text items to check', 'Other'], // the last but one for quotes with only free-text items (QA loop 2026-12-03, L1 O-12)
  custom_item: ['Item not in system', 'Special price agreed', 'Price error on label', 'Other'],
  void: ['Wrong items', 'Customer changed mind', 'Payment problem', 'Duplicate sale', 'Other'],
  cash_movement: ['Change float top-up', 'Banking', 'Petty cash purchase', 'Other'],
  stock_adjust: ['Count was wrong', 'Damaged', 'Lost or stolen', 'Other'],
  export: ['Month-end close', 'Auditor request', 'Tax return', 'Other'],
  deposit_change: ['Regular customer', 'School or government order', 'Paid in person', 'Other'],
  return: ['Wrong size', 'Faulty', 'Wrong item', 'Changed mind', 'Warranty', 'Other'], // same words as a return line's reasons (QA loop 2026-12-03, L1 T-20)
};

// ---- Notifications ----

export type NotifyInput = { type: string; title: string; body?: string; href?: string; refType?: string; refId?: string | number };

export async function notify(tx: Tx, organisationId: number, staffIds: number[], n: NotifyInput) {
  const ids = [...new Set(staffIds)];
  if (!ids.length) return;
  await tx.insert(notifications).values(ids.map((recipientStaffId) => ({
    organisationId, recipientStaffId, type: n.type, title: n.title, body: n.body ?? null, href: n.href ?? null, refType: n.refType ?? null, refId: n.refId == null ? null : String(n.refId),
  })));
}

/** Active staff holding any of the roles (at the location, or at every location). */
export async function staffWithRoles(tx: Tx, roleKeys: string[], locationId?: number | null): Promise<number[]> {
  const rows = await tx.selectDistinct({ id: staff.id }).from(staff).innerJoin(staffRoles, eq(staffRoles.staffId, staff.id)).innerJoin(roles, eq(roles.id, staffRoles.roleId))
    .where(and(eq(staff.status, 'active'), inArray(roles.key, roleKeys), locationId ? sql`(${staffRoles.locationId} is null or ${staffRoles.locationId} = ${locationId})` : undefined));
  return rows.map((r) => r.id);
}

export async function unreadCount(staffId: number, organisationId: number) {
  const [r] = await withOrg((tx) => tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(notifications).where(and(eq(notifications.recipientStaffId, staffId), isNull(notifications.readAt))), organisationId);
  return r.n;
}

export async function markRead(actor: Actor, ids: number[] | 'all') {
  await withOrg((tx) => tx.update(notifications).set({ readAt: new Date() })
    .where(and(eq(notifications.recipientStaffId, actor.staffId), isNull(notifications.readAt), ids === 'all' ? undefined : inArray(notifications.id, ids.length ? ids : [0]))), actor.organisationId);
}

// ---- Requests ----

export type RequestInput = {
  type: ApprovalType;
  refType: string;
  refId: string;
  amountCents?: number | null;
  details: Record<string, unknown>;
  reason: string;
  note?: string;
  locationId?: number | null;
  tillId?: number | null;
  cashSessionId?: number | null;
  clientId?: string | null;
};

/** Creates a pending request (idempotent on clientId) and notifies every Manager and the Owner. */
export async function requestApproval(tx: Tx, actor: Actor, input: RequestInput): Promise<ApprovalRequest> {
  const permission = TYPES[input.type].permission;
  const d = decide(actor, permission, { locationId: input.locationId });
  if (d.outcome === 'deny') throw new PermissionDenied(permission);
  if (!REASONS[input.type].includes(input.reason)) throw new ApprovalError('Choose a reason from the list.');
  if (input.clientId) {
    const [existing] = await tx.select().from(approvalRequests).where(eq(approvalRequests.clientId, input.clientId));
    // A replay of the same request returns it; the same id for another amount, action or sale is a new request
    // and must not come back as the old (perhaps approved, perhaps rejected) one (QA loop 2026-12-03, L1 T-1, T-6)
    if (existing) {
      if (existing.type !== input.type || existing.refType !== input.refType || existing.refId !== input.refId || (existing.amountCents ?? null) !== (input.amountCents ?? null)) {
        throw new ApprovalError('That request was already sent for a different amount. Ask again.');
      }
      return existing;
    }
  }
  const { number } = await allocate(tx, actor.organisationId, 'approval');
  const [{ id: newId }] = await tx.insert(approvalRequests).values({
    organisationId: actor.organisationId, number, clientId: input.clientId ?? null, type: input.type, permission, requestedBy: actor.staffId,
    locationId: input.locationId ?? null, tillId: input.tillId ?? null, cashSessionId: input.cashSessionId ?? null, refType: input.refType, refId: input.refId,
    amountCents: input.amountCents ?? null, details: input.details, reason: input.reason, note: input.note?.trim() || null,
  }).$returningId();
  const [req] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, newId));
  const approvers = (await staffWithRoles(tx, approverRoles(permission), input.locationId)).filter((id) => id !== actor.staffId);
  await notify(tx, actor.organisationId, approvers, {
    type: 'approval.requested', title: `${TYPES[input.type].label} request ${number}`,
    body: `${actor.name}: ${input.reason}${input.amountCents ? ` · $${(input.amountCents / 100).toFixed(2)}` : ''}`, href: `/admin/approvals/${req.id}`, refType: 'approval', refId: req.id,
  });
  await writeAudit(tx, { organisationId: actor.organisationId, action: 'approval.request', actorStaffId: actor.staffId, locationId: input.locationId, entityType: 'approval', entityId: req.id, after: { number, type: input.type, amountCents: input.amountCents, reason: input.reason } });
  return req;
}

/** Who decides a request: the roles that hold its permission outright. A limited grant (the Accountant's export
 *  up to a row limit) lets someone act within it, not approve others beyond it. */
export const approverRoles = (permission: Permission) => (['owner', 'manager'] as const).filter((r) => { const c = cell(r, permission); return !!c && effectOf(c) === 'allow'; });
export const canDecide = (actor: Actor, permission: Permission, locationId?: number | null) => decide(actor, permission, { locationId }).outcome === 'allow';

/** The requests waiting on this person: for permissions they hold outright, and not their own. */
export function decidable(actor: Actor) {
  const perms = [...new Set(Object.values(TYPES).map((t) => t.permission))].filter((p) => decide(actor, p as Permission).outcome === 'allow');
  return perms.length ? and(inArray(approvalRequests.permission, perms), ne(approvalRequests.requestedBy, actor.staffId))! : sql`false`;
}

/** The largest purchase order (USD cents) this person can approve: all for the Owner, up to the limit for a Manager. */
export async function poApprovalLimit(tx: Tx, actor: Actor) {
  const d = decide(actor, 'po.approve');
  if (d.outcome === 'allow') return Number.MAX_SAFE_INTEGER;
  if (d.outcome !== 'limited') return null;
  const key = String((d.rule as { maxUsdCentsSetting?: string }).maxUsdCentsSetting ?? 'po_manager_approval_limit_cents');
  const [r] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  return Number(r?.value ?? 50000);
}

export type Decision = { decision: 'approve' | 'reject'; approvedAmountCents?: number | null; note?: string };

/** A Manager or Owner decides. "Approve with changes" is an approval with a lower amount. */
export async function decideRequest(tx: Tx, approver: Actor, id: number, d: Decision, opts: { onTill?: boolean } = {}): Promise<ApprovalRequest> {
  const [req] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)).for('update');
  if (!req) throw new ApprovalError('Request not found.');
  if (req.requestedBy === approver.staffId) throw new PermissionDenied(req.permission as Permission);
  if (decide(approver, req.permission as Permission, { locationId: req.locationId }).outcome !== 'allow') throw new PermissionDenied(req.permission as Permission);
  if (req.status !== 'pending') throw new ApprovalError(`This request is already ${req.status.replace(/_/g, ' ')}.`);
  if (d.decision === 'reject' && !d.note?.trim()) throw new ApprovalError('Give a reason for rejecting.');
  let status: ApprovalRequest['status'] = d.decision === 'approve' ? 'approved' : 'rejected';
  let approved = req.amountCents;
  if (d.decision === 'approve' && d.approvedAmountCents != null && req.amountCents != null && d.approvedAmountCents !== req.amountCents) {
    if (d.approvedAmountCents < 0 || d.approvedAmountCents > req.amountCents) throw new ApprovalError('An approved amount can only be lower than the amount asked for.');
    status = 'approved_with_changes';
    approved = d.approvedAmountCents;
  }
  const now = new Date();
  await tx.update(approvalRequests).set({
    status, decidedBy: approver.staffId, decisionNote: d.note?.trim() || null, decidedAt: now, decidedOnTill: !!opts.onTill,
    approvedAmountCents: d.decision === 'approve' ? approved : null, expiresAt: d.decision === 'approve' ? new Date(now.getTime() + APPROVAL_TTL_MS) : null,
  }).where(eq(approvalRequests.id, id));
  const [updated] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id));
  await notify(tx, approver.organisationId, [req.requestedBy], {
    type: `approval.${d.decision === 'approve' ? 'approved' : 'rejected'}`, title: `${req.number} ${status.replace(/_/g, ' ')}`,
    body: d.note?.trim() || (status === 'approved_with_changes' ? `Approved for $${((approved ?? 0) / 100).toFixed(2)}` : undefined), refType: 'approval', refId: req.id,
  });
  await writeAudit(tx, { organisationId: approver.organisationId, action: `approval.${d.decision}`, actorStaffId: req.requestedBy, approverStaffId: approver.staffId, locationId: req.locationId, entityType: 'approval', entityId: req.id, before: { status: req.status }, after: { status, approvedAmountCents: approved, onTill: !!opts.onTill, note: d.note } });
  return updated;
}

export async function cancelRequest(tx: Tx, actor: Actor, id: number) {
  const [req] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)).for('update');
  if (!req || req.requestedBy !== actor.staffId) throw new ApprovalError('Request not found.');
  if (!['pending', 'approved', 'approved_with_changes'].includes(req.status)) return req;
  await tx.update(approvalRequests).set({ status: 'cancelled' }).where(eq(approvalRequests.id, id));
  const [u] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id));
  await writeAudit(tx, { organisationId: actor.organisationId, action: 'approval.cancel', actorStaffId: actor.staffId, entityType: 'approval', entityId: id });
  return u;
}

/**
 * Uses an approval for the action it was granted for. Single use: it must be approved, unexpired, for
 * this reference, used by the requester, and the amount used can't exceed the amount approved.
 */
export async function consumeApproval(tx: Tx, organisationId: number, id: number, use: { type: ApprovalType; refType: string; refId: string; amountCents?: number | null; staffId: number }): Promise<ApprovalRequest> {
  const [req] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)).for('update');
  const fail = (m: string) => { throw new ApprovalError(m); };
  if (!req) return fail('Approval not found.');
  if (req.type !== use.type) fail('That approval is for a different action.');
  if (req.refType !== use.refType || req.refId !== use.refId) fail('That approval belongs to a different sale.');
  if (req.requestedBy !== use.staffId) fail('Only the person who asked can use this approval.');
  if (req.status === 'completed') fail('That approval was already used.');
  if (req.status !== 'approved' && req.status !== 'approved_with_changes') fail(`That approval is ${req.status.replace(/_/g, ' ')}.`);
  if (req.expiresAt && req.expiresAt.getTime() < Date.now()) {
    await tx.update(approvalRequests).set({ status: 'expired' }).where(eq(approvalRequests.id, id));
    fail('That approval expired. Ask again.');
  }
  if (use.amountCents != null && req.approvedAmountCents != null && use.amountCents > req.approvedAmountCents) fail(`Only $${(req.approvedAmountCents / 100).toFixed(2)} was approved.`);
  await tx.update(approvalRequests).set({ status: 'completed', completedAt: new Date() }).where(eq(approvalRequests.id, id));
  const [u] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id));
  await writeAudit(tx, { organisationId, action: 'approval.complete', actorStaffId: use.staffId, approverStaffId: req.decidedBy, locationId: req.locationId, entityType: 'approval', entityId: id, after: { refType: use.refType, refId: use.refId, amountCents: use.amountCents } });
  return u;
}

/**
 * Recorded when a Manager or Owner approved on an offline till with their PIN (spec section 12): the request
 * is created already approved and completed, and audited as an on-till approval.
 */
export async function recordOfflineApproval(tx: Tx, requester: Actor, approver: Actor, input: RequestInput & { decidedAt: Date }) {
  const req = await requestApproval(tx, requester, input);
  if (req.status !== 'pending') return req;
  await decideRequest(tx, approver, req.id, { decision: 'approve', note: 'Approved on the till while offline' }, { onTill: true });
  await tx.update(approvalRequests).set({ decidedAt: input.decidedAt }).where(eq(approvalRequests.id, req.id));
  return consumeApproval(tx, requester.organisationId, req.id, { type: input.type, refType: input.refType, refId: input.refId, amountCents: input.amountCents, staffId: requester.staffId });
}

/** At the end of a shift, approvals tied to it that weren't used expire. */
export async function expireForSession(tx: Tx, cashSessionId: number) {
  await tx.update(approvalRequests).set({ status: 'expired' }).where(and(eq(approvalRequests.cashSessionId, cashSessionId), inArray(approvalRequests.status, ['pending', 'approved', 'approved_with_changes'])));
}

/** Worker job: expire unused approvals; escalate requests nobody answered to the Owner (in-app and by email). */
export async function sweepApprovals(organisationId: number) {
  return withOrg(async (tx) => {
    const expired = affectedRows(await tx.update(approvalRequests).set({ status: 'expired' })
      .where(and(inArray(approvalRequests.status, ['approved', 'approved_with_changes']), lt(approvalRequests.expiresAt, new Date()))));
    const staleBefore = new Date(Date.now() - 12 * 3600_000);
    await tx.update(approvalRequests).set({ status: 'expired' }).where(and(eq(approvalRequests.status, 'pending'), lt(approvalRequests.createdAt, staleBefore)));

    const [setting] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'approval_escalation_minutes'));
    const minutes = Number(setting?.value ?? 10);
    const due = await tx.select().from(approvalRequests)
      .where(and(eq(approvalRequests.status, 'pending'), isNull(approvalRequests.escalatedAt), lt(approvalRequests.createdAt, new Date(Date.now() - minutes * 60_000))));
    const owners = await staffWithRoles(tx, ['owner']);
    for (const r of due) {
      await tx.update(approvalRequests).set({ escalatedAt: new Date() }).where(eq(approvalRequests.id, r.id));
      await notify(tx, organisationId, owners.filter((o) => o !== r.requestedBy), { type: 'approval.escalated', title: `${r.number} waiting over ${minutes} minutes`, href: `/admin/approvals/${r.id}`, refType: 'approval', refId: r.id });
      await enqueue(tx, organisationId, 'email.send', { to: 'owner', template: 'approval_waiting', params: { number: r.number, minutes } });
    }
    return { expired, escalated: due.length };
  }, organisationId);
}

export async function recentRequestsBy(tx: Tx, staffId: number, exceptId: number) {
  return tx.select().from(approvalRequests).where(and(eq(approvalRequests.requestedBy, staffId), ne(approvalRequests.id, exceptId))).orderBy(desc(approvalRequests.id)).limit(8);
}
