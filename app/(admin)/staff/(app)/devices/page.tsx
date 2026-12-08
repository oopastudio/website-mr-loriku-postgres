import type { Metadata } from 'next';
import { asc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { devices } from '@/modules/identity/schema';
import { tills } from '@/modules/sales/schema';
import { eq } from 'drizzle-orm';
import { revokeDeviceAction } from '../actions';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { fmtDate, listLocations } from '../data';
import { RegisterDeviceForm } from './RegisterDeviceForm';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Devices') };
}

export default async function DevicesPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'device.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [list, locations] = await Promise.all([withOrg((tx) => tx.select({ d: devices, till: tills.code }).from(devices).leftJoin(tills, eq(tills.deviceId, devices.id)).orderBy(asc(devices.code)), orgId), listLocations(orgId)]);
  const tr = await staffTr();
  const locCode = new Map(locations.map((l) => [l.id, l.code]));

  return (
    <>
      <h1>{tr('Devices')}</h1>
      <p className="adm-muted">{tr('Tills, tablets and computers allowed to run the till. A revoked device stops working at once.')}</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th>{tr('Type')}</th><th>{tr('Location')}</th><th>{tr('Registered')}</th><th>{tr('Last seen')}</th><th>{tr('Status')}</th><th /></tr></thead>
          <tbody>
            {list.map(({ d, till }) => (
              <tr key={d.id}>
                <td>{d.code}</td>
                <td>{d.name}</td>
                <td>{tr.msg(d.type)}{till && <div className="adm-sub">{tr('Till {code}', { code: till })}</div>}</td>
                <td>{d.locationId ? locCode.get(d.locationId) : tr('All')}</td>
                <td>{fmtDate(d.registeredAt, tr.lang)}</td>
                <td>{fmtDate(d.lastSeenAt, tr.lang)}</td>
                <td>{d.status === 'active' ? <span className="adm-pill ok">{tr('Active')}</span> : <span className="adm-pill bad">{tr('Revoked')}</span>}</td>
                <td style={{ textAlign: 'right' }}>
                  {d.status === 'active' && (
                    <form action={revokeDeviceAction} className="adm-inline">
                      <input type="hidden" name="deviceId" value={d.id} />
                      <button className="adm-btn danger small">{tr('Revoke')}</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && <EmptyRows cols={8}>{tr('No devices yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <h2>{tr('Register a device')}</h2>
      <RegisterDeviceForm lang={tr.lang} locations={locations.map((l) => ({ id: l.id, label: `${l.code} · ${l.name}` }))} />
    </>
  );
}
