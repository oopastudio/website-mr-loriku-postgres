import { Checkout } from '@/components/checkout/Checkout.client';
import { getCustomerSession } from '@/lib/auth/customer';
import { checkoutOptions } from '@/modules/orders/storefront';

export const metadata = { title: 'Checkout', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function CheckoutPage() {
  const session = await getCustomerSession();
  const options = await checkoutOptions(session);
  const a = session?.account;
  return (
    <Checkout
      options={options}
      customer={a ? { name: a.name === a.phone ? '' : a.name, phone: a.phone ?? session?.company?.phone ?? '', email: a.email ?? '', company: session?.company?.name ?? null, signedIn: true } : null}
    />
  );
}
