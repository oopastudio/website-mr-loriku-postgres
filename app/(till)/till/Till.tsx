'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Banknote, CheckCircle2, Camera, ChevronLeft, ChevronRight, CloudOff, Cloud, Delete, ImagePlus, Landmark, LogOut, Minus, PauseCircle, Plus, Printer, Search, ShieldCheck, Shirt, Smartphone, Trash2, X } from 'lucide-react';
import { get, pinMatches, set, wipe } from '@/lib/till/local';
import { shrinkSlipPhoto } from '@/lib/till/photo';
import { variantIdFromCode } from '@/lib/barcode';
import { NOTE_MAX, TEXT_MAX, type EmbJob, type EmbPrices } from '@/lib/embroidery-shared';
import { makeTr, type Tr } from '@/lib/i18n/tr-core';

// The till (spec section 6): PIN unlock, cash session, cart, discounts with approval, split tenders,
// receipts, offline queue. Everything it does is an operation queued locally and synced in order; the
// server applies each once. Works offline for up to the configured hours (default 24).

type Perm = 'allow' | 'approval' | 'limited' | 'deny';
type Perms = Record<string, Perm>;
type Item = [number, string, string, string, string, number, boolean, number]; // id, product, variant, sku, barcode, price, tracked, available
type StaffOff = { id: number; name: string; code: string; roles: string[]; permissions: Perms; pinOffline: { salt: string; iterations: number; hash: string } };
type Boot = {
  till: { id: number; code: string; short: string; name: string; locationCode: string; allowOversell: boolean; lastSaleSeq: number };
  settings: { taxPercent: number; tenders: string[]; offlineLimitHours: number; discountFreePercent: number; idleLockSeconds: number; discrepancyThreshold: number; receiptWidth: string; receiptFooter: string };
  items: Item[];
  staff: StaffOff[];
  session: { clientId: string; number: string; openedAt: string; floatCents: number; training: boolean } | null;
  serverTime: string;
  embroidery?: TillEmb;
};
type User = { id: number; name: string; permissions: Perms; token?: string };
type Line = { key: string; variantId: number | null; title: string; sku: string; unitPriceCents: number; listPriceCents: number | null; quantity: number; discountCents: number;
  /** Embroidery (Han, 9 Dec 2026): the spec on the item's line, the group reference on it and its service lines */
  embSpec?: EmbSpec; emb?: EmbRef; embParent?: string };
type Approval = { id?: number; number?: string; status: string; amountCents: number; lines?: string; approvedAmountCents?: number | null; note?: string | null; offline?: { approverStaffId: number; decidedAt: string; reason: string }; prev?: Approval; expiresAt?: string | null };
type Cart = { id: string; lines: Line[]; cartDiscountCents: number; customerName: string; customerPhone: string; approvals: Partial<Record<'discount' | 'custom_item', Approval>> };
type Pay = { method: 'cash' | 'bank_transfer' | 'wallet' | 'store_credit'; tender?: string; amountCents: number; tenderedCents?: number; reference?: string; confirmed?: boolean;
  /** Photo of the customer's bank slip or wallet screen (JPEG data URL), sent with the sale (Han, 9 Dec 2026) */
  photo?: string };
type Session = { id: string; number?: string; openedAt: string; floatCents: number; training: boolean };
type Op = { kind: string; id: string; [k: string]: unknown };
type Problem = { op: Op; error: string; code: string };
type Decided = { id: number; number: string; status: string; approvedAmountCents: number | null; decisionNote?: string | null; expiresAt?: string | null };
// A void request lives in the till (and its local store), so it survives the menu closing and is polled (QA loop 2026-12-03, L1 T-7)
type VoidAsk = { id: number; number: string; status: string; reason: string; error?: string };
type OpResult = { id: string; ok: boolean; code?: string; error?: string; result?: { number?: string; discrepancyCents?: number; expectedCents?: number; refundCents?: number } };
type CashAsk = { id: string; direction: 'in' | 'out'; amount: string; reason: string; note: string; approval?: { id: number; number: string; status: string; approvedAmountCents?: number | null } };
type Recent = { id: string; number: string; total: number; paid?: number; at: string; voided?: boolean; refused?: boolean; receipt?: Receipt }; // refused: the server didn't record it (QA loop 2026-12-03, TF3-3)
type Receipt = { number: string; at: string; staff: string; lines: Line[]; subtotal: number; discount: number; tax: number; total: number; payments: Pay[]; paid?: number; change: number; training: boolean; customer?: string; offline: boolean };

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
// An amount as typed: digits with up to two decimals, at most $1,000,000 (the server's limit per unit). Anything else
// (a minus sign, letters) is NaN, so the button stays off instead of quietly changing what was typed (QA loop 2026-12-03, L1 T-14)
const MAX_CENTS = 100_000_000;
const parseMoney = (s: string) => {
  const t = s.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d*(\.\d{0,2})?$/.test(t) || t === '.') return NaN;
  const c = Math.round(Number(t || 0) * 100);
  return c > MAX_CENTS ? NaN : c;
};
const badMoney = (s: string) => s.trim() !== '' && Number.isNaN(parseMoney(s));
const uuid = () => crypto.randomUUID();
// The till's clock against the server's, from the server time sent with each bootstrap and sync. Work is dated by the
// server's clock, so a till whose clock is fast or slow doesn't take money for a sale the server then refuses
// (QA loop 2026-12-03, TF3-1)
let skewMs = 0;
const serverNow = () => Date.now() + skewMs;
const stamp = () => new Date(serverNow()).toISOString();
const SKEW_WARN_MS = 5 * 60_000;
// The staff token from an online PIN unlock ({staffId}.{expiresAtMs}.{signature}): online work carries it (29 Nov test, R2-H7)
const tokenLive = (u?: User | null) => !!u?.token && Number(u.token.split('.')[1]) > serverNow() + 60_000;
const newCashAsk = (): CashAsk => ({ id: uuid(), direction: 'in', amount: '', reason: '', note: '' });
// What a discount approval was given for: the items, quantities and prices. Swapping the goods afterwards drops it
// (QA loop 2026-12-03, TF2-5)
const linesKey = (lines: Line[]) => lines.map((l) => `${l.variantId ?? `c:${l.title.trim()}`}x${l.quantity}@${l.unitPriceCents}`).sort().join('|');
// A phone worth calling has at least six digits; a name is more than spaces (QA loop 2026-12-03, TF2-11)
// ...and a name has two letters, a phone isn't one digit repeated (QA loop 2026-12-03, TF3-7). Same rules as the server.
const hasPhoneDigits = (p: string) => { const d = p.replace(/\D/g, ''); return d.length >= 6 && !/^(\d)\1*$/.test(d); };
const hasName = (n: string) => (n.match(/\p{L}/gu)?.length ?? 0) >= 2;
const hasCustomerOf = (c: Cart) => hasName(c.customerName) || hasPhoneDigits(c.customerPhone);
// A transfer reference needs at least four letters or digits (QA loop 2026-12-03, TF3-2)
const realRef = (r?: string) => ((r ?? '').match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 4;
// A transfer with no reference isn't money in yet (QA loop 2026-12-03, TF2-1, TF2-6)
// A mobile wallet payment with no real reference waits too, as on the server (QA loop 2026-12-03, B5-5)
// ... and one the cashier hasn't confirmed as arrived in the shop's account (Han, 3 Dec 2026)
const awaitingPay = (p: Pay) => (p.method === 'bank_transfer' || p.method === 'wallet') && (!realRef(p.reference) || !p.confirmed);
const receivedOf = (pays: Pay[]) => pays.filter((p) => !awaitingPay(p)).reduce((n, p) => n + p.amountCents, 0);
const newCart = (): Cart => ({ id: uuid(), lines: [], cartDiscountCents: 0, customerName: '', customerPhone: '', approvals: {} });
const DISCOUNT_REASONS = ['Loyal customer', 'Bulk purchase', 'Damaged packaging', 'Price match', 'Staff purchase', 'Other'];
const CUSTOM_REASONS = ['Item not in system', 'Special price agreed', 'Price error on label', 'Other'];
const CASH_REASONS = ['Change float top-up', 'Banking', 'Petty cash purchase', 'Other'];
const VOID_REASONS = ['Wrong items', 'Customer changed mind', 'Payment problem', 'Duplicate sale'];
// Plain names for queued work and a 24-hour clock (QA loop 2026-12-03, TF2-12)
const KIND_LABEL: Record<string, string> = { sale: 'Sale', open_session: 'Open session', close_session: 'Close session', cash_move: 'Cash in or out', void: 'Void' };
const clock = (t: number | string) => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dili', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const TENDER_LABEL: Record<string, string> = { cash: 'Cash', bank_transfer: 'Bank transfer', store_credit: 'Store credit', wallet: 'Mobile wallet' };

// Till text, English only
const TR = makeTr();
const TrContext = createContext<Tr>(TR);
const useTr = () => useContext(TrContext);

// ---- Embroidery on a store item (Han, 9 Dec 2026) ----
// The cashier adds embroidery to a cart line of an item that can be embroidered. The spec lives on that line; the
// service lines (stitching per item and spot, a one-off logo setup, text per item) are made from it, at the website's
// prices, and rebuilt whenever the item's quantity changes. They travel with the same group reference as a website
// cart, so the server checks them the same way and opens one customisation job.
type TillEmb = { prices: EmbPrices; positions: string[]; variantIds: number[] } | null;
/** A logo saved on the customer's account: `owner` is the phone, email or code it was found with */
type SavedPick = { id: number; name: string; setUp: boolean; owner: string; ownerLabel: string };
type EmbSpec = { logo: { size: number; positions: string[]; saved?: SavedPick } | null; texts: { text: string; size: number; position: string }[]; note: string };
type EmbRef = { group: string; job?: string; logo?: number; text?: number };

/** The service lines for one embroidered line, and the job the server reads, from its spec. */
function embChildren(parent: Line, spec: EmbSpec, prices: EmbPrices): { job: string; lines: Line[] } {
  const count = parent.quantity;
  const job: EmbJob = {
    own: false, items: `${parent.title} × ${count}`, count,
    // The logo comes later: the customer emails it or brings it, and staff attach it on the job
    // A saved logo takes its file from the customer's account; a set-up one pays no setup fee (Han, 9 Dec 2026)
    logos: spec.logo ? [spec.logo.saved ? { source: 'saved', file: null, saved: spec.logo.saved.id, size: spec.logo.size, positions: spec.logo.positions } : { source: 'email', file: null, size: spec.logo.size, positions: spec.logo.positions }] : [],
    texts: spec.texts.map((t) => ({ text: t.text, names: [], size: t.size, position: t.position })),
    note: spec.note,
  };
  const line = (variantId: number, title: string, quantity: number, price: number, ref: Omit<EmbRef, 'group'>): Line => ({
    key: `${parent.key}:${title}`, variantId, title, sku: 'EMBROIDERY', unitPriceCents: price, listPriceCents: price, quantity, discountCents: 0, embParent: parent.key, emb: { group: parent.key, ...ref },
  });
  const out: Line[] = [];
  if (spec.logo) {
    const size = prices.logo.find((s) => s.id === spec.logo!.size);
    if (size) {
      out.push(line(size.id, `Embroidery – logo${spec.logo.saved ? ` “${spec.logo.saved.name}”` : ''} · ${spec.logo.positions.join(', ')} · ${size.label}`, count * spec.logo.positions.length, size.price, { logo: 0 }));
      const setup = spec.logo.saved?.setUp ? null : prices.setup[size.id];
      if (setup) out.push(line(setup.id, `Embroidery – logo setup · one-off, ${size.label.toLowerCase()}`, 1, setup.price, { logo: 0 }));
    }
  }
  spec.texts.forEach((t, i) => {
    const size = prices.text.find((s) => s.id === t.size);
    if (size) out.push(line(size.id, `Embroidery – text · “${t.text}”, ${t.position} · ${size.label}`, count, size.price, { text: i }));
  });
  return { job: JSON.stringify(job), lines: out };
}

/** Puts every embroidered line's service lines right after it, rebuilt from its spec and quantity. */
function syncEmb(lines: Line[], emb: TillEmb): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    if (l.embParent) continue;
    if (!l.embSpec || !emb) { out.push(l.emb ? { ...l, emb: undefined, embSpec: undefined } : l); continue; }
    const { job, lines: kids } = embChildren(l, l.embSpec, emb.prices);
    out.push({ ...l, emb: { group: l.key, job } }, ...kids);
  }
  return out;
}

const embCost = (spec: EmbSpec, count: number, prices: EmbPrices) => {
  const kids = embChildren({ key: 'x', variantId: 0, title: '', sku: '', unitPriceCents: 0, listPriceCents: 0, quantity: count, discountCents: 0 }, spec, prices).lines;
  return { setup: kids.filter((k) => k.title.includes('setup')).reduce((n, k) => n + k.unitPriceCents, 0), total: kids.reduce((n, k) => n + k.quantity * k.unitPriceCents, 0) };
};

function totals(cart: Cart, taxPercent: number) {
  const subtotal = cart.lines.reduce((n, l) => n + l.unitPriceCents * l.quantity, 0);
  const discount = cart.lines.reduce((n, l) => n + l.discountCents, 0) + cart.cartDiscountCents;
  const tax = Math.round(((subtotal - discount) * taxPercent) / 100);
  const overrideCents = cart.lines.reduce((n, l) => n + (l.variantId == null ? l.unitPriceCents * l.quantity : l.listPriceCents != null && l.unitPriceCents !== l.listPriceCents ? Math.abs(l.listPriceCents - l.unitPriceCents) * l.quantity : 0), 0);
  const hasOverride = cart.lines.some((l) => l.variantId == null || (l.listPriceCents != null && l.unitPriceCents !== l.listPriceCents));
  return { subtotal, discount, tax, total: subtotal - discount + tax, overrideCents, hasOverride };
}

async function api(path: string, deviceKey: string, init: RequestInit = {}) {
  const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', 'X-Device-Key': deviceKey, ...(init.headers ?? {}) }, cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && body?.wipe) {
    await wipe();
    location.reload();
  }
  return { ok: res.ok, status: res.status, body };
}

