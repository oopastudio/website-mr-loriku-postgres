'use client';

import { useActionState } from 'react';
import type { Lang } from '@/lib/i18n';
import { makeTrFrom } from '@/lib/i18n/tr-core';
import { common } from '@/lib/i18n/tet/common';
import { system } from '@/lib/i18n/tet/system';
import { registerDeviceAction, type RegisterDeviceState } from '../actions';

export function RegisterDeviceForm({ locations, lang }: { locations: { id: number; label: string }[]; lang: Lang }) {
  const [state, action, pending] = useActionState<RegisterDeviceState, FormData>(registerDeviceAction, null);
  const tr = makeTrFrom(lang, { ...common, ...system });
  return (
    <>
      {state?.error && <p className="adm-msg bad">{tr.msg(state.error)}</p>}
      {state?.token && (
        <div className="adm-msg ok">
          {tr('Registered')} <b>{state.code}</b>. {tr('Its device key is shown only now. On the till, open /till and enter it:')}
          <p className="adm-secret" style={{ margin: '8px 0 0' }}>{state.token}</p>
        </div>
      )}
      <form className="adm-form adm-card" action={action}>
        <label>{tr('Name')}<input name="name" placeholder={tr('Front counter till')} required /></label>
        <label>
          {tr('Type')}
          <select name="type" defaultValue="till"><option value="till">{tr('Till')}</option><option value="tablet">{tr('Tablet')}</option><option value="computer">{tr('Computer')}</option></select>
        </label>
        <label>
          {tr('Location')}
          <select name="locationId" defaultValue={locations[0]?.id ?? ''}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>
        <div><button className="adm-btn" disabled={pending}>{pending ? tr('Registering…') : tr('Register device')}</button></div>
      </form>
    </>
  );
}
