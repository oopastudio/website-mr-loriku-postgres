import { Sections } from './Sections';
import type { PageContext } from './sections/registry';
import { loadTemplate } from '@/lib/theme';

/** Renders templates/<type>[.<suffix>].json for a route. */
export function TemplatePage({ type, suffix, context }: { type: string; suffix?: string | null; context: Omit<PageContext, 'template'> }) {
  const { name, template } = loadTemplate(type, suffix);
  return <Sections template={template} context={{ ...context, template: name }} />;
}
