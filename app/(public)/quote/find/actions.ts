'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { ipFromHeaders } from '@/lib/client-ip';
import { QuoteError, resendQuoteLinks } from '@/modules/orders/quotes';

// "Find my quote" (Han, 3 Dec 2026): emails the link again. The page always gives the same reply, so it doesn't
// say whether we have a quote for that email.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

export async function findQuoteAction(f: FormData) {
  const ip = ipFromHeaders(await headers());
  let target: string;
  try {
    const r = await resendQuoteLinks(str(f, 'email').slice(0, 200), str(f, 'number').slice(0, 20) || null, { ip });
    target = `/quote/find?${new URLSearchParams({ ok: r.message })}`;
  } catch (e) {
    if (!(e instanceof QuoteError)) throw e;
    target = `/quote/find?${new URLSearchParams({ error: e.message })}`;
  }
  redirect(target);
}
