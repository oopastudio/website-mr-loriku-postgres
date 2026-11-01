import type { Metadata } from 'next';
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

export const metadata: Metadata = { title: 'Transfers' };
export const TR_PILL: Record<string, string> = { draft: '', ready: 'lim', in_transit: 'warn', partially_received: 'warn', received: 'ok', cancelled: '' };

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ from?: string; find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canTransfers(s.actor)) return <NotAllowed />;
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
      <h1>Transfers</h1>
      <p className="adm-muted">Moving stock between locations: draft, set aside, ship, and the other end receives. Goods from suppliers arrive on their purchase order instead.</p>
      <Flash ok={sp.ok} error={sp.error} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>From</th><th>To</th><th>Note</th><th>Created</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td><a href={`/admin/inventory/transfers/${t.id}`}>{t.number}</a></td>
                <td>{loc.get(t.originId ?? 0)}</td>
                <td>{loc.get(t.destinationId ?? 0)}</td>
                <td>{t.note}</td>
                <td>{fmtDate(t.createdAt)}</td>
                <td><span className={`adm-pill ${TR_PILL[t.status] ?? ''}`}>{label(t.status)}</span></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="adm-muted">No transfers yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {canCreate && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>New transfer</h2>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <label>From <select name="from" defaultValue={fromId}>{locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select></label>
            <label className="grow">Item or lot <input name="find" placeholder="Scan a barcode, or type a SKU, name or lot" defaultValue={sp.find} /></label>
            <button className="adm-btn ghost">Find</button>
          </form>
          {found.length > 0 && (
            <form action={createTransferAction}>
              <input type="hidden" name="originId" value={fromId} />
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead><tr><th>Item</th><th>Lot</th><th className="adm-num">Available</th><th>Move</th></tr></thead>
                  <tbody>
                    {found.map((f) => (
                      <tr key={f.lotId}>
                        <td>{f.product}<div className="adm-sub">{f.variant} · {f.sku}</div><input type="hidden" name="lotId" value={f.lotId} /></td>
                        <td><code>{f.code}</code></td>
                        <td className="adm-num">{f.available}</td>
                        <td><input name={`qty_${f.lotId}`} type="number" min={0} max={f.available} defaultValue={0} aria-label="Quantity to move" style={{ width: 90 }} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="adm-filters" style={{ marginTop: 12 }}>
                <label>To <select name="destinationId">{locations.filter((l) => l.id !== fromId).map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select></label>
                <label className="grow">Note <input name="note" /></label>
                <button className="adm-btn">Draft transfer</button>
              </div>
            </form>
          )}
          {sp.find && !found.length && <p className="adm-muted">Nothing available at {loc.get(fromId)} matches “{sp.find}”.</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}
    </>
  );
}
