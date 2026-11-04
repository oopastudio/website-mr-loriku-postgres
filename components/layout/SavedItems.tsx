'use client';

import { useEffect } from 'react';
import { installSavedButtons, syncSaved } from '@/components/saved/saved-store';

// Saved items from snippets/ml-commerce.liquid, installed once site-wide: delegated [data-ml-save]
// heart clicks, the header count ([data-ml-saved-count]) and window.mlSaved. The logic lives in the
// shared store (components/saved/saved-store.ts); this just makes sure it runs on every page.
export function SavedItems() {
  useEffect(() => {
    installSavedButtons();
    syncSaved();
  }, []);
  return null;
}
