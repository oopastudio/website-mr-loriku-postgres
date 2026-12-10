import { eq } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { savedLists } from './schema';

// Saved items (heart buttons) kept with the customer's account, so the list follows them to any device.
// The browser keeps its own copy (components/saved/saved-store.ts) and sends the whole list after each change.

export type SavedItem = { handle: string; title: string; url: string; image: string; price: string };
export const SAVED_MAX = 60;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
// Links stay on this site; images on this site or https
const localUrl = (v: unknown) => { const u = text(v, 500); return u.startsWith('/') && !u.startsWith('//') ? u : ''; };
const imageUrl = (v: unknown) => { const u = text(v, 1000); return /^https:\/\//.test(u) || (u.startsWith('/') && !u.startsWith('//')) ? u : ''; };

/** Keeps only well-formed entries, one per handle, newest first, at most 60. */
export function cleanSaved(input: unknown): SavedItem[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: SavedItem[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const handle = text(r.handle, 255).trim();
    if (!handle || seen.has(handle)) continue;
    seen.add(handle);
    out.push({ handle, title: text(r.title, 300), url: localUrl(r.url), image: imageUrl(r.image), price: text(r.price, 40) });
    if (out.length >= SAVED_MAX) break;
  }
  return out;
}

export async function getSaved(organisationId: number, accountId: number): Promise<SavedItem[]> {
  return withOrg(async (tx) => (await tx.select({ items: savedLists.items }).from(savedLists).where(eq(savedLists.accountId, accountId)))[0]?.items ?? [], organisationId);
}

export async function putSaved(organisationId: number, accountId: number, input: unknown): Promise<SavedItem[]> {
  const items = cleanSaved(input);
  await withOrg((tx) => tx.insert(savedLists).values({ organisationId, accountId, items }).onConflictDoUpdate({ target: [savedLists.accountId], set: { items, updatedAt: new Date() } }), organisationId);
  return items;
}
