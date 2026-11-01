'use client';

import { useEffect } from 'react';

/** Registers the service worker that keeps the till's screens available offline. */
export function RegisterSW() {
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') navigator.serviceWorker.register('/till-sw.js', { scope: '/till' }).catch(() => {});
  }, []);
  return null;
}
