import type { Metadata } from 'next';
import { and, asc, eq, like, ne, or } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, decide } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { products, variants } from '@/modules/catalogue/schema';
import { GROUP_LABEL, GROUPS, specialPriceAccounts, specialPriceRows, targetKey, type SpecialRow } from '@/modules/portal/special-prices';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { EmptyRows } from '../EmptyRows';
import { money } from '../quotes/data';
import { fmtDate } from '../data';
import { ConfirmButton } from './ConfirmButton.client';
import { decideSpecialPriceAction, proposeSpecialPriceAction } from './actions';

// Special prices for business and reseller accounts (Han, 30 Nov 2026): one price per product for one
// account, or for all business accounts or all resellers (an account's own price wins). Sales Staff propose
// and a Manager or Owner approves; a Manager or Owner sets one straight away. Every change asks for
// confirmation in a pop-up, and every proposal and decision is kept in the log below and the audit log.

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Special prices') };
}

type Search = Promise<{ ok?: string; error?: string; q?: string; product?: string }>;

const range = (r: { minRetail: number; maxRetail: number }) => (r.minRetail === r.maxRetail ? money(r.maxRetail) : `${money(r.minRetail)} – ${money(r.maxRetail)}`);
const priceOf = (v: { priceCents: number | null; price: string }) => v.priceCents ?? Math.round(Number(v.price) * 100);

/** Products matching a title, SKU or barcode, with their shop price range. */
async function findProducts(orgId: number, q: string) {
  const t = q.trim();
  if (!t) return [];
  const pat = `%${t.replace(/[%_]/g, '')}%`;
  const rows = await withOrg((tx) => tx.select({ id: products.id, title: products.title, priceCents: variants.priceCents, price: variants.price }).from(products)
    .innerJoin(variants, eq(variants.productId, products.id))
    .where(and(ne(products.status, 'archived'), or(like(products.title, pat), like(variants.sku, pat), eq(variants.barcode, t))))
    .orderBy(asc(products.title)).limit(200), orgId);
  const byId = new Map<number, { id: number; title: string; prices: number[] }>();
  for (const r of rows) {
    const p = byId.get(r.id) ?? { id: r.id, title: r.title, prices: [] };
    const c = priceOf(r);
    if (c > 0) p.prices.push(c);
    byId.set(r.id, p);
  }
  return [...byId.values()].slice(0, 20).map((p) => ({ id: p.id, title: p.title, minRetail: p.prices.length ? Math.min(...p.prices) : 0, maxRetail: p.prices.length ? Math.max(...p.prices) : 0 }));
}

async function productInfo(orgId: number, id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const rows = await withOrg((tx) => tx.select({ id: products.id, title: products.title, status: products.status, priceCents: variants.priceCents, price: variants.price }).from(products)
    .leftJoin(variants, eq(variants.productId, products.id)).where(eq(products.id, id)), orgId);
  if (!rows.length || rows[0].status === 'archived') return null;
  const prices = rows.filter((r) => r.price != null).map((r) => priceOf({ priceCents: r.priceCents, price: r.price ?? '0' })).filter((c) => c > 0);
  return { id: rows[0].id, title: rows[0].title, minRetail: prices.length ? Math.min(...prices) : 0, maxRetail: prices.length ? Math.max(...prices) : 0 };
}

const STATUS_PILL: Record<string, string> = { active: 'ok', pending: 'warn', rejected: 'bad', replaced: '', removed: '' };

