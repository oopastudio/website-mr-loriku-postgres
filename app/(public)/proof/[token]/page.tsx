import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { LangSwitch } from '@/components/portal/LangSwitch';
import { withOrg } from '@/lib/db/client';
import { portalLang, portalTr } from '@/lib/i18n/portal';
import { jobByProofToken } from '@/modules/orders/jobs';
import { recordLanguage } from '@/modules/orders/storefront';
import { orders } from '@/modules/sales/schema';
import { approveProofAction, decideProofAction, rejectProofAction } from './actions';

export const metadata = { title: 'Check your design', robots: { index: false } };
export const dynamic = 'force-dynamic';

const SERVICE = { embroidery: 'Embroidery', printing: 'Printing', alterations: 'Alterations' } as const;
const isImage = (ref: string | null) => !!ref && /^(https?:\/\/|\/)/.test(ref);

/** The design proof a customer opens from the link in our email: approve it, or say what to change. */
export default async function ProofPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const token = (await params).token;
  const r = await jobByProofToken(token);
  if (!r) notFound();
  const sp = await searchParams;
  const j = r.job;
  // The customer's language (29 Nov round 2, R2-L7)
  const tr = portalTr(await portalLang(await withOrg(async (tx) => { const [o] = await tx.select({ companyId: orders.companyId, accountId: orders.accountId }).from(orders).where(eq(orders.id, j.orderId)); return o ? recordLanguage(tx, o) : null; })));
  return (
    <div className="ml-portal" lang={tr.lang}>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{tr('Check your design')}</h1>
          <p className="ml-portal__sub">{tr('{service} for order {number}', { service: tr(SERVICE[j.service as keyof typeof SERVICE] ?? j.service), number: r.orderNumber })} · {j.number}</p>
        </div>
        <LangSwitch lang={tr.lang} back={`/proof/${encodeURIComponent(token)}`} />
      </div>
      {sp.ok && <p className="ml-portal__msg" role="status">{tr.msg(sp.ok)}</p>}
      {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{tr.msg(sp.error)}</p>}
      {!r.open && !sp.ok && <p className="ml-portal__msg">{tr(j.proofDecision === 'approved' ? 'You approved this design.' : j.proofDecision === 'rejected' ? 'You asked for changes. We’ll send a new proof.' : 'This proof isn’t waiting for an answer.')}</p>}
      <div className="ml-portal__grid">
        <div className="ml-portal__col">
          <section className="ml-portal__card" aria-labelledby="pf-h">
            <h2 id="pf-h">{tr('The proof')}</h2>
            {isImage(j.proof) ? <img src={j.proof!} alt={tr('Design proof')} style={{ width: '100%', height: 'auto', borderRadius: 8, background: '#f6f6f6' }} /> : <p>{j.proof ?? tr('We’ll attach the proof here.')}</p>}
            <dl className="ml-co__totals" style={{ marginTop: 16 }}>
              {j.placement && <div><dt>{tr('Placement')}</dt><dd>{j.placement}</dd></div>}
              {j.colours && <div><dt>{tr('Colours')}</dt><dd>{j.colours}</dd></div>}
              {j.stitchCount != null && <div><dt>{tr('Stitches')}</dt><dd>{j.stitchCount.toLocaleString('en-AU')}</dd></div>}
            </dl>
          </section>
        </div>
        {r.open && (
          <div className="ml-portal__col">
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="pd-h">
              <h2 id="pd-h">{tr('Is it right?')}</h2>
              <p>{tr('Check the spelling, colours and where it sits. We make it exactly as shown.')}</p>
              <form action={decideProofAction.bind(null, token)} className="ml-portal__form ml-co" style={{ padding: 0 }}><button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />{/* Enter in the note does nothing (29 Nov round 2) */}
                <button className="ml-portal__btn ml-portal__btn--dark" name="decision" value="approved" formAction={approveProofAction.bind(null, token)}>{tr('Approve the design')}</button>
                <label className="ml-co__field">{tr('Or tell us what to change')}<textarea name="note" rows={3} /></label>
                <button className="ml-portal__btn" name="decision" value="rejected" formAction={rejectProofAction.bind(null, token)}>{tr('Ask for changes')}</button>
              </form>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
