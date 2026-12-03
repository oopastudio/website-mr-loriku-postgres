import { NextResponse } from 'next/server';
import { getCustomerSession } from '@/lib/auth/customer';
import { buyerOf } from '@/modules/orders/checkout';
import { yourPrices } from '@/modules/portal/special-prices';

// "Your price" for a signed-in business or reseller: ?p=productIds&v=variantIds (comma-separated, at most 200).
// { show: false } for everyone else. Prices in cents; null means they pay the shop price (shown as N/A).

const ids = (v: string | null) => [...new Set((v ?? '').split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 200);

export async function GET(req: Request) {
  const noStore = { 'Cache-Control': 'private, no-store' };
  const s = await getCustomerSession();
  const buyer = buyerOf(s);
  if (buyer.accountType !== 'business' && buyer.accountType !== 'reseller') return NextResponse.json({ show: false }, { headers: noStore });
  const url = new URL(req.url);
  const r = await yourPrices(buyer, ids(url.searchParams.get('p')), ids(url.searchParams.get('v')));
  return NextResponse.json({ show: true, ...r }, { headers: noStore });
}
