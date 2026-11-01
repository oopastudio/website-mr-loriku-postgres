import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { clearCustomerCookie, customerToken, setCustomerCookie } from '@/lib/auth/customer';
import { applyForAccount, PortalError, requestCode, requestPasswordReset, resetPassword, signInWithPassword, signOutCustomer, verifyCode } from '@/modules/portal/auth';

// Customer account endpoints for the storefront forms: sign in with a WhatsApp code (individuals) or
// email and password (business users), apply for a business or reseller account, reset a password,
// sign out. Errors come back per field so the form can show them next to the input.

type Body = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const DEV = process.env.NODE_ENV !== 'production';

async function ctx() {
  const h = await headers();
  return { ip: h.get('x-forwarded-for')?.split(',')[0].trim() || h.get('x-real-ip') || null, userAgent: h.get('user-agent') };
}
const bad = (errors: Record<string, string>, status = 400) => NextResponse.json({ ok: false, errors }, { status });

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  let body: Body = {};
  try {
    body = (await req.json()) as Body;
  } catch {
    return bad({ form: 'Something went wrong. Please try again.' });
  }
  try {
    switch (action) {
      case 'code': {
        const { phone, code } = await requestCode(str(body.phone), await ctx());
        // Until a WhatsApp provider is connected, development shows the code on screen
        return NextResponse.json({ ok: true, phone, ...(DEV ? { devCode: code } : {}) });
      }
      case 'verify': {
        const r = await verifyCode(str(body.phone), str(body.code), { name: str(body.name), language: str(body.language), whatsappOptIn: body.whatsappOptIn === true || body.whatsappOptIn === 'yes' }, await ctx());
        if (!r.ok) return bad({ code: 'That code isn’t right. Check the message and try again.' });
        await setCustomerCookie(r.token);
        return NextResponse.json({ ok: true, created: r.created });
      }
      case 'login': {
        const r = await signInWithPassword(str(body.email), str(body.password), await ctx());
        if (r.ok) {
          await setCustomerCookie(r.token);
          return NextResponse.json({ ok: true });
        }
        const msg = { invalid: 'That email and password don’t match.', locked: 'Too many tries. Wait 15 minutes and try again.', pending: 'Your application is waiting for us to approve it. We’ll email you.', closed: 'This account is closed. Call or WhatsApp us for help.' }[r.reason];
        return bad({ form: msg }, r.reason === 'locked' ? 429 : 400);
      }
      case 'register': {
        const type = str(body.type) === 'reseller' ? 'reseller' : 'business';
        await applyForAccount({ type, companyName: str(body.companyName), taxNumber: str(body.taxNumber), contactName: str(body.contactName), email: str(body.email), phone: str(body.phone), password: str(body.password), address: str(body.address), expectedVolume: str(body.expectedVolume), language: str(body.language) }, await ctx());
        return NextResponse.json({ ok: true, notice: 'Thank you. We check new accounts within one working day and will email you when yours is ready.' });
      }
      case 'reset': {
        if (str(body.token)) {
          await resetPassword(str(body.token), str(body.password));
          return NextResponse.json({ ok: true, notice: 'Your password is changed. Sign in with the new one.' });
        }
        await requestPasswordReset(str(body.email));
        return NextResponse.json({ ok: true, notice: 'If that email has an account, a reset link is on its way. It works for one hour.' });
      }
      case 'logout': {
        await signOutCustomer(await customerToken());
        await clearCustomerCookie();
        return NextResponse.json({ ok: true });
      }
      default:
        return bad({ form: 'Not found.' }, 404);
    }
  } catch (e) {
    if (e instanceof PortalError) {
      const field = ['phone', 'email', 'password', 'companyName', 'contactName', 'code'].includes(e.code) ? e.code : 'form';
      return bad({ [field]: e.message }, e.code === 'rate_limited' ? 429 : 400);
    }
    throw e;
  }
}