export function Till() {
  const [deviceKey, setDeviceKey] = useState<string | null>(null);
  const [boot, setBoot] = useState<Boot | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [queue, setQueue] = useState<Op[]>([]);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [seq, setSeq] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<number>(0);
  const [online, setOnline] = useState(true);
  const [cart, setCart] = useState<Cart>(newCart);
  const [parked, setParked] = useState<Cart[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [cashAsk, setCashAsk] = useState<CashAsk>(newCashAsk); // kept when the popup closes (29 Nov test, M6)
  const [lockNotice, setLockNotice] = useState<{ opId?: string; text: string } | null>(null);
  const [modal, setModal] = useState<null | 'pay' | 'approval' | 'cash' | 'close' | 'menu' | 'custom' | 'receipt'>(null);
  const [amountEdit, setAmountEdit] = useState<null | { title: string; cents: number; apply: (cents: number) => void }>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [reprint, setReprint] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  // The session being closed while the close waits to sync: a refused close puts it back (QA loop 2026-12-03, L1 T-3)
  const [closing, setClosing] = useState<Session | null>(null);
  const [voidAsks, setVoidAsks] = useState<Record<string, VoidAsk>>({});
  const [otherTab, setOtherTab] = useState(false);
  const [skew, setSkew] = useState(0); // (QA loop 2026-12-03, TF3-1)
  // This tab holds the one-tab lock: only then is the saved till state read, so a tab that waited reads what the
  // other tab saved last (sale counter, cart, queue, session), and its timers and saves don't run meanwhile
  // (QA loop 2026-12-03, TF2-2)
  const [owner, setOwner] = useState(false);
  const lastActivity = useRef(Date.now());
  const syncing = useRef(false);
  const queueRef = useRef<Op[]>([]);
  const closingRef = useRef<Session | null>(null);
  queueRef.current = queue;
  closingRef.current = closing;
  const tr = TR;

  const flash = useCallback((m: string, ms = 3500) => { setToast(m); setTimeout(() => setToast((cur) => (cur === m ? null : cur)), ms); }, []);
  // The server's time against this till's, half the round trip taken off; the last one is kept for offline work
  // (QA loop 2026-12-03, TF3-1)
  const learnClock = useCallback((serverTime: unknown, sentAt: number) => {
    const srv = typeof serverTime === 'string' ? Date.parse(serverTime) : NaN;
    if (Number.isNaN(srv)) return;
    const now = Date.now();
    skewMs = Math.round(srv - (sentAt + now) / 2);
    setSkew(skewMs);
    void set('clockSkew', skewMs);
  }, []);

  // ---- Load local state ----
  useEffect(() => {
    if (!owner) return;
    (async () => {
      let key: string | null = null;
      try { key = localStorage.getItem('till-device-key'); } catch {}
      setDeviceKey(key);
      const [b, q, p, s, n, ls, r, pk, c, ca, cl, va, sk] = await Promise.all([get<Boot>('boot'), get<Op[]>('queue'), get<Problem[]>('problems'), get<Session | null>('session'), get<number>('seq'), get<number>('lastSyncAt'), get<Recent[]>('recent'), get<Cart[]>('parked'), get<Cart>('cart'), get<CashAsk>('cashAsk'), get<Session | null>('closing'), get<Record<string, VoidAsk>>('voidAsks'), get<number>('clockSkew')]);
      if (b) setBoot(b);
      if (typeof sk === 'number') { skewMs = sk; setSkew(sk); }
      setQueue(q ?? []); setProblems(p ?? []); setSession(s ?? null); setSeq(n ?? 0); setLastSyncAt(ls ?? 0); setRecent(r ?? []); setParked(pk ?? []); if (c) setCart(c); if (ca) setCashAsk(ca); setClosing(cl ?? null); setVoidAsks(va ?? {});
      setOnline(navigator.onLine);
      setReady(true);
    })();
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    addEventListener('online', on);
    addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, [owner]);

  useEffect(() => { if (ready) void set('queue', queue); }, [queue, ready]);
  useEffect(() => { if (ready) void set('problems', problems); }, [problems, ready]);
  useEffect(() => { if (ready) void set('session', session); }, [session, ready]);
  useEffect(() => { if (ready) void set('seq', seq); }, [seq, ready]);
  useEffect(() => { if (ready) void set('recent', recent.slice(0, 30)); }, [recent, ready]);
  useEffect(() => { if (ready) void set('parked', parked); }, [parked, ready]);
  useEffect(() => { if (ready) void set('cart', cart); }, [cart, ready]); // a reload or crash keeps the sale in progress
  useEffect(() => { if (ready) void set('cashAsk', cashAsk); }, [cashAsk, ready]);
  useEffect(() => { if (ready) void set('closing', closing); }, [closing, ready]);
  useEffect(() => { if (ready) void set('voidAsks', voidAsks); }, [voidAsks, ready]);

  // One till screen per browser: two tabs kept their own sale counter and shared the saved cart, so both printed the
  // same sale number and the second sale was refused (QA loop 2026-12-03, L1 T-2). The first tab holds a lock; another
  // tab waits, says so, and takes over when the first one closes.
  useEffect(() => {
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (!locks?.request) { setOwner(true); return; }
    let got = false;
    let release = () => {};
    const held = new Promise<void>((res) => { release = res; });
    const ac = new AbortController();
    const timer = setTimeout(() => { if (!got) setOtherTab(true); }, 1000);
    locks.request('mrloriku-till', { signal: ac.signal }, async () => { got = true; clearTimeout(timer); setOtherTab(false); setOwner(true); await held; }).catch(() => undefined);
    return () => { clearTimeout(timer); ac.abort(); release(); };
  }, []);

  // ---- Bootstrap and sync ----
  const refresh = useCallback(async () => {
    if (!deviceKey) return;
    try {
      const sentAt = Date.now();
      const r = await api('/api/v1/till/bootstrap', deviceKey);
      if (!r.ok) return;
      const b = r.body as Boot;
      learnClock(b.serverTime, sentAt);
      setBoot(b);
      await set('boot', b);
      setSeq((s) => Math.max(s, b.till.lastSaleSeq));
      // Adopt the server's open session if this device lost its own (reinstall), or if this device's session isn't on the
      // server and isn't waiting to be sent (an open the server refused), so sales don't go into a session the server
      // doesn't have; and pick up the session number (QA loop 2026-12-03, L1 T-3, T-17)
      const srv: Session | null = b.session ? { id: b.session.clientId, number: b.session.number, openedAt: b.session.openedAt, floatCents: b.session.floatCents, training: b.session.training } : null;
      const q = queueRef.current;
      setSession((s) => {
        if (!s) return srv && !q.some((o) => o.kind === 'close_session' && o.sessionId === srv.id) ? srv : null;
        if (srv && s.id === srv.id) return s.number === srv.number ? s : { ...s, number: srv.number };
        if (srv && srv.training === s.training && !q.some((o) => o.kind === 'open_session' && o.id === s.id)) return srv;
        return s;
      });
      setOnline(true);
    } catch { setOnline(false); }
  }, [deviceKey, learnClock]);

  useEffect(() => { void refresh(); const t = setInterval(refresh, 10 * 60_000); return () => clearInterval(t); }, [refresh]);

  // The close result, saying over or short (QA loop 2026-12-03, L1 T-19)
  const closedText = useCallback((x: { discrepancyCents?: number; expectedCents?: number }) => {
    const d = x.discrepancyCents ?? 0;
    const expected = money(x.expectedCents ?? 0);
    return d === 0 ? tr('Session closed. Expected {expected}, count matches.', { expected })
      : d > 0 ? tr('Session closed. Expected {expected}, {difference} over.', { expected, difference: money(d) })
      : tr('Session closed. Expected {expected}, {difference} short.', { expected, difference: money(-d) });
  }, [tr]);

  /**
   * Sends the queue in order. With `extra`, sends it after the queue and returns its result (null when the server
   * couldn't be reached): opening and closing a session and voids wait for the server's answer while online, so
   * the till never carries on as if the server agreed when it didn't (QA loop 2026-12-03, L1 T-3, T-13).
   */
  const runSync = useCallback(async (extra?: Op): Promise<OpResult | null> => {
    if (!deviceKey) return null;
    for (let i = 0; syncing.current && i < 80; i++) await new Promise((r) => setTimeout(r, 100));
    if (syncing.current) return null;
    let queued = queueRef.current.slice(0, extra ? 500 : 100);
    // Slip photos make sales heavy: send at most about 4 MB at a time, and at least one op (Han, 9 Dec 2026)
    if (!extra) { let bytes = 0; const cut = queued.findIndex((o, i) => (bytes += JSON.stringify(o).length) > 4_000_000 && i > 0); if (cut > 0) queued = queued.slice(0, cut); }
    if (extra && queued.length < queueRef.current.length) return null;
    const batch = extra ? [...queued, extra] : queued;
    if (!batch.length) return null;
    syncing.current = true;
    try {
      const sentAt = Date.now();
      const r = await api('/api/v1/till/sync', deviceKey, { method: 'POST', body: JSON.stringify({ ops: batch }) });
      if (!r.ok) { setOnline(r.status < 500 ? true : false); return null; }
      learnClock(r.body.serverTime, sentAt);
      const all = (r.body.results ?? []) as OpResult[];
      const results = all.filter((x) => x.id !== extra?.id);
      const done = new Set(results.filter((x) => x.ok || x.code !== 'error').map((x) => x.id));
      const newProblems = results.filter((x) => !x.ok && x.code !== 'error').map((x) => ({ op: batch.find((o) => o.id === x.id)!, error: x.error ?? 'Rejected', code: x.code ?? 'rejected' }));
      for (const x of results) {
        const op = batch.find((o) => o.id === x.id);
        // The close result also shows on the lock screen, which the till goes to on closing (29 Nov test, R2-L8)
        if (op?.kind === 'close_session') {
          const c = closingRef.current;
          if (x.ok && x.result) {
            const m = closedText(x.result);
            flash(m, 8000);
            setLockNotice((n) => (n?.opId === x.id ? { text: m } : n));
            if (c?.id === op.sessionId) setClosing(null);
          } else if (!x.ok && x.code !== 'error') {
            const err = tr.msg(x.error ?? 'Rejected');
            setLockNotice((n) => (n?.opId === x.id ? { text: tr('The session didn’t close: {error}', { error: err }) } : n));
            // Also said on the selling screen the till goes back to (QA loop 2026-12-03, TF3-5)
            flash(tr('The session didn’t close: {error}', { error: err }), 12000);
            // The server still has it open: back to it, to count again or add the note (QA loop 2026-12-03, L1 T-3)
            if (c?.id === op.sessionId) { setSession((s) => s ?? c); setClosing(null); }
            // ...or, if the till moved on meanwhile (a training session), picks it up from the server later (QA loop 2026-12-03, TF3-4)
            else void refresh();
          }
        } else if (op?.kind === 'open_session') {
          // The number shows once the server gives it; a refused open is dropped and the server's session adopted
          if (x.ok) setSession((s) => (s?.id === op.id ? { ...s, number: x.result?.number ?? s.number } : s));
          else if (x.code !== 'error') { setSession((s) => (s?.id === op.id ? null : s)); void refresh(); }
        }
      }
      queueRef.current = queueRef.current.filter((o) => !done.has(o.id));
      setQueue((q) => q.filter((o) => !done.has(o.id)));
      // A refused sale says so at once, not only in the badge, and shows as refused in Recent sales so nobody voids
      // it (QA loop 2026-12-03, TF3-1, TF3-3)
      const refusedSales = newProblems.filter((p) => p.op.kind === 'sale');
      if (refusedSales.length) {
        const ids = new Set(refusedSales.map((p) => p.op.id));
        setRecent((rs) => rs.map((y) => (ids.has(y.id) ? { ...y, refused: true } : y)));
        const p = refusedSales[0];
        flash(tr('Sale {number} wasn’t recorded: {error} Keep its money aside and tell a Manager. It’s under Menu › Need attention.', { number: String(p.op.number ?? ''), error: tr.msg(p.error) }), 15000);
      }
      // A close that went through clears an earlier refused close of the same session (QA loop 2026-12-03, TF3-5)
      const closedIds = new Set(all.filter((x) => x.ok).map((x) => batch.find((o) => o.id === x.id)).filter((o) => o?.kind === 'close_session').map((o) => String(o!.sessionId)));
      if (newProblems.length || closedIds.size) setProblems((p) => [...p.filter((x) => !(x.op.kind === 'close_session' && closedIds.has(String(x.op.sessionId)))), ...newProblems]);
      const now = Date.now();
      setLastSyncAt(now);
      await set('lastSyncAt', now);
      setOnline(true);
      return extra ? all.find((x) => x.id === extra.id) ?? null : null;
    } catch {
      setOnline(false);
      return null;
    } finally {
      syncing.current = false;
    }
  }, [deviceKey, tr, flash, closedText, refresh, learnClock]);
  const sync = useCallback(() => { if (queueRef.current.length) void runSync(); }, [runSync]);

  useEffect(() => { const t = setInterval(sync, 4000); return () => clearInterval(t); }, [sync]);
  useEffect(() => { if (!queue.length && deviceKey) { const t = setInterval(async () => { try { const r = await fetch('/api/v1/till/bootstrap', { method: 'HEAD' }); setOnline(r.status < 500); } catch { setOnline(false); } }, 15000); return () => clearInterval(t); } }, [queue.length, deviceKey]);

  // Idle lock (spec section 4: after 2 minutes idle)
  useEffect(() => {
    const bump = () => (lastActivity.current = Date.now());
    addEventListener('pointerdown', bump);
    addEventListener('keydown', bump);
    // Also locks when the staff token from the online unlock runs out, so the next PIN gets a fresh one
    const t = setInterval(() => { if (user && boot && (Date.now() - lastActivity.current > boot.settings.idleLockSeconds * 1000 || (user.token && !tokenLive(user))) && modal !== 'pay') setUser(null); }, 5000);
    return () => { removeEventListener('pointerdown', bump); removeEventListener('keydown', bump); clearInterval(t); };
  }, [user, boot, modal]);

  // Tell the cashier when a pending request is decided, wherever it was asked from: the cart, a parked sale or
  // cash in/out, popup open or not (29 Nov test, M6)
  const pendingIds = [...[cart, ...parked].flatMap((c) => Object.values(c.approvals).map((a) => (a?.status === 'pending' ? a.id : undefined))), cashAsk.approval?.status === 'pending' ? cashAsk.approval.id : undefined, ...Object.values(voidAsks).map((v) => (v.status === 'pending' ? v.id : undefined))]
    .filter((x): x is number => typeof x === 'number').sort((a, b) => a - b).join(',');
  useEffect(() => {
    if (!deviceKey || !online || !pendingIds) return;
    const t = setInterval(async () => {
      const r = await api(`/api/v1/till/approvals?ids=${pendingIds}`, deviceKey).catch(() => null);
      const decided = ((r?.body?.approvals ?? []) as Decided[]).filter((a) => a.status !== 'pending');
      if (!decided.length) return;
      const by = new Map(decided.map((a) => [a.id, a]));
      const upd = (c: Cart): Cart => {
        let changed = false;
        const approvals = { ...c.approvals };
        for (const k of Object.keys(approvals) as ('discount' | 'custom_item')[]) {
          const a = approvals[k];
          const d = a?.id ? by.get(a.id) : undefined;
          if (a && d) { approvals[k] = { ...a, status: d.status, approvedAmountCents: d.approvedAmountCents, note: d.decisionNote ?? null, expiresAt: d.expiresAt ?? null }; changed = true; }
        }
        return changed ? { ...c, approvals } : c;
      };
      setCart(upd);
      setParked((ps) => ps.map(upd));
      setCashAsk((c) => { const d = c.approval ? by.get(c.approval.id) : undefined; return d && c.approval ? { ...c, approval: { ...c.approval, status: d.status, approvedAmountCents: d.approvedAmountCents } } : c; });
      setVoidAsks((m) => { let changed = false; const out = { ...m }; for (const [k, v] of Object.entries(m)) { const d = by.get(v.id); if (d) { out[k] = { ...v, status: d.status }; changed = true; } } return changed ? out : m; });
      for (const d of decided) {
        flash(d.status === 'approved' ? tr('Request {number} approved.', { number: d.number })
          : d.status === 'approved_with_changes' ? tr('Request {number} approved for {amount}.', { number: d.number, amount: money(d.approvedAmountCents ?? 0) })
          : d.status === 'rejected' ? (d.decisionNote ? tr('Request {number} rejected: {note}', { number: d.number, note: d.decisionNote }) : tr('Request {number} rejected.', { number: d.number }))
          : tr('Request {number} can’t be used any more. Ask again.', { number: d.number }), 8000);
      }
    }, 4000);
    return () => clearInterval(t);
  }, [deviceKey, online, pendingIds, tr, flash]);

  const enqueue = (op: Op) => setQueue((q) => [...q, op]);
  // Online work carries the staff token; without one (offline unlock) the op goes as offline work, which the
  // server accepts and flags "staff unverified" (29 Nov test, R2-H7)
  const live = online && tokenLive(user);
  const signed = () => (live ? { staffToken: user!.token, offline: false } : { offline: true });
  const offlineTooLong = !!boot && !online && lastSyncAt > 0 && Date.now() - lastSyncAt > boot.settings.offlineLimitHours * 3600_000;
  const can = (p: string) => user?.permissions[p] ?? 'deny';

  // Embroidery on store items (Han, 9 Dec 2026)
  const embServices = useMemo(() => { const p = boot?.embroidery?.prices; return new Set(p ? [...p.logo, ...Object.values(p.setup), ...p.text].map((x) => x.id) : []); }, [boot?.embroidery]);
  const embroiderable = useMemo(() => new Set(boot?.embroidery?.variantIds ?? []), [boot?.embroidery]);
  const [embLine, setEmbLine] = useState<string | null>(null);
  if (otherTab && !ready) return <div className="till-center"><div className="till-card"><h1>{tr('The till is open in another tab')}</h1><p>{tr('Use the other tab or window. If you close it, this one takes over.')}</p></div></div>;
  if (!ready) return <div className="till-center">{tr('Loading…')}</div>;
  if (!deviceKey || !boot) return <TrContext.Provider value={tr}><Setup onDone={async (k) => { try { localStorage.setItem('till-device-key', k); } catch {} setDeviceKey(k); }} deviceKey={deviceKey} onRetry={refresh} /></TrContext.Provider>;
  if (!user) return <TrContext.Provider value={tr}><Lock boot={boot} online={online} deviceKey={deviceKey} notice={lockNotice?.text} onUnlock={(u) => { lastActivity.current = Date.now(); setLockNotice(null); setUser(u); }} /></TrContext.Provider>;

  // A clock more than 5 minutes off is said plainly: the till dates work by the server's clock, but the clock should
  // be put right (QA loop 2026-12-03, TF3-1)
  const skewWarning = Math.abs(skew) > SKEW_WARN_MS ? <div className="till-banner warn" role="alert">{tr('This till’s clock is {n} minutes {way}. Sales are dated by the server’s clock, but set the till’s date and time right, or call a Manager.', { n: Math.round(Math.abs(skew) / 60_000), way: skew > 0 ? tr('slow') : tr('fast') })}</div> : null;

  // ---- Session ----
  if (!session) {
    return (
      <TrContext.Provider value={tr}>
      <Shell boot={boot} user={user} online={online} queue={queue.length} problems={problems.length} onLock={() => setUser(null)}>
        {skewWarning}
        <OpenSession canOpen={can('cash.session.open_close') === 'allow'} canTrain={can('training_mode.use') === 'allow'} onOpen={async (floatCents, training) => {
          const s: Session = { id: uuid(), openedAt: stamp(), floatCents, training }; // (QA loop 2026-12-03, TF3-1)
          const op: Op = { kind: 'open_session', id: s.id, staffId: user.id, ...signed(), at: s.openedAt, floatCents, training };
          // Online, the session opens only once the server has it; a refusal says why and picks up the server's open
          // session. Offline it opens on the till and syncs later (QA loop 2026-12-03, L1 T-3, T-17)
          if (live) {
            const r = await runSync(op);
            if (r?.ok) { setSession({ ...s, number: r.result?.number }); return null; }
            if (r && r.code !== 'error') { const m = tr.msg(r.error ?? 'Rejected'); flash(m, 8000); void refresh(); return m; }
          }
          // Offline, a new session can't open while the last one's close hasn't reached the server: the server would
          // refuse the open and every sale in it (QA loop 2026-12-03, TF2-3). The message says what to do, and a
          // training session, which the server keeps apart, can still open (QA loop 2026-12-03, TF3-4)
          if (!training && queueRef.current.some((o) => o.kind === 'close_session')) {
            const m = tr('The last session’s close hasn’t reached the server yet, so a new session can’t open. Reconnect the till so it can send the close, or call a Manager. You can practise in training mode meanwhile.');
            flash(m, 8000);
            return m;
          }
          enqueue(op);
          setSession(s);
          return null;
        }} />
      </Shell>
      </TrContext.Provider>
    );
  }

  // ---- Selling ----
  const t = totals(cart, boot.settings.taxPercent);
  const freeLimit = Math.floor((t.subtotal * boot.settings.discountFreePercent) / 100);
  const needDiscount = t.discount > 0 && can('discount.apply') === 'approval' && t.discount > freeLimit && !session.training;
  const needCustom = t.hasOverride && can('sale.custom_item') === 'approval' && !session.training;
  // Good for this amount: an online approval up to what was approved, a Manager PIN approval up to what it was given for
  // (approvals now stay when the sale is edited, so lowering a price keeps them; QA loop 2026-12-03, L1 T-12)
  // An online approval stops covering a minute before it expires, so the till doesn't take money for a sale the server
  // would refuse as expired (QA loop 2026-12-03, L1 T-12)
  // A discount approval also has to be for these items at these prices (QA loop 2026-12-03, TF2-5)
  const cartLines = linesKey(cart.lines);
  const sameLines = (a: Approval | undefined, type: 'discount' | 'custom_item') => type !== 'discount' || a?.lines === cartLines;
  const covers = (a: Approval | undefined, amount: number, type: 'discount' | 'custom_item' = 'custom_item') => !!a && sameLines(a, type) && (a.offline ? a.amountCents >= amount : (a.status === 'approved' || a.status === 'approved_with_changes') && (a.approvedAmountCents ?? a.amountCents) >= amount && (!a.expiresAt || Date.parse(a.expiresAt) > serverNow() + 60_000));
  // The approval that covers this amount: the latest, or the one approved before asking for more (QA loop 2026-12-03, L1 T-12)
  const usable = (a: Approval | undefined, amount: number, type: 'discount' | 'custom_item') => (covers(a, amount, type) ? a : covers(a?.prev, amount, type) ? a!.prev : undefined);
  const okApproval = (a: Approval | undefined, amount: number, type: 'discount' | 'custom_item') => !!usable(a, amount, type);
  const blockedBy = [needDiscount && !okApproval(cart.approvals.discount, t.discount, 'discount') && 'discount', needCustom && !okApproval(cart.approvals.custom_item, t.overrideCents, 'custom_item') && 'custom_item'].filter(Boolean) as ('discount' | 'custom_item')[];
  const deniedDiscount = t.discount > 0 && can('discount.apply') === 'deny';
  // Online and without overselling, the till won't take money for stock it doesn't have: the server would refuse
  // the sale after the receipt (29 Nov round 2). Offline sales are still taken and flagged.
  const short = (() => {
    if (session.training || !live || boot.till.allowOversell) return [] as { title: string; n: number }[];
    const want = new Map<number, { qty: number; title: string }>();
    for (const l of cart.lines) if (l.variantId != null) { const w = want.get(l.variantId) ?? { qty: 0, title: l.title }; w.qty += l.quantity; want.set(l.variantId, w); }
    const out: { title: string; n: number }[] = [];
    for (const [v, w] of want) { const it = boot.items.find((i) => i[0] === v); if (it && it[6] && w.qty > it[7]) out.push({ title: w.title, n: Math.max(0, it[7]) }); }
    return out;
  })();

  const addItem = (it: Item) => {
    // Embroidery is added from the item it goes on, not scanned on its own (Han, 9 Dec 2026)
    if (embServices.has(it[0])) { flash(tr('Add embroidery from the item it goes on: tap Embroidery on the item in the sale.')); return; }
    addCartItem(it);
  };
  const addCartItem = (it: Item) => setCart((c) => {
    const existing = c.lines.find((l) => l.variantId === it[0] && l.unitPriceCents === it[5] && !l.embParent);
    if (existing) return { ...c, lines: syncEmb(c.lines.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l)), boot?.embroidery ?? null) };
    return { ...c, lines: [...c.lines, { key: uuid(), variantId: it[0], title: `${it[1]}${it[2] && it[2] !== 'Default Title' ? ` · ${it[2]}` : ''}`, sku: it[3], unitPriceCents: it[5], listPriceCents: it[5], quantity: 1, discountCents: 0 }] };
  });
  // Edits keep the approvals: each is checked against the amount the sale needs now (QA loop 2026-12-03, L1 T-12)
  const updateLine = (key: string, patch: Partial<Line>) => setCart((c) => ({ ...c, lines: syncEmb(c.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)).filter((l) => l.quantity > 0), boot?.embroidery ?? null) }));
  const embNeedsCustomer = cart.lines.some((l) => l.embSpec) && !hasCustomerOf(cart);

  const complete = (pays: Pay[]) => {
    const at = stamp(); // the server's time, not the till's clock (QA loop 2026-12-03, TF3-1)
    const next = Math.max(seq, boot.till.lastSaleSeq) + 1;
    const yy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili', year: 'numeric' }).format(new Date(at)).slice(2);
    const number = `${session.training ? 'TRN' : 'S'}-${boot.till.short}-${yy}-${String(next).padStart(6, '0')}`;
    const approvals = (Object.entries(cart.approvals) as ['discount' | 'custom_item', Approval][]).map(([type, a]) => [type, usable(a, type === 'discount' ? t.discount : t.overrideCents, type) ?? a] as ['discount' | 'custom_item', Approval]);
    enqueue({
      kind: 'sale', id: cart.id, number, sessionId: session.id, staffId: user.id, ...signed(), at,
      lines: cart.lines.map((l) => ({ variantId: l.variantId, title: l.title, quantity: l.quantity, unitPriceCents: l.unitPriceCents, discountCents: l.discountCents, ...(l.emb ? { embroidery: l.emb } : {}) })),
      ...(cart.lines.find((l) => l.embSpec?.logo?.saved) ? { logoOwner: cart.lines.find((l) => l.embSpec?.logo?.saved)!.embSpec!.logo!.saved!.owner } : {}),
      cartDiscountCents: cart.cartDiscountCents, customer: { name: cart.customerName.trim() || undefined, phone: cart.customerPhone.trim() || undefined }, payments: pays, training: session.training,
      approvals: approvals.filter(([, a]) => a.id && !a.offline).map(([type, a]) => ({ type, id: a.id })),
      offlineApprovals: approvals.filter(([, a]) => a.offline).map(([type, a]) => ({ type, ...a.offline })),
    });
    setSeq(next);
    const paid = pays.reduce((n, p) => n + p.amountCents, 0);
    const change = pays.reduce((n, p) => n + Math.max(0, (p.tenderedCents ?? p.amountCents) - p.amountCents), 0);
    const rc: Receipt = { number, at, staff: user.name, lines: cart.lines, subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total, payments: pays.map((p) => ({ ...p, photo: undefined })), paid, change, training: session.training, customer: cart.customerName.trim() || cart.customerPhone.trim() || undefined, offline: !live };
    setReceipt(rc);
    setReprint(false);
    // Recent sales show the sale's total and keep the receipt for a reprint (29 Nov test, R2-L8)
    setRecent((r) => [{ id: cart.id, number, total: t.total, paid, at, receipt: rc }, ...r]);
    // Local stock goes down too, so the next sale sees it
    setBoot((b) => b && { ...b, items: b.items.map((it) => { const l = cart.lines.find((x) => x.variantId === it[0]); return l ? ([...it.slice(0, 7), it[7] - l.quantity] as Item) : it; }) });
    setCart(newCart());
    setModal('receipt');
  };

  return (
    <TrContext.Provider value={tr}>
    <Shell boot={boot} user={user} online={online} queue={queue.length} problems={problems.length} session={session} onLock={() => setUser(null)} onMenu={() => setModal('menu')}>
      {skewWarning}
      {offlineTooLong && <div className="till-banner bad">{tr('This till has been offline longer than {n} hours. Reconnect before selling.', { n: boot.settings.offlineLimitHours })}</div>}
      {session.training && <div className="till-banner warn">{tr('Training mode: nothing here changes stock, cash or reports.')}</div>}
      {online && !live && <div className="till-banner warn">{tr('You signed in while offline. Lock the till and enter your PIN again to work online.')}</div>}
      <div className="till-main">
        <Catalogue items={boot.items} onAdd={addItem} onCustom={() => setModal('custom')} canCustom={can('sale.custom_item') !== 'deny'} />
        <section className="till-cart" aria-label={tr('Cart')}>
          <div className="till-cart-head">
            <b>{tr('Sale')}</b>
            <div className="till-row">
              {parked.length > 0 && <select aria-label={tr('Parked sales')} value="" onChange={(e) => { const p = parked.find((x) => x.id === e.target.value); if (p) { if (cart.lines.length) setParked((ps) => [...ps.filter((x) => x.id !== p.id), cart]); else setParked((ps) => ps.filter((x) => x.id !== p.id)); setCart(p); } }}>
                <option value="">{tr('Parked ({n})', { n: parked.length })}</option>
                {parked.map((p) => <option key={p.id} value={p.id}>{p.customerName || p.customerPhone || tr('Walk-in')} · {money(totals(p, boot.settings.taxPercent).total)}</option>)}
              </select>}
              <button className="till-icon" disabled={!cart.lines.length} onClick={() => { setParked((p) => [...p, cart]); setCart(newCart()); flash(tr('Sale parked.')); }} title={tr('Park this sale')}><PauseCircle size={20} /></button>
              <button className="till-icon" disabled={!cart.lines.length} onClick={() => setCart(newCart())} title={tr('Clear')}><Trash2 size={20} /></button>
            </div>
          </div>
          <div className="till-lines">
            {cart.lines.map((l) => l.embParent ? (
              // An embroidery service line: priced from the item's embroidery, changed from there (Han, 9 Dec 2026)
              <div className="till-line till-line-sub" key={l.key}>
                <div className="till-line-title">{l.title}</div>
                <div className="till-line-qty">× {l.quantity}</div>
                <span className="till-price">{money(l.unitPriceCents * l.quantity)}</span>
              </div>
            ) : (
              <div className={`till-line${l.embSpec ? ' has-emb' : ''}`} key={l.key}>
                {/* Every line the same height (Han, 9 Dec 2026): the name on one line, the SKU and the embroidery button on
                    the second, side by side */}
                <div className="till-line-title"><span className="till-line-name" title={l.title}>{l.title}</span>
                  <span className="till-line-meta"><small>{l.sku}{l.listPriceCents != null && l.unitPriceCents !== l.listPriceCents && <> · {tr('was {price}', { price: money(l.listPriceCents) })}</>}</small>
                    {l.variantId != null && embroiderable.has(l.variantId) && boot.embroidery && (
                      <button type="button" className="till-line-act" onClick={() => setEmbLine(l.key)}><Shirt size={14} aria-hidden /> {l.embSpec ? tr('Edit embroidery') : tr('Add embroidery')}</button>
                    )}
                  </span>
                </div>
                <div className="till-qty">
                  <button onClick={() => updateLine(l.key, { quantity: l.quantity - 1 })} aria-label={tr('One less')}><Minus size={16} /></button>
                  <span>{l.quantity}</span>
                  <button onClick={() => updateLine(l.key, { quantity: l.quantity + 1 })} aria-label={tr('One more')}><Plus size={16} /></button>
                </div>
                <button className="till-price" onClick={() => setAmountEdit({ title: tr('Price each: {item}', { item: l.title }), cents: l.unitPriceCents, apply: (c) => updateLine(l.key, { unitPriceCents: c }) })} title={tr('Change price')}>{money(l.unitPriceCents * l.quantity - l.discountCents)}</button>
              </div>
            ))}
            {!cart.lines.length && <p className="till-empty">{tr('Scan a barcode or search to add items.')}</p>}
          </div>
          <div className="till-cart-foot">
            <div className="till-fields">
              <input placeholder={tr('Customer name')} value={cart.customerName} onChange={(e) => setCart({ ...cart, customerName: e.target.value })} />
              <input placeholder={tr('Phone')} inputMode="tel" value={cart.customerPhone} onChange={(e) => setCart({ ...cart, customerPhone: e.target.value })} />
            </div>
            <div className="till-sum"><span>{tr('Subtotal')}</span><span>{money(t.subtotal)}</span></div>
            <div className="till-sum">
              <button className="till-link" disabled={!cart.lines.length || can('discount.apply') === 'deny'} onClick={() => setAmountEdit({ title: tr('Discount on the whole sale'), cents: cart.cartDiscountCents, apply: (c) => setCart((x) => ({ ...x, cartDiscountCents: Math.min(c, t.subtotal) })) })}>{tr('Discount')}</button>
              <span>{t.discount ? `−${money(t.discount)}` : '—'}</span>
            </div>
            {t.tax > 0 && <div className="till-sum"><span>{tr('Tax')}</span><span>{money(t.tax)}</span></div>}
            <div className="till-sum total"><span>{tr('Total')}</span><span>{money(t.total)}</span></div>
            {deniedDiscount && <p className="till-note bad">{tr('Your role can’t give discounts.')}</p>}
            {/* A custom item says so, not "price change" (QA loop 2026-12-03, L1 T-19) */}
            {blockedBy.length > 0 && <button className="till-btn warn" onClick={() => setModal('approval')}><ShieldCheck size={18} /> {cart.approvals[blockedBy[0]]?.status === 'pending' ? tr('Waiting for approval…') : blockedBy.length > 1 ? tr('Needs approval: discount and price change') : blockedBy[0] === 'discount' ? tr('Needs approval: discount') : cart.lines.some((l) => l.variantId == null) ? tr('Needs approval: custom item') : tr('Needs approval: price change')}</button>}
            {embNeedsCustomer && <p className="till-note bad">{tr('Embroidery needs the customer’s name or phone, so they can be told when it’s ready.')}</p>}
            {short.map((s) => <p key={s.title} className="till-note bad">{tr('{title}: only {n} in stock here.', { title: s.title, n: s.n })}</p>)}
            <button className="till-btn primary big" disabled={!cart.lines.length || blockedBy.length > 0 || deniedDiscount || offlineTooLong || t.total < 0 || short.length > 0 || embNeedsCustomer} onClick={() => setModal('pay')}>{tr('Pay {amount}', { amount: money(t.total) })}</button>
          </div>
        </section>
      </div>

      {embLine && boot.embroidery && (() => {
        const l = cart.lines.find((x) => x.key === embLine);
        return l ? <EmbroideryModal line={l} emb={boot.embroidery} deviceKey={deviceKey} online={live} lookup={cart.customerPhone || cart.customerName} onClose={() => setEmbLine(null)} onSave={(spec) => {
          setCart((c) => ({ ...c, lines: syncEmb(c.lines.map((x) => (x.key === embLine ? { ...x, embSpec: spec ?? undefined } : x)), boot.embroidery ?? null) }));
          setEmbLine(null);
          flash(spec ? tr('Embroidery added.') : tr('Embroidery removed.'));
        }} /> : null;
      })()}
      {modal === 'pay' && <PayModal hasCustomer={hasCustomerOf(cart)} total={t.total} tenders={boot.settings.tenders} online={live} onClose={() => setModal(null)} onPaid={complete} />}
      {modal === 'custom' && <CustomItem onClose={() => setModal(null)} onAdd={(title, cents) => { setCart((c) => ({ ...c, lines: [...c.lines, { key: uuid(), variantId: null, title, sku: 'CUSTOM', unitPriceCents: cents, listPriceCents: null, quantity: 1, discountCents: 0 }] })); setModal(null); }} />}
      {modal === 'approval' && <ApprovalModal key={blockedBy[0] ?? 'none'} sale={{ subtotal: t.subtotal, discount: t.discount, total: t.total }} deviceKey={deviceKey} online={live} staff={boot.staff} user={user} cart={cart} needs={blockedBy} amounts={{ discount: t.discount, custom_item: t.overrideCents }} session={session}
        onClose={() => setModal(null)} onUpdate={(type, a) => setCart((c) => {
          // Asking for more keeps the approval already given, so lowering the sale back to it still works (QA loop 2026-12-03, L1 T-12)
          const old = c.approvals[type];
          const given = (x?: Approval) => (x ? (x.offline ? x.amountCents : (x.approvedAmountCents ?? x.amountCents)) : 0);
          const keep = [old, old?.prev].filter((x): x is Approval => !!x && x.id !== a.id && covers(x, 0, type)).sort((x, y) => given(y) - given(x))[0];
          return { ...c, approvals: { ...c.approvals, [type]: { ...a, lines: a.lines ?? old?.lines, prev: keep && !a.offline ? { ...keep, prev: undefined } : undefined } } };
        })} />}
      {modal === 'receipt' && receipt && <ReceiptView r={receipt} boot={boot} reprint={reprint} onClose={() => setModal(null)} />}
      {modal === 'menu' && <Menu boot={boot} user={user} online={online} live={live} queue={queue} problems={problems} recent={recent} session={session} lastSyncAt={lastSyncAt} deviceKey={deviceKey} asks={voidAsks} setAsks={setVoidAsks}
        onClose={() => setModal(null)} onCash={() => setModal('cash')} onCloseSession={() => setModal('close')} onSync={sync} onRefresh={refresh}
        onClearProblem={(i) => setProblems((p) => p.filter((_, j) => j !== i))}
        onReceipt={(r) => { setReceipt(r); setReprint(true); setModal('receipt'); }}
        onVoid={async (saleId, reason, approvalId) => {
          // A void is online only: it's sent now and the sale shows voided only once the server has done it, so the
          // money goes back only then (QA loop 2026-12-03, L1 T-13)
          const r = await runSync({ kind: 'void', id: uuid(), orderId: saleId, sessionId: session.id, staffId: user.id, staffToken: user.token, at: stamp(), reason, ...(approvalId ? { approvalId } : {}) });
          if (!r) return tr('Couldn’t reach the server. Try again when the till is online.');
          if (!r.ok) return r.code === 'error' ? tr('Couldn’t void right now. Try again.') : tr.msg(r.error ?? 'Rejected');
          setRecent((x) => x.map((y) => (y.id === saleId ? { ...y, voided: true } : y)));
          setVoidAsks((m) => { const { [saleId]: _, ...rest } = m; void _; return rest; });
          // Only money that came in goes back: a transfer still awaiting was cancelled (QA loop 2026-12-03, TF2-1)
          const back = r.result?.refundCents;
          flash(back === 0 ? tr('Sale voided. Nothing was received, so nothing goes back.') : back != null ? tr('Sale voided. Give {amount} back to the customer.', { amount: money(back) }) : tr('Sale voided. Give the money back to the customer.'), 8000);
          return null;
        }} />}
      {modal === 'cash' && <CashModal user={user} online={live} deviceKey={deviceKey} session={session} ask={cashAsk} setAsk={setCashAsk} onClose={() => setModal(null)}
        onDone={(op) => { enqueue({ ...op, at: stamp(), ...signed() }); setCashAsk(newCashAsk()); setModal(null); flash(tr('Cash movement recorded.')); }} />}
      {modal === 'close' && <CloseModal onClose={() => setModal(null)} onCount={async (counted, note) => {
        const id = uuid();
        const op: Op = { kind: 'close_session', id, sessionId: session.id, staffId: user.id, ...signed(), at: stamp(), countedCents: counted, note };
        // Online, the till waits for the server: a refused close (say, a count off with no note) stays open here to fix.
        // Offline it's queued, and a refusal later puts the session back (QA loop 2026-12-03, L1 T-3)
        if (live) {
          const r = await runSync(op);
          if (r && !r.ok && r.code !== 'error') return tr('The session didn’t close: {error}', { error: tr.msg(r.error ?? 'Rejected') });
          if (r?.ok) {
            setSession(null); setCashAsk(newCashAsk()); setModal(null); setUser(null);
            setLockNotice({ text: closedText(r.result ?? {}) });
            void refresh(); // a session still open on the server (its offline close was refused) comes back (QA loop 2026-12-03, TF3-4)
            return null;
          }
        }
        enqueue(op);
        setClosing(session); setSession(null); setCashAsk(newCashAsk()); setModal(null); setUser(null);
        setLockNotice({ opId: id, text: tr('Closing the session. The result shows once it syncs.') });
        return null;
      }} />}
      {amountEdit && <AmountModal title={amountEdit.title} cents={amountEdit.cents} onClose={() => setAmountEdit(null)} onSave={(c) => { amountEdit.apply(c); setAmountEdit(null); }} />}
      {toast && <div className="till-toast" role="status">{toast}</div>}
    </Shell>
    </TrContext.Provider>
  );
}

