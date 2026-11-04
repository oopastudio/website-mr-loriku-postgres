import 'server-only';
import { resolveTill, type TillContext } from '@/modules/sales/service';

// Till API authentication: the device key from registration (X-Device-Key). A revoked or unknown device
// gets 401 with { wipe: true }, and the till clears its local data (spec section 12, device registry).
// Staff are identified by PIN on the till; the device is the trust boundary (NOTES.md).

export async function tillFromRequest(req: Request): Promise<TillContext | Response> {
  const ctx = await resolveTill(req.headers.get('x-device-key'));
  return ctx ?? Response.json({ error: 'This device isn’t registered or was revoked.', wipe: true }, { status: 401 });
}

export const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export const clientIp = (req: Request) => req.headers.get('x-forwarded-for')?.split(',')[0].trim() || null;
