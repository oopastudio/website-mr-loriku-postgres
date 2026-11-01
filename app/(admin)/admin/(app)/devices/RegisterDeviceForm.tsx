'use client';

import { useActionState } from 'react';
import { registerDeviceAction, type RegisterDeviceState } from '../actions';

export function RegisterDeviceForm({ locations }: { locations: { id: number; label: string }[] }) {
  const [state, action, pending] = useActionState<RegisterDeviceState, FormData>(registerDeviceAction, null);
  return (
    <>
      {state?.error && <p className="adm-msg bad">{state.error}</p>}
      {state?.token && (
        <div className="adm-msg ok">
          Registered <b>{state.code}</b>. Its device key is shown only now; enter it on the device when the till app asks (M3):
          <p className="adm-secret" style={{ margin: '8px 0 0' }}>{state.token}</p>
        </div>
      )}
      <form className="adm-form adm-card" action={action}>
        <label>Name<input name="name" placeholder="Front counter till" required /></label>
        <label>
          Type
          <select name="type" defaultValue="till"><option value="till">Till</option><option value="tablet">Tablet</option><option value="computer">Computer</option></select>
        </label>
        <label>
          Location
          <select name="locationId" defaultValue={locations[0]?.id ?? ''}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>
        <div><button className="adm-btn" disabled={pending}>{pending ? 'Registering…' : 'Register device'}</button></div>
      </form>
    </>
  );
}
