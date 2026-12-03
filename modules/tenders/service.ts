// Tenders, shipments and contract milestones (spec sections 5 and 12). Every tender has a sales officer
// and a backup; its document checklist can pull from the company document library. Daily alerts: deadline
// reminders at 7, 3 and 1 days (and missing documents 3 days out), library documents about to expire,
// late shipments, and milestones falling due.

import { and, asc, eq, inArray, isNotNull, isNull, lte, max, notInArray, sql } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { affectedRows, withOrg, type Tx } from '@/lib/db/client';
import { allocate } from '@/lib/numbering';
import { requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { addDays, diliDay } from '@/modules/platform/fx';
import { settingNumber } from '@/modules/purchasing/service';
import { companyDocuments, contractMilestones, shipmentLines, shipments, tenderDocuments, tenders, type Shipment, type Tender } from './schema';

export class TenderError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new TenderError(m); };
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

export const TENDER_STATUSES = ['open', 'preparing', 'submitted', 'won', 'lost', 'cancelled', 'delivering', 'completed'] as const;
export const SHIPMENT_STATUSES = ['ordered', 'in_production', 'in_transit', 'at_port', 'customs_clearance', 'received', 'delivered_to_client'] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];
export const SHIPMENT_LABELS: Record<ShipmentStatus, string> = { ordered: 'Ordered', in_production: 'In production', in_transit: 'In transit', at_port: 'At port', customs_clearance: 'Customs clearance', received: 'Received', delivered_to_client: 'Delivered to client' };
const TENDER_NEXT: Record<string, string[]> = { open: ['preparing', 'cancelled'], preparing: ['submitted', 'cancelled'], submitted: ['won', 'lost', 'cancelled'], won: ['delivering', 'completed'], delivering: ['completed'], lost: [], cancelled: [], completed: [] };
export const tenderNext = (s: string) => TENDER_NEXT[s] ?? [];

export type TenderInput = { reference: string; title: string; issuerId?: number | null; type?: 'tender' | 'rfq' | 'project'; salesOfficerId: number; backupId?: number | null; deadline: Date; valueCents?: number; bidSecurityCents?: number | null; documents?: { name: string; required?: boolean; libraryDocumentId?: number | null }[] };

/** "-5" was saved as $0 value and −$5.00 bid security (QA loop 2026-12-03, B4-20). */
function checkAmounts(input: { valueCents?: number | null; bidSecurityCents?: number | null }) {
  if ((input.valueCents ?? 0) < 0) fail('The estimated value can’t be negative. Leave it blank if you don’t know it.');
  if ((input.bidSecurityCents ?? 0) < 0) fail('The bid security can’t be negative. Leave it blank if none is asked for.');
}

export async function createTender(actor: Actor, input: TenderInput) {
  requirePermission(actor, 'tender.manage');
  if (!input.reference.trim() || !input.title.trim()) fail('Enter the issuer’s reference and a title.');
  if (!input.salesOfficerId) fail('Choose the sales officer.');
  if (input.backupId && input.backupId === input.salesOfficerId) fail('The backup must be someone else.');
  if (Number.isNaN(input.deadline.getTime())) fail('Enter the submission deadline.');
  checkAmounts(input);
  return withOrg(async (tx) => {
    const { number } = await allocate(tx, actor.organisationId, 'tender');
    const [{ id: tenderId }] = await tx.insert(tenders).values({ organisationId: actor.organisationId, number, reference: input.reference.trim(), title: input.title.trim(), issuerId: input.issuerId ?? null, type: input.type ?? 'tender', salesOfficerId: input.salesOfficerId, backupId: input.backupId ?? null, deadline: input.deadline, valueCents: Math.max(0, input.valueCents ?? 0), bidSecurityCents: input.bidSecurityCents ?? null }).$returningId();
    const [t] = await tx.select().from(tenders).where(eq(tenders.id, tenderId));
    const docs = (input.documents ?? []).filter((d) => d.name.trim());
    if (docs.length) await tx.insert(tenderDocuments).values(docs.map((d, i) => ({ organisationId: actor.organisationId, tenderId: t.id, position: i + 1, name: d.name.trim(), required: d.required ?? true, libraryDocumentId: d.libraryDocumentId ?? null, status: d.libraryDocumentId ? 'ready' : 'missing' })));
    await notify(tx, actor.organisationId, [input.salesOfficerId, ...(input.backupId ? [input.backupId] : [])].filter((id) => id !== actor.staffId), { type: 'tender.assigned', title: `${number}: ${t.title}`, body: `Deadline ${diliDay(t.deadline)}`, href: `/admin/tenders/${t.id}`, refType: 'tender', refId: t.id });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'tender.create', actorStaffId: actor.staffId, entityType: 'tender', entityId: t.id, after: { number, reference: t.reference } });
    return t;
  }, actor.organisationId);
}

