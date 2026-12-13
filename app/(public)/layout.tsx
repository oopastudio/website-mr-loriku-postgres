import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Sections } from '@/components/Sections';
import { GlobalOverlays } from '@/components/layout/GlobalOverlays';
import { SmoothNav } from '@/components/layout/SmoothNav.client';
import { CartProvider } from '@/lib/cart';
import { loadGroup } from '@/lib/theme';
import { freshCatalog } from '@/lib/catalog-sync';
import { christmasDecorOn } from '@/lib/seasonal';
import '../globals.css';

export const metadata: Metadata = {
  title: { default: 'Mr. Loriku', template: '%s | Mr. Loriku' },
  description: 'Uniforms, workwear, PPE and branding in Dili, Timor-Leste.',
};

// Sets <body data-page> (lib/format.ts pageKind) and the embroidery wizard's focus mode from the address before the
// first paint; SmoothNav keeps both current on in-page navigation. Done in the browser so this layout doesn't read
// the request and the shop pages can be cached (pre-production test #6, 13 Dec 2026).
const PAGE_SCRIPT = `(function(){var p=location.pathname,b=document.body;
b.dataset.page=p.indexOf('/products/')===0?'product':p.indexOf('/account')===0?'account':p.indexOf('/collections')===0||p.indexOf('/industries/')===0?'collection':p==='/'?'index':'other';
if(/^\\/embroidery(\\/|$)/.test(p))b.classList.add('ml-focus');})();`;

// Mirrors layout/theme.liquid: header group, main content, footer group, then global overlays.
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await freshCatalog(); // reload the catalogue first if it changed or is over a minute old (lib/catalog-sync.ts)
  const context = { template: 'layout', path: '/', searchParams: {} };

  return (
    <html lang="en">
      {/* suppressHydrationWarning: PAGE_SCRIPT sets data-page and ml-focus before React hydrates */}
      <body className={`page-width-narrow card-hover-effect-scale${christmasDecorOn() ? ' ml-xmas' : ''}`} suppressHydrationWarning>
        <script dangerouslySetInnerHTML={{ __html: PAGE_SCRIPT }} />
        <a className="skip-to-content-link button-secondary" href="#MainContent">
          Skip to content
        </a>
        <CartProvider>
          <div className="page-wrapper">
            <div id="header-group">
              <Sections template={loadGroup('header-group')} context={context} group="header-group" />
            </div>
            <main id="MainContent" className="content-for-layout" role="main">
              {children}
            </main>
            <footer>
              <Sections template={loadGroup('footer-group')} context={context} group="footer-group" />
            </footer>
          </div>
          <GlobalOverlays />
          <Suspense fallback={null}>
            <SmoothNav />
          </Suspense>
        </CartProvider>
      </body>
    </html>
  );
}
