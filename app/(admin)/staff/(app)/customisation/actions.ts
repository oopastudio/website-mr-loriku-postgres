'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { JOB_STATUSES, JobError, sendProof, updateJob, type JobStatus } from '@/modules/orders/jobs';
import { moneyCents } from '@/lib/money-input';

// Server actions for the customisation board. The module re-checks customisation.update_status and
// writes the audit row; errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (minor units). */
const cents = (f: FormData, k: string) => moneyCents(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string | ((r: unknown) => string), fn: () => Promise<unknown>, extra?: (r: unknown) => Record<string, string>): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(path, { ok: typeof ok === 'function' ? ok(r) : ok, ...(extra ? extra(r) : {}) });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof JobError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

const job = (id: number) => `/staff/customisation/${id}`;

export async function moveJobAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'jobId');
  const status = str(f, 'status') as JobStatus;
  if (!JOB_STATUSES.includes(status)) redirect(back(job(id), { error: 'Choose where the job goes next.' }));
  await run(job(id), 'Job moved.', () => updateJob(actor, id, { status, ...(str(f, 'scheduledOn') ? { scheduledOn: str(f, 'scheduledOn') } : {}) }));
}

export async function saveJobAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'jobId');
  // The materials field is only on the form for roles that can edit costs (29 Nov test, M8)
  const materials = f.has('materials') ? cents(f, 'materials') : undefined;
  if (Number.isNaN(materials)) redirect(back(job(id), { error: 'Enter the materials cost as an amount, like 4.50.' }));
  await run(job(id), 'Saved.', () => updateJob(actor, id, {
    machine: str(f, 'machine') || null,
    operatorId: int(f, 'operatorId') || null,
    scheduledOn: str(f, 'scheduledOn') || null,
    dueOn: str(f, 'dueOn') || null,
    machineMinutes: int(f, 'machineMinutes'),
    materialsCents: materials,
  }));
}

export async function sendProofAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'jobId');
  const stitches = str(f, 'stitchCount');
  // Only the hash of the link's token is stored, so the link is shown once. It goes to the page in a short-lived
  // cookie, not the URL, so the token stays out of the browser history (QA loop 2026-12-03, L1 O-31; as quotes do).
  await run(job(id), 'Proof sent. The customer gets the link by email if the order has an email address.', async () => {
    const r = await sendProof(actor, id, {
      artwork: str(f, 'artwork') || undefined,
      proof: str(f, 'proof'),
      placement: str(f, 'placement') || undefined,
      colours: str(f, 'colours') || undefined,
      stitchCount: stitches ? int(f, 'stitchCount') : null,
    });
    (await cookies()).set(proofCookie(id), r.path, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: job(id), maxAge: 300 });
    return r;
  });
}

const proofCookie = (id: number) => `proof_link_${id}`; // read by customisation/[id]/page.tsx