export async function updateTender(actor: Actor, id: number, input: Partial<Pick<Tender, 'status' | 'resultNotes' | 'salesOfficerId' | 'backupId' | 'valueCents' | 'bidSecurityCents' | 'bidSecurityReturnedOn' | 'guaranteeExpiresOn'>> & { deadline?: Date }) {
  requirePermission(actor, 'tender.manage');
  checkAmounts(input); // (QA loop 2026-12-03, B4-20)
  return withOrg(async (tx) => {
    const [t] = await tx.select().from(tenders).where(eq(tenders.id, id)).for('update');
    if (!t) return fail('Tender not found.');
    if (input.status && input.status !== t.status) {
      if (!tenderNext(t.status).includes(input.status)) fail(`A tender that is ${t.status} can’t become ${input.status}.`);
      if (input.status === 'submitted') {
        const missing = await tx.select({ name: tenderDocuments.name }).from(tenderDocuments).where(and(eq(tenderDocuments.tenderId, id), eq(tenderDocuments.required, true), notInArray(tenderDocuments.status, ['ready', 'submitted'])));
        if (missing.length) fail(`Still missing: ${missing.map((m) => m.name).join(', ')}.`);
        await tx.update(tenderDocuments).set({ status: 'submitted', submittedAt: new Date() }).where(eq(tenderDocuments.tenderId, id));
      }
      if (['won', 'lost'].includes(input.status) && !input.resultNotes?.trim() && !t.resultNotes) fail('Add a note on the result.');
    }
    if (input.backupId && input.backupId === (input.salesOfficerId ?? t.salesOfficerId)) fail('The backup must be someone else.');
    await tx.update(tenders).set(input).where(eq(tenders.id, id));
    const [u] = await tx.select().from(tenders).where(eq(tenders.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'tender.update', actorStaffId: actor.staffId, entityType: 'tender', entityId: id, before: { status: t.status }, after: input });
    return u;
  }, actor.organisationId);
}

export async function setTenderDocument(actor: Actor, tenderId: number, input: { id?: number; name: string; required?: boolean; status?: 'missing' | 'in_progress' | 'ready'; responsibleId?: number | null; file?: string | null; libraryDocumentId?: number | null }) {
  requirePermission(actor, 'tender.manage');
  if (!input.name.trim()) fail('Name the document.');
  return withOrg(async (tx) => {
    const [t] = await tx.select({ id: tenders.id }).from(tenders).where(eq(tenders.id, tenderId));
    if (!t) return fail('Tender not found.');
    // A document with a file or a library copy is ready unless someone says it is still being worked on
    const attached = !!(input.libraryDocumentId || input.file);
    const status = attached ? (input.status === 'in_progress' ? 'in_progress' : 'ready') : input.status ?? 'missing';
    const values = { name: input.name.trim(), required: input.required ?? true, status, responsibleId: input.responsibleId ?? null, file: input.file ?? null, libraryDocumentId: input.libraryDocumentId ?? null };
    let d;
    if (input.id) {
      const where = and(eq(tenderDocuments.id, input.id), eq(tenderDocuments.tenderId, tenderId));
      await tx.update(tenderDocuments).set(values).where(where);
      [d] = await tx.select().from(tenderDocuments).where(where);
      if (!d) return fail('Document not found.');
    } else {
      const [{ pos }] = await tx.select({ pos: max(tenderDocuments.position) }).from(tenderDocuments).where(eq(tenderDocuments.tenderId, tenderId));
      const [{ id }] = await tx.insert(tenderDocuments).values({ organisationId: actor.organisationId, tenderId, position: (pos ?? 0) + 1, ...values }).$returningId();
      [d] = await tx.select().from(tenderDocuments).where(eq(tenderDocuments.id, id));
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'tender.document', actorStaffId: actor.staffId, entityType: 'tender', entityId: tenderId, after: { documentId: d.id, ...values } });
    return d;
  }, actor.organisationId);
}

