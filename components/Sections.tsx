import type { ComponentType, ReactNode } from 'react';
import { sectionWrapper, sectionsOf } from '@/lib/theme';
import type { Template } from '@/lib/types';
import { registry, type PageContext, type SectionProps } from './sections/registry';

// Renders a JSON template the way Shopify's {% sections %} / content_for_layout does:
// one wrapper per section with the schema's tag and class, then the section's markup.

export function Sections({ template, context, group }: { template: Template; context: PageContext; group?: string }) {
  return (
    <>
      {sectionsOf(template).map((section) => {
        const Component = registry[section.type] as ComponentType<SectionProps> | undefined;
        const domId = `shopify-section-${section.id}`;
        if (!Component) {
          if (process.env.NODE_ENV !== 'production') {
            return <div key={section.id} id={domId} data-missing-section={section.type} />;
          }
          return null;
        }
        const wrap = sectionWrapper(section.type);
        const Tag = (wrap.tag ?? 'div') as 'div';
        const className = ['shopify-section', group && `shopify-section-group-${group}`, wrap.class].filter(Boolean).join(' ');
        return (
          <Tag key={section.id} id={domId} className={className}>
            <Component section={section} context={context} />
          </Tag>
        );
      })}
    </>
  );
}

export function SectionGroup({ id, children }: { id: string; children: ReactNode }) {
  return <div id={id}>{children}</div>;
}
