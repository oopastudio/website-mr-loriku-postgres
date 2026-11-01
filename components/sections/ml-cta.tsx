import { resolveLink } from '@/lib/format';
import type { SectionProps } from './registry';

// Port of sections/ml-cta.liquid ("Call to action" panel).
export default function MlCta({ section }: SectionProps) {
  const s = section.settings ?? {};
  return (
    <div className="ml-cta ml-sec">
      <div className="ml-wrap">
        <div className="ml-cta__panel">
          <div className="ml-cta__copy">
            {s.eyebrow ? <p className="ml-cta__eyebrow">{s.eyebrow}</p> : null}
            <h2 className="ml-title">{s.heading}</h2>
            {s.text ? <div className="ml-cta__text" dangerouslySetInnerHTML={{ __html: s.text }} /> : null}
          </div>
          <div className="ml-cta__actions">
            {s.button_label ? (
              <a className="ml-cta__btn" href={resolveLink(s.button_link) || undefined}>
                {s.button_label}
              </a>
            ) : null}
            {s.button2_label ? (
              <a className="ml-cta__btn ml-cta__btn--ghost" href={resolveLink(s.button2_link) || undefined}>
                {s.button2_label}
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
