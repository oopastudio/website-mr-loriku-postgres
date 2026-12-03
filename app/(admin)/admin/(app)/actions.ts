'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { isLang } from '@/lib/i18n';
import { PermissionDenied } from '@/lib/permissions';
import { ROLES, type RoleKey } from '@/lib/permissions/matrix';
import { SETTINGS, SETTING_KEYS, type SettingDef, type SettingKey } from '@/lib/settings/defaults';
import { moneyCents } from '@/lib/money-input';
import {
  assignRole, createStaff, deactivateStaff, InputError, registerDevice, removeRole, resetCredentials, parseSetting, revokeDevice, setLanguage, updateSetting,
} from '@/modules/identity/admin';

// Thin wrappers: read the form, call the module (which checks permissions and writes the audit row),
// then come back to the page with a message. Unexpected errors are thrown and logged by Next.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const loc = (f: FormData) => (str(f, 'locationId') ? Number(str(f, 'locationId')) : null);
const back = (path: string, params: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`;

async function run(path: string, ok: string, fn: (ip: string | null) => Promise<unknown>): Promise<never> {
  let target = back(path, { ok });
  try {
    await fn(await clientIp());
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof InputError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

const role = (f: FormData): RoleKey => {
  const r = str(f, 'role');
  if (!ROLES.includes(r as RoleKey)) throw new InputError('Choose a role.');
  return r as RoleKey;
};

export async function createStaffAction(f: FormData) {
  const { actor } = await requireStaff();
  let id: number;
  try {
    const s = await createStaff(actor, { name: str(f, 'name'), email: str(f, 'email'), password: String(f.get('password') ?? ''), language: str(f, 'language') === 'en' ? 'en' : 'tet', role: role(f), locationId: loc(f) }, { ip: await clientIp() });
    id = s.id;
  } catch (e) {
    if (e instanceof PermissionDenied) redirect('/admin/staff/new?error=not_allowed');
    if (e instanceof InputError) redirect(back('/admin/staff/new', { error: e.message }));
    throw e;
  }
  redirect(back(`/admin/staff/${id}`, { ok: 'Staff member added.' }));
}

export async function assignRoleAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = Number(str(f, 'staffId'));
  await run(`/admin/staff/${id}`, 'Role added.', (ip) => assignRole(actor, id, role(f), loc(f), { ip }));
}

export async function removeRoleAction(f: FormData) {
  const { actor } = await requireStaff();
  await run(`/admin/staff/${str(f, 'staffId')}`, 'Role removed.', (ip) => removeRole(actor, Number(str(f, 'staffRoleId')), { ip }));
}

export async function deactivateStaffAction(f: FormData) {
  const { actor } = await requireStaff();
  await run(`/admin/staff/${str(f, 'staffId')}`, 'Staff member deactivated. Their sessions have ended.', (ip) => deactivateStaff(actor, Number(str(f, 'staffId')), { ip }));
}

export type ResetCredentialsState = { error?: string; ok?: string; pin?: string } | null;

/** The new PIN comes back to the form to show once, never in a URL. Managers no longer type a PIN: the system
 *  picks an unused one (QA loop 2026-12-03, B4-2). */
export async function resetCredentialsAction(_prev: ResetCredentialsState, f: FormData): Promise<ResetCredentialsState> {
  const { actor } = await requireStaff();
  const id = Number(str(f, 'staffId'));
  try {
    const r = await resetCredentials(actor, id, { password: String(f.get('password') ?? '') || undefined, newPin: f.get('newPin') === 'on', resetTwoFactor: f.get('resetTwoFactor') === 'on' }, { ip: await clientIp() });
    revalidatePath(`/admin/staff/${id}`);
    return r.pin ? { ok: 'Updated.', pin: r.pin } : { ok: 'Updated.' };
  } catch (e) {
    if (e instanceof PermissionDenied) return { error: 'Your role doesn’t allow that.' };
    if (e instanceof InputError) return { error: e.message };
    throw e;
  }
}

export type RegisterDeviceState = { error?: string; code?: string; token?: string } | null;

/** Returns the device token to the form (shown once, never put in a URL); only its hash is stored. */
export async function registerDeviceAction(_prev: RegisterDeviceState, f: FormData): Promise<RegisterDeviceState> {
  const { actor } = await requireStaff();
  const type = str(f, 'type');
  try {
    if (!['till', 'tablet', 'computer'].includes(type)) throw new InputError('Choose a device type.');
    const r = await registerDevice(actor, { name: str(f, 'name'), type: type as 'till', locationId: loc(f) }, { ip: await clientIp() });
    revalidatePath('/admin/devices');
    return { code: r.device.code, token: r.token };
  } catch (e) {
    if (e instanceof PermissionDenied) return { error: 'Your role doesn’t allow that.' };
    if (e instanceof InputError) return { error: e.message };
    throw e;
  }
}

export async function revokeDeviceAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/devices', 'Device revoked.', (ip) => revokeDevice(actor, Number(str(f, 'deviceId')), { ip }));
}

/** Money settings are typed in dollars and stored in cents: "500" meant $500 but set $5.00 (QA loop 2026-12-03, B4-13). */
function settingRaw(key: SettingKey, raw: string): string {
  const def = SETTINGS[key] as SettingDef;
  if (def.type !== 'number' || !def.money) return raw;
  const c = moneyCents(raw);
  const dollars = (n: number) => `$${(n / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (raw.trim() === '' || Number.isNaN(c) || c < (def.min ?? 0) || (def.max != null && c > def.max)) throw new InputError(`${def.label}: enter an amount from ${dollars(def.min ?? 0)} to ${dollars(def.max ?? 0)}, like 12.50.`);
  return String(c);
}

export async function updateSettingsAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/settings', 'Settings saved.', async (ip) => {
    // Check every value before saving any, so a bad one doesn't leave the form half saved (29 Nov test)
    const keys = SETTING_KEYS.filter((key) => f.has(key));
    const raw = new Map(keys.map((key) => [key, settingRaw(key as SettingKey, String(f.get(key)))]));
    for (const key of keys) parseSetting(key as SettingKey, raw.get(key)!);
    for (const key of keys) await updateSetting(actor, key as SettingKey, raw.get(key)!, { ip });
  });
}

export async function switchLanguageAction(f: FormData) {
  const { actor } = await requireStaff();
  const lang = f.get('lang');
  if (isLang(lang)) await setLanguage(actor, lang);
  const to = str(f, 'back');
  redirect(to.startsWith('/admin') ? to : '/admin');
}
