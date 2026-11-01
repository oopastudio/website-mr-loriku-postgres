import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import type { Block, SectionData, Settings, Template } from './types';

// Theme content: the Shopify JSON templates and section groups copied into content/theme.
// Each page is a list of sections with settings and blocks, rendered by components/Sections.

const THEME = path.join(process.cwd(), 'content/theme');

const cache = new Map<string, unknown>();
function readJson<T>(rel: string): T | null {
  if (cache.has(rel)) return cache.get(rel) as T;
  const file = path.join(THEME, rel);
  if (!fs.existsSync(file)) return null;
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  if (process.env.NODE_ENV === 'production') cache.set(rel, data);
  return data;
}

/** templates/<type>[.<suffix>].json, falling back to the base template like Shopify does. */
export function loadTemplate(type: string, suffix?: string | null): { name: string; template: Template } {
  const alt = suffix ? readJson<Template>(`templates/${type}.${suffix}.json`) : null;
  if (alt) return { name: `${type}.${suffix}`, template: alt };
  return { name: type, template: readJson<Template>(`templates/${type}.json`) ?? { sections: {}, order: [] } };
}

export function loadGroup(name: 'header-group' | 'footer-group'): Template {
  return readJson<Template>(`sections/${name}.json`) ?? { sections: {}, order: [] };
}

/** Ordered, enabled sections of a template. */
export function sectionsOf(t: Template): SectionData[] {
  return t.order.filter((id) => t.sections[id] && !t.sections[id].disabled).map((id) => ({ id, ...t.sections[id] }));
}

/** Ordered, enabled child blocks of a section or block. */
export function blocksOf(b: Block): (Block & { id: string })[] {
  const blocks = b.blocks ?? {};
  const order = b.block_order ?? Object.keys(blocks);
  return order.filter((id) => blocks[id] && !blocks[id].disabled).map((id) => ({ id, ...blocks[id] }));
}

/** Global theme settings (config/settings_data.json -> current). */
export function themeSettings(): Settings {
  const data = readJson<{ current: Settings | string; presets?: Record<string, Settings> }>('config/settings_data.json');
  if (!data) return {};
  return typeof data.current === 'string' ? data.presets?.[data.current] ?? {} : data.current;
}

export type SectionWrapper = { tag?: string; class?: string };
export function sectionWrapper(type: string): SectionWrapper {
  return readJson<Record<string, SectionWrapper>>('section-wrappers.json')?.[type] ?? {};
}
