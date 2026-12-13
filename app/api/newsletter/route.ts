import { NextResponse } from 'next/server';
import { requestIp } from '@/lib/client-ip';
import { saveNewsletterSignup } from '@/modules/enquiries/service';
import { tooMany } from '../quote/_store';
import { jsonBody, stripNul } from '@/lib/strip-nul';

// Newsletter sign-ups (footer band, email popup, "after-form" offer).
// The theme posted Shopify's customer form: the email became a customer subscribed to email
// marketing, tagged "newsletter" plus the source (footer / newsletter-popup / popup / after-form).
// Until Mailchimp is connected, sign-ups are kept in newsletter_signups (pre-production test 13 Dec 2026,
// finding 15) and the Owner exports them as CSV at /staff/newsletter/export.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  if (tooMany(request, 'newsletter', 5)) return NextResponse.json({ ok: false, error: 'Too many sign-ups from here in a few minutes. Wait a little and try again.' }, { status: 429 });
  let email = '';
  let tags: string[] = [];
  try {
    const type = request.headers.get('content-type') ?? '';
    if (type.includes('application/json')) {
      const body = (await jsonBody(request)) as { email?: unknown; tags?: unknown };
      email = typeof body.email === 'string' ? body.email : '';
      if (Array.isArray(body.tags)) tags = body.tags.filter((t): t is string => typeof t === 'string');
      else if (typeof body.tags === 'string') tags = body.tags.split(',');
    } else {
      const form = await request.formData();
      email = String(form.get('contact[email]') ?? form.get('email') ?? '');
      tags = String(form.get('contact[tags]') ?? form.get('tags') ?? '').split(',');
    }
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid request' }, { status: 400 });
  }

  email = stripNul(email).trim();
  tags = stripNul(tags);
  if (!email) {
    return NextResponse.json({ ok: false, field: 'email', error: "Email can't be blank." }, { status: 422 });
  }
  if (email.length > 254 || !EMAIL.test(email)) {
    return NextResponse.json({ ok: false, field: 'email', error: 'Email is invalid.' }, { status: 422 });
  }
  tags = tags.map((t) => t.trim()).filter(Boolean).slice(0, 10);

  // Saved before we say "you're on the list". Mailchimp sync is still to come (deferred, see NOTES).
  try {
    await saveNewsletterSignup(email, tags, { ip: requestIp(request) });
  } catch (e) {
    console.error('[newsletter] could not save', e);
    return NextResponse.json({ ok: false, error: 'We couldn’t add you just now. Please try again.' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
