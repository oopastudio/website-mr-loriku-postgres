import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { docketForPrint } from '@/modules/orders/fulfilment';
import { locations } from '@/modules/platform/schema';
import { PrintButton } from '../../../labels/PrintButton';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';
import { makeTr } from '@/lib/i18n/tr';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Print docket') }; }
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

// A printable delivery docket, A4 portrait. Outside the back-office shell so only the docket prints.
// Prices show only when the company's account asks for them. The docket goes to the customer, so its body
// is in the order's language (Tetun unless the customer chose English); the toolbar follows the staff
// member's language (29 Nov test, R2-L7).
export default async function PrintDocketPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'order.pick_pack_dispatch') && !can(s.actor, 'delivery.record')) notFound();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const data = await withOrg(async (tx) => {
    const p = await docketForPrint(tx, id);
    if (!p) return null;
    const [from] = await tx.select().from(locations).where(eq(locations.id, p.order.locationId));
    return { ...p, from: from ?? null };
  }, s.actor.organisationId);
  if (!data) notFound();
  const { docket: d, order: o, company, showPrices, from } = data;
  const tr = await staffTr();
  const dt = makeTr(o.language === 'en' ? 'en' : 'tet'); // the customer's language, for the docket body
  const day = (d: Date | null | undefined) => (d ? d.toLocaleDateString(dt.lang === 'en' ? 'en-AU' : 'pt-PT', { timeZone: 'Asia/Dili', dateStyle: 'medium' }) : '');
  const total = data.lines.reduce((n, { dl, l }) => n + Math.round((l.totalCents * dl.quantity) / l.quantity), 0);

  return (
    <div className="dkt-root">
      <style>{`
        @page { size: A4; margin: 14mm; }
        body.adm { background: #e9e9e9; }
        .dkt-bar { display: flex; gap: 12px; align-items: center; padding: 14px 18px; background: #fff; border-bottom: 1px solid #ddd; }
        .dkt { max-width: 182mm; margin: 18px auto; background: #fff; padding: 14mm; box-sizing: border-box; color: #000; font: 10.5pt/1.4 system-ui, sans-serif; }
        .dkt h1 { font-size: 18pt; margin: 0; }
        .dkt-head { display: flex; justify-content: space-between; gap: 10mm; margin-bottom: 8mm; }
        .dkt-head img { height: 12mm; display: block; margin-bottom: 2mm; }
        .dkt-meta { text-align: right; }
        .dkt-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; margin-bottom: 6mm; }
        .dkt-label { font-size: 9pt; font-weight: 700; color: #555; margin-bottom: 1mm; }
        .dkt table { width: 100%; border-collapse: collapse; margin-bottom: 8mm; }
        .dkt th, .dkt td { border-bottom: 1px solid #bbb; padding: 2mm 1.5mm; text-align: left; vertical-align: top; }
        .dkt th { font-size: 9pt; font-weight: 700; color: #555; }
        .dkt .num { text-align: right; white-space: nowrap; }
        .dkt .tick { width: 14mm; }
        .dkt-sign { display: grid; grid-template-columns: 1fr 1fr; gap: 10mm; margin-top: 12mm; }
        .dkt-line { border-bottom: 1px solid #000; height: 12mm; }
        .dkt-small { font-size: 8.5pt; color: #444; }
        @media print { .dkt-bar { display: none; } body.adm { background: #fff; } .dkt { margin: 0; padding: 0; max-width: none; } }
      `}</style>
      <div className="dkt-bar">
        <a className="adm-back" href={`/admin/dockets/${d.id}`}>{tr('Back')}</a>
        <span style={{ marginLeft: 'auto' }}><PrintButton label={tr('Print or save as PDF')} /></span>
      </div>
      <div className="dkt">
        <div className="dkt-head">
          <div>
            <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" />
            {from && <div className="dkt-small">{from.name}{from.address && <><br />{from.address}</>}{from.phone && <><br />{phone(from.phone)}</>}</div>}
          </div>
          <div className="dkt-meta">
            <h1>{dt('Delivery docket')}</h1>
            <div><b>{d.number}</b></div>
            <div>{dt('Order {number}', { number: o.number })}</div>
            {d.clientPo && <div>{dt('Your PO {po}', { po: d.clientPo })}</div>}
            <div>{day(d.dispatchedAt ?? d.createdAt)}</div>
          </div>
        </div>

        <div className="dkt-cols">
          <div>
            <div className="dkt-label">{dt('Deliver to')}</div>
            <div><b>{company?.name ?? o.customerName}</b></div>
            {company && o.customerName && <div>{dt('Attn: {name}', { name: o.customerName })}</div>}
            {o.customerPhone && <div>{phone(o.customerPhone)}</div>}
            <div style={{ whiteSpace: 'pre-line' }}>{d.deliveryAddress}</div>
          </div>
          <div>
            <div className="dkt-label">{dt('Shipment')}</div>
            <div>{dt('Packages')}: <b>{d.packages}</b></div>
            {d.vehicle && <div>{dt('Vehicle')}: {d.vehicle}</div>}
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>{dt('Item')}</th><th>{dt('Lot')}</th><th className="num">{dt('Qty')}</th>
              {showPrices && <><th className="num">{dt('Price')}</th><th className="num">{dt('Total')}</th></>}
              <th className="tick">{dt('Received')}</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map(({ dl, l, lotCodes }) => {
              const lineTotal = Math.round((l.totalCents * dl.quantity) / l.quantity);
              return (
                <tr key={dl.id}>
                  <td>{l.title}{l.sku && <div className="dkt-small">{l.sku}</div>}</td>
                  <td>{lotCodes.join(', ')}</td>
                  <td className="num">{dl.quantity}</td>
                  {showPrices && <><td className="num">{money(Math.round(lineTotal / dl.quantity))}</td><td className="num">{money(lineTotal)}</td></>}
                  <td className="tick" />
                </tr>
              );
            })}
            {showPrices && <tr><td colSpan={4}><b>{dt('Total')}</b></td><td className="num"><b>{money(total)}</b></td><td /></tr>}
          </tbody>
        </table>

        <p className="dkt-small">{dt('Please check the goods before signing. Note anything missing, damaged or refused on this docket.')}</p>

        <div className="dkt-sign">
          <div><div className="dkt-line" /><div className="dkt-small">{dt('Received by (name)')}</div></div>
          <div><div className="dkt-line" /><div className="dkt-small">{dt('Signature')}</div></div>
          <div><div className="dkt-line" /><div className="dkt-small">{dt('Date and time')}</div></div>
          <div><div className="dkt-line" /><div className="dkt-small">{dt('Driver')}</div></div>
        </div>
      </div>
    </div>
  );
}
