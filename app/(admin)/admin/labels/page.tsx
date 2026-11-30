import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { code128Svg, variantLabelCode } from '@/lib/barcode';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { lots, stockItems } from '@/modules/inventory/schema';
import { PrintButton } from './PrintButton';
import { staffTr } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Labels') }; }

// Barcode and lot labels, one page per label, sized 50 × 25 mm (brief A7). Print, or "Save as PDF" in the
// print dialog; the printer driver is chosen at hardware selection.
export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ item?: string; lot?: string; qty?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'label.print') && !can(s.actor, 'stock.view')) notFound();
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [row] = await withOrg((tx) => tx.select({ v: variants, p: products, itemId: stockItems.id }).from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId))
    .innerJoin(products, eq(products.id, variants.productId)).where(eq(stockItems.id, Number(sp.item) || 0)), orgId);
  if (!row) notFound();
  // Only a lot of this item: another item's lot is never printed on its label (29 Nov test, R2-L5)
  const [lot] = sp.lot ? await withOrg((tx) => tx.select().from(lots).where(and(eq(lots.id, Number(sp.lot) || 0), eq(lots.stockItemId, row.itemId))), orgId) : [];
  if (sp.lot && !lot) notFound();
  const qty = Math.min(500, Math.max(1, Number(sp.qty) || 1));
  // SKUs are shared across sizes, so without a barcode the label gets the variant's own code (29 Nov test, R2-M13)
  const code = variantLabelCode(row.v);
  const svg = code128Svg(code, 170, 34);
  const price = row.v.priceCents != null ? `$${(row.v.priceCents / 100).toFixed(2)}` : '';
  const canPrint = can(s.actor, 'label.print');

  return (
    <div className="lbl-root">
      <style>{`
        @page { size: 50mm 25mm; margin: 0; }
        body.adm { background: #e9e9e9; }
        .lbl-bar { display: flex; gap: 12px; align-items: center; padding: 14px 18px; background: #fff; border-bottom: 1px solid #ddd; }
        .lbl-sheet { display: flex; flex-wrap: wrap; gap: 8px; padding: 18px; }
        .lbl { width: 50mm; height: 25mm; background: #fff; box-sizing: border-box; padding: 1.5mm 2mm; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; font: 7pt/1.15 system-ui, sans-serif; color: #000; }
        .lbl-title { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .lbl-row { display: flex; justify-content: space-between; gap: 2mm; }
        .lbl svg { width: 100%; height: 8.5mm; display: block; }
        .lbl-code { font-family: ui-monospace, monospace; font-size: 6.5pt; text-align: center; }
        @media print { .lbl-bar { display: none; } body.adm { background: #fff; } .lbl-sheet { padding: 0; gap: 0; display: block; } .lbl { page-break-after: always; break-after: page; } }
      `}</style>
      <div className="lbl-bar">
        <a className="adm-back" href={`/admin/inventory/${sp.item}`}>{tr('Back')}</a>
        <b>{qty === 1 ? tr('{n} label', { n: qty }) : tr('{n} labels', { n: qty })}: {row.p.title} · {row.v.title}</b>
        <form className="adm-row" style={{ marginLeft: 'auto' }}>
          <input type="hidden" name="item" value={sp.item} />
          {sp.lot && <input type="hidden" name="lot" value={sp.lot} />}
          <input name="qty" type="number" min={1} max={500} defaultValue={qty} style={{ width: 90 }} aria-label={tr('How many')} />
          <button className="adm-btn ghost small">{tr('Update')}</button>
        </form>
        {canPrint ? <PrintButton label={tr('Print or save as PDF')} /> : <span className="adm-muted">{tr('Your role can’t print labels.')}</span>}
      </div>
      <div className="lbl-sheet">
        {Array.from({ length: qty }, (_, i) => (
          <div className="lbl" key={i}>
            <div className="lbl-title">{row.p.title}</div>
            <div className="lbl-row"><span>{row.v.title}</span><b>{price}</b></div>
            <div dangerouslySetInnerHTML={{ __html: svg }} />
            <div className="lbl-row lbl-code"><span>{code}</span>{lot && <span>LOT {lot.code}{lot.expiresOn ? ` · EXP ${lot.expiresOn}` : ''}</span>}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
