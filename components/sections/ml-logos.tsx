import type { CSSProperties } from 'react';
import { handleize, resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import { imageTagProps, shopImage } from './content-helpers';
import type { SectionProps } from './registry';

// Port of sections/ml-logos.liquid ("Logo grid"): heading, category pills, logo tiles (only those with an image).

/** "A, B, oil & gas, C": a part starting with a lowercase letter stays joined to the one before it. */
function pillsOf(categories: string): string[] {
  const out: string[] = [];
  categories.split(',').forEach((raw, i) => {
    const t = raw.trim();
    const first = t.slice(0, 1);
    if (i === 0 || !out.length) out.push(t);
    else if (first !== first.toUpperCase()) out[out.length - 1] += ', ' + t;
    else out.push(t);
  });
  return out;
}

export default function MlLogos({ section }: SectionProps) {
  const s = section.settings ?? {};
  const HeadingTag = (s.heading_tag || 'h2') as 'h2';
  const logos = blocksOf(section)
    .map((b) => ({ id: b.id, s: b.settings ?? {}, img: shopImage(b.settings?.image) }))
    .filter((l) => l.img);

  return (
    <div
      id={s.anchor ? handleize(s.anchor) : undefined}
      className={`ml-logos ml-sec ml-logos--${s.style}`}
      style={{ '--ml-accent': s.accent, '--ml-cols': s.columns } as CSSProperties}
    >
      <div className="ml-wrap">
        <div className="ml-logos__head">
          {s.eyebrow ? <p className="ml-eyebrow">{s.eyebrow}</p> : null}
          {s.heading ? <HeadingTag className="ml-title">{s.heading}</HeadingTag> : null}
          {s.categories ? (
            <div className="ml-logos__pills">
              {pillsOf(s.categories).map((p, i) => (
                <span key={i}>{p.trim()}</span>
              ))}
            </div>
          ) : null}
        </div>
        {logos.length > 0 && (
          <div className="ml-logos__grid">
            {logos.map(({ id, s: b, img }) => {
              const link = resolveLink(b.link);
              const Tag = (link ? 'a' : 'div') as 'a';
              return (
                <Tag key={id} className="ml-logo" href={link || undefined}>
                  <img {...imageTagProps(img!, 400)} alt={b.name || img!.alt} loading="lazy" />
                </Tag>
              );
            })}
          </div>
        )}
        {s.footnote ? <p className="ml-logos__note">{s.footnote}</p> : null}
      </div>
    </div>
  );
}
