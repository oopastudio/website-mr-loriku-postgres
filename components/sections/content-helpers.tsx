import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import type { CSSProperties, ReactNode } from 'react';
import { blocksOf, themeSettings } from '@/lib/theme';
import { imageUrl, resolveLink, settingImage, srcSet } from '@/lib/format';
import type { Block, Product, Settings } from '@/lib/types';

// Shared helpers for the content-page sections (ml-cards, ml-story, hero, main-page, main-404, ...).
// - shopImage(): image_picker values -> local file with its real size and the alt text it has in Shopify Files
// - Horizon theme blocks used inside those sections: text, button, group, page-content
// - Liquid snippets: spacing-style, layout-panel-style, size-style, overlay, contrast-override

// ---------- Images ----------

/** Alt text of the Shopify Files images (Files metadata, read from the live theme's rendered pages). */
const SHOP_IMAGE_ALT: Record<string, string> = {
  'image_b55d5b37-5f40-43c5-8e27-5fb024387260.png': 'Mr. Loriku - Home',
  'ml-about-shop-interior.jpg': 'Inside the Mr. Loriku shop: hi vis shirts, hard hats and workwear on display',
  'ml-banner-corporate-v7.jpg': 'Manager in a navy Firenze shirt presenting to two officials in Arden blazers in a Dili boardroom',
  'ml-banner-hi-vis-v9.jpg': 'Road crew in orange and navy hi vis shirts and navy work pants, helmets with face shields down and earmuffs, clearing a fallen tree',
  'ml-banner-safety-boots-v8.jpg': 'Close-up of Hard Yakka Gravel steel toe safety boots on a scaffold ladder',
  'ml-banner-tactical-v8.jpg': 'Close-protection officers in black 5.11 uniforms and carriers escorting a client to a vehicle',
  'ml-banner-workwear-v4.jpg': 'Two builders in navy workwear carrying a timber beam across a Dili building site',
  'ml-banner-workwear-v7.jpg': 'Carpenter in navy KingGee work shirt and Biomotion pants nailing a wall frame on a Dili building site',
  'ml-cert-eyes-v2.jpg': 'Stonemason chiselling limestone in KingGee Combat smoke safety glasses as chips fly',
  'ml-cert-flame-v2.jpg': 'Worker oxy-cutting a pipe in a Bisley Indura FR coverall as sparks bounce off the fabric',
  'ml-cert-footwear-v2.jpg': 'Steel Blue Southern Cross zip steel toe boot on wet chequer plate next to a heavy shackle',
  'ml-cert-hands-v2.jpg': 'Hands in Hard Yakka Neo C5 cut resistant gloves gripping the sharp edge of galvanised sheet steel',
  'ml-cert-head-v2.jpg': 'Site engineer in a white Maxisafe vented hard hat signalling under a hoisted load',
  'ml-cert-hi-vis-v2.jpg': 'Traffic controller at night in a KingGee hi vis softshell vest with segmented reflective tape lit by headlights',
  'ml-cert-quality-v2.jpg': 'Carpenter carrying a timber beam in a navy KingGee Workcool Pro work shirt',
  'ml-cert-tape-v2.jpg': 'Worker climbing a fuel tanker in a Ritemate 2-tone shirt with 50 mm reflective tape shining in flash light',
  'ml-cert-textiles-v2.jpg': 'Tiler kneeling in Hard Yakka 3056 khaki work shorts with the red HY logo',
  'ml-custom-hooping-hi-vis.jpg': 'Mr. Loriku staff hooping a hi vis vest for embroidery',
  'ml-design-digitising.jpg': 'Mr. Loriku designer preparing a client logo for embroidery on screen',
  'ml-embroidery-digitising-ohs.jpg': 'Mr. Loriku designer digitising a customer logo for embroidery on screen',
  'ml-embroidery-machine.jpg': 'Multi-needle embroidery machine stitching a logo onto hi vis fabric at the Mr. Loriku shop',
  'ml-hero-team-quote.jpg': 'Mr. Loriku staff member checking a team order list on a clipboard next to a basket of hi vis gear',
  'ml-shop-counter.jpg': 'Mr. Loriku staff serving a customer at the shop counter in Fatumeta, Dili',
  'ml-uv-dtf-stickers-real.jpg': 'UV DTF Safety First stickers coming off the printer',
  'photo-1646324554833-f0b6a479fa5d.jpg': 'Worker in workwear and hard hat on a building site',
  'photo-1652303518379-c0ef1c9fb2b1.jpg': 'Workers in hi vis vests on a construction site',
  'photo-1667207591431-0366faabde1a.jpg': 'Construction workers in hard hats and hi vis',
  'photo-1742112125567-3e8967bad60f.jpg': 'Workers in hi vis vests reviewing plans on site',
};

