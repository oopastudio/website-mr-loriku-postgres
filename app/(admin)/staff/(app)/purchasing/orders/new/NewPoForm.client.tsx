'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { ArrowRight, Building2, Check, ChevronDown, MapPin, Package, Search, X } from 'lucide-react';
import { createPoAction, searchPoItemsAction } from '../../actions';
import type { PoPickRow } from '../../data';
import { moneyCents } from '@/lib/money-input';

type Supplier = { id: number; name: string; currency: string; termsDays: number };
type Location = { id: number; code: string; name: string };
type Line = PoPickRow & { quantity: string; cost: string };

export type NewPoLabels = Record<
  | 'supplier' | 'selectSupplier' | 'searchSuppliers' | 'destination' | 'selectDestination' | 'searchLocations' | 'noMatches'
  | 'products' | 'supplierSku' | 'qty' | 'cost' | 'total' | 'remove' | 'searchToAdd' | 'addProducts' | 'searchProducts' | 'available'
  | 'selected' | 'cancel' | 'addToPo' | 'close' | 'noProducts' | 'loading' | 'costSummary' | 'orderDetails' | 'variantsItems'
  | 'poDetails' | 'expectedOn' | 'reference' | 'note' | 'terms' | 'termsDays' | 'currency' | 'createDraft' | 'needSupplier' | 'needDestination',
  string
>;

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
// The running total reads "8,50" as $8.50, the same as the server (QA loop 2026-12-03, SO3-1)
const toMinor = (s: string) => { const n = moneyCents(s); return Number.isNaN(n) ? 0 : n; };
const fmt = (minor: number, currency: string) => {
  const v = (minor / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'USD' ? `$${v}` : `${v} ${currency}`;
};

/** A pill that opens a searchable list, like Shopify's supplier and destination pickers. */
function Picker<T extends { id: number }>({ name, icon, placeholder, searchLabel, noMatches, items, value, onChange, labelOf, textOf }: {
  name: string; icon: React.ReactNode; placeholder: string; searchLabel: string; noMatches: string; items: T[]; value: number | null;
  onChange: (id: number) => void; labelOf: (x: T) => React.ReactNode; textOf: (x: T) => string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const current = items.find((x) => x.id === value);
  const shown = items.filter((x) => textOf(x).toLowerCase().includes(q.trim().toLowerCase()));
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  const pick = (id: number) => { onChange(id); setOpen(false); setQ(''); };
  return (
    <div className="adm-pick" ref={box}>
      <input type="hidden" name={name} value={value ?? ''} />
      <button type="button" className="adm-pick-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon}<span>{current ? textOf(current) : placeholder}</span><ChevronDown size={16} strokeWidth={2} aria-hidden className="adm-pick-chev" />
      </button>
      {open && (
        <div className="adm-pick-menu">
          <label className="adm-pick-search"><Search size={16} strokeWidth={2} aria-hidden /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchLabel} aria-label={searchLabel}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (shown[0]) pick(shown[0].id); } }} /></label>
          <ul role="listbox" aria-label={placeholder}>
            {shown.map((x) => (
              <li key={x.id} role="option" aria-selected={x.id === value} tabIndex={0} onClick={() => pick(x.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(x.id); } }}>
                <span>{labelOf(x)}</span>{x.id === value && <Check size={16} strokeWidth={2} aria-hidden />}
              </li>
            ))}
            {!shown.length && <li className="adm-pick-empty">{noMatches}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The "Add products" dialog: browse or search stocked products, tick variants, add them. */
function AddProducts({ open, initialQuery, supplierId, already, t, onClose, onAdd }: {
  open: boolean; initialQuery: string; supplierId: number | null; already: Set<number>; t: NewPoLabels; onClose: () => void; onAdd: (rows: PoPickRow[]) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState(initialQuery);
  const [rows, setRows] = useState<PoPickRow[]>([]);
  const [picked, setPicked] = useState<Map<number, PoPickRow>>(new Map());
  const [pending, start] = useTransition();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); setQ(initialQuery); setPicked(new Map()); }
    if (!open && d.open) d.close();
  }, [open, initialQuery]);
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => start(async () => setRows(await searchPoItemsAction(q, supplierId))), 250);
    return () => clearTimeout(id);
  }, [q, open, supplierId]);
  const groups = useMemo(() => {
    const m = new Map<number, { product: string; image: string | null; rows: PoPickRow[] }>();
    for (const r of rows) { const g = m.get(r.productId) ?? { product: r.product, image: r.image, rows: [] }; g.rows.push(r); m.set(r.productId, g); }
    return [...m.entries()];
  }, [rows]);
  const toggle = (list: PoPickRow[], on: boolean) => setPicked((prev) => {
    const next = new Map(prev);
    for (const r of list) { if (already.has(r.stockItemId)) continue; if (on) next.set(r.stockItemId, r); else next.delete(r.stockItemId); }
    return next;
  });
  return (
    <dialog ref={ref} className="adm-dialog adm-addp" onClose={onClose} aria-labelledby="addp-h">
      <header>
        <h2 id="addp-h">{t.addProducts}</h2>
        <button type="button" className="adm-dialog-x" onClick={onClose} aria-label={t.close}><X size={20} strokeWidth={2} aria-hidden /></button>
      </header>
      <div className="adm-addp-search">
        <label className="adm-pick-search"><Search size={16} strokeWidth={2} aria-hidden /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.searchProducts} aria-label={t.searchProducts} /></label>
      </div>
      <div className="adm-addp-list" aria-busy={pending}>
        <div className="adm-addp-head"><span>{t.products}</span><span>{t.available}</span></div>
        {groups.map(([pid, g]) => {
          const free = g.rows.filter((r) => !already.has(r.stockItemId));
          const all = free.length > 0 && free.every((r) => picked.has(r.stockItemId));
          const single = g.rows.length === 1 && !g.rows[0].variant;
          return (
            <div key={pid} className="adm-addp-group">
              <label className="adm-addp-row adm-addp-product">
                <input type="checkbox" checked={all || (single && already.has(g.rows[0].stockItemId))} disabled={!free.length} onChange={(e) => toggle(g.rows, e.target.checked)} />
                <span className="adm-thumb">{g.image ? <img src={g.image} alt="" width={40} height={40} loading="lazy" /> : <Package size={20} strokeWidth={2} aria-hidden />}</span>
                <span className="adm-addp-name">{g.product}{single && g.rows[0].sku && <small>{g.rows[0].sku}</small>}</span>
                {single && <span className="adm-num">{g.rows[0].available}</span>}
              </label>
              {!single && g.rows.map((r) => (
                <label key={r.stockItemId} className="adm-addp-row adm-addp-variant">
                  <input type="checkbox" checked={picked.has(r.stockItemId) || already.has(r.stockItemId)} disabled={already.has(r.stockItemId)} onChange={(e) => toggle([r], e.target.checked)} />
                  <span className="adm-addp-name">{r.variant ?? r.product}{r.sku && <small>{r.sku}</small>}</span>
                  <span className="adm-num">{r.available}</span>
                </label>
              ))}
            </div>
          );
        })}
        {!groups.length && <p className="adm-addp-empty">{pending ? t.loading : t.noProducts}</p>}
      </div>
      <footer>
        <span className="adm-addp-count">{fill(t.selected, { n: picked.size })}</span>
        <button type="button" className="adm-btn ghost" onClick={onClose}>{t.cancel}</button>
        <button type="button" className="adm-btn" disabled={!picked.size} onClick={() => { onAdd([...picked.values()]); onClose(); }}>{t.addToPo}</button>
      </footer>
    </dialog>
  );
}