function AmountModal({ title, cents, onClose, onSave }: { title: string; cents: number; onClose: () => void; onSave: (cents: number) => void }) {
  const tr = useTr();
  const [v, setV] = useState(cents ? (cents / 100).toFixed(2) : '');
  return (
    <Modal title={title} onClose={onClose}>
      <input className="till-input big" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !badMoney(v) && onSave(parseMoney(v))} placeholder="0.00" autoFocus aria-label={tr('Amount in dollars')} />
      {badMoney(v) && <p className="till-note bad">{tr('Type an amount like 12.50, up to 1,000,000.')}</p>}
      <div className="till-row">
        {cents > 0 && <button className="till-btn" onClick={() => onSave(0)}>{tr('Remove')}</button>}
        <button className="till-btn primary" style={{ flex: 1 }} disabled={badMoney(v)} onClick={() => onSave(parseMoney(v))}>{tr('Save')}</button>
      </div>
    </Modal>
  );
}

// ---- Pieces ----

function Shell({ boot, user, online, queue, problems, session, onLock, onMenu, children }: { boot: Boot; user: User; online: boolean; queue: number; problems: number; session?: Session; onLock: () => void; onMenu?: () => void; children: React.ReactNode }) {
  const tr = useTr();
  return (
    <div className="till">
      <header className="till-top">
        <img src="/assets/ml-logo-footer-wide.png" alt="Mr. Loriku" />
        <span className="till-chip">{boot.till.code}</span>
        {session && <span className="till-chip">{session.number ?? tr('New session')}{session.training ? ` · ${tr('training')}` : ''}</span>}
        <span className={`till-chip ${online ? 'ok' : 'bad'}`}>{online ? <Cloud size={14} /> : <CloudOff size={14} />} {online ? tr('Online') : tr('Offline')}{queue ? ` · ${tr('{n} to send', { n: queue })}` : ''}</span>
        {problems > 0 && <button className="till-chip bad" onClick={onMenu}>{tr('{n} need attention', { n: problems })}</button>}
        <span className="till-grow" />
        <span className="till-user">{user.name}</span>
        {onMenu && <button className="till-icon light" onClick={onMenu} title={tr('Menu')}><Banknote size={20} /></button>}
        <button className="till-icon light" onClick={onLock} title={tr('Lock')}><LogOut size={20} /></button>
      </header>
      {children}
    </div>
  );
}

