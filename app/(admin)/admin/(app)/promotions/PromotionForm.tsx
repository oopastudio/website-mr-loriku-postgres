import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { categories, collections } from '@/modules/catalogue/schema';
import type { Promotion } from '@/modules/orders/schema';
import { savePromotionAction } from './actions';
import { staffTr } from '@/lib/i18n/server';

export const KINDS = { percent: 'Percentage off', fixed: 'Fixed amount off', buy_x_get_y: 'Buy X get Y free', bundle: 'Bundle price' } as const;
export const ACCOUNT_TYPES = { guest: 'Guests', individual: 'Individuals', business: 'Businesses', reseller: 'Resellers', school: 'Schools' } as const;
export const CHANNELS = { till: 'Till', portal: 'Portal' } as const;

const plain = (c: number) => (c / 100).toFixed(2);
const diliDay = (d: Date | null) => (d ? d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dili' }) : '');

/** Categories and collections a promotion can be limited to. */
export const scopeOptions = (orgId: number) =>
  withOrg(async (tx) => ({
    cats: await tx.select({ id: categories.id, path: categories.path, name: categories.nameEn }).from(categories).where(eq(categories.active, true)).orderBy(asc(categories.path)),
    cols: await tx.select({ id: collections.id, title: collections.title }).from(collections).orderBy(asc(collections.title)),
  }), orgId);

/** Create or edit a promotion. Value means percent, dollars off, or the bundle price, by kind. */
export async function PromotionForm({ p, cats, cols }: { p?: Promotion; cats: { id: number; path: string; name: string }[]; cols: { id: number; title: string }[] }) {
  const tr = await staffTr();
  const value = !p ? '' : p.kind === 'percent' ? String(p.value) : p.kind === 'buy_x_get_y' ? '' : plain(p.value);
  return (
    <form action={savePromotionAction} className="adm-form" style={{ maxWidth: 720 }}>
      {p && <input type="hidden" name="id" value={p.id} />}
      {(p?.scope.variantIds ?? []).map((v) => <input key={v} type="hidden" name="variantIds" value={v} />)}
      {(p?.channels ?? []).filter((c) => !(c in CHANNELS)).map((c) => <input key={c} type="hidden" name="channels" value={c} />)}
      <label>{tr('Name')} <input name="name" required defaultValue={p?.name} placeholder={tr('e.g. Back to school 10%')} /></label>
      <label>{tr('Code')} <small>{tr('Customers type this at the till or checkout. Leave blank to apply automatically.')}</small>
        <input name="code" defaultValue={p?.code ?? ''} placeholder={tr('Automatic')} style={{ textTransform: 'uppercase' }} />
      </label>
      <div className="adm-filters" style={{ marginBottom: 0 }}>
        <label>{tr('Kind')}
          <select name="kind" defaultValue={p?.kind ?? 'percent'}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select>
        </label>
        <label>{tr('Value')} <input name="value" inputMode="decimal" defaultValue={value} placeholder="10" /></label>
        <label>{tr('Buy (X) or bundle size')} <input name="buyQty" type="number" min={1} defaultValue={p?.buyQty ?? ''} /></label>
        <label>{tr('Get free (Y)')} <input name="getQty" type="number" min={1} defaultValue={p?.getQty ?? ''} /></label>
      </div>
      <p className="adm-sub" style={{ margin: 0 }}>{tr('Percentage: value is the percent (1 to 100). Fixed amount: value is dollars off. Buy X get Y: the cheapest Y in every X + Y items are free; no value. Bundle: any X covered items for the value in dollars.')}</p>

      <div className="adm-filters" style={{ marginBottom: 0 }}>
        <label>{tr('Categories')} <small>{tr('Hold Ctrl or ⌘ to pick several.')}</small>
          <select name="categoryIds" multiple size={6} defaultValue={(p?.scope.categoryIds ?? []).map(String)}>{cats.map((c) => <option key={c.id} value={c.id}>{c.path} · {c.name}</option>)}</select>
        </label>
        <label>{tr('Collections')} <small>&nbsp;</small>
          <select name="collectionIds" multiple size={6} defaultValue={(p?.scope.collectionIds ?? []).map(String)}>{cols.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
        </label>
      </div>
      <p className="adm-sub" style={{ margin: 0 }}>{tr('Leave both empty for everything.')}{p?.scope.variantIds?.length ? ` ${tr('Also limited to {n} specific items (kept as they are).', { n: p.scope.variantIds.length })}` : ''}</p>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="adm-sub">{tr('For (none ticked means everyone)')}</legend>
        <div className="adm-row">{Object.entries(ACCOUNT_TYPES).map(([k, v]) => <label key={k} className="adm-check"><input type="checkbox" name="accountTypes" value={k} defaultChecked={p?.scope.accountTypes?.includes(k)} /> {tr.msg(v)}</label>)}</div>
      </fieldset>

      <div className="adm-filters" style={{ marginBottom: 0 }}>
        <label>{tr('Starts on')} <input name="startsOn" type="date" defaultValue={diliDay(p?.startsAt ?? null)} /></label>
        <label>{tr('Ends on')} <input name="endsOn" type="date" defaultValue={diliDay(p?.endsAt ?? null)} /></label>
        <label>{tr('Minimum spend ($)')} <input name="minSpend" inputMode="decimal" defaultValue={p?.minSpendCents ? plain(p.minSpendCents) : ''} placeholder={tr('None')} /></label>
      </div>
      <div className="adm-filters" style={{ marginBottom: 0 }}>
        <label>{tr('Uses in total')} <input name="usageLimit" type="number" min={1} defaultValue={p?.usageLimit ?? ''} placeholder={tr('No limit')} /></label>
        <label>{tr('Uses per customer')} <input name="perCustomerLimit" type="number" min={1} defaultValue={p?.perCustomerLimit ?? ''} placeholder={tr('No limit')} /></label>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="adm-sub">{tr('Where it can be used')}</legend>
        <div className="adm-row">{Object.entries(CHANNELS).map(([k, v]) => <label key={k} className="adm-check"><input type="checkbox" name="channels" value={k} defaultChecked={p ? p.channels.includes(k) : true} /> {tr.msg(v)}</label>)}</div>
      </fieldset>
      <label className="adm-check"><input type="checkbox" name="stackable" defaultChecked={p?.stackable} /> {tr('Can be combined with other promotions')}</label>
      <label className="adm-check"><input type="checkbox" name="active" defaultChecked={p ? p.active : true} /> {tr('Active')}</label>
      <div><button className="adm-btn">{p ? tr('Save promotion') : tr('Add promotion')}</button></div>
    </form>
  );
}
