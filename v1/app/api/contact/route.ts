import { NextResponse } from 'next/server';
import { parseContactBody, readJson } from './_validate';

// Contact form (sections/ml-contact) and the "after-form" newsletter sign-up (form_type "customer").
// Body: { form_type: 'contact', contact: { Form, name, email, phone, body, ... } }
//    or { form_type: 'customer', contact: { email, tags, accepts_marketing } }
export async function POST(req: Request) {
  const { body, errors } = parseContactBody(await readJson(req));
  if (body.form_type === 'contact' && !body.contact.body) errors.push("Message can't be blank.");
  if (errors.length) return NextResponse.json({ ok: false, errors }, { status: 422 });

  // TODO(backend): send email / store. form_type "contact" -> email the store (Shopify sent these to
  // the store's contact email, fields in payload order). form_type "customer" -> add/subscribe the
  // customer to email marketing with contact.tags (e.g. "newsletter,after-form").
  return NextResponse.json({ ok: true });
}
