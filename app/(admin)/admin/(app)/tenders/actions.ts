'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { addMilestone, completeMilestone, createTender, saveLibraryDocument, setTenderDocument, TenderError, updateTender } from '@/modules/tenders/service';
import { moneyCents } from '@/lib/money-input';

// Server actions for tenders, their document checklists and milestones, and the company document
// library. The module re-checks tender.manage and writes the audit row; errors come back as ?error=.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (minor units). */
const cents = (f: FormData, k: string) => moneyCents(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
const optCents = (f: FormData, k: string) => (str(f, k) ? cents(f, k) : null);
/** A datetime-local value is Dili time (UTC+9, no daylight saving). */
const diliTime = (v: string) => new Date(v ? `${v.length === 16 ? `${v}:00` : v}+09:00` : 'invalid');
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;
const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);

async function run(path: string, ok: string, fn: () => Promise<unknown>, next?: (r: unknown) => string): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ? next(r) : path, { ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof TenderError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

const tender = (id: number) => `/admin/tenders/${id}`;
const badAmount = (path: string, ...v: (number | null)[]) => { if (v.some((x) => x != null && Number.isNaN(x))) redirect(back(path, { error: 'Enter amounts as numbers, like 1250.00.' })); };

export async function createTenderAction(f: FormData) {
  const { actor } = await requireStaff();
  const value = optCents(f, 'value');
  const security = optCents(f, 'bidSecurity');
  badAmount('/admin/tenders/new', value, security);
  const library = f.getAll('libraryDocumentId').map(Number).filter(Boolean);
  const documents = [
    ...lines(str(f, 'required')).map((name) => ({ name, required: true })),
    ...lines(str(f, 'optional')).map((name) => ({ name, required: false })),
    ...library.map((libraryDocumentId) => ({ name: str(f, `libraryName_${libraryDocumentId}`), required: true, libraryDocumentId })),
  ];
  const type = str(f, 'type');
  await run('/admin/tenders/new', 'Tender added. The sales officer and backup have been told.', () => createTender(actor, {
    reference: str(f, 'reference'), title: str(f, 'title'), issuerId: int(f, 'issuerId') || null,
    type: type === 'rfq' || type === 'project' ? type : 'tender',
    salesOfficerId: int(f, 'salesOfficerId'), backupId: int(f, 'backupId') || null, deadline: diliTime(str(f, 'deadline')),
    valueCents: value ?? 0, bidSecurityCents: security, documents,
  }), (r) => tender((r as { id: number }).id));
}

export async function updateTenderAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'tenderId');
  const value = optCents(f, 'value');
  const security = optCents(f, 'bidSecurity');
  badAmount(tender(id), value, security);
  const deadline = diliTime(str(f, 'deadline'));
  if (Number.isNaN(deadline.getTime())) redirect(back(tender(id), { error: 'Enter the submission deadline.' }));
  await run(tender(id), 'Saved.', () => updateTender(actor, id, {
    salesOfficerId: int(f, 'salesOfficerId'), backupId: int(f, 'backupId') || null, deadline,
    valueCents: value ?? 0, bidSecurityCents: security,
    bidSecurityReturnedOn: str(f, 'bidSecurityReturnedOn') || null, guaranteeExpiresOn: str(f, 'guaranteeExpiresOn') || null,
  }));
}

export async function tenderStatusAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'tenderId');
  const notes = str(f, 'resultNotes');
  await run(tender(id), 'Status changed.', () => updateTender(actor, id, { status: str(f, 'status'), ...(notes ? { resultNotes: notes } : {}) }));
}

export async function setTenderDocumentAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'tenderId');
  const status = str(f, 'status');
  await run(tender(id), int(f, 'id') ? 'Document saved.' : 'Document added.', () => setTenderDocument(actor, id, {
    id: int(f, 'id') || undefined, name: str(f, 'name'), required: f.get('required') === 'on',
    status: status === 'missing' || status === 'in_progress' || status === 'ready' ? status : undefined,
    responsibleId: int(f, 'responsibleId') || null, file: str(f, 'file') || null, libraryDocumentId: int(f, 'libraryDocumentId') || null,
  }));
}

export async function addMilestoneAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'tenderId');
  const amount = optCents(f, 'amount');
  badAmount(tender(id), amount);
  await run(tender(id), 'Milestone added.', () => addMilestone(actor, id, { kind: str(f, 'kind') === 'invoice' ? 'invoice' : 'delivery', description: str(f, 'description'), dueOn: str(f, 'dueOn'), amountCents: amount }));
}

export async function completeMilestoneAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'tenderId');
  await run(tender(id), 'Milestone done.', () => completeMilestone(actor, int(f, 'milestoneId'), { docketId: int(f, 'docketId') || null, invoiceId: int(f, 'invoiceId') || null }));
}

export async function saveLibraryDocumentAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/tenders/library', int(f, 'id') ? 'Document saved.' : 'Document added.', () => saveLibraryDocument(actor, { id: int(f, 'id') || undefined, name: str(f, 'name'), file: str(f, 'file') || null, expiresOn: str(f, 'expiresOn') || null }));
}
