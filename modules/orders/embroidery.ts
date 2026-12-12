import { and, eq, inArray, ne } from 'drizzle-orm';
import { isLogoPath } from '@/app/api/embroidery/_logos';
import { embroideryPrices, serviceVariants, storePositions } from '@/lib/embroidery';
import { CAP_POSITIONS, isCapItem, logoFileName, sizeCm, threadHex, LEGACY_OWN_TYPES, MAX_ITEMS, MAX_LOGOS, MAX_POSITIONS, MAX_TEXTS, NAME_MAX, NOTE_MAX, OWN_TYPES, TEXT_MAX, type EmbJob, type EmbLogo, type EmbName, type EmbText, type LogoSource } from '@/lib/embroidery-shared';
import type { Tx } from '@/lib/db/client';
import { allocate } from '@/lib/numbering';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { orderLines, orders } from '@/modules/sales/schema';
import { customisationJobs } from './schema';
import { initialJobStatus, LOGO_ON_FILE, LOGO_TO_FOLLOW } from './jobs';

// Embroidery groups at checkout (Han, 3 Dec 2026). The /embroidery flow puts a group id on every cart line it
// adds (the garments and the embroidery service lines) and the job details on one of them. Here each group is
// checked against what the server prices (so a customer can't drop the setup fee or change quantities in the
// cart and keep the embroidery) and becomes one customisation job, linked to its lines.

// logo: which of the job's logos a logo or setup line is for; text: which of its texts a text line is for
export type EmbroideryRef = { group: string; job?: string | null; logo?: number | null; text?: number | null };
// line index -> variant id / logo index / text index
export type EmbGroup = { group: string; job: EmbJob; lineIdx: number[]; variants: Record<number, number>; logoOf: Record<number, number | null>; textOf: Record<number, number | null> };

export class EmbroideryError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new EmbroideryError(m); };
const PLACEMENT_MAX = 100; // customisation_jobs.placement is varchar(100)
const CHANGED = 'Your embroidery order changed in the cart. Remove its lines and add it again from the embroidery page.';
export const TEXT_ON_LOGO = 'Your embroidery order has text on the same spot as a logo. Remove its lines and add it again from the embroidery page, with the text on another spot.';
// (Han, 3 Dec 2026: one spot per logo or text)
export const TEXT_TWICE = 'Your embroidery order has two texts on the same spot. Remove its lines and add it again from the embroidery page, with each text on its own spot.';

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown) => (Number.isInteger(v) ? (v as number) : null);

const SOURCES: LogoSource[] = ['upload', 'saved', 'on-file', 'email'];
// (Han, 4 Dec 2026) a saved logo that is no longer on the account
export const SAVED_GONE = 'A saved logo in your embroidery order is no longer on your account. Remove the embroidery from your cart and add it again.';
/** The customer's saved logos for checkout: id -> its file path and whether it is set up (no setup fee). */
export type SavedLogoMap = Map<number, { path: string; setUp: boolean }>;
const positionsOf = (v: unknown) => (Array.isArray(v) ? v.map((p) => str(p, 30)).filter(Boolean).slice(0, MAX_POSITIONS) : []);

function parseLogo(l: Record<string, unknown>): EmbLogo {
  const source = SOURCES.includes(l?.source as LogoSource) ? (l.source as LogoSource) : fail(CHANGED);
  // (Han, 3 Dec 2026: PNG only) the upload route names the file from its bytes, so .png means a real PNG
  const file = typeof l.file === 'string' && isLogoPath(l.file) && l.file.endsWith('.png') ? l.file : null;
  if (source === 'saved') return { source, file: null, saved: int(l.saved) ?? fail(CHANGED), size: int(l.size), positions: positionsOf(l.positions) };
  return { source, file: source === 'upload' ? file : null, size: int(l.size), positions: positionsOf(l.positions) };
}

