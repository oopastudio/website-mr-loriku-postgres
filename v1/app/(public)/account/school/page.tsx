import { redirect } from 'next/navigation';
import { SchoolItem } from '@/components/portal/SchoolShop.client';
import { requireCustomer } from '@/lib/auth/customer';
import { schoolShop } from '@/modules/orders/storefront';

export const metadata = { title: 'School uniforms', robots: { index: false } };
export const dynamic = 'force-dynamic';

/** A parent's view of their school's uniform: only its items, at its prices, with names added. */
export default async function SchoolPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const s = await requireCustomer('/account/school');
  if (!s.account.schoolId) redirect('/account?error=' + encodeURIComponent('Enter your school’s code first.'));
  const shop = await schoolShop(s.account.schoolId);
  if (!shop) redirect('/account');
  const ok = (await searchParams).ok;
  return (
    <div className="ml-portal">
      <p><a href="/account">← Your account</a></p>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{shop.school.name} uniform</h1>
          <p className="ml-portal__sub">School prices. Names are embroidered before we hand the order over.</p>
        </div>
        <a className="ml-portal__btn" href="/checkout">Go to checkout</a>
      </div>
      {ok && <p className="ml-portal__msg" role="status">{ok}</p>}
      {shop.items.length ? (
        <div className="ml-school">{shop.items.map((i) => <SchoolItem key={i.variantId} item={i} />)}</div>
      ) : (
        <p>The school hasn’t chosen its items yet. We’ll message you when the shop opens.</p>
      )}
    </div>
  );
}
