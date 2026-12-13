'use client';

import { useRouter } from 'next/navigation';
import { startTransition } from 'react';

// A page on the shop failed to load. Shown inside the shop's layout, so the header, menu and footer stay and
// the shopper can carry on (pre-production test 13 Dec, #12). "Try again" fetches the page from the server again.
export default function ShopError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const retry = () => startTransition(() => { router.refresh(); reset(); });
  return (
    <div className="section section--page-width">
      <div style={{ maxWidth: 560, margin: '0 auto', padding: '64px 0', textAlign: 'center' }}>
        <h1 className="h3">Sorry, this page didn’t load</h1>
        <p>Something went wrong on our side. Please try again, or keep shopping and come back to it in a moment.</p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap', marginTop: 24 }}>
          <button type="button" className="button" onClick={retry}>Try again</button>
          <a className="button-secondary" href="/collections/all">Continue shopping</a>
        </div>
        {error.digest && <p style={{ marginTop: 24, fontSize: 13, opacity: 0.75 }}>Reference: {error.digest}</p>}
      </div>
    </div>
  );
}
