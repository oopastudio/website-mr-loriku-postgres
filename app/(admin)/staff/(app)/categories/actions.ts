'use server';

import { redirect } from 'next/navigation';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { createCategory, deleteCategory, updateCategory } from '@/modules/catalogue/categories';
import { CatalogueError } from '@/modules/catalogue/service';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const to = (params: Record<string, string>) => `/staff/categories?${new URLSearchParams(params)}`;

async function run(fail: Record<string, string>, fn: (ip: string | null) => Promise<Record<string, string>>): Promise<never> {
  let target: string;
  try {
    target = to(await fn(await clientIp()));
  } catch (e) {
    if (e instanceof PermissionDenied) target = to({ ...fail, error: 'not_allowed' });
    else if (e instanceof CatalogueError) target = to({ ...fail, error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function createCategoryAction(f: FormData) {
  const s = await requireStaff();
  const parentId = Number(str(f, 'parentId')) || null;
  await run({ add: parentId ? String(parentId) : 'top' }, async (ip) => {
    const c = await createCategory(s.actor, { parentId, name: str(f, 'name'), code: str(f, 'code') }, { ip });
    return { ok: `Category ${c.path} added.`, at: String(c.id) };
  });
}

export async function updateCategoryAction(f: FormData) {
  const s = await requireStaff();
  const id = Number(str(f, 'id'));
  await run({ edit: String(id) }, async (ip) => {
    const path = await updateCategory(s.actor, id, { name: str(f, 'name'), active: f.get('active') === 'on', stockTracked: f.get('stockTracked') === 'on', expiryRequired: f.get('expiryRequired') === 'on' }, { ip });
    return { ok: `Category ${path} saved.`, at: String(id) };
  });
}

export async function deleteCategoryAction(f: FormData) {
  const s = await requireStaff();
  const id = Number(str(f, 'id'));
  await run({ edit: String(id) }, async (ip) => {
    const c = await deleteCategory(s.actor, id, { ip });
    return { ok: `Category ${c.path} removed.` };
  });
}
