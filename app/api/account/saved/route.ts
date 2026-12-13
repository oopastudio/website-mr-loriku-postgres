import { NextResponse } from 'next/server';
import { getCustomerSession, setBusinessHint } from '@/lib/auth/customer';
import { getSaved, putSaved } from '@/modules/portal/saved';
import { jsonBody } from '@/lib/strip-nul';

// Saved items for the signed-in customer. GET: { account, items } (account is null when signed out).
// PUT: replaces the list with the browser's copy.

const noStore = { 'Cache-Control': 'no-store' };

export async function GET() {
  const s = await getCustomerSession();
  await setBusinessHint(s?.account.type); // keeps the "Your price" hint in step with the session (page loads call this)
  if (!s) return NextResponse.json({ account: null, items: [] }, { headers: noStore });
  return NextResponse.json({ account: s.account.code, items: await getSaved(s.account.organisationId, s.account.id) }, { headers: noStore });
}

export async function PUT(req: Request) {
  const s = await getCustomerSession();
  if (!s) return NextResponse.json({ ok: false }, { status: 401, headers: noStore });
  if (!req.headers.get('content-type')?.includes('application/json')) return NextResponse.json({ ok: false }, { status: 415, headers: noStore });
  let body: { items?: unknown } = {};
  try {
    body = (await jsonBody(req)) as { items?: unknown };
  } catch {
    return NextResponse.json({ ok: false }, { status: 400, headers: noStore });
  }
  const items = await putSaved(s.account.organisationId, s.account.id, body.items);
  return NextResponse.json({ ok: true, items }, { headers: noStore });
}
