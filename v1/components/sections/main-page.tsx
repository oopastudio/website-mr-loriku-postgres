import { cx } from '@/lib/format';
import { ContrastOverride, ThemeBlocks, layoutPanelStyle, spacingStyle, themeValue } from './content-helpers';
import type { SectionProps } from './registry';

// Port of Horizon sections/main-page.liquid: the page title (text block with {{ closest.page.title }})
// and the page body (page-content block, rich text from the page).
export default function MainPage({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const bg = themeValue(s.background_color);
  const custom = bg ? `color-custom-${section.id}` : '';
  return (
    <>
      {bg && <ContrastOverride id={section.id} background={bg} />}
      <div className={cx('section-background', custom)} />
      <div className={cx('section page-width-content', custom)}>
        <div
          className="spacing-style layout-panel-flex layout-panel-flex--column section-content-wrapper mobile-column"
          style={{ ...layoutPanelStyle(s), ...spacingStyle(s) }}
        >
          <ThemeBlocks
            block={section}
            ctx={{ sectionId: section.id, pageTitle: context.page?.title, pageBody: context.page?.body }}
          />
        </div>
      </div>
    </>
  );
}
