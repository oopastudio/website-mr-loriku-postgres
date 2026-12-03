'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { generateSlots, saveDepositRules, saveZone, setSlotCapacity, SetupError, type DepositRuleInput } from '@/modules/orders/setup';
import { moneyCentsOrNull } from '@/lib/money-input';

// Pickup and delivery settings: delivery zones, pickup slots and deposit rules. The module checks
// settings.manage and writes the audit row; errors come back as ?error= on the page.

const PATH = '/admin/settings/fulfilment';
const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (minor units); blank → null. */
const centsOrNull = (f: FormData, k: string) => moneyCentsOrNull(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
/** Throws the module's own error when an amount isn't a number, so it shows on the page. */
/** Above $1,000,000.00 is NaN too: 99999999 crashed the page (QA loop 2026-12-03, B5-2). */
const checked = <T extends number | null>(v: T): T => { if (v !== null && !Number.isFinite(v)) throw new SetupError('Enter amounts in dollars, like 12.50, up to $1,000,000.00.'); return v; };
const days = (f: FormData, k: string) => f.getAll(k).map(Number).filter((d) => Number.isInteger(d));
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string | ((r: unknown) => string), fn: () => Promise<unknown>, next?: string): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ?? path, { ok: typeof ok === 'function' ? ok(r) : ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof SetupError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

// ---- Delivery zones ----

export async function saveZoneAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'id') || undefined;
  const editPath = id ? `${PATH}?zone=${id}` : PATH;
  await run(editPath, id ? 'Zone saved.' : 'Zone added.', async () => saveZone(actor, {
    name: str(f, 'name'),
    areas: str(f, 'areas').split(/\r?\n/),
    feeCents: centsOrNull(f, 'fee') === null ? NaN : checked(centsOrNull(f, 'fee')!), // blank is refused by the module, not saved as $0 (QA loop 2026-12-03, B4-18)
    freeFromCents: checked(centsOrNull(f, 'freeFrom')),
    days: days(f, 'days'),
    active: f.get('active') === 'on',
  }, id), PATH);
}

// ---- Pickup slots ----

export async function generateSlotsAction(f: FormData) {
  const { actor } = await requireStaff();
  const locationId = int(f, 'locationId');
  const path = `${PATH}?location=${locationId}`;
  await run(path, (n) => (n ? `${n} ${n === 1 ? 'slot' : 'slots'} added.` : 'Those slots already exist. Nothing was added.'), () => generateSlots(actor, {
    locationId,
    from: str(f, 'from'),
    to: str(f, 'to'),
    weekdays: days(f, 'weekdays'),
    startTime: str(f, 'startTime'),
    endTime: str(f, 'endTime'),
    minutes: int(f, 'minutes'),
    capacity: int(f, 'capacity'),
  }));
}

export async function setSlotCapacityAction(f: FormData) {
  const { actor } = await requireStaff();
  const path = `${PATH}?location=${int(f, 'locationId')}`;
  await run(path, 'Capacity saved.', () => setSlotCapacity(actor, int(f, 'slotId'), int(f, 'capacity')));
}

// ---- Deposit rules ----

const ACCOUNT_TYPES = ['any', 'individual', 'business', 'reseller'] as const;
const KINDS = ['none', 'percent', 'fixed'] as const;

/** Reads the rule rows in their order; a row with no kind chosen is dropped. */
export async function saveDepositRulesAction(f: FormData) {
  const { actor } = await requireStaff();
  const n = int(f, 'rows');
  const rows: (DepositRuleInput & { order: number; i: number })[] = [];
  for (let i = 0; i < n; i++) {
    const kind = str(f, `kind_${i}`);
    if (!(KINDS as readonly string[]).includes(kind)) continue;
    const type = str(f, `accountType_${i}`);
    const value = kind === 'fixed' ? centsOrNull(f, `value_${i}`) ?? 0 : kind === 'percent' ? int(f, `value_${i}`) : 0;
    rows.push({
      i, order: str(f, `order_${i}`) === '' ? Number.MAX_SAFE_INTEGER : Number(str(f, `order_${i}`)),
      accountType: (ACCOUNT_TYPES as readonly string[]).includes(type) ? type as DepositRuleInput['accountType'] : 'any',
      minCents: centsOrNull(f, `min_${i}`) ?? 0,
      maxCents: centsOrNull(f, `max_${i}`),
      kind: kind as DepositRuleInput['kind'],
      value,
    });
  }
  rows.sort((a, b) => a.order - b.order || a.i - b.i);
  const rules: DepositRuleInput[] = rows.map(({ accountType, minCents, maxCents, kind, value }) => ({ accountType, minCents, maxCents, kind, value }));
  await run(PATH, rules.length ? 'Deposit rules saved.' : 'Deposit rules cleared. No deposit is asked for.', async () => {
    for (const r of rules) { checked(r.minCents); checked(r.maxCents); checked(r.value); }
    return saveDepositRules(actor, rules);
  });
}
