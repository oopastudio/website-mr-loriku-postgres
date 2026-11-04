// Export controls (spec section 12): accounting and finance exports need data.export (Owner; Accountant
// up to export_row_limit rows, above it with an approved request). Every export is audit-logged with its
// row count and range.

import { and, desc, eq, inArray } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import type { Tx } from '@/lib/db/client';
import { decide, PermissionDenied, type Actor } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { consumeApproval } from '@/modules/approvals/service';
import { settingNumber } from '@/modules/purchasing/service';

export class ExportNeedsApproval extends Error {
  constructor(public rows: number, public limit: number) {
    super(`This export has ${rows.toLocaleString()} rows, above the ${limit.toLocaleString()} you can export without approval.`);
  }
}

/** What an export of `rows` rows needs from this person: nothing, or an approval. */
export async function exportCheck(tx: Tx, actor: Actor, rows: number) {
  const d = decide(actor, 'data.export');
  if (d.outcome === 'deny') return { allowed: false, needsApproval: false, limit: 0 };
  if (d.outcome === 'allow') return { allowed: true, needsApproval: false, limit: Infinity };
  const limit = await settingNumber(tx, 'export_row_limit', 5000);
  return { allowed: true, needsApproval: rows > limit, limit };
}

/** The approved, unused export request this person has for this export, if any. */
export async function exportApproval(tx: Tx, actor: Actor, refId: string) {
  const [r] = await tx.select().from(approvalRequests)
    .where(and(eq(approvalRequests.type, 'export'), eq(approvalRequests.refType, 'export'), eq(approvalRequests.refId, refId), eq(approvalRequests.requestedBy, actor.staffId), inArray(approvalRequests.status, ['pending', 'approved', 'approved_with_changes'])))
    .orderBy(desc(approvalRequests.id)).limit(1);
  return r ?? null;
}

/**
 * Checks and logs an export inside the caller's transaction. `refId` names what is exported
 * (e.g. "journal:2026-10-01:2026-10-31"); an approval for it is used up here.
 */
export async function authoriseExport(tx: Tx, actor: Actor, input: { refId: string; rows: number; approvalId?: number | null; range?: Record<string, unknown> }) {
  const check = await exportCheck(tx, actor, input.rows);
  if (!check.allowed) throw new PermissionDenied('data.export');
  let approval: number | null = null;
  if (check.needsApproval) {
    if (!input.approvalId) throw new ExportNeedsApproval(input.rows, check.limit);
    approval = (await consumeApproval(tx, actor.organisationId, input.approvalId, { type: 'export', refType: 'export', refId: input.refId, staffId: actor.staffId })).id;
  }
  await writeAudit(tx, { organisationId: actor.organisationId, action: 'data.export', actorStaffId: actor.staffId, entityType: 'export', entityId: input.refId, after: { rows: input.rows, approval, ...input.range } });
}
