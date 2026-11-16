import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { desc, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { promotionRedemptions, promotions } from '@/modules/orders/schema';
import { orders } from '@/modules/sales/schema';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { money } from '../../quotes/data';
import { PromotionForm, scopeOptions } from '../PromotionForm';
import { staffTr } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Promotion') };
}

export default async function PromotionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'promotion.manage')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const orgId = s.actor.organisationId;
  const [data, { cats, cols }] = await Promise.all([
    withOrg(async (tx) => {
      const [p] = await tx.select().from(promotions).where(eq(promotions.id, id));
      if (!p) return null;
      const [{ n, off }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number), off: sql<number>`coalesce(sum(${promotionRedemptions.discountCents}), 0)`.mapWith(Number) }).from(promotionRedemptions).where(eq(promotionRedemptions.promotionId, id));
      const recent = await tx.select({ r: promotionRedemptions, order: orders.number }).from(promotionRedemptions).innerJoin(orders, eq(orders.id, promotionRedemptions.orderId))
        .where(eq(promotionRedemptions.promotionId, id)).orderBy(desc(promotionRedemptions.createdAt)).limit(20);
      return { p, n, off, recent };
    }, orgId),
    scopeOptions(orgId),
  ]);
  if (!data) notFound();
  const { p, n, off, recent } = data;
  const tr = await staffTr();
  return (
    <>
      <p><a className="adm-back" href="/admin/promotions">{tr('Back')}</a></p>
      <h1>{p.name}</h1>
      <p className="adm-sub">{n === 1 ? tr('Used {n} time', { n }) : tr('Used {n} times', { n })} · {tr('{amount} given', { amount: money(off) })} · {tr('added {date}', { date: fmtDate(p.createdAt, tr.lang) })}</p>
      <Flash {...await searchParams} />
      <div className="adm-two">
        <section className="adm-card"><PromotionForm p={p} cats={cats} cols={cols} /></section>
        <aside className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Recent uses')}</h2>
          {recent.map(({ r, order }) => (
            <div key={r.id} className="adm-between" style={{ marginBottom: 8 }}>
              <span><a href={`/admin/orders/${r.orderId}`}>{order}</a><span className="adm-sub"> · {fmtDate(r.createdAt, tr.lang)}</span></span>
              <b>{money(r.discountCents)}</b>
            </div>
          ))}
          {!recent.length && <p className="adm-muted">{tr('Not used yet.')}</p>}
        </aside>
      </div>
    </>
  );
}
