import type { CSSProperties } from 'react';
import { getProduct } from '@/lib/catalog';
import { cx, handleize, imageUrl, resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import { featuredImage, imageTagProps, shopImage, themeAsset } from './content-helpers';
import type { SectionProps } from './registry';

// Port of sections/ml-cards.liquid ("Info cards"): heading, optional side photo or background image,
// a grid (or simple list) of cards with an optional picture/link, and a footnote + button.
export default function MlCards({ section }: SectionProps) {
  const s = section.settings ?? {};
  const HeadingTag = (s.heading_tag || 'h2') as 'h2';
  const bg = shopImage(s.background_image);
  const hasBg = !!bg;

  let sideSrc = '';
  let sideAlt = '';
  const sideImg = shopImage(s.side_image);
  if (sideImg) {
    sideSrc = imageUrl(sideImg.src, 1400);
    sideAlt = sideImg.alt;
  } else if (s.side_asset) {
    sideSrc = themeAsset(s.side_asset);
  }

  const style = {
    '--ml-card-ratio': s.card_ratio || '4 / 3',
    '--ml-card-focus': `${s.card_focus ?? 50}%`,
    '--ml-accent': s.accent,
    '--ml-accent-fg': s.style === 'dark' || hasBg ? '#111' : '#fff',
    '--ml-cols': s.columns,
    '--ml-overlay': Number(s.overlay ?? 0) / 100,
  } as CSSProperties;

  const blocks = blocksOf(section);
  const align = s.heading_alignment;

  return (
    <div
      id={s.anchor ? handleize(s.anchor) : undefined}
      className={cx('ml-cards ml-sec', `ml-cards--${s.style}`, hasBg && 'ml-cards--image')}
      style={style}
    >
      {bg && (
        <div className="ml-cards__bg">
          <img
            {...imageTagProps(bg, 2400, [800, 1200, 1800, 2400])}
            sizes="100vw"
            alt=""
            loading="lazy"
          />
        </div>
      )}
      <div
        className={cx(
          'ml-wrap ml-cards__inner',
          sideSrc && 'ml-cards__inner--side',
          sideSrc && `ml-cards__inner--${s.side_position || 'right'}`,
        )}
      >
        {sideSrc && (
          <div className={cx('ml-cards__side', s.side_shape === 'landscape' && 'ml-cards__side--landscape')}>
            <img src={sideSrc} alt={sideAlt} loading="lazy" width={1400} height={1050} />
          </div>
        )}
        <div className="ml-cards__body">
          <div className={`ml-cards__head ml-cards__head--${align}`}>
            {s.eyebrow ? <p className="ml-eyebrow">{s.eyebrow}</p> : null}
            {s.heading ? <HeadingTag className="ml-title">{s.heading}</HeadingTag> : null}
            {s.subheading ? <p className="ml-cards__sub">{s.subheading}</p> : null}
          </div>
          {blocks.length > 0 && (
            <div className="ml-cards__grid">
              {blocks.map((block) => {
                const bs = block.settings ?? {};
                let cardLink = resolveLink(bs.link);
                let mediaSrc = '';
                let mediaAlt = '';
                let mediaFit = 'cover';
                let mediaCaption = '';
                const img = shopImage(bs.image);
                const product = bs.product ? getProduct(bs.product) : undefined;
                const pImg = featuredImage(product);
                if (img) {
                  mediaSrc = imageUrl(img.src, 900);
                  mediaAlt = img.alt || bs.title || '';
                } else if (bs.asset) {
                  mediaSrc = themeAsset(bs.asset);
                  mediaAlt = bs.title || '';
                } else if (product && pImg) {
                  mediaSrc = imageUrl(pImg.src, 600);
                  mediaAlt = product.title;
                  mediaFit = 'contain';
                  mediaCaption = product.title;
                  if (!cardLink) cardLink = `/products/${product.handle}`;
                }
                const Card = (cardLink ? 'a' : 'div') as 'a';
                return (
                  <Card
                    key={block.id}
                    className={cx('ml-card', cardLink && 'ml-card--link', mediaSrc && 'ml-card--media')}
                    href={cardLink || undefined}
                  >
                    {mediaSrc && (
                      <div className={`ml-card__media ml-card__media--${mediaFit}`}>
                        <img src={mediaSrc} alt={mediaAlt} loading="lazy" width={900} height={675} />
                      </div>
                    )}
                    {bs.label ? <div className="ml-card__label">{bs.label}</div> : null}
                    <div className="ml-card__main">
                      {bs.title ? <div className="ml-card__title">{bs.title}</div> : null}
                      {bs.subtitle ? <div className="ml-card__subtitle">{bs.subtitle}</div> : null}
                    </div>
                    {bs.text ? <div className="ml-card__text">{bs.text}</div> : null}
                    {mediaCaption ? <div className="ml-card__example">Example: {mediaCaption}</div> : null}
                    {bs.link ? <span className="ml-card__more">{bs.link_label || 'Learn more'}</span> : null}
                  </Card>
                );
              })}
            </div>
          )}
          {(s.button_label || s.footnote) && (
            <div className={`ml-cards__foot ml-cards__foot--${align}`}>
              {s.footnote ? <p className="ml-cards__note">{s.footnote}</p> : null}
              {s.button_label ? (
                <a className="ml-btn ml-btn--accent" href={resolveLink(s.button_link) || '#'}>
                  {s.button_label}
                </a>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
