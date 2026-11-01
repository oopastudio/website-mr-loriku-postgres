import type { CSSProperties, ReactNode } from 'react';
import { cx, resolveLink } from '@/lib/format';
import { loadTemplate, sectionsOf } from '@/lib/theme';
import { ContrastOverride, Overlay, ThemeBlocks, imageTagProps, layoutPanelStyle, shopImage, spacingStyle, themeValue, type Img } from './content-helpers';
import type { SectionProps } from './registry';

// Port of Horizon sections/hero.liquid, limited to what the templates use: image media (one or two,
// optional custom mobile images), solid/gradient overlay, height, width, padding, optional full link,
// and the text / button / group blocks. Video media and the blurred reflection are not ported.

const WIDTHS = [832, 1200, 1600, 1920, 2560, 3840];
const MOBILE_WIDTHS = [416, 600, 800, 1200, 1600];

export default function Hero({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const img1 = s.media_type_1 === 'image' ? shopImage(s.image_1) : null;
  const img2 = s.media_type_2 === 'image' ? shopImage(s.image_2) : null;
  const customMobile = !!s.custom_mobile_media;
  const m1 = customMobile && s.media_type_1_mobile === 'image' ? shopImage(s.image_1_mobile) : null;
  const m2 = customMobile && s.media_type_2_mobile === 'image' ? shopImage(s.image_2_mobile) : null;
  const mediaCount = (img1 ? 1 : 0) + (img2 ? 1 : 0);
  let mediaCountMobile = (m1 ? 1 : 0) + (m2 ? 1 : 0);

  const desktopClass = cx(
    'hero__media-wrapper hero__media-wrapper--desktop',
    (!customMobile || mediaCountMobile === 0) && 'hero__media-wrapper--mobile',
  );
  const mobileClass = 'hero__media-wrapper hero__media-wrapper--mobile';
  const widthDesktop = img1 && img2 ? '50vw' : '100vw';
  const fallback = !customMobile || mediaCountMobile === 0 || mediaCount === 0;
  if (fallback) mediaCountMobile = mediaCount;
  const widthMobile = fallback ? widthDesktop : s.stack_media_on_mobile || !m1 || !m2 ? '100vw' : '50vw';
  const sizes = `(min-width: 750px) ${widthDesktop}, ${widthMobile}`;
  // The first section of the page loads its image eagerly
  const fetchPriority: 'high' | 'auto' = isFirst(section.id, context.template) ? 'high' : 'auto';

  const desktopImg = (img: Img, n: number) => (
    <img
      {...imageTagProps(img, 3840, WIDTHS)}
      width={img.width}
      height={img.height}
      alt={img.alt}
      className="hero__media"
      sizes={sizes}
      fetchPriority={fetchPriority}
      data-testid={`hero-desktop-image-${n}`}
    />
  );
  const slot = (img: Img | null, mobile: Img | null, n: number): ReactNode => {
    if (img && mobile) {
      return (
        <picture data-testid={`hero-picture-${n}`} className="hero__media">
          <source
            media="(max-width: 749px)"
            srcSet={imageTagProps(mobile, 1600, MOBILE_WIDTHS).srcSet ?? mobile.src}
            sizes={widthMobile}
            width={mobile.width}
            height={mobile.height}
          />
          {desktopImg(img, n)}
        </picture>
      );
    }
    return (
      <>
        {img && <div className={desktopClass}>{desktopImg(img, n)}</div>}
        {mediaCount > 0 && mediaCountMobile > 0 && mobile && !img && (
          <div className={mobileClass}>
            <img
              {...imageTagProps(mobile, 1600, MOBILE_WIDTHS)}
              width={mobile.width}
              height={mobile.height}
              alt={mobile.alt}
              className="hero__media"
              sizes={widthMobile}
              fetchPriority={fetchPriority}
              data-testid={`hero-mobile-image-${n}`}
            />
          </div>
        )}
      </>
    );
  };

  const bg = themeValue(s.background_color);
  const minHeight =
    s.section_height === 'custom'
      ? `${s.section_height_custom}svh`
      : s.section_height === 'full-screen'
        ? '100svh'
        : `var(--section-height-${s.section_height})`;
  const heroStyle = {
    '--hero-border-style': s.border ?? '',
    '--hero-border-width': `${s.border_width ?? ''}px`,
    '--hero-border-opacity': `${s.border_opacity ?? ''}%`,
    '--blur-opacity': Number(s.reflection_opacity ?? 0) / 100,
    '--hero-min-height': minHeight,
  } as CSSProperties;
  const gridStyle = {
    '--hero-media-count': mediaCount,
    '--hero-media-count-mobile': mediaCountMobile,
    ...(img1 ? { '--hero-media-aspect-ratio': img1.aspect } : {}),
  } as CSSProperties;
  const link = resolveLink(s.link);
  const blockCount = section.block_order?.length ?? Object.keys(section.blocks ?? {}).length;

  return (
    <>
      {bg && <ContrastOverride id={section.id} background={bg} />}
      <div
        id={`Hero-${section.id}`}
        className={cx(
          'hero',
          bg && `color-custom-${section.id}`,
          blockCount === 0 && s.section_height === 'auto' && 'hero--no-blocks-auto-height',
          s.stack_media_on_mobile && 'hero--stack-mobile',
        )}
        style={heroStyle}
      >
        <div className="hero__container spacing-style section section--full-width" style={spacingStyle(s)}>
          {link ? (
            <a href={link} className="hero__link" {...(s.open_in_new_tab ? { target: '_blank', rel: 'noopener' } : {})} />
          ) : null}
          <div className="hero__media-grid" style={gridStyle} data-testid="hero-media-wrapper">
            {s.toggle_overlay ? <Overlay settings={s} /> : null}
            {slot(img1, m1, 1)}
            {slot(img2, m2, 2)}
          </div>
          <div
            className={cx(
              'hero__content-wrapper layout-panel-flex',
              `layout-panel-flex--${s.content_direction}`,
              s.vertical_on_mobile && 'mobile-column',
              'section-content-wrapper',
              s.section_width,
            )}
            style={layoutPanelStyle(s)}
          >
            <ThemeBlocks block={section} ctx={{ sectionId: section.id, pageTitle: context.page?.title }} />
          </div>
        </div>
      </div>
    </>
  );
}

/** section.index == 1: this hero is the first section of its template. */
function isFirst(id: string, templateName: string) {
  const [type, ...rest] = templateName.split('.');
  const { template } = loadTemplate(type, rest.join('.') || null);
  return sectionsOf(template)[0]?.id === id;
}
