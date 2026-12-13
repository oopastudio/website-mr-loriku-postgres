import type { Metadata } from 'next';
import './admin.css';
import { AdminSelects } from './AdminSelects.client';
import { AdminScrollRegions } from './AdminScrollRegions.client';

// The back office has its own root layout: none of the storefront's theme, scripts or overlays load here.
export const metadata: Metadata = {
  title: { default: 'Back office', template: '%s | Mr. Loriku back office' },
  robots: { index: false, follow: false },
};

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="adm">{children}<AdminSelects /><AdminScrollRegions /></body>
    </html>
  );
}
