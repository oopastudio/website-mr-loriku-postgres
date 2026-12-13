'use client';

// Last-resort error page: a root layout itself failed, so none of the site's CSS or layout is here. It brings
// its own <html> and <body> with inline styles and gives a way back (pre-production test 13 Dec, #12).
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, boxSizing: 'border-box', fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', background: '#f6f7f8', color: '#11171a' }}>
        <main style={{ width: '100%', maxWidth: 432, background: '#fff', borderRadius: 16, padding: 32, boxSizing: 'border-box', boxShadow: '0 8px 32px rgba(0, 0, 0, .08)', textAlign: 'center' }}>
          <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" width={208} height={53} style={{ display: 'block', margin: '0 auto 24px', height: 'auto' }} />
          <h1 style={{ fontSize: 20, margin: '0 0 8px' }}>Something went wrong</h1>
          <p style={{ margin: '0 0 24px', color: '#4c5860', fontSize: 16, lineHeight: 1.5 }}>Sorry, this page didn’t load. Please try again, or go back to the home page.</p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => reset()} style={{ minHeight: 44, padding: '0 20px', border: 0, borderRadius: 8, background: '#ff3c00', color: '#fff', font: 'inherit', fontWeight: 700, cursor: 'pointer' }}>Try again</button>
            <a href="/" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 20px', border: '1px solid #c5ccd1', borderRadius: 8, color: '#11171a', fontWeight: 700, textDecoration: 'none' }}>Go to the home page</a>
          </div>
          {error.digest && <p style={{ margin: '24px 0 0', fontSize: 13, color: '#4c5860' }}>Reference: {error.digest}</p>}
        </main>
      </body>
    </html>
  );
}
