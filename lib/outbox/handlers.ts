import type { Handler } from './index';

// Handlers for outbox topics. Email goes through Resend (lib/email/send.ts; logged when RESEND_API_KEY is
// unset). Push has no provider yet, so it is written to the worker's log ("log" delivery) and counts as sent.

const logDelivery: Handler = async (msg) => {
  console.log(`[outbox] ${msg.topic} #${msg.id} (log delivery: provider not configured)`, JSON.stringify(msg.payload));
};

const emailSend: Handler = async (msg) => (await import('@/lib/email/send')).sendEmail(msg);

// Accounting connector: imported when needed, so the worker starts without the finance module's dependencies
const accountingSync: Handler = async (msg) => (await import('@/modules/finance/connectors')).syncEntry(msg);

// Branditall warehouse: create the SKU in the WMS and list it on the shop's channel (modules/wms/sync.ts)
const wmsSkuSync: Handler = async (msg) => (await import('@/modules/wms/sync')).syncSku(msg);
// ...send a replenishment order, apply a stored webhook event, and the daily reconciliation report
const wmsOrderCreate: Handler = async (msg) => (await import('@/modules/wms/orders')).sendOrder(msg);
const wmsInboxProcess: Handler = async (msg) => (await import('@/modules/wms/webhook')).processInbox(msg);
const wmsReconcile: Handler = async (msg) => { await (await import('@/modules/wms/reconcile')).reconcileAndNotify(msg.organisationId); };

export const handlers: Record<string, Handler> = {
  'accounting.sync': accountingSync,
  'wms.sku.sync': wmsSkuSync,
  'wms.order.create': wmsOrderCreate,
  'wms.inbox.process': wmsInboxProcess,
  'wms.reconcile': wmsReconcile,
  'email.send': emailSend,
  'push.send': logDelivery,
  'notification.created': logDelivery,
};
