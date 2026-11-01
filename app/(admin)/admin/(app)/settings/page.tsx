import type { Metadata } from 'next';
import { asc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { SETTINGS, SETTING_KEYS, type SettingDef } from '@/lib/settings/defaults';
import { currencies, settings } from '@/modules/platform/schema';
import { updateSettingsAction } from '../actions';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { listLocations } from '../data';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'settings.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [rows, locations, curr] = await Promise.all([
    withOrg((tx) => tx.select().from(settings), orgId),
    listLocations(orgId),
    withOrg((tx) => tx.select().from(currencies).orderBy(asc(currencies.code)), orgId),
  ]);
  const value = new Map(rows.map((r) => [r.key, r.value]));

  return (
    <>
      <h1>Settings</h1>
      <Flash {...await searchParams} />
      <form className="adm-form adm-card" action={updateSettingsAction} style={{ maxWidth: 640 }}>
        {SETTING_KEYS.map((key) => {
          const def: SettingDef = SETTINGS[key];
          const v = value.get(key) ?? def.default;
          return (
            <label key={key}>
              {def.label}
              {def.help && <small>{def.help}</small>}
              {def.type === 'text' && def.options ? (
                <select name={key} defaultValue={String(v)}>{def.options.map((o) => <option key={o}>{o}</option>)}</select>
              ) : (
                <input name={key} type={def.type === 'number' ? 'number' : 'text'} min={def.type === 'number' ? def.min : undefined} defaultValue={Array.isArray(v) ? v.join(', ') : String(v)} />
              )}
            </label>
          );
        })}
        <div><button className="adm-btn">Save settings</button></div>
      </form>

      <h2>Locations</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Time zone</th><th>Status</th></tr></thead>
          <tbody>{locations.map((l) => <tr key={l.id}><td>{l.code}</td><td>{l.name}</td><td>{l.type}</td><td>{l.timezone}</td><td>{l.active ? 'Active' : 'Closed'}</td></tr>)}</tbody>
        </table>
      </div>
      <h2>Currencies</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Code</th><th>Name</th><th>Enabled</th></tr></thead>
          <tbody>{curr.map((c) => <tr key={c.code}><td>{c.code}</td><td>{c.name}</td><td>{c.enabled ? 'Yes' : 'No'}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="adm-muted">Adding locations, exchange rates and currencies gets its own screens with stock and finance (M2, M5).</p>
    </>
  );
}
