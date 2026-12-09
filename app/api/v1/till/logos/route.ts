import { withOrg } from '@/lib/db/client';
import { findOwner, savedLogos } from '@/modules/portal/logos';
import { json, tillFromRequest } from '../auth';

// (Han, 9 Dec 2026) The till looks up a customer's saved logos by their phone, email or customer code, so a
// returning customer's logo is embroidered without a second setup fee once staff have set it up.
export async function GET(req: Request) {
  const ctx = await tillFromRequest(req);
  if (ctx instanceof Response) return ctx;
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 120);
  if (q.length < 3) return json({ error: 'Type the customer’s phone, email or customer code.' }, 400);
  return json(await withOrg(async (tx) => {
    const found = await findOwner(tx, q);
    if (!found) return { owner: null, logos: [] };
    const logos = await savedLogos(tx, found.owner);
    return { owner: found.label, logos: logos.map((l) => ({ id: l.id, name: l.name, setUp: l.setUp })) };
  }, ctx.organisationId));
}
