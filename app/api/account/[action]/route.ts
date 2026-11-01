import { NextResponse } from 'next/server';

// Account endpoints for the log in, create account and reset password forms.
// TODO(backend): replace with the real customer accounts service (sessions, password hashing,
// email verification, reset emails). Until then the input is validated and the response says plainly
// that online accounts aren't switched on yet, so nobody thinks they're signed in when they aren't.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NOT_READY = "Online accounts aren't switched on yet. You can still shop as a guest, or call or WhatsApp us on +670 7407 7799.";

type Body = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  let body: Body = {};
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ ok: false, errors: { form: 'Something went wrong. Please try again.' } }, { status: 400 });
  }
  const errors: Record<string, string> = {};
  const email = str(body.email);
  if (!email) errors.email = 'Enter your email address.';
  else if (!EMAIL.test(email)) errors.email = 'Enter an email address like name@example.com.';

  if (action === 'login') {
    if (!str(body.password)) errors.password = 'Enter your password.';
  } else if (action === 'register') {
    if (!str(body.firstName)) errors.firstName = 'Enter your first name.';
    if (!str(body.lastName)) errors.lastName = 'Enter your last name.';
    if (str(body.password).length < 8) errors.password = 'Use at least 8 characters for your password.';
  } else if (action !== 'reset') {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  if (Object.keys(errors).length) return NextResponse.json({ ok: false, errors }, { status: 422 });

  return NextResponse.json({ ok: false, notReady: true, errors: { form: NOT_READY } }, { status: 501 });
}
