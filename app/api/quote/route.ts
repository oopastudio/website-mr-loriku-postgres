import { NextResponse } from 'next/server';
import { createQuoteRequest } from '@/modules/orders/quotes';
import { parseContactBody, readJson } from '../contact/_validate';
import { isPhotoPath, tooMany } from './_store';

// Quote request (sections/ml-quote). Same shape as the contact form:
// { form_type: 'contact', contact: { Form: 'Quote request', body: <item list as text>, name, email,
//   phone, Organisation, Notes, ... }, items?: [...structured lines...] }
// `contact.body` is the plain-text list the Shopify theme put in the email; `items` is the same list
// as data (products with options and quantity per size; items not in the store with link/photo).
// It is saved as a draft quote for Sales, who are notified; the shop gets an email (29 Nov test, M1).

type Item = { type?: unknown; title?: unknown; name?: unknown; sku?: unknown; options?: unknown; quantities?: unknown; total?: unknown; quantity?: unknown; link?: unknown; photo?: unknown };
const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const field = (c: Record<string, string>, ...keys: string[]) => keys.map((k) => c[k] ?? Object.entries(c).find(([x]) => x.toLowerCase() === k.toLowerCase())?.[1]).find((v) => v?.trim())?.trim() ?? '';

/** One quote line per item the builder sent; the price is left for Sales. */
function lineOf(raw: unknown) {
  const i = (raw && typeof raw === 'object' ? raw : {}) as Item;
  if (i.type === 'product') {
    // The builder sends the picks as { Color: 'Midnight Blue' }; an older list of strings still works (QA loop 2026-12-03, SO3-3)
    const picked = Array.isArray(i.options) ? i.options : i.options && typeof i.options === 'object' ? Object.values(i.options as Record<string, unknown>) : [];
    const options = picked.filter((o): o is string => typeof o === 'string' && !!o.trim()).map((o) => str(o, 100)).slice(0, 5);
    const sizes = i.quantities && typeof i.quantities === 'object' ? Object.entries(i.quantities as Record<string, unknown>).filter(([, n]) => typeof n === 'number' && n > 0).slice(0, 30) : [];
    const quantity = Number(i.total) || sizes.reduce((n, [, q]) => n + Number(q), 0) || 1;
    return { title: [str(i.title, 300), ...options].filter(Boolean).join(' · '), quantity, note: [str(i.sku, 60) && `SKU ${str(i.sku, 60)}`, sizes.length && sizes.map(([k, n]) => `${k} × ${n}`).join(', ')].filter(Boolean).join(' · ') || null };
  }
  const photo = str(i.photo, 200);
  return { title: str(i.name, 300), quantity: parseInt(str(i.quantity, 20), 10) || 1, note: [str(i.quantity, 60) && `Quantity: ${str(i.quantity, 60)}`, str(i.link, 500) && `Link: ${str(i.link, 500)}`, isPhotoPath(photo) && `Photo: ${photo}`].filter(Boolean).join(' · ') || null };
}

export async function POST(req: Request) {
  if (tooMany(req, 'quote', 5)) return NextResponse.json({ ok: false, errors: ['You’ve sent several requests in a few minutes. Wait a little and try again, or call us.'] }, { status: 429 });
  const raw = await readJson(req);
  const { body, errors } = parseContactBody(raw);
  if (!body.contact.body) errors.push('Add at least one item to your quote.');
  const items = raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : [];
  if (items.length > 200) errors.push('Too many items.');
  if (errors.length) return NextResponse.json({ ok: false, errors }, { status: 422 });

  const c = body.contact;
  await createQuoteRequest({
    name: field(c, 'name', 'Name'), email: c.email, phone: field(c, 'phone', 'Phone'), organisation: field(c, 'Organisation', 'Company'), notes: field(c, 'Notes'),
    body: c.body, items: items.map(lineOf).filter((l) => l.title),
  });
  return NextResponse.json({ ok: true });
}
