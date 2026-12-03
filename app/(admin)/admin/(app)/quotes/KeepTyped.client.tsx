'use client';

import { useEffect } from 'react';

// Find reloads the quote page with ?find=, which used to wipe what was typed in the editor below it: the
// customer's details, terms and lines (QA loop 2026-12-03, L1 O-7). On Find, the editor's fields are kept in
// this tab's session storage and put back after the reload. Rows are numbered existing lines, then found
// items, then blank rows; the blank rows move down by however many items the new search found. Found rows
// from the previous search are not kept (the search replaced them).

type Saved = { lines: number; found: number; values: [string, string][] };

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
        for (const [name, value] of saved.values) {
          let target = name;
          const m = name.match(/^(\w+?)_(\d+)$/);
          if (m) {
            const i = Number(m[2]);
            if (i >= saved.lines && i < saved.lines + saved.found) continue;
            if (i >= saved.lines + saved.found) target = `${m[1]}_${i - saved.found + found}`;
          }
          const el = form.elements.namedItem(target);
          if (el instanceof Element && field(el)) el.value = value;
        }
      }
    } catch { /* storage blocked: nothing to restore */ }
    const save = () => {
      try {
        const values = [...form.elements].filter(field).filter((el) => el.name).map((el) => [el.name, el.value] as [string, string]);
        sessionStorage.setItem(key, JSON.stringify({ lines, found, values } satisfies Saved));
      } catch { /* storage blocked: Find works as before */ }
    };
    find.addEventListener('submit', save);
    return () => find.removeEventListener('submit', save);
  }, [formId, findId, lines, found]);
  return null;
}
