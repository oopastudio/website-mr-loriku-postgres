// Turns a theme contact form into the JSON body sent to app/api/contact and app/api/quote.
// Field names stay Shopify's: `contact[email]` becomes body.contact.email, so the backend sees
// the same keys the Shopify contact email showed (Form, name, email, phone, body, custom labels).

import { phoneValue } from './ml-form-field';

export type ContactPayload = { form_type: 'contact' | 'customer'; contact: Record<string, string>; items?: unknown[] };
export type SubmitResult = { ok: true } | { ok: false; errors: string[] };

export function collectContact(form: HTMLFormElement): Record<string, string> {
  const contact: Record<string, string> = {};
  for (const [name, value] of new FormData(form).entries()) {
    const m = name.match(/^contact\[(.+)\]$/);
    if (!m || typeof value !== 'string') continue;
    contact[m[1]] = contact[m[1]] ? `${contact[m[1]]}, ${value}` : value;
  }
  // Phone fields: add the chosen country code in front of the number
  form.querySelectorAll('[data-ml-phone]').forEach((wrap) => {
    const input = wrap.querySelector<HTMLInputElement>('input[type="tel"]');
    const m = input?.name.match(/^contact\[(.+)\]$/);
    if (m) contact[m[1]] = phoneValue(wrap);
  });
  return contact;
}

export async function submitJson(url: string, body: ContactPayload): Promise<SubmitResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) return { ok: true };
    const errors: string[] = Array.isArray(data?.errors) ? data.errors : [];
    return { ok: false, errors: errors.length ? errors : ['Something went wrong. Please try again.'] };
  } catch {
    return { ok: false, errors: ['Something went wrong. Check your connection and try again.'] };
  }
}

// Session flags shared with the newsletter sign-ups (snippets/ml-newsletter.liquid)
export const SUBSCRIBED_KEY = 'ml-subscribed';
export const LAST_EMAIL_KEY = 'ml-last-email';
export function storageGet(store: 'localStorage' | 'sessionStorage', key: string): string | null {
  try {
    return window[store].getItem(key);
  } catch {
    return null;
  }
}
export function storageSet(store: 'localStorage' | 'sessionStorage', key: string, value: string) {
  try {
    window[store].setItem(key, value);
  } catch {
    // blocked
  }
}
