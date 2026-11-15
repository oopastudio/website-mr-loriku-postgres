import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { invoiceDoc } from '@/modules/documents/load';
import { pdfResponse } from '@/modules/documents/pdf';
import { canAccounts } from '../../../access';

// A customer invoice as a PDF (from the account page's invoice list).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaff();
  if (!canAccounts(s.actor)) return new Response('Your role can’t see invoices', { status: 403 });
  const id = Number((await params).id);
  const doc = Number.isSafeInteger(id) && (await withOrg((tx) => invoiceDoc(tx, id), s.actor.organisationId));
  return doc ? pdfResponse(doc) : new Response('Not found', { status: 404 });
}
