'use client';

import { useEffect } from 'react';

// Port of the inline script in sections/ml-footer.liquid:
// phones: columns fold into +/- rows; wider screens: always open (summary clicks do nothing).
export function MlFooterFold() {
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 750px)');
    const sync = () =>
      document.querySelectorAll<HTMLDetailsElement>('[data-ml-foot-col]').forEach((col) => {
        col.open = wide.matches;
      });
    sync();
    wide.addEventListener('change', sync);
    const onClick = (event: MouseEvent) => {
      const summary = (event.target as Element | null)?.closest?.('.ml-foot summary');
      if (summary && wide.matches) event.preventDefault();
    };
    document.addEventListener('click', onClick);
    return () => {
      wide.removeEventListener('change', sync);
      document.removeEventListener('click', onClick);
    };
  }, []);
  return null;
}
