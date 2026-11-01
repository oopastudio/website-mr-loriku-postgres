import type { SectionProps } from './registry';
import { blocksOf } from '@/lib/theme';
import { handleize, resolveLink } from '@/lib/format';
import RoadmapRoot from './ml-roadmap.client';

// Port of sections/ml-roadmap.liquid: one or more winding-road timelines. A "map" block starts a
// road; the "step" blocks after it are its stops. Choosing an option draws that road (client).

const ICONS: Record<string, React.ReactNode> = {
  list: (
    <>
      <path d="M9 4h6v3H9z" />
      <path d="M7 5.5H5.5v15h13v-15H17" />
      <path d="M8.5 11h7M8.5 14.5h7M8.5 18h4" />
    </>
  ),
  needle: (
    <>
      <path d="M17.5 3.5 6 15l-1.5 4.5L9 18 20.5 6.5z" />
      <path d="m15 6 3 3" />
      <path d="M4 21c3-1 5-3 6-5" />
    </>
  ),
  receipt: (
    <>
      <path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </>
  ),
  pen: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="m13.5 6.5 4 4" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
    </>
  ),
  truck: (
    <>
      <path d="M3 6.5h11v9H3zM14 9.5h3.5L21 13v2.5h-7z" />
      <circle cx="7" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </>
  ),
  shirt: <path d="M8.5 4 4 6.5l1.8 4L8 9.5V20h8V9.5l2.2 1 1.8-4L15.5 4c-.6 1.6-1.9 2.5-3.5 2.5S9.1 5.6 8.5 4z" />,
  store: (
    <>
      <path d="M4 9.5 5.5 4h13L20 9.5" />
      <path d="M4 9.5c0 1.5 1.1 2.5 2.7 2.5s2.6-1 2.6-2.5c0 1.5 1.1 2.5 2.7 2.5s2.7-1 2.7-2.5c0 1.5 1 2.5 2.6 2.5S20 11 20 9.5" />
      <path d="M5.5 12v8h13v-8M10 20v-4.5h4V20" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8 12.2 2.7 2.7L16 9.5" />
    </>
  ),
  tag: (
    <>
      <path d="M3.5 12.5v-8h8l9 9-8 8z" />
      <circle cx="8" cy="8" r="1.5" />
    </>
  ),
};

type Stop = { id: string; s: Record<string, any> };
type Road = { id: string; s: Record<string, any>; stops: Stop[] };

export default function MlRoadmap({ section }: SectionProps) {
  const s = section.settings ?? {};
  const HeadingTag = (s.heading_tag || 'h2') as 'h1' | 'h2';
  const roads: Road[] = [];
  for (const block of blocksOf(section)) {
    const b = block.settings ?? {};
    if (block.type === 'map') roads.push({ id: block.id, s: b, stops: [] });
    else if (roads.length) roads[roads.length - 1].stops.push({ id: block.id, s: b });
  }

  return (
    <RoadmapRoot id={s.anchor ? handleize(s.anchor) : undefined}>
      <div className="ml-wrap">
        <div className="ml-rm__head">
          {s.heading ? <HeadingTag className="ml-title">{s.heading}</HeadingTag> : null}
          {s.subheading ? <p className="ml-rm__sub">{s.subheading}</p> : null}
        </div>
        {/* Choose a route: one button per roadmap; the chosen road then draws down to the end */}
        <div className="ml-rm__choose" role="group" aria-label={s.heading || 'Choose an option'}>
          {roads.map((road, m) => (
            <button type="button" className="ml-rm__option" data-map={m} aria-pressed="false" key={road.id}>
              {road.s.label ? <span className="ml-rm__label">{road.s.label}</span> : null}
              <span className="ml-rm__title">{road.s.title}</span>
              {road.s.text ? <span className="ml-rm__text">{road.s.text}</span> : null}
              <span className="ml-rm__go" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 5v14M6 13l6 6 6-6" />
                </svg>
              </span>
            </button>
          ))}
        </div>
        <div className="ml-rm__maps">
          {roads.map((road, m) => (
            <div className="ml-rm__map" data-map={m} key={road.id}>
              <div className="ml-rm__banner">
                {road.s.label ? <p className="ml-rm__label">{road.s.label}</p> : null}
                <h3 className="ml-rm__title">{road.s.title}</h3>
                {road.s.text ? <p className="ml-rm__text">{road.s.text}</p> : null}
              </div>
              <ol className="ml-rm__road" role="list">
                {road.stops.map((stop, i) => {
                  const n = i + 1;
                  const right = n % 2 === 1;
                  const d = `M50 0 C ${right ? '88 25, 88 75' : '12 25, 12 75'}, 50 100`;
                  return (
                    <li
                      key={stop.id}
                      className={`ml-rm__stop ml-rm__stop--${right ? 'right' : 'left'}`}
                      style={{ '--tone': stop.s.tone || '#fde3d6', '--i': i } as React.CSSProperties}
                    >
                      <div className="ml-rm__seg" aria-hidden="true">
                        <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
                          <path className="ml-rm__asphalt" d={d} />
                          <path className="ml-rm__dash" d={d} />
                        </svg>
                        <span className="ml-rm__icon">
                          <svg
                            viewBox="0 0 24 24"
                            width="26"
                            height="26"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            focusable="false"
                          >
                            {ICONS[stop.s.icon] ?? ICONS.list}
                          </svg>
                        </span>
                      </div>
                      <div className="ml-rm__copy">
                        <span className="ml-rm__num">{n}</span>
                        <div>
                          <h4 className="ml-rm__step">{stop.s.title}</h4>
                          {stop.s.text ? <p className="ml-rm__desc">{stop.s.text}</p> : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
        {s.button_label ? (
          <div className="ml-rm__cta">
            <a className="ml-btn" href={resolveLink(s.button_link) || '/pages/request-for-quote'}>
              {s.button_label}
            </a>
          </div>
        ) : null}
      </div>
    </RoadmapRoot>
  );
}
