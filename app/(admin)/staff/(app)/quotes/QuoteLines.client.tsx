'use client';

import { useEffect } from 'react';

// Quote lines are added and removed on the page (Han, 9 Dec 2026): the editor starts with one blank line, "Add
// line" adds another from the blank row template, and each line has a remove button. Rows keep their own
// number (row_N), so a removed row leaves a gap the save simply skips.

const TEMPLATE_ID = 'quote-line-template';

/** Adds a blank line at the end of the editor's table; returns its row number. */
export function addLine(form: HTMLFormElement, focus = false): number | null {
  const tpl = document.querySelector(`#${TEMPLATE_ID} tr`);
  const body = form.querySelector('.adm-quote-lines tbody');
  if (!tpl || !body) return null;
  const used = [...form.querySelectorAll<HTMLInputElement>('input[name="row"]')].map((el) => Number(el.value));
  const next = used.length ? Math.max(...used) + 1 : 0;
  const holder = document.createElement('tbody');
  holder.innerHTML = tpl.outerHTML.replaceAll('__I__', String(next));
  const tr = holder.firstElementChild;
  if (!tr) return null;
  body.appendChild(tr);
  if (focus) tr.querySelector<HTMLInputElement>(`input[name="title_${next}"]`)?.focus();
  return next;
}

export function QuoteLines({ formId, label }: { formId: string; label: string }) {
  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as Element | null)?.closest('[data-remove-line]');
      if (!btn || !form.contains(btn)) return;
      const tr = btn.closest('tr');
      const body = tr?.parentElement;
      if (!tr || !body) return;
      const next = (tr.nextElementSibling ?? tr.previousElementSibling) as HTMLElement | null;
      tr.remove();
      if (!body.querySelector('tr')) addLine(form, true); // always one line to type in
      else next?.querySelector<HTMLInputElement>('input:not([type=hidden]):not([readonly])')?.focus();
    };
    form.addEventListener('click', onClick);
    return () => form.removeEventListener('click', onClick);
  }, [formId]);
  return (
    <p className="adm-quote-add">
      <button type="button" className="adm-btn ghost" onClick={(e) => { const f = (e.currentTarget as HTMLElement).closest('form'); if (f) addLine(f, true); }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        {label}
      </button>
    </p>
  );
}
