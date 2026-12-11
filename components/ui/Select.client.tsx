'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';

// (Han, 3 Dec 2026: the native select opens as the grey system menu on a Mac.) A select-only combobox in the
// site's own style: the trigger looks like the inputs beside it, the panel opens under it (above when there's no
// room) and has keyboard support like a native select. `onChange` gets the option's value, as the select's did;
// `name` adds a hidden input for a form post.

/** `swatch`: a CSS background shown as a colour dot before the label (colour choices) */
export type SelectOption = { value: string; label: string; swatch?: string };

export function Select({ id, value, options, onChange, name, className = '', disabled = false }: {
  id?: string;
  /** Shown but can't be opened, e.g. an item that only comes in one colour */
  disabled?: boolean;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  name?: string;
  className?: string;
}) {
  const auto = useId();
  const base = id ?? `sel${auto.replace(/:/g, '')}`;
  const listId = `${base}-list`;
  const optId = (i: number) => `${base}-opt-${i}`;
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false); // panel above the trigger
  const selected = Math.max(0, options.findIndex((o) => o.value === value));
  const [active, setActive] = useState(selected);
  const typed = useRef({ text: '', at: 0 });

  const show = () => { setActive(selected); setOpen(true); };
  const pick = (i: number) => { const o = options[i]; if (o) onChange(o.value); setOpen(false); };

  // Flip above when the panel doesn't fit below and there's more room above
  useLayoutEffect(() => {
    if (!open || !root.current || !list.current) return;
    const r = root.current.getBoundingClientRect();
    const h = list.current.offsetHeight + 8;
    setUp(window.innerHeight - r.bottom < h && r.top > window.innerHeight - r.bottom);
  }, [open]);
  // A click outside closes it
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  // Keep the active option in view
  useEffect(() => {
    if (open) document.getElementById(optId(active))?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    const move = (i: number) => { e.preventDefault(); if (!open) setOpen(true); setActive(Math.max(0, Math.min(last, i))); };
    switch (e.key) {
      case 'ArrowDown': return open ? move(active + 1) : (e.preventDefault(), show());
      case 'ArrowUp': return open ? move(active - 1) : (e.preventDefault(), show());
      case 'Home': return move(0);
      case 'End': return move(last);
      case 'Enter': case ' ':
        e.preventDefault();
        return open ? pick(active) : show();
      case 'Escape': if (open) { e.preventDefault(); setOpen(false); } return;
      case 'Tab': if (open) setOpen(false); return;
    }
    // Type-ahead: letters typed within a second find the next option starting with them
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 1000 ? typed.current.text : '') + e.key.toLowerCase(), at: now };
      const t = typed.current.text;
      const from = open ? active : selected;
      const order = options.map((_, i) => (from + (t.length > 1 ? 0 : 1) + i) % options.length);
      const hit = order.find((i) => options[i].label.toLowerCase().startsWith(t));
      if (hit != null) { e.preventDefault(); if (open) setActive(hit); else onChange(options[hit].value); }
    }
  };

  return (
    <div ref={root} className={`ml-select${open ? ' is-open' : ''}${up ? ' is-up' : ''}${disabled ? ' is-disabled' : ''} ${className}`.trim()}>
      <button id={base} type="button" className="ml-select__trigger" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        aria-activedescendant={open ? optId(active) : undefined} disabled={disabled} onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}>
        <span className="ml-select__value">
          {options[selected]?.swatch && <i className="ml-select__swatch" style={{ background: options[selected].swatch }} aria-hidden="true" />}
          {options[selected]?.label ?? ''}
        </span>
        <ChevronDown className="ml-select__chevron" size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      <ul ref={list} id={listId} className="ml-select__panel" role="listbox" aria-labelledby={base} hidden={!open} tabIndex={-1}>
        {options.map((o, i) => (
          <li key={o.value} id={optId(i)} role="option" aria-selected={i === selected} className={`ml-select__option${i === active ? ' is-active' : ''}`}
            onPointerMove={() => setActive(i)} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(i)}>
            <span>{o.swatch && <i className="ml-select__swatch" style={{ background: o.swatch }} aria-hidden="true" />}{o.label}</span>
            {i === selected && <Check className="ml-select__check" size={16} strokeWidth={2.25} aria-hidden="true" />}
          </li>
        ))}
      </ul>
      {name && <input type="hidden" name={name} value={value} />}
    </div>
  );
}
