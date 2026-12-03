import type { CSSProperties } from 'react';
import { SantaHat } from '@/components/layout/ChristmasDecor';
import { settingImage } from '@/lib/format';
import { christmasDecorOn } from '@/lib/seasonal';
import { themeSettings } from '@/lib/theme';
import { FocusMode } from './FocusMode.client';

// (Han, 3 Dec 2026: the wizard is a focused page.) The shop's header, footer, WhatsApp bubble and popups are hidden
// while ordering; this slim bar keeps the logo (home), help on WhatsApp and a way back to the shop. Leaving with
// unsaved choices goes through the wizard's leave confirmation, which catches these links too.
export function FocusBar() {
  const s = themeSettings();
  const logo = settingImage(s.logo as string | undefined);
  // The same logo, size and seasonal hat as the shop header (components/sections/header.tsx)
  const h = Number(s.logo_height ?? 36), hm = Number(s.logo_height_mobile ?? 28), aspect = 1922 / 1687;
  const size = { '--fb-logo-h': `${h}px`, '--fb-logo-h-m': `${hm}px` } as CSSProperties;
  const xmas = christmasDecorOn();
  const wa = String(s.ml_whatsapp || '67074077799').replace(/[+\s]/g, '');
  const text = new URLSearchParams({ text: 'Hi Mr. Loriku, I have a question about an embroidery order' }).toString();
  return (
    <>
      <FocusMode />
      <header className="ml-focusbar">
        <div className="ml-wrap ml-focusbar__in">
          <a href="/" className="ml-focusbar__logo" aria-label="Mr. Loriku home">
            <span className={xmas ? 'ml-xmas-logo' : undefined} style={size}>
              {logo ? <img src={logo} alt="Mr. Loriku - Home" width={Math.round(h * aspect)} height={h} /> : 'Mr. Loriku'}
              {xmas ? <SantaHat /> : null}
            </span>
          </a>
          <nav className="ml-focusbar__links" aria-label="Help">
            <a href={`https://wa.me/${wa}?${text}`} target="_blank" rel="noopener">Need help? <span>WhatsApp us</span></a>
            <a href="/collections/all">Back to shop</a>
          </nav>
        </div>
      </header>
    </>
  );
}
