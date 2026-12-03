import { staffTr } from '@/lib/i18n/server';

/** `credit` is whether this person can set terms and the credit limit (credit.manage). Without it they are shown,
 *  not editable, and the current values are sent back unchanged (29 Nov test, Low: forms the role can't save). */
export async function CompanyFields({ c, credit = true }: { c?: { name: string; type: string; phone: string | null; email: string | null; address: string | null; taxNumber: string | null; paymentTermsDays: number; creditLimitCents: number }; credit?: boolean }) {
  const tr = await staffTr();
  const limit = c?.creditLimitCents ? (c.creditLimitCents / 100).toFixed(2) : '';
  return (
    <>
      <label className="grow">{tr('Name')} <input name="name" required defaultValue={c?.name} /></label>
      <label>{tr('Type')} <select name="type" defaultValue={c?.type ?? 'business'}><option value="business">{tr('Business')}</option><option value="reseller">{tr('Reseller')}</option></select></label>
      {credit ? (
        <>
          <label>{tr('Terms (days)')} <input name="termsDays" type="number" min={0} max={365} step={1} defaultValue={c?.paymentTermsDays ?? 30} style={{ width: 96 }} /></label>
          <label>{tr('Credit limit ($)')} <small>{tr('Blank or 0: can’t buy on account')}</small>{/* (QA loop 2026-12-03, S2-4) */}<input name="creditLimit" inputMode="decimal" defaultValue={limit} style={{ width: 130 }} /></label>
        </>
      ) : (
        <>
          <input type="hidden" name="termsDays" value={c?.paymentTermsDays ?? 0} /><input type="hidden" name="creditLimit" value={limit} />
          <p className="adm-sub" style={{ margin: 0, alignSelf: 'center' }}>{limit ? tr('Terms {n} days, credit limit {limit}. The Owner or Accountant sets these.', { n: c?.paymentTermsDays ?? 0, limit: `$${limit}` }) : tr('Can’t buy on account: pays on order. The Owner or Accountant can set terms and a credit limit.')}</p>{/* (QA loop 2026-12-03, SO3-5) */}
        </>
      )}
      <label>{tr('Phone')} <input name="phone" defaultValue={c?.phone ?? ''} /></label>
      <label>{tr('Email')} <input name="email" type="email" defaultValue={c?.email ?? ''} /></label>
      <label>{tr('Tax number')} <input name="taxNumber" defaultValue={c?.taxNumber ?? ''} /></label>
      <label className="grow">{tr('Address')} <input name="address" defaultValue={c?.address ?? ''} /></label>
    </>
  );
}
