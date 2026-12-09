import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { categoryIndex } from '../../inventory/queries';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { createProductAction } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('New product') };
}

const ROWS = 6;

// Create a product with its variants (29 Nov test, M2). Managers create drafts; the Owner sets prices and puts
// products on sale (product.price.edit).
export default async function NewProductPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'product.edit')) return <NotAllowed />;
  const tr = await staffTr();
  const canPrice = can(s.actor, 'product.price.edit');
  const cats = await categoryIndex(s.actor.organisationId);

  return (
    <>
      <p><a className="adm-back" href="/staff/products">{tr('Back')}</a></p>
      <h1>{tr('New product')}</h1>
      <Flash {...await searchParams} />
      <form action={createProductAction}>
        <div className="adm-card" style={{ marginBottom: 24 }}>
          <div className="adm-form" style={{ maxWidth: 720 }}>
            <label>{tr('Name')} <input name="title" required maxLength={255} /></label>
            <label>{tr('Category')}
              <select name="categoryId" required defaultValue="">
                <option value="" disabled>{tr('Choose…')}</option>
                {cats.leaves.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            <label>{tr('Brand')} <input name="vendor" maxLength={255} placeholder="Mr. Loriku" /></label>
            <label>{tr('Description')} <textarea name="description" rows={5} />
              <small>{tr('Plain text; a blank line starts a new paragraph.')}</small>
            </label>
            <label className="adm-check"><input type="checkbox" name="service" /> {tr('This is a service (no stock is kept)')}</label>
          </div>
        </div>

        <h2>{tr('Variants')}</h2>
        <p className="adm-sub">{tr('One row per size, colour or type. For a single item, leave the name blank and fill in one row. Empty rows are skipped; more variants can be added after saving.')}</p>
        <label style={{ maxWidth: 320, marginBottom: 16 }}>{tr('What the variants differ by')} <input name="optionName" maxLength={60} placeholder={tr('For example: Size')} /></label>
        <div className="adm-table-wrap">
          <table className="adm-table adm-var-new">
            <colgroup><col style={{ width: '40%' }} /><col style={{ width: '22%' }} /><col style={{ width: '22%' }} />{canPrice && <col />}</colgroup>
            <thead><tr><th>{tr('Variant')}</th><th>{tr('SKU')}</th><th>{tr('Barcode')}</th>{canPrice && <th className="adm-num">{tr('Price')}</th>}</tr></thead>
            <tbody>
              {Array.from({ length: ROWS }, (_, i) => (
                <tr key={i}>
                  <td><input name="vTitle" maxLength={255} aria-label={tr('Variant {n} name', { n: i + 1 })} placeholder={i === 0 ? tr('For example: Large') : ''} /></td>
                  <td><input name="vSku" maxLength={64} aria-label={tr('Variant {n} SKU', { n: i + 1 })} /></td>
                  <td><input name="vBarcode" maxLength={64} aria-label={tr('Variant {n} barcode', { n: i + 1 })} /></td>
                  {canPrice ? <td className="adm-num"><input name="vPrice" inputMode="decimal" placeholder="0.00" aria-label={tr('Variant {n} price', { n: i + 1 })} style={{ textAlign: 'right' }} /></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="adm-row" style={{ marginTop: 16, alignItems: 'flex-end' }}>
          {canPrice ? (
            <label style={{ minWidth: 220 }}>{tr('Status')}
              <select name="status" defaultValue="draft">
                <option value="draft">{tr('Draft (not on sale yet)')}</option>
                <option value="active">{tr('On sale')}</option>
              </select>
            </label>
          ) : <input type="hidden" name="status" value="draft" />}
          <button className="adm-btn">{tr('Create product')}</button>
        </div>
        {!canPrice && <p className="adm-sub">{tr('It is saved as a draft without prices. The Owner sets the prices and puts it on sale.')}</p>}
      </form>
    </>
  );
}
