'use client';

import { useActionState } from 'react';
import { makeTr } from '@/lib/i18n/tr-core';
import { registerDeviceAction, type RegisterDeviceState } from '../actions';

export function RegisterDeviceForm({ locations }: { locations: { id: number; label: string }[] }) {
  const [state, action, pending] = useActionState<RegisterDeviceState, FormData>(registerDeviceAction, null);
  const tr = makeTr();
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
