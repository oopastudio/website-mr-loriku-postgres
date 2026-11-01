import { NextResponse } from 'next/server';
import { BadSignature, MessagingError, receiveWebhook } from '@/modules/messaging/service';

// WhatsApp Cloud API webhook. GET is Meta's one-time subscription check; POST carries messages and
// delivery statuses, signed with the app secret over the raw body.

export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const want = process.env.WHATSAPP_VERIFY_TOKEN;
  if (want && u.get('hub.mode') === 'subscribe' && u.get('hub.verify_token') === want) return new Response(u.get('hub.challenge') ?? '', { status: 200 });
  return new Response('Forbidden', { status: 403 });
}

export async function POST(req: Request) {
  const raw = await req.text();
  try {
    const processed = await receiveWebhook(raw, req.headers.get('x-hub-signature-256'));
    return NextResponse.json({ ok: true, processed });
  } catch (e) {
    if (e instanceof BadSignature) return new Response('Bad signature', { status: 401 });
    if (e instanceof MessagingError) return new Response(e.message, { status: 400 });
    throw e;
  }
}
