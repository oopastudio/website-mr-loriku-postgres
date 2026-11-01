import { bootstrap } from '@/modules/sales/service';
import { json, tillFromRequest } from '../auth';

export async function GET(req: Request) {
  const ctx = await tillFromRequest(req);
  if (ctx instanceof Response) return ctx;
  return json(await bootstrap(ctx));
}
