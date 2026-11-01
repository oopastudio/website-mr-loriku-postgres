import type { SectionProps } from './registry';
import { blocksOf } from '@/lib/theme';
import { handleize, imageUrl, settingImage, srcSet } from '@/lib/format';
import ContactForm from './ml-contact.client';

// Port of sections/ml-contact.liquid: contact details (+ map in the "rows" layout) and the
// message form (snippets/ml-form-field). Messages go to app/api/contact.

const cgiEscape = (s: string) =>
  encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+');
const digits = (s: string | undefined, plus = false) => {
  let v = String(s ?? '').replace(/[ \-()]/g, '');
  if (plus) v = v.replace(/\+/g, '');
  return v;
};
const lines = (s: string) =>
  s.split('\n').map((l, i, a) => (
    <span key={i}>
      {l}
      {i < a.length - 1 ? <br /> : null}
    </span>
  ));

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const Icon = ({ children }: { children: React.ReactNode }) => (
  <span className="ml-contact__icon" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="20" height="20" {...stroke} focusable="false">
      {children}
    </svg>
  </span>
);
const PhoneIcon = () => (
  <Icon>
    <path d="M5 4h3l1.5 4-2 1.3a10 10 0 0 0 5.2 5.2l1.3-2 4 1.5v3a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z" />
  </Icon>
);

