'use server';

import { redirect } from 'next/navigation';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { OutboxError, retryFailedOutbox, retryOutboxMessage } from '@/lib/outbox/admin';

// Retry failed outbox messages (29 Nov test, M3).

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (path: string, params: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`;

async function run(path: string, fn: (ip: string | null) => Promise<string>): Promise<never> {
  let target: string;
  try {
    target = back(path, { ok: await fn(await clientIp()) });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof OutboxError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function retryMessageAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = Number(str(f, 'id'));
  await run(`/admin/outbox/${id}`, async (ip) => { await retryOutboxMessage(actor, id, { ip }); return 'Queued to send again.'; });
}

export async function retryFailedAction(f: FormData) {
  const { actor } = await requireStaff();
  const topic = str(f, 'topic') || null;
  const path = `/admin/outbox?status=dead${topic ? `&topic=${encodeURIComponent(topic)}` : ''}`;
  await run(path, async (ip) => {
    const n = await retryFailedOutbox(actor, topic, { ip });
    return n === 0 ? 'Nothing to send again.' : n === 1 ? '1 message queued to send again.' : `${n} messages queued to send again.`;
  });
}
