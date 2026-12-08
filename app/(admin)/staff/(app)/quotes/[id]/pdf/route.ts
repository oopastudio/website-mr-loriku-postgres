import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { quoteDoc } from '@/modules/documents/load';
import { pdfResponse } from '@/modules/documents/pdf';

// The quote as a PDF; ?as=proforma gives the same prices as a pro forma invoice.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'quote.create')) return new Response('Your role can’t see quotes', { status: 403 });
  const id = Number((await params).id);
  const proforma = new URL(req.url).searchParams.get('as') === 'proforma';
  const doc = Number.isSafeInteger(id) && (await withOrg((tx) => quoteDoc(tx, id, proforma), s.actor.organisationId));
  return doc ? pdfResponse(doc) : new Response('Not found', { status: 404 });
}
