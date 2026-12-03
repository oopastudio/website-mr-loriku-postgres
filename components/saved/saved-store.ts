'use client';

// Saved items ("heart" buttons), ported from snippets/ml-commerce.liquid.
//
// The browser keeps the list in localStorage "ml-saved": a JSON array, newest first,
// at most 60 entries, each { handle, title, url, image, price } where `price` is already formatted
// (e.g. "$12.00", from `p.price_min | money`) and `image` is a 600px image URL. The same key and
// shape as the Shopify theme, so lists saved on the old site keep working.
//
// Signed-in customers: the list is also kept with the account (/api/account/saved), so it follows them
// to any device. On each page load the browser fetches the account's list; a visitor's list joins the
// account at sign-in; every change is sent back. "ml-saved-owner" remembers which account the local copy
// belongs to, so signing out (or another customer signing in on this browser) clears it.
//
// Heart buttons anywhere on the page use the theme's markup and are handled by one delegated
// click listener (installSavedButtons):
//   <button type="button" class="ml-save" data-ml-save data-handle=".." data-title=".." data-url=".."
//           data-image=".." data-price=".." aria-pressed="false" aria-label="Add to favorites">
// Count bubbles: any element with [data-ml-saved-count]. Changes fire `ml:saved` on document
// (detail = the list), like the theme.

import { useSyncExternalStore } from 'react';

export const SAVED_KEY = 'ml-saved';
export const SAVED_MAX = 60;
export const SAVED_EVENT = 'ml:saved';
const OWNER_KEY = 'ml-saved-owner';

export type SavedItem = { handle: string; title: string; url: string; image: string; price: string };

export function readSaved(): SavedItem[] {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeSaved(list: SavedItem[]) {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, SAVED_MAX)));
  } catch {
    // Storage full or blocked: nothing to do
  }
}

function owner(): string {
  try {
    return localStorage.getItem(OWNER_KEY) || '';
  } catch {
    return '';
  }
}

function setOwner(code: string) {
  try {
    if (code) localStorage.setItem(OWNER_KEY, code);
    else localStorage.removeItem(OWNER_KEY);
  } catch {
    // Storage blocked: the list just stays in this browser
  }
}

let pushTimer: number | undefined;
/** Sends the list to the signed-in account shortly after a change (several quick clicks: one request). */
function pushSoon() {
  if (!owner()) return;
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    fetch('/api/account/saved', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: readSaved() }), keepalive: true }).catch(() => {
      // Offline: the next page load sends it again
    });
  }, 400);
}

/** Brings the local list in line with the signed-in account (or clears it after sign-out). */
async function syncWithAccount() {
  let data: { account: string | null; items: SavedItem[] };
  try {
    const res = await fetch('/api/account/saved', { cache: 'no-store' });
    if (!res.ok) return;
    data = await res.json();
  } catch {
    return; // Offline: keep the local list
  }
  const was = owner();
  if (!data.account) {
    if (was) {
      writeSaved([]);
      setOwner('');
      syncSaved();
    }
    return;
  }
  let list = data.items;
  let send = false;
  // Same customer: the account's list wins (it may have changed on another device)
  if (!was) {
    // A visitor just signed in: their list joins the account's
    const local = readSaved();
    const known = new Set(local.map((i) => i.handle));
    list = [...local, ...list.filter((i) => !known.has(i.handle))];
    send = local.length > 0;
  }
  // Another customer's list on this browser is replaced by this account's
  writeSaved(list);
  setOwner(data.account);
  syncSaved();
  if (send) pushSoon();
}

/** Updates every heart button and count bubble on the page, then fires `ml:saved`. */
export function syncSaved() {
  if (typeof document === 'undefined') return;
  const list = readSaved();
  const handles = new Set(list.map((i) => i.handle));
  document.querySelectorAll<HTMLElement>('[data-ml-saved-count]').forEach((el) => {
    el.textContent = String(list.length);
    el.hidden = !list.length;
  });
  document.querySelectorAll<HTMLElement>('[data-ml-save]').forEach((b) => {
    const on = handles.has(b.dataset.handle || '');
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', on ? 'Remove from favorites' : 'Add to favorites');
  });
  snapshot = null;
  document.dispatchEvent(new CustomEvent(SAVED_EVENT, { detail: list }));
}

export function isSaved(handle: string): boolean {
  return readSaved().some((i) => i.handle === handle);
}

export function addSaved(item: SavedItem) {
  const list = readSaved().filter((i) => i.handle !== item.handle);
  list.unshift(item);
  writeSaved(list);
  syncSaved();
  pushSoon();
}

export function removeSaved(handle: string) {
  writeSaved(readSaved().filter((i) => i.handle !== handle));
  syncSaved();
  pushSoon();
}

/** Adds the item, or removes it when it is already saved. Returns true when it is now saved. */
export function toggleSaved(item: SavedItem): boolean {
  if (isSaved(item.handle)) {
    removeSaved(item.handle);
    return false;
  }
  addSaved(item);
  return true;
}

declare global {
  interface Window {
    mlSaved?: { read: () => SavedItem[]; sync: () => void; remove: (handle: string) => void };
    __mlSavedT?: number;
  }
}

/**
 * Installs the theme's site-wide behaviour once: delegated clicks on [data-ml-save] buttons,
 * re-sync when cards are added to the page or another tab changes the list, and `window.mlSaved`.
 * Safe to call from several components; only the first call does anything.
 */
export function installSavedButtons() {
  if (typeof window === 'undefined' || window.mlSaved) return;
  window.mlSaved = { read: readSaved, sync: syncSaved, remove: removeSaved };
  document.addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest?.<HTMLElement>('[data-ml-save]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const d = b.dataset;
    toggleSaved({ handle: d.handle || '', title: d.title || '', url: d.url || '', image: d.image || '', price: d.price || '' });
  });
  // Cards arrive later on filtered and paginated listings
  new MutationObserver(() => {
    window.clearTimeout(window.__mlSavedT);
    window.__mlSavedT = window.setTimeout(syncSaved, 100);
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('storage', (e) => {
    if (e.key === SAVED_KEY) syncSaved();
  });
  syncSaved();
  void syncWithAccount();
}

// React binding: const list = useSavedItems(); (server snapshot is an empty list)
let snapshot: SavedItem[] | null = null;
const EMPTY: SavedItem[] = [];
function subscribe(cb: () => void) {
  const onChange = () => {
    snapshot = null;
    cb();
  };
  document.addEventListener(SAVED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    document.removeEventListener(SAVED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}
function getSnapshot() {
  if (!snapshot) snapshot = readSaved();
  return snapshot;
}

export function useSavedItems(): SavedItem[] {
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
}
