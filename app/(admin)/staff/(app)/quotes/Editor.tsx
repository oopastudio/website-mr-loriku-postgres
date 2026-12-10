import { diliDay } from '@/modules/platform/fx';
import { plain, SERVICES, type FoundVariant } from './data';
import { FindMore } from '../FindMore';
import { staffTr } from '@/lib/i18n/server';
import { KeepTyped } from './KeepTyped.client';
import { QuoteLines } from './QuoteLines.client';

type Line = { variantId: number | null; title: string; sku: string | null; quantity: number; unitPriceCents: number; service: string | null; note: string | null };
type Values = { companyId: number | null; customerName: string | null; customerPhone: string | null; customerEmail: string | null; termsDays: number | null; validUntil: string | null; discountCents: number; depositDueCents: number; note: string | null };
type Company = { id: number; code: string; name: string; creditLimitCents: number; paymentTermsDays: number };

const BLANK_ROWS = 1; // one blank line to start; "Add line" adds more (Han, 9 Dec 2026)
type Row = Line & { found?: boolean };
const variantTitle = (v: FoundVariant) => (v.variant && v.variant !== 'Default Title' ? `${v.product} · ${v.variant}` : v.product);

/** Search for catalogue items; the matches are added to the editor below with a quantity of 0. */
export async function FindItems({ path, find, error }: { path: string; find?: string; error?: string }) {
  const tr = await staffTr();
  return (
    <form className="adm-filters" action={path} id="quote-find">
      <input type="hidden" name="company" defaultValue="" />{/* set from the editor's account on Find (QA loop 2026-12-03, S2-1) */}
      <input className="grow" name="find" placeholder={tr('Find an item to add: scan a barcode, or type a SKU or name')} defaultValue={find} aria-label={tr('Find an item')} autoFocus={!!find && !error} />{/* after a save error the focus stays off the search (QA loop 2026-12-03, SO3-21) */}
      <button className="adm-btn ghost">{tr('Find')}</button>
    </form>
  );
}

