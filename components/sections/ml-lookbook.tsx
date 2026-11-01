import { blocksOf } from '@/lib/theme';
import { assetUrl, resolveLink, settingImage } from '@/lib/format';
import type { SectionProps } from './registry';

// Myer-style hero: tall photos side by side, each with its "Shop ..." button sitting on the photo.
// Blocks: panel { asset (theme asset name, e.g. ml-billboard-hi-vis-v3), image, focus (0-100, horizontal
// crop point), label, link }. On phones the photos scroll sideways.
export default function MlLookbook({ section }: SectionProps) {
  const panels = blocksOf(section)
    .map((b) => {
      const s = b.settings ?? {};
      const src = s.asset ? assetUrl(`${s.asset}-1200.jpg`) : settingImage(s.image);
      return src ? { id: b.id, src, focus: s.focus ?? 50, label: s.label as string, href: resolveLink(s.link) } : null;
    })
    .filter((p): p is NonNullable<typeof p> => !!p);
  if (!panels.length) return null;

  return (
    <div className="ml-look">
      <ul className="ml-look__row list-unstyled" role="list">
        {panels.map((p, i) => (
          <li key={p.id} className="ml-look__item">
            <a href={p.href || undefined} aria-label={p.label || undefined}>
              <img src={p.src} alt="" width={1200} height={1600} loading={i < 4 ? 'eager' : 'lazy'} style={{ objectPosition: `${p.focus}% 50%` }} />
              {p.label ? <span className="ml-look__btn">{p.label}</span> : null}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
