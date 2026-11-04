'use server';

import { headers } from 'next/headers';
import { getCustomerSession } from '@/lib/auth/customer';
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
    if (e instanceof OrderError) return { ok: false, field: e.field, error: e.message };
    if (e instanceof PricingError || e instanceof PromotionError || e instanceof PortalError) return { ok: false, error: e.message };
    throw e;
  }
}
