import type { Metadata, Viewport } from 'next';
import './till.css';

// The till has its own root layout and runs as an installable web app (PWA) that keeps working offline.
export const metadata: Metadata = {
  title: 'Till | Mr. Loriku',
  manifest: '/till.webmanifest',
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: '#0b0b0b', width: 'device-width', initialScale: 1, maximumScale: 1 };

export default function TillRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="till-body">{children}</body>
    </html>
  );
}
