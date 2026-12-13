// SKUs of their own for every variant, before items are stocked at the Branditall warehouse (the SKU is the item's
// code in the WMS). Used by two scripts, so a person checks the list in between:
//
//   npm run wms:sku-propose   reads the catalogue and writes a CSV, one row per variant, with a proposed SKU:
//                             the current SKU when it is already unique and a valid WMS code, otherwise the product's
//                             style code (or ML-<product id> when it has none) plus a short code per option value,
//                             e.g. BC8085T-NAVY-L, BC8085T-BLA-XL. Empty columns for barcode and weight to fill in.
//   npm run wms:sku-apply     reads that CSV back (after the team checked and filled it). Dry run unless --apply:
//                             every change is checked first (valid code, unique across the whole catalogue, the
//                             variant unchanged since the export, not an item already linked in the WMS) and nothing
//                             is written while any row is wrong. Writes an undo CSV before applying.
//
// No 'server-only' imports: the scripts run outside Next.

import { sql } from 'drizzle-orm';
import { rowsOf } from '../../lib/db/result';
import { isWmsCode } from './config';

// ---- Proposal (pure) ----

export type CatalogueVariant = {
  variantId: number; stockItemId: number | null; productId: number; product: string; brand: string; status: string;
  variant: string; options: (string | null)[]; sku: string | null; barcode: string | null; grams: number; atWms: boolean;
};

export type Proposal = CatalogueVariant & { proposed: string; source: 'keep' | 'rule'; note: string };

export const skuKey = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** Shopify ids exported as SKUs (13+ digits) aren't style codes. */
const looksLikeId = (s: string) => /^\d{12,}$/.test(s);

/** A short code for one option value: sizes and short words stay (XL, 77R, NAVY), longer words shorten (Black → BLA). */
export function optionCode(value: string, longer = 0): string {
  const words = value.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  if (!words.length) return '';
  const compact = words.join('');
  if (compact.length <= 4 || /\d/.test(compact)) return compact.slice(0, 10);
  if (words.length === 1) return compact.slice(0, 3 + longer);
  return words.slice(0, 3).map((w) => w.slice(0, 2 + longer)).join('');
}

/** Codes for one option's values that tell them apart: longer where two would shorten alike (Green, Grey). */
export function optionCodes(values: string[]): Map<string, string> {
  const distinct = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
  for (let longer = 0; longer < 12; longer++) {
    const codes = new Map(distinct.map((v) => [v, optionCode(v, longer)]));
    if (new Set(codes.values()).size === distinct.length) return codes;
  }
  return new Map(distinct.map((v) => [v, optionCode(v, 12)]));
}

/** Makes any text a valid WMS code: letters, digits and . _ - / only, starting with a letter or digit, at most 64. */
export function toWmsCode(s: string): string {
  const code = s.toUpperCase().replace(/[^A-Z0-9._\-/]+/g, '-').replace(/-{2,}/g, '-').replace(/^[^A-Z0-9]+/, '').replace(/[-.]+$/, '');
  return code.slice(0, 64).replace(/[-.]+$/, '');
}

/**
 * Proposes a SKU for each variant. `catalogue` is every variant (to know which SKUs are taken); `scope` the ones to
 * propose for. A SKU is kept when it is a valid code used by no other variant; otherwise style code + option codes,
 * with -2, -3… when that is still taken.
 */
