'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * A settings form with Shopify's contextual save bar: nothing to press until something changes, then a bar
 * "Unsaved changes" with Discard and Save stays at the top of the screen. Closing or reloading with changes asks first.
 */
export function SettingsForm({ action, back, labels, children }: {
  action: (f: FormData) => void; back: string; children: React.ReactNode;
  labels: { unsaved: string; discard: string; save: string };
}) {
  const form = useRef<HTMLFormElement>(null);
  const [dirty, setDirty] = useState(false);
  const check = () => {
    const f = form.current;
    if (!f) return;
    const changed = Array.from(f.elements).some((el) =>
      (el instanceof HTMLInputElement && el.type !== 'hidden' && el.value !== el.defaultValue)
      || (el instanceof HTMLTextAreaElement && el.value !== el.defaultValue)
      || (el instanceof HTMLSelectElement && Array.from(el.options).some((o) => o.selected !== o.defaultSelected)));
    setDirty(changed);
  };
  // Closing the tab or reloading with changes asks first
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const discard = () => { form.current?.reset(); setDirty(false); };
  return (
    <form ref={form} action={action} className="adm-set-form" onInput={check} onChange={check} onSubmit={() => setDirty(false)}>
      <input type="hidden" name="back" value={back} />
      <div className={`adm-set-bar${dirty ? ' is-on' : ''}`} role="region" aria-label={labels.unsaved} hidden={!dirty}>
        <span>{labels.unsaved}</span>
        <div>
          <button type="button" className="adm-btn ghost" onClick={discard}>{labels.discard}</button>
          <button className="adm-btn">{labels.save}</button>
        </div>
      </div>
      {children}
      <div className="adm-set-foot"><button className="adm-btn" disabled={!dirty}>{labels.save}</button></div>
    </form>
  );
}
