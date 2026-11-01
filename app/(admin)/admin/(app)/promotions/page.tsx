import type { Metadata } from 'next';
import { desc, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { promotionRedemptions, promotions, type Promotion } from '@/modules/orders/schema';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { money } from '../quotes/data';
import { ACCOUNT_TYPES, KINDS, PromotionForm, scopeOptions } from './PromotionForm';

export const metadata: Metadata = { title: 'Promotions' };

const offer = (p: Promotion) =>
  p.kind === 'percent' ? `${p.value}% off` : p.kind === 'fixed' ? `${money(p.value)} off` : p.kind === 'buy_x_get_y' ? `Buy ${p.buyQty}, get ${p.getQty} free` : `Any ${p.buyQty} for ${money(p.value)}`;
const day = (d: Date | null) => (d ? d.toLocaleDateString('en-AU', { timeZone: 'Asia/Dili', dateStyle: 'medium' }) : null);

/** Running now, scheduled, ended, used up or switched off. */
function state(p: Promotion, now: Date): [string, string] {
  if (!p.active) return ['off', ''];
  if (p.usageLimit != null && p.used >= p.usageLimit) return ['used up', 'bad'];
  if (p.endsAt && now > p.endsAt) return ['ended', ''];
  if (p.startsAt && now < p.startsAt) return ['scheduled', 'lim'];
  return ['running', 'ok'];
}

export default async function PromotionsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'promotion.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [rows, counts, { cats, cols }] = await Promise.all([
    withOrg((tx) => tx.select().from(promotions).orderBy(desc(promotions.active), desc(promotions.createdAt)), orgId),
    withOrg((tx) => tx.select({ id: promotionRedemptions.promotionId, n: sql<number>`count(*)::int`, off: sql<number>`coalesce(sum(${promotionRedemptions.discountCents}), 0)::int` }).from(promotionRedemptions).groupBy(promotionRedemptions.promotionId), orgId),
    scopeOptions(orgId),
  ]);
  const now = new Date();
  const catName = new Map(cats.map((c) => [c.id, c.path]));
  const colName = new Map(cols.map((c) => [c.id, c.title]));
  return (
    <>
      <h1>Promotions</h1>
      <p className="adm-muted">Without a code a promotion applies by itself. When several apply, the customer gets the best one, plus any that can be combined.</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Name</th><th>Code</th><th>Offer</th><th>Applies to</th><th>Dates</th><th className="adm-num">Used</th><th className="adm-num">Given</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((p) => {
              const c = counts.find((x) => x.id === p.id);
              const [st, pill] = state(p, now);
              const scope = [
                ...(p.scope.categoryIds ?? []).map((id) => catName.get(id) ?? `category ${id}`),
                ...(p.scope.collectionIds ?? []).map((id) => colName.get(id) ?? `collection ${id}`),
                ...(p.scope.variantIds?.length ? [`${p.scope.variantIds.length} items`] : []),
              ];
              return (
                <tr key={p.id}>
                  <td><a href={`/admin/promotions/${p.id}`}>{p.name}</a><div className="adm-sub">{p.channels.join(', ')}{p.stackable && ' · combines'}</div></td>
                  <td>{p.code ? <code>{p.code}</code> : <span className="adm-muted">Automatic</span>}</td>
                  <td>{KINDS[p.kind as keyof typeof KINDS] ? offer(p) : p.kind}{p.minSpendCents > 0 && <div className="adm-sub">spend {money(p.minSpendCents)}+</div>}</td>
                  <td>{scope.length ? scope.join(', ') : 'Everything'}{p.scope.accountTypes?.length ? <div className="adm-sub">{p.scope.accountTypes.map((t) => ACCOUNT_TYPES[t as keyof typeof ACCOUNT_TYPES] ?? t).join(', ')}</div> : null}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{day(p.startsAt) ?? 'Now'} to {day(p.endsAt) ?? 'no end'}</td>
                  <td className="adm-num">{c?.n ?? 0}{p.usageLimit != null && <span className="adm-sub"> of {p.usageLimit}</span>}{p.perCustomerLimit != null && <div className="adm-sub">{p.perCustomerLimit} per customer</div>}</td>
                  <td className="adm-num">{money(c?.off ?? 0)}</td>
                  <td><span className={`adm-pill ${pill}`}>{st}</span></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={8} className="adm-muted">No promotions yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>New promotion</h2>
        <PromotionForm cats={cats} cols={cols} />
      </section>
    </>
  );
}
