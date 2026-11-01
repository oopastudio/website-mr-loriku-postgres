import type { CSSProperties, ReactNode } from 'react';
import type { Settings } from '@/lib/types';

// Small pieces shared by the product page and cart sections (product-information, product-recommendations,
// main-cart). Server- and client-safe: no server-only imports here.

/** The theme's color_palette, used to resolve "{{ settings.color_palette.x }}" setting values. */
const PALETTE: Record<string, string> = {
  background: '#ffffff',
  foreground: '#000000',
  color2: '#DFDFDF',
};

export function resolveColor(value?: string | null): string {
  if (!value) return '';
  const m = value.match(/settings\.color_palette\.(\w+)/);
  return m ? PALETTE[m[1]] ?? '' : value;
}

/** snippets/spacing-style.liquid */
export function spacingStyle(s: Settings): string {
  return ['padding-block-start', 'padding-block-end', 'padding-inline-start', 'padding-inline-end']
    .filter((k) => s[k] !== undefined && s[k] !== null && s[k] !== '')
    .map((k) => {
      const v = Number(s[k]);
      return `--${k}: ${v > 20 ? `max(20px, calc(var(--spacing-scale) * ${v}px))` : `${v}px`};`;
    })
    .join('');
}

/** snippets/gap-style.liquid */
export function gapStyle(value: number | undefined, name = 'gap', min = 24): string {
  if (value === undefined || value === null) return '';
  return value > min ? `--${name}: max(${min}px, calc(var(--gap-scale, 1.0) * ${value}px));` : `--${name}: ${value}px;`;
}

/** Turns a "--a: 1; --b: 2;" string into a React style object (keeps custom properties as-is). */
export function cssVars(str: string): CSSProperties {
  const out: Record<string, string> = {};
  for (const part of str.split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = v;
  }
  return out as CSSProperties;
}

/** snippets/contrast-override.liquid output for a white background (every section here uses the palette background). */
export function ContrastOverride({ id }: { id: string }) {
  const c = `.color-custom-${id}`;
  const css = `${c},${c} .text-block{--color-background:#ffffff;--color-background-rgb:255 255 255;--opacity-5-15:0.05;--opacity-10-25:0.1;--opacity-35-55:0.35;--opacity-40-60:0.4;--opacity-30-60:0.3;--opacity-60:0.6;--color:#000000;--color-rgb:0 0 0;--color-foreground:#000000;--color-foreground-rgb:0 0 0;--color-foreground-muted:rgb(0 0 0 / var(--opacity-muted-text));--color-foreground-subdued:rgb(0 0 0 / var(--opacity-subdued-text));--color-border:var(--palette-darkest);--color-border-rgb:var(--palette-darkest-rgb)}${c}{--input-disabled-background-color:rgb(0 0 0 / var(--opacity-10));--input-disabled-border-color:rgb(0 0 0 / var(--opacity-5));--input-disabled-text-color:rgb(0 0 0 / var(--opacity-50));--checkbox-border:1px solid rgb(0 0 0 / var(--opacity-35-55))}${c}{color:var(--color, var(--color-foreground));background-color:var(--color-background)}`;
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}

/** blocks/text.liquid (snippets/text.liquid) for the settings used in these templates. */
export function TextBlock({ id, settings: s, html }: { id: string; settings: Settings; html: string }) {
  const preset = s.type_preset || 'rte';
  const isRte = preset === 'rte' || preset === 'paragraph';
  const fill = s.width === '100%';
  const className = [
    'spacing-style text-block',
    `text-block--${id}`,
    preset,
    fill && `text-block--align-${s.alignment || 'left'}`,
    fill && s.max_width === 'none' && 'text-block--full-width',
    s.background && 'text-block--background',
    isRte && 'rte',
  ]
    .filter(Boolean)
    .join(' ');
  const style = cssVars(
    `${spacingStyle(s)}--width: ${s.width || 'fit-content'};--max-width: var(--max-width--body-${s.max_width || 'normal'});${
      fill ? `--text-align: ${s.alignment || 'left'};` : ''
    }${s.text_color ? `--color: ${s.text_color};` : ''}`,
  );
  if (preset === 'rte') {
    return <rte-formatter className={className} style={style} dangerouslySetInnerHTML={{ __html: html }} />;
  }
  return <div className={className} style={style} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Wraps rich text the way Shopify's richtext setting does when it is plain text. */
export const asHtml = (text: string) => (/^\s*</.test(text) ? text : `<p>${text}</p>`);

// ---------- Icons (assets/icon-*.svg) ----------

export const IconAddToCart = () => (
  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none">
    <path
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="var(--icon-stroke-width)"
      d="M16.608 9.421V6.906H3.392v8.016c0 .567.224 1.112.624 1.513.4.402.941.627 1.506.627H8.63M8.818 3h2.333c.618 0 1.212.247 1.649.686a2.35 2.35 0 0 1 .683 1.658v1.562H6.486V5.344c0-.622.246-1.218.683-1.658A2.33 2.33 0 0 1 8.82 3"
    />
    <path stroke="currentColor" strokeLinecap="round" strokeWidth="var(--icon-stroke-width)" d="M14.608 12.563v5m2.5-2.5h-5" />
  </svg>
);

export const IconCheckmarkBurst = () => (
  <svg aria-hidden="true" className="checkmark-burst" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <g className="check">
      <circle className="ring" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path className="tick" d="M9 12.75L11.25 15L15 9.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    <g className="burst">
      {Array.from({ length: 8 }, (_, i) => (
        <g key={i} style={{ '--index': i } as CSSProperties}>
          <line className="line" strokeLinecap="round" pathLength={1} x1="12" y1="8.5" x2="12" y2="15.5" stroke="currentColor" />
        </g>
      ))}
    </g>
  </svg>
);

export const AddedBurst = () => (
  <span className="add-to-cart__added">
    <span className="svg-wrapper add-to-cart__added-icon">
      <IconCheckmarkBurst />
    </span>
  </span>
);

export const IconMinus = () => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M2.75 7H11.25" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" strokeLinecap="round" />
  </svg>
);

