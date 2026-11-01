import 'server-only';
import type { Tx } from '../db/client';
import { auditEvents } from './schema';

// Audit log writer (spec section 4). Call it inside the same transaction as the change, so an audit row
// exists exactly when the change committed. Rows can't be edited or deleted (database trigger + grants).

export type AuditInput = {
  organisationId: number;
  action: string; // area.verb, e.g. auth.sign_in, staff.create, role.assign, device.revoke
  actorStaffId?: number | null;
  approverStaffId?: number | null;
  locationId?: number | null;
  entityType?: string | null;
  entityId?: string | number | null;
  before?: unknown;
  after?: unknown;
  deviceId?: number | null;
  ip?: string | null;
};

export async function writeAudit(tx: Tx, e: AuditInput): Promise<void> {
  await tx.insert(auditEvents).values({
    organisationId: e.organisationId,
    action: e.action,
    actorStaffId: e.actorStaffId ?? null,
    approverStaffId: e.approverStaffId ?? null,
    locationId: e.locationId ?? null,
    entityType: e.entityType ?? null,
    entityId: e.entityId == null ? null : String(e.entityId),
    before: e.before === undefined ? null : redact(e.before),
    after: e.after === undefined ? null : redact(e.after),
    deviceId: e.deviceId ?? null,
    ip: e.ip ?? null,
  });
}

/** Never write secrets into the audit log. */
function redact(v: unknown): unknown {
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(redact);
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = /password|secret|pin|token|hash/i.test(k) ? '[redacted]' : redact(val);
  }
  return out;
}
