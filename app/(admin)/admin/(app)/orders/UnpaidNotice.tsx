import type { Tr } from '@/lib/i18n/tr-core';
import { releaseUnpaidAction } from './actions';

// (Han, 3 Dec 2026: unpaid orders don't leave) The warning Logistics and the counter see on the order,
// docket and pickup screens while an order isn't paid, with what to do next. A Manager or Owner can
// release it here, with a reason that goes in the audit log and on the order's note.

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

export function UnpaidNotice({ tr, orderId, owed, released, step, canRelease, back }: {
  tr: Tr; orderId: number; owed: number; released: number; step: 'docket' | 'handover'; canRelease: boolean; back: string;
}) {
  if (owed <= 0) return null;
  if (released >= owed) return <p className="adm-msg info" role="status">{tr('A Manager released this order with {amount} still owed, so it can go out. The reason is on the order’s note.', { amount: money(owed) })}</p>;
  return (
    <div className="adm-msg bad" role="alert">
      <b>{step === 'handover'
        ? tr('Unpaid: {amount} still owed. Take payment before handing over, or ask a Manager to release it.', { amount: money(owed) })
        : tr('Unpaid: {amount} still owed. Wait for payment, or ask a Manager to release it.', { amount: money(owed) })}</b>
      {canRelease && (
        <details style={{ marginTop: 8 }}>
          <summary style={{ cursor: 'pointer', minHeight: 32 }}>{tr('Release it unpaid')}</summary>
          <form action={releaseUnpaidAction} className="adm-form" style={{ marginTop: 8 }}>
            <input type="hidden" name="orderId" value={orderId} />
            <input type="hidden" name="back" value={back} />
            <label>{tr('Why can it go out unpaid?')} <input name="reason" required maxLength={300} placeholder={tr('For example: the school pays on delivery, agreed by phone')} /></label>
            <div><button className="adm-btn danger small">{tr('Release unpaid order')}</button></div>
          </form>
        </details>
      )}
    </div>
  );
}
