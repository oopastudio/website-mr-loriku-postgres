'use client';

import { useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { makeTr } from '@/lib/i18n/tr';

// A back-office page failed to load. Shown inside the staff shell, so the menu stays; the reference number
// (Next's error digest) matches the line in the server log, for support (pre-production test 13 Dec, #12).
export default function StaffError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const tr = makeTr();
  const router = useRouter();
  const retry = () => startTransition(() => { router.refresh(); reset(); });
  return (
    <>
      <h1>{tr('This page didn’t load')}</h1>
      <p className="adm-msg bad">{tr('Something went wrong while loading this page. Nothing was changed. Try again, and if it keeps happening, send the reference below to whoever looks after the system.')}</p>
      <div className="adm-row">
        <button type="button" className="adm-btn" onClick={retry}>{tr('Try again')}</button>
        <a className="adm-btn ghost" href="/staff">{tr('Back to the dashboard')}</a>
      </div>
      {error.digest && <p className="adm-sub" style={{ marginTop: 24 }}>{tr('Reference: {digest}', { digest: error.digest })}</p>}
    </>
  );
}
