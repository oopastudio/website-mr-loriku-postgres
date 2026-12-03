import type { Metadata } from 'next';
import { asc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { SETTINGS, SETTING_KEYS, type SettingDef } from '@/lib/settings/defaults';
import { currencies, settings } from '@/modules/platform/schema';
import { updateSettingsAction } from '../actions';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { listLocations } from '../data';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Settings') };
}

export default async function SettingsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'settings.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [rows, locations, curr] = await Promise.all([
    withOrg((tx) => tx.select().from(settings), orgId),
    listLocations(orgId),
    withOrg((tx) => tx.select().from(currencies).orderBy(asc(currencies.code)), orgId),
  ]);
  const tr = await staffTr();
  const value = new Map(rows.map((r) => [r.key, r.value]));

  return (
    <>
      <h1>{tr('Settings')}</h1>
      <Flash {...await searchParams} />
      <form className="adm-form adm-card" action={updateSettingsAction} style={{ maxWidth: 640 }}>
        {SETTING_KEYS.map((key) => {
          const def: SettingDef = SETTINGS[key];
          const v = value.get(key) ?? def.default;
          return (
            <label key={key}>
              {tr.msg(def.label)}
              {def.help && <small>{tr.msg(def.help)}</small>}
              {/* The allowed range is shown and checked again on the server (29 Nov test, R2-M9) */}
              {def.type === 'number' && !def.money && def.min != null && def.max != null && <small>{tr('From {min} to {max}.', { min: def.min.toLocaleString(), max: def.max.toLocaleString() })}{def.decimal ? '' : ` ${tr('Whole numbers only.')}`}</small>}
              {/* Money settings are typed in dollars; the action converts to the cents stored (QA loop 2026-12-03, B4-13) */}
              {def.type === 'number' && def.money ? (
                <input name={key} inputMode="decimal" required defaultValue={(Number(v) / 100).toFixed(2)} />
              ) : def.type === 'text' && def.options ? (
                <select name={key} defaultValue={String(v)}>{def.options.map((o) => <option key={o}>{o}</option>)}</select>
              ) : (
                <input name={key} type={def.type === 'number' ? 'number' : 'text'} min={def.type === 'number' ? def.min : undefined} max={def.type === 'number' ? def.max : undefined} step={def.type === 'number' ? (def.decimal ? 'any' : 1) : undefined} required={def.type === 'number'} defaultValue={Array.isArray(v) ? v.join(', ') : String(v)} />
              )}
            </label>
          );
        })}
        <div><button className="adm-btn">{tr('Save settings')}</button></div>
      </form>

      <h2>{tr('Locations')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th>{tr('Type')}</th><th>{tr('Time zone')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>{locations.map((l) => <tr key={l.id}><td>{l.code}</td><td>{l.name}</td><td>{tr.msg(l.type)}</td><td>{l.timezone}</td><td>{l.active ? tr('Active') : tr('Closed')}</td></tr>)}</tbody>
        </table>
      </div>
      <h2>{tr('Currencies')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th>{tr('Enabled')}</th></tr></thead>
          <tbody>{curr.map((c) => <tr key={c.code}><td>{c.code}</td><td>{c.name}</td><td>{c.enabled ? tr('Yes') : tr('No')}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="adm-muted">{tr('Adding locations, exchange rates and currencies gets its own screens with stock and finance (M2, M5).')}</p>
    </>
  );
}
