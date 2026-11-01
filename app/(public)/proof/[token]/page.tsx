import { notFound } from 'next/navigation';
import { jobByProofToken } from '@/modules/orders/jobs';
import { decideProofAction } from './actions';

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
  return (
    <div className="ml-portal">
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">Check your design</h1>
          <p className="ml-portal__sub">{SERVICE[j.service as keyof typeof SERVICE] ?? j.service} for order {r.orderNumber} · {j.number}</p>
        </div>
      </div>
      {sp.ok && <p className="ml-portal__msg" role="status">{sp.ok}</p>}
      {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{sp.error}</p>}
      {!r.open && !sp.ok && <p className="ml-portal__msg">{j.proofDecision === 'approved' ? 'You approved this design.' : j.proofDecision === 'rejected' ? 'You asked for changes. We’ll send a new proof.' : 'This proof isn’t waiting for an answer.'}</p>}
      <div className="ml-portal__grid">
        <div className="ml-portal__col">
          <section className="ml-portal__card" aria-labelledby="pf-h">
            <h2 id="pf-h">The proof</h2>
            {isImage(j.proof) ? <img src={j.proof!} alt="Design proof" style={{ width: '100%', height: 'auto', borderRadius: 8, background: '#f6f6f6' }} /> : <p>{j.proof ?? 'We’ll attach the proof here.'}</p>}
            <dl className="ml-co__totals" style={{ marginTop: 16 }}>
              {j.placement && <div><dt>Placement</dt><dd>{j.placement}</dd></div>}
              {j.colours && <div><dt>Colours</dt><dd>{j.colours}</dd></div>}
              {j.stitchCount != null && <div><dt>Stitches</dt><dd>{j.stitchCount.toLocaleString('en-AU')}</dd></div>}
            </dl>
          </section>
        </div>
        {r.open && (
          <div className="ml-portal__col">
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="pd-h">
              <h2 id="pd-h">Is it right?</h2>
              <p>Check the spelling, colours and where it sits. We make it exactly as shown.</p>
              <form action={decideProofAction.bind(null, token)} className="ml-portal__form ml-co" style={{ padding: 0 }}>
                <button className="ml-portal__btn ml-portal__btn--dark" name="decision" value="approved">Approve the design</button>
                <label className="ml-co__field">Or tell us what to change<textarea name="note" rows={3} /></label>
                <button className="ml-portal__btn" name="decision" value="rejected">Ask for changes</button>
              </form>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
