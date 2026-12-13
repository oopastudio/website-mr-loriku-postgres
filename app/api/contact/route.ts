import { NextResponse } from 'next/server';
import { requestIp } from '@/lib/client-ip';
import { saveContactMessage, saveNewsletterSignup } from '@/modules/enquiries/service';
import { tooMany } from '../quote/_store';
import { parseContactBody, readJson } from './_validate';

// Contact form (sections/ml-contact) and the "after-form" newsletter sign-up (form_type "customer").
// Body: { form_type: 'contact', contact: { Form, name, email, phone, body, ... } }
//    or { form_type: 'customer', contact: { email, tags, accepts_marketing } }
// A message is saved and an email to the shop is queued through the outbox before the form says "thanks"
// (pre-production test 13 Dec 2026, finding 1); a "customer" sign-up is saved like /api/newsletter.
const BUSY = 'You’ve sent several messages in a few minutes. Wait a little and try again, or call us.';

export async function POST(req: Request) {
  if (tooMany(req, 'contact', 5)) return NextResponse.json({ ok: false, errors: [BUSY] }, { status: 429 });
  const { body, errors } = parseContactBody(await readJson(req));
  if (body.form_type === 'contact' && !body.contact.body) errors.push("Message can't be blank.");
  if (errors.length) return NextResponse.json({ ok: false, errors }, { status: 422 });

  const ip = requestIp(req);
  try {
    if (body.form_type === 'customer') await saveNewsletterSignup(body.contact.email, (body.contact.tags ?? '').split(','), { ip });
    else await saveContactMessage(body.contact, { ip });
  } catch (e) {
    console.error('[contact] could not save', e);
    return NextResponse.json({ ok: false, errors: ['We couldn’t send your message just now. Please try again, or call or email us.'] }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
