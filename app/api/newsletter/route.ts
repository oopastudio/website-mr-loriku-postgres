import { NextResponse } from 'next/server';

// Newsletter sign-ups (footer band, email popup, "after-form" offer).
// The theme posted Shopify's customer form: the email became a customer subscribed to email
// marketing, tagged "newsletter" plus the source (footer / newsletter-popup / popup / after-form).

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  let email = '';
  let tags: string[] = [];
  try {
    const type = request.headers.get('content-type') ?? '';
    if (type.includes('application/json')) {
      const body = (await request.json()) as { email?: unknown; tags?: unknown };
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

  email = email.trim();
  if (!email) {
    return NextResponse.json({ ok: false, field: 'email', error: "Email can't be blank." }, { status: 422 });
  }
  if (email.length > 254 || !EMAIL.test(email)) {
    return NextResponse.json({ ok: false, field: 'email', error: 'Email is invalid.' }, { status: 422 });
  }
  tags = tags.map((t) => t.trim()).filter(Boolean).slice(0, 10);

  // TODO(backend): subscribe `email` to the mailing list (accepts marketing) with `tags`,
  // e.g. create/update the customer and sync to Mailchimp as the Shopify store did.
  void tags;

  return NextResponse.json({ ok: true });
}
