import { cx } from '@/lib/format';
import { ContrastOverride, ThemeBlocks, layoutPanelStyle, spacingStyle, themeValue } from './content-helpers';
import type { SectionProps } from './registry';

// Port of Horizon sections/main-404.liquid: "Page not found" text blocks and a button, centred.
export default function Main404({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const bg = themeValue(s.background_color);
  const custom = bg ? `color-custom-${section.id}` : '';
  return (
    <>
      {bg && <ContrastOverride id={section.id} background={bg} />}
      <div className={cx('section-background', custom)} />
      <div
        className={cx(
          'section',
          `section--${s.section_width}`,
          custom,
          s.section_height ? `section--height-${s.section_height}` : '',
        )}
      >
        <div>
          <div
            className="spacing-style layout-panel-flex layout-panel-flex--column section-content-wrapper mobile-column"
            style={{ ...layoutPanelStyle(s), ...spacingStyle(s) }}
          >
            <ThemeBlocks block={section} ctx={{ sectionId: section.id, pageTitle: context.page?.title }} />
          </div>
        </div>
      </div>
    </>
  );
}
