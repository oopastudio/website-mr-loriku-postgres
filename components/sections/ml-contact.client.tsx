'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import type { Block } from '@/lib/types';
import MlFormField from '@/components/forms/ml-form-field';
import { AfterFormSignup, FormErrors, FormSuccess } from '@/components/forms/form-parts';
import { LAST_EMAIL_KEY, collectContact, storageSet, submitJson } from '@/components/forms/form-submit';

type Props = {
  blocks: (Block & { id: string })[];
  path: string;
  formName?: string;
  formHeading?: string;
  formText?: string;
  requiredNote?: string;
  privacyText?: string;
  buttonLabel?: string;
  successHeading?: string;
  successText?: string;
  againLabel?: string;
  children?: ReactNode;
};

/** The contact form card (the {% form 'contact' %} part of ml-contact). Posts JSON to /api/contact. */
export default function ContactForm(p: Props) {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [key, setKey] = useState(0);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const contact = collectContact(e.currentTarget);
    if (contact.email) storageSet('sessionStorage', LAST_EMAIL_KEY, contact.email.trim());
    setBusy(true);
    const res = await submitJson('/api/contact', { form_type: 'contact', contact });
    setBusy(false);
    if (res.ok) {
      setErrors([]);
      setSent(true);
    } else setErrors(res.errors);
  };

  const again = () => {
    setSent(false);
    setErrors([]);
    setKey((k) => k + 1);
  };

  return (
    <div className="ml-contact__panel ml-form-panel">
      {p.children}
      <form method="post" action="/api/contact" id="ContactForm" acceptCharset="UTF-8" className="ml-contact__form" onSubmit={onSubmit} key={key}>
        {sent ? (
          <FormSuccess heading={p.successHeading ?? ''} text={p.successText} againLabel={p.againLabel} againHref={p.path} onAgain={again} />
        ) : (
          <>
            <FormErrors errors={errors} />
            {p.formName ? <input type="hidden" name="contact[Form]" value={p.formName} /> : null}
            {p.formHeading ? <h2 className="ml-contact__form-title">{p.formHeading}</h2> : null}
            {p.formText ? <p className="ml-contact__form-text">{p.formText}</p> : null}
            {p.requiredNote ? <p className="ml-form-note">{p.requiredNote}</p> : null}
            <div className="ml-form-fields">
              {p.blocks.map((b) => (
                <MlFormField key={b.id} block={b} />
              ))}
            </div>
            <p className="ml-form-privacy">{p.privacyText ? `${p.privacyText} ` : ''}See our <a href="/pages/privacy">privacy policy</a>.</p>
            <button type="submit" className="ml-btn ml-btn--accent ml-form-submit" disabled={busy} aria-busy={busy || undefined}>
              {p.buttonLabel}
            </button>
          </>
        )}
      </form>
      <AfterFormSignup formSent={sent} />
    </div>
  );
}
