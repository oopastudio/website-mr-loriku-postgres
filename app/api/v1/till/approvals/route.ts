import { and, inArray } from 'drizzle-orm';
import { cashSessions } from '@/modules/sales/schema';
import { z } from 'zod';
import { withOrg } from '@/lib/db/client';
import { decide, PermissionDenied } from '@/lib/permissions';
import { checkStaffToken } from '@/modules/sales/staff-token';
import { approvalRequests } from '@/modules/approvals/schema';
import { ApprovalError, decideRequest, requestApproval, TYPES } from '@/modules/approvals/service';
import { pinLookup, verifySecret } from '@/modules/identity/passwords';
import { loadActor } from '@/modules/identity/service';
import { staff } from '@/modules/identity/schema';
import { eq } from 'drizzle-orm';
import { json, tillFromRequest } from '../auth';
import { jsonBody } from '@/lib/strip-nul';

// Approval requests from the till (online). GET ?ids=1,2 polls their status.
const Ask = z.object({
  action: z.literal('request'), staffId: z.number().int(), staffToken: z.string().max(200).optional(), type: z.enum(Object.keys(TYPES) as [keyof typeof TYPES]), refType: z.string().max(30), refId: z.string().max(60),
  amountCents: z.number().int().min(0).nullable(), details: z.record(z.string(), z.unknown()), reason: z.string().max(60), note: z.string().max(500).optional(), clientId: z.string().max(60),
  sessionId: z.string().max(60).optional(), // the till's cash session: approvals expire when it closes
});
const OnTill = z.object({ action: z.literal('decide_on_till'), approvalId: z.number().int(), pin: z.string(), decision: z.enum(['approve', 'reject']), approvedAmountCents: z.number().int().min(0).optional(), note: z.string().max(500).optional() });

export async function GET(req: Request) {
  const ctx = await tillFromRequest(req);
  if (ctx instanceof Response) return ctx;
  const ids = (new URL(req.url).searchParams.get('ids') ?? '').split(',').map(Number).filter(Number.isSafeInteger).slice(0, 50);
  const rows = ids.length ? await withOrg((tx) => tx.select().from(approvalRequests).where(inArray(approvalRequests.id, ids)), ctx.organisationId) : [];
  return json({ approvals: rows.filter((r) => r.tillId === ctx.till.id).map((r) => ({ id: r.id, number: r.number, status: r.status, approvedAmountCents: r.approvedAmountCents, decisionNote: r.decisionNote, expiresAt: r.expiresAt })) });
}

export async function POST(req: Request) {
  const ctx = await tillFromRequest(req);
  if (ctx instanceof Response) return ctx;
  const body = await jsonBody(req).catch(() => null);
  try {
    const ask = Ask.safeParse(body);
    if (ask.success) {
      const a = ask.data;
      // The requester is whoever unlocked this till online with their PIN, not just an id (29 Nov test, R2-H7)
      if (!a.staffToken || checkStaffToken(ctx, a.staffId, a.staffToken, new Date()) !== 'ok') throw new ApprovalError('Lock the till and enter your PIN again, then ask.');
      const r = await withOrg(async (tx) => {
        const [s] = await tx.select().from(staff).where(eq(staff.id, a.staffId));
        if (!s || s.status !== 'active') throw new ApprovalError('Unknown staff member.');
        const actor = await loadActor(tx, s);
        // Someone who may do this outright doesn't ask for it (29 Nov test, round-1 Low)
        if (decide(actor, TYPES[a.type].permission, { locationId: ctx.till.locationId }).outcome === 'allow') throw new ApprovalError('You can do this yourself; it doesn’t need an approval.');
        const [session] = a.sessionId ? await tx.select({ id: cashSessions.id }).from(cashSessions).where(and(eq(cashSessions.clientId, a.sessionId), eq(cashSessions.tillId, ctx.till.id))) : [];
        return requestApproval(tx, actor, { type: a.type, refType: a.refType, refId: a.refId, amountCents: a.amountCents, details: a.details, reason: a.reason, note: a.note, locationId: ctx.till.locationId, tillId: ctx.till.id, cashSessionId: session?.id ?? null, clientId: a.clientId });
      }, ctx.organisationId);
      // The amounts come back too, so the till never takes an old request as approval for a new amount (QA loop 2026-12-03, L1 T-1)
      return json({ id: r.id, number: r.number, status: r.status, amountCents: r.amountCents, approvedAmountCents: r.approvedAmountCents, decisionNote: r.decisionNote, expiresAt: r.expiresAt });
    }
    const on = OnTill.safeParse(body);
    if (on.success) {
      // A Manager or Owner standing at the till approves with their PIN; still recorded as an approval
      const d = on.data;
      const r = await withOrg(async (tx) => {
        const [s] = /^\d{4}$/.test(d.pin) ? await tx.select().from(staff).where(eq(staff.pinLookup, pinLookup(d.pin, ctx.organisationId))) : [];
        if (!s || s.status !== 'active' || !(await verifySecret(s.pinHash, d.pin))) throw new ApprovalError('That PIN didn’t match a Manager or the Owner.');
        const approver = await loadActor(tx, s);
        // Say why the asker's own PIN doesn't work (QA loop 2026-12-03, L1 T-22)
        const [own] = await tx.select({ by: approvalRequests.requestedBy }).from(approvalRequests).where(eq(approvalRequests.id, d.approvalId));
        if (own?.by === s.id) throw new ApprovalError('Nobody approves their own request. A Manager or the Owner enters their PIN.');
        return decideRequest(tx, approver, d.approvalId, { decision: d.decision, approvedAmountCents: d.approvedAmountCents, note: d.note }, { onTill: true });
      }, ctx.organisationId);
      return json({ id: r.id, status: r.status, amountCents: r.amountCents, approvedAmountCents: r.approvedAmountCents, expiresAt: r.expiresAt });
    }
    return json({ error: 'Invalid request' }, 400);
  } catch (e) {
    if (e instanceof PermissionDenied) return json({ error: 'That person can’t approve this.' }, 403);
    if (e instanceof ApprovalError) return json({ error: e.message }, 400);
    throw e;
  }
}