function Setup({ deviceKey, onDone, onRetry }: { deviceKey: string | null; onDone: (k: string) => void; onRetry: () => void }) {
  const tr = useTr();
  const [k, setK] = useState('');
  return (
    <div className="till-center">
      <div className="till-card">
        <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" className="till-logo" />
        {deviceKey ? (
          <>
            <h1>{tr('Connecting…')}</h1>
            <p>{tr('This till needs to reach the server once to download products and staff.')}</p>
            <button className="till-btn primary" onClick={onRetry}>{tr('Try again')}</button>
          </>
        ) : (
          <>
            <h1>{tr('Set up this till')}</h1>
            <p>{tr('Register the till in the back office (Devices › Register a device, type Till), then enter the device key it shows.')}</p>
            <input className="till-input" value={k} onChange={(e) => setK(e.target.value.trim())} placeholder={tr('Device key')} autoFocus />
            <button className="till-btn primary" disabled={k.length < 20} onClick={() => onDone(k)}>{tr('Connect')}</button>
          </>
        )}
      </div>
    </div>
  );
}

function PinPad({ value, onChange, onEnter }: { value: string; onChange: (v: string) => void; onEnter: () => void }) {
  const tr = useTr();
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      // Typing in a field (the approval note) isn't a PIN (QA loop 2026-12-03, L1 T-15)
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (/^\d$/.test(e.key) && value.length < 4) onChange(value + e.key);
      else if (e.key === 'Backspace') onChange(value.slice(0, -1));
      else if (e.key === 'Enter') onEnter();
    };
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, [value, onChange, onEnter]);
  return (
    <>
      <div className="till-dots" aria-label={tr('{n} of 4 digits', { n: value.length })}>{[0, 1, 2, 3].map((i) => <span key={i} className={i < value.length ? 'on' : ''} />)}</div>
      <div className="till-pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((d) => (
          d === '' ? <span key="blank" /> :
          <button key={d} onClick={() => (d === '⌫' ? onChange(value.slice(0, -1)) : value.length < 4 && onChange(value + d))} aria-label={d === '⌫' ? tr('Delete') : d}>{d === '⌫' ? <Delete size={22} /> : d}</button>
        ))}
      </div>
    </>
  );
}