/** The quote editor: customer, lines (existing, found in the catalogue, free text), and terms. */
export async function Editor({ action, hidden, companies, values, lines, found, find, submit }: {
  action: (f: FormData) => Promise<void>; hidden: Record<string, string | number>; companies: Company[]; values?: Values; lines: Line[]; found: FoundVariant[]; find?: string; submit: string;
}) {
  const tr = await staffTr();
  const blank: Row = { variantId: null, title: '', sku: null, quantity: 1, unitPriceCents: 0, service: null, note: null };
  const rows: Row[] = [
    ...lines,
    ...found.map((v) => ({ variantId: v.id, title: variantTitle(v), sku: v.sku, quantity: 0, unitPriceCents: v.priceCents, service: null, note: null, found: true })),
    ...Array.from({ length: BLANK_ROWS }, () => blank),
  ];
  const row = (l: Row, i: number | string) => (
              <tr key={i}>
                <td>
                  <input type="hidden" name="row" value={i} />
                  <input type="hidden" name={`variant_${i}`} value={l.variantId ?? ''} />
                  <input type="hidden" name={`sku_${i}`} value={l.sku ?? ''} />
                  {/* The price as shown, so the server can tell a typed price from a found or saved one (QA loop 2026-12-03, SO3-6) */}
                  {l.variantId != null && <input type="hidden" name={`${l.found ? 'found' : 'saved'}_${i}`} value={plain(l.unitPriceCents)} />}
                  {/* A catalogue line keeps the catalogue's name when saved, so it isn't editable here (QA loop 2026-12-03, L1 O-30) */}
                  <input name={`title_${i}`} defaultValue={l.title} readOnly={!!l.variantId} placeholder={l.variantId ? '' : tr('Free-text line, e.g. Logo set-up')} aria-label={tr('Item')} />
                  <div className="adm-sub">{l.variantId ? `${l.sku ?? tr('No SKU')} · ${l.found ? tr('found: set a quantity to add it') : tr('catalogue name: add details in the note')}` : tr('Not from the catalogue')}</div>
                </td>
                <td className="adm-num" data-label={tr('Qty')}><input name={`qty_${i}`} type="number" min={0} step={1} defaultValue={l.quantity} aria-label={tr('Quantity')} /></td>
                <td className="adm-num" data-label={tr('Unit price ($)')}><input name={`price_${i}`} inputMode="decimal" defaultValue={plain(l.unitPriceCents)} aria-label={tr('Unit price')} /></td>
                <td data-label={tr('Service')}>
                  <select name={`service_${i}`} defaultValue={l.service ?? ''} aria-label={tr('Service')}>
                    <option value="">{tr('None')}</option>
                    {Object.entries(SERVICES).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}
                  </select>
                </td>
                <td data-label={tr('Note')}><input name={`note_${i}`} defaultValue={l.note ?? ''} aria-label={tr('Line note')} placeholder={tr('e.g. logo on left chest')} /></td>
                <td className="adm-quote-x"><button type="button" className="adm-icon-btn" data-remove-line aria-label={tr('Remove line')} title={tr('Remove line')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg></button></td>
              </tr>
  );
  return (
    <>
    <form action={action} id="quote-editor">
      <KeepTyped formId="quote-editor" findId="quote-find" lines={lines.length} found={found.length} />{/* Find keeps what was typed (QA loop 2026-12-03, L1 O-7) */}
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {values && <input type="hidden" name="savedCompany" value={values.companyId ?? ''} />}
      <section className="adm-card">
        <h2 style={{ marginTop: 0 }}>{tr('Customer')}</h2>
        <div className="adm-qgrid adm-qgrid-2">
          <label>{tr('Account')}
            <select name="companyId" defaultValue={values?.companyId ?? ''}>
              <option value="">{tr('No account (enter a name)')}</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.code}{c.creditLimitCents > 0 ? ` · ${tr('{n} day terms', { n: c.paymentTermsDays })}` : ''}</option>)}
            </select>
          </label>
          <label>{tr('Customer name')} <input name="customerName" defaultValue={values?.customerName ?? ''} placeholder={tr('For a customer without an account, or the contact person')} /></label>
          <label>{tr('Phone')} <input name="customerPhone" defaultValue={values?.customerPhone ?? ''} placeholder="7723 4567" inputMode="tel" /></label>
          <label>{tr('Email')} <input name="customerEmail" type="email" defaultValue={values?.customerEmail ?? ''} placeholder="name@example.com" /></label>
        </div>
      </section>

      <h2>{tr('Lines')}</h2>
      {find && !found.length && <p className="adm-muted">{tr('Nothing in the catalogue matches “{find}”. Add it as a free-text line instead.', { find })}</p>}
      <FindMore count={found.length} find={find} />
      {/* When the lines area is under 860 px wide (phones, tablets, a narrow window beside the menu) each line is a card: item on top, then quantity, price, service and note, all on screen (QA loop 2026-12-03, O2-13) */}
      <style>{`.adm-quote-lines { container-type: inline-size; }
      @container (max-width: 860px) {
        .adm-quote-lines thead { display: none; }
        .adm-quote-lines tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 12px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
        .adm-quote-lines td { display: block; padding: 0; border: 0; text-align: left; }
        .adm-quote-lines td:first-child { grid-column: 1 / -1; }
        .adm-quote-lines td[data-label]::before { content: attr(data-label); display: block; font-size: 12px; color: var(--muted); }
        .adm-quote-lines input, .adm-quote-lines select { width: 100% !important; min-width: 0 !important; }
        .adm-quote-lines td.adm-quote-x { grid-column: 1 / -1; display: flex; justify-content: flex-end; margin: -8px -8px 0 0; }
      }
      .adm-quote-lines td.adm-quote-x { width: 52px; padding-left: 0; padding-right: 8px; text-align: right; }
      .adm-quote-lines .adm-quote-x .adm-icon-btn { color: var(--ink-2); }
      .adm-quote-lines .adm-quote-x .adm-icon-btn:hover { background: var(--hover); color: var(--ink); }
      .adm-quote-foot { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 16px; }
      .adm-quote-foot > .adm-sub { margin: 0; max-width: 72ch; }
      .adm-quote-add { margin: 0; flex: none; }
      @media (max-width: 640px) { .adm-quote-foot { flex-direction: column-reverse; align-items: stretch; } .adm-quote-add .adm-btn { width: 100%; } }
      /* Even columns: every field fills its column, 16 px apart (Han, 9 Dec 2026) */
      @container (min-width: 861px) {
        .adm-quote-lines table { table-layout: fixed; width: 100%; }
        .adm-quote-lines col.q-item { width: 32%; }
        .adm-quote-lines col.q-qty { width: 112px; }
        .adm-quote-lines col.q-price { width: 144px; }
        .adm-quote-lines col.q-service { width: 18%; }
        .adm-quote-lines col.q-x { width: 64px; }
        .adm-quote-lines th, .adm-quote-lines td { padding-left: 8px; padding-right: 8px; vertical-align: top; }
        .adm-quote-lines th:first-child, .adm-quote-lines td:first-child { padding-left: 16px; }
        .adm-quote-lines td input, .adm-quote-lines td select { width: 100%; min-width: 0; }
        .adm-quote-lines td.adm-num input { text-align: right; }
        .adm-quote-lines td.adm-quote-x { width: auto; padding: 12px 8px 0 0; }
      }
      @container (max-width: 860px) {
        .adm-quote-lines td.adm-num, .adm-quote-lines td.adm-num::before { text-align: left; }
        .adm-quote-lines td.adm-quote-x { width: auto; padding: 0; margin: -4px -8px -4px 0; }
      }
      #quote-editor .adm-card + h2 { margin-top: 32px; }
      .adm-qgrid { display: grid; gap: 24px 16px; align-items: start; }
      .adm-qgrid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .adm-qgrid-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .adm-qgrid-full { grid-column: 1 / -1; }
      .adm-qgrid input, .adm-qgrid select, .adm-qgrid textarea { width: 100%; min-width: 0; }
      .adm-qgrid label small { margin-top: -4px; }
      .adm-qactions { display: flex; justify-content: flex-end; margin: 24px 0 48px; }
      @media (max-width: 1024px) { .adm-qgrid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 640px) { .adm-qgrid-2, .adm-qgrid-4 { grid-template-columns: 1fr; } .adm-qactions .adm-btn { width: 100%; } }`}</style>
      <div className="adm-table-wrap adm-quote-lines">
        <table className="adm-table">
          <colgroup><col className="q-item" /><col className="q-qty" /><col className="q-price" /><col className="q-service" /><col /><col className="q-x" /></colgroup>
          <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Qty')}</th><th className="adm-num">{tr('Unit price ($)')}</th><th>{tr('Service')}</th><th>{tr('Note')}</th><th><span className="adm-sr">{tr('Remove')}</span></th></tr></thead>
          <tbody>
            {rows.map((l, i) => row(l, i))}
          </tbody>
        </table>
      </div>
      {/* The hint on the left, Add line on the right, right under the lines (Han, 9 Dec 2026) */}
      <div className="adm-quote-foot">
        <p className="adm-sub">{tr('Remove a line, or set its quantity to 0, to leave it out. Embroidery and printing go on their own line with the service chosen.')}</p>
        <QuoteLines formId="quote-editor" label={tr('Add line')} />
      </div>

      <section className="adm-card" style={{ marginTop: 32 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Terms')}</h2>
        {/* Labels on one line, help under the field, the note full width (Han, 9 Dec 2026) */}
        <div className="adm-qgrid adm-qgrid-4">
          <label>{tr('Discount ($)')} <input name="discount" inputMode="decimal" defaultValue={plain(values?.discountCents || null)} placeholder="0.00" /></label>
          <label>{tr('Deposit due ($)')} <input name="deposit" inputMode="decimal" defaultValue={plain(values?.depositDueCents || null)} placeholder="0.00" aria-describedby="q-deposit-help" /><small id="q-deposit-help">{tr('Blank: the deposit rule for pay-on-order draft orders.')}</small></label>
          <label>{tr('Payment terms (days)')} <input name="termsDays" type="number" min={0} defaultValue={values?.termsDays ?? ''} placeholder={tr('Pay on order')} aria-describedby="q-terms-help" /><small id="q-terms-help">{tr('Blank: pay on order. Only accounts with a credit limit can have terms.')}</small></label>
          <label>{tr('Valid until')} <input name="validUntil" type="date" min={diliDay()} defaultValue={values?.validUntil && values.validUntil >= diliDay() ? values.validUntil : ''} aria-describedby="q-valid-help" /><small id="q-valid-help">{tr('Blank: the standard validity.')}</small></label>
          {/* Several lines, so a website request's note keeps its line breaks; the staff part is named (QA loop 2026-12-03, SO3-8) */}
          <label className="adm-qgrid-full">{tr('Note to the customer')} <textarea name="note" rows={values?.note?.includes('\n') ? 6 : 3} defaultValue={values?.note ?? ''} aria-describedby="q-note-help" /><small id="q-note-help">{tr('Anything after the “For staff only” line is hidden from the customer.')}</small></label>
        </div>
      </section>
      <div className="adm-qactions"><button className="adm-btn">{submit}</button></div>
    </form>
    {/* A blank line for "Add line" to copy, outside the form so it never posts; __I__ becomes the row number */}
    <table hidden inert id="quote-line-template"><tbody>{row(blank, '__I__')}</tbody></table>
    </>
  );
}
