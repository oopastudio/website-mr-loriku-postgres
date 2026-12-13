import { assetUrl, settingImage } from '@/lib/format';
import type { SectionProps } from './registry';
import { MlNewsletterPopupClient } from './ml-newsletter-popup.client';
import { MlNewsletter } from './ml-newsletter.client';

// Port of sections/ml-newsletter-popup.liquid: email newsletter popup, separate from the sale
// popup. Trigger/dismiss logic lives in ml-newsletter-popup.client.tsx; the form is the
// ml-newsletter snippet (variant 'newsletter-popup'), posting to /api/newsletter.

export default function MlNewsletterPopup({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  if (!s.enabled || context.template === 'cart' || context.template === 'password') return null;

  const imgSrc = s.image ? settingImage(s.image) : s.asset ? assetUrl(String(s.asset).trim()) : '';

  return (
    <MlNewsletterPopupClient
      days={Number(s.days ?? 14)}
      delay={Number(s.delay ?? 20)}
      scroll={Number(s.scroll ?? 50)}
      sectionId={section.id}
    >
      <button type="button" className="ml-nlp__close" data-close="" data-tone="dark" aria-label="Close dialog">
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" focusable="false">
          <path d="M5 5l10 10M15 5L5 15" />
        </svg>
      </button>
      {imgSrc && (
        <div className="ml-nlp__media" style={{ '--ml-nlp-focus': `${s.focus ?? 50}%` } as React.CSSProperties}>
          { }
          <img src={imgSrc} alt="" loading="lazy" width={1000} height={1250} />
        </div>
      )}
      <div className="ml-nlp__body">
        {s.eyebrow && <p className="ml-eyebrow">{s.eyebrow}</p>}
        <h2 id={`MlNlpTitle-${section.id}`} className="ml-title ml-nlp__title">
          {s.heading}
        </h2>
        {s.text && <div className="ml-nlp__text" dangerouslySetInnerHTML={{ __html: s.text }} />}
        <MlNewsletter variant="newsletter-popup" />
        {s.dismiss_label && (
          <button type="button" className="ml-nlp__dismiss" data-close="">
            {s.dismiss_label}
          </button>
        )}
        <p className="ml-nlp__note">
          {s.note ? `${s.note} ` : ''}See our <a href="/pages/privacy">privacy policy</a>.
        </p>
      </div>
    </MlNewsletterPopupClient>
  );
}
