// Port of snippets/contrast-override.liquid (preset 'content') and snippets/brightness-opacities.liquid:
// the CSS a section prints for its custom background/text colours, scoped to .color-custom-{id}.

const PAGE_TEXT_COLOR = '#000000'; // settings.page_text_color (color_palette.foreground)

function parseHex(color: string): [number, number, number] | null {
  const m = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

/** Liquid's color_brightness (perceived brightness 0-255). */
export function colorBrightness(color: string): number {
  const rgb = parseHex(color);
  if (!rgb) return 255;
  return (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000;
}

function luminance(color: string): number {
  const rgb = parseHex(color) ?? [255, 255, 255];
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Liquid's color_contrast (WCAG ratio). */
export function colorContrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** "255 255 255" for "#ffffff" ({{ color.rgb }}). */
export function rgbTriplet(color: string): string {
  return (parseHex(color) ?? [0, 0, 0]).join(' ');
}

function opacities(background: string): string {
  const dark = colorBrightness(background) < 64;
  const [a, b, c, d, e] = dark ? [0.15, 0.25, 0.55, 0.6, 0.6] : [0.05, 0.1, 0.35, 0.4, 0.3];
  return `--opacity-5-15: ${a}; --opacity-10-25: ${b}; --opacity-35-55: ${c}; --opacity-40-60: ${d}; --opacity-30-60: ${e}; --opacity-60: 0.6;`;
}

/** CSS for {% render 'contrast-override', background_color, text_color, section_id %}, or '' when nothing is printed. */
export function contrastOverrideCss(id: string, background?: string | null, textColor?: string | null): string {
  const sel = `.color-custom-${id}`;
  if (background && parseHex(background)) {
    const darkest = colorBrightness(background) > 128;
    const contrastVar = darkest ? 'var(--palette-darkest)' : 'var(--palette-lightest)';
    const contrastRgb = darkest ? 'var(--palette-darkest-rgb)' : 'var(--palette-lightest-rgb)';
    let text: string;
    let textRgb: string;
    if (textColor) {
      text = textColor;
      textRgb = rgbTriplet(textColor);
    } else if (colorContrast(background, PAGE_TEXT_COLOR) >= 4.5) {
      text = PAGE_TEXT_COLOR;
      textRgb = rgbTriplet(PAGE_TEXT_COLOR);
    } else {
      text = contrastVar;
      textRgb = contrastRgb;
    }
    return `${sel}, ${sel} .text-block {
  --color-background: ${background};
  --color-background-rgb: ${rgbTriplet(background)};
  ${opacities(background)}
  --color: ${text};
  --color-rgb: ${textRgb};
  --color-foreground: ${text};
  --color-foreground-rgb: ${textRgb};
  --color-foreground-muted: rgb(${textRgb} / var(--opacity-muted-text));
  --color-foreground-subdued: rgb(${textRgb} / var(--opacity-subdued-text));
  --color-border: ${contrastVar};
  --color-border-rgb: ${contrastRgb};
}
${sel} {
  --input-disabled-background-color: rgb(${textRgb} / var(--opacity-10));
  --input-disabled-border-color: rgb(${textRgb} / var(--opacity-5));
  --input-disabled-text-color: rgb(${textRgb} / var(--opacity-50));
  --checkbox-border: 1px solid rgb(${textRgb} / var(--opacity-35-55));
}
${sel} {
  color: var(--color, var(--color-foreground));
  background-color: var(--color-background);
}`;
  }
  if (textColor) {
    const rgb = rgbTriplet(textColor);
    return `${sel}, ${sel} .text-block {
  --color: ${textColor}; --color-rgb: ${rgb};
  --color-foreground: ${textColor}; --color-foreground-rgb: ${rgb};
  --color-foreground-muted: rgb(${rgb} / var(--opacity-muted-text));
  --color-foreground-subdued: rgb(${rgb} / var(--opacity-subdued-text));
}
${sel} {
  --input-disabled-background-color: rgb(${rgb} / var(--opacity-10));
  --input-disabled-border-color: rgb(${rgb} / var(--opacity-5));
  --input-disabled-text-color: rgb(${rgb} / var(--opacity-50));
  --checkbox-border: 1px solid rgb(${rgb} / var(--opacity-35-55));
}
${sel} { color: var(--color-foreground); }
${sel} .text-block, ${sel} .custom-typography { color: var(--color, var(--color-foreground)); }`;
  }
  return '';
}
