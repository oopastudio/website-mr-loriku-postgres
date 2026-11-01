import { NextResponse } from 'next/server';
import { getCustomerSession } from '@/lib/auth/customer';
import { exportCustomerData } from '@/modules/portal/auth';

// The customer's own data as a JSON download (privacy: right of access).
export async function GET(req: Request) {
  const s = await getCustomerSession();
  if (!s) return NextResponse.redirect(new URL('/account/login?next=/account/data', req.url));
  const data = await exportCustomerData(s.account.id);
  return new NextResponse(JSON.stringify(data, null, 2), { headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="mr-loriku-${s.account.code}.json"`, 'Cache-Control': 'no-store' } });
}
