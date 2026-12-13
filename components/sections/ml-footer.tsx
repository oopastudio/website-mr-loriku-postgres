import { Fragment } from 'react';
import { getMenu } from '@/lib/catalog';
import { assetUrl, resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { MenuItem } from '@/lib/types';
import type { SectionProps } from './registry';
import { MlFooterFold } from './ml-footer.client';
import { MlFooterSignup } from './ml-newsletter.client';

// Port of sections/ml-footer.liquid: light grey email band, black link columns (folding into
// +/- rows on phones), centred logo + line + copyright at the bottom.

const SHOP_NAME = 'Mr. Loriku';

/** snippets/ml-url.liquid: old About sub-pages go to the matching section of the one-page About. */
function mlUrl(url: string): string {
  const path = url.split('?')[0].split('#')[0];
  switch (path) {
    case '/pages/what-we-do':
      return '/pages/about#what-we-do';
    case '/pages/certifications':
      return '/pages/about#certifications';
    case '/pages/our-clients':
      return '/pages/about#clients';
    case '/pages/how-to-order':
      return '/pages/about#how-to-order';
    default:
      return url;
  }
}

const blank = (v: unknown) => v == null || (typeof v === 'string' && v.trim() === '');

export default function MlFooter({ section }: SectionProps) {
  const s = section.settings ?? {};
  const blocks = blocksOf(section);
  const brand = blocks.find((b) => b.type === 'brand');
  const bb = brand?.settings ?? {};
  const year = new Date().getFullYear();

  return (
    <div className="ml-foot ml-sec">
      {s.show_newsletter && (
        <div className="ml-foot__news">
          <div className="ml-wrap ml-foot__news-inner">
            <div className="ml-foot__news-copy">
              {!blank(s.news_heading) && <h2 className="ml-foot__news-title">{s.news_heading}</h2>}
              {!blank(s.news_text) && <p className="ml-foot__news-text">{s.news_text}</p>}
            </div>
            <MlFooterSignup success={s.news_success ?? ''} />
          </div>
        </div>
      )}

      <div className="ml-foot__main">
        <div className="ml-wrap ml-foot__cols">
          {blocks.map((block) => {
            const b = block.settings ?? {};
            switch (block.type) {
              case 'menu': {
                const menu = getMenu(b.menu);
                let links: MenuItem[] | undefined = menu?.items;
                if (!blank(b.parent)) {
                  const wanted = String(b.parent).trim().toLowerCase();
                  links = menu?.items.find((top) => top.title.trim().toLowerCase() === wanted)?.items;
                }
                if (!links || links.length === 0) return null;
                return (
                  <details key={block.id} className="ml-foot__col" data-ml-foot-col="">
                    <summary className="ml-foot__heading">{b.heading || menu?.title}</summary>
                    <ul className="ml-foot__list" role="list">
                      {links.map((link, i) => (
                        <li key={i}>
                          <a className="ml-foot__link" href={mlUrl(resolveLink(link.url))}>
                            {link.title}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </details>
                );
              }
              case 'links': {
                const items = [1, 2, 3, 4, 5, 6, 7, 8]
                  .map((i) => ({ label: b[`label_${i}`], url: b[`url_${i}`] }))
                  .filter((l) => !blank(l.label) && !blank(l.url));
                return (
                  <details key={block.id} className="ml-foot__col" data-ml-foot-col="">
                    <summary className="ml-foot__heading">{b.heading || 'Links'}</summary>
                    <ul className="ml-foot__list" role="list">
                      {items.map((l, i) => (
                        <li key={i}>
                          <a className="ml-foot__link" href={resolveLink(l.url)}>
                            {l.label}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </details>
                );
              }
              case 'contact':
                return <ContactColumn key={block.id} b={b} />;
              default:
                return null;
            }
          })}
        </div>

        <div className="ml-wrap ml-foot__bottom">
          {brand && (
            <a className="ml-foot__logo" href="/" aria-label={SHOP_NAME}>
              {!blank(bb.asset) ? (
                 
                <img
                  src={assetUrl(String(bb.asset).trim())}
                  alt={SHOP_NAME}
                  height={bb.logo_height}
                  loading="lazy"
                  decoding="async"
                  style={{ height: `${bb.logo_height}px`, width: 'auto' }}
                />
              ) : (
                <span className="ml-foot__name">{SHOP_NAME}</span>
              )}
            </a>
          )}
          {brand && !blank(bb.text) && <p className="ml-foot__text">{bb.text}</p>}
          <p className="ml-foot__copy">
            {`© ${year} ${SHOP_NAME}. All rights reserved.`}
          </p>
          {/* Pre-production test 13 Dec 2026, finding 2 */}
          <p className="ml-foot__copy ml-foot__legal">
            <a className="ml-foot__link" href="/pages/privacy">Privacy policy</a>
            {' · '}
            <a className="ml-foot__link" href="/pages/terms">Terms and conditions</a>
          </p>
        </div>
      </div>
      <MlFooterFold />
    </div>
  );
}

function ContactColumn({ b }: { b: Record<string, any> }) {
  const strip = (v: string, chars: string[]) => chars.reduce((acc, c) => acc.split(c).join(''), v);
  const phone: string = b.phone ?? '';
  const tel = strip(phone, [' ', '-', '(', ')']);
  const wa = strip(phone, ['+', ' ', '-', '(', ')']);
  const lines = blank(b.address) ? [] : String(b.address).split('\n');
  const hasSocial = !blank(wa) || !blank(b.facebook_url) || !blank(b.instagram_url) || !blank(b.tiktok_url);

  return (
    <div className="ml-foot__col ml-foot__col--contact">
      <details className="ml-foot__acc" data-ml-foot-col="">
        <summary className="ml-foot__heading">{b.heading || 'Visit us'}</summary>
        <ul className="ml-foot__list" role="list">
          {lines.length > 0 && (
            <li>
              <address className="ml-foot__address">
                {lines.map((line, i) => (
                  <Fragment key={i}>
                    {i > 0 && <br />}
                    {line}
                  </Fragment>
                ))}
              </address>
            </li>
          )}
          {!blank(phone) && (
            <li>
              <a className="ml-foot__link" href={`tel:${tel}`}>
                {phone}
              </a>
            </li>
          )}
          {!blank(b.email) && (
            <li>
              <a className="ml-foot__link" href={`mailto:${String(b.email).trim()}`}>
                {b.email}
              </a>
            </li>
          )}
          {!blank(b.directions_url) && (
            <li>
              <a className="ml-foot__link ml-foot__link--strong" href={b.directions_url} target="_blank" rel="noopener">
                {b.directions_label || 'Get directions'}
              </a>
            </li>
          )}
        </ul>
      </details>
      {/* Social icons sit under the Visit us details */}
      {hasSocial && (
        <>
          <p className="ml-foot__social-title" id="ml-foot-social">
            Follow us
          </p>
          <ul className="ml-foot__social-list" role="list" aria-labelledby="ml-foot-social">
            {!blank(wa) && (
              <li>
                <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener" aria-label="WhatsApp">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false">
                    <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3-.2.2-.8.8-.8 2s.8 2.3 1 2.5c.1.2 1.6 2.5 4 3.5 1.5.6 2 .7 2.8.6.4-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.2z" />
                  </svg>
                </a>
              </li>
            )}
            {!blank(b.facebook_url) && (
              <li>
                <a href={b.facebook_url} target="_blank" rel="noopener" aria-label="Facebook">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false">
                    <path d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12z" />
                  </svg>
                </a>
              </li>
            )}
            {!blank(b.instagram_url) && (
              <li>
                <a href={b.instagram_url} target="_blank" rel="noopener" aria-label="Instagram">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" focusable="false">
                    <rect x="3" y="3" width="18" height="18" rx="5" />
                    <circle cx="12" cy="12" r="4.2" />
                    <circle cx="17.4" cy="6.6" r="1.1" fill="currentColor" stroke="none" />
                  </svg>
                </a>
              </li>
            )}
            {!blank(b.tiktok_url) && (
              <li>
                <a href={b.tiktok_url} target="_blank" rel="noopener" aria-label="TikTok">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false">
                    <path d="M16.6 3c.4 2.2 1.8 3.6 4 3.8v3.2a7.4 7.4 0 0 1-4-1.2v6.6A5.9 5.9 0 1 1 10.7 9.6v3.3a2.7 2.7 0 1 0 2.7 2.6V3h3.2z" />
                  </svg>
                </a>
              </li>
            )}
          </ul>
        </>
      )}
    </div>
  );
}
