'use client';

// Port of snippets/ml-form-field.liquid: one contact-form field, rendered from a "field" block.
// Shared by the quote and contact sections. The label becomes the field name in the email;
// email, phone, name and the main message use Shopify's standard contact keys
// (contact[email], contact[phone], contact[name], contact[body]).

import { useEffect, useRef, type FormEvent } from 'react';
import type { Block } from '@/lib/types';

type FieldBlock = Block & { id: string };

const CODES =
  'TL|🇹🇱|670|#### ####,ID|🇮🇩|62|### #### ####,AU|🇦🇺|61|### ### ###,PT|🇵🇹|351|### ### ###,SG|🇸🇬|65|#### ####,PH|🇵🇭|63|### ### ####,MY|🇲🇾|60|## ### ####,TH|🇹🇭|66|## ### ####,VN|🇻🇳|84|### ### ###,CN|🇨🇳|86|### #### ####,JP|🇯🇵|81|## #### ####,KR|🇰🇷|82|## #### ####,IN|🇮🇳|91|##### #####,NZ|🇳🇿|64|## ### ####,BR|🇧🇷|55|## ##### ####,US|🇺🇸|1|### ### ####,GB|🇬🇧|44|#### ######,AE|🇦🇪|971|## ### ####,HK|🇭🇰|852|#### ####,TW|🇹🇼|886|### ### ###'
    .split(',')
    .map((c) => c.split('|'));

/** The field's name in the payload, as Shopify's contact form would post it. */
export function fieldKey(b: Record<string, any>): string {
  let key = String(b.label ?? '').replace(/[[\]]/g, '').trim();
  if (b.field_type === 'email') key = 'email';
  else if (b.field_type === 'tel') key = 'phone';
  if (b.autocomplete === 'name') key = 'name';
  if (b.main_message && b.field_type === 'textarea') key = 'body';
  return key;
}

// Group the digits the way numbers are written in the chosen country (e.g. TL 7xxx xxxx)
function mlFormat(digits: string, pattern: string) {
  let out = '';
  let i = 0;
  for (const ch of pattern) {
    if (i >= digits.length) break;
    out += ch === '#' ? digits[i++] : ch;
  }
  return i < digits.length ? out + digits.slice(i) : out;
}

function mlApply(wrap: HTMLElement) {
  const code = wrap.querySelector<HTMLSelectElement>('[data-ml-phone-code]');
  const input = wrap.querySelector<HTMLInputElement>('[data-ml-phone-number]');
  if (!code || !input) return;
  const pattern = code.selectedOptions[0]?.dataset.format || '';
  if (!pattern || input.value.trim().startsWith('+')) return;
  input.placeholder = pattern.replace(/#/g, 'x').replace(/^x/, code.value === '+670' ? '7' : 'x');
  input.maxLength = pattern.length;
  input.value = mlFormat(input.value.replace(/\D/g, '').replace(/^0+/, ''), pattern);
}

/** Phone number with the country code in front, as the theme sends it ("+670 7407 7799"). */
export function phoneValue(wrap: Element): string {
  const code = wrap.querySelector<HTMLSelectElement>('[data-ml-phone-code]');
  const input = wrap.querySelector<HTMLInputElement>('input[type="tel"]');
  const number = input?.value.trim() ?? '';
  if (number && !number.startsWith('+') && code) return `${code.value} ${number.replace(/^0+/, '')}`;
  return number;
}

function PhoneInput({ fid, name, b }: { fid: string; name: string; b: Record<string, any> }) {
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (wrap.current) mlApply(wrap.current);
  }, []);
  const apply = (e: FormEvent<HTMLDivElement>) => mlApply(e.currentTarget);
  return (
    <div className="ml-phone" data-ml-phone="" ref={wrap} onInput={apply} onChange={apply}>
      <select className="ml-phone__code" aria-label="Country code" data-ml-phone-code="" defaultValue="+670">
        {CODES.map((c) => (
          <option key={c[0]} value={`+${c[2]}`} title={c[0]} data-format={c[3]}>
            {c[1]} +{c[2]}
          </option>
        ))}
      </select>
      <input
        id={fid}
        type="tel"
        name={name}
        defaultValue=""
        inputMode="tel"
        placeholder={b.placeholder || '7xxx xxxx'}
        size={10}
        data-ml-phone-number=""
        autoComplete="tel-national"
        required={!!b.required}
        aria-describedby={b.help ? `${fid}-help` : undefined}
      />
    </div>
  );
}

export default function MlFormField({ block }: { block: FieldBlock }) {
  const b = block.settings ?? {};
  const type: string = b.field_type || 'text';
  const fid = `Field-${block.id}`;
  const name = `contact[${fieldKey(b)}]`;
  let ac: string | undefined = b.autocomplete;
  if (type === 'email') ac = 'email';
  if (type === 'tel') ac = 'tel';
  const choices = b.options ? String(b.options).split(',').map((c: string) => c.trim()) : [];
  const required = !!b.required;
  const describedBy = b.help ? `${fid}-help` : undefined;
  const star = required ? (
    <>
      {' '}
      <span aria-hidden="true">*</span>
    </>
  ) : null;

  let control: React.ReactNode;
  switch (type) {
    case 'textarea':
      control = (
        <textarea
          id={fid}
          name={name}
          rows={b.main_message ? 6 : 3}
          placeholder={b.placeholder || undefined}
          required={required}
          aria-describedby={describedBy}
          defaultValue=""
        />
      );
      break;
    case 'select':
      control = (
        <select id={fid} name={name} required={required} aria-describedby={describedBy} defaultValue="">
          <option value="">{b.placeholder || '–'}</option>
          {choices.map((c: string) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      );
      break;
    case 'tel':
      control = <PhoneInput fid={fid} name={name} b={b} />;
      break;
    default:
      control = (
        <input
          id={fid}
          type={type}
          name={name}
          defaultValue=""
          placeholder={b.placeholder || undefined}
          autoComplete={ac && ac !== 'off' ? ac : undefined}
          spellCheck={type === 'email' ? false : undefined}
          autoCapitalize={type === 'email' ? 'off' : undefined}
          min={type === 'date' ? new Date().toISOString().slice(0, 10) : undefined}
          suppressHydrationWarning={type === 'date'}
          required={required}
          aria-describedby={describedBy}
        />
      );
  }

  return (
    <div className={`ml-field${b.width === 'half' ? ' ml-field--half' : ''}`}>
      {type === 'radio' ? (
        <fieldset className="ml-field__group" aria-describedby={describedBy}>
          <legend className="ml-field__label">
            {b.label}
            {star}
          </legend>
          <div className="ml-field__choices">
            {choices.map((c: string) => (
              <label className="ml-choice" key={c}>
                <input type="radio" name={name} value={c} required={required} />
                <span>{c}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <>
          <label className="ml-field__label" htmlFor={fid}>
            {b.label}
            {star}
          </label>
          {control}
        </>
      )}
      {b.help ? (
        <p className="ml-field__help" id={`${fid}-help`}>
          {b.help}
        </p>
      ) : null}
    </div>
  );
}
