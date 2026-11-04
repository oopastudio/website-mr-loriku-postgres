import { handleize } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import { MlSubnavElement } from './ml-subnav.client';
import type { SectionProps } from './registry';

// Port of sections/ml-subnav.liquid ("Page links"): sticky in-page navigation with scroll-spy.
// The section wrapper class (ml-subnav-section) makes it sticky; the behaviour is in ml-subnav.client.tsx.
export default function MlSubnav({ section }: SectionProps) {
  const s = section.settings ?? {};
  const links = blocksOf(section)
    .map((b) => ({ id: b.id, title: b.settings?.title as string, target: handleize(String(b.settings?.anchor ?? '')) }))
    .filter((l) => l.target && l.title);

  return (
    <MlSubnavElement accent={s.accent} label={s.label}>
      {links.map((l) => (
        <li key={l.id}>
          <a className="ml-subnav__link" href={`#${l.target}`} data-target={l.target}>
            {l.title}
          </a>
        </li>
      ))}
    </MlSubnavElement>
  );
}
