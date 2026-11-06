import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { purchaseOrderDoc } from '@/modules/documents/load';
import { pdfResponse } from '@/modules/documents/pdf';
import { canSeeCost } from '@/modules/purchasing/service';
import { canPurchasing } from '../../../data';

// The purchase order as a PDF for the supplier. Unit costs only for roles that may see them.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return new Response('Your role can’t see purchase orders', { status: 403 });
  const id = Number((await params).id);
  const doc = Number.isSafeInteger(id) && (await withOrg((tx) => purchaseOrderDoc(tx, id, canSeeCost(s.actor, 'purchase_orders')), s.actor.organisationId));
  return doc ? pdfResponse(doc) : new Response('Not found', { status: 404 });
}