function parseJob(raw: string | null | undefined): EmbJob {
  let j: Record<string, unknown>;
  try { j = JSON.parse(raw ?? ''); } catch { return fail(CHANGED); }
  if (!j || typeof j !== 'object') fail(CHANGED);
  // Carts from before several logos were possible carry one logo as logo / file / logoSize / positions
  const raws: Record<string, unknown>[] = Array.isArray(j.logos)
    ? j.logos
    : j.logo && j.logo !== 'none' ? [{ source: j.logo, file: j.file, size: j.logoSize, positions: j.positions }] : [];
  if (raws.length > MAX_LOGOS) fail(CHANGED);
  const logos = raws.map(parseLogo);
  // (Han, 3 Dec 2026: one spot per logo or text) Several texts, each on its own spot. Carts from before carry one
  // text as text / textSize / names / textPosition, and still check out.
  const rawTexts: Record<string, unknown>[] = Array.isArray(j.texts)
    ? j.texts
    : (Array.isArray(j.names) && j.names.length) || (typeof j.text === 'string' && j.text.trim()) ? [{ text: j.text, names: j.names, size: j.textSize, position: j.textPosition }] : [];
  if (rawTexts.length > MAX_TEXTS) fail(CHANGED);
  return {
    own: j.own === true, items: str(j.items, 300), count: int(j.count) ?? 0, logos, texts: rawTexts.map(parseText), note: str(j.note, NOTE_MAX),
  };
}

function parseText(t: Record<string, unknown>): EmbText {
  if (!t || typeof t !== 'object') return fail(CHANGED);
  const names: EmbName[] = Array.isArray(t.names)
    ? t.names.slice(0, MAX_ITEMS).map((n: Record<string, unknown>) => ({ v: int(n?.v), item: str(n?.item, 60), name: str(n?.name, NAME_MAX) })).filter((n) => n.name)
    : [];
  const text = names.length ? '' : str(t.text, TEXT_MAX);
  if (!names.length && !text) fail(CHANGED); // an empty text
  const colour = str(t.colour, 20);
  return { text, names, size: int(t.size), position: str(t.position, 30), ...(threadHex(colour) ? { colour } : {}) };
}

/** The spots these items can be embroidered on: the store's positions, or for own items those of their garment
 *  type (named in the items label), or any own-item spot when the type can't be told (QA loop 2026-12-03, W5-3). */
export function offeredPositions(job: Pick<EmbJob, 'own' | 'items'>): string[] {
  // (Han, 11 Dec 2026) store caps are embroidered on the cap's spots
  if (!job.own) return isCapItem(job.items) ? [...new Set([...storePositions(), ...CAP_POSITIONS])] : storePositions();
  const items = job.items.toLowerCase();
  // The wizard writes "Polo × 4, long sleeve, your own" or "Club polos (polo) × 4, long sleeve, your own". Carts made
  // before 3 Dec 2026 say "Shirt, polo or T-shirt", "Jacket or hoodie" or "Something else": still read, with their
  // old positions, so a cart already filled checks out (Han, 3 Dec 2026: garment styles)
  const all = [...OWN_TYPES, ...LEGACY_OWN_TYPES];
  const type = all.find((t) => items.includes(`(${t.label.toLowerCase()}) ×`)) ?? all.find((t) => items.startsWith(`${t.label.toLowerCase()} ×`));
  // Caps offered one "Side" until 11 Dec 2026, now "Left side" and "Right side": carts with "Side" still check out
  if (type?.id === 'cap') return [...type.positions, 'Side'];
  return type ? type.positions : [...new Set(OWN_TYPES.flatMap((t) => t.positions))];
}

/** A position as the wizard writes it, matched without regard to case or spacing; null when these items don't
 *  offer it, so an edited cart can't put the text on "right chest" next to a logo on "Right chest", on a blank
 *  spot, or on a spot the garment doesn't have (QA loop 2026-12-03, W5-3). */
export const offeredPosition = (offered: string[], p: string) => offered.find((o) => o.toLowerCase() === p.replace(/\s+/g, ' ').trim().toLowerCase()) ?? null;

