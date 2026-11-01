import { unlockWithPin } from '@/modules/sales/service';
import { clientIp, json, tillFromRequest } from '../auth';

export async function POST(req: Request) {
  const ctx = await tillFromRequest(req);
  if (ctx instanceof Response) return ctx;
  const { pin } = (await req.json().catch(() => ({}))) as { pin?: string };
  const r = await unlockWithPin(ctx, String(pin ?? ''), clientIp(req));
  return json(r, r.ok ? 200 : r.reason === 'locked' ? 429 : 401);
}
