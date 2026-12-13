import { jsonBody } from '@/lib/strip-nul';

// Shared validation for the contact and quote route handlers. Bodies mirror Shopify's form posts:
// { form_type: 'contact' | 'customer', contact: { Form, name, email, phone, body, <custom labels> } }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FIELDS = 40;
const MAX_VALUE = 20000;

export type ContactBody = { form_type: 'contact' | 'customer'; contact: Record<string, string> };

export function parseContactBody(raw: unknown): { body: ContactBody; errors: string[] } {
  const errors: string[] = [];
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const form_type = obj.form_type === 'customer' ? 'customer' : 'contact';
  const contact: Record<string, string> = {};
  const long = new Set<string>();
  const src = obj.contact && typeof obj.contact === 'object' ? (obj.contact as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(src).slice(0, MAX_FIELDS)) {
    if (typeof v !== 'string' || k.length > 100) continue;
    // Too long: one error, and the field is kept (cut) so it isn't also reported as blank (pre-production test 13 Dec 2026)
    if (v.length > MAX_VALUE) {
      errors.push(`${k} is too long.`);
      long.add(k);
    }
    contact[k] = v.slice(0, MAX_VALUE).trim();
  }
  if (!long.has('email')) {
    if (!contact.email) errors.push("Email can't be blank.");
    else if (!EMAIL.test(contact.email)) errors.push('Email is invalid.');
  }
  return { body: { form_type, contact }, errors };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await jsonBody(req);
  } catch {
    return null;
  }
}
