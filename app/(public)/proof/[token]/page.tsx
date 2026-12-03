import { eq } from 'drizzle-orm';
import { LangSwitch } from '@/components/portal/LangSwitch';
import { withOrg } from '@/lib/db/client';
import { portalLang, portalTr } from '@/lib/i18n/portal';
import { isLink, jobByProofToken } from '@/modules/orders/jobs';
import { recordLanguage } from '@/modules/orders/storefront';
import { orders } from '@/modules/sales/schema';
import { approveProofAction, decideProofAction, rejectProofAction } from './actions';

export const metadata = { title: 'Check your design', robots: { index: false } };
export const dynamic = 'force-dynamic';

const SERVICE = { embroidery: 'Embroidery', printing: 'Printing', alterations: 'Alterations' } as const;
// Only https:// or a path on this site is shown: never //host or http:// (QA loop 2026-12-03, O2-1). A PDF or a
// page is a link to open, not a broken image (QA loop 2026-12-03, S2-6).
const isImage = (ref: string | null) => !!ref && isLink(ref) && /\.(png|jpe?g|gif|webp|svg|avif)(\?\S*)?$/i.test(ref);

/** The design proof a customer opens from the link in our email: approve it, or say what to change. */
export default async function ProofPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const token = (await params).token;
  const r = await jobByProofToken(token);
  // A link replaced by a newer proof (or mistyped) says so, instead of the shop's "page not found" (QA loop 2026-12-03, O2-20)
  if (!r) {
    const tr0 = portalTr(await portalLang());
    return (
      <div className="ml-portal" lang={tr0.lang}>
        <div className="ml-portal__head"><h1 className="ml-portal__title">{tr0('Check your design')}</h1></div>
        <p className="ml-portal__msg">{tr0('This proof link is out of date: we may have sent a newer proof. Open the link in our latest email, or contact us and we’ll send it again.')}</p>
      </div>
    );
  }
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
            {isImage(j.proof) && <img src={j.proof!} alt={tr('Design proof')} style={{ width: '100%', height: 'auto', borderRadius: 8, background: '#f6f6f6' }} />}
            {/* Always a link too, in case the image doesn't load or the proof is a PDF (QA loop 2026-12-03, S2-6) */}
            {j.proof && isLink(j.proof) ? <p><a href={j.proof} target="_blank" rel="noopener noreferrer">{tr('Open the proof')}</a></p> : <p>{tr('We’ll attach the proof here.')}</p>}
            {r.items.length > 0 && (
              <>
                <h3 style={{ marginBottom: 4 }}>{tr('What it goes on')}</h3>
                <ul style={{ margin: 0, paddingLeft: 20 }}>{r.items.map((l, k) => <li key={k}>{l.quantity} × {l.title}</li>)}</ul>
              </>
            )}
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
