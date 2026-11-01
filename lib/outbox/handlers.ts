import type { Handler } from './index';

// Handlers for outbox topics. Email goes through Resend (lib/email/send.ts; logged when RESEND_API_KEY is
// unset). Push has no provider yet, so it is written to the worker's log ("log" delivery) and counts as sent.

const logDelivery: Handler = async (msg) => {
  console.log(`[outbox] ${msg.topic} #${msg.id} (log delivery: provider not configured)`, JSON.stringify(msg.payload));
};

const emailSend: Handler = async (msg) => (await import('@/lib/email/send')).sendEmail(msg);

// Accounting connector: imported when needed, so the worker starts without the finance module's dependencies
const accountingSync: Handler = async (msg) => (await import('@/modules/finance/connectors')).syncEntry(msg);

export const handlers: Record<string, Handler> = {
  'accounting.sync': accountingSync,
  'email.send': emailSend,
  'push.send': logDelivery,
  'notification.created': logDelivery,
};
