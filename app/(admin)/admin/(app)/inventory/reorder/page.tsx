import type { Metadata } from 'next';
import { desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { reorderSuggestions } from '@/modules/purchasing/schema';
import { settingNumber } from '@/modules/purchasing/service';
import { reorderAction } from '../../purchasing/actions';
import { itemNames } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { listLocations } from '../../data';
import { canReorder, canReplenishment } from '../../access';

export const metadata: Metadata = { title: 'Reorder suggestions' };

const STATUSES = ['open', 'accepted', 'dismissed'] as const;

export default async function ReorderPage({ searchParams }: { searchParams: Promise<{ status?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canReorder(s.actor)) return <NotAllowed />;
  const sp = await searchParams;
  const status = STATUSES.find((x) => x === sp.status) ?? 'open';
  const orgId = s.actor.organisationId;
  const [{ rows, names, setup }, locations] = await Promise.all([
    withOrg(async (tx) => {
      const rows = await tx.select().from(reorderSuggestions).where(eq(reorderSuggestions.status, status)).orderBy(desc(reorderSuggestions.perDay)).limit(300);
      const setup = { lookback: await settingNumber(tx, 'reorder_lookback_days', 90), safety: await settingNumber(tx, 'reorder_safety_days', 7), cover: await settingNumber(tx, 'reorder_cover_days', 30) };
      return { rows, setup, names: await itemNames(tx, rows.map((r) => r.stockItemId)) };
    }, orgId),
    listLocations(orgId),
  ]);
  const code = (id: number) => locations.find((l) => l.id === id)?.code;
  const canAct = can(s.actor, 'transfer.create');
  const cover = (available: number, perDay: number) => (perDay > 0 ? Math.floor(available / perDay) : null);

  return (
    <>
      <div className="adm-between">
        <h1>Reorder suggestions</h1>
        {canAct && (
          <form action={reorderAction}>
            <input type="hidden" name="step" value="recalculate" />
            <button className="adm-btn ghost">Recalculate now</button>
          </form>
        )}
      </div>
      <p className="adm-muted">
        Minimum and maximum worked out from the last {setup.lookback} days of sales at each location. The minimum covers the supplier’s lead time plus {setup.safety} days of safety stock; the maximum adds {setup.cover} days of sales, rounded up to the case pack. Accepting one sets the level that {canReplenishment(s.actor) ? <a href="/admin/inventory/replenishment">Replenishment</a> : 'Replenishment'} tops up to. Recalculated every night; the look-back and days are in {can(s.actor, 'settings.manage') ? <a href="/admin/settings">Settings</a> : 'Settings, which the Owner changes'}.
      </p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <select name="status" defaultValue={status} aria-label="Status">{STATUSES.map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}</select>
        <button className="adm-btn ghost">Show</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>Item</th><th>Location</th><th className="adm-num">Sells per day</th><th className="adm-num">Lead time</th><th className="adm-num">Available</th><th className="adm-num">Days of cover</th><th className="adm-num">Now</th><th>{status === 'open' ? 'Suggested minimum and maximum' : 'Suggested'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const n = names.get(r.stockItemId);
              const perDay = Number(r.perDay);
              const days = cover(r.available, perDay);
              const short = days !== null && days < r.leadTimeDays;
              return (
                <tr key={r.id}>
                  <td>{n?.product}<div className="adm-sub">{n?.variant} · {n?.sku}</div></td>
                  <td>{code(r.locationId)}</td>
                  <td className="adm-num">{perDay.toFixed(perDay < 1 ? 2 : 1)}<div className="adm-sub">{r.unitsSold} in {r.days} days</div></td>
                  <td className="adm-num">{r.leadTimeDays} days</td>
                  <td className="adm-num">{r.available}</td>
                  <td className={`adm-num${short ? ' adm-neg' : ''}`}>{days ?? '—'}{short && <div className="adm-sub">Less than the lead time</div>}</td>
                  <td className="adm-num">{r.currentMin === null ? <span className="adm-muted">Not set</span> : `${r.currentMin}–${r.currentMax}`}</td>
                  <td>
                    {status === 'open' && canAct ? (
                      <form action={reorderAction} className="adm-filters" style={{ margin: 0, flexWrap: 'nowrap' }}>
                        <input type="hidden" name="id" value={r.id} />
                        <input name="minQty" type="number" min={0} defaultValue={r.suggestedMin} aria-label="Minimum" style={{ width: 76 }} />
                        <input name="maxQty" type="number" min={0} defaultValue={r.suggestedMax} aria-label="Maximum" style={{ width: 76 }} />
                        <button className="adm-btn">Accept</button>
                        <button className="adm-btn ghost" name="step" value="dismiss">Dismiss</button>
                      </form>
                    ) : (
                      <>{r.suggestedMin}–{r.suggestedMax}{r.decidedAt && <div className="adm-sub">{status === 'accepted' ? 'Accepted' : 'Dismissed'} {r.decidedAt.toLocaleDateString('en-GB', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short' })}</div>}</>
                    )}
                  </td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={8} className="adm-muted">{status === 'open' ? 'Nothing to change: every selling item’s levels match its sales.' : `No ${status} suggestions.`}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
