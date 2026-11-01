import type { CSSProperties } from 'react';
import { cx, handleize, resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import { imageTagProps, shopImage } from './content-helpers';
import type { SectionProps } from './registry';

// Port of sections/ml-story.liquid ("Our story"): intro text beside a photo, then milestones.
export default function MlStory({ section }: SectionProps) {
  const s = section.settings ?? {};
  const HeadingTag = (s.heading_tag || 'h2') as 'h2';
  const compact = s.layout === 'compact';
  const img = shopImage(s.image);
  const blocks = blocksOf(section);
  const href = resolveLink(s.button_link) || '#';

  return (
    <div
      id={s.anchor ? handleize(s.anchor) : undefined}
      className={cx('ml-story ml-sec', compact && 'ml-story--compact')}
      style={{ '--ml-accent': s.accent } as CSSProperties}
    >
      <div className="ml-wrap">
        <div className="ml-story__top">
          <div className="ml-story__intro">
            {s.eyebrow ? <p className="ml-eyebrow">{s.eyebrow}</p> : null}
            <HeadingTag className="ml-title">
              {s.heading}
              {s.highlight ? ` ${s.highlight}` : null}
            </HeadingTag>
            {s.tagline ? <p className="ml-story__tagline">{s.tagline}</p> : null}
            {s.body ? <div className="ml-story__body" dangerouslySetInnerHTML={{ __html: s.body }} /> : null}
            {s.button_label ? (
              <a className={compact ? 'ml-story__link' : 'ml-btn'} href={href}>
                {s.button_label}
              </a>
            ) : null}
          </div>
          <div className="ml-story__media">
            {img ? (
              <img
                {...imageTagProps(img, 1400, [600, 900, 1200, 1400])}
                alt={img.alt}
                loading="lazy"
                sizes="(min-width: 750px) 50vw, 100vw"
              />
            ) : (
              <svg className="ml-placeholder" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 525.5 525.5" aria-hidden="true">
                <rect width="525.5" height="525.5" fill="#f2f2f2" />
              </svg>
            )}
          </div>
        </div>
        {blocks.length > 0 && (
          <div className="ml-story__timeline">
            {blocks.map((b) => (
              <div className="ml-story__step" key={b.id}>
                <div className="ml-story__year">{b.settings?.year}</div>
                <div className="ml-story__title">{b.settings?.title}</div>
                <div className="ml-story__text">{b.settings?.text}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
