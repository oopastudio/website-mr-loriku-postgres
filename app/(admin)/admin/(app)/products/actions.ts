'use server';

import { redirect } from 'next/navigation';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { addVariant, CatalogueError, createProduct, parsePrice, setProductStatus, updateProductDetails, updateVariant } from '@/modules/catalogue/service';

// Product create, edit, price and archive (29 Nov test, M2). Thin wrappers: read the form, call the catalogue
// service (which checks permissions and writes the audit log), come back with a message.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (path: string, params: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`;

async function run(path: string, ok: string, fn: (ip: string | null) => Promise<unknown>, okPath?: (result: unknown) => string): Promise<never> {
  let target: string;
  try {
    const result = await fn(await clientIp());
    target = back(okPath?.(result) ?? path, { ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof CatalogueError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function createProductAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/products/new', 'Product created.', (ip) => {
    if (!str(f, 'categoryId')) throw new CatalogueError('Choose a category.');
    const titles = f.getAll('vTitle').map(String);
    const skus = f.getAll('vSku').map(String);
    const codes = f.getAll('vBarcode').map(String);
    const prices = f.getAll('vPrice').map(String);
    return createProduct(actor, {
      title: str(f, 'title'), description: str(f, 'description'), vendor: str(f, 'vendor'), categoryId: Number(str(f, 'categoryId')),
      status: str(f, 'status') === 'active' ? 'active' : 'draft', service: f.get('service') === 'on', optionName: str(f, 'optionName'),
      variants: titles.map((title, i) => ({ title, sku: skus[i], barcode: codes[i], priceCents: parsePrice(prices[i]) })),
    }, { ip });
  }, (id) => `/admin/products/${id}`);
}

export async function updateProductAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = Number(str(f, 'productId'));
  // The description box shows the stored text; when it comes back unchanged the original formatting is kept
  const description = String(f.get('description') ?? '');
  const unchanged = description.replace(/\r\n/g, '\n').trim() === String(f.get('descriptionWas') ?? '').replace(/\r\n/g, '\n').trim();
  await run(`/admin/products/${id}`, 'Product saved.', (ip) => updateProductDetails(actor, id, { title: str(f, 'title'), vendor: str(f, 'vendor'), description: unchanged ? null : description }, { ip }));
}

export async function updateVariantAction(f: FormData) {
  const { actor } = await requireStaff();
  const has = (k: string) => f.has(k);
  await run(`/admin/products/${str(f, 'productId')}`, 'Variant saved.', (ip) => updateVariant(actor, Number(str(f, 'variantId')), {
    ...(has('title') ? { title: str(f, 'title') } : {}),
    ...(has('sku') ? { sku: str(f, 'sku') } : {}),
    ...(has('barcode') ? { barcode: str(f, 'barcode') } : {}),
    ...(has('price') ? { priceCents: parsePrice(str(f, 'price')) } : {}),
  }, { ip }));
}

export async function addVariantAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = Number(str(f, 'productId'));
  await run(`/admin/products/${id}`, 'Variant added.', (ip) => addVariant(actor, id, { title: str(f, 'title'), sku: str(f, 'sku'), barcode: str(f, 'barcode'), priceCents: parsePrice(str(f, 'price')) }, { ip }));
}

export async function setProductStatusAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = Number(str(f, 'productId'));
  const status = str(f, 'status') as 'active' | 'draft' | 'archived';
  const ok = status === 'archived' ? 'Product archived.' : status === 'active' ? 'Product is on sale.' : 'Product set to draft.';
  await run(`/admin/products/${id}`, ok, (ip) => setProductStatus(actor, id, status, { ip }));
}