export async function saveLibraryDocument(actor: Actor, input: { id?: number; name: string; file?: string | null; expiresOn?: string | null }) {
  requirePermission(actor, 'tender.manage');
  if (!input.name.trim()) fail('Name the document.');
  if (input.expiresOn && !isDay(input.expiresOn)) fail('Enter the expiry date.');
  return withOrg(async (tx) => {
    const values = { name: input.name.trim(), file: input.file ?? null, expiresOn: input.expiresOn || null, warnedAt: null };
    let id = input.id;
    if (id) await tx.update(companyDocuments).set(values).where(eq(companyDocuments.id, id));
    else [{ id }] = await tx.insert(companyDocuments).values({ organisationId: actor.organisationId, ...values }).$returningId();
    const [d] = await tx.select().from(companyDocuments).where(eq(companyDocuments.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'company_document.save', actorStaffId: actor.staffId, entityType: 'company_document', entityId: d.id, after: values });
    return d;
  }, actor.organisationId);
}

export async function addMilestone(actor: Actor, tenderId: number, input: { kind: 'delivery' | 'invoice'; description: string; dueOn: string; amountCents?: number | null }) {
  requirePermission(actor, 'tender.manage');
  if (!input.description.trim() || !isDay(input.dueOn)) fail('Describe the milestone and give its due date.');
  return withOrg(async (tx) => {
    const [t] = await tx.select().from(tenders).where(eq(tenders.id, tenderId));
    if (!t || !['won', 'delivering'].includes(t.status)) return fail('Milestones are for won tenders.');
    const [{ id }] = await tx.insert(contractMilestones).values({ organisationId: actor.organisationId, tenderId, kind: input.kind, description: input.description.trim(), dueOn: input.dueOn, amountCents: input.amountCents ?? null }).$returningId();
    const [m] = await tx.select().from(contractMilestones).where(eq(contractMilestones.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'tender.milestone_add', actorStaffId: actor.staffId, entityType: 'tender', entityId: tenderId, after: { milestoneId: m.id, ...input } });
    return m;
  }, actor.organisationId);
}

/** A docket or invoice meets a milestone. */
export async function completeMilestone(actor: Actor, milestoneId: number, link: { docketId?: number | null; invoiceId?: number | null }) {
  requirePermission(actor, 'tender.manage');
  return withOrg(async (tx) => {
    const done = affectedRows(await tx.update(contractMilestones).set({ doneOn: diliDay(), docketId: link.docketId ?? null, invoiceId: link.invoiceId ?? null }).where(and(eq(contractMilestones.id, milestoneId), isNull(contractMilestones.doneOn))));
    if (!done) fail('That milestone is already done.');
    const [m] = await tx.select().from(contractMilestones).where(eq(contractMilestones.id, milestoneId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'milestone.complete', actorStaffId: actor.staffId, entityType: 'tender', entityId: m.tenderId, after: { milestone: m.id, ...link } });
    return m;
  }, actor.organisationId);
}

// ---- Shipments ----

export type ShipmentInput = { tenderId?: number | null; poId?: number | null; supplierId?: number | null; origin?: string | null; method?: 'sea' | 'air' | 'courier'; carrier?: string | null; reference?: string | null; container?: string | null; eta?: string | null; lines?: { poLineId?: number | null; variantId?: number | null; description?: string; quantity: number }[] };

