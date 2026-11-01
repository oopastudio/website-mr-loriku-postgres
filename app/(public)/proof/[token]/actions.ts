'use server';

import { redirect } from 'next/navigation';
import { JobError, decideProof } from '@/modules/orders/jobs';

export async function decideProofAction(token: string, f: FormData) {
  const decision = f.get('decision') === 'rejected' ? 'rejected' : 'approved';
  const p = new URLSearchParams();
  try {
    await decideProof(token, decision, String(f.get('note') ?? ''));
    p.set('ok', decision === 'approved' ? 'Thank you. We’ll start making it.' : 'Thanks. We’ll change the design and send a new proof.');
  } catch (e) {
    if (!(e instanceof JobError)) throw e;
    p.set('error', e.message);
  }
  redirect(`/proof/${encodeURIComponent(token)}?${p}`);
}
