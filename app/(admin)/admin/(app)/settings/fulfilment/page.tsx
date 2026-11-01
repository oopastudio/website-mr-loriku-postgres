import type { Metadata } from 'next';
import { asc, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { SETTINGS } from '@/lib/settings/defaults';
import { upcomingSlots } from '@/modules/orders/setup';
import { depositRules, deliveryZones } from '@/modules/orders/schema';
import { diliDay, addDays } from '@/modules/platform/fx';
import { settings } from '@/modules/platform/schema';
import { money, plain } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { listLocations } from '../../data';
import { generateSlotsAction, saveDepositRulesAction, saveZoneAction, setSlotCapacityAction } from './actions';

export const metadata: Metadata = { title: 'Pickup and delivery' };

const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']] as const;
const ACCOUNT_TYPES = { any: 'Any customer', individual: 'Individual', business: 'Business', reseller: 'Reseller', school: 'School parent' } as const;
const RELATED = ['pickup_hold_days', 'bank_transfer_details', 'return_window_days'] as const;
const EMPTY_RULE_ROWS = 3;
const dayLabel = (d: Date) => d.toLocaleDateString('en-AU', { timeZone: 'Asia/Dili', weekday: 'long', day: 'numeric', month: 'long' });
const time = (d: Date) => d.toLocaleTimeString('en-AU', { timeZone: 'Asia/Dili', hour: '2-digit', minute: '2-digit', hour12: false });
const dayKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dili' });

function Weekdays({ name, checked }: { name: string; checked: readonly number[] }) {
  return (
    <div className="adm-row" style={{ gap: 8 }}>
      {WEEKDAYS.map(([n, l]) => <label key={n} className="adm-check"><input type="checkbox" name={name} value={n} defaultChecked={checked.includes(n)} /> {l}</label>)}
    </div>
  );
}

type Zone = typeof deliveryZones.$inferSelect;
function ZoneForm({ z }: { z?: Zone }) {
  return (
    <form action={saveZoneAction} className="adm-form">
      {z && <input type="hidden" name="id" value={z.id} />}
      <label>Name <input name="name" required defaultValue={z?.name} /></label>
      <label>Areas <small>One suburb or town per line, as customers write it in their address.</small><textarea name="areas" rows={5} required defaultValue={z?.areas.join('\n')} /></label>
      <div className="adm-row">
        <label>Fee ($) <input name="fee" inputMode="decimal" required defaultValue={z ? plain(z.feeCents) : ''} style={{ width: 120 }} /></label>
        <label>Free from ($) <small>Blank: never free</small><input name="freeFrom" inputMode="decimal" defaultValue={plain(z?.freeFromCents)} style={{ width: 140 }} /></label>
      </div>
      <div><b style={{ fontSize: 14 }}>Delivers on</b><Weekdays name="days" checked={z?.days ?? [1, 2, 3, 4, 5, 6]} /></div>
      <label className="adm-check"><input type="checkbox" name="active" defaultChecked={z?.active ?? true} /> Active</label>
      <div className="adm-row">
        <button className="adm-btn">{z ? 'Save zone' : 'Add zone'}</button>
        {z && <a className="adm-btn ghost" href="/admin/settings/fulfilment">Cancel</a>}
      </div>
    </form>
  );
}

export default async function FulfilmentPage({ searchParams }: { searchParams: Promise<{ zone?: string; location?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'settings.manage')) return <NotAllowed />;
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [{ zones, rules, related }, locations] = await Promise.all([
    withOrg(async (tx) => ({
      zones: await tx.select().from(deliveryZones).orderBy(asc(deliveryZones.name)),
      rules: await tx.select().from(depositRules).orderBy(asc(depositRules.position)),
      related: await tx.select().from(settings).where(inArray(settings.key, [...RELATED])),
    }), orgId),
    listLocations(orgId),
  ]);
  const active = locations.filter((l) => l.active);
  const locationId = Number(sp.location) || active[0]?.id || 0;
  const slots = locationId ? await upcomingSlots(orgId, locationId) : [];
  const byDay = new Map<string, typeof slots>();
  for (const sl of slots) byDay.set(dayKey(sl.startsAt), [...(byDay.get(dayKey(sl.startsAt)) ?? []), sl]);
  const editing = zones.find((z) => z.id === Number(sp.zone));
  const relatedValue = new Map(related.map((r) => [r.key, r.value]));
  const today = diliDay();
  const ruleRows = rules.length + EMPTY_RULE_ROWS;

  return (
    <>
      <p><a href="/admin/settings">← Settings</a></p>
      <h1>Pickup and delivery</h1>
      <p className="adm-muted">Where we deliver and for how much, when customers can collect, and what deposit an order needs at checkout.</p>
      <Flash ok={sp.ok} error={sp.error} />

      <h2>Delivery zones</h2>
      <div className="adm-two">
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>Zone</th><th>Areas</th><th className="adm-num">Fee</th><th className="adm-num">Free from</th><th>Days</th><th>Status</th><th /></tr></thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.id}>
                  <td>{z.name}</td>
                  <td>{z.areas.join(', ')}</td>
                  <td className="adm-num">{z.feeCents ? money(z.feeCents) : 'Free'}</td>
                  <td className="adm-num">{z.freeFromCents != null ? money(z.freeFromCents) : '—'}</td>
                  <td>{z.days.length === 7 ? 'Every day' : WEEKDAYS.filter(([n]) => z.days.includes(n)).map(([, l]) => l).join(', ')}</td>
                  <td><span className={`adm-pill ${z.active ? 'ok' : ''}`}>{z.active ? 'active' : 'off'}</span></td>
                  <td><a className="adm-btn ghost small" href={`/admin/settings/fulfilment?zone=${z.id}`}>Edit</a></td>
                </tr>
              ))}
              {!zones.length && <tr><td colSpan={7} className="adm-muted">No zones yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <section className="adm-card">
          <h2 style={{ marginTop: 0 }}>{editing ? `Edit ${editing.name}` : 'Add a zone'}</h2>
          <ZoneForm key={editing?.id ?? 'new'} z={editing} />
        </section>
      </div>

      <h2>Pickup slots</h2>
      <form className="adm-filters">
        <label>Location
          <select name="location" defaultValue={locationId || ''}>{active.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </label>
        <button className="adm-btn ghost">Show slots</button>
      </form>
      <div className="adm-two">
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>Day</th><th>Time</th><th className="adm-num">Booked</th><th>Capacity</th></tr></thead>
            <tbody>
              {[...byDay.entries()].flatMap(([key, list]) => list.map((sl, i) => (
                <tr key={sl.id}>
                  <td>{i === 0 ? <b>{dayLabel(sl.startsAt)}</b> : null}{i === 0 && key === today ? <div className="adm-sub">Today</div> : null}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{time(sl.startsAt)}–{time(sl.endsAt)}</td>
                  <td className="adm-num">{sl.booked >= sl.capacity ? <span className="adm-pill warn">{sl.booked} full</span> : sl.booked}</td>
                  <td>
                    <form action={setSlotCapacityAction} className="adm-row" style={{ flexWrap: 'nowrap', gap: 8 }}>
                      <input type="hidden" name="slotId" value={sl.id} /><input type="hidden" name="locationId" value={locationId} />
                      <input name="capacity" type="number" min={sl.booked} defaultValue={sl.capacity} aria-label={`Capacity ${dayLabel(sl.startsAt)} ${time(sl.startsAt)}`} style={{ width: 80 }} />
                      <button className="adm-btn ghost small">Save</button>
                    </form>
                  </td>
                </tr>
              )))}
              {!slots.length && <tr><td colSpan={4} className="adm-muted">No upcoming slots here. Make some with the form.</td></tr>}
            </tbody>
          </table>
        </div>
        <section className="adm-card">
          <h2 style={{ marginTop: 0 }}>Make slots</h2>
          <p className="adm-sub" style={{ marginTop: 0 }}>Slots that already exist are left as they are. Up to two months at a time.</p>
          <form action={generateSlotsAction} className="adm-form">
            <label>Location
              <select name="locationId" defaultValue={locationId || ''} required>{active.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
            </label>
            <div className="adm-row">
              <label>From <input name="from" type="date" required min={today} defaultValue={today} /></label>
              <label>To <input name="to" type="date" required min={today} defaultValue={addDays(today, 27)} /></label>
            </div>
            <div><b style={{ fontSize: 14 }}>On</b><Weekdays name="weekdays" checked={[1, 2, 3, 4, 5, 6]} /></div>
            <div className="adm-row">
              <label>Opens <input name="startTime" type="time" required defaultValue="09:00" /></label>
              <label>Closes <input name="endTime" type="time" required defaultValue="17:00" /></label>
            </div>
            <div className="adm-row">
              <label>Minutes per slot <input name="minutes" type="number" min={15} max={240} step={15} required defaultValue={60} style={{ width: 120 }} /></label>
              <label>Orders per slot <input name="capacity" type="number" min={1} required defaultValue={5} style={{ width: 120 }} /></label>
            </div>
            <div><button className="adm-btn">Make slots</button></div>
          </form>
        </section>
      </div>

      <h2 id="deposits">Deposit rules</h2>
      <p className="adm-muted">Checked in order at checkout; the first rule that matches the customer and order total sets the deposit. Change the order numbers to reorder. Set a row’s deposit to “Remove” to delete it; empty rows are ignored.</p>
      <form action={saveDepositRulesAction}>
        <input type="hidden" name="rows" value={ruleRows} />
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>Order</th><th>Customer</th><th>Order total from ($)</th><th>Up to ($)</th><th>Deposit</th><th>Value</th></tr></thead>
            <tbody>
              {Array.from({ length: ruleRows }, (_, i) => {
                const r = rules[i];
                return (
                  <tr key={r?.id ?? `new-${i}`}>
                    <td><input name={`order_${i}`} type="number" min={1} defaultValue={i + 1} aria-label="Order" style={{ width: 72 }} /></td>
                    <td>
                      <select name={`accountType_${i}`} defaultValue={r?.accountType ?? 'any'} aria-label="Customer">
                        {Object.entries(ACCOUNT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </td>
                    <td><input name={`min_${i}`} inputMode="decimal" defaultValue={r ? plain(r.minCents) : ''} placeholder="0.00" aria-label="Order total from, dollars" style={{ width: 110 }} /></td>
                    <td><input name={`max_${i}`} inputMode="decimal" defaultValue={plain(r?.maxCents)} placeholder="No limit" aria-label="Order total up to, dollars" style={{ width: 110 }} /></td>
                    <td>
                      <select name={`kind_${i}`} defaultValue={r?.kind ?? ''} aria-label="Deposit">
                        <option value="">{r ? 'Remove' : '—'}</option>
                        <option value="none">No deposit</option>
                        <option value="percent">Percent of total</option>
                        <option value="fixed">Fixed amount ($)</option>
                      </select>
                    </td>
                    <td><input name={`value_${i}`} inputMode="decimal" defaultValue={!r || r.kind === 'none' ? '' : r.kind === 'fixed' ? plain(r.value) : r.value} placeholder="% or $" aria-label="Percent or dollars" style={{ width: 96 }} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p><button className="adm-btn">Save deposit rules</button></p>
      </form>

      <h2>Related settings</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <tbody>
            {RELATED.map((k) => (
              <tr key={k}>
                <td>{SETTINGS[k].label}</td>
                <td>{String(relatedValue.get(k) ?? SETTINGS[k].default)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p><a href="/admin/settings">Change these in Settings</a></p>
    </>
  );
}
