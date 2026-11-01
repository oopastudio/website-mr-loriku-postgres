import type { CSSProperties, ReactNode } from 'react';
import { getProduct } from '@/lib/catalog';
import { handleize, imageUrl, resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import { featuredImage, imageTagProps, shopImage } from './content-helpers';
import { MlCertGridElement } from './ml-cert-grid.client';
import type { SectionProps } from './registry';

// Port of sections/ml-cert-grid.liquid ("Certification grid"): a dark, endlessly looping row of tiles,
// each one a standard with a photo/product that zooms into the proof spot on hover (tap on touch).
// The Liquid's JS clones the tiles on both sides; here the copies are rendered on the server
// (aria-hidden, links out of the tab order) and ml-cert-grid.client.tsx does the looping, arrows and drag.

/** {{ n | divided_by: 100.0 }} as Liquid prints it (2.0, 2.2, 2.45). */
const liquidFloat = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export default function MlCertGrid({ section }: SectionProps) {
  const s = section.settings ?? {};
  const HeadingTag = (s.heading_tag || 'h2') as 'h2';
  const blocks = blocksOf(section);

  const tile = (block: (typeof blocks)[number], copyOf?: 'before' | 'after'): ReactNode => {
    const copy = !!copyOf;
    const bs = block.settings ?? {};
    const p = bs.product ? getProduct(bs.product) : undefined;
    const photo = shopImage(bs.image);
    const pImg = featuredImage(p);
    let media: ReactNode = null;
    if (photo) {
      // Large sizes: the zoom enlarges the picture up to about 3x
      media = (
        <img
          {...imageTagProps(photo, 2880, [1000, 1600, 2400, 2880])}
          alt={photo.alt || bs.title || ''}
          loading="lazy"
          sizes="(min-width: 1100px) 66vw, (min-width: 750px) 100vw, 200vw"
        />
      );
    } else if (p && pImg) {
      media = <img src={imageUrl(pImg.src, 1600)} alt={pImg.alt || p.title} loading="lazy" width={1600} height={1600} />;
    }
    const link = resolveLink(bs.link) || (p ? `/products/${p.handle}` : '');
    const style = {
      '--x': `${bs.zoom_x ?? 50}%`,
      '--y': `${bs.zoom_y ?? 50}%`,
      '--z': liquidFloat(Number(bs.zoom ?? 240) / 100),
    } as CSSProperties;
    return (
      <article
        key={`${copyOf ?? 'tile'}-${block.id}`}
        className={`ml-cg__tile${photo ? ' ml-cg__tile--photo' : ''}`}
        style={style}
        {...(copy ? { 'aria-hidden': true, 'data-copy': '' } : {})}
      >
        <div className="ml-cg__media">{media}</div>
        <span className="ml-cg__shade" aria-hidden="true" />
        {link ? (
          <a className="ml-cg__link" href={link} tabIndex={copy ? -1 : undefined}>
            <span className="visually-hidden">
              {bs.title}
              {p ? `: ${p.title}` : null}
            </span>
          </a>
        ) : null}
        <div className="ml-cg__foot">
          <h3 className="ml-cg__title">{bs.title}</h3>
          {bs.subtitle ? <p className="ml-cg__subtitle">{bs.subtitle}</p> : null}
          {bs.text ? <p className="ml-cg__text">{bs.text}</p> : null}
          {p ? <p className="ml-cg__example">Example: {p.title}</p> : null}
        </div>
      </article>
    );
  };

  const loop = blocks.length > 1;
  return (
    <div id={s.anchor ? handleize(s.anchor) : undefined} className="ml-cg ml-sec">
      <div className={`ml-wrap ml-cg__head ml-cg__head--${s.heading_alignment}`}>
        {s.eyebrow ? <p className="ml-eyebrow ml-cg__eyebrow">{s.eyebrow}</p> : null}
        {s.heading ? <HeadingTag className="ml-title">{s.heading}</HeadingTag> : null}
        {s.subheading ? <p className="ml-cg__sub">{s.subheading}</p> : null}
        <div className="ml-cg__nav">
          <button type="button" className="ml-cg__arrow" data-dir="-1" aria-label="Previous certifications">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <button type="button" className="ml-cg__arrow" data-dir="1" aria-label="Next certifications">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      </div>

      {blocks.length > 0 && (
        <MlCertGridElement label={s.heading || 'Certifications'}>
          {loop && blocks.map((b) => tile(b, 'before'))}
          {blocks.map((b) => tile(b))}
          {loop && blocks.map((b) => tile(b, 'after'))}
        </MlCertGridElement>
      )}
    </div>
  );
}
