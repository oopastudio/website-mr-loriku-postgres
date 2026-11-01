'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { addNote, MessagingError, reply, TEMPLATES, updateConversation } from '@/modules/messaging/service';

// WhatsApp inbox: replies, templates, notes, assignment and closing. The module checks inbox.reply
// (and inbox.view_all to assign to someone else); errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;
const thread = (id: number) => `/admin/inbox/${id}`;

async function run(path: string, ok: string, fn: () => Promise<unknown>): Promise<never> {
  let target = back(path, { ok });
  try {
    await fn();
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof MessagingError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function replyAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'conversationId');
  await run(thread(id), 'Sent. It shows as queued until WhatsApp confirms it.', () => reply(actor, id, { body: str(f, 'body') }));
}

export async function templateAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'conversationId');
  const t = str(f, 'template');
  const template = (t in TEMPLATES ? t : undefined) as keyof typeof TEMPLATES | undefined;
  const params: Record<string, string> = {};
  if (str(f, 'name')) params.name = str(f, 'name');
  if (str(f, 'number')) params.number = str(f, 'number');
  await run(thread(id), 'Template sent. It shows as queued until WhatsApp confirms it.', async () => {
    if (!template) throw new MessagingError('Choose a template.');
    return reply(actor, id, { template, params });
  });
}

export async function noteAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'conversationId');
  await run(thread(id), 'Note added.', () => addNote(actor, id, str(f, 'body')));
}

export async function assignAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'conversationId');
  const to = str(f, 'assignedTo');
  const assignedTo = to === 'me' ? actor.staffId : to === '' ? null : Number(to);
  await run(thread(id), assignedTo === null ? 'Unassigned.' : assignedTo === actor.staffId ? 'Assigned to you.' : 'Assigned.', () => updateConversation(actor, id, { assignedTo }));
}

export async function statusAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'conversationId');
  const status = str(f, 'status') === 'closed' ? 'closed' : 'open';
  await run(thread(id), status === 'closed' ? 'Conversation closed. A new message from them reopens it.' : 'Conversation reopened.', () => updateConversation(actor, id, { status }));
}
