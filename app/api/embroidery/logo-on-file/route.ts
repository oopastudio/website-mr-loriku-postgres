import { NextResponse } from 'next/server';
import { getCustomerSession } from '@/lib/auth/customer';
import { withOrg } from '@/lib/db/client';
import { ownerOf, savedLogos } from '@/modules/portal/logos';

// (Han, 4 Dec 2026) The signed-in customer's saved logos, for the embroidery wizard's "One of your saved logos":
// { signedIn, logos: [{ id, name, url, setUp }] }. A set-up logo pays no setup fee; checkout checks it again.
export async function GET() {
  const s = await getCustomerSession();
  const logos = s ? await withOrg((tx) => savedLogos(tx, ownerOf(s))) : [];
  return NextResponse.json(
    { signedIn: !!s, logos: logos.map((l) => ({ id: l.id, name: l.name, url: `/account/logo/${l.file}`, setUp: l.setUp })) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
