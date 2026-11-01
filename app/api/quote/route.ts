import { NextResponse } from 'next/server';
import { parseContactBody, readJson } from '../contact/_validate';

// Quote request (sections/ml-quote). Same shape as the contact form:
// { form_type: 'contact', contact: { Form: 'Quote request', body: <item list as text>, name, email,
//   phone, Organisation, Notes, ... }, items?: [...structured lines...] }
// `contact.body` is the plain-text list the Shopify theme put in the email; `items` is the same list
// as data (products with options and quantity per size; items not in the store with link/photo).
export async function POST(req: Request) {
  const raw = await readJson(req);
  const { body, errors } = parseContactBody(raw);
  if (!body.contact.body) errors.push('Add at least one item to your quote.');
  const items = raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : [];
  if (items.length > 200) errors.push('Too many items.');
  if (errors.length) return NextResponse.json({ ok: false, errors }, { status: 422 });

  // TODO(backend): send email / store the quote request (contact fields + items).
  return NextResponse.json({ ok: true });
}
