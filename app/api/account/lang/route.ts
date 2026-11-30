import { NextResponse } from 'next/server';
import { isLang } from '@/lib/i18n';
import { PORTAL_LANG_COOKIE } from '@/lib/i18n/portal';

// The portal's language link: /api/account/lang?to=tet&back=/account (29 Nov round 2, R2-L7).
export async function GET(req: Request) {
  const url = new URL(req.url);
  const to = url.searchParams.get('to');
  const raw = url.searchParams.get('back') ?? '/account';
  const back = raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\') ? raw : '/account';
  const res = new NextResponse(null, { status: 303, headers: { Location: back } }); // relative, so it works behind the proxy
  if (isLang(to)) res.cookies.set(PORTAL_LANG_COOKIE, to, { path: '/', sameSite: 'lax', maxAge: 365 * 86400, httpOnly: true, secure: process.env.NODE_ENV === 'production' });
  return res;
}
