'use client';

import { useEffect, useState } from 'react';
import { installSavedButtons, useSavedItems } from '@/components/saved/saved-store';

/** The saved list, WhatsApp link and empty state. Nothing shows until the browser list is read. */
export default function SavedList({ waNumber, empty }: { waNumber: string; empty: string }) {
  const list = useSavedItems();
  const [ready, setReady] = useState(false);
  const [origin, setOrigin] = useState('');

  useEffect(() => {
    installSavedButtons(); // heart buttons below remove items through the shared delegated handler
    setOrigin(window.location.origin);
    setReady(true);
  }, []);

  const msg = 'Hi Mr. Loriku, can I get a quote for these?\n' + list.map((i) => `- ${i.title}: ${origin}${i.url}`).join('\n');
  const waHref = list.length ? `https://wa.me/${waNumber}?text=${encodeURIComponent(msg)}` : '#';

  return (
    <>
      <a className="ml-btn ml-saved__wa" href={waHref} target="_blank" rel="noopener" data-ml-saved-wa="" hidden={!ready || !list.length}>
        Send this list on WhatsApp
      </a>
      <ul className="ml-saved__grid list-unstyled" role="list" data-ml-saved-grid="">
        {ready &&
          list.map((i) => (
            <li className="ml-saved__item" key={i.handle}>
              <a href={i.url}>
                <span className="ml-saved__img">{i.image ? <img src={i.image} alt="" loading="lazy" /> : null}</span>
                <span className="ml-saved__name">{i.title}</span>
                <span className="ml-saved__price">From {i.price}</span>
              </a>
              <button
                type="button"
                className="ml-save"
                data-ml-save=""
                data-handle={i.handle}
                aria-pressed="true"
                aria-label="Remove from saved items"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />
                </svg>
              </button>
            </li>
          ))}
      </ul>
      <div className="ml-saved__empty" data-ml-saved-empty="" hidden={!ready || list.length > 0}>
        <p>{empty}</p>
        <a className="ml-btn" href="/collections/all">
          Browse products
        </a>
      </div>
    </>
  );
}