export function proposeSkus(catalogue: CatalogueVariant[], scope: CatalogueVariant[]): Proposal[] {
  const count = new Map<string, number>();
  for (const v of catalogue) if (skuKey(v.sku)) count.set(skuKey(v.sku), (count.get(skuKey(v.sku)) ?? 0) + 1);
  const keeps = (v: CatalogueVariant) => !!v.sku && isWmsCode(v.sku.trim()) && !looksLikeId(v.sku.trim()) && count.get(skuKey(v.sku)) === 1;
  // Taken: every SKU that stays. Everything outside the scope keeps its SKU (so a code used there is still taken);
  // inside it, only the ones kept. Proposals are added as they are made.
  const inScope = new Set(scope.map((v) => v.variantId));
  const taken = new Set(catalogue.filter((v) => skuKey(v.sku) && (!inScope.has(v.variantId) || keeps(v))).map((v) => skuKey(v.sku)));
  const byProduct = new Map<number, CatalogueVariant[]>();
  for (const v of scope) byProduct.set(v.productId, [...(byProduct.get(v.productId) ?? []), v]);

  const out: Proposal[] = [];
  for (const [productId, vs] of byProduct) {
    // The product's style code: its most used valid SKU that isn't a Shopify id
    const styles = new Map<string, number>();
    for (const v of vs) {
      const s = v.sku?.trim() ?? '';
      if (s && isWmsCode(s) && !looksLikeId(s)) styles.set(s, (styles.get(s) ?? 0) + 1);
    }
    const style = [...styles].sort((a, b) => b[1] - a[1])[0]?.[0];
    const base = toWmsCode(style ?? `ML-${productId}`);
    // Option positions whose value differs between the product's variants are the ones that tell them apart
    const varying = [0, 1, 2].filter((i) => new Set(vs.map((v) => (v.options[i] ?? '').trim())).size > 1);
    const positions = varying.length ? varying : [0, 1, 2];
    const codes = new Map(positions.map((i) => [i, optionCodes(vs.map((v) => v.options[i] ?? ''))]));
    for (const v of vs) {
      if (keeps(v)) {
        out.push({ ...v, proposed: v.sku!.trim(), source: 'keep', note: '' });
        continue;
      }
      const parts = positions.map((i) => (v.options[i] ?? '').trim()).map((o, k) => (o && o !== 'Default Title' ? codes.get(positions[k])!.get(o) ?? '' : '')).filter(Boolean);
      const wanted = toWmsCode([base, ...parts].join('-')) || toWmsCode(`ML-${productId}-${v.variantId}`);
      let code = wanted;
      for (let n = 2; taken.has(skuKey(code)); n++) code = toWmsCode(`${wanted.slice(0, 60)}-${n}`);
      taken.add(skuKey(code));
      const why = !v.sku?.trim() ? 'No SKU' : !isWmsCode(v.sku.trim()) ? 'Not a valid WMS code' : looksLikeId(v.sku.trim()) && (count.get(skuKey(v.sku)) ?? 0) === 1 ? 'Shopify id, not a code' : `Shared by ${count.get(skuKey(v.sku))} variants`;
      out.push({ ...v, proposed: code, source: 'rule', note: code === wanted ? why : `${why}; ${wanted} was taken (often the same style code on another product): check, or choose another code` });
    }
  }
  return out;
}

// ---- CSV ----