export default async function SpecialPricesPage({ searchParams }: { searchParams: Search }) {
  const s = await requireStaff();
  const actor = s.actor;
  if (!can(actor, 'price.special.propose')) return <NotAllowed />;
  const orgId = actor.organisationId;
  const sp = await searchParams;
  const tr = await staffTr();
  const approver = can(actor, 'price.special.approve');
  const direct = decide(actor, 'price.special.propose').outcome !== 'approval';
  const productId = Math.round(Number(sp.product ?? 0));
  const [pending, active, log, accounts, found, picked] = await Promise.all([
    specialPriceRows(orgId, { status: ['pending'] }),
    specialPriceRows(orgId, { status: ['active'] }),
    specialPriceRows(orgId, { status: ['active', 'rejected', 'replaced', 'removed'], limit: 100 }),
    specialPriceAccounts(orgId),
    sp.q ? findProducts(orgId, sp.q) : Promise.resolve([]),
    productInfo(orgId, productId),
  ]);
  const forProduct = picked ? active.filter((r) => r.productId === picked.id) : [];
  const waitingForProduct = picked ? pending.filter((r) => r.productId === picked.id) : [];
  const dlg = { confirm: tr('Confirm'), cancel: tr('Cancel'), close: tr('Close') };
  const keep = picked ? String(picked.id) : '';

  const change = (r: SpecialRow) => (r.priceCents == null ? tr('Remove special price') : r.previousCents != null ? `${money(r.previousCents)} → ${money(r.priceCents)}` : money(r.priceCents));

  return (
    <>
      <h1>{tr('Special prices')}</h1>
      <p className="adm-muted">
        {direct
          ? tr('Prices you set apply straight away. Proposals from Sales Staff wait here for you or another Manager or Owner.')
          : tr('Your proposals go to a Manager or Owner. The price shows on the website once one of them approves it.')}{' '}
        {tr('Signed-in business and reseller accounts see their price under every product, or N/A where there is none. An account’s own price comes before its group’s.')}
      </p>
      <Flash ok={sp.ok} error={sp.error} />

      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Waiting for approval')} <span className="adm-muted">({pending.length})</span></h2>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Product')}</th><th>{tr('For')}</th><th className="adm-num">{tr('Shop price')}</th><th className="adm-num">{tr('Proposed')}</th><th>{tr('Reason')}</th><th>{tr('Proposed by')}</th><th>{tr('Decision')}</th></tr></thead>
            <tbody>
              {pending.map((r) => (
                <tr key={r.id}>
                  <td><a href={`/staff/special-prices?product=${r.productId}`}>{r.product}</a></td>
                  <td>{r.target}</td>
                  <td className="adm-num">{range(r)}</td>
                  <td className="adm-num">{change(r)}</td>
                  <td>{r.reason ?? '—'}</td>
                  <td>{r.proposedByName ?? '—'}<div className="adm-sub">{fmtDate(r.proposedAt, tr.lang)}</div></td>
                  <td>
                    {approver && r.proposedBy !== actor.staffId ? (
                      <div className="adm-row" style={{ alignItems: 'flex-end' }}>
                        <form action={decideSpecialPriceAction} className="adm-row" style={{ alignItems: 'flex-end' }}>
                          <input type="hidden" name="id" value={r.id} />
                          <input type="hidden" name="decision" value="approve" />
                          <input type="hidden" name="what" value={`${r.product}: ${change(r)} ${tr('for')} ${r.target}`} />
                          <label className="adm-sub">{tr('Note (optional)')} <input name="note" maxLength={500} style={{ minWidth: 160 }} /></label>
                          <ConfirmButton {...dlg} label={tr('Approve')} title={tr('Approve this special price?')} summary={['{what}', `${tr('Proposed by')}: ${r.proposedByName ?? '—'}`, `${tr('Note')}: {note}`, tr('It shows on the website as soon as you confirm. Your name goes in the log.')]} />
                        </form>
                        <form action={decideSpecialPriceAction}>
                          <input type="hidden" name="id" value={r.id} />
                          <input type="hidden" name="decision" value="reject" />
                          <input type="hidden" name="what" value={`${r.product}: ${change(r)} ${tr('for')} ${r.target}`} />
                          <input type="hidden" name="note" value="" />
                          <ConfirmButton {...dlg} tone="danger" label={tr('Reject')} title={tr('Reject this proposal?')} summary={['{what}', tr('The proposer is told it was rejected. Your name goes in the log.')]} />
                        </form>
                      </div>
                    ) : (
                      <span className="adm-pill warn">{r.proposedBy === actor.staffId ? tr('Waiting for a Manager or Owner') : tr('waiting')}</span>
                    )}
                  </td>
                </tr>
              ))}
              {!pending.length && <EmptyRows cols={7}>{tr('Nothing waiting.')}</EmptyRows>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="adm-card" style={{ marginTop: 24 }} id="set">
        <h2 style={{ marginTop: 0 }}>{direct ? tr('Set a special price') : tr('Propose a special price')}</h2>
        <form method="get" action="/staff/special-prices#set" className="adm-filters" style={{ marginBottom: 0 }}>
          <label>{tr('Find a product')} <input name="q" defaultValue={sp.q ?? ''} placeholder={tr('Name, SKU or barcode')} /></label>
          <div style={{ alignSelf: 'flex-end' }}><button className="adm-btn ghost">{tr('Search')}</button></div>
        </form>
        {sp.q && !picked && (
          <ul className="adm-list" style={{ marginTop: 16 }}>
            {found.map((p) => <li key={p.id}><a href={`/staff/special-prices?product=${p.id}#set`}>{p.title}</a> <span className="adm-muted">{range(p)}</span></li>)}
            {!found.length && <li className="adm-muted">{tr('No products match.')}</li>}
          </ul>
        )}
        {picked && (
          <div style={{ marginTop: 24 }}>
            <p style={{ margin: 0 }}><strong>{picked.title}</strong> <span className="adm-muted">· {tr('Shop price')} {range(picked)}</span> · <a href="/staff/special-prices#set">{tr('Choose another product')}</a></p>
            {(forProduct.length > 0 || waitingForProduct.length > 0) && (
              <ul className="adm-list" style={{ marginTop: 8 }}>
                {forProduct.map((r) => <li key={r.id}>{r.target}: <strong>{money(r.priceCents ?? 0)}</strong></li>)}
                {waitingForProduct.map((r) => <li key={r.id}>{r.target}: {change(r)} <span className="adm-pill warn">{tr('waiting')}</span></li>)}
              </ul>
            )}
            <form action={proposeSpecialPriceAction} className="adm-form" style={{ maxWidth: 560, marginTop: 16 }}>
              <input type="hidden" name="productId" value={picked.id} />
              <input type="hidden" name="keep" value={keep} />
              <input type="hidden" name="productName" value={picked.title} />
              <label>{tr('For')}
                <select name="target" required defaultValue="">
                  <option value="" disabled>{tr('Choose an account or group')}</option>
                  <optgroup label={tr('Groups')}>{GROUPS.map((g) => <option key={g} value={`group:${g}`}>{tr.msg(GROUP_LABEL[g])}</option>)}</optgroup>
                  <optgroup label={tr('Accounts')}>{accounts.map((a) => <option key={a.id} value={`company:${a.id}`}>{a.name} ({tr.msg(a.type === 'reseller' ? 'Reseller' : 'Business')})</option>)}</optgroup>
                </select>
              </label>
              <label>{tr('Special price ($)')} <small>{tr('For every size of this product. Must be below the shop price.')}</small>
                <input name="price" inputMode="decimal" required placeholder="65.00" />{/* no browser pattern: it blocked "12,50", which the server reads (QA loop 2026-12-03, B4-16) */}
              </label>
              <label>{tr('Reason')} {direct ? <small>{tr('Optional')}</small> : <small>{tr('Required, so the Manager knows why.')}</small>}
                <textarea name="reason" rows={2} maxLength={500} required={!direct} />
              </label>
              <div>
                <ConfirmButton {...dlg}
                  label={direct ? tr('Save special price') : tr('Send for approval')}
                  title={direct ? tr('Save this special price?') : tr('Send this proposal?')}
                  summary={[`${tr('Product')}: {productName}`, `${tr('For')}: {target}`, `${tr('Special price')}: ${'$'}{price} (${tr('shop price')} ${range(picked)})`, `${tr('Reason')}: {reason}`, direct ? tr('It shows on the website as soon as you confirm. Your name goes in the log.') : tr('A Manager or Owner has to approve it before customers see it.')]} />
              </div>
            </form>
          </div>
        )}
      </section>

      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Active special prices')} <span className="adm-muted">({active.length})</span></h2>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Product')}</th><th>{tr('For')}</th><th className="adm-num">{tr('Shop price')}</th><th className="adm-num">{tr('Special price')}</th><th>{tr('Approved by')}</th><th>{tr('Since')}</th><th></th></tr></thead>
            <tbody>
              {active.map((r) => (
                <tr key={r.id}>
                  <td><a href={`/staff/special-prices?product=${r.productId}#set`}>{r.product}</a></td>
                  <td>{r.target}</td>
                  <td className="adm-num">{range(r)}</td>
                  <td className="adm-num"><strong>{money(r.priceCents ?? 0)}</strong></td>
                  <td>{r.decidedByName ?? '—'}{r.proposedByName && r.proposedBy !== r.decidedBy && <div className="adm-sub">{tr('proposed by {name}', { name: r.proposedByName })}</div>}</td>
                  <td>{fmtDate(r.decidedAt, tr.lang)}</td>
                  <td>
                    <form action={proposeSpecialPriceAction} className="adm-row" style={{ alignItems: 'flex-end' }}>
                      <input type="hidden" name="productId" value={r.productId} />
                      <input type="hidden" name="target" value={targetKey(r)} />
                      <input type="hidden" name="remove" value="1" />
                      <input type="hidden" name="what" value={`${r.product}: ${money(r.priceCents ?? 0)} ${tr('for')} ${r.target}`} />
                      {!direct && <label className="adm-sub">{tr('Reason')} <input name="reason" required maxLength={500} style={{ minWidth: 140 }} /></label>}
                      <ConfirmButton {...dlg} tone="danger" label={direct ? tr('Remove') : tr('Propose removal')} title={direct ? tr('Remove this special price?') : tr('Propose removing this price?')}
                        summary={['{what}', direct ? tr('They pay the shop price again as soon as you confirm.') : tr('A Manager or Owner has to approve the removal.')]} />
                    </form>
                  </td>
                </tr>
              ))}
              {!active.length && <EmptyRows cols={7}>{tr('No special prices yet.')}</EmptyRows>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Log')}</h2>
        <p className="adm-muted" style={{ marginTop: 0 }}>{tr('Who proposed and who approved each price, newest first (last 100). Every change is also in the audit log.')}</p>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Decided')}</th><th>{tr('Product')}</th><th>{tr('For')}</th><th className="adm-num">{tr('Price')}</th><th>{tr('Status')}</th><th>{tr('Proposed by')}</th><th>{tr('Approved or rejected by')}</th><th>{tr('Reason and note')}</th></tr></thead>
            <tbody>
              {log.map((r) => (
                <tr key={r.id}>
                  <td>{fmtDate(r.decidedAt ?? r.proposedAt, tr.lang)}</td>
                  <td>{r.product}</td>
                  <td>{r.target}</td>
                  <td className="adm-num">{change(r)}</td>
                  <td><span className={`adm-pill ${STATUS_PILL[r.status] ?? ''}`}>{tr.msg(r.status)}</span></td>
                  <td>{r.proposedByName ?? '—'}<div className="adm-sub">{fmtDate(r.proposedAt, tr.lang)}</div></td>
                  <td>{r.decidedByName ?? '—'}</td>
                  <td>{r.reason ?? ''}{r.note && <div className="adm-sub">{r.note}</div>}</td>
                </tr>
              ))}
              {!log.length && <EmptyRows cols={8}>{tr('Nothing yet.')}</EmptyRows>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
