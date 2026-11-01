import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { OrderDetail } from '@/components/portal/OrderDetail';
import { withOrg } from '@/lib/db/client';
import { checkOrderLink } from '@/lib/order-link';
import { orderView } from '@/modules/orders/storefront';
import { orders } from '@/modules/sales/schema';

export const metadata = { title: 'Your order', robots: { index: false } };
export const dynamic = 'force-dynamic';

/** A guest's order, opened from the signed link on the confirmation and in our emails. */
export default async function GuestOrderPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ k?: string }> }) {
  const number = decodeURIComponent((await params).number);
  if (!checkOrderLink(number, (await searchParams).k)) notFound();
  const v = await withOrg(async (tx) => {
    const [o] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.number, number));
    return o ? orderView(tx, o.id) : null;
  });
  if (!v) notFound();
  return (
    <OrderDetail v={v}>
      <section className="ml-portal__card">
        <h2>Thank you</h2>
        <p>Keep this page: it always shows where your order is.{v.order.customerEmail && <> We also email updates to {v.order.customerEmail}.</>}</p>
        <p>Questions? WhatsApp us on +670 7407 7799 with your order number.</p>
      </section>
    </OrderDetail>
  );
}