/** Groups the checkout lines by embroidery group and checks each against the priced quantities. */
export function embroideryGroups(lines: { variantId: number; quantity: number; embroidery?: EmbroideryRef | null }[], saved: SavedLogoMap = new Map()): EmbGroup[] {
  const by = new Map<string, { job?: string | null; idx: number[] }>();
  lines.forEach((l, i) => {
    const g = l.embroidery?.group;
    if (!g || typeof g !== 'string' || g.length > 40) return;
    const e = by.get(g) ?? { idx: [] };
    if (l.embroidery?.job) e.job = l.embroidery.job;
    e.idx.push(i);
    by.set(g, e);
  });
  if (!by.size) return [];
  const sv = serviceVariants();
  const out: EmbGroup[] = [];
  for (const [group, e] of by) {
    const job = parseJob(e.job);
    // Every logo and text position is one these items offer, written the way the wizard writes it (W5-3)
    const offered = offeredPositions(job);
    job.logos = job.logos.map((l) => ({ ...l, positions: l.positions.map((p) => offeredPosition(offered, p) ?? fail(CHANGED)) }));
    const own = e.idx.filter((i) => !sv.logo.has(lines[i].variantId) && !sv.setup.has(lines[i].variantId) && !sv.text.has(lines[i].variantId));
    const qtyOf = (set: Set<number>, id?: number | null) => e.idx.filter((i) => set.has(lines[i].variantId) && (id == null || lines[i].variantId === id)).reduce((n, i) => n + lines[i].quantity, 0);
    const garments = own.reduce((n, i) => n + lines[i].quantity, 0);
    const count = job.own ? job.count : garments;
    if (job.own ? own.length > 0 : garments < 1) fail(CHANGED);
    if (count < 1 || count > MAX_ITEMS || count !== job.count) fail(CHANGED);
    if (!job.logos.length && !job.texts.length) fail(CHANGED);
    // Names per item (one text at most has them): never more than the items, and on store items each name sits on a
    // garment of this group
    const named = job.texts.filter((t) => t.names.length);
    if (named.length > 1) fail(CHANGED);
    for (const t of named) {
      if (t.names.length > count) fail(CHANGED);
      if (!job.own) {
        const per = new Map<number, number>();
        for (const n of t.names) per.set(n.v ?? -1, (per.get(n.v ?? -1) ?? 0) + 1);
        for (const [v, k] of per) if (k > own.filter((i) => lines[i].variantId === v).reduce((n, i) => n + lines[i].quantity, 0)) fail(CHANGED);
      }
    }
    // Logos: each one per item per position at its size, no position used twice; every new logo has its
    // own one-off setup fee at its size
    const used = new Set<string>();
    const logoQty = new Map<number, number>();
    const setupQty = new Map<number, number>();
    for (const l of job.logos) {
      if (l.source === 'upload' && !l.file) fail('A logo for your embroidery order is missing. Add the embroidery again and upload the logo.');
      // A saved logo takes its file from the account; once staff have set it up it pays no setup fee (Han, 4 Dec 2026)
      const mineSaved = l.source === 'saved' ? saved.get(l.saved ?? -1) ?? fail(SAVED_GONE) : null;
      if (mineSaved) l.file = mineSaved.path;
      const size = l.size;
      if (!size || !sv.logo.has(size) || !l.positions.length) return fail(CHANGED);
      for (const p of l.positions) {
        if (used.has(p)) fail(CHANGED);
        used.add(p);
      }
      logoQty.set(size, (logoQty.get(size) ?? 0) + count * l.positions.length);
      const setup = sv.setupFor(size);
      if (l.source !== 'on-file' && !mineSaved?.setUp && setup != null) setupQty.set(setup, (setupQty.get(setup) ?? 0) + 1);
    }
    const sum = (m: Map<number, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    for (const [id, n] of logoQty) if (qtyOf(sv.logo, id) !== n) fail(CHANGED);
    if (qtyOf(sv.logo) !== sum(logoQty)) fail(CHANGED);
    for (const [id, n] of setupQty) if (qtyOf(sv.setup, id) !== n) fail(CHANGED);
    if (qtyOf(sv.setup) !== sum(setupQty)) fail(CHANGED);
    // Texts: each one per item (same text), or one per named item, at its size, on a spot of its own that no logo
    // uses (QA loop 2026-12-03, W4-2; Han, 3 Dec 2026: one spot per logo or text)
    const textQty = new Map<number, number>();
    const textAt = new Set<string>();
    for (const t of job.texts) {
      t.position = offeredPosition(offered, t.position) ?? fail(CHANGED); // blank or not offered (W5-3)
      if (used.has(t.position)) fail(TEXT_ON_LOGO);
      if (textAt.has(t.position)) fail(TEXT_TWICE);
      textAt.add(t.position);
      if (!t.size || !sv.text.has(t.size)) fail(CHANGED);
      textQty.set(t.size!, (textQty.get(t.size!) ?? 0) + (t.names.length || count));
    }
    for (const [id, n] of textQty) if (qtyOf(sv.text, id) !== n) fail(CHANGED);
    if (qtyOf(sv.text) !== sum(textQty)) fail(CHANGED);
    const logoOf = Object.fromEntries(e.idx.map((i) => { const k = lines[i].embroidery?.logo; return [i, Number.isInteger(k) && k! >= 0 && k! < job.logos.length ? k! : job.logos.length === 1 ? 0 : null]; }));
    const textOf = Object.fromEntries(e.idx.map((i) => { const k = lines[i].embroidery?.text; return [i, Number.isInteger(k) && k! >= 0 && k! < job.texts.length ? k! : job.texts.length === 1 ? 0 : null]; }));
    out.push({ group, job, lineIdx: e.idx, variants: Object.fromEntries(e.idx.map((i) => [i, lines[i].variantId])), logoOf, textOf });
  }
  return out;
}

// (Han, 3 Dec 2026: "logo from an earlier order" has no setup fee, so only a signed-in customer with an earlier
// embroidery job can choose it. Checked here against their orders, so an edited cart can't skip the fee.)
export const ON_FILE_GUEST = 'Sign in to use a logo from an earlier order. Or remove the embroidery from your cart and add it again with the logo uploaded.';
export const ON_FILE_NONE = 'We don’t have an earlier logo on your account. Remove the embroidery from your cart and add it again with the logo uploaded.';

/** Whether this customer account has had an embroidery job (not cancelled) on one of its orders. */
export async function hasEarlierEmbroidery(tx: Tx, accountId: number | null | undefined): Promise<boolean> {
  if (!accountId) return false;
  const [row] = await tx.select({ id: customisationJobs.id }).from(customisationJobs)
    .innerJoin(orders, eq(orders.id, customisationJobs.orderId))
    .where(and(eq(orders.accountId, accountId), eq(customisationJobs.service, 'embroidery'), ne(customisationJobs.status, 'cancelled')))
    .limit(1);
  return !!row;
}

/** Refuses a logo "from an earlier order" (no setup fee) unless the signed-in customer has had an embroidery job. */
export async function checkLogosOnFile(tx: Tx, accountId: number | null | undefined, groups: EmbGroup[]) {
  if (!groups.some((g) => g.job.logos.some((l) => l.source === 'on-file'))) return;
  if (!accountId) fail(ON_FILE_GUEST);
  if (!(await hasEarlierEmbroidery(tx, accountId))) fail(ON_FILE_NONE);
}

/** Where everything goes, in full (for the order note), and the version that fits the job's placement column. */
/** (Han, 11 Dec 2026) the job's thread colours for its texts: "Left chest text: White · Back names: Navy". */
export function textColours(j: EmbJob): string | null {
  const v = j.texts.filter((t) => t.colour).map((t) => `${t.position} ${t.names.length ? 'names' : 'text'}: ${t.colour}`).join(' · ');
  return v ? v.slice(0, 200) : null;
}

export function placementOf(j: EmbJob) {
  const at = (t: EmbText) => (t.position ? ` (${t.position})` : '');
  const many = j.logos.length > 1;
  const logoLabel = (k: number) => (many ? `Logo ${k + 1}` : 'Logo');
  // (Han, 3 Dec 2026: one spot per logo or text) every text, each with its spot
  const placement = [
    ...j.logos.map((l, k) => `${logoLabel(k)}: ${l.positions.join(', ')}`),
    ...j.texts.map((t) => (t.names.length ? `${t.names.length} names${at(t)}` : `Text: ${t.text}${at(t)}`)),
  ].filter(Boolean).join(' · ');
  // The job's placement column holds 100 characters and the proof page says "exactly as shown", so it is never
  // cut (QA loop 2026-12-03, W4-4): when the full wording doesn't fit, the text itself is left out (it is on the
  // job's text line, which the proof page lists) and then the logo numbers, keeping every position
  const short = [
    ...j.logos.map((l, k) => `${logoLabel(k)}: ${l.positions.join(', ')}`),
    ...j.texts.map((t) => (t.names.length ? `${t.names.length} names${at(t)}` : `Text${at(t)}`)),
  ].filter(Boolean).join(' · ');
  const shortest = [
    j.logos.length ? `${many ? 'Logos' : 'Logo'}: ${j.logos.flatMap((l) => l.positions).join(', ')}` : '',
    ...j.texts.map((t) => (t.names.length ? `Names${at(t)}` : `Text${at(t)}`)),
  ].filter(Boolean).join(' · ');
  const jobPlacement = [placement, short, shortest].find((p) => p.length <= PLACEMENT_MAX) ?? null;
  return { placement, jobPlacement };
}

/** One customisation job per group, linked to the group's order lines; staff are told, and own items are noted. */
export async function createEmbroideryJobs(tx: Tx, o: { orgId: number; orderId: number; number: string; locationId: number; note: string | null }, groups: EmbGroup[], lineIds: number[]) {
  const extra: string[] = [];
  for (const g of groups) {
    const j = g.job;
    const { number: jobNo } = await allocate(tx, o.orgId, 'job');
    const many = j.logos.length > 1;
    const logoLabel = (k: number) => (many ? `Logo ${k + 1}` : 'Logo');
    const { placement, jobPlacement } = placementOf(j);
    // One line per logo: its file, or where it will come from
    // (Han, 11 Dec 2026) each file link carries the name staff save it under: ORD-…-L1-left-chest-8cm.png
    const sizeOf = (id: number | null) => { const label = embroideryPrices().logo.find((x) => x.id === id)?.label; return label ? sizeCm(label) : null; };
    const fileAs = (l: EmbLogo, k: number) => `${l.file}?as=${logoFileName(o.number, k + 1, l.positions, sizeOf(l.size), l.file!.split('.').pop() ?? 'png')}`;
    const artwork = j.logos
      .map((l, k) => `${many ? `${logoLabel(k)} (${l.positions.join(', ')}): ` : ''}${(l.source === 'upload' || l.source === 'saved') && l.file ? fileAs(l, k) : l.source === 'on-file' ? LOGO_ON_FILE : LOGO_TO_FOLLOW}`)
      .join('\n') || null;
    const [job] = await tx.insert(customisationJobs).values({
      organisationId: o.orgId, number: jobNo, orderId: o.orderId, service: 'embroidery',
      status: initialJobStatus({ names: j.texts.length > 0, artwork: j.logos.length > 0 }), artwork, placement: jobPlacement || null, colours: textColours(j),
    }).returning();
    await tx.update(orderLines).set({ jobId: job.id, service: 'embroidery' }).where(inArray(orderLines.id, g.lineIdx.map((i) => lineIds[i])));
    // Service lines get the same plain titles as in the cart, with the logo number and positions, instead of the
    // catalogue's staff shorthand ("Embroidery - Logo – Logo Small"), so the order page and staff tell them apart
    {
      const sv = serviceVariants();
      const prices = embroideryPrices();
      const sizeLabel = (id: number | null) => prices.logo.find((x) => x.id === id)?.label ?? 'Logo';
      const textLabel = (id: number | null) => prices.text.find((x) => x.id === id)?.label ?? 'Text';
      const manyTexts = j.texts.length > 1;
      // (Han, 3 Dec 2026: one spot per logo or text) each text line names its text and spot
      const textTitle = (n: number | null) => {
        const t = n != null ? j.texts[n] : null;
        if (!t) return null;
        const lead = manyTexts ? `Text ${n! + 1}: ` : '';
        return t.names.length ? `Embroidery – names · ${lead}one per item, ${t.position} · ${textLabel(t.size)}` : `Embroidery – text · ${lead}“${t.text}”, ${t.position} · ${textLabel(t.size)}`;
      };
      for (const i of g.lineIdx) {
        const v = g.variants[i];
        const k = g.logoOf[i];
        const l = k != null ? j.logos[k] : null;
        const who = many && k != null ? `${logoLabel(k)}: ` : '';
        const title = sv.logo.has(v) ? (l ? `Embroidery – logo · ${who}${l.positions.join(', ')} · ${sizeLabel(l.size)}` : null)
          : sv.setup.has(v) ? (l ? `Embroidery – logo setup · ${many ? `${logoLabel(k!)} · ` : ''}one-off, ${sizeLabel(l.size).toLowerCase()}` : null)
          : sv.text.has(v) ? textTitle(g.textOf[i])
          : null;
        if (title) await tx.update(orderLines).set({ title: title.slice(0, 500) }).where(eq(orderLines.id, lineIds[i]));
      }
    }
    // Each name goes on its order line, so the packing list, the job and the customer's order all show who gets which
    // size: store items on their garment line, own items on the text line
    const named = j.texts.findIndex((t) => t.names.length > 0);
    const names = named >= 0 ? j.texts[named].names : [];
    if (names.length) {
      const sv = serviceVariants();
      const byLine = new Map<number, string[]>();
      // own items: on the names' own text line (Han, 3 Dec 2026: one spot per logo or text)
      const textLine = g.lineIdx.find((x) => sv.text.has(g.variants[x]) && g.textOf[x] === named) ?? g.lineIdx.find((x) => sv.text.has(g.variants[x]));
      for (const n of names) {
        const i = j.own ? textLine : g.lineIdx.find((x) => g.variants[x] === n.v);
        if (i == null) continue;
        byLine.set(lineIds[i], [...(byLine.get(lineIds[i]) ?? []), n.name]);
      }
      for (const [id, ns] of byLine) await tx.update(orderLines).set({ names: ns }).where(eq(orderLines.id, id));
    }
    extra.push(`Embroidery ${jobNo}: ${j.items}${j.own ? ' (customer drops off their own items at the shop)' : ''}. ${placement}${names.length ? `. Names: ${names.map((n) => `${n.item}: ${n.name}`).join(', ')}` : ''}${j.logos.some((l) => l.source === 'email') ? `. ${many ? 'A logo' : 'Logo'} to follow` : ''}${j.note ? `. Note: ${j.note}` : ''}`);
    await notify(tx, o.orgId, await staffWithRoles(tx, ['manager', 'logistics'], o.locationId), {
      type: 'job.new', title: `${jobNo}: embroidery for ${o.number}${j.own ? ', items to be dropped off' : ''}`, href: '/staff/customisation', refType: 'job', refId: job.id,
    });
  }
  if (extra.length) {
    await tx.update(orders).set({ note: [o.note, ...extra].filter(Boolean).join('\n').slice(0, 2000) }).where(eq(orders.id, o.orderId));
  }
}