/** Finds who owns a PIN among the cached staff (offline). */
async function offlineMatch(staff: StaffOff[], pin: string) {
  for (const s of staff) if (await pinMatches(pin, s.pinOffline)) return s;
  return null;
}

function Lock({ boot, online, deviceKey, notice, onUnlock }: { boot: Boot; online: boolean; deviceKey: string; notice?: string; onUnlock: (u: User) => void }) {
  const tr = useTr();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fails = useRef(0);
  // A double tap on "Close session" landed on this pad: taps in the first moment after it appears are ignored (QA loop 2026-12-03, L1 T-16)
  const shownAt = useRef(Date.now());
  const typePin = useCallback((v: string) => { if (Date.now() - shownAt.current > 700) setPin(v); }, []);
  const enter = useCallback(async () => {
    if (pin.length !== 4 || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (online) {
        const r = await api('/api/v1/till/unlock', deviceKey, { method: 'POST', body: JSON.stringify({ pin }) }).catch(() => null);
        if (r?.ok) return onUnlock({ id: r.body.staff.id, name: r.body.staff.name, permissions: r.body.permissions, token: r.body.token });
        if (r) { setError(r.status === 429 ? tr('Too many tries. Wait 15 minutes.') : tr('That PIN didn’t work.')); return; }
      }
      // Offline: check against the cached copies, with the same lockout locally
      if (fails.current >= 5) { setError(tr('Too many tries. Wait for a Manager.')); return; }
      const s = await offlineMatch(boot.staff, pin);
      if (s) { fails.current = 0; return onUnlock({ id: s.id, name: s.name, permissions: s.permissions }); }
      fails.current++;
      setError(tr('That PIN didn’t work.'));
    } finally {
      setPin('');
      setBusy(false);
    }
  }, [pin, busy, online, deviceKey, boot.staff, onUnlock, tr]);
  useEffect(() => { if (pin.length === 4) void enter(); }, [pin, enter]);
  return (
    <div className="till-center dark">
      <div className="till-card">
        <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" className="till-logo" />
        <h1>{tr('Enter your PIN')}</h1>
        <p className="till-muted">{boot.till.code} · {online ? tr('Online') : tr('Offline')}</p>
        {notice && <p className="till-note" role="status">{tr.msg(notice)}</p>}
        <PinPad value={pin} onChange={typePin} onEnter={enter} />
        {error && <p className="till-note bad">{error}</p>}
      </div>
    </div>
  );
}

function OpenSession({ canOpen, canTrain, onOpen }: { canOpen: boolean; canTrain: boolean; onOpen: (floatCents: number, training: boolean) => Promise<string | null> }) {
  const tr = useTr();
  const [float, setFloat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async (cents: number, training: boolean) => { if (busy) return; setBusy(true); setError(null); try { setError(await onOpen(cents, training)); } finally { setBusy(false); } };
  return (
    <div className="till-center">
      <div className="till-card">
        <h1>{tr('Open the cash session')}</h1>
        {canOpen ? (
          <>
            <p>{tr('Count the cash in the drawer (the float) before the first sale.')}</p>
            <label className="till-label">{tr('Float counted')}<input className="till-input" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} placeholder="0.00" autoFocus /></label>
            {badMoney(float) && <p className="till-note bad">{tr('Type an amount like 12.50, up to 1,000,000.')}</p>}
            <button className="till-btn primary" disabled={float === '' || badMoney(float) || busy} onClick={() => void open(parseMoney(float), false)}>{tr('Open session')}</button>
          </>
        ) : <p className="till-note">{tr('Your role can’t open the cash drawer. Ask a Cashier or Manager.')}</p>}
        {canTrain && <button className="till-btn" disabled={busy} onClick={() => void open(0, true)}>{tr('Practice in training mode')}</button>}
        {error && <p className="till-note bad" role="alert">{error}</p>}
      </div>
    </div>
  );
}

