import { settingImage } from '@/lib/format';
import { themeSettings } from '@/lib/theme';
import { FocusMode } from './FocusMode.client';

// (Han, 3 Dec 2026: the wizard is a focused page.) The shop's header, footer, WhatsApp bubble and popups are hidden
// while ordering; this slim bar keeps the logo (home), help on WhatsApp and a way back to the shop. Leaving with
// unsaved choices goes through the wizard's leave confirmation, which catches these links too.
export function FocusBar() {
  const s = themeSettings();
  const logo = settingImage(s.logo as string | undefined);
  const wa = String(s.ml_whatsapp || '67074077799').replace(/[+\s]/g, '');
  const text = new URLSearchParams({ text: 'Hi Mr. Loriku, I have a question about an embroidery order' }).toString();
  return (
    <>
      <FocusMode />
      <header className="ml-focusbar">
        <div className="ml-wrap ml-focusbar__in">
          <a href="/" className="ml-focusbar__logo" aria-label="Mr. Loriku home">
            {logo ? <img src={logo} alt="Mr. Loriku" height={32} /> : 'Mr. Loriku'}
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
