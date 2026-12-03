import { diliDay } from '@/modules/platform/fx';
import { plain, SERVICES, type FoundVariant } from './data';
import { FindMore } from '../FindMore';
import { staffTr } from '@/lib/i18n/server';
import { KeepTyped } from './KeepTyped.client';

type Line = { variantId: number | null; title: string; sku: string | null; quantity: number; unitPriceCents: number; service: string | null; note: string | null };
type Values = { companyId: number | null; customerName: string | null; customerPhone: string | null; customerEmail: string | null; termsDays: number | null; validUntil: string | null; discountCents: number; depositDueCents: number; note: string | null };
type Company = { id: number; code: string; name: string; creditLimitCents: number; paymentTermsDays: number };

const BLANK_ROWS = 3;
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
  const rows: (Line & { found?: boolean })[] = [
    ...lines,
    ...found.map((v) => ({ variantId: v.id, title: variantTitle(v), sku: v.sku, quantity: 0, unitPriceCents: v.priceCents, service: null, note: null, found: true })),
    ...Array.from({ length: BLANK_ROWS }, () => ({ variantId: null, title: '', sku: null, quantity: 0, unitPriceCents: 0, service: null, note: null })),
  ];
  return (
    <form action={action} id="quote-editor">
      <KeepTyped formId="quote-editor" findId="quote-find" lines={lines.length} found={found.length} />{/* Find keeps what was typed (QA loop 2026-12-03, L1 O-7) */}
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {values && <input type="hidden" name="savedCompany" value={values.companyId ?? ''} />}
      <section className="adm-card">
        <h2 style={{ marginTop: 0 }}>{tr('Customer')}</h2>
        <div className="adm-filters" style={{ marginBottom: 0 }}>
          <label>{tr('Account')}
            <select name="companyId" defaultValue={values?.companyId ?? ''}>
              <option value="">{tr('No account (enter a name)')}</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.code}{c.creditLimitCents > 0 ? ` · ${tr('{n} day terms', { n: c.paymentTermsDays })}` : ''}</option>)}
            </select>
          </label>
          <label className="grow">{tr('Customer name')} <input name="customerName" defaultValue={values?.customerName ?? ''} placeholder={tr('For a customer without an account, or the contact person')} /></label>
          <label>{tr('Phone')} <input name="customerPhone" defaultValue={values?.customerPhone ?? ''} placeholder="7723 4567" inputMode="tel" /></label>
          <label>{tr('Email')} <input name="customerEmail" type="email" defaultValue={values?.customerEmail ?? ''} placeholder="name@example.com" /></label>
        </div>
      </section>

      <h2>{tr('Lines')}</h2>
      {find && !found.length && <p className="adm-muted">{tr('Nothing in the catalogue matches “{find}”. Add it as a free-text line instead.', { find })}</p>}
      <FindMore count={found.length} find={find} />
      {/* At 390 px each line is a card: item on top, then quantity, price, service and note, all on screen (QA loop 2026-12-03, O2-13) */}
      <style>{`@media (max-width: 640px) {
        .adm-quote-lines thead { display: none; }
        .adm-quote-lines tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 12px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
        .adm-quote-lines td { display: block; padding: 0; border: 0; text-align: left; }
        .adm-quote-lines td:first-child { grid-column: 1 / -1; }
        .adm-quote-lines td[data-label]::before { content: attr(data-label); display: block; font-size: 12px; color: var(--muted); }
        .adm-quote-lines input, .adm-quote-lines select { width: 100% !important; min-width: 0 !important; }
      }`}</style>
      <div className="adm-table-wrap adm-quote-lines">
        <table className="adm-table">
          <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Qty')}</th><th className="adm-num">{tr('Unit price ($)')}</th><th>{tr('Service')}</th><th>{tr('Note')}</th></tr></thead>
          <tbody>
            {rows.map((l, i) => (
              <tr key={i}>
                <td>
                  <input type="hidden" name="row" value={i} />
                  <input type="hidden" name={`variant_${i}`} value={l.variantId ?? ''} />
                  <input type="hidden" name={`sku_${i}`} value={l.sku ?? ''} />
                  {/* The price as shown, so the server can tell a typed price from a found or saved one (QA loop 2026-12-03, SO3-6) */}
                  {l.variantId != null && <input type="hidden" name={`${l.found ? 'found' : 'saved'}_${i}`} value={plain(l.unitPriceCents)} />}
                  {/* A catalogue line keeps the catalogue's name when saved, so it isn't editable here (QA loop 2026-12-03, L1 O-30) */}
                  <input name={`title_${i}`} defaultValue={l.title} readOnly={!!l.variantId} placeholder={l.variantId ? '' : tr('Free-text line, e.g. Logo set-up')} aria-label={tr('Item')} style={{ minWidth: 240 }} />
                  <div className="adm-sub">{l.variantId ? `${l.sku ?? tr('No SKU')} · ${l.found ? tr('found: set a quantity to add it') : tr('catalogue name: add details in the note')}` : tr('Not from the catalogue')}</div>
                </td>
                <td className="adm-num" data-label={tr('Qty')}><input name={`qty_${i}`} type="number" min={0} step={1} defaultValue={l.quantity} aria-label={tr('Quantity')} style={{ width: 80 }} /></td>
                <td className="adm-num" data-label={tr('Unit price ($)')}><input name={`price_${i}`} inputMode="decimal" defaultValue={plain(l.unitPriceCents)} aria-label={tr('Unit price')} style={{ width: 100 }} /></td>
                <td data-label={tr('Service')}>
                  <select name={`service_${i}`} defaultValue={l.service ?? ''} aria-label={tr('Service')}>
                    <option value="">{tr('None')}</option>
                    {Object.entries(SERVICES).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}
                  </select>
                </td>
                <td data-label={tr('Note')}><input name={`note_${i}`} defaultValue={l.note ?? ''} aria-label={tr('Line note')} placeholder={tr('e.g. logo on left chest')} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="adm-sub">{tr('Set a quantity of 0 to leave a line out. Embroidery and printing go on their own line with the service chosen.')}</p>

      <section className="adm-card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Terms')}</h2>
        <div className="adm-filters" style={{ marginBottom: 0 }}>
          <label>{tr('Discount ($)')} <input name="discount" inputMode="decimal" defaultValue={plain(values?.discountCents || null)} placeholder="0.00" /></label>
          <label>{tr('Deposit due ($)')} <small>{tr('Blank: the deposit rule for pay-on-order quotes.')}</small><input name="deposit" inputMode="decimal" defaultValue={plain(values?.depositDueCents || null)} placeholder="0.00" /></label>
          <label>{tr('Payment terms (days)')} <input name="termsDays" type="number" min={0} defaultValue={values?.termsDays ?? ''} placeholder={tr('Pay on order')} /></label>
          <label>{tr('Valid until')} <input name="validUntil" type="date" min={diliDay()} defaultValue={values?.validUntil && values.validUntil >= diliDay() ? values.validUntil : ''} /></label>
          {/* Several lines, so a website request's note keeps its line breaks; the staff part is named (QA loop 2026-12-03, SO3-8) */}
          <label className="grow">{tr('Note to the customer')} <small>{tr('Anything after the “For staff only” line is hidden from the customer.')}</small><textarea name="note" rows={values?.note?.includes('\n') ? 6 : 2} defaultValue={values?.note ?? ''} /></label>
        </div>
        <p className="adm-sub">{tr('Leave terms blank for pay on order; only accounts with a credit limit can have terms. Leave the date blank for the standard validity.')}</p>
      </section>
      <p><button className="adm-btn">{submit}</button></p>
    </form>
  );
}
