import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { companies } from '@/modules/customers/schema';
import { staff } from '@/modules/identity/schema';
import { companyDocuments } from '@/modules/tenders/schema';

export const TENDER_LABELS: Record<string, string> = { open: 'Open', preparing: 'Preparing', submitted: 'Submitted', won: 'Won', lost: 'Lost', cancelled: 'Cancelled', delivering: 'Delivering', completed: 'Completed' };
export const TENDER_PILL: Record<string, string> = { open: 'lim', preparing: 'warn', submitted: 'lim', won: 'ok', lost: 'bad', cancelled: '', delivering: 'warn', completed: 'ok' };
export const TYPE_LABELS: Record<string, string> = { tender: 'Tender', rfq: 'Request for quote', project: 'Project' };
export const DOC_LABELS: Record<string, string> = { missing: 'Missing', in_progress: 'In progress', ready: 'Ready', submitted: 'Submitted' };
export const DOC_PILL: Record<string, string> = { missing: 'bad', in_progress: 'warn', ready: 'ok', submitted: 'ok' };

/** "2026-11-01" → "1 Nov 2026". */
export const fmtDay = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', dateStyle: 'medium' }) : '—');
/** A deadline as a datetime-local value in Dili time. */
export const diliInput = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 16);

/** Whole days until a deadline (negative once it has passed). */
export const daysLeft = (d: Date, now = new Date()) => Math.ceil((d.getTime() - now.getTime()) / 86_400_000);
/** Tenders still being worked on before submission. */
export const isOpen = (status: string) => status === 'open' || status === 'preparing';

export const listStaff = (orgId: number) => withOrg((tx) => tx.select({ id: staff.id, name: staff.name, status: staff.status }).from(staff).orderBy(asc(staff.name)), orgId);
export const listIssuers = (orgId: number) => withOrg((tx) => tx.select({ id: companies.id, name: companies.name, code: companies.code }).from(companies).where(eq(companies.status, 'approved')).orderBy(asc(companies.name)), orgId);
export const listLibrary = (orgId: number) => withOrg((tx) => tx.select().from(companyDocuments).orderBy(asc(companyDocuments.name)), orgId);
