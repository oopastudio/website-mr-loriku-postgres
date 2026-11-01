import type { Metadata } from 'next';
import { asc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { devices } from '@/modules/identity/schema';
import { tills } from '@/modules/sales/schema';
import { eq } from 'drizzle-orm';
import { revokeDeviceAction } from '../actions';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { fmtDate, listLocations } from '../data';
import { RegisterDeviceForm } from './RegisterDeviceForm';

export const metadata: Metadata = { title: 'Devices' };

export default async function DevicesPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'device.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [list, locations] = await Promise.all([withOrg((tx) => tx.select({ d: devices, till: tills.code }).from(devices).leftJoin(tills, eq(tills.deviceId, devices.id)).orderBy(asc(devices.code)), orgId), listLocations(orgId)]);
  const locCode = new Map(locations.map((l) => [l.id, l.code]));

  return (
    <>
      <h1>Devices</h1>
      <p className="adm-muted">Tills, tablets and computers allowed to run the till. A revoked device stops working at once.</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Location</th><th>Registered</th><th>Last seen</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.map(({ d, till }) => (
              <tr key={d.id}>
                <td>{d.code}</td>
                <td>{d.name}</td>
                <td>{d.type}{till && <div className="adm-sub">Till {till}</div>}</td>
                <td>{d.locationId ? locCode.get(d.locationId) : 'All'}</td>
                <td>{fmtDate(d.registeredAt)}</td>
                <td>{fmtDate(d.lastSeenAt)}</td>
                <td>{d.status === 'active' ? <span className="adm-pill ok">Active</span> : <span className="adm-pill bad">Revoked</span>}</td>
                <td style={{ textAlign: 'right' }}>
                  {d.status === 'active' && (
                    <form action={revokeDeviceAction} className="adm-inline">
                      <input type="hidden" name="deviceId" value={d.id} />
                      <button className="adm-btn danger small">Revoke</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={8} className="adm-muted">No devices yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <h2>Register a device</h2>
      <RegisterDeviceForm locations={locations.map((l) => ({ id: l.id, label: `${l.code} · ${l.name}` }))} />
    </>
  );
}
