import { NextResponse } from 'next/server';
import { getCustomerSession } from '@/lib/auth/customer';
import { withOrg } from '@/lib/db/client';
import { hasEarlierEmbroidery } from '@/modules/orders/embroidery';

// (Han, 3 Dec 2026: "logo from an earlier order" is only for signed-in customers with an earlier embroidery job.)
// Tells the embroidery wizard whether to offer it: { signedIn, eligible }. Checkout checks it again.
export async function GET() {
  const s = await getCustomerSession();
  const eligible = s ? await withOrg((tx) => hasEarlierEmbroidery(tx, s.account.id)) : false;
  return NextResponse.json({ signedIn: !!s, eligible }, { headers: { 'Cache-Control': 'private, no-store' } });
}