export async function createShipment(actor: Actor, input: ShipmentInput) {
  requirePermission(actor, 'shipment.manage');
  if (input.eta && !isDay(input.eta)) fail('Enter the expected arrival date.');
  return withOrg(async (tx) => {
    const { number } = await allocate(tx, actor.organisationId, 'shipment');
    const [{ id: shipmentId }] = await tx.insert(shipments).values({ organisationId: actor.organisationId, number, tenderId: input.tenderId ?? null, poId: input.poId ?? null, supplierId: input.supplierId ?? null, origin: input.origin?.toUpperCase().slice(0, 2) || null, method: input.method ?? 'sea', carrier: input.carrier?.trim() || null, reference: input.reference?.trim() || null, container: input.container?.trim() || null, eta: input.eta || null, dates: { ordered: diliDay() } }).$returningId();
    const [s] = await tx.select().from(shipments).where(eq(shipments.id, shipmentId));
    const lines = (input.lines ?? []).filter((l) => l.quantity > 0);
    if (lines.length) await tx.insert(shipmentLines).values(lines.map((l) => ({ organisationId: actor.organisationId, shipmentId: s.id, poLineId: l.poLineId ?? null, variantId: l.variantId ?? null, description: l.description?.trim() || null, quantity: l.quantity })));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'shipment.create', actorStaffId: actor.staffId, entityType: 'shipment', entityId: s.id, after: { number } });
    return s;
  }, actor.organisationId);
}

/** Moves a shipment to a milestone (forward only), records the date, and optionally a new ETA with the reason. */
export async function advanceShipment(actor: Actor, id: number, input: { status?: ShipmentStatus; on?: string; eta?: string | null; delayNote?: string; document?: { kind: string; file: string } }) {
  requirePermission(actor, 'shipment.manage');
  return withOrg(async (tx) => {
    const [s] = await tx.select().from(shipments).where(eq(shipments.id, id)).for('update');
    if (!s) return fail('Shipment not found.');
    const set: Partial<Shipment> = {};
    if (input.status && input.status !== s.status) {
      if (SHIPMENT_STATUSES.indexOf(input.status) < SHIPMENT_STATUSES.indexOf(s.status as ShipmentStatus)) fail('A shipment moves forward only.');
      const on = input.on ?? diliDay();
      if (!isDay(on)) fail('Enter the date.');
      set.status = input.status;
      set.dates = { ...s.dates, [input.status]: on };
    }
    if (input.eta !== undefined && input.eta !== s.eta) {
      if (input.eta && !isDay(input.eta)) fail('Enter the expected arrival date.');
      if (s.eta && input.eta && input.eta > s.eta && !input.delayNote?.trim()) fail('Say why the arrival date moved.');
      set.eta = input.eta;
      set.overdueNotifiedOn = null;
    }
    if (input.delayNote?.trim()) set.delayNote = input.delayNote.trim();
    if (input.document) set.documents = [...s.documents, input.document];
    await tx.update(shipments).set(set).where(eq(shipments.id, id));
    const [u] = await tx.select().from(shipments).where(eq(shipments.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'shipment.update', actorStaffId: actor.staffId, entityType: 'shipment', entityId: id, before: { status: s.status, eta: s.eta }, after: set });
    return u;
  }, actor.organisationId);
}

// ---- Daily alerts ----