export default function MlContact({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const HeadingTag = (s.heading_tag || 'h1') as 'h1' | 'h2';
  const split = s.layout === 'split';
  const minimal = s.layout === 'minimal';
  const rows = s.layout === 'rows';
  const phoneHref = digits(s.phone);
  const waDigits = digits(s.whatsapp, true);
  const mapQuery = cgiEscape(String(s.map_query || s.address || '').replace(/[\r\n]/g, ''));
  const waIconDigits = waDigits || phoneHref.replace(/\+/g, '');
  const hasSocial = !!(s.tiktok_url || s.facebook_url || s.instagram_url || waIconDigits);
  const image = settingImage(s.image);
  const hasMedia = !!(image || s.card_text);

  const intro = (
    <>
      {s.eyebrow ? <p className="ml-contact__eyebrow">{s.eyebrow}</p> : null}
      {s.heading ? <HeadingTag className="ml-title ml-contact__title">{s.heading}</HeadingTag> : null}
      {s.text ? <div className="ml-contact__text" dangerouslySetInnerHTML={{ __html: s.text }} /> : null}
    </>
  );

  const list = (
    <dl className="ml-contact__list">
      {s.address ? (
        <div className="ml-contact__row">
          <Icon>
            <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
            <circle cx="12" cy="10" r="2.3" />
          </Icon>
          <div>
            <dt>{s.address_label}</dt>
            <dd>
              <span className="ml-contact__address">{lines(s.address)}</span>
              {s.directions_label ? (
                <a
                  className="ml-contact__directions"
                  href={s.directions_url || `https://www.google.com/maps/search/?api=1&query=${mapQuery}`}
                  target="_blank"
                  rel="noopener"
                >
                  {s.directions_label}
                </a>
              ) : null}
            </dd>
          </div>
        </div>
      ) : null}
      {s.phone ? (
        <div className="ml-contact__row">
          <PhoneIcon />
          <div>
            <dt>{s.phone_label}</dt>
            <dd>
              <a href={`tel:${phoneHref}`}>{s.phone}</a>
            </dd>
          </div>
        </div>
      ) : null}
      {s.whatsapp ? (
        <div className="ml-contact__row">
          <PhoneIcon />
          <div>
            <dt>{s.whatsapp_label}</dt>
            <dd>
              <a href={`https://wa.me/${waDigits}`} target="_blank" rel="noopener">
                {s.whatsapp}
              </a>
            </dd>
          </div>
        </div>
      ) : null}
      {s.email ? (
        <div className="ml-contact__row">
          <Icon>
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
          </Icon>
          <div>
            <dt>{s.email_label}</dt>
            <dd>
              <a href={`mailto:${s.email}`}>{s.email}</a>
            </dd>
          </div>
        </div>
      ) : null}
      {s.hours ? (
        <div className="ml-contact__row">
          <Icon>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M12 7.5V12l3 2" />
          </Icon>
          <div>
            <dt>{s.hours_label}</dt>
            <dd>{lines(s.hours)}</dd>
          </div>
        </div>
      ) : null}
      {hasSocial ? (
        <div className="ml-contact__row ml-contact__social">
          <Icon>
            <circle cx="18" cy="5.5" r="2.5" />
            <circle cx="6" cy="12" r="2.5" />
            <circle cx="18" cy="18.5" r="2.5" />
            <path d="m8.2 10.8 7.6-4M8.2 13.2l7.6 4" />
          </Icon>
          <div>
            <dt>{s.social_label || 'Follow us'}</dt>
            <dd>
              <ul>
                {waIconDigits ? (
                  <li>
                    <a href={`https://wa.me/${waIconDigits}`} target="_blank" rel="noopener" aria-label="WhatsApp" title="WhatsApp">
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false">
                        <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3-.2.2-.8.8-.8 2s.8 2.3 1 2.5c.1.2 1.6 2.5 4 3.5 1.5.6 2 .7 2.8.6.4-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.2z" />
                      </svg>
                    </a>
                  </li>
                ) : null}
                {s.facebook_url ? (
                  <li>
                    <a href={s.facebook_url} target="_blank" rel="noopener" aria-label="Facebook" title="Facebook">
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false">
                        <path d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12z" />
                      </svg>
                    </a>
                  </li>
                ) : null}
                {s.instagram_url ? (
                  <li>
                    <a href={s.instagram_url} target="_blank" rel="noopener" aria-label="Instagram" title="Instagram">
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" focusable="false">
                        <rect x="3" y="3" width="18" height="18" rx="5" />
                        <circle cx="12" cy="12" r="4.2" />
                        <circle cx="17.4" cy="6.6" r="1.1" fill="currentColor" stroke="none" />
                      </svg>
                    </a>
                  </li>
                ) : null}
                {s.tiktok_url ? (
                  <li>
                    <a href={s.tiktok_url} target="_blank" rel="noopener" aria-label="TikTok" title="TikTok">
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false">
                        <path d="M16.6 3c.4 2.2 1.8 3.6 4 3.8v3.2a7.4 7.4 0 0 1-4-1.2v6.6A5.9 5.9 0 1 1 10.7 9.6v3.3a2.7 2.7 0 1 0 2.7 2.6V3h3.2z" />
                      </svg>
                    </a>
                  </li>
                ) : null}
              </ul>
            </dd>
          </div>
        </div>
      ) : null}
      {s.quote_label ? (
        <div className="ml-contact__row ml-contact__row--wide">
          <Icon>
            <path d="M7 3h7l5 5v13H7z" />
            <path d="M14 3v5h5M10 13h6M10 17h6" />
          </Icon>
          <div>
            <dt>{s.quote_text || 'Need prices?'}</dt>
            <dd>
              <a href={s.quote_link || '/pages/request-for-quote'}>{s.quote_label}</a>
            </dd>
          </div>
        </div>
      ) : null}
    </dl>
  );

  const aside = (
    <div className="ml-contact__aside">
      {minimal ? intro : null}
      {rows && s.details_heading ? <h2 className="ml-contact__form-title">{s.details_heading}</h2> : null}
      {image && !minimal && !rows ? (
        <div className="ml-contact__photo">
          <img
            src={imageUrl(image, 1400)}
            srcSet={srcSet(image, [600, 900, 1200, 1400])}
            sizes="(min-width: 990px) 50vw, 100vw"
            alt=""
            loading="eager"
          />
        </div>
      ) : null}
      {split ? (
        <div className="ml-contact__overlay">
          {intro}
          {list}
        </div>
      ) : (
        list
      )}
    </div>
  );

  const blocks = blocksOf(section).filter((b) => b.type === 'field');

  return (
    <div
      id={s.anchor ? handleize(s.anchor) : undefined}
      className={`ml-contact ml-sec${split ? ' ml-contact--split' : ''}${minimal ? ' ml-contact--minimal' : ''}${rows ? ' ml-contact--rows' : ''}`}
      style={{ '--ml-accent': s.accent, '--ml-accent-fg': '#fff' } as React.CSSProperties}
    >
      <div className="ml-wrap ml-contact__inner">
        {rows ? (
          <>
            <div className="ml-contact__head">{intro}</div>
            <div className={`ml-contact__top${hasMedia ? '' : ' ml-contact__top--text'}`}>
              {aside}
              {/* Rows layout: the shop map beside the details, then the form across the full width */}
              <div className="ml-contact__map">
                <iframe
                  src={`https://maps.google.com/maps?q=${mapQuery}&z=16&output=embed`}
                  title="Map to the Mr. Loriku shop"
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  allowFullScreen
                />
              </div>
            </div>
          </>
        ) : (
          aside
        )}
        <ContactForm
          blocks={blocks}
          path={context.path}
          formName={s.form_name}
          formHeading={s.form_heading}
          formText={s.form_text}
          requiredNote={s.required_note}
          privacyText={s.privacy_text}
          buttonLabel={s.button_label}
          successHeading={s.success_heading}
          successText={s.success_text}
          againLabel={s.again_label}
        >
          {!split && !minimal && !rows ? (
            <>
              {intro}
              <hr className="ml-contact__rule" />
            </>
          ) : null}
        </ContactForm>
        {rows && hasMedia ? (
          <div className="ml-contact__media">
            {image ? (
              <div className="ml-contact__media-photo">
                <img
                  src={imageUrl(image, 1200)}
                  srcSet={srcSet(image, [500, 800, 1200])}
                  sizes="(min-width: 990px) 40vw, 100vw"
                  alt=""
                  loading="eager"
                />
              </div>
            ) : null}
            {s.card_text ? (
              <div className="ml-contact__note">
                <p className="ml-contact__note-text">{s.card_text}</p>
                {s.card_name ? <p className="ml-contact__note-name">{s.card_name}</p> : null}
                {s.card_role ? <p className="ml-contact__note-role">{s.card_role}</p> : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