export const PROPOSAL_HEADER = ['Variant ID', 'Stock item ID', 'Product', 'Brand', 'Variant', 'Product status', 'At warehouse', 'Current SKU', 'Proposed SKU', 'Source', 'Barcode', 'Weight (g)', 'Note'] as const;

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return '﻿' + rows.map((r) => r.map((c) => { const s = c == null ? '' : String(c); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';
}

export const proposalRow = (p: Proposal) => [p.variantId, p.stockItemId, p.product, p.brand, p.variant, p.status, p.atWms ? 'yes' : '', p.sku ?? '', p.proposed, p.source, p.barcode ?? '', p.grams || '', p.note];

/** RFC 4180 CSV (quotes, doubled quotes, newlines in quotes, CRLF or LF, a BOM) to rows. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// ---- Catalogue (database) ----

type Db = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

export async function readCatalogue(db: Db): Promise<CatalogueVariant[]> {
  return rowsOf<{ variant_id: string; stock_item_id: string | null; product_id: string; product: string; brand: string; status: string; variant: string; option1: string | null; option2: string | null; option3: string | null; sku: string | null; barcode: string | null; grams: number; at_wms: boolean }>(await db.execute(sql`
    select cast(v.id as text) as variant_id, cast(si.id as text) as stock_item_id, cast(p.id as text) as product_id, p.title as product, p.vendor as brand,
           p.status, v.title as variant, v.option1, v.option2, v.option3, v.sku, v.barcode, v.grams,
           exists (select 1 from supplier_items x join suppliers s on s.id = x.supplier_id where x.stock_item_id = si.id and s.kind = 'wms') as at_wms
    from variants v join products p on p.id = v.product_id left join stock_items si on si.variant_id = v.id
    order by p.title, p.id, v.position`)).map((r) => ({
    variantId: Number(r.variant_id), stockItemId: r.stock_item_id == null ? null : Number(r.stock_item_id), productId: Number(r.product_id), product: r.product, brand: r.brand,
    status: r.status, variant: r.variant, options: [r.option1, r.option2, r.option3], sku: r.sku, barcode: r.barcode, grams: Number(r.grams ?? 0), atWms: !!r.at_wms,
  }));
}

// ---- Apply ----

// null = clear the field (only an undo file does that)
export type SkuChange = { variantId: number; sku?: string | null; barcode?: string | null; grams?: number };
export type CheckedChanges = { changes: (SkuChange & { product: string; variant: string; old: { sku: string | null; barcode: string | null; grams: number } })[]; errors: string[]; unchanged: number; restore: boolean };

const col = (header: string[], name: string) => header.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());

/**
 * Checks a filled-in proposal CSV against the catalogue as it is now. Nothing is changed. Errors name the CSV line;
 * any error means the file must be fixed before it can be applied.
 */
export async function checkChanges(db: Db, csvText: string): Promise<CheckedChanges> {
  const [header, ...rows] = parseCsv(csvText);
  const errors: string[] = [];
  const at = { id: col(header ?? [], 'Variant ID'), cur: col(header ?? [], 'Current SKU'), sku: col(header ?? [], 'Proposed SKU'), bc: col(header ?? [], 'Barcode'), g: col(header ?? [], 'Weight (g)') };
  // An undo file (column "Restore") puts the old values back exactly, empty and shared SKUs included
  const restore = col(header ?? [], 'Restore') >= 0;
  if (!header || at.id < 0 || at.cur < 0 || at.sku < 0) return { changes: [], errors: ['The file needs the columns Variant ID, Current SKU and Proposed SKU (as written by wms:sku-propose).'], unchanged: 0, restore };

  const catalogue = await readCatalogue(db);
  const byId = new Map(catalogue.map((v) => [v.variantId, v]));
  const linked = new Map(rowsOf<{ stock_item_id: string; code: string }>(await db.execute(sql`select cast(stock_item_id as text) as stock_item_id, wms_sku_code as code from wms_sku_links where status = 'linked'`)).map((r) => [Number(r.stock_item_id), r.code]));

  const changes: CheckedChanges['changes'] = [];
  const seen = new Set<number>();
  let unchanged = 0;
  rows.forEach((r, i) => {
    const line = i + 2;
    const id = Number(r[at.id]);
    const v = byId.get(id);
    if (!Number.isInteger(id) || !v) return void errors.push(`Line ${line}: variant ${r[at.id] || '(empty)'} isn’t in the catalogue.`);
    if (seen.has(id)) return void errors.push(`Line ${line}: variant ${id} is in the file twice.`);
    seen.add(id);
    const name = v.variant && v.variant !== 'Default Title' ? `${v.product} (${v.variant})` : v.product;
    if ((v.sku ?? '').trim() !== (r[at.cur] ?? '').trim()) return void errors.push(`Line ${line}: the SKU of ${name} changed since the export (now “${v.sku ?? ''}”). Export again.`);
    const change: SkuChange = { variantId: id };
    if (restore) {
      const sku = (r[at.sku] ?? '').trim(), barcode = at.bc >= 0 ? (r[at.bc] ?? '').trim() : (v.barcode ?? ''), grams = at.g >= 0 ? Number((r[at.g] ?? '').trim() || 0) : v.grams;
      if (sku !== (v.sku ?? '').trim()) change.sku = sku || null;
      if (barcode !== (v.barcode ?? '').trim()) change.barcode = barcode || null;
      if (Number.isInteger(grams) && grams !== v.grams) change.grams = grams;
      if (change.sku === undefined && change.barcode === undefined && change.grams === undefined) unchanged++;
      else changes.push({ ...change, product: v.product, variant: v.variant, old: { sku: v.sku, barcode: v.barcode, grams: v.grams } });
      return;
    }
    const sku = (r[at.sku] ?? '').trim();
    if (sku && sku !== (v.sku ?? '').trim()) {
      if (!isWmsCode(sku)) errors.push(`Line ${line}: “${sku}” for ${name} isn’t a valid code (letters, digits and . _ - / only, at most 64, starting with a letter or digit).`);
      else if (v.stockItemId && linked.has(v.stockItemId)) errors.push(`Line ${line}: ${name} is already linked in the warehouse as ${linked.get(v.stockItemId)}; its SKU can’t change.`);
      else change.sku = sku;
    }
    const barcode = at.bc >= 0 ? (r[at.bc] ?? '').trim() : '';
    if (barcode && barcode !== (v.barcode ?? '').trim()) {
      if (barcode.length > 64 || !/^[A-Za-z0-9\-.]+$/.test(barcode)) errors.push(`Line ${line}: barcode “${barcode}” for ${name} isn’t readable (letters and digits, at most 64).`);
      else change.barcode = barcode;
    }
    const grams = at.g >= 0 ? (r[at.g] ?? '').trim() : '';
    if (grams && Number(grams) !== v.grams) {
      const n = Number(grams);
      if (!Number.isInteger(n) || n < 0 || n > 1_000_000) errors.push(`Line ${line}: weight “${grams}” for ${name} must be whole grams.`);
      else change.grams = n;
    }
    if (change.sku === undefined && change.barcode === undefined && change.grams === undefined) unchanged++;
    else changes.push({ ...change, product: v.product, variant: v.variant, old: { sku: v.sku, barcode: v.barcode, grams: v.grams } });
  });

  if (restore) return { changes, errors: [...new Set(errors)], unchanged, restore };
  // Unique across the whole catalogue once every change is made (case and spaces ignored)
  const finalSku = new Map(catalogue.map((v) => [v.variantId, v.sku]));
  for (const c of changes) if (c.sku !== undefined) finalSku.set(c.variantId, c.sku);
  const users = new Map<string, number[]>();
  for (const [id, s] of finalSku) if (skuKey(s)) users.set(skuKey(s), [...(users.get(skuKey(s)) ?? []), id]);
  for (const c of changes) {
    if (c.sku === undefined) continue;
    const ids = users.get(skuKey(c.sku)) ?? [];
    if (ids.length > 1) errors.push(`SKU “${c.sku}” would be used by ${ids.length} variants (${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ', …' : ''}).`);
  }
  return { changes, errors: [...new Set(errors)], unchanged, restore };
}

/** The undo file: applying it puts back exactly the SKU, barcode and weight each changed variant had before. */
export function undoCsv(checked: CheckedChanges): string {
  const now = <T,>(v: T | undefined, old: T) => (v === undefined ? old : v);
  return toCsv([['Restore', 'Variant ID', 'Product', 'Variant', 'Current SKU', 'Proposed SKU', 'Barcode', 'Weight (g)'], ...checked.changes.map((c) => [
    'yes', c.variantId, c.product, c.variant, now(c.sku, c.old.sku) ?? '', c.old.sku ?? '', c.old.barcode ?? '', c.old.grams,
  ])]);
}

/** Writes checked changes. Call inside one transaction, after checkChanges found no errors. */
export async function applyChanges(db: Db, checked: CheckedChanges) {
  if (checked.errors.length) throw new Error('The file has errors; fix them first.');
  for (const c of checked.changes) {
    await db.execute(sql`update variants set
      sku = ${c.sku !== undefined ? c.sku : sql`sku`},
      barcode = ${c.barcode !== undefined ? c.barcode : sql`barcode`},
      grams = ${c.grams !== undefined ? c.grams : sql`grams`}
      where id = ${c.variantId}`);
  }
  return checked.changes.length;
}
