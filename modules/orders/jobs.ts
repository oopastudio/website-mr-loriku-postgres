// Customisation jobs (spec section 12 "Customisation"): embroidery and printing. A logo job
// waits for artwork, then a proof goes to the customer as a link by email and must be approved before it is
// scheduled. Names-only jobs start approved. Status changes are customisation.update_status
// (Owner, Manager, Logistics). Job cost = machine time × hourly rate + materials.

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { randomToken, sha256 } from '@/lib/crypto';
import { serviceVariants } from '@/lib/embroidery';
import { withOrg, type Tx } from '@/lib/db/client';
import { enqueue } from '@/lib/outbox';
import { can, PermissionDenied, requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { settingNumber } from '@/modules/purchasing/service';
import { diliDay } from '@/modules/platform/fx';
import { orderLines, orders } from '@/modules/sales/schema';
import { customisationJobs, type CustomisationJob } from './schema';

export class JobError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new JobError(m); };

export const JOB_STATUSES = ['awaiting_artwork', 'proof_sent', 'approved', 'scheduled', 'in_production', 'quality_check', 'done', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_LABELS: Record<JobStatus, string> = { awaiting_artwork: 'Waiting for artwork', proof_sent: 'Proof sent', approved: 'Approved', scheduled: 'Scheduled', in_production: 'In production', quality_check: 'Quality check', done: 'Done', cancelled: 'Cancelled' };

/** Where a job may go from each status (staff moves; the proof link handles proof_sent → approved). */
const NEXT: Record<JobStatus, JobStatus[]> = {
  awaiting_artwork: ['cancelled'],
  proof_sent: ['awaiting_artwork', 'cancelled'],
  approved: ['scheduled', 'awaiting_artwork', 'cancelled'], // back to artwork when the customer sends a logo (29 Nov test, R2-M10)
  scheduled: ['in_production', 'approved', 'cancelled'],
  in_production: ['quality_check'],
  quality_check: ['done', 'in_production'],
  done: [],
  cancelled: [],
};
export const nextStatuses = (s: string) => NEXT[s as JobStatus] ?? [];

/** Where a new job starts (29 Nov test, R2-M10): a logo or artwork job waits for the artwork and a proof the
 *  customer approves; a names-only job (the names are the artwork) starts approved. */
export const PROOF_STATUSES: readonly JobStatus[] = ['awaiting_artwork', 'proof_sent', 'approved'];
export function initialJobStatus(job: { names: boolean; artwork?: boolean }): JobStatus {
  return job.artwork || !job.names ? 'awaiting_artwork' : 'approved';
}

export const jobCost = (j: Pick<CustomisationJob, 'machineMinutes' | 'materialsCents'>, hourlyRateCents: number) => Math.round((j.machineMinutes * hourlyRateCents) / 60) + j.materialsCents;

/** What an embroidery job's artwork says for a logo that isn't a file yet. */
export const LOGO_TO_FOLLOW = 'Customer will send the logo';
export const LOGO_ON_FILE = 'Logo on file from an earlier order';

/** A proof or artwork is a link: a web address, or a path on this site such as an uploaded logo. A proof is
 *  shown to the customer, so only https:// or a path on this site: never http://, and never //host or /\host,
 *  which a browser opens on another site (QA loop 2026-12-03, O2-1). */
export const isLink = (v: string) => /^(https:\/\/\S+|\/[^/\\\s]\S*)$/.test(v.trim());

/** A line of artwork that points at a file: a web address or a path on this site (QA loop 2026-12-03, O2-2). */
const ARTWORK_LINK = /(^|\s)(https?:\/\/\S+|\/[^/\\\s]\S*)/;

/** How many logos a job has: its embroidery logo lines, one per logo (QA loop 2026-12-03, O2-2). */
export async function jobLogoCount(tx: Tx, jobId: number) {
  const logo = serviceVariants().logo;
  if (!logo.size) return 0;
  const rows = await tx.select({ variantId: orderLines.variantId }).from(orderLines).where(eq(orderLines.jobId, jobId));
  return rows.filter((r) => r.variantId != null && logo.has(r.variantId)).length;
}

/** Artwork arrives, then the proof goes out; returns the approval link path. */
export async function sendProof(actor: Actor, jobId: number, input: { artwork?: string; proof: string; placement?: string; colours?: string; stitchCount?: number | null }) {
  requirePermission(actor, 'customisation.update_status');
  if (!input.proof.trim()) fail('Attach the proof.');
  // The customer approves what the link shows, so it has to be a link; and not while a logo is still to come (QA loop 2026-12-03, L1 O-3)
  // Says what a link on this site looks like, so "//host" being refused makes sense (QA loop 2026-12-03, SO3-10)
  if (!isLink(input.proof)) fail('Enter the proof as a link: a full one starting with https://, or a file on this site starting with a single /, so the customer can open it.');
  // The columns hold 100 and 200 characters: say so instead of a server error (QA loop 2026-12-03, W5-4)
  if ((input.placement?.trim().length ?? 0) > 100) fail('Placement can be up to 100 characters. Shorten it and send the proof again.');
  if ((input.colours?.trim().length ?? 0) > 200) fail('Colours can be up to 200 characters. Shorten them and send the proof again.');
  return withOrg(async (tx) => {
    const [j] = await tx.select().from(customisationJobs).where(eq(customisationJobs.id, jobId)).for('update');
    // An approved job that isn't scheduled yet can still get a proof, e.g. when the customer adds a logo (29 Nov test, R2-M10)
    if (!j || !PROOF_STATUSES.includes(j.status as JobStatus)) return fail('A proof can be sent only before the job is scheduled.');
    const artwork = input.artwork?.trim() || j.artwork || '';
    if (artwork.includes(LOGO_TO_FOLLOW)) fail('The customer’s logo hasn’t arrived yet. Replace “Customer will send the logo” in Artwork with a link to their file, then send the proof.');
    // Every logo on the job needs its file: count the job's logo lines (one per logo) against the artwork lines that
    // hold a link, so deleting or rewording the placeholder doesn't get round it (QA loop 2026-12-03, O2-2)
    const logos = await jobLogoCount(tx, j.id);
    // The same link twice counts once, and a "Logo on file" line is named as the one to replace (QA loop 2026-12-03, SO3-10)
    const linked = new Set(artwork.split('\n').map((l) => l.match(ARTWORK_LINK)?.[2]).filter((l): l is string => !!l)).size;
    if (linked < logos && artwork.includes(LOGO_ON_FILE)) fail(`Replace “${LOGO_ON_FILE}” in Artwork with a link to that logo’s file, then send the proof.`);
    if (linked < logos) fail(logos === 1 ? 'Add a link to the customer’s logo file in Artwork, then send the proof.' : `This job has ${logos} logos but Artwork links to ${linked} different files. Add a link to each logo’s file, one per line, then send the proof.`);
    const token = randomToken();
    await tx.update(customisationJobs).set({ status: 'proof_sent', artwork: input.artwork?.trim() || j.artwork, proof: input.proof.trim(), placement: input.placement?.trim() || j.placement, colours: input.colours?.trim() || j.colours, stitchCount: input.stitchCount ?? j.stitchCount, proofToken: sha256(token), proofDecision: null, proofDecidedAt: null }).where(eq(customisationJobs.id, j.id));
    const [o] = await tx.select({ email: orders.customerEmail, number: orders.number }).from(orders).where(eq(orders.id, j.orderId));
    const path = `/proof/${token}`;
    if (o.email) await enqueue(tx, actor.organisationId, 'email.send', { to: o.email, template: 'proof_ready', params: { job: j.number, order: o.number, link: path } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'job.proof_sent', actorStaffId: actor.staffId, entityType: 'job', entityId: j.id });
    return { path };
  }, actor.organisationId);
}

export async function jobByProofToken(token: string) {
  return withOrg(async (tx) => {
    const [j] = await tx.select().from(customisationJobs).where(eq(customisationJobs.proofToken, sha256(token)));
    if (!j) return null;
    const [o] = await tx.select({ number: orders.number }).from(orders).where(eq(orders.id, j.orderId));
    // The items the proof is for, shown to the customer (QA loop 2026-12-03, S2-6)
    const items = await tx.select({ title: orderLines.title, quantity: orderLines.quantity, service: orderLines.service }).from(orderLines).where(eq(orderLines.jobId, j.id)).orderBy(asc(orderLines.position));
    return { job: j, orderNumber: o.number, open: j.status === 'proof_sent', items };
  });
}

/** The customer approves the proof (the job can be scheduled) or asks for changes (back to artwork). */
export async function decideProof(token: string, decision: 'approved' | 'rejected', note?: string) {
  if (decision === 'rejected' && !note?.trim()) fail('Tell us what to change.');
  return withOrg(async (tx) => {
    const [j] = await tx.select().from(customisationJobs).where(eq(customisationJobs.proofToken, sha256(token))).for('update');
    if (!j) return fail('This proof has already been answered.');
    // A double tap on Approve: the first one answered it the same way, so the second is not an error (QA loop 2026-12-03, L1 O-11)
    if (j.status !== 'proof_sent' && j.proofDecision === decision) return;
    if (j.status !== 'proof_sent') return fail('This proof has already been answered.');
    await tx.update(customisationJobs).set({ status: decision === 'approved' ? 'approved' : 'awaiting_artwork', proofDecision: decision, proofDecidedAt: new Date(), proofNote: note?.trim() || null }).where(eq(customisationJobs.id, j.id));
    await notify(tx, j.organisationId, await staffWithRoles(tx, ['manager', 'logistics']), { type: 'job.proof', title: `${j.number}: proof ${decision === 'approved' ? 'approved' : 'needs changes'}`, body: note, href: `/staff/customisation`, refType: 'job', refId: j.id });
    await writeAudit(tx, { organisationId: j.organisationId, action: `job.proof_${decision}`, entityType: 'job', entityId: j.id, after: { note } });
  });
}

export type JobUpdate = { status?: JobStatus; machine?: string | null; operatorId?: number | null; scheduledOn?: string | null; dueOn?: string | null; machineMinutes?: number; materialsCents?: number };

/** Moves a job along the board and records machine, operator, schedule and cost inputs. */
export async function updateJob(actor: Actor, jobId: number, input: JobUpdate) {
  requirePermission(actor, 'customisation.update_status');
  return withOrg(async (tx) => {
    const [j] = await tx.select().from(customisationJobs).where(eq(customisationJobs.id, jobId)).for('update');
    if (!j) return fail('Job not found.');
    if (input.status && input.status !== j.status && !nextStatuses(j.status).includes(input.status)) fail(`A job that is ${JOB_LABELS[j.status as JobStatus].toLowerCase()} can’t go to ${JOB_LABELS[input.status].toLowerCase()}.`);
    if (input.status === 'scheduled' && !(input.scheduledOn ?? j.scheduledOn)) fail('Choose the day it is scheduled for.');
    // A new schedule day is today or later (QA loop 2026-12-03, L1 O-15); an old one can stay as it is
    if (input.scheduledOn && input.scheduledOn !== j.scheduledOn && input.scheduledOn < diliDay()) fail('Choose today or a later day to schedule the job.');
    if ((input.machineMinutes ?? 0) < 0 || (input.materialsCents ?? 0) < 0) fail('Time and materials can’t be negative.');
    // The operator is someone who runs the board, checked here and not only in the form's list (QA loop 2026-12-03, O2-9)
    if (input.operatorId != null && input.operatorId !== j.operatorId && !(await staffWithRoles(tx, ['owner', 'manager', 'logistics'])).includes(input.operatorId)) fail('Choose an operator from the list: an active Owner, Manager or Logistics staff member.');
    // Materials are a cost: only a role with cost.edit may change them (29 Nov test, M8)
    if (input.materialsCents !== undefined && input.materialsCents !== j.materialsCents && !can(actor, 'cost.edit')) throw new PermissionDenied('cost.edit');
    const set: Partial<CustomisationJob> = {};
    for (const k of ['status', 'machine', 'operatorId', 'scheduledOn', 'dueOn', 'machineMinutes', 'materialsCents'] as const) if (input[k] !== undefined) (set as Record<string, unknown>)[k] = input[k];
    if (input.status === 'done') set.doneAt = new Date();
    if (Object.keys(set).length) await tx.update(customisationJobs).set(set).where(eq(customisationJobs.id, j.id));
    const [u] = await tx.select().from(customisationJobs).where(eq(customisationJobs.id, j.id));
    if (input.status === 'done') {
      const [o] = await tx.select().from(orders).where(eq(orders.id, j.orderId));
      const open = await tx.select({ id: customisationJobs.id }).from(customisationJobs).where(and(eq(customisationJobs.orderId, o.id), inArray(customisationJobs.status, JOB_STATUSES.filter((s) => s !== 'done' && s !== 'cancelled'))));
      if (!open.length) await notify(tx, actor.organisationId, await staffWithRoles(tx, ['manager', 'logistics'], o.locationId), { type: 'job.done', title: `${o.number}: customisation finished, ready to pack`, href: `/staff/orders/${o.id}`, refType: 'order', refId: o.id });
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'job.update', actorStaffId: actor.staffId, entityType: 'job', entityId: j.id, before: { status: j.status }, after: set });
    return u;
  }, actor.organisationId);
}

/** The board: every job not done or cancelled (plus the last week's finished ones), with its order and names. */
export async function jobBoard(tx: Tx) {
  const jobs = await tx.select({ j: customisationJobs, number: orders.number, customer: orders.customerName }).from(customisationJobs).innerJoin(orders, eq(orders.id, customisationJobs.orderId))
    .orderBy(sql`${customisationJobs.dueOn} asc nulls first`, asc(customisationJobs.id)); // jobs with no due date first, as before
  const ids = jobs.map((x) => x.j.id);
  const lines = ids.length ? await tx.select({ jobId: orderLines.jobId, title: orderLines.title, quantity: orderLines.quantity, names: orderLines.names }).from(orderLines).where(inArray(orderLines.jobId, ids)) : [];
  const rate = await settingNumber(tx, 'machine_hourly_rate_cents', 1500);
  const weekAgo = Date.now() - 7 * 86_400_000;
  return jobs.filter((x) => !['done', 'cancelled'].includes(x.j.status) || (x.j.doneAt && x.j.doneAt.getTime() > weekAgo))
    .map((x) => ({ ...x, lines: lines.filter((l) => l.jobId === x.j.id), costCents: jobCost(x.j, rate) }));
}