export type Img = { src: string; width: number; height: number; alt: string; aspect: number };

const sizeCache = new Map<string, { width: number; height: number } | null>();

/** Pixel size of a local PNG/JPEG/WebP/GIF from its header (no image library needed). */
function readImageSize(file: string): { width: number; height: number } | null {
  if (sizeCache.has(file)) return sizeCache.get(file)!;
  let out: { width: number; height: number } | null = null;
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(256 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const b = buf.subarray(0, n);
    if (b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') {
      out = { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    } else if (b.toString('ascii', 0, 3) === 'GIF') {
      out = { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    } else if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const kind = b.toString('ascii', 12, 16);
      if (kind === 'VP8X') out = { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      else if (kind === 'VP8 ') out = { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      else if (kind === 'VP8L') {
        const bits = b.readUInt32LE(21);
        out = { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    } else if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          out = { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
          break;
        }
        i += 2 + len;
      }
    }
  } catch {
    out = null;
  }
  sizeCache.set(file, out);
  return out;
}

/** A theme image_picker value ("shopify://shop_images/x.jpg") as a local image with size and alt. */
export function shopImage(value?: string | null): Img | null {
  const src = settingImage(value);
  if (!src) return null;
  const name = decodeURIComponent(src.split('/').pop() ?? '');
  const size = src.startsWith('/') ? readImageSize(path.join(process.cwd(), 'public', decodeURIComponent(src))) : null;
  if (src.startsWith('/') && !size) return null; // file not in public/: blank, like a missing Files image
  const width = size?.width ?? 1600;
  const height = size?.height ?? 1600;
  return { src, width, height, alt: SHOP_IMAGE_ALT[name] ?? '', aspect: width / height };
}

/** {{ 'file' | asset_url }} for a theme asset, if the file exists. */
export function themeAsset(file?: string | null): string {
  const f = (file ?? '').trim();
  return f ? `/assets/${f}` : '';
}

/** A product's featured image (Liquid product.featured_image). */
export function featuredImage(p?: Product | null): Img | null {
  const i = p?.images?.[0];
  if (!i) return null;
  return { src: i.src, width: i.width, height: i.height, alt: i.alt || '', aspect: i.width / i.height };
}

/**
 * Liquid `image | image_url: width: W | image_tag: widths: ...`: src at W, srcset for the CDN widths,
 * width/height of the requested size (never upscaled).
 */
export function imageTagProps(img: Img, width: number, widths?: number[]) {
  const w = Math.min(width, img.width);
  const h = Math.round(w / img.aspect);
  return {
    src: imageUrl(img.src, width),
    srcSet: widths ? srcSet(img.src, widths.filter((x) => x <= img.width || x === widths[0])) : undefined,
    width: w,
    height: h,
  };
}

// ---------- Theme values ----------

/** Resolves "{{ settings.color_palette.background }}"-style values in template settings. */
export function themeValue(v: unknown): string {
  if (typeof v !== 'string') return v == null ? '' : String(v);
  return v.replace(/\{\{\s*settings\.([a-z0-9_.]+)\s*\}\}/gi, (_, key: string) => {
    let cur: unknown = themeSettings();
    for (const k of key.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[k];
    return typeof cur === 'string' ? cur : '';
  });
}

type RGBA = { r: number; g: number; b: number; a: number };

export function parseColor(input: string): RGBA | null {
  const c = input.trim().toLowerCase();
  let m = c.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  m = c.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  }
  return null;
}

const fmtAlpha = (a: number) => (Number.isInteger(a) ? a.toFixed(1) : String(Math.round(a * 1000) / 1000));
export const rgbaVar = (c: RGBA) => `rgb(${c.r} ${c.g} ${c.b} / ${fmtAlpha(c.a)})`;
export const rgbList = (c: RGBA) => `${c.r} ${c.g} ${c.b}`;
const brightness = (c: RGBA) => (c.r * 299 + c.g * 587 + c.b * 114) / 1000;
const hex = (c: RGBA) => '#' + [c.r, c.g, c.b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');

/** Rough port of snippets/util-palette-hover-shift: nudge a colour towards the middle for hover. */
function hoverShift(c: RGBA): string {
  if (c.a === 0) return 'rgba(0, 0, 0, 0.15)';
  const d = brightness(c) > 128 ? -13 : 26;
  const s = { r: clamp(c.r + d), g: clamp(c.g + d), b: clamp(c.b + d), a: c.a };
  return c.a < 1 ? `rgba(${s.r}, ${s.g}, ${s.b}, ${c.a})` : hex(s);
}
const clamp = (x: number) => Math.max(0, Math.min(255, Math.round(x)));

// ---------- Liquid style snippets ----------

type Style = CSSProperties & Record<`--${string}`, string | number | undefined>;

/** snippets/spacing-style.liquid */
export function spacingStyle(s: Settings): Style {
  const out: Style = {};
  for (const key of ['padding-block-start', 'padding-block-end', 'padding-inline-start', 'padding-inline-end']) {
    const v = s[key];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    out[`--${key}`] = n > 20 ? `max(20px, calc(var(--spacing-scale) * ${n}px))` : `${n}px`;
  }
  return out;
}

const TEXT_ALIGN: Record<string, string> = { center: 'center', 'flex-end': 'right', 'flex-start': 'left' };

/**
 * snippets/layout-panel-style.liquid. The theme's CSS also keys off the literal style text
 * ([style*="--horizontal-alignment: center"] .text-block { --text-align-default: center }), which a
 * React style object can't reproduce, so that variable is set directly here instead.
 */
export function layoutPanelStyle(s: Settings): Style {
  let h = s.horizontal_alignment;
  let v = s.vertical_alignment;
  if (s.align_baseline && v === 'flex-end') v = 'last baseline';
  if (s.content_direction !== 'row') {
    h = s.horizontal_alignment_flex_direction_column;
    v = s.vertical_alignment_flex_direction_column;
  }
  let vm = v;
  if (s.vertical_on_mobile && v === 'last baseline') vm = 'flex-end';
  const out: Style = {
    '--flex-direction': s.content_direction || 'column',
    '--flex-wrap': 'nowrap',
    '--flex-wrap-mobile': 'wrap',
    '--gap': `${s.gap ?? 0}px`,
    '--horizontal-alignment': h,
    '--vertical-alignment': v,
    '--vertical-alignment-mobile': vm,
  };
  if (TEXT_ALIGN[h]) out['--text-align-default'] = TEXT_ALIGN[h];
  return out;
}

/** snippets/size-style.liquid */
export function sizeStyle(s: Settings): Style {
  const out: Style = {};
  out['--size-style-width'] = s.width === 'custom' ? `${s.custom_width}%` : s.width === 'fill' ? '100%' : s.width;
  out['--size-style-height'] = s.height === 'custom' ? `${s.custom_height}%` : s.height === 'fill' ? '100%' : s.height ?? '';
  if (s.width_mobile === 'custom') {
    out['--size-style-width-mobile'] = `${s.custom_width_mobile}%`;
    out['--size-style-width-mobile-min'] = `${s.custom_width_mobile}%`;
  } else if (s.width_mobile === 'fill') {
    out['--size-style-width-mobile'] = '100%';
    out['--size-style-width-mobile-min'] = '5rem';
  } else if (s.width_mobile === 'fit-content') {
    out['--size-style-width-mobile'] = 'fit-content';
    out['--size-style-width-mobile-min'] = 'fit-content';
  }
  return out;
}

/** snippets/overlay.liquid */
export function Overlay({ settings: s, layer }: { settings: Settings; layer?: string }) {
  const color = themeValue(s.overlay_color) || 'rgb(0 0 0 / var(--opacity-25))';
  const parsed = parseColor(color);
  const end = parsed ? `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, 0)` : 'rgb(0 0 0 / 0)';
  const style: Style = {
    '--overlay-layer': layer ?? 'var(--layer-flat)',
    '--overlay-color': color,
    '--overlay-color--end': end,
    '--overlay-direction': s.gradient_direction || 'to top',
  };
  if (s.border_radius) style['--overlay-border-radius'] = `${s.border_radius}px`;
  return <div className={`overlay overlay--${s.overlay_style || 'gradient'}`} style={style} />;
}

/** snippets/contrast-override.liquid (background + smart-contrast foreground for color-custom-{id}). */
export function ContrastOverride({ id, background }: { id: string; background: string }) {
  const bg = parseColor(themeValue(background));
  if (!bg || bg.a === 0) return null;
  const fg = brightness(bg) > 128 ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  const cls = `.color-custom-${id}`;
  const css = `${cls}, ${cls} .text-block {
  --color-background: ${hex(bg)}; --color-background-rgb: ${rgbList(bg)};
  --opacity-5-15: 0.05; --opacity-10-25: 0.1; --opacity-35-55: 0.35; --opacity-40-60: 0.4; --opacity-30-60: 0.3; --opacity-60: 0.6;
  --color: ${hex(fg)}; --color-rgb: ${rgbList(fg)}; --color-foreground: ${hex(fg)}; --color-foreground-rgb: ${rgbList(fg)};
  --color-foreground-muted: rgb(${rgbList(fg)} / var(--opacity-muted-text)); --color-foreground-subdued: rgb(${rgbList(fg)} / var(--opacity-subdued-text));
  --color-border: var(--palette-darkest); --color-border-rgb: var(--palette-darkest-rgb);
}
${cls} {
  --input-disabled-background-color: rgb(${rgbList(fg)} / var(--opacity-10));
  --input-disabled-border-color: rgb(${rgbList(fg)} / var(--opacity-5));
  --input-disabled-text-color: rgb(${rgbList(fg)} / var(--opacity-50));
  --checkbox-border: 1px solid rgb(${rgbList(fg)} / var(--opacity-35-55));
}
${cls} { color: var(--color, var(--color-foreground)); background-color: var(--color-background); }`;
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}

// ---------- Horizon theme blocks ----------

export type BlockContext = { sectionId: string; pageTitle?: string; pageBody?: string };

/** Liquid in block text that the JSON templates use. */
function liquidText(text: string, ctx: BlockContext): string {
  return text.replace(/\{\{\s*closest\.page\.title\s*\}\}/g, escapeHtml(ctx.pageTitle ?? '')).replace(/\{\{[^}]*\}\}/g, '');
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** blocks/text.liquid -> snippets/text.liquid */
export function TextBlock({ id, settings: s, ctx }: { id: string; settings: Settings; ctx: BlockContext }) {
  const html = liquidText(String(s.text ?? ''), ctx).trim();
  if (!html) return null;
  const width = s.width;
  const fontSize = parseFloat(String(s.font_size ?? '')) || 0;
  const type =
    /heading-(lg|xl)/.test(String(s.font_size)) || fontSize >= 3 ? 'display' : /heading/.test(String(s.font_size)) || fontSize >= 1.25 ? 'heading' : 'body';
  const isRte = s.type_preset === 'rte' || s.type_preset === 'paragraph';
  const classes = ['spacing-style', 'text-block', `text-block--${id}`, s.type_preset];
  if (width === '100%') {
    classes.push(`text-block--align-${s.alignment}`);
    if (s.max_width === 'none') classes.push('text-block--full-width');
  }
  if (s.type_preset === 'custom') {
    classes.push('custom-typography');
    if (s.font_size) classes.push('custom-font-size');
    if (s.color) classes.push('custom-color');
  }
  if (s.background) classes.push('text-block--background');
  if (isRte) classes.push('rte');

  const style: Style = {
    '--padding-block-start': `${s['padding-block-start'] ?? 0}px`,
    '--padding-block-end': `${s['padding-block-end'] ?? 0}px`,
    '--padding-inline-start': `${s['padding-inline-start'] ?? 0}px`,
    '--padding-inline-end': `${s['padding-inline-end'] ?? 0}px`,
  };
  const color = parseColor(themeValue(s.text_color));
  if (color) {
    style['--color'] = hex(color);
    style['--color-rgb'] = rgbList(color);
  }
  style['--width'] = width;
  style['--max-width'] = `var(--max-width--${type}-${s.max_width})`;
  if (width === '100%') style['--text-align'] = s.alignment;
  if (s.background) {
    style['--text-background-color'] = themeValue(s.background_color) || 'rgb(255 255 255 / 1.0)';
    style['--text-corner-radius'] = `${s.corner_radius}px`;
    style['--text-padding'] = 'max(var(--padding-2xs), calc((var(--text-corner-radius) + var(--padding-xs)) * (1 - cos(45deg))))';
  }
  const Tag = (isRte ? 'rte-formatter' : 'div') as 'div';
  return <Tag className={classes.join(' ')} style={style} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** blocks/button.liquid -> snippets/button.liquid (+ button-custom-styles) */
export function ButtonBlock({ id, settings: s }: { id: string; settings: Settings }) {
  const link = resolveLink(s.link);
  const styleClass = s.style_class || 'button';
  let css = '';
  if (styleClass === 'button-custom') {
    const ts = themeSettings();
    const bg = parseColor(themeValue(s.custom_button_background || ts.palette_primary_button_background)) ?? { r: 0, g: 0, b: 0, a: 1 };
    const fg = parseColor(themeValue(s.custom_button_text || ts.palette_primary_button_text)) ?? { r: 255, g: 255, b: 255, a: 1 };
    const border = parseColor(themeValue(s.custom_button_border || ts.palette_primary_button_border)) ?? bg;
    const focus = bg.a === 0 ? fg : bg;
    const hoverBg = hoverShift(bg);
    const hoverText = bg.a < 1 ? hex(fg) : brightness(bg) > 128 ? 'var(--palette-darkest)' : 'var(--palette-lightest)';
    const sameBorder = border.r === bg.r && border.g === bg.g && border.b === bg.b && border.a === bg.a;
    const hoverBorder = sameBorder ? hoverBg : hoverShift(border);
    css = `.button-custom--${id} {
  --button-background-color: ${rgbaVar(bg)};
  --button-color: ${rgbaVar(fg)};
  --button-border-color: ${rgbaVar(border)};
  --button-focus-outline-color: rgb(${rgbList(focus)});
}
.button-custom--${id}:hover {
  --button-background-color: ${hoverBg};
  --button-color: ${hoverText};
  --button-border-color: ${hoverBorder};
}`;
  } else if (styleClass === 'button-unstyled' && s.link_text_color) {
    const c = parseColor(themeValue(s.link_text_color));
    if (c) css = `.button-unstyled--${id} { color: ${rgbaVar(c)}; } .button-unstyled--${id}:hover { color: rgb(${rgbList(c)} / var(--opacity-70)); }`;
  }
  return (
    <>
      {css && <style dangerouslySetInnerHTML={{ __html: css }} />}
      <a
        {...(link ? { href: link } : { role: 'link', 'aria-disabled': true })}
        className={`size-style ${styleClass} ${styleClass}--${id}`}
        style={sizeStyle(s)}
        {...(s.open_in_new_tab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {s.label}
      </a>
    </>
  );
}

/** blocks/group.liquid -> snippets/group.liquid (the settings the content templates use: layout, size, border, padding). */
export function GroupBlock({ id, block, ctx }: { id: string; block: Block; ctx: BlockContext }) {
  const s = block.settings ?? {};
  const borderColor = s.border_color ? themeValue(s.border_color) : 'rgb(var(--color-border-rgb) / 1.0)';
  const style: Style = {
    '--border-width': `${s.border_width ?? 1}px`,
    '--border-style': s.border ?? 'none',
    '--border-color': borderColor,
    '--border-radius': `${s.border_radius ?? 0}px`,
    ...spacingPx(s),
    ...sizeStyle(s),
  };
  const bgColor = themeValue(s.background_color);
  const hasCustomBg = !!bgColor && parseColor(bgColor)?.a !== 0;
  return (
    <div
      className={[
        'group-block',
        `group-block--height-${s.height ?? 'fit'}`,
        `group-block--width-${s.width ?? 'fill'}`,
        'border-style',
        'spacing-style',
        'size-style',
        hasCustomBg ? `color-custom-${id}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={style}
      data-testid="group-block"
    >
      {hasCustomBg && <ContrastOverride id={id} background={bgColor} />}
      <div className="group-block__media-wrapper">{s.toggle_overlay ? <Overlay settings={s} /> : null}</div>
      <div
        className={['group-block-content', 'layout-panel-flex', `layout-panel-flex--${s.content_direction ?? 'column'}`, s.vertical_on_mobile ? 'mobile-column' : '']
          .filter(Boolean)
          .join(' ')}
        style={layoutPanelStyle(s)}
      >
        <ThemeBlocks block={block} ctx={ctx} />
      </div>
    </div>
  );
}

/** Group padding is written as plain px (snippets/group uses padding-block-*: Npx). */
function spacingPx(s: Settings): Style {
  const out: Style = {};
  for (const key of ['padding-block-start', 'padding-block-end', 'padding-inline-start', 'padding-inline-end']) {
    out[`--${key}`] = `${s[key] ?? 0}px`;
  }
  return out;
}

/** blocks/page-content.liquid (schema class "rte" -> Shopify's block wrapper). */
export function PageContentBlock({ id, settings: s, ctx }: { id: string; settings: Settings; ctx: BlockContext }) {
  const style: Style = {};
  const c = parseColor(themeValue(s.text_color));
  if (c) {
    style['--color'] = hex(c);
    style['--color-rgb'] = rgbList(c);
  }
  return (
    <div id={`shopify-block-${id}`} className="shopify-block rte">
      <div className="page-content" style={style}>
        <rte-formatter dangerouslySetInnerHTML={{ __html: ctx.pageBody ?? '' }} />
      </div>
    </div>
  );
}

/** {% content_for 'blocks' %} for the theme blocks these sections use. */
export function ThemeBlocks({ block, ctx }: { block: Block; ctx: BlockContext }): ReactNode {
  return blocksOf(block).map((b) => {
    const id = `${ctx.sectionId}__${b.id}`;
    switch (b.type) {
      case 'text':
        return <TextBlock key={b.id} id={id} settings={b.settings ?? {}} ctx={ctx} />;
      case 'button':
        return <ButtonBlock key={b.id} id={id} settings={b.settings ?? {}} />;
      case 'group':
        return <GroupBlock key={b.id} id={id} block={b} ctx={ctx} />;
      case 'page-content':
        return <PageContentBlock key={b.id} id={id} settings={b.settings ?? {}} ctx={ctx} />;
      default:
        return process.env.NODE_ENV !== 'production' ? <div key={b.id} data-todo-block={b.type} /> : null;
    }
  });
}
