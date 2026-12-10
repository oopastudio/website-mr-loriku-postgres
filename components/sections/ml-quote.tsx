import type { SectionProps } from './registry';
import { blocksOf } from '@/lib/theme';
import { handleize } from '@/lib/format';
import QuoteForm from './ml-quote.client';

// Port of sections/ml-quote.liquid + assets/ml-quote.js. Step 1 is the quote builder (search the
// store, add products with options and a quantity per size, or add items the store doesn't stock
// with a photo or link); step 2 is the contact fields (blocks). Posts JSON to app/api/quote.

export default function MlQuote({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const HeadingTag = (s.heading_tag || 'h1') as 'h1' | 'h2';
  const phoneHref = String(s.phone ?? '').replace(/[ \-()]/g, '');
  const waDigits = String(s.whatsapp ?? '').replace(/[+ \-()]/g, '');
  const hasContact = !!(s.phone || s.whatsapp || s.email || s.contact_text);
  const blocks = blocksOf(section).filter((b) => b.type === 'field');
  const steps = blocksOf(section).filter((b) => b.type === 'step');

  return (
    <div
      id={s.anchor ? handleize(s.anchor) : undefined}
      className="ml-quote ml-sec"
      style={{ '--ml-accent': s.accent, '--ml-accent-fg': '#fff' } as React.CSSProperties}
    >
      <div className="ml-wrap ml-quote__inner">
        <div className="ml-quote__intro">
          {s.eyebrow ? <p className="ml-eyebrow">{s.eyebrow}</p> : null}
          {s.heading ? <HeadingTag className="ml-title">{s.heading}</HeadingTag> : null}
          {s.text ? <div className="ml-quote__text" dangerouslySetInnerHTML={{ __html: s.text }} /> : null}
          {steps.length ? (
            <div className="ml-quote__how">
              {s.steps_heading ? <h2 className="ml-quote__how-title">{s.steps_heading}</h2> : null}
              <ol className="ml-quote__steps">
                {steps.map((b) => (
                  <li key={b.id}>
                    <b>{b.settings?.title}</b>
                    <span>{b.settings?.text}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {hasContact ? (
            <div className="ml-quote__contact">
              {s.contact_heading ? <p className="ml-quote__contact-title">{s.contact_heading}</p> : null}
              <ul className="ml-quote__contact-list">
                {s.phone ? (
                  <li>
                    <span className="ml-quote__contact-label">{s.phone_label}</span>
                    <a href={`tel:${phoneHref}`}>{s.phone}</a>
                  </li>
                ) : null}
                {s.whatsapp ? (
                  <li>
                    <span className="ml-quote__contact-label">{s.whatsapp_label}</span>
                    <a href={`https://wa.me/${waDigits}`} target="_blank" rel="noopener">
                      {s.whatsapp}
                    </a>
                  </li>
                ) : null}
                {s.email ? (
                  <li>
                    <span className="ml-quote__contact-label">{s.email_label}</span>
                    <a href={`mailto:${s.email}`}>{s.email}</a>
                  </li>
                ) : null}
              </ul>
              {s.contact_text ? <div className="ml-quote__contact-text" dangerouslySetInnerHTML={{ __html: s.contact_text }} /> : null}
            </div>
          ) : null}
        </div>

        <QuoteForm
          sectionId={section.id}
          path={context.path}
          blocks={blocks}
          s={{
            form_name: s.form_name,
            products_heading: s.products_heading,
            products_text: s.products_text,
            search_label: s.search_label,
            search_placeholder: s.search_placeholder,
            empty_text: s.empty_text,
            custom_button: s.custom_button,
            custom_help: s.custom_help,
            uploads: !!s.upload_product,
            fallback_label: s.fallback_label,
            details_heading: s.details_heading,
            required_note: s.required_note,
            privacy_text: s.privacy_text,
            button_label: s.button_label,
            success_heading: s.success_heading,
            success_text: s.success_text,
            again_label: s.again_label,
          }}
        />
      </div>
    </div>
  );
}
