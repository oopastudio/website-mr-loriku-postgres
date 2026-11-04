import { handleize } from '@/lib/format';
import type { SectionProps } from './registry';

// Port of sections/ml-clients.liquid ("Our clients"): a looping logo marquee (pure CSS animation,
// two copies of the row). The logos are the client-<name>.png images from Shopify Files (copied into public/shop-images); their
// URLs and sizes (height in px, sized so every logo looks equally big) come from the live theme.

const FILES = '/shop-images/';
// [file slug, client name, logo height in px, rendered width at that height]
const CLIENTS: [string, string, number, number][] = [
  ['pertamina-international-timor', 'Pertamina International Timor', 21, 81],
  ['timor-gap', 'Timor GAP', 20, 119],
  ['bnctl', 'BNCTL', 23, 72],
  ['timor-port', 'Timor Port', 25, 69],
  ['edtl', 'EDTL', 40, 41],
  ['rdtl', 'RDTL', 40, 40],
  ['ceva-logistics', 'CEVA Logistics', 23, 74],
  ['the-plaza-hotel-dili', 'The Plaza Hotel Dili', 38, 45],
  ['amn', 'Autoridade Marítima Nacional', 40, 40],
  ['fundacao-oriente', 'Fundação Oriente', 28, 61],
  ['igtl', 'Instituto de Geociências de Timor-Leste', 40, 40],
  ['udg', 'UDG', 33, 52],
  ['pelican-paradise', 'Pelican Paradise', 36, 47],
  ['heritage-international-school', 'Heritage International School', 40, 39],
  ['igeadi', 'IGEADI', 24, 71],
  ['gota', 'Gota', 36, 46],
  ['isa-international-skills-academy', 'International Skills Academy', 39, 43],
  ['gtw', 'GTW', 40, 41],
  ['shallom', 'Shallom', 36, 47],
  ['golden-hand', 'Golden Hand', 20, 96],
  ['m-logo', 'Client', 37, 46],
];

function Row() {
  return (
    <>
      {CLIENTS.map(([slug, name, h, w]) => (
        <li className="ml-clients__logo" key={slug}>
          <img
            src={`${FILES}client-${slug}.png`}
            alt={name}
            width={w}
            height={h}
            style={{ height: `${h}px`, width: 'auto' }}
            loading="lazy"
            decoding="async"
          />
        </li>
      ))}
    </>
  );
}

export default function MlClients({ section }: SectionProps) {
  const s = section.settings ?? {};
  return (
    <div id={s.anchor ? handleize(s.anchor) : undefined} className="ml-clients ml-sec">
      <div className="ml-wrap">
        {s.heading ? <h2 className="ml-title ml-clients__heading">{s.heading}</h2> : null}
        {s.text ? <p className="ml-clients__lead">{s.text}</p> : null}
      </div>
      <div className="ml-clients__rows" aria-label={s.heading || 'Our clients'}>
        <div className="ml-clients__row">
          <ul className="ml-clients__track">
            <Row />
          </ul>
          <ul className="ml-clients__track" aria-hidden="true">
            <Row />
          </ul>
        </div>
      </div>
    </div>
  );
}
