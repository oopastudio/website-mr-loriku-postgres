import { NextResponse } from 'next/server';
import { withOrg } from '@/lib/db/client';
import { stockBadges } from '@/modules/orders/pricing';

// Stock for a product page: ?v=variantIds (comma-separated, at most 200) → { [variantId]: 'in_stock' | 'low' | 'back_order' }.
// Badges only, never quantities (QA loop 2026-12-03, L1 S-3: shoppers only found out about a back order after ordering).

const ids = (v: string | null) => [...new Set((v ?? '').split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 200);

export async function GET(req: Request) {
  const v = ids(new URL(req.url).searchParams.get('v'));
  const badges = v.length ? await withOrg((tx) => stockBadges(tx, v)) : new Map();
  return NextResponse.json(Object.fromEntries(badges), { headers: { 'Cache-Control': 'public, max-age=60' } });
}
