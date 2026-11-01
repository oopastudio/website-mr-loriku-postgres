'use server';

import { redirect } from 'next/navigation';
import { orderLink } from '@/lib/order-link';
import { QuoteError, acceptQuote, declineQuote } from '@/modules/orders/quotes';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (token: string, p: Record<string, string>) => `/quote/${encodeURIComponent(token)}?${new URLSearchParams(p)}`;

export async function acceptQuoteAction(token: string, f: FormData) {
  let target: string;
  try {
    const order = await acceptQuote(token, { name: str(f, 'name'), phone: str(f, 'phone') || undefined, email: str(f, 'email') || undefined, fulfilment: str(f, 'fulfilment') === 'delivery' ? 'delivery' : 'pickup', deliveryAddress: str(f, 'deliveryAddress') || undefined, clientPo: str(f, 'clientPo') || undefined });
    target = orderLink(order.number);
  } catch (e) {
    if (!(e instanceof QuoteError)) throw e;
    target = back(token, { error: e.message });
  }
  redirect(target);
}

export async function declineQuoteAction(token: string, f: FormData) {
  let target: string;
  try {
    await declineQuote(token, str(f, 'note') || undefined);
    target = back(token, { ok: 'Thanks for letting us know.' });
  } catch (e) {
    if (!(e instanceof QuoteError)) throw e;
    target = back(token, { error: e.message });
  }
  redirect(target);
}
