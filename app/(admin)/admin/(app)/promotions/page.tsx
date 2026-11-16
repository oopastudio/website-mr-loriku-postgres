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
import { fmtDay } from '../data';
import { staffTr } from '@/lib/i18n/server';
import type { Tr } from '@/lib/i18n/tr-core';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Discounts') };
}

const offer = (p: Promotion, tr: Tr) =>
  p.kind === 'percent' ? tr('{n}% off', { n: p.value }) : p.kind === 'fixed' ? tr('{amount} off', { amount: money(p.value) }) : p.kind === 'buy_x_get_y' ? tr('Buy {buy}, get {get} free', { buy: p.buyQty ?? '', get: p.getQty ?? '' }) : tr('Any {n} for {amount}', { n: p.buyQty ?? '', amount: money(p.value) });
const day = (d: Date | null, lang: string) => (d ? fmtDay(d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dili' }), lang) : null);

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
    withOrg((tx) => tx.select({ id: promotionRedemptions.promotionId, n: sql<number>`count(*)`.mapWith(Number), off: sql<number>`coalesce(sum(${promotionRedemptions.discountCents}), 0)`.mapWith(Number) }).from(promotionRedemptions).groupBy(promotionRedemptions.promotionId), orgId),
    scopeOptions(orgId),
  ]);
  const now = new Date();
  const catName = new Map(cats.map((c) => [c.id, c.path]));
  const colName = new Map(cols.map((c) => [c.id, c.title]));
  const tr = await staffTr();
  return (
    <>
      <h1>{tr('Discounts')}</h1>
      <p className="adm-muted">{tr('Without a code a promotion applies by itself. When several apply, the customer gets the best one, plus any that can be combined.')}</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Name')}</th><th>{tr('Code')}</th><th>{tr('Offer')}</th><th>{tr('Applies to')}</th><th>{tr('Dates')}</th><th className="adm-num">{tr('Used')}</th><th className="adm-num">{tr('Given')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map((p) => {
              const c = counts.find((x) => x.id === p.id);
              const [st, pill] = state(p, now);
              const scope = [
                ...(p.scope.categoryIds ?? []).map((id) => catName.get(id) ?? tr('category {id}', { id })),
                ...(p.scope.collectionIds ?? []).map((id) => colName.get(id) ?? tr('collection {id}', { id })),
                ...(p.scope.variantIds?.length ? [tr('{n} items', { n: p.scope.variantIds.length })] : []),
              ];
              return (
                <tr key={p.id}>
                  <td><a href={`/admin/promotions/${p.id}`}>{p.name}</a><div className="adm-sub">{p.channels.map((c) => tr.msg(c)).join(', ')}{p.stackable && ` · ${tr('combines')}`}</div></td>
                  <td>{p.code ? <code>{p.code}</code> : <span className="adm-muted">{tr('Automatic')}</span>}</td>
                  <td>{KINDS[p.kind as keyof typeof KINDS] ? offer(p, tr) : p.kind}{p.minSpendCents > 0 && <div className="adm-sub">{tr('spend {amount}+', { amount: money(p.minSpendCents) })}</div>}</td>
                  <td>{scope.length ? scope.join(', ') : tr('Everything')}{p.scope.accountTypes?.length ? <div className="adm-sub">{p.scope.accountTypes.map((t) => tr.msg(ACCOUNT_TYPES[t as keyof typeof ACCOUNT_TYPES] ?? t)).join(', ')}</div> : null}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{tr('{start} to {end}', { start: day(p.startsAt, tr.lang) ?? tr('Now'), end: day(p.endsAt, tr.lang) ?? tr('no end') })}</td>
                  <td className="adm-num">{c?.n ?? 0}{p.usageLimit != null && <span className="adm-sub"> {tr('of {n}', { n: p.usageLimit })}</span>}{p.perCustomerLimit != null && <div className="adm-sub">{tr('{n} per customer', { n: p.perCustomerLimit })}</div>}</td>
                  <td className="adm-num">{money(c?.off ?? 0)}</td>
                  <td><span className={`adm-pill ${pill}`}>{tr.msg(st)}</span></td>
                </tr>
              );
            })}
            {!rows.length && <EmptyRows cols={8}>{tr('No promotions yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('New promotion')}</h2>
        <PromotionForm cats={cats} cols={cols} />
      </section>
    </>
  );
}
