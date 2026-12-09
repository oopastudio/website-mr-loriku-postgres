import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { asc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { SETTINGS, SETTING_KEYS, type SettingDef, type SettingKey } from '@/lib/settings/defaults';
import { currencies, settings } from '@/modules/platform/schema';
import { updateSettingsAction } from '../../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { listLocations } from '../../data';
import { OPTION_LABELS, SETTINGS_PAGES, SETTINGS_SECTIONS, SHORT_LABELS, type SettingsCard } from '../sections';
import { SettingsForm } from '../SettingsForm.client';

type Params = Promise<{ section: string }>;

const titleOf = (id: string) => SETTINGS_SECTIONS.find((g) => g.id === id)?.title ?? SETTINGS_PAGES.find((p) => p.id === id)?.title;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const tr = await staffTr();
  const t = titleOf((await params).section);
  return { title: t ? `${tr.msg(t)} · ${tr('Settings')}` : tr('Settings') };
}

// Settings no card lists show on General, so nothing added later goes missing
const listed = new Set(SETTINGS_SECTIONS.flatMap((g) => g.cards.flatMap((c) => c.keys)));
const unlisted = SETTING_KEYS.filter((k) => !listed.has(k));

// Short values (numbers, choices) sit two to a row; sentences and lists take the full width
const wide = (def: SettingDef) => def.type === 'list' || (def.type === 'text' && !def.options && def.default.length > 24);

export default async function SettingsSectionPage({ params, searchParams }: { params: Params; searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'settings.manage')) return <NotAllowed />;
  const { section } = await params;
  const orgId = s.actor.organisationId;
  const tr = await staffTr();

  if (section === 'locations') {
    const locations = await listLocations(orgId);
    return (
      <>
        <header className="adm-set-head"><h1>{tr('Locations')}</h1><p>{tr('Shops and warehouses that hold stock.')}</p></header>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th>{tr('Type')}</th><th>{tr('Time zone')}</th><th>{tr('Status')}</th></tr></thead>
            <tbody>{locations.map((l) => <tr key={l.id}><td>{l.code}</td><td>{l.name}</td><td>{tr.msg(l.type)}</td><td>{l.timezone}</td><td>{l.active ? tr('Active') : tr('Closed')}</td></tr>)}</tbody>
          </table>
        </div>
      </>
    );
  }
  if (section === 'currencies') {
    const curr = await withOrg((tx) => tx.select().from(currencies).orderBy(asc(currencies.code)), orgId);
    return (
      <>
        <header className="adm-set-head"><h1>{tr('Currencies')}</h1><p>{tr('Exchange rates are kept under Finance.')} <a href="/staff/finance/rates">{tr('Open exchange rates')}</a></p></header>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th>{tr('Enabled')}</th></tr></thead>
            <tbody>{curr.map((c) => <tr key={c.code}><td>{c.code}</td><td>{c.name}</td><td>{c.enabled ? tr('Yes') : tr('No')}</td></tr>)}</tbody>
          </table>
        </div>
      </>
    );
  }

  const group = SETTINGS_SECTIONS.find((g) => g.id === section);
  if (!group) notFound();
  const cards: SettingsCard[] = section === 'general' && unlisted.length ? [...group.cards, { title: 'Other', keys: unlisted }] : group.cards;
  const rows = await withOrg((tx) => tx.select().from(settings), orgId);
  const value = new Map(rows.map((r) => [r.key, r.value]));

  const field = (key: SettingKey) => {
    const def: SettingDef = SETTINGS[key];
    const v = value.get(key) ?? def.default;
    const label = SHORT_LABELS[key] ?? def.label;
    return (
      <label key={key} className={wide(def) ? 'adm-set-wide' : undefined}>
        {tr.msg(label)}
        {/* Money settings are typed in dollars; the action converts to the cents stored (QA loop 2026-12-03, B4-13) */}
        {def.type === 'number' && def.money ? (
          <input name={key} inputMode="decimal" required defaultValue={(Number(v) / 100).toFixed(2)} />
        ) : def.type === 'text' && def.options ? (
          <select name={key} defaultValue={String(v)}>{def.options.map((o) => <option key={o} value={o}>{tr.msg(OPTION_LABELS[o] ?? o)}</option>)}</select>
        ) : (
          <input name={key} type={def.type === 'number' ? 'number' : 'text'} min={def.type === 'number' ? def.min : undefined} max={def.type === 'number' ? def.max : undefined} step={def.type === 'number' ? (def.decimal ? 'any' : 1) : undefined} required={def.type === 'number'} defaultValue={Array.isArray(v) ? v.join(', ') : String(v)} />
        )}
        {(def.help || (def.type === 'number' && !def.money && def.min != null && def.max != null)) && <span className="adm-set-help">
        {def.help && <small>{tr.msg(def.help)}</small>}
        {/* The allowed range is shown and checked again on the server (29 Nov test, R2-M9) */}
        {def.type === 'number' && !def.money && def.min != null && def.max != null && <small>{tr('From {min} to {max}.', { min: def.min.toLocaleString(), max: def.max.toLocaleString() })}{def.decimal ? '' : ` ${tr('Whole numbers only.')}`}</small>}
        </span>}
      </label>
    );
  };

  return (
    <>
      <header className="adm-set-head"><h1>{tr.msg(group.title)}</h1><p>{tr.msg(group.help)}</p></header>
      <Flash {...await searchParams} />
      <SettingsForm action={updateSettingsAction} back={`/staff/settings/${group.id}`} labels={{ unsaved: tr('Unsaved changes'), discard: tr('Discard'), save: tr('Save') }}>
        {cards.map((c) => (
          <section key={c.title} className="adm-card adm-set-card" aria-label={tr.msg(c.title)}>
            <header>
              <h2>{tr.msg(c.title)}</h2>
              {c.help && <p>{tr.msg(c.help)}</p>}
            </header>
            <div className="adm-set-fields">{c.keys.map(field)}</div>
            {c.link && <a className="adm-set-link" href={c.link.href}>{tr.msg(c.link.label)}</a>}
          </section>
        ))}
      </SettingsForm>
    </>
  );
}
