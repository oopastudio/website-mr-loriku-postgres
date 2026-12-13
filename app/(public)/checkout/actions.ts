'use server';

import { headers } from 'next/headers';
import { getCustomerSession } from '@/lib/auth/customer';
import { ipFromHeaders } from '@/lib/client-ip';
import { portalTr } from '@/lib/i18n/portal';
import { orderLink } from '@/lib/order-link';
import { OrderError, placeOrder, previewTotals, type CheckoutInput } from '@/modules/orders/checkout';
import { PricingError } from '@/modules/orders/pricing';
import { PromotionError } from '@/modules/orders/promotions';
import { PortalError } from '@/modules/portal/auth';

export type CheckoutResult = { ok: true; number: string; href: string } | { ok: false; field?: string; error: string };

/** Places the order from the checkout form. The browser sends the cart lines; prices are worked out here. */
export async function placeOrderAction(input: CheckoutInput): Promise<CheckoutResult> {
  const session = await getCustomerSession();
  const h = await headers();
  try {
    const { order } = await placeOrder(session, input, { ip: ipFromHeaders(h) });
    return { ok: true, number: order.number, href: session ? `/account/orders/${order.id}` : orderLink(order.number) };
  } catch (e) {
    const tr = portalTr();
    if (e instanceof OrderError) return { ok: false, field: e.field, error: tr.msg(e.message) };
    if (e instanceof PricingError || e instanceof PromotionError || e instanceof PortalError) return { ok: false, error: tr.msg(e.message) };
    throw e;
  }
}

export type PreviewResult = { subtotalCents: number; discountCents: number; promotions: string[]; errors: string[] } | null;

/** The checkout's totals with the buyer's prices and promotions, before placing (QA loop 2026-12-03, L1 S-5). */
export async function previewTotalsAction(input: { lines: { variantId: number; quantity: number }[]; codes?: string[] }): Promise<PreviewResult> {
  try {
    const r = await previewTotals(await getCustomerSession(), input);
    if (!r.errors.length) return r;
    const tr = portalTr();
    return { ...r, errors: r.errors.map((e) => tr.msg(e)) };
  } catch (e) {
    if (e instanceof PricingError || e instanceof PromotionError) return null; // the order itself will say what's wrong
    throw e;
  }
}
