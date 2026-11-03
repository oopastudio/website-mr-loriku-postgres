import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { docketForPrint } from '@/modules/orders/fulfilment';
import { SignDelivery } from './SignDelivery';
import { staffTr } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Sign for delivery') }; }

// The driver's signing page. Outside the back-office shell so it fits a phone. Open it before leaving
// the shop: it keeps working without signal and sends the record when the phone reconnects.
export default async function SignDocketPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'delivery.record')) notFound();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const data = await withOrg((tx) => docketForPrint(tx, id), s.actor.organisationId);
  if (!data) notFound();
  const { docket: d, order: o, company } = data;
  const tr = await staffTr();
  return (
    <SignDelivery
      docket={{ id: d.id, number: d.number, status: d.status, orderNumber: o.number, customer: company?.name ?? o.customerName ?? o.customerPhone ?? '', phone: o.customerPhone, address: d.deliveryAddress, packages: d.packages, receivedByName: d.receivedByName }}
      lang={tr.lang}
      lines={data.lines.map(({ dl, l }) => ({ id: dl.id, title: l.title, sku: l.sku, quantity: dl.quantity }))}
    />
  );
}
