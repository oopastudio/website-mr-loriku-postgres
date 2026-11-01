import type { CSSProperties } from 'react';
import { contrastOverrideCss, rgbTriplet } from '@/components/layout/contrast';
import { resolveLink, stripHtml } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';

// Port of sections/header-announcements.liquid + blocks/_announcement.liquid.
// The configured bar has a single announcement, so there is no autoplay / arrows (that branch needs >1 blocks).

const PALETTE: Record<string, string> = {
  '{{ settings.color_palette.color2 }}': '#DFDFDF',
  '{{ settings.color_palette.color1 }}': '#333333',
  '{{ settings.color_palette.foreground }}': '#000000',
  '{{ settings.color_palette.background }}': '#ffffff',
};
const paletteColor = (v?: string) => (v ? PALETTE[v] ?? v : '');

/** snippets/typography-style.liquid with preset 'custom'. */
function typographyStyle(s: Record<string, string>): Record<string, string> {
  const style: Record<string, string> = {};
  let type = 'body';
  if (s.font_size) {
    const rem = parseFloat(s.font_size);
    type = rem > 4.5 ? 'display' : rem > 3.5 ? 'heading' : 'body';
    style['--font-size'] = s.font_size;
  }
  style['--font-weight'] = s.weight ? s.weight : (s.font ?? '').replace('family', 'weight');
  style['--font-family'] = s.font ?? '';
  style['--text-transform'] = s.case ?? '';
  style['--text-wrap'] = s.wrap || 'pretty';
  style['--letter-spacing'] = `var(--letter-spacing--${type}-${s.letter_spacing ?? ''})`;
  return style;
}

export default function HeaderAnnouncements({ section }: SectionProps) {
  const s = section.settings ?? {};
  const id = section.id;
  const slides = blocksOf(section).filter((b) => stripHtml(String(b.settings?.text ?? '')) !== '');
  const dividerColor = paletteColor(s.divider_color);

  const asideStyle = {
    '--padding-block-start': `${s['padding-block-start'] ?? 0}px`,
    '--padding-block-end': `${s['padding-block-end'] ?? 0}px`,
    '--padding-inline-start': '0px',
    '--padding-inline-end': '0px',
    '--border-bottom-width': `${s.divider_width ?? 0}px`,
    ...(dividerColor ? { '--color-border': dividerColor } : {}),
  } as CSSProperties;

  return (
    <>
      <style>{contrastOverrideCss(id, s.background_color)}</style>
      <div className={`section-background color-custom-${id}`} />
      <aside className={`announcement-bar spacing-style section section--${s.section_width} color-custom-${id}`} style={asideStyle}>
        <announcement-bar-component className="announcement-bar__slider">
          <div className="announcement-bar__slides">
            {slides.map((b, i) => {
              const bs = b.settings ?? {};
              const style = {
                ...typographyStyle(bs),
                ...(bs.text_color ? { '--color': bs.text_color, '--color-rgb': rgbTriplet(bs.text_color) } : {}),
                '--width': '100%',
                '--text-align': 'center',
                '--line-height': '1',
              } as CSSProperties;
              const className = [
                'announcement-bar__slide',
                'text-block',
                `text-block--${b.id}`,
                'text-block--align-center',
                'text-block--full-width',
                'custom-typography',
                bs.font_size !== '' && 'custom-font-size',
                bs.weight !== '' && 'custom-font-weight',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <slideshow-slide key={b.id} className={className} style={style} aria-hidden={i === 0 ? 'false' : 'true'}>
                  <p className="announcement-bar__text" dangerouslySetInnerHTML={{ __html: bs.text }} />
                  {bs.link ? (
                    <a className="announcement-bar__link" href={resolveLink(bs.link)}>
                      <span className="visually-hidden">{stripHtml(bs.text)}</span>
                    </a>
                  ) : null}
                </slideshow-slide>
              );
            })}
          </div>
        </announcement-bar-component>
      </aside>
    </>
  );
}
