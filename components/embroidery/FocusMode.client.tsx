'use client';

import { useEffect } from 'react';

// (Han, 3 Dec 2026) Hides the shop chrome while the wizard is open. The root layout also sets the class on a full
// page load, so nothing flashes; this covers arriving and leaving by in-app navigation.
export function FocusMode() {
  useEffect(() => {
    document.body.classList.add('ml-focus');
    return () => document.body.classList.remove('ml-focus');
  }, []);
  return null;
}