/** Runs once a day (the job runner): reminders and warnings. Each one is sent once. */
export async function runTenderAlerts(tx: Tx, organisationId: number, now = new Date()) {
  const today = diliDay(now);
  let sent = 0;
  const managers = await staffWithRoles(tx, ['owner', 'manager']);
  // Deadlines: 7, 3 and 1 days before; missing documents 3 days before
  const open = await tx.select().from(tenders).where(inArray(tenders.status, ['open', 'preparing']));
  for (const t of open) {
    const days = Math.ceil((t.deadline.getTime() - now.getTime()) / 86_400_000);
    const who = [t.salesOfficerId, ...(t.backupId ? [t.backupId] : [])];
    const mark: string[] = [];
    for (const k of [7, 3, 1]) if (days <= k && days >= 0 && !t.remindersSent.includes(`${k}d`)) mark.push(`${k}d`);
    if (mark.length) {
      await notify(tx, organisationId, who, { type: 'tender.deadline', title: `${t.number} is due in ${days} day${days === 1 ? '' : 's'}`, body: t.title, href: `/admin/tenders/${t.id}`, refType: 'tender', refId: t.id });
      sent++;
    }
    if (days <= 3 && days >= 0 && !t.remindersSent.includes('missing')) {
      const missing = await tx.select({ name: tenderDocuments.name }).from(tenderDocuments).where(and(eq(tenderDocuments.tenderId, t.id), eq(tenderDocuments.required, true), eq(tenderDocuments.status, 'missing')));
      if (missing.length) {
        await notify(tx, organisationId, [...new Set([...who, ...managers])], { type: 'tender.missing_documents', title: `${t.number}: ${missing.length} document${missing.length === 1 ? '' : 's'} still missing`, body: missing.map((m) => m.name).join(', '), href: `/admin/tenders/${t.id}`, refType: 'tender', refId: t.id });
        mark.push('missing');
        sent++;
      }
    }
    if (mark.length) await tx.update(tenders).set({ remindersSent: [...t.remindersSent, ...mark] }).where(eq(tenders.id, t.id));
  }
  // Library documents expiring
  const warnDays = await settingNumber(tx, 'document_expiry_warning_days', 30);
  const expiring = await tx.select().from(companyDocuments).where(and(isNotNull(companyDocuments.expiresOn), lte(companyDocuments.expiresOn, addDays(today, warnDays)), isNull(companyDocuments.warnedAt)));
  for (const d of expiring) {
    await notify(tx, organisationId, managers, { type: 'document.expiring', title: `${d.name} ${d.expiresOn! < today ? 'has expired' : `expires on ${d.expiresOn}`}`, href: `/admin/tenders/library`, refType: 'company_document', refId: d.id });
    await tx.update(companyDocuments).set({ warnedAt: now }).where(eq(companyDocuments.id, d.id));
    sent++;
  }
  // Late shipments: past their ETA by the set days, not yet received, once per ETA
  const lateDays = await settingNumber(tx, 'shipment_overdue_days', 3);
  const late = await tx.select().from(shipments).where(and(notInArray(shipments.status, ['received', 'delivered_to_client']), isNotNull(shipments.eta), lte(shipments.eta, addDays(today, -lateDays)), isNull(shipments.overdueNotifiedOn)));
  const logistics = await staffWithRoles(tx, ['owner', 'manager', 'logistics']);
  for (const s of late) {
    await notify(tx, organisationId, logistics, { type: 'shipment.late', title: `${s.number} is late: it was due ${s.eta}`, href: `/admin/shipments/${s.id}`, refType: 'shipment', refId: s.id });
    await tx.update(shipments).set({ overdueNotifiedOn: today }).where(eq(shipments.id, s.id));
    sent++;
  }
  // Milestones due within 3 days, and guarantees expiring within 30
  const due = await tx.select({ m: contractMilestones, t: tenders }).from(contractMilestones).innerJoin(tenders, eq(tenders.id, contractMilestones.tenderId))
    .where(and(isNull(contractMilestones.doneOn), eq(contractMilestones.dueOn, addDays(today, 3)))).orderBy(asc(contractMilestones.dueOn));
  for (const { m, t } of due) {
    await notify(tx, organisationId, [t.salesOfficerId, ...(t.backupId ? [t.backupId] : [])], { type: 'milestone.due', title: `${t.number}: ${m.description} due ${m.dueOn}`, href: `/admin/tenders/${t.id}`, refType: 'tender', refId: t.id });
    sent++;
  }
  const guarantees = await tx.select().from(tenders).where(and(isNotNull(tenders.guaranteeExpiresOn), eq(tenders.guaranteeExpiresOn, addDays(today, 30))));
  for (const t of guarantees) {
    await notify(tx, organisationId, managers, { type: 'tender.guarantee', title: `${t.number}: performance guarantee expires ${t.guaranteeExpiresOn}`, href: `/admin/tenders/${t.id}`, refType: 'tender', refId: t.id });
    sent++;
  }
  return sent;
}

/** For the tender list: tenders with their document progress. */
export async function tenderList(tx: Tx) {
  return tx.select({ t: tenders, docs: sql<number>`(select count(*) from tender_documents d where d.tender_id = ${tenders.id})`.mapWith(Number), ready: sql<number>`(select count(*) from tender_documents d where d.tender_id = ${tenders.id} and d.status in ('ready','submitted'))`.mapWith(Number) })
    .from(tenders).orderBy(asc(tenders.deadline));
}
