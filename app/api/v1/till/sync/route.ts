import { syncOps } from '@/modules/sales/service';
import { json, tillFromRequest } from '../auth';

// The till's queue: operations in the order they happened; each is applied once (idempotent by id).
export async function POST(req: Request) {
  const ctx = await tillFromRequest(req);
  if (ctx instanceof Response) return ctx;
  const body = (await req.json().catch(() => null)) as { ops?: unknown[] } | null;
  if (!body || !Array.isArray(body.ops) || body.ops.length > 500) return json({ error: 'Send { ops: [...] } with at most 500 operations.' }, 400);
  return json({ results: await syncOps(ctx, body.ops), serverTime: new Date().toISOString() });
}
