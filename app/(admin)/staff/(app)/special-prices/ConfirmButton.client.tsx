'use client';

import { useId, useRef, useState } from 'react';
import { X } from 'lucide-react';

/**
 * A submit button that asks first. Clicking it checks the form, then opens a pop-up with a summary built
 * from the form's current values; "Confirm" submits. Used for every special-price change (Han, 30 Nov 2026).
 */
export function ConfirmButton({ label, title, confirm, cancel, close, summary, tone, id }: {
  /** A fixed id for the dialog title, for pages where useId differs between server and browser. */
  id?: string;
  label: string; title: string; confirm: string; cancel: string; close: string;
  /** Lines for the pop-up; {field} is replaced with the form's value for that field (a select shows its option text). */
  summary: string[]; tone?: 'ghost' | 'danger';
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  const [lines, setLines] = useState<string[]>([]);
  const auto = useId();
  const hid = id ?? auto;
  const fill = (form: HTMLFormElement, s: string) =>
    s.replace(/\{(\w+)\}/g, (_, k: string) => {
      const el = form.elements.namedItem(k);
      if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.text ?? '';
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.trim() || '—';
      return '';
    });
  const open = () => {
    const form = btn.current?.form;
    if (!form || !form.reportValidity()) return;
    setLines(summary.map((s) => fill(form, s)).filter((s) => !/^[^:]*:\s*—$/.test(s)));
    dlg.current?.showModal();
  };
  const go = () => {
    dlg.current?.close();
    btn.current?.form?.requestSubmit();
  };
  return (
    <>
      <button ref={btn} type="button" className={`adm-btn${tone ? ` ${tone}` : ''}`} onClick={open}>{label}</button>
      <dialog ref={dlg} className="adm-dialog adm-confirm" aria-labelledby={hid}>
        <header>
          <h2 id={hid}>{title}</h2>
          <button type="button" className="adm-dialog-x" onClick={() => dlg.current?.close()} aria-label={close}><X size={20} strokeWidth={2} aria-hidden /></button>
        </header>
        <div className="adm-confirm-body">{lines.map((l, i) => <p key={i}>{l}</p>)}</div>
        <footer>
          <button type="button" className="adm-btn ghost" onClick={() => dlg.current?.close()}>{cancel}</button>
          <button type="button" className={`adm-btn${tone === 'danger' ? ' danger' : ''}`} onClick={go} autoFocus>{confirm}</button>
        </footer>
      </dialog>
    </>
  );
}