export function NewPoForm({ suppliers, locations, currencies, t, formKey }: { suppliers: Supplier[]; locations: Location[]; currencies: string[]; t: NewPoLabels; formKey: string }) {
  const [supplierId, setSupplierId] = useState<number | null>(null);
  const [destinationId, setDestinationId] = useState<number | null>(locations.length === 1 ? locations[0].id : null);
  const [currency, setCurrency] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [dialog, setDialog] = useState<{ open: boolean; q: string }>({ open: false, q: '' });
  const [missing, setMissing] = useState('');
  const supplier = suppliers.find((s) => s.id === supplierId);
  const cur = currency || supplier?.currency || 'USD';
  const items = lines.reduce((n, l) => n + (Number(l.quantity) || 0), 0);
  const total = lines.reduce((n, l) => n + (Number(l.quantity) || 0) * toMinor(l.cost), 0);
  const already = new Set(lines.map((l) => l.stockItemId));
  const add = (rows: PoPickRow[]) => setLines((prev) => [...prev, ...rows.filter((r) => !prev.some((l) => l.stockItemId === r.stockItemId))
    .map((r) => ({ ...r, quantity: '1', cost: ((r.lastCost ?? r.avgCostCents ?? 0) / 100).toFixed(2) }))]);
  const set = (id: number, patch: Partial<Line>) => setLines((prev) => prev.map((l) => (l.stockItemId === id ? { ...l, ...patch } : l)));

  return (
    <form id="po-new" action={createPoAction} className="adm-po-new" onSubmit={(e) => {
      const why = !supplierId ? t.needSupplier : !destinationId ? t.needDestination : '';
      if (why) { e.preventDefault(); setMissing(why); }
    }}>
      <input type="hidden" name="key" value={formKey} />{/* a double-click creates one order (QA loop 2026-12-03, L1 O-2) */}
      <input type="hidden" name="lines" value={JSON.stringify(lines.map((l) => ({ stockItemId: l.stockItemId, quantity: Number(l.quantity) || 0, unitCost: l.cost })))} />
      <div className="adm-po-main">
        <div className="adm-po-card">
          <div className="adm-po-route">
            <Picker name="supplierId" icon={<Building2 size={20} strokeWidth={2} aria-hidden />} placeholder={t.selectSupplier} searchLabel={t.searchSuppliers} noMatches={t.noMatches}
              items={suppliers} value={supplierId} onChange={(id) => { setSupplierId(id); setCurrency(''); setMissing(''); }}
              textOf={(s) => s.name} labelOf={(s) => <>{s.name} <small>{s.currency}</small></>} />
            <ArrowRight size={20} strokeWidth={2} aria-hidden className="adm-po-route-arrow" />
            <Picker name="destinationId" icon={<MapPin size={20} strokeWidth={2} aria-hidden />} placeholder={t.selectDestination} searchLabel={t.searchLocations} noMatches={t.noMatches}
              items={locations} value={destinationId} onChange={(id) => { setDestinationId(id); setMissing(''); }}
              textOf={(l) => `${l.code} · ${l.name}`} labelOf={(l) => <>{l.name} <small>{l.code}</small></>} />
          </div>
          {missing && <p className="adm-msg bad" role="alert" style={{ margin: '0 20px 16px' }}>{missing}</p>}
          {lines.length > 0 && (
            <div className="adm-table-wrap">
              <table className="adm-table adm-po-lines">
                <thead><tr><th>{t.products}</th><th>{t.supplierSku}</th><th>{t.qty}</th><th>{fill(t.cost, { currency: cur })}</th><th className="adm-num">{t.total}</th><th><span className="adm-sr">{t.remove}</span></th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.stockItemId}>
                      <td>
                        <div className="adm-po-item">
                          <span className="adm-thumb">{l.image ? <img src={l.image} alt="" width={40} height={40} loading="lazy" /> : <Package size={20} strokeWidth={2} aria-hidden />}</span>
                          <span>{l.product}<span className="adm-sub">{[l.variant, l.sku].filter(Boolean).join(' · ')}</span></span>
                        </div>
                      </td>
                      <td className="adm-nowrap adm-po-sku" data-label={t.supplierSku}>{l.supplierSku ?? <span className="adm-muted">—</span>}</td>
                      <td data-label={t.qty}><input type="number" min={1} step={1} required value={l.quantity} onChange={(e) => set(l.stockItemId, { quantity: e.target.value })} aria-label={`${t.qty}: ${l.product}`} className="adm-po-qty" /></td>
                      <td data-label={fill(t.cost, { currency: cur })}><input inputMode="decimal" required value={l.cost} onChange={(e) => set(l.stockItemId, { cost: e.target.value })} aria-label={`${fill(t.cost, { currency: cur })}: ${l.product}`} className="adm-po-cost" /></td>
                      <td className="adm-num adm-nowrap adm-po-line-total" data-label={t.total}>{fmt((Number(l.quantity) || 0) * toMinor(l.cost), cur)}</td>
                      <td className="adm-po-x"><button type="button" className="adm-icon-x" onClick={() => setLines((p) => p.filter((x) => x.stockItemId !== l.stockItemId))} aria-label={`${t.remove}: ${l.product}`}><X size={16} strokeWidth={2} aria-hidden /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <label className="adm-po-add">
            <Search size={20} strokeWidth={2} aria-hidden />
            <input placeholder={t.searchToAdd} aria-label={t.searchToAdd} value="" readOnly onClick={() => setDialog({ open: true, q: '' })} onFocus={(e) => { e.currentTarget.blur(); setDialog({ open: true, q: '' }); }}
              onKeyDown={(e) => { if (e.key.length === 1) { e.preventDefault(); setDialog({ open: true, q: e.key }); } }} />
          </label>
        </div>
      </div>

      <aside className="adm-po-side">
        <section>
          <h2>{t.costSummary}</h2>
          <div className="adm-po-card"><section>
            <dl className="adm-po-sum">
              <div><dt style={{ color: 'var(--ink)', fontWeight: 700 }}>{t.orderDetails}</dt><dd /></div>
              <div><dt>{fill(t.variantsItems, { v: lines.length, n: items })}</dt><dd>{fmt(total, cur)}</dd></div>
              <div className="total"><dt>{t.total}</dt><dd>{fmt(total, cur)}</dd></div>
            </dl>
          </section></div>
        </section>
        <section>
          <h2>{t.poDetails}</h2>
          <div className="adm-po-card">
            <section className="adm-po-stack">
              <label>{t.expectedOn} <input name="expectedOn" type="date" /></label>
              <label>{t.reference} <input name="reference" maxLength={100} /></label>
              <label>{t.note} <textarea name="note" rows={3} /></label>
            </section>
            <section className="adm-po-stack">
              <div className="adm-po-chips">
                <span className="adm-chip">{t.terms} <b>{supplier ? fill(t.termsDays, { n: supplier.termsDays }) : '—'}</b></span>
                <label className="adm-chip adm-chip-select">{t.currency}
                  <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                    <option value="">{supplier ? supplier.currency : 'USD'}</option>
                    {currencies.filter((c) => c !== (supplier?.currency ?? 'USD')).map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
              </div>
            </section>
          </div>
        </section>
      </aside>

      <AddProducts open={dialog.open} initialQuery={dialog.q} supplierId={supplierId} already={already} t={t} onClose={() => setDialog({ open: false, q: '' })} onAdd={add} />
    </form>
  );
}
