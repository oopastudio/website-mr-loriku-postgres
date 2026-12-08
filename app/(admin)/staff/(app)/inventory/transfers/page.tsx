import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { staffTr } from '@/lib/i18n/server';
import { desc, isNotNull } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { transfers } from '@/modules/purchasing/schema';
import { createTransferAction } from '../../purchasing/actions';
import { findLots, label } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, listLocations } from '../../data';
import { canTransfers } from '../../access';
import { FindMore } from '../../FindMore';
import { EmptyRows } from '../../EmptyRows';
import { TR_PILL } from './pills';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Transfers') };
}

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ from?: string; find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canTransfers(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const locations = await listLocations(orgId);
  const fromId = Number(sp.from) || locations[0]?.id || 0;
  const [rows, found] = await Promise.all([
    withOrg((tx) => tx.select().from(transfers).where(isNotNull(transfers.originId)).orderBy(desc(transfers.id)).limit(100), orgId),
    findLots(orgId, fromId, sp.find),
  ]);
  const loc = new Map(locations.map((l) => [l.id, l.code]));
  const canCreate = can(s.actor, 'transfer.create');

  return (
    <>
      <h1>{tr('Transfers')}</h1>
      <p className="adm-muted">{tr('Moving stock between locations: draft, set aside, ship, and the other end receives. Goods from suppliers arrive on their purchase order instead.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('From')}</th><th>{tr('To')}</th><th>{tr('Note')}</th><th>{tr('Created')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td><a href={`/staff/inventory/transfers/${t.id}`}>{t.number}</a></td>
                <td>{loc.get(t.originId ?? 0)}</td>
                <td>{loc.get(t.destinationId ?? 0)}</td>
                <td className="adm-wrap">{t.note}</td>
                <td>{fmtDate(t.createdAt, tr.lang)}</td>
                <td><span className={`adm-pill ${TR_PILL[t.status] ?? ''}`}>{tr.msg(label(t.status))}</span></td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={6}>{tr('No transfers yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      {canCreate && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('New transfer')}</h2>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <label>{tr('From')} <select name="from" defaultValue={fromId}>{locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select></label>
            <label className="grow">{tr('Item or lot')} <input name="find" placeholder={tr('Scan a barcode, or type a SKU, name or lot')} defaultValue={sp.find} /></label>
            <button className="adm-btn ghost">{tr('Find')}</button>
          </form>
          {found.length > 0 && (
            <form action={createTransferAction}>
              <input type="hidden" name="originId" value={fromId} />
              <input type="hidden" name="key" value={randomUUID()} />{/* a double-click drafts one transfer (QA loop 2026-12-03, O2-5) */}
              {/* At 390 px the lot and available fold into the item cell so "Quantity to move" stays on screen (29 Nov test, R2-L9) */}
              <style>{`@media (max-width: 640px) { .adm-fit .adm-fit-wide { display: none; } .adm-fit td:first-child { white-space: normal; } } @media (min-width: 641px) { .adm-fit .adm-fit-narrow { display: none; } }`}</style>
              <div className="adm-table-wrap adm-fit">
                <table className="adm-table">
                  <thead><tr><th>{tr('Item')}</th><th className="adm-fit-wide">{tr('Lot')}</th><th className="adm-num adm-fit-wide">{tr('Available')}</th><th>{tr('Move')}</th></tr></thead>
                  <tbody>
                    {found.map((f) => (
                      <tr key={f.lotId}>
                        <td>{f.product}<div className="adm-sub">{f.variant} · {f.sku}</div><div className="adm-sub adm-fit-narrow">{tr('Lot {code}', { code: f.code })} · {tr('{n} available', { n: f.available })}</div><input type="hidden" name="lotId" value={f.lotId} /></td>
                        <td className="adm-fit-wide"><code>{f.code}</code></td>
                        <td className="adm-num adm-fit-wide">{f.available}</td>
                        <td><input name={`qty_${f.lotId}`} type="number" min={0} max={f.available} defaultValue={0} aria-label={tr('Quantity to move')} style={{ width: 80, minWidth: 0 }} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="adm-filters" style={{ marginTop: 12 }}>
                <label>{tr('To')} <select name="destinationId">{locations.filter((l) => l.id !== fromId).map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select></label>
                <label className="grow">{tr('Note')} <input name="note" /></label>
                <button className="adm-btn">{tr('Draft transfer')}</button>
              </div>
            </form>
          )}
          {sp.find && !found.length && <p className="adm-muted">{tr('Nothing available at {location} matches “{find}”.', { location: loc.get(fromId) ?? '', find: sp.find })}</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}
    </>
  );
}