export const IconPlus = () => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path className="vertical" d="M2.75 7H11.25" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" strokeLinecap="round" />
    <path className="horizontal" d="M7 2.75L7 11.25" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" strokeLinecap="round" />
  </svg>
);

export const IconClose = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M11.1765 12.025C11.4108 12.2594 11.7907 12.2594 12.025 12.025C12.2594 11.7907 12.2594 11.4108 12.025 11.1765L8.84931 8.00078L12.025 4.82505C12.2594 4.59073 12.2594 4.21083 12.025 3.97652C11.7907 3.7422 11.4108 3.7422 11.1765 3.97652L8.00078 7.15225L4.82505 3.97652C4.59073 3.7422 4.21083 3.7422 3.97652 3.97652C3.7422 4.21083 3.7422 4.59073 3.97652 4.82505L7.15225 8.00078L3.97652 11.1765C3.7422 11.4108 3.7422 11.7907 3.97652 12.025C4.21083 12.2594 4.59073 12.2594 4.82505 12.025L8.00078 8.84931L11.1765 12.025Z"
      fill="currentColor"
    />
  </svg>
);

export const IconDelete = () => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      className="remove-icon-bottom"
      d="M11.5 9v4.25M8.5 9v4.25M5.75 12.2V6h8.5c0 2.421 0 3.779 0 6.2 0 .853 0 1.447-.038 1.91-.037.453-.106.714-.207.911a2.498 2.498 0 0 1-.983 1.017c-.197.1-.458.17-.911.207-.463.037-1.057.038-1.91.038h-.4c-.853 0-1.447 0-1.91-.038-.453-.037-.714-.106-.911-.207a2.498 2.498 0 0 1-.984-1.017c-.1-.197-.17-.458-.207-.911C5.75 13.647 5.75 13.053 5.75 12.2z"
      stroke="currentColor"
      strokeWidth="var(--icon-stroke-width)"
      strokeLinecap="round"
    />
    <path className="remove-icon-top" d="M4.25 6h11.5M8 5.25a2 2 0 1 1 4 0" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const IconError = () => (
  <svg aria-hidden="true" className="icon icon-error" viewBox="0 0 13 13">
    <circle cx="6.5" cy="6.5" r="5.5" stroke="#fff" strokeWidth="var(--icon-stroke-width)" />
    <circle cx="6.5" cy="6.5" r="5.5" fill="#EB001B" stroke="#EB001B" strokeWidth=".7" />
    <path fill="#fff" d="m5.874 3.528.1 4.044h1.053l.1-4.044zm.627 6.133c.38 0 .68-.288.68-.656s-.3-.656-.68-.656-.681.288-.681.656.3.656.68.656" />
    <path
      fill="#fff"
      stroke="#EB001B"
      strokeWidth=".7"
      d="M5.874 3.178h-.359l.01.359.1 4.044.008.341h1.736l.008-.341.1-4.044.01-.359H5.873Zm.627 6.833c.56 0 1.03-.432 1.03-1.006s-.47-1.006-1.03-1.006-1.031.432-1.031 1.006.47 1.006 1.03 1.006Z"
    />
  </svg>
);

/** Quantity selector markup (snippets/quantity-selector.liquid), controlled. */
export function QuantitySelector({
  value,
  onChange,
  onCommit,
  disabled,
  min = 1,
  className,
  tag = 'quantity-selector-component',
  variantId,
  inputName = 'quantity',
  cartLine,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  onCommit: (n: number) => void;
  disabled?: boolean;
  min?: number;
  className?: string;
  tag?: 'quantity-selector-component' | 'cart-quantity-selector-component';
  variantId: number;
  inputName?: string;
  cartLine?: number;
  children?: ReactNode;
}) {
  const n = Math.max(min, parseInt(value, 10) || min);
  const inner = (
    <>
      <button className="button quantity-minus button-unstyled" type="button" name="minus" onClick={() => onCommit(Math.max(min, n - 1))}>
        <span className="visually-hidden">Decrease quantity</span>
        <span className="svg-wrapper icon-plus">
          <IconMinus />
        </span>
      </button>
      <input
        type="number"
        name={inputName}
        value={value}
        min={min}
        data-min="1"
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => onCommit(Math.max(min, parseInt(value, 10) || min))}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          }
        }}
        aria-live="polite"
        aria-label="Quantity"
        step="1"
        data-cart-line={cartLine}
        disabled={disabled}
      />
      <button className="button quantity-plus button-unstyled" type="button" name="plus" onClick={() => onCommit(n + 1)}>
        <span className="visually-hidden">Increase quantity</span>
        <span className="svg-wrapper icon-plus">
          <IconPlus />
        </span>
      </button>
    </>
  );
  const cls = `quantity-selector${className ? ` ${className}` : ''}`;
  return (
    <div className="quantity-selector-wrapper">
      {tag === 'cart-quantity-selector-component' ? (
        <cart-quantity-selector-component className={cls} data-variant-id={variantId}>
          {inner}
        </cart-quantity-selector-component>
      ) : (
        <quantity-selector-component className={cls} data-variant-id={variantId}>
          {inner}
        </quantity-selector-component>
      )}
      {children}
    </div>
  );
}
