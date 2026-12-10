import type { Tr } from '@/lib/i18n/tr-core';

// Stored status keys ("partially_received", "bank_transfer", "exchange") as words people read:
// "Partially received", "Bank transfer", "Exchange" (29 Nov test, Low: raw status keys).
// Pages show statuses through this instead of `tr.msg(s.replace(/_/g, ' '))`.

/** Keys whose words differ from the key itself. */
const WORDS: Record<string, string> = {
  bank_transfer: 'bank transfer',
  store_credit: 'store credit',
  part_paid: 'part paid',
  on_hold: 'on hold',
  dead: 'failed',
  processing: 'sending',
};

const sentence = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** A status or kind key as a label: "partially_received" reads "Partially received". */
export function statusLabel(tr: Tr, key: string | null | undefined): string {
  if (!key) return '—';
  const words = WORDS[key] ?? key.replace(/_/g, ' ');
  return sentence(tr.msg(words));
}
