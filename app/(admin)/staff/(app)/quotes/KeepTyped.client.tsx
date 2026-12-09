'use client';

import { useEffect } from 'react';
import { addLine } from './QuoteLines.client';

// Find reloads the quote page with ?find=, which used to wipe what was typed in the editor below it: the
// customer's details, terms and lines (QA loop 2026-12-03, L1 O-7). On Find, the editor's fields are kept in
// this tab's session storage and put back after the reload. Rows are numbered existing lines, then found
// items, then blank rows; the blank rows move down by however many items the new search found. Found rows
// from the previous search are not kept (the search replaced them).
// Saving does the same (QA loop 2026-12-03, O2-6): a save error reloads the page with ?error= and the same
// search, so what was typed is put back row for row; after a successful save it is dropped. Find also takes
// the chosen account, so found items come at that account's prices (QA loop 2026-12-03, S2-1).

type Saved = { lines: number; found: number; values: [string, string][]; kind?: 'find' | 'save' };

export function KeepTyped({ formId, findId, lines, found }: { formId: string; findId: string; lines: number; found: number }) {
  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    const find = document.getElementById(findId) as HTMLFormElement | null;
    if (!form || !find) return;
    const key = `quote-typed:${location.pathname}`;
    const field = (el: Element): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      (el instanceof HTMLInputElement && el.type !== 'hidden') || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        sessionStorage.removeItem(key);
        const saved = JSON.parse(raw) as Saved;
        const restore = saved.kind !== 'save' || new URLSearchParams(location.search).has('error');
        for (const [name, value] of restore ? saved.values : []) {
          let target = name;
          const m = name.match(/^(\w+?)_(\d+)$/);
          if (m && (saved.kind !== 'save' || saved.found !== found)) { // the same search after a save error: rows line up as they were
            const i = Number(m[2]);
            if (i >= saved.lines && i < saved.lines + saved.found) continue;
            if (i >= saved.lines + saved.found) target = `${m[1]}_${i - saved.found + found}`;
          }
          // A line added on the page before Find or a failed save: add rows until it exists again
          const n = target.match(/_(\d+)$/);
          for (let guard = 0; n && !form.elements.namedItem(target) && guard < 200; guard++) if (addLine(form) == null) break;
          const el = form.elements.namedItem(target);
          if (el instanceof Element && field(el)) el.value = value;
        }
      }
    } catch { /* storage blocked: nothing to restore */ }
    const save = (kind: 'find' | 'save') => {
      try {
        const values = [...form.elements].filter(field).filter((el) => el.name).map((el) => [el.name, el.value] as [string, string]);
        sessionStorage.setItem(key, JSON.stringify({ lines, found, values, kind } satisfies Saved));
      } catch { /* storage blocked: Find works as before */ }
    };
    const onFind = () => {
      const company = form.elements.namedItem('companyId');
      const into = find.elements.namedItem('company');
      if (company instanceof HTMLSelectElement && into instanceof HTMLInputElement) into.value = company.value;
      save('find');
    };
    const onSave = () => save('save');
    find.addEventListener('submit', onFind);
    form.addEventListener('submit', onSave);
    return () => { find.removeEventListener('submit', onFind); form.removeEventListener('submit', onSave); };
  }, [formId, findId, lines, found]);
  return null;
}
