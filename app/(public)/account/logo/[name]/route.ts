import { getCustomerSession } from '@/lib/auth/customer';
import { withOrg } from '@/lib/db/client';
import { readLogo } from '@/app/api/embroidery/_logos';
import { customerLogos } from '@/modules/orders/embroidery';

// (Han, 4 Dec 2026: the account lists its logos) One of the signed-in customer's own logos, for the account page.
// Only a file that is on one of their (or their company's) embroidery orders.
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const s = await getCustomerSession();
  if (!s) return new Response('Sign in to see your logos', { status: 401 });
  const name = (await params).name;
  const owner = { accountId: s.account.id, companyId: s.companyUser && s.company ? s.company.id : null };
  const mine = await withOrg((tx) => customerLogos(tx, owner));
  if (!mine.some((l) => l.file === name)) return new Response('Not found', { status: 404 });
  const logo = await readLogo(name);
  if (!logo) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      'Content-Type': logo.type,
      'Content-Disposition': `inline; filename="${name}"`,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:",
    },
  });
}
