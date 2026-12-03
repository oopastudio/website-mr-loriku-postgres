'use client';

import { useActionState } from 'react';
import type { Lang } from '@/lib/i18n';
import { makeTrFrom } from '@/lib/i18n/tr-core';
import { common } from '@/lib/i18n/tet/common';
import { messages } from '@/lib/i18n/tet/messages';
import { system } from '@/lib/i18n/tet/system';
import { resetCredentialsAction, type ResetCredentialsState } from '../../actions';

/** Password, PIN and two-factor reset. A Manager no longer types a PIN: the system picks an unused one and it
 *  is shown here once, never put in a URL or the audit log (QA loop 2026-12-03, B4-2). */
export function ResetCredentialsForm({ staffId, lang }: { staffId: number; lang: Lang }) {
  const [state, action, pending] = useActionState<ResetCredentialsState, FormData>(resetCredentialsAction, null);
  const tr = makeTrFrom(lang, { ...common, ...system, ...messages });
  return (
    <>
      {state?.error && <p className="adm-msg bad">{tr.msg(state.error)}</p>}
      {state?.ok && !state.pin && <p className="adm-msg ok">{tr.msg(state.ok)}</p>}
      {state?.pin && (
        <div className="adm-msg ok">
          {tr('Their new till PIN is shown only now. Give it to them in person:')}
          <p className="adm-secret" style={{ margin: '8px 0 0' }}>{state.pin}</p>
        </div>
      )}
      <form className="adm-form" action={action}>
        <input type="hidden" name="staffId" value={staffId} />
        <label>{tr('New temporary password')} <small>{tr('Leave blank to keep. Ends their sessions.')}</small><input name="password" type="password" minLength={10} autoComplete="new-password" /></label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}><input type="checkbox" name="newPin" style={{ width: 'auto' }} /> {tr('Give them a new till PIN (the system picks it)')}</label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}><input type="checkbox" name="resetTwoFactor" style={{ width: 'auto' }} /> {tr('Make them set up two-factor again (lost phone)')}</label>
        <div><button className="adm-btn ghost" disabled={pending}>{tr('Update')}</button></div>
      </form>
    </>
  );
}