function Catalogue({ items, onAdd, onCustom, canCustom }: { items: Item[]; onAdd: (i: Item) => void; onCustom: () => void; canCustom: boolean }) {
  const tr = useTr();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const words = s.split(/\s+/);
    const out: Item[] = [];
    for (const it of items) {
      const hay = `${it[1]} ${it[2]} ${it[3]} ${it[4]}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) out.push(it);
      if (out.length >= 60) break;
    }
    return out;
  }, [q, items]);
  // A scanner types the barcode and Enter: an exact barcode or SKU match goes straight in the cart
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    const s = q.trim();
    const labelId = variantIdFromCode(s); // internal label code (29 Nov test, R2-M13)
    // Only a code that fits one item goes straight in: many SKUs (and some barcodes) are shared across sizes and
    // colours, and the first match was the wrong variant. A shared code leaves the matches listed to pick from
    // (QA loop 2026-12-03, L1 T-10)
    const byLabel = labelId != null ? items.filter((it) => it[0] === labelId) : [];
    const byBarcode = s ? items.filter((it) => it[4] === s) : [];
    const bySku = s ? items.filter((it) => it[3].toLowerCase() === s.toLowerCase()) : [];
    const exact = byLabel.length === 1 ? byLabel[0] : byBarcode.length === 1 ? byBarcode[0] : !byBarcode.length && bySku.length === 1 ? bySku[0] : null;
    if (exact) { onAdd(exact); setQ(''); }
    else if (byBarcode.length > 1 || bySku.length > 1) setPick(true);
    else if (results.length === 1) { onAdd(results[0]); setQ(''); }
  };
  useEffect(() => { input.current?.focus(); }, []);
  return (
    <section className="till-cat" aria-label={tr('Products')}>
      <div className="till-search">
        <Search size={20} />
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setPick(false); }} onKeyDown={onKey} placeholder={tr('Scan a barcode, or type a name or SKU')} aria-label={tr('Search products')} />
        {q && <button className="till-icon" onClick={() => setQ('')} aria-label={tr('Clear search')}><X size={18} /></button>}
      </div>
      <div className="till-results">
        {pick && <p className="till-note">{tr('Several items share this code. Tap the right size and colour.')}</p>}
        {results.map((it) => (
          <button key={it[0]} className="till-result" onClick={() => { onAdd(it); setPick(false); input.current?.focus(); }}>
            <span><b>{it[1]}</b><small>{it[2] !== 'Default Title' ? it[2] : ''} {it[3] && `· ${it[3]}`}</small></span>
            <span className="till-result-right"><b>{money(it[5])}</b><small className={it[6] && it[7] <= 0 ? 'bad' : ''}>{it[6] ? tr('{n} in stock', { n: it[7] }) : tr('service')}</small></span>
          </button>
        ))}
        {q.trim().length >= 2 && !results.length && <p className="till-empty">{tr('Nothing matches “{q}”.', { q })}</p>}
        {q.trim().length < 2 && <p className="till-empty">{tr('{n} items ready, even offline.', { n: items.length.toLocaleString() })}</p>}
      </div>
      {canCustom && <button className="till-btn" onClick={onCustom}>{tr('Custom item')}</button>}
    </section>
  );
}

function Modal({ title, onClose, children, wide, className }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; className?: string }) {
  const tr = useTr();
  return (
    <div className="till-modal-bg" onClick={onClose}>
      <div className={`till-modal${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`} role="dialog" aria-modal aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="till-modal-head"><b>{title}</b><button className="till-icon" onClick={onClose} aria-label={tr('Close')}><X size={20} /></button></div>
        {children}
      </div>
    </div>
  );
}

function CustomItem({ onClose, onAdd }: { onClose: () => void; onAdd: (title: string, cents: number) => void }) {
  const tr = useTr();
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  return (
    <Modal title={tr('Custom item')} onClose={onClose}>
      <label className="till-label">{tr('Description')}<input className="till-input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      <label className="till-label">{tr('Price')}<input className="till-input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></label>
      {badMoney(price) && <p className="till-note bad">{tr('Type an amount like 12.50, up to 1,000,000.')}</p>}
      <button className="till-btn primary" disabled={!title.trim() || !price || badMoney(price)} onClick={() => onAdd(title.trim(), parseMoney(price))}>{tr('Add')}</button>
    </Modal>
  );
}

type SpotUse = 'none' | 'logo' | 'text';

/** A saved logo's picture, fetched with the till's device key. */
function LogoThumb({ id, deviceKey }: { id: number; deviceKey: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let live = true;
    fetch(`/api/v1/till/logos/${id}`, { headers: { 'X-Device-Key': deviceKey } }).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b && live) { url = URL.createObjectURL(b); setSrc(url); } }).catch(() => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id, deviceKey]);
  return <span className="till-logo-thumb">{src ? <img src={src} alt="" /> : <ImagePlus size={20} aria-hidden />}</span>;
}

function EmbroideryModal({ line, emb, deviceKey, online, lookup, onClose, onSave }: { line: Line; emb: NonNullable<TillEmb>; deviceKey: string; online: boolean; lookup: string; onClose: () => void; onSave: (spec: EmbSpec | null) => void }) {
  const tr = useTr();
  const start = line.embSpec;
  // Which logo: a new one (to follow, with a setup fee) or one saved on the customer's account (Han, 9 Dec 2026)
  const [logoKind, setLogoKind] = useState<'new' | 'saved'>(start?.logo?.saved ? 'saved' : 'new');
  const [picked, setPicked] = useState<SavedPick | null>(start?.logo?.saved ?? null);
  const [q, setQ] = useState(start?.logo?.saved?.owner ?? lookup);
  const [found, setFound] = useState<{ owner: string | null; q: string; logos: { id: number; name: string; setUp: boolean }[] } | null>(null);
  const [finding, setFinding] = useState(false);
  const [findError, setFindError] = useState('');
  const find = async () => {
    const v = q.trim();
    if (v.length < 3) { setFindError(tr('Type the customer’s phone, email or customer code.')); return; }
    setFinding(true); setFindError('');
    try {
      const r = await fetch(`/api/v1/till/logos?q=${encodeURIComponent(v)}`, { headers: { 'X-Device-Key': deviceKey }, cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) setFindError(j.error ?? tr('Couldn’t look that up. Try again.'));
      else setFound({ ...j, q: v });
    } catch { setFindError(tr('Couldn’t look that up. Check the connection.')); } finally { setFinding(false); }
  };
  const [use, setUse] = useState<Record<string, SpotUse>>(() => Object.fromEntries(emb.positions.map((p) => [p, start?.logo?.positions.includes(p) ? 'logo' : start?.texts.some((t) => t.position === p) ? 'text' : 'none'])));
  const [logoSize, setLogoSize] = useState<number | null>(start?.logo?.size ?? emb.prices.logo[0]?.id ?? null);
  const [texts, setTexts] = useState<Record<string, { text: string; size: number | null }>>(() => Object.fromEntries((start?.texts ?? []).map((t) => [t.position, { text: t.text, size: t.size }])));
  const [note, setNote] = useState(start?.note ?? '');
  const [tried, setTried] = useState(false);
  const logoSpots = emb.positions.filter((p) => use[p] === 'logo');
  const textSpots = emb.positions.filter((p) => use[p] === 'text');
  const textOf = (p: string) => texts[p] ?? { text: '', size: emb.prices.text[0]?.id ?? null };
  const spec: EmbSpec = {
    logo: logoSpots.length && logoSize ? { size: logoSize, positions: logoSpots, ...(logoKind === 'saved' && picked ? { saved: picked } : {}) } : null,
    texts: textSpots.map((p) => ({ text: textOf(p).text.trim(), size: textOf(p).size ?? 0, position: p })),
    note: note.trim(),
  };
  const errNone = !logoSpots.length && !textSpots.length ? tr('Choose a logo or text for at least one spot.') : '';
  const errText = (p: string) => (!textOf(p).text.trim() ? tr('Type the text to stitch.') : textOf(p).text.length > TEXT_MAX ? tr('Keep it to {n} characters.', { n: TEXT_MAX }) : '');
  const errLogo = logoSpots.length && logoKind === 'saved' && !picked ? tr('Choose one of the customer’s saved logos, or use a new logo.') : '';
  const bad = !!errNone || !!errLogo || textSpots.some((p) => errText(p));
  const cost = embCost(spec, line.quantity, emb.prices);
  const save = () => { setTried(true); if (!bad) onSave(spec); };
  const segs: [SpotUse, string][] = [['none', tr('None')], ['logo', tr('Logo')], ['text', tr('Text')]];
  return (
    <Modal title={tr('Embroidery · {item}', { item: line.title })} onClose={onClose} wide className="till-pay-modal till-emb-modal">
      <div className="till-pay till-emb">
        <div className="till-pay-body">
          <h3 className="till-pay-h">{tr('Where does it go?')}</h3>
          <p className="till-help">{tr('One logo or text per spot. The same logo on several spots has one setup fee.')}</p>
          <div className="till-emb-spots">
            {emb.positions.map((p) => (
              <div key={p} className="till-emb-spot">
                <div className="till-emb-row">
                  <b>{tr.msg(p)}</b>
                  <div className="till-emb-seg" role="radiogroup" aria-label={tr.msg(p)}>
                    {segs.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={use[p] === v} className={use[p] === v ? 'on' : ''} onClick={() => setUse({ ...use, [p]: v })}>{l}</button>)}
                  </div>
                </div>
                {use[p] === 'text' && (
                  <div className="till-emb-text">
                    <input className="till-input" value={textOf(p).text} maxLength={TEXT_MAX + 10} placeholder={tr('Name or text')} aria-label={tr('Text for {spot}', { spot: tr.msg(p) })} aria-invalid={tried && !!errText(p)}
                      onChange={(e) => setTexts({ ...texts, [p]: { ...textOf(p), text: e.target.value } })} />
                    <select className="till-input" value={textOf(p).size ?? ''} aria-label={tr('Text size')} onChange={(e) => setTexts({ ...texts, [p]: { ...textOf(p), size: Number(e.target.value) } })}>
                      {emb.prices.text.map((s) => <option key={s.id} value={s.id}>{tr.msg(s.label)} · {money(s.price)}</option>)}
                    </select>
                    {tried && <FieldError id={`emb-err-${p}`} text={errText(p)} />}
                  </div>
                )}
              </div>
            ))}
          </div>
          {tried && <FieldError id="emb-err" text={errNone} />}
          {logoSpots.length > 0 && <>
            <h3 className="till-pay-h till-emb-h">{tr('Logo size')}</h3>
            <div className="till-emb-sizes" role="radiogroup" aria-label={tr('Logo size')}>
              {emb.prices.logo.map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={logoSize === s.id} className={`till-method${logoSize === s.id ? ' on' : ''}`} onClick={() => setLogoSize(s.id)}>
                  <span><b>{tr.msg(s.label)}</b><small>{tr('{price} per item per spot', { price: money(s.price) })}{emb.prices.setup[s.id] ? ` · ${tr('{price} setup, once', { price: money(emb.prices.setup[s.id].price) })}` : ''}</small></span>
                </button>
              ))}
            </div>
            <h3 className="till-pay-h till-emb-h">{tr('Which logo?')}</h3>
            <div className="till-emb-sizes" role="radiogroup" aria-label={tr('Which logo?')}>
              <button type="button" role="radio" aria-checked={logoKind === 'new'} className={`till-method${logoKind === 'new' ? ' on' : ''}`} onClick={() => setLogoKind('new')}>
                <span><b>{tr('New logo')}</b><small>{tr('The customer emails or brings it. Setup fee applies.')}</small></span>
              </button>
              <button type="button" role="radio" aria-checked={logoKind === 'saved'} className={`till-method${logoKind === 'saved' ? ' on' : ''}`} onClick={() => setLogoKind('saved')}>
                <span><b>{tr('Saved logo')}</b><small>{tr('One on the customer’s account. No setup fee once it’s set up.')}</small></span>
              </button>
            </div>
            {logoKind === 'saved' && (
              <div className="till-emb-saved">
                <label className="till-label" htmlFor="emb-find">{tr('Customer’s phone, email or code')}</label>
                <div className="till-emb-find">
                  <input id="emb-find" className="till-input" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } }} autoComplete="off" />
                  <button type="button" className="till-btn" disabled={!online || finding} onClick={() => void find()}><Search size={18} /> {finding ? tr('Finding…') : tr('Find')}</button>
                </div>
                {!online && <small className="till-help">{tr('Saved logos need the till online.')}</small>}
                <FieldError id="emb-find-err" text={findError} />
                {found && !found.owner && <p className="till-muted small">{tr('No customer with that phone, email or code.')}</p>}
                {found?.owner && !found.logos.length && <p className="till-muted small">{tr('{who} has no saved logos.', { who: found.owner })}</p>}
                {found?.owner && found.logos.length > 0 && <>
                  <small className="till-help">{found.owner}</small>
                  <div className="till-emb-logos" role="radiogroup" aria-label={tr('Saved logos')}>
                    {found.logos.map((l) => {
                      const on = picked?.id === l.id;
                      return (
                        <button key={l.id} type="button" role="radio" aria-checked={on} className={`till-method till-emb-logo${on ? ' on' : ''}`} onClick={() => setPicked({ ...l, owner: found.q, ownerLabel: found.owner! })}>
                          <LogoThumb id={l.id} deviceKey={deviceKey} />
                          <span><b>{l.name}</b><small>{l.setUp ? tr('Set up · no setup fee') : tr('Not set up yet · setup fee applies')}</small></span>
                        </button>
                      );
                    })}
                  </div>
                </>}
                {picked && !found && (
                  <div className="till-method till-emb-logo on">
                    <LogoThumb id={picked.id} deviceKey={deviceKey} />
                    <span><b>{picked.name}</b><small>{picked.ownerLabel} · {picked.setUp ? tr('Set up · no setup fee') : tr('Not set up yet · setup fee applies')}</small></span>
                  </div>
                )}
                {tried && <FieldError id="emb-logo-err" text={errLogo} />}
              </div>
            )}
            {logoKind === 'new' && <p className="till-callout">{tr('The customer emails or brings the logo. Staff add it to the job before stitching.')}</p>}
          </>}
          <label className="till-label till-emb-h" htmlFor="emb-note">{tr('Note for the workshop')} <small className="till-optional">{tr('Optional')}</small></label>
          <textarea id="emb-note" className="till-input" rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="till-pay-list">
          <div className="till-sum till-pay-top"><span>{tr('Items')}</span><span>{line.quantity}</span></div>
          <div className="till-pay-body">
            {spec.logo && <div className="till-sum"><span>{spec.logo.positions.length === 1 ? tr('Logo, 1 spot') : tr('Logo, {n} spots', { n: spec.logo.positions.length })}</span><span>{money((emb.prices.logo.find((s) => s.id === spec.logo!.size)?.price ?? 0) * spec.logo.positions.length * line.quantity)}</span></div>}
            {cost.setup > 0 && <div className="till-sum"><span>{tr('Logo setup, once')}</span><span>{money(cost.setup)}</span></div>}
            {spec.texts.map((t) => <div key={t.position} className="till-sum"><span>{tr('Text: {spot}', { spot: tr.msg(t.position) })}</span><span>{money((emb.prices.text.find((s) => s.id === t.size)?.price ?? 0) * line.quantity)}</span></div>)}
            {!spec.logo && !spec.texts.length && <p className="till-muted small">{tr('Choose a spot to see the price.')}</p>}
          </div>
          <div className="till-pay-foot">
            <div className="till-sum total"><span>{tr('Embroidery')}</span><span>{money(cost.total)}</span></div>
            <p className="till-muted small">{tr('No discounts on embroidery. The items stay at the shop until they’re stitched.')}</p>
            <button type="button" className="till-btn primary till-cta" onClick={save}>{start ? tr('Update embroidery') : tr('Add embroidery')}</button>
            {start && <button type="button" className="till-btn" onClick={() => onSave(null)}><Trash2 size={18} /> {tr('Remove embroidery')}</button>}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// The payment window, laid out like Shopify POS (Han, 9 Dec 2026): pick how the customer pays, then a short form for
// that method with its errors under each field; the payments so far and what is still due stay on the right.
type PayMethod = Pay['method'];
const METHOD_HELP: Record<string, string> = { cash: 'Notes and coins at the counter', bank_transfer: 'From the customer’s bank to the shop’s account', wallet: 'From the customer’s mobile wallet' };
const MethodIcon = ({ m, size = 20 }: { m: string; size?: number }) => (m === 'cash' ? <Banknote size={size} aria-hidden /> : m === 'wallet' ? <Smartphone size={size} aria-hidden /> : <Landmark size={size} aria-hidden />);

/** A field's error under it, Shopify-style: red, with an icon, tied to the field for screen readers. */
const FieldError = ({ id, text }: { id: string; text?: string }) => (text ? <p id={id} className="till-field-error"><AlertCircle size={16} aria-hidden /> {text}</p> : null);

function PayModal({ total, tenders, online, hasCustomer, onClose, onPaid }: { total: number; tenders: string[]; online: boolean; hasCustomer: boolean; onClose: () => void; onPaid: (p: Pay[]) => void }) {
  const tr = useTr();
  const [pays, setPays] = useState<Pay[]>([]);
  const [method, setMethod] = useState<PayMethod | null>(null);
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  // The cashier's tick that the money is in the shop's bank or wallet account (Han, 3 Dec 2026)
  const [arrived, setArrived] = useState(false);
  // A photo of the slip or wallet screen, taken with the camera or chosen from the device (Han, 9 Dec 2026)
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  // Errors show once a field is left or the form is sent, as in Shopify
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [tried, setTried] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const completeRef = useRef<HTMLButtonElement>(null);
  const firstMethod = useRef<HTMLButtonElement>(null);
  const touch = useMemo(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches, []);

  const paid = pays.reduce((n, p) => n + p.amountCents, 0);
  const due = Math.max(0, total - paid);
  const change = pays.reduce((n, p) => n + Math.max(0, (p.tenderedCents ?? p.amountCents) - p.amountCents), 0);
  // Store credit needs the customer's account, and the till can't pick one yet, so it isn't offered here
  const options = [...new Set([...tenders, 'wallet'])].filter((m) => ['cash', 'bank_transfer', 'wallet'].includes(m)) as PayMethod[];

  const choose = (m: PayMethod) => {
    setMethod(m);
    setAmount((due / 100).toFixed(2));
    setRef(''); setArrived(false); setPhoto(null); setPhotoError(''); setTouched({}); setTried(false);
    setTimeout(() => amountRef.current?.select(), 0);
  };

  // ---- Validation ----
  const entered = parseMoney(amount);
  const amountError = !amount.trim() || Number.isNaN(entered) || entered <= 0
    ? tr('Enter an amount, like 12.50.')
    : method !== 'cash' && entered > due ? tr('Can’t be more than the {amount} still due.', { amount: money(due) }) : undefined;
  const refError = method !== 'cash' && ref.trim() !== '' && !realRef(ref) ? tr('Use at least 4 letters or digits, as on the customer’s slip.') : undefined;
  const show = (k: string) => tried || touched[k];
  const blur = (k: string) => () => setTouched((t) => ({ ...t, [k]: true }));

  const takePhoto = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setPhotoBusy(true); setPhotoError('');
    try { setPhoto(await shrinkSlipPhoto(f)); } catch (e) { setPhotoError(e instanceof Error ? e.message : 'That photo couldn’t be added.'); } finally { setPhotoBusy(false); }
  };

  const add = () => {
    setTried(true);
    if (!method || amountError || refError) return;
    if (method === 'cash') setPays([...pays, { method, amountCents: Math.min(entered, due), tenderedCents: entered }]);
    else setPays([...pays, { method, amountCents: entered, reference: ref.trim() || undefined, confirmed: realRef(ref) && arrived, photo: photo ?? undefined }]);
    setMethod(null);
  };

  // Cash: the exact amount and the next round notes up from it
  const quick = method === 'cash' && due > 0 ? [...new Set([due, ...[500, 1000, 2000, 5000, 10000].map((n) => Math.ceil(due / n) * n)])].filter((c) => c >= due).sort((a, b) => a - b).slice(0, 4) : [];
  const cashChange = method === 'cash' && !amountError ? Math.max(0, entered - due) : 0;

  // Goods leave before the money is in only against a name or phone; a transfer with no reference isn't money in
  // (QA loop 2026-12-03, TF2-6)
  const unpaidTransfer = due === 0 && receivedOf(pays) < total && !hasCustomer;
  const label = (m: string) => tr.msg(TENDER_LABEL[m]);
  // Focus follows the step, so the cashier never has to reach for the next control (Han, 9 Dec 2026)
  useEffect(() => {
    if (method) return;
    if (due === 0 && pays.length) completeRef.current?.focus();
    else firstMethod.current?.focus();
  }, [method, due, pays.length]);
  // Esc steps back from a method's form to the list, and closes the window from the list
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (method) setMethod(null); else onClose();
  };

  return (
    <Modal title={tr('Payment · {amount}', { amount: money(total) })} onClose={onClose} wide className="till-pay-modal">
      <div className="till-pay" onKeyDown={onKey}>
        <div className="till-pay-main">
          {!method ? (
            <div className="till-pay-step" key="methods">
              <div className="till-pay-top"><h3 className="till-pay-h">{due > 0 ? tr('How is the customer paying?') : tr('Paid in full')}</h3></div>
              <div className="till-pay-body">
              {due === 0 && <div className="till-pay-done"><CheckCircle2 size={40} aria-hidden /><p>{tr('Complete the sale, or remove a payment to change it.')}</p></div>}
              {due > 0 && <div className="till-methods">
                {options.map((m, i) => {
                  const off = m === 'wallet' && !online;
                  return (
                    <button key={m} ref={i === 0 ? firstMethod : undefined} type="button" className="till-method" disabled={off} onClick={() => choose(m)}>
                      <MethodIcon m={m} />
                      <span><b>{label(m)}</b><small>{off ? tr('Not available offline') : tr.msg(METHOD_HELP[m])}</small></span>
                      <ChevronRight size={20} aria-hidden />
                    </button>
                  );
                })}
              </div>}
              {due > 0 && pays.length > 0 && <p className="till-muted small">{tr('Add another payment to split the rest, or complete the sale.')}</p>}
              </div>
            </div>
          ) : (
            <form className="till-pay-step till-pay-form" key={method} noValidate onSubmit={(e) => { e.preventDefault(); add(); }}>
              <div className="till-pay-top till-pay-back">
                <button type="button" className="till-icon" onClick={() => setMethod(null)} aria-label={tr('All payment methods')}><ChevronLeft size={20} /></button>
                <MethodIcon m={method} />
                <h3 className="till-pay-h">{label(method)}</h3>
              </div>
              <div className="till-pay-body">

              <label className="till-label" htmlFor="pay-amount">{method === 'cash' ? tr('Amount received') : tr('Amount')}</label>
              <input id="pay-amount" ref={amountRef} className="till-input big" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} onBlur={blur('amount')}
                aria-invalid={show('amount') && !!amountError} aria-describedby={show('amount') && amountError ? 'pay-amount-err' : 'pay-amount-help'} />
              {show('amount') && amountError ? <FieldError id="pay-amount-err" text={amountError} /> : <small id="pay-amount-help" className="till-help">{tr('{amount} still due. Enter less to split the payment.', { amount: money(due) })}</small>}

              {method === 'cash' && (
                <>
                  <div className="till-quick" role="group" aria-label={tr('Quick amounts')}>
                    {quick.map((c) => <button key={c} type="button" className={`till-btn${parseMoney(amount) === c ? ' on' : ''}`} onClick={() => setAmount((c / 100).toFixed(2))}>{c === due ? tr('Exact') : money(c)}</button>)}
                  </div>
                  {cashChange > 0 && <div className="till-sum change"><span>{tr('Change due')}</span><span>{money(cashChange)}</span></div>}
                </>
              )}

              {method !== 'cash' && (
                <>
                  <label className="till-label" htmlFor="pay-ref">{tr('Reference')}</label>
                  <input id="pay-ref" className="till-input" value={ref} onChange={(e) => { setRef(e.target.value); if (!realRef(e.target.value)) setArrived(false); }} onBlur={blur('ref')}
                    aria-invalid={show('ref') && !!refError} aria-describedby={show('ref') && refError ? 'pay-ref-err' : 'pay-ref-help'} autoComplete="off" />
                  {show('ref') && refError ? <FieldError id="pay-ref-err" text={refError} /> : <small id="pay-ref-help" className="till-help">{tr('As on the customer’s slip or wallet screen.')}</small>}

                  {/* Proof of a transfer or wallet payment: a photo of the customer's slip or screen (Han, 9 Dec 2026) */}
                  <span className="till-label">{tr('Slip photo')} <small className="till-optional">{tr('Optional')}</small></span>
                  {photo ? (
                    <div className="till-photo-thumb">
                      <img src={photo} alt={tr('Slip photo')} />
                      <div className="till-photo-acts">
                        <button type="button" className="till-btn" onClick={() => (touch ? camera : picker).current?.click()}>{tr('Replace')}</button>
                        <button type="button" className="till-btn" onClick={() => setPhoto(null)}><Trash2 size={18} /> {tr('Remove')}</button>
                      </div>
                    </div>
                  ) : (
                    <div className="till-drop">
                      <ImagePlus size={24} aria-hidden />
                      <div className="till-drop-btns">
                        {touch && <button type="button" className="till-btn" disabled={photoBusy} onClick={() => camera.current?.click()}><Camera size={18} /> {tr('Take photo')}</button>}
                        <button type="button" className="till-btn" disabled={photoBusy} onClick={() => picker.current?.click()}>{touch ? tr('Choose photo') : tr('Add photo')}</button>
                      </div>
                      <small className="till-help">{photoBusy ? tr('Preparing the photo…') : tr('A photo of the customer’s bank slip or wallet screen. JPG, PNG or HEIC.')}</small>
                    </div>
                  )}
                  <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void takePhoto(e.target.files); e.target.value = ''; }} />
                  <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { void takePhoto(e.target.files); e.target.value = ''; }} />
                  <FieldError id="pay-photo-err" text={photoError ? tr.msg(photoError) : undefined} />

                  {/* Required for a transfer or wallet payment to count as paid (Han, 3 Dec 2026) */}
                  <label className="till-check">
                    <input type="checkbox" checked={arrived && realRef(ref)} disabled={!realRef(ref)} onChange={(e) => setArrived(e.target.checked)} aria-describedby="pay-arrived-help" />
                    <span>{tr('The money has arrived in the shop’s account')}<small id="pay-arrived-help" className="till-help">{realRef(ref) ? tr('Check the shop’s bank or wallet app for {amount} before ticking.', { amount: money(amountError ? due : entered) }) : tr('Enter the reference first.')}</small></span>
                  </label>
                  {!realRef(ref) && <p className="till-callout">{tr('Without a reference, this payment waits for the bank statement and the sale shows unpaid until then.')}</p>}
                  {realRef(ref) && !arrived && <p className="till-callout">{tr('Not ticked: this payment waits on Finance › Bank until someone marks it received.')}</p>}
                </>
              )}

              </div>
              <div className="till-pay-foot">
              <button type="submit" className="till-btn primary till-cta">{tr('Add {method} payment', { method: label(method).toLowerCase() })}{!amountError && ` · ${money(method === 'cash' ? Math.min(entered, due) : entered)}`}</button>
              </div>
            </form>
          )}
        </div>

        <div className="till-pay-list">
          <div className="till-sum till-pay-top"><span>{tr('Total')}</span><span>{money(total)}</span></div>
          <div className="till-pay-body till-paid-list">
          {!pays.length && <p className="till-muted small">{tr('Payments you add show here.')}</p>}
          {pays.map((p, i) => (
            <div className="till-paid" key={i}>
              <MethodIcon m={p.method} />
              <span className="till-paid-what"><b>{label(p.method)}</b>{(p.reference || p.photo || awaitingPay(p)) && <small>{[p.reference, p.photo ? tr('with photo') : '', awaitingPay(p) ? tr('to be confirmed') : ''].filter(Boolean).join(' · ')}</small>}</span>
              <span className="till-paid-amt">{money(p.amountCents)}</span>
              <button type="button" className="till-icon" onClick={() => setPays(pays.filter((_, j) => j !== i))} aria-label={tr('Remove {method} {amount}', { method: label(p.method), amount: money(p.amountCents) })}><X size={18} /></button>
            </div>
          ))}
          </div>
          <div className="till-pay-foot">
          <div className="till-sum total"><span>{tr('Still due')}</span><span>{money(due)}</span></div>
          {change > 0 && <div className="till-sum change"><span>{tr('Change due')}</span><span>{money(change)}</span></div>}
          {unpaidTransfer && <p className="till-note bad">{tr('This payment isn’t confirmed as money in yet. Remove it and add it again with the reference and the tick, or close this and add the customer’s name or phone.')}</p>}
          <button ref={completeRef} className="till-btn primary till-cta" disabled={due > 0 || unpaidTransfer} onClick={() => onPaid(pays)}>{tr('Complete sale')}</button>
          {/* Goods leave with a balance only against a name or phone (QA loop 2026-12-03, L1 T-8) */}
          <button className="till-btn" disabled={!pays.length || due === 0 || !hasCustomer} onClick={() => onPaid(pays)}>{tr('Part paid: complete and collect later')}</button>
          {pays.length > 0 && due > 0 && !hasCustomer && <p className="till-muted small">{tr('To collect the rest later, close this and add the customer’s name or phone to the sale.')}</p>}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ApprovalModal({ deviceKey, online, staff, user, cart, needs, amounts, sale, session, onClose, onUpdate }: {
  deviceKey: string; online: boolean; staff: StaffOff[]; user: User; cart: Cart; needs: ('discount' | 'custom_item')[]; amounts: Record<'discount' | 'custom_item', number>; sale: { subtotal: number; discount: number; total: number }; session: Session;
  onClose: () => void; onUpdate: (type: 'discount' | 'custom_item', a: Approval) => void;
}) {
  const tr = useTr();
  // One popup per kind of approval (the till remounts it when the kind changes); once nothing needs approval it
  // closes, instead of turning into "Approve a $0.00 discount" (QA loop 2026-12-03, L1 T-11)
  const type = needs[0] ?? 'discount';
  const current = cart.approvals[type];
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The request's own id: kept for a retry of the same amount, new for a new amount or after a refusal, so the
  // server never hands back an old request as if it covered this one (QA loop 2026-12-03, L1 T-1, T-6)
  const askKey = useRef<{ amount: number; after?: number; lines?: string; id: string } | null>(null);
  const reasons = type === 'discount' ? DISCOUNT_REASONS : CUSTOM_REASONS;
  const amount = amounts[type];

  useEffect(() => { if (!needs.length) onClose(); }, [needs.length, onClose]);

  // A pending request is polled by the till itself, so the decision arrives with this popup closed too (29 Nov test, M6)

  const ask = async () => {
    if (busy) return;
    setError(null);
    const lk = linesKey(cart.lines);
    if (!askKey.current || askKey.current.amount !== amount || askKey.current.after !== current?.id || askKey.current.lines !== lk) askKey.current = { amount, after: current?.id, lines: lk, id: `${type}:${uuid()}` };
    // What the Manager sees: the items with their prices (and list prices), the totals and the customer (QA loop 2026-12-03, L1 T-9)
    const details = {
      items: cart.lines.slice(0, 40).map((l) => ({ variantId: l.variantId, title: l.title, sku: l.sku, quantity: l.quantity, unitPriceCents: l.unitPriceCents, listPriceCents: l.listPriceCents, discountCents: l.discountCents })),
      lines: cart.lines.length, subtotalCents: sale.subtotal, discountCents: sale.discount, totalCents: sale.total,
      customer: cart.customerName || cart.customerPhone || undefined, session: session.number ?? undefined,
    };
    setBusy(true);
    const r = await api('/api/v1/till/approvals', deviceKey, { method: 'POST', body: JSON.stringify({ action: 'request', staffId: user.id, staffToken: user.token, type, refType: 'cart', refId: cart.id, amountCents: amount, details, reason, note, clientId: askKey.current.id, sessionId: session.id }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) return setError(r?.body?.error ? tr.msg(r.body.error) : tr('Couldn’t reach the server. Use a Manager PIN instead.'));
    onUpdate(type, { id: r.body.id, number: r.body.number, status: r.body.status, lines: linesKey(cart.lines), amountCents: r.body.amountCents ?? amount, approvedAmountCents: r.body.approvedAmountCents ?? null, note: r.body.decisionNote ?? null, expiresAt: r.body.expiresAt ?? null });
  };

  // A Manager or Owner at the till enters their PIN
  const approveHere = async () => {
    setError(null);
    // Online, only the waiting request can be approved here (Enter on the pad skipped the disabled button and made an
    // offline-style approval the server then refused after payment)
    if (online && !(current?.id && current.status === 'pending' && current.amountCents === amount && !linesChanged)) return setError(tr('Send the request first; then a Manager can approve it here with their PIN.'));
    if (online && current?.id) {
      const r = await api('/api/v1/till/approvals', deviceKey, { method: 'POST', body: JSON.stringify({ action: 'decide_on_till', approvalId: current.id, pin, decision: 'approve' }) }).catch(() => null);
      setPin('');
      if (!r?.ok) return setError(r?.body?.error ? tr.msg(r.body.error) : tr('Couldn’t approve.'));
      return onUpdate(type, { ...current, status: r.body.status, amountCents: r.body.amountCents ?? current.amountCents, approvedAmountCents: r.body.approvedAmountCents, expiresAt: r.body.expiresAt ?? null });
    }
    const s = await offlineMatch(staff, pin);
    setPin('');
    const perm = type === 'discount' ? 'discount.apply' : 'sale.custom_item';
    if (!s || s.id === user.id || s.permissions[perm] !== 'allow') return setError(tr('That PIN isn’t a Manager’s or the Owner’s (and nobody approves their own request).'));
    onUpdate(type, { status: 'approved', amountCents: amount, lines: linesKey(cart.lines), offline: { approverStaffId: s.id, decidedAt: new Date().toISOString(), reason: reason || reasons[0] } });
  };

  if (!needs.length) return null;
  // Approved for other items or prices: ask again (QA loop 2026-12-03, TF2-5)
  const linesChanged = type === 'discount' && !!current && current.lines !== linesKey(cart.lines) && (!!current.offline || current.status === 'approved' || current.status === 'approved_with_changes' || current.status === 'pending');
  // Approved, but for less than the sale needs now (the sale changed after asking): ask again for the new amount
  const approvedLess = !!current && !current.offline && (current.status === 'approved' || current.status === 'approved_with_changes') && (current.approvedAmountCents ?? current.amountCents) < amount;
  const offlineLess = !!current?.offline && current.amountCents < amount;
  const stale = !!current && !current.offline && (current.status === 'approved' || current.status === 'approved_with_changes') && !!current.expiresAt && Date.parse(current.expiresAt) <= serverNow() + 60_000;
  // Online, the Manager's PIN approves the request waiting for this amount
  const pendingHere = !!current?.id && current.status === 'pending' && current.amountCents === amount && !linesChanged;
  const canAsk = !current || linesChanged || approvedLess || offlineLess || stale || ['rejected', 'expired', 'cancelled', 'completed'].includes(current.status) || (current.status === 'pending' && current.amountCents !== amount);
  return (
    <Modal title={type === 'discount' ? tr('Approve a {amount} discount', { amount: money(amount) }) : tr('Approve a price change')} onClose={onClose}>
      {linesChanged && <p className="till-note bad">{tr('The items or prices changed after request {number}. Ask again.', { number: current?.number ?? '' })}</p>}
      {current?.status === 'pending' && current.amountCents === amount && !linesChanged && <p className="till-note">{tr('Request {number} sent. Waiting for a Manager or the Owner… You can park this sale and serve the next customer.', { number: current.number ?? '' })}</p>}
      {current?.status === 'pending' && current.amountCents !== amount && <p className="till-note bad">{tr('Request {number} was for {amount}. The sale has changed, so ask again.', { number: current.number ?? '', amount: money(current.amountCents) })}</p>}
      {current?.status === 'rejected' && <p className="till-note bad">{current.note ? tr('Rejected: {note}. Change the sale or ask again.', { note: current.note }) : tr('Rejected. Change the sale or ask again.')}</p>}
      {stale && <p className="till-note bad">{tr('Request {number} can’t be used any more. Ask again.', { number: current?.number ?? '' })}</p>}
      {(approvedLess || offlineLess) && !stale && <p className="till-note bad">{tr('Approved for {amount} only. Lower it to that, or ask again.', { amount: money(current?.offline ? current.amountCents : (current?.approvedAmountCents ?? current?.amountCents ?? 0)) })}</p>}
      {canAsk && (
        <>
          <label className="till-label">{tr('Reason')}<select className="till-input" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">{tr('Choose…')}</option>{reasons.map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)}</select></label>
          <label className="till-label">{tr('Note')}<input className="till-input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {online && <button className="till-btn primary" disabled={!reason || busy} onClick={ask}>{tr('Send request to Managers')}</button>}
        </>
      )}
      <div className="till-sep">{tr('or a Manager approves here')}</div>
      <PinPad value={pin} onChange={setPin} onEnter={approveHere} />
      <button className="till-btn" disabled={pin.length !== 4 || (!online && !reason) || (online && !pendingHere)} onClick={approveHere}>{tr('Approve with Manager PIN')}</button>
      {online && !pendingHere && <p className="till-muted small">{tr('Send the request first; then a Manager can approve it here with their PIN.')}</p>}
      {error && <p className="till-note bad">{error}</p>}
    </Modal>
  );
}

// The request, amount and reason live in the till (and its local store), so an approval stays usable after
// this popup is closed and opened again; the till polls it and says when it's decided (29 Nov test, M6)
function CashModal({ user, online, deviceKey, session, ask: draft, setAsk, onClose, onDone }: {
  user: User; online: boolean; deviceKey: string; session: Session; ask: CashAsk; setAsk: (f: (a: CashAsk) => CashAsk) => void; onClose: () => void; onDone: (op: Op) => void;
}) {
  const tr = useTr();
  const [error, setError] = useState<string | null>(null);
  const { direction, amount, reason, note, approval } = draft;
  const patch = (p: Partial<CashAsk>) => setAsk((a) => ({ ...a, ...p }));
  const needs = user.permissions['cash.session.adjust'] === 'approval' && !session.training;
  const denied = user.permissions['cash.session.adjust'] === 'deny';
  const cents = parseMoney(amount);
  const fullNote = [reason, note].filter(Boolean).join(': ');
  const approved = !!approval && (approval.status === 'approved' || approval.status === 'approved_with_changes');
  const approvedFor = approval?.approvedAmountCents ?? null;
  // Pending or approved: the amount and direction are what was asked for
  const locked = !!approval && (approval.status === 'pending' || approved);
  const finished = !!approval && !locked; // rejected, expired, cancelled, used
  const ask = async () => {
    setError(null);
    // A new request after a refusal gets a new id (the old one is tied to the refused request)
    const id = finished ? uuid() : draft.id;
    const r = await api('/api/v1/till/approvals', deviceKey, { method: 'POST', body: JSON.stringify({ action: 'request', staffId: user.id, staffToken: user.token, type: 'cash_movement', refType: 'cash_movement', refId: id, amountCents: cents, details: { direction }, reason, note, clientId: `${id}:cash_movement`, sessionId: session.id }) }).catch(() => null);
    if (!r?.ok) return setError(r?.body?.error ? tr.msg(r.body.error) : tr('Couldn’t reach the server.'));
    setAsk((a) => ({ ...a, id, approval: { id: r.body.id, number: r.body.number, status: r.body.status } }));
  };
  const overApproved = approved && approvedFor != null && cents > approvedFor;
  return (
    <Modal title={tr('Cash in or out')} onClose={onClose}>
      {denied ? <p className="till-note">{tr('Your role can’t move cash.')}</p> : (
        <>
          <div className="till-seg">{(['in', 'out'] as const).map((d) => <button key={d} aria-pressed={direction === d} disabled={locked} onClick={() => patch({ direction: d })}>{d === 'in' ? tr('Cash in') : tr('Cash out')}</button>)}</div>
          {direction === 'out' && !online && <p className="till-note bad">{tr('Cash can’t be taken out while offline.')}</p>}
          <label className="till-label">{tr('Amount')}<input className="till-input" inputMode="decimal" value={amount} disabled={locked} onChange={(e) => patch({ amount: e.target.value })} /></label>
          <label className="till-label">{tr('Reason')}<select className="till-input" value={reason} disabled={locked} onChange={(e) => patch({ reason: e.target.value })}><option value="">{tr('Choose…')}</option>{CASH_REASONS.map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)}</select></label>
          <label className="till-label">{tr('Note')}<input className="till-input" value={note} onChange={(e) => patch({ note: e.target.value })} /></label>
          {needs && approval?.status === 'pending' && <p className="till-note">{tr('Request {number} sent. Waiting…', { number: approval.number })}</p>}
          {needs && approved && <p className="till-note">{approval.status === 'approved_with_changes' ? tr('Request {number} approved for {amount}.', { number: approval.number, amount: money(approvedFor ?? 0) }) : tr('Request {number} approved.', { number: approval.number })}</p>}
          {needs && finished && <p className="till-note bad">{approval.status === 'rejected' ? tr('Request {number} rejected.', { number: approval.number }) : tr('Request {number} can’t be used any more. Ask again.', { number: approval.number })}</p>}
          {overApproved && <p className="till-note bad">{tr('Approved for {amount} only. Lower it to that.', { amount: money(approvedFor ?? 0) })}</p>}
          {needs && !locked && <button className="till-btn warn" disabled={!cents || !reason || !online} onClick={ask}>{tr('Ask a Manager to approve')}</button>}
          <button className="till-btn primary" disabled={!cents || !reason || (needs && !approved) || overApproved || (direction === 'out' && !online)}
            onClick={() => onDone({ kind: 'cash_move', id: draft.id, sessionId: session.id, staffId: user.id, at: new Date().toISOString(), direction, amountCents: cents, note: fullNote, approvalId: needs ? approval?.id : undefined })}>{tr('Record')}</button>
          {locked && <button className="till-link" onClick={() => setAsk(() => ({ id: uuid(), direction: 'in', amount: '', reason: '', note: '' }))}>{tr('Start over')}</button>}
          {error && <p className="till-note bad">{error}</p>}
        </>
      )}
    </Modal>
  );
}

function CloseModal({ onClose, onCount }: { onClose: () => void; onCount: (counted: number, note?: string) => Promise<string | null> }) {
  const tr = useTr();
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  // Waits for the server's answer; one tap only (QA loop 2026-12-03, L1 T-3, T-16)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = async () => { if (busy) return; setBusy(true); setError(null); try { setError(await onCount(parseMoney(counted), note || undefined)); } finally { setBusy(false); } };
  return (
    <Modal title={tr('Close the cash session')} onClose={onClose}>
      <p>{tr('Count all the cash in the drawer. The expected figure shows only after you enter your count.')}</p>
      <label className="till-label">{tr('Cash counted')}<input className="till-input big" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} autoFocus /></label>
      <label className="till-label">{tr('Note (needed if the count is off)')}<input className="till-input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {badMoney(counted) && <p className="till-note bad">{tr('Type an amount like 12.50, up to 1,000,000.')}</p>}
      <button className="till-btn primary" disabled={counted === '' || badMoney(counted) || busy} onClick={() => void close()}>{busy ? tr('Closing…') : tr('Close session')}</button>
      {error && <p className="till-note bad" role="alert">{error}</p>}
    </Modal>
  );
}

function Menu({ boot, user, online, live, queue, problems, recent, session, lastSyncAt, deviceKey, asks, setAsks, onClose, onCash, onCloseSession, onSync, onRefresh, onClearProblem, onReceipt, onVoid }: {
  boot: Boot; user: User; online: boolean; live: boolean; queue: Op[]; problems: Problem[]; recent: Recent[]; session: Session; lastSyncAt: number; deviceKey: string;
  asks: Record<string, VoidAsk>; setAsks: (f: (a: Record<string, VoidAsk>) => Record<string, VoidAsk>) => void;
  onClose: () => void; onCash: () => void; onCloseSession: () => void; onSync: () => void; onRefresh: () => void; onClearProblem: (i: number) => void; onReceipt: (r: Receipt) => void; onVoid: (id: string, reason: string, approvalId?: number) => Promise<string | null>;
}) {
  // Cashiers and Sales Staff ask a Manager first; once approved, the void goes through with the approval. The requests
  // are kept and polled by the till, and asking again after a refusal is a new request (QA loop 2026-12-03, L1 T-7)
  const tr = useTr();
  const voidRule = user.permissions['sale.void'];
  const refundOf = (r: Recent) => (r.receipt ? receivedOf(r.receipt.payments) : (r.paid ?? r.total));
  // Refused by the server: marked when the refusal comes in, or still listed under Need attention (QA loop 2026-12-03, TF3-3)
  const refusedIds = new Set(problems.filter((p) => p.op.kind === 'sale').map((p) => p.op.id));
  const isRefused = (r: Recent) => !!r.refused || refusedIds.has(r.id);
  // Every void is confirmed first, then waits for the server (QA loop 2026-12-03, L1 T-13)
  const [confirm, setConfirm] = useState<{ r: Recent; reason: string; approvalId?: number; error?: string | null; busy?: boolean } | null>(null);
  const askVoid = async (r: Recent, reason: string) => {
    if (voidRule === 'allow') return setConfirm({ r, reason });
    // The void refunds what was paid, so that's the amount asked for
    const res = await api('/api/v1/till/approvals', deviceKey, { method: 'POST', body: JSON.stringify({ action: 'request', staffId: user.id, staffToken: user.token, type: 'void', refType: 'order', refId: r.id, amountCents: refundOf(r), details: { number: r.number }, reason, clientId: `${r.id}:void:${uuid().slice(0, 8)}`, sessionId: session.id }) }).catch(() => null);
    setAsks((a) => ({ ...a, [r.id]: res?.ok ? { id: res.body.id, number: res.body.number, status: res.body.status, reason } : { id: 0, number: '', status: 'failed', reason, error: res?.body?.error ? tr.msg(res.body.error) : tr('Couldn’t reach the server.') } }));
  };
  const doVoid = async () => {
    if (!confirm || confirm.busy) return;
    setConfirm({ ...confirm, busy: true, error: null });
    const err = await onVoid(confirm.r.id, confirm.reason, confirm.approvalId);
    setConfirm(err ? { ...confirm, busy: false, error: err } : null);
  };
  return (
    <Modal title={tr('Till')} onClose={onClose} wide>
      <div className="till-menu">
        <div>
          <button className="till-btn" onClick={onCash}>{tr('Cash in or out')}</button>
          <button className="till-btn" onClick={onCloseSession} disabled={user.permissions['cash.session.open_close'] !== 'allow' && !session.training}>{tr('Close cash session')}</button>
          <button className="till-btn" onClick={() => { onSync(); onRefresh(); }} disabled={!online}>{tr('Sync now')}</button>
          <p className="till-muted small">{online ? tr('Online') : tr('Offline')} · {tr('{n} waiting to send', { n: queue.length })} · {tr('last sync {time}', { time: lastSyncAt ? clock(lastSyncAt) : tr('never') })} · {tr('{n} items cached', { n: boot.items.length.toLocaleString() })}</p>
          {problems.length > 0 && (
            <>
              <h3>{tr('Need attention')}</h3>
              {/* Refused sales and cash movements also go to Managers in the back office (QA loop 2026-12-03, L1 T-4) */}
              <p className="till-muted small">{tr('Managers have been told about refused sales and cash movements in the back office. Dismiss one here once it’s sorted.')}</p>
              {problems.map((p, i) => (
                <div key={i} className="till-problem"><b>{KIND_LABEL[String(p.op.kind)] ? tr.msg(KIND_LABEL[String(p.op.kind)]) : String(p.op.kind)} {String(p.op.number ?? '')}</b><span>{tr.msg(p.error)}</span><button className="till-link" onClick={() => onClearProblem(i)}>{tr('Dismiss')}</button></div>
              ))}
            </>
          )}
        </div>
        <div>
          <h3>{tr('Recent sales')}</h3>
          {confirm && (
            <div className="till-problem" role="alertdialog" aria-label={tr('Void this sale')}>
              {/* What was received, not what was promised: a transfer with no reference never came in (QA loop 2026-12-03, TF2-1) */}
              {refundOf(confirm.r) > 0 ? <b>{tr('Void {number} and refund {amount}?', { number: confirm.r.number, amount: money(refundOf(confirm.r)) })}</b> : <b>{tr('Void {number}? Nothing was received, so nothing goes back.', { number: confirm.r.number })}</b>}
              {refundOf(confirm.r) > 0 ? <span>{tr('Reason: {reason}. Give the money back once the till says it’s voided.', { reason: tr.msg(confirm.reason) })}</span> : <span>{tr('Reason: {reason}. The transfer that was waiting is cancelled.', { reason: tr.msg(confirm.reason) })}</span>}
              {confirm.error && <span><b>{confirm.error}</b></span>}
              <div className="till-row">
                <button className="till-btn primary" disabled={confirm.busy || !live} onClick={() => void doVoid()}>{refundOf(confirm.r) > 0 ? tr('Void and refund') : tr('Void sale')}</button>{/* nothing to refund (QA loop 2026-12-03, TF3-6) */}
                <button className="till-btn" disabled={confirm.busy} onClick={() => setConfirm(null)}>{tr('Cancel')}</button>
              </div>
            </div>
          )}
          {recent.slice(0, 12).map((r) => (
            <div key={r.id} className="till-sum">
              <span>{r.number}<small> · {clock(r.at)}</small></span>
              <span>{money(r.total)} {r.receipt && <button className="till-link" onClick={() => onReceipt(r.receipt!)}>{tr('Receipt')}</button>} {isRefused(r) ? <em style={{ color: 'var(--bad)' }}>{tr('Refused, not recorded')}</em> : r.voided ? <em>{tr('voided')}</em> : asks[r.id] && ['approved', 'approved_with_changes'].includes(asks[r.id].status) ? (
                <small>{asks[r.id].number} {tr.msg(asks[r.id].status.replace(/_/g, ' '))} <button className="till-link" disabled={!live} onClick={() => setConfirm({ r, reason: asks[r.id].reason, approvalId: asks[r.id].id })}>{tr('Void now')}</button></small>
              ) : asks[r.id] && asks[r.id].status === 'pending' ? (
                <small>{asks[r.id].number} {tr.msg('pending')}</small>
              ) : voidRule && voidRule !== 'deny' && live && (
                <>{asks[r.id] && <small>{asks[r.id].error ?? `${asks[r.id].number} ${tr.msg(asks[r.id].status.replace(/_/g, ' '))}`} </small>}<select className="till-input small" value="" aria-label={voidRule === 'allow' ? tr('Void this sale') : tr('Ask to void this sale')} onChange={(e) => e.target.value && void askVoid(r, e.target.value)}><option value="">{voidRule === 'allow' ? tr('Void…') : tr('Ask to void…')}</option>{VOID_REASONS.map((x) => <option key={x} value={x}>{tr.msg(x)}</option>)}</select></>
              )}</span>
            </div>
          ))}
          {!recent.length && <p className="till-muted">{tr('No sales yet on this till.')}</p>}
        </div>
      </div>
    </Modal>
  );
}

// Sends the receipt to the till's printer, sized to the roll (58 or 80 mm). With Chrome started with --kiosk-printing
// and the receipt printer set as the computer's default, it prints straight away with no print dialog.
function printReceipt(width: string) {
  const id = 'receipt-page-size';
  document.getElementById(id)?.remove();
  const st = document.createElement('style');
  st.id = id;
  st.textContent = `@media print { @page { margin: 0; size: ${width === '58' ? '58mm' : '80mm'} auto; } }`;
  document.head.appendChild(st);
  window.print();
}

function ReceiptView({ r, boot, reprint, onClose }: { r: Receipt; boot: Boot; reprint?: boolean; onClose: () => void }) {
  const tr = useTr();
  // A finished sale prints its receipt by itself; a reprint from Recent sales waits for the button
  const printed = useRef(false);
  useEffect(() => {
    if (reprint || printed.current) return;
    printed.current = true;
    const t = setTimeout(() => printReceipt(boot.settings.receiptWidth), 300); // let the logo load first
    return () => clearTimeout(t);
  }, [reprint, boot.settings.receiptWidth]);
  return (
    <Modal title={reprint ? tr('Receipt {number}', { number: r.number }) : tr('Sale complete')} onClose={onClose}>
      <div className={`till-receipt w${boot.settings.receiptWidth}`} id="receipt">
        <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" />
        <p className="c">Mr. Loriku · {boot.till.locationCode}</p>
        {r.training && <p className="c"><b>TRAINING: NOT A SALE</b></p>}
        <hr />
        <div className="rl"><span>Receipt</span><span>{r.number}</span></div>
        <div className="rl"><span>Date</span><span>{new Date(r.at).toLocaleString('en-AU', { timeZone: 'Asia/Dili', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></div>
        <div className="rl"><span>Served by</span><span>{r.staff}</span></div>
        {r.customer && <div className="rl"><span>Customer</span><span>{r.customer}</span></div>}
        <hr />
        {/* Item name on its own line, then quantity × unit price with the line total on the right, so long names never push the price out of line */}
        {r.lines.map((l) => (
          <div key={l.key} className="ri">
            <div className="ri-t">{l.title}</div>
            <div className="rl"><span>{l.quantity} × {money(l.unitPriceCents)}</span><span>{money(l.unitPriceCents * l.quantity - l.discountCents)}</span></div>
            {l.discountCents > 0 && <div className="rl ri-d"><span>Discount</span><span>−{money(l.discountCents)}</span></div>}
          </div>
        ))}
        <hr />
        <div className="rl"><span>Subtotal</span><span>{money(r.subtotal)}</span></div>
        {r.discount > 0 && <div className="rl"><span>Discount</span><span>−{money(r.discount)}</span></div>}
        {r.tax > 0 && <div className="rl"><span>Tax</span><span>{money(r.tax)}</span></div>}
        <div className="rl b"><span>Total</span><span>{money(r.total)}</span></div>
        {r.payments.map((p, i) => <div className="rl" key={i}><span>{TENDER_LABEL[p.method]}{awaitingPay(p) ? ' (to be confirmed)' : ''}</span><span>{money(p.tenderedCents ?? p.amountCents)}</span></div>)}
        {r.change > 0 && <div className="rl b"><span>Change</span><span>{money(r.change)}</span></div>}
        {/* A part-paid sale shows what is still owed (QA loop 2026-12-03, L1 T-8) */}
        {r.paid != null && r.paid < r.total && <div className="rl b"><span>Balance due</span><span>{money(r.total - r.paid)}</span></div>}
        <hr />
        <p className="c">{boot.settings.receiptFooter}</p>
      </div>
      {r.change > 0 && !reprint && <p className="till-change">{tr('Give change: {amount}', { amount: money(r.change) })}</p>}
      <div className="till-row">
        <button className="till-btn" onClick={() => printReceipt(boot.settings.receiptWidth)}><Printer size={18} /> {tr('Print receipt')}</button>
        <button className="till-btn primary" onClick={onClose} autoFocus>{reprint ? tr('Close') : tr('Next customer')}</button>
      </div>
    </Modal>
  );
}
