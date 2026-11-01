import { blocksOf } from '@/lib/theme';
import { cx, resolveLink, settingImage } from '@/lib/format';
import type { SectionProps } from './registry';

// Myer-style photo panels in a row (2 or 3 across).
// Settings: heading, style ("caption": headline, text and an underlined link under each photo;
// "overlay": a white button sitting on the bottom of each photo).
// Blocks: panel { image, heading, text, link_label, link }.
export default function MlOfferPanels({ section }: SectionProps) {
  const s = section.settings ?? {};
  const panels = blocksOf(section)
    .map((b) => {
      const p = b.settings ?? {};
      return {
        id: b.id,
        heading: p.heading as string | undefined,
        text: p.text as string | undefined,
        link_label: p.link_label as string | undefined,
        img: settingImage(p.image),
        href: resolveLink(p.link),
      };
    })
    .filter((p) => p.img);
  if (!panels.length) return null;
  const overlay = s.style === 'overlay';

  return (
    <div className="ml-sec ml-offers">
      <div className="ml-wrap">
        {s.heading ? <h2 className="ml-title ml-myer-heading">{s.heading}</h2> : null}
        <ul className={cx('ml-offers__row list-unstyled', overlay && 'ml-offers__row--overlay')} style={{ '--cols': panels.length } as React.CSSProperties} role="list">
          {panels.map((p) => (
            <li key={p.id} className="ml-offers__item">
              <a className="ml-offers__media" href={p.href || undefined}>
                <img src={p.img!} alt="" loading="lazy" width={1200} height={1200} />
                {overlay && p.link_label ? <span className="ml-offers__btn">{p.link_label}</span> : null}
              </a>
              {!overlay ? (
                <div className="ml-offers__body">
                  {p.heading ? <h3 className="ml-offers__heading">{p.heading}</h3> : null}
                  {p.text ? <p className="ml-offers__text">{p.text}</p> : null}
                  {p.href && p.link_label ? (
                    <a className="ml-offers__link" href={p.href}>
                      {p.link_label}
                    </a>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
