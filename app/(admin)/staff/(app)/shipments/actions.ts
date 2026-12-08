'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { advanceShipment, createShipment, SHIPMENT_STATUSES, TenderError, type ShipmentStatus } from '@/modules/tenders/service';

// Server actions for shipments. The module re-checks shipment.manage and writes the audit row; errors
// come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string, fn: () => Promise<unknown>, next?: (r: unknown) => string): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ? next(r) : path, { ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof TenderError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

/** Blank line rows on the new-shipment form (the page shows the same number). */
const LINE_ROWS = 6;

export async function createShipmentAction(f: FormData) {
  const { actor } = await requireStaff();
  const method = str(f, 'method');
  const lines = Array.from({ length: LINE_ROWS }, (_, i) => ({ description: str(f, `desc_${i}`), quantity: int(f, `qty_${i}`) })).filter((l) => l.description && l.quantity > 0);
  await run('/staff/shipments', 'Shipment added.', () => createShipment(actor, {
    tenderId: int(f, 'tenderId') || null, poId: int(f, 'poId') || null, supplierId: int(f, 'supplierId') || null,
    origin: str(f, 'origin') || null, method: method === 'air' || method === 'courier' ? method : 'sea',
    carrier: str(f, 'carrier') || null, reference: str(f, 'reference') || null, container: str(f, 'container') || null,
    eta: str(f, 'eta') || null, lines,
  }), (r) => `/staff/shipments/${(r as { id: number }).id}`);
}

export async function advanceShipmentAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'shipmentId');
  const status = str(f, 'status') as ShipmentStatus;
  const kind = str(f, 'docKind');
  const file = str(f, 'docFile');
  const eta = str(f, 'eta');
  await run(`/staff/shipments/${id}`, 'Shipment updated.', () => advanceShipment(actor, id, {
    status: SHIPMENT_STATUSES.includes(status) ? status : undefined,
    on: str(f, 'on') || undefined,
    eta: f.has('eta') ? eta || null : undefined,
    delayNote: str(f, 'delayNote') || undefined,
    document: file ? { kind: kind || 'Document', file } : undefined,
  }));
}
