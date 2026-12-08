import type { Tr } from '@/lib/i18n/tr-core';

export function SupplierFields({ s, currencies, tr }: { tr: Tr; s?: { name: string; country: string; phone: string | null; email: string | null; defaultCurrency: string; termsDays: number; leadTimeDays: number; note: string | null }; currencies: { code: string }[] }) {
  return (
    <>
      <label className="grow">{tr('Name')} <input name="name" required defaultValue={s?.name} /></label>
      <label>{tr('Country')} <input name="country" required maxLength={2} placeholder="AU" defaultValue={s?.country} style={{ width: 72 }} /></label>
      <label>{tr('Currency')}
        <select name="currency" defaultValue={s?.defaultCurrency ?? 'USD'}>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select>
      </label>
      <label>{tr('Terms (days)')} <input name="termsDays" type="number" min={0} defaultValue={s?.termsDays ?? 30} style={{ width: 96 }} /></label>
      <label>{tr('Lead time (days)')} <input name="leadTimeDays" type="number" min={0} defaultValue={s?.leadTimeDays ?? 14} style={{ width: 96 }} /></label>
      <label>{tr('Phone')} <input name="phone" defaultValue={s?.phone ?? ''} /></label>
      <label>{tr('Email')} <input name="email" type="email" defaultValue={s?.email ?? ''} /></label>
      <label className="grow">{tr('Note')} <input name="note" defaultValue={s?.note ?? ''} /></label>
    </>
  );
}
