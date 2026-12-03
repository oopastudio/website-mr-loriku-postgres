import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { Suspense } from 'react';
import { Sections } from '@/components/Sections';
import { GlobalOverlays } from '@/components/layout/GlobalOverlays';
import { SmoothNav } from '@/components/layout/SmoothNav.client';
import { CartProvider } from '@/lib/cart';
import { loadGroup } from '@/lib/theme';
import { pageKind } from '@/lib/format';
import { christmasDecorOn } from '@/lib/seasonal';
import '../globals.css';

export const metadata: Metadata = {
  title: { default: 'Mr. Loriku', template: '%s | Mr. Loriku' },
  description: 'Uniforms, workwear, PPE and branding in Dili, Timor-Leste.',
};

// Mirrors layout/theme.liquid: header group, main content, footer group, then global overlays.
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const path = (await headers()).get('x-pathname') ?? '/';
  const context = { template: 'layout', path, searchParams: {} };

  return (
    <html lang="en">
      <body className={`page-width-narrow card-hover-effect-scale${christmasDecorOn() ? ' ml-xmas' : ''}${/^\/embroidery(\/|$)/.test(path) ? ' ml-focus' : ''}`} data-page={pageKind(path)}>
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
