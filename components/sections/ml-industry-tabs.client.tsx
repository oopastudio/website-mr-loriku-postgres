'use client';

import { useRef, useState, type KeyboardEvent } from 'react';

export type IndustryPanel = {
  key: string;
  title: string;
  intro: string;
  url: string;
  image: { src: string; srcSet?: string; width: number; height?: number } | null;
  kit: { title: string; url: string }[];
};

// Replaces the <ml-tabs> custom element: click a tab or use the left/right arrow keys (roving tabindex).
export default function MlIndustryTabsClient({
  uid,
  label,
  button,
  panels,
}: {
  uid: string;
  label: string;
  button: string;
  panels: IndustryPanel[];
}) {
  const [selected, setSelected] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const select = (i: number) => {
    setSelected(i);
    tabRefs.current[i]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const onKeyDown = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + panels.length) % panels.length;
    select(n);
    tabRefs.current[n]?.focus();
  };

  return (
    <ml-tabs className="ml-it">
      <div className="ml-it__tabs" role="tablist" aria-label={label}>
        {panels.map((p, i) => (
          <button
            key={p.key}
            ref={(node) => {
              tabRefs.current[i] = node;
            }}
            type="button"
            role="tab"
            className="ml-it__tab"
            id={`${uid}-t-${p.key}`}
            aria-controls={`${uid}-p-${p.key}`}
            aria-selected={i === selected}
            tabIndex={i === selected ? 0 : -1}
            onClick={() => select(i)}
            onKeyDown={onKeyDown(i)}
          >
            {p.title}
          </button>
        ))}
      </div>

      {panels.map((p, i) => (
        <div key={p.key} className="ml-it__panel" role="tabpanel" id={`${uid}-p-${p.key}`} aria-labelledby={`${uid}-t-${p.key}`} hidden={i !== selected}>
          <a className="ml-it__media" href={p.url} tabIndex={-1} aria-hidden="true">
            {p.image ? (
              <img
                src={p.image.src}
                alt=""
                srcSet={p.image.srcSet}
                width={p.image.width}
                height={p.image.height}
                loading="lazy"
                sizes="(min-width: 990px) 58vw, 100vw"
              />
            ) : null}
          </a>
          <div className="ml-it__body">
            <h3 className="ml-it__title">{p.title}</h3>
            <p className="ml-it__text">{p.intro}</p>
            <p className="ml-it__kit-label">Suggested kit</p>
            <ul className="ml-it__kit list-unstyled" role="list">
              {p.kit.map((k) => (
                <li key={k.url + k.title}>
                  <a href={k.url}>{k.title}</a>
                </li>
              ))}
            </ul>
            <a className="ml-btn" href={p.url}>
              {button}
            </a>
          </div>
        </div>
      ))}
    </ml-tabs>
  );
}
