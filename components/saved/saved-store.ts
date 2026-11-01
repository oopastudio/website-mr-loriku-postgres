'use client';

// Saved items ("heart" buttons), ported from snippets/ml-commerce.liquid.
//
// The list lives in this browser only: localStorage "ml-saved" holds a JSON array, newest first,
// at most 60 entries, each { handle, title, url, image, price } where `price` is already formatted
// (e.g. "$12.00", from `p.price_min | money`) and `image` is a 600px image URL. The same key and
// shape as the Shopify theme, so lists saved on the old site keep working.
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
}

export function removeSaved(handle: string) {
  writeSaved(readSaved().filter((i) => i.handle !== handle));
  syncSaved();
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
