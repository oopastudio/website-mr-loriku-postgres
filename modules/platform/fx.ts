// Currencies and exchange rates (spec section 7, brief A7: entered manually by the Accountant from the
// bank's rate). A rate is "1 unit of the currency = rate USD", dated; the rate for a day is the latest one
// entered on or before it. Every enabled currency uses 2 minor units (USD, EUR, AUD).

import { and, asc, desc, eq, gt, lt, lte } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { requirePermission, type Actor } from '@/lib/permissions';
import { currencies, exchangeRates } from './schema';

export class FxError extends Error {
  readonly status = 400;
}

export const BASE = 'USD';

/** Today in Dili as YYYY-MM-DD. */
export const diliDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(d);

export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The rate for a currency on a day; USD is always 1. Throws when no rate has been entered yet. */
export async function rateOn(tx: Tx, currency: string, day: string): Promise<string> {
  if (currency === BASE) return '1';
  const [r] = await tx.select({ rate: exchangeRates.rateToUsd }).from(exchangeRates)
    .where(and(eq(exchangeRates.currency, currency), lte(exchangeRates.rateDate, day))).orderBy(desc(exchangeRates.rateDate)).limit(1);
  if (!r) throw new FxError(`No ${currency} exchange rate on or before ${day}. The Accountant enters it under Exchange rates.`);
  return r.rate;
}

/** Converts minor units at a rate, to US cents (rounded half away from zero). */
export const toUsd = (amount: number, rate: string | number) => {
  const v = amount * Number(rate);
  return Math.sign(v) * Math.round(Math.abs(v));
};

export async function enabledCurrencies(tx: Tx) {
  return (await tx.select({ code: currencies.code }).from(currencies).where(eq(currencies.enabled, true))).map((c) => c.code);
}

export async function requireEnabled(tx: Tx, currency: string) {
  if (!(await enabledCurrencies(tx)).includes(currency)) throw new FxError(`${currency} isn’t an enabled currency.`);
}

/** The Accountant or Owner enters the bank's rate for a day (cost.edit). Re-entering a day replaces it. */
export async function setRate(actor: Actor, input: { currency: string; rateDate: string; rate: number; confirmed?: boolean }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'cost.edit');
  if (input.currency === BASE) throw new FxError('USD is the base currency.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.rateDate)) throw new FxError('Choose the date of the rate.');
  if (input.rateDate > diliDay()) throw new FxError('A rate can’t be dated in the future.');
  if (!(input.rate > 0) || input.rate > 100000) throw new FxError('Enter the rate as US dollars for one unit, e.g. 0.65 for one Australian dollar.');
  return withOrg(async (tx) => {
    await requireEnabled(tx, input.currency);
    // A typo like 0.000063 for AUD (about 0.65) was saved, and bills that day convert with it. More than 10 times
    // up or down from the last rate before it needs a tick to confirm (QA loop 2026-12-03, B4-15)
    const [prev] = await tx.select().from(exchangeRates).where(and(eq(exchangeRates.currency, input.currency), lt(exchangeRates.rateDate, input.rateDate))).orderBy(desc(exchangeRates.rateDate)).limit(1);
    // The earliest rate has none before it, so it is checked against the next one (QA loop 2026-12-03, B5-7)
    const [next] = prev ? [] : await tx.select().from(exchangeRates).where(and(eq(exchangeRates.currency, input.currency), gt(exchangeRates.rateDate, input.rateDate))).orderBy(asc(exchangeRates.rateDate)).limit(1);
    const near = prev ?? next;
    const ratio = near ? input.rate / Number(near.rateToUsd) : 1;
    if (near && !input.confirmed && (ratio > 10 || ratio < 0.1)) throw new FxError(prev
      ? `That rate is more than 10 times ${ratio > 10 ? 'higher' : 'lower'} than the last one (${Number(prev.rateToUsd)} on ${prev.rateDate}). Check it, then tick “The rate is right” and save again.`
      : `That rate is more than 10 times ${ratio > 10 ? 'higher' : 'lower'} than the next one (${Number(next.rateToUsd)} on ${next.rateDate}). Check it, then tick “The rate is right” and save again.`);
    const [before] = await tx.select().from(exchangeRates).where(and(eq(exchangeRates.currency, input.currency), eq(exchangeRates.rateDate, input.rateDate)));
    const rate = input.rate.toFixed(8);
    await tx.insert(exchangeRates).values({ organisationId: actor.organisationId, currency: input.currency, rateDate: input.rateDate, rateToUsd: rate, enteredBy: actor.staffId })
      .onConflictDoUpdate({ target: [exchangeRates.organisationId, exchangeRates.currency, exchangeRates.rateDate], set: { rateToUsd: rate, enteredBy: actor.staffId, createdAt: new Date() } });
    const [row] = await tx.select().from(exchangeRates).where(and(eq(exchangeRates.organisationId, actor.organisationId), eq(exchangeRates.currency, input.currency), eq(exchangeRates.rateDate, input.rateDate)));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'fx.rate_set', actorStaffId: actor.staffId, entityType: 'exchange_rate', entityId: `${input.currency}:${input.rateDate}`, before: before ? { rate: before.rateToUsd } : null, after: { rate }, ip: ctx.ip });
    return row;
  }, actor.organisationId);
}

/** The Owner enables or disables a purchasing currency (settings.manage). */
export async function setCurrencyEnabled(actor: Actor, input: { code: string; name?: string; enabled: boolean }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'settings.manage');
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new FxError('Use the three-letter ISO code, e.g. NZD.');
  if (code === BASE && !input.enabled) throw new FxError('USD can’t be disabled.');
  return withOrg(async (tx) => {
    await tx.insert(currencies).values({ organisationId: actor.organisationId, code, name: input.name?.trim() || code, enabled: input.enabled })
      .onConflictDoUpdate({ target: [currencies.organisationId, currencies.code], set: { enabled: input.enabled } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'fx.currency', actorStaffId: actor.staffId, entityType: 'currency', entityId: code, after: { enabled: input.enabled }, ip: ctx.ip });
  }, actor.organisationId);
}
