import Link from 'next/link';

export const metadata = { title: 'Checkout' };

// TODO(backend): checkout moves to the new backend. Until then this page only explains that.
export default function CheckoutPage() {
  return (
    <div className="section section--page-width">
      <div className="spacing-style" style={{ paddingBlock: '64px', textAlign: 'center' }}>
        <h1 className="h3">Checkout is coming soon</h1>
        <p>Online checkout will be available with our new store backend. Your cart is saved on this device.</p>
        <p>
          <Link className="button" href="/cart">
            Back to cart
          </Link>
        </p>
      </div>
    </div>
  );
}
