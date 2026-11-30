import { Checkout } from '@/components/checkout/Checkout.client';
import { getCustomerSession } from '@/lib/auth/customer';
import { portalLang, sessionLang } from '@/lib/i18n/portal';
import { checkoutOptions } from '@/modules/orders/storefront';

export const metadata = { title: 'Checkout', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function CheckoutPage() {
  const session = await getCustomerSession();
  const options = await checkoutOptions(session);
  const a = session?.account;
  const lang = await portalLang(sessionLang(session)); // 29 Nov round 2, R2-L7
  return (
    <Checkout
      options={options}
      lang={lang}
      customer={a ? { name: a.name === a.phone ? '' : a.name, phone: a.phone ?? session?.company?.phone ?? '', email: a.email ?? '', company: session?.company?.name ?? null, signedIn: true } : null}
    />
  );
}
