import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { and, desc, eq } from 'drizzle-orm';
import { Fragment } from 'react';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { reorderSuggestions } from '@/modules/purchasing/schema';
import { settingNumber } from '@/modules/purchasing/service';
import { reorderAction } from '../../purchasing/actions';
import { itemNames } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDay, listLocations } from '../../data';
import { canReorder, canReplenishment } from '../../access';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Reorder suggestions') };
}

const STATUSES = ['open', 'accepted', 'dismissed'] as const;

export default async function ReorderPage({ searchParams }: { searchParams: Promise<{ status?: string; location?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canReorder(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const status = STATUSES.find((x) => x === sp.status) ?? 'open';
  const orgId = s.actor.organisationId;
  // A location filter (QA loop 2026-12-03, L1 O-10)
  const locationId = Number(sp.location) || null;
  const [{ rows, names, setup }, locations] = await Promise.all([
    withOrg(async (tx) => {
      const rows = await tx.select().from(reorderSuggestions).where(and(eq(reorderSuggestions.status, status), ...(locationId ? [eq(reorderSuggestions.locationId, locationId)] : []))).orderBy(desc(reorderSuggestions.perDay)).limit(300);
      const setup = { lookback: await settingNumber(tx, 'reorder_lookback_days', 90), safety: await settingNumber(tx, 'reorder_safety_days', 7), cover: await settingNumber(tx, 'reorder_cover_days', 30) };
      return { rows, setup, names: await itemNames(tx, rows.map((r) => r.stockItemId)) };
    }, orgId),
    listLocations(orgId),
  ]);
  const code = (id: number) => locations.find((l) => l.id === id)?.code;
  const canAct = can(s.actor, 'transfer.create');
  const STATUS_LABEL = { open: tr('Open'), accepted: tr('Accepted'), dismissed: tr('Dismissed') };
  // The day a suggestion was decided, e.g. "3 Nov" (Tetun month names in Tetun)
  const decidedDay = (d: Date) => (tr.lang === 'tet' ? fmtDay(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(d), tr.lang).replace(/ \d{4}$/, '') : d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short' }));
  const cover = (available: number, perDay: number) => (perDay > 0 ? Math.floor(available / perDay) : null);

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Reorder suggestions')}</h1>
        {canAct && (
          <form action={reorderAction}>
            <input type="hidden" name="step" value="recalculate" />
            <button className="adm-btn ghost">{tr('Recalculate now')}</button>
          </form>
        )}
      </div>
      <p className="adm-muted">
        {tr('Minimum and maximum worked out from the last {lookback} days of sales at each location. The minimum covers the supplier’s lead time plus {safety} days of safety stock; the maximum adds {cover} days of sales, rounded up to the case pack.', { lookback: setup.lookback, safety: setup.safety, cover: setup.cover })} {tr('Accepting one sets the level that')} {canReplenishment(s.actor) ? <a href="/admin/inventory/replenishment">{tr('Replenishment')}</a> : tr('Replenishment')} {tr('tops up to.')} {tr('Recalculated every night; the look-back and days are in')} {can(s.actor, 'settings.manage') ? <a href="/admin/settings">{tr('Settings')}</a> : tr('Settings, which the Owner changes')}.
      </p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <select name="status" defaultValue={status} aria-label={tr('Status')}>{STATUSES.map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}</select>
        <select name="location" defaultValue={locationId ?? ''} aria-label={tr('Location')}><option value="">{tr('All locations')}</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select>
        <button className="adm-btn ghost">{tr('Show')}</button>
      </form>
      {/* Fewer columns, and Accept and Dismiss on their own row under each item, so they are on screen at 1280 and at phone width (QA loop 2026-12-03, L1 O-10) */}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>{tr('Item')}</th><th>{tr('Location')}</th><th className="adm-num">{tr('Sells per day')}</th><th className="adm-num">{tr('Available')}</th><th className="adm-num">{tr('Now')}</th><th className="adm-num">{tr('Suggested')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const n = names.get(r.stockItemId);
              const perDay = Number(r.perDay);
              const days = cover(r.available, perDay);
              const short = days !== null && days < r.leadTimeDays;
              const act = status === 'open' && canAct;
              return (
                <Fragment key={r.id}>
                  <tr style={act ? { borderBottom: 0 } : undefined}>
                    <td className="adm-wrap" style={act ? { borderBottom: 0 } : undefined}>{n?.product}<div className="adm-sub">{n?.variant} · {n?.sku}</div></td>
                    <td style={act ? { borderBottom: 0 } : undefined}>{code(r.locationId)}</td>
                    <td className="adm-num" style={act ? { borderBottom: 0 } : undefined}>{perDay.toFixed(perDay < 1 ? 2 : 1)}<div className="adm-sub">{tr('{n} in {days} days', { n: r.unitsSold, days: r.days })}</div><div className="adm-sub">{tr('Lead time {n} days', { n: r.leadTimeDays })}</div></td>
                    <td className={`adm-num${short ? ' adm-neg' : ''}`} style={act ? { borderBottom: 0 } : undefined}>{r.available}<div className="adm-sub">{days === null ? '—' : tr('{n} days of cover', { n: days })}</div>{short && <div className="adm-sub">{tr('Less than the lead time')}</div>}</td>
                    <td className="adm-num" style={act ? { borderBottom: 0 } : undefined}>{r.currentMin === null ? <span className="adm-muted">{tr('Not set')}</span> : `${r.currentMin}–${r.currentMax}`}</td>
                    <td className="adm-num" style={act ? { borderBottom: 0 } : undefined}>{r.suggestedMin}–{r.suggestedMax}{!act && r.decidedAt && <div className="adm-sub">{status === 'accepted' ? tr('Accepted') : tr('Dismissed')} {decidedDay(r.decidedAt)}</div>}</td>
                  </tr>
                  {act && (
                    <tr>
                      <td colSpan={6} style={{ paddingTop: 0 }}>
                        <form action={reorderAction} className="adm-filters" style={{ margin: 0, flexWrap: 'wrap', alignItems: 'center' }}>
                          <input type="hidden" name="id" value={r.id} />
                          <label className="adm-row" style={{ gap: 8 }}>{tr('Minimum')} <input name="minQty" type="number" min={0} defaultValue={r.suggestedMin} style={{ width: 76 }} /></label>
                          <label className="adm-row" style={{ gap: 8 }}>{tr('Maximum')} <input name="maxQty" type="number" min={0} defaultValue={r.suggestedMax} style={{ width: 76 }} /></label>
                          <button className="adm-btn">{tr('Accept')}</button>
                          <button className="adm-btn ghost" name="step" value="dismiss">{tr('Dismiss')}</button>
                        </form>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!rows.length && <EmptyRows cols={6}>{status === 'open' ? tr('Nothing to change: every selling item’s levels match its sales.') : status === 'accepted' ? tr('No accepted suggestions.') : tr('No dismissed suggestions.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
    </>
  );
}
