import type { CSSProperties } from 'react';
import type { SectionProps } from './registry';
import { ContrastOverride, spacingStyle } from './content-helpers';
import { searchProducts } from '@/lib/catalog';
import { iconHtml } from '@/components/collection/icons';
import type { Settings } from '@/lib/types';

// sections/search-header.liquid: the heading block (blocks/_heading.liquid -> snippets/text.liquid)
// and the search input block (blocks/_search-input.liquid). The form submits to /search with GET,
// like the theme; the Clear link resets the terms.

type Style = CSSProperties & Record<`--${string}`, string | number | undefined>;

function headingClasses(id: string, s: Settings) {
  const classes = ['spacing-style', 'text-block', `text-block--${id}`, s.type_preset ?? 'h2'];
  if ((s.width ?? '100%') === '100%') classes.push(`text-block--align-${s.alignment ?? 'left'}`);
  return classes.join(' ');
}

export default function SearchHeader({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const id = section.id;
  const bg = s.background_color;
  const terms = (context.searchTerms ?? '').trim();
  const performed = terms !== '';
  const heading = section.blocks?.heading?.settings ?? {};
  const input = section.blocks?.search?.settings ?? {};
  const noResults = performed && searchProducts(terms).length === 0;

  const headingStyle: Style = {
    '--padding-block-start': `${heading['padding-block-start'] ?? 0}px`,
    '--padding-block-end': `${heading['padding-block-end'] ?? 0}px`,
    '--padding-inline-start': `${heading['padding-inline-start'] ?? 0}px`,
    '--padding-inline-end': `${heading['padding-inline-end'] ?? 0}px`,
    '--width': '100%',
    '--max-width': `var(--max-width--body-${heading.max_width ?? ''})`,
    '--text-align': heading.alignment ?? 'left',
  };
  const inputStyle: Style = {
    '--size-style-width': input.width === 'custom' ? `${input.custom_width}%` : input.width === 'fill' ? '100%' : input.width,
    '--size-style-height': '',
  };

  return (
    <>
      {bg && <ContrastOverride id={id} background={bg} />}
      <div className={`section-background${bg ? ` color-custom-${id}` : ''}`} />
      <div className={`section section--page-width${bg ? ` color-custom-${id}` : ''}`}>
        <div className="spacing-style search-page__header" style={{ '--horizontal-alignment': s.alignment, ...spacingStyle(s) } as Style}>
          <div className={headingClasses(`${id}__heading`, heading)} style={headingStyle}>
            <h1 style={{ fontSize: 'var(--font-h3--size)', lineHeight: 'var(--font-h3--line-height)', letterSpacing: 'var(--font-h3--letter-spacing)' }}>{performed ? 'Search results' : 'Search'}</h1>
          </div>

          <form action="/search" method="get" role="search" className="search-page-input__parent">
            <search-page-input-component style={inputStyle}>
              <label htmlFor={`SearchPageInput--${id}__search`} className="visually-hidden">
                Search
              </label>
              <span className="svg-wrapper search__icon" dangerouslySetInnerHTML={iconHtml('search')} />
              <input name="type" value="product" type="hidden" />
              <input className="search-page-input" id={`SearchPageInput--${id}__search`} type="search" name="q" defaultValue={terms} placeholder="Search" key={terms} />
              <a href="/search?type=product&q=" className="search__reset-button" aria-label="Reset search">
                <span className="svg-wrapper search__reset-button-icon" dangerouslySetInnerHTML={iconHtml('reset')} />
                <span className="search__reset-button-text">Clear</span>
              </a>
            </search-page-input-component>
            {noResults && (
              <div className="search-results__no-results">
                {/* A long query wraps instead of widening the page (QA loop 2026-12-03, W4-16) */}
                <p style={{ overflowWrap: 'anywhere' }}>{`No results found for "${terms}". Check the spelling or use a different word or phrase.`}</p>
              </div>
            )}
          </form>
        </div>
      </div>
    </>
  );
}
