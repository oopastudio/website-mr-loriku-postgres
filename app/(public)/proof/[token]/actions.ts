'use server';

import { redirect } from 'next/navigation';
import { JobError, decideProof } from '@/modules/orders/jobs';

export async function approveProofAction(token: string, f: FormData) {
  f.set('decision', 'approved');
  return decideProofAction(token, f);
}

export async function rejectProofAction(token: string, f: FormData) {
  f.set('decision', 'rejected');
  return decideProofAction(token, f);
}

export async function decideProofAction(token: string, f: FormData) {
  const raw = f.get('decision');
  const p = new URLSearchParams();
  if (raw !== 'approved' && raw !== 'rejected') {
    p.set('error', 'Choose Approve the design or Ask for changes. Nothing was changed.');
    redirect(`/proof/${encodeURIComponent(token)}?${p}`);
  }
  const decision = raw;
  try {
    await decideProof(token, decision, String(f.get('note') ?? ''));
    p.set('ok', decision === 'approved' ? 'Thank you. We’ll start making it.' : 'Thanks. We’ll change the design and send a new proof.');
  } catch (e) {
    if (!(e instanceof JobError)) throw e;
    p.set('error', e.message);
  }
  redirect(`/proof/${encodeURIComponent(token)}?${p}`);
}
