'use server';

import { headers } from 'next/headers';
import { getCustomerSession } from '@/lib/auth/customer';
import { portalLang, portalTr, sessionLang } from '@/lib/i18n/portal';
import { orderLink } from '@/lib/order-link';
import { OrderError, placeOrder, type CheckoutInput } from '@/modules/orders/checkout';
import { PricingError } from '@/modules/orders/pricing';
import { PromotionError } from '@/modules/orders/promotions';
import { PortalError } from '@/modules/portal/auth';

export type CheckoutResult = { ok: true; number: string; href: string } | { ok: false; field?: string; error: string };

/** Places the order from the checkout form. The browser sends the cart lines; prices are worked out here. */
export async function placeOrderAction(input: CheckoutInput): Promise<CheckoutResult> {
  const session = await getCustomerSession();
  const h = await headers();
  try {
    const { order } = await placeOrder(session, input, { ip: h.get('x-forwarded-for')?.split(',')[0].trim() || null });
    return { ok: true, number: order.number, href: session ? `/account/orders/${order.id}` : orderLink(order.number) };
  } catch (e) {
    // In the customer's language (29 Nov round 2, R2-L7)
    const tr = portalTr(await portalLang(sessionLang(session)));
    if (e instanceof OrderError) return { ok: false, field: e.field, error: tr.msg(e.message) };
    if (e instanceof PricingError || e instanceof PromotionError || e instanceof PortalError) return { ok: false, error: tr.msg(e.message) };
    throw e;
  }
}
