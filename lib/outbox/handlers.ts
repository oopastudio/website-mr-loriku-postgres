import type { Handler } from './index';

// Handlers for outbox topics. WhatsApp and email providers aren't chosen yet (spec open decision 8), so
// until they're configured these deliver to the worker's log ("log" delivery) and count as sent.
// When a provider is added, its handler replaces the log one here; nothing else changes.

const logDelivery: Handler = async (msg) => {
  console.log(`[outbox] ${msg.topic} #${msg.id} (log delivery: provider not configured)`, JSON.stringify(msg.payload));
};

// Accounting connector: imported when needed, so the worker starts without the finance module's dependencies
const accountingSync: Handler = async (msg) => (await import('@/modules/finance/connectors')).syncEntry(msg);

export const handlers: Record<string, Handler> = {
  'accounting.sync': accountingSync,
  'email.send': logDelivery,
  'whatsapp.send': logDelivery,
  'push.send': logDelivery,
  'notification.created': logDelivery,
};
