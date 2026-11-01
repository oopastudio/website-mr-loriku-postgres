import { diliDay } from '@/modules/platform/fx';
import { plain, SERVICES, type FoundVariant } from './data';
import { FindMore } from '../FindMore';

type Line = { variantId: number | null; title: string; sku: string | null; quantity: number; unitPriceCents: number; service: string | null; note: string | null };
type Values = { companyId: number | null; customerName: string | null; customerPhone: string | null; customerEmail: string | null; termsDays: number | null; validUntil: string | null; discountCents: number; depositDueCents: number; note: string | null };
type Company = { id: number; code: string; name: string; creditLimitCents: number; paymentTermsDays: number };

const BLANK_ROWS = 3;
const variantTitle = (v: FoundVariant) => (v.variant && v.variant !== 'Default Title' ? `${v.product} · ${v.variant}` : v.product);

/** Search for catalogue items; the matches are added to the editor below with a quantity of 0. */
export function FindItems({ path, find }: { path: string; find?: string }) {
  return (
    <form className="adm-filters" action={path}>
      <input className="grow" name="find" placeholder="Find an item to add: scan a barcode, or type a SKU or name" defaultValue={find} aria-label="Find an item" autoFocus={!!find} />
      <button className="adm-btn ghost">Find</button>
    </form>
  );
}

/** The quote editor: customer, lines (existing, found in the catalogue, free text), and terms. */
export function Editor({ action, hidden, companies, values, lines, found, find, submit }: {
  action: (f: FormData) => Promise<void>; hidden: Record<string, string | number>; companies: Company[]; values?: Values; lines: Line[]; found: FoundVariant[]; find?: string; submit: string;
}) {
  const rows: (Line & { found?: boolean })[] = [
    ...lines,
    ...found.map((v) => ({ variantId: v.id, title: variantTitle(v), sku: v.sku, quantity: 0, unitPriceCents: v.priceCents, service: null, note: null, found: true })),
    ...Array.from({ length: BLANK_ROWS }, () => ({ variantId: null, title: '', sku: null, quantity: 0, unitPriceCents: 0, service: null, note: null })),
  ];
  return (
    <form action={action}>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <section className="adm-card">
        <h2 style={{ marginTop: 0 }}>Customer</h2>
        <div className="adm-filters" style={{ marginBottom: 0 }}>
          <label>Account
            <select name="companyId" defaultValue={values?.companyId ?? ''}>
              <option value="">No account (enter a name)</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.code}{c.creditLimitCents > 0 ? ` · ${c.paymentTermsDays} day terms` : ''}</option>)}
            </select>
          </label>
          <label className="grow">Customer name <input name="customerName" defaultValue={values?.customerName ?? ''} placeholder="For a customer without an account, or the contact person" /></label>
          <label>Phone <input name="customerPhone" defaultValue={values?.customerPhone ?? ''} placeholder="7723 4567" inputMode="tel" /></label>
          <label>Email <input name="customerEmail" type="email" defaultValue={values?.customerEmail ?? ''} placeholder="name@example.com" /></label>
        </div>
      </section>

      <h2>Lines</h2>
      {find && !found.length && <p className="adm-muted">Nothing in the catalogue matches “{find}”. Add it as a free-text line instead.</p>}
      <FindMore count={found.length} find={find} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Item</th><th className="adm-num">Qty</th><th className="adm-num">Unit price ($)</th><th>Service</th><th>Note</th></tr></thead>
          <tbody>
            {rows.map((l, i) => (
              <tr key={i}>
                <td>
                  <input type="hidden" name="row" value={i} />
                  <input type="hidden" name={`variant_${i}`} value={l.variantId ?? ''} />
                  <input type="hidden" name={`sku_${i}`} value={l.sku ?? ''} />
                  <input name={`title_${i}`} defaultValue={l.title} placeholder={l.variantId ? '' : 'Free-text line, e.g. Logo set-up'} aria-label="Item" style={{ minWidth: 240 }} />
                  <div className="adm-sub">{l.variantId ? `${l.sku ?? 'No SKU'}${l.found ? ' · found: set a quantity to add it' : ''}` : 'Not from the catalogue'}</div>
                </td>
                <td className="adm-num"><input name={`qty_${i}`} type="number" min={0} defaultValue={l.quantity} aria-label="Quantity" style={{ width: 80 }} /></td>
                <td className="adm-num"><input name={`price_${i}`} inputMode="decimal" defaultValue={plain(l.unitPriceCents)} aria-label="Unit price" style={{ width: 100 }} /></td>
                <td>
                  <select name={`service_${i}`} defaultValue={l.service ?? ''} aria-label="Service">
                    <option value="">None</option>
                    {Object.entries(SERVICES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </td>
                <td><input name={`note_${i}`} defaultValue={l.note ?? ''} aria-label="Line note" placeholder="e.g. logo on left chest" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="adm-sub">Set a quantity of 0 to leave a line out. Embroidery and printing go on their own line with the service chosen.</p>

      <section className="adm-card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>Terms</h2>
        <div className="adm-filters" style={{ marginBottom: 0 }}>
          <label>Discount ($) <input name="discount" inputMode="decimal" defaultValue={plain(values?.discountCents || null)} placeholder="0.00" /></label>
          <label>Deposit due ($) <input name="deposit" inputMode="decimal" defaultValue={plain(values?.depositDueCents || null)} placeholder="0.00" /></label>
          <label>Payment terms (days) <input name="termsDays" type="number" min={0} defaultValue={values?.termsDays ?? ''} placeholder="Pay on order" /></label>
          <label>Valid until <input name="validUntil" type="date" min={diliDay()} defaultValue={values?.validUntil && values.validUntil >= diliDay() ? values.validUntil : ''} /></label>
          <label className="grow">Note to the customer <input name="note" defaultValue={values?.note ?? ''} /></label>
        </div>
        <p className="adm-sub">Leave terms blank for pay on order; only accounts with a credit limit can have terms. Leave the date blank for the standard validity.</p>
      </section>
      <p><button className="adm-btn">{submit}</button></p>
    </form>
  );
}
