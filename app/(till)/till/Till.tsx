'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, CloudOff, Cloud, Delete, LogOut, Minus, PauseCircle, Plus, Printer, Search, ShieldCheck, Trash2, Wallet, X } from 'lucide-react';
import { get, pinMatches, set, wipe } from '@/lib/till/local';

// The till (spec section 6): PIN unlock, cash session, cart, discounts with approval, split tenders,
// receipts, offline queue. Everything it does is an operation queued locally and synced in order; the
// server applies each once. Works offline for up to the configured hours (default 24).

type Perm = 'allow' | 'approval' | 'limited' | 'deny';
type Perms = Record<string, Perm>;
type Item = [number, string, string, string, string, number, boolean, number]; // id, product, variant, sku, barcode, price, tracked, available
type StaffOff = { id: number; name: string; code: string; language: string; roles: string[]; permissions: Perms; pinOffline: { salt: string; iterations: number; hash: string } };
type Boot = {
  till: { id: number; code: string; short: string; name: string; locationCode: string; allowOversell: boolean; lastSaleSeq: number };
  settings: { taxPercent: number; tenders: string[]; offlineLimitHours: number; discountFreePercent: number; idleLockSeconds: number; discrepancyThreshold: number; receiptWidth: string; receiptFooter: string };
  items: Item[];
  staff: StaffOff[];
  session: { clientId: string; number: string; openedAt: string; floatCents: number; training: boolean } | null;
  serverTime: string;
};
type User = { id: number; name: string; permissions: Perms };
type Line = { key: string; variantId: number | null; title: string; sku: string; unitPriceCents: number; listPriceCents: number | null; quantity: number; discountCents: number };
type Approval = { id?: number; number?: string; status: string; amountCents: number; approvedAmountCents?: number | null; offline?: { approverStaffId: number; decidedAt: string; reason: string } };
type Cart = { id: string; lines: Line[]; cartDiscountCents: number; customerName: string; customerPhone: string; approvals: Partial<Record<'discount' | 'custom_item', Approval>> };
type Pay = { method: 'cash' | 'bank_transfer' | 'wallet' | 'store_credit'; tender?: string; amountCents: number; tenderedCents?: number; reference?: string };
type Session = { id: string; number?: string; openedAt: string; floatCents: number; training: boolean };
type Op = { kind: string; id: string; [k: string]: unknown };
type Problem = { op: Op; error: string; code: string };
type Receipt = { number: string; at: string; staff: string; lines: Line[]; subtotal: number; discount: number; tax: number; total: number; payments: Pay[]; change: number; training: boolean; customer?: string; offline: boolean };

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const parseMoney = (s: string) => Math.round(Number(s.replace(/[^0-9.]/g, '') || 0) * 100);
const uuid = () => crypto.randomUUID();
const newCart = (): Cart => ({ id: uuid(), lines: [], cartDiscountCents: 0, customerName: '', customerPhone: '', approvals: {} });
const DISCOUNT_REASONS = ['Loyal customer', 'Bulk purchase', 'Damaged packaging', 'Price match', 'Staff purchase', 'Other'];
const CUSTOM_REASONS = ['Item not in system', 'Special price agreed', 'Price error on label', 'Other'];
const CASH_REASONS = ['Change float top-up', 'Banking', 'Petty cash purchase', 'Other'];
const TENDER_LABEL: Record<string, string> = { cash: 'Cash', bank_transfer: 'Bank transfer', store_credit: 'Store credit', wallet: 'Mobile wallet' };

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
  const [recent, setRecent] = useState<{ id: string; number: string; total: number; at: string; voided?: boolean }[]>([]);
  const [modal, setModal] = useState<null | 'pay' | 'approval' | 'cash' | 'close' | 'menu' | 'custom' | 'receipt'>(null);
  const [amountEdit, setAmountEdit] = useState<null | { title: string; cents: number; apply: (cents: number) => void }>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const lastActivity = useRef(Date.now());
  const syncing = useRef(false);

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(null), 3500); };

  // ---- Load local state ----
  useEffect(() => {
    (async () => {
      let key: string | null = null;
      try { key = localStorage.getItem('till-device-key'); } catch {}
      setDeviceKey(key);
      const [b, q, p, s, n, ls, r, pk, c] = await Promise.all([get<Boot>('boot'), get<Op[]>('queue'), get<Problem[]>('problems'), get<Session | null>('session'), get<number>('seq'), get<number>('lastSyncAt'), get<typeof recent>('recent'), get<Cart[]>('parked'), get<Cart>('cart')]);
      if (b) setBoot(b);
      setQueue(q ?? []); setProblems(p ?? []); setSession(s ?? null); setSeq(n ?? 0); setLastSyncAt(ls ?? 0); setRecent(r ?? []); setParked(pk ?? []); if (c) setCart(c);
      setOnline(navigator.onLine);
      setReady(true);
    })();
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    addEventListener('online', on);
    addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, []);

  useEffect(() => { if (ready) void set('queue', queue); }, [queue, ready]);
  useEffect(() => { if (ready) void set('problems', problems); }, [problems, ready]);
  useEffect(() => { if (ready) void set('session', session); }, [session, ready]);
  useEffect(() => { if (ready) void set('seq', seq); }, [seq, ready]);
  useEffect(() => { if (ready) void set('recent', recent.slice(0, 30)); }, [recent, ready]);
  useEffect(() => { if (ready) void set('parked', parked); }, [parked, ready]);
  useEffect(() => { if (ready) void set('cart', cart); }, [cart, ready]); // a reload or crash keeps the sale in progress

  // ---- Bootstrap and sync ----
  const refresh = useCallback(async () => {
    if (!deviceKey) return;
    try {
      const r = await api('/api/v1/till/bootstrap', deviceKey);
      if (!r.ok) return;
      const b = r.body as Boot;
      setBoot(b);
      await set('boot', b);
      setSeq((s) => Math.max(s, b.till.lastSaleSeq));
      // Adopt the server's open session if this device lost its own (reinstall)
      setSession((s) => s ?? (b.session ? { id: b.session.clientId, number: b.session.number, openedAt: b.session.openedAt, floatCents: b.session.floatCents, training: b.session.training } : null));
      setOnline(true);
    } catch { setOnline(false); }
  }, [deviceKey]);

  useEffect(() => { void refresh(); const t = setInterval(refresh, 10 * 60_000); return () => clearInterval(t); }, [refresh]);

  const sync = useCallback(async () => {
    if (!deviceKey || syncing.current || !queue.length) return;
    syncing.current = true;
    try {
      const batch = queue.slice(0, 100);
      const r = await api('/api/v1/till/sync', deviceKey, { method: 'POST', body: JSON.stringify({ ops: batch }) });
      if (!r.ok) { setOnline(r.status < 500 ? true : false); return; }
      const results = (r.body.results ?? []) as { id: string; ok: boolean; code?: string; error?: string; result?: { discrepancyCents?: number; expectedCents?: number } }[];
      const done = new Set(results.filter((x) => x.ok || x.code !== 'error').map((x) => x.id));
      const newProblems = results.filter((x) => !x.ok && x.code !== 'error').map((x) => ({ op: batch.find((o) => o.id === x.id)!, error: x.error ?? 'Rejected', code: x.code ?? 'rejected' }));
      for (const x of results) if (x.ok && x.result && 'discrepancyCents' in x.result) flash(`Session closed. Expected ${money(x.result.expectedCents ?? 0)}, ${x.result.discrepancyCents === 0 ? 'count matches' : `difference ${money(x.result.discrepancyCents ?? 0)}`}.`);
      setQueue((q) => q.filter((o) => !done.has(o.id)));
      if (newProblems.length) setProblems((p) => [...p, ...newProblems]);
      const now = Date.now();
      setLastSyncAt(now);
      await set('lastSyncAt', now);
      setOnline(true);
    } catch {
      setOnline(false);
    } finally {
      syncing.current = false;
    }
  }, [deviceKey, queue]);

  useEffect(() => { const t = setInterval(sync, 4000); return () => clearInterval(t); }, [sync]);
  useEffect(() => { if (!queue.length && deviceKey) { const t = setInterval(async () => { try { const r = await fetch('/api/v1/till/bootstrap', { method: 'HEAD' }); setOnline(r.status < 500); } catch { setOnline(false); } }, 15000); return () => clearInterval(t); } }, [queue.length, deviceKey]);

  // Idle lock (spec section 4: after 2 minutes idle)
  useEffect(() => {
    const bump = () => (lastActivity.current = Date.now());
    addEventListener('pointerdown', bump);
    addEventListener('keydown', bump);
    const t = setInterval(() => { if (user && boot && Date.now() - lastActivity.current > boot.settings.idleLockSeconds * 1000 && modal !== 'pay') setUser(null); }, 5000);
    return () => { removeEventListener('pointerdown', bump); removeEventListener('keydown', bump); clearInterval(t); };
  }, [user, boot, modal]);

  const enqueue = (op: Op) => setQueue((q) => [...q, op]);
  const offlineTooLong = !!boot && !online && lastSyncAt > 0 && Date.now() - lastSyncAt > boot.settings.offlineLimitHours * 3600_000;
  const can = (p: string) => user?.permissions[p] ?? 'deny';

  if (!ready) return <div className="till-center">Loading…</div>;
  if (!deviceKey || !boot) return <Setup onDone={async (k) => { try { localStorage.setItem('till-device-key', k); } catch {} setDeviceKey(k); }} deviceKey={deviceKey} onRetry={refresh} />;
  if (!user) return <Lock boot={boot} online={online} deviceKey={deviceKey} onUnlock={(u) => { lastActivity.current = Date.now(); setUser(u); }} />;

  // ---- Session ----
  if (!session) {
    return (
      <Shell boot={boot} user={user} online={online} queue={queue.length} problems={problems.length} onLock={() => setUser(null)}>
        <OpenSession canOpen={can('cash.session.open_close') === 'allow'} canTrain={can('training_mode.use') === 'allow'} onOpen={(floatCents, training) => {
          const s: Session = { id: uuid(), openedAt: new Date().toISOString(), floatCents, training };
          enqueue({ kind: 'open_session', id: s.id, staffId: user.id, at: s.openedAt, floatCents, training });
          setSession(s);
        }} />
      </Shell>
    );
  }

  // ---- Selling ----
  const t = totals(cart, boot.settings.taxPercent);
  const freeLimit = Math.floor((t.subtotal * boot.settings.discountFreePercent) / 100);
  const needDiscount = t.discount > 0 && can('discount.apply') === 'approval' && t.discount > freeLimit && !session.training;
  const needCustom = t.hasOverride && can('sale.custom_item') === 'approval' && !session.training;
  const okApproval = (a?: Approval, amount?: number) => !!a && (a.offline || ((a.status === 'approved' || a.status === 'approved_with_changes') && (a.approvedAmountCents ?? a.amountCents) >= (amount ?? 0)));
  const blockedBy = [needDiscount && !okApproval(cart.approvals.discount, t.discount) && 'discount', needCustom && !okApproval(cart.approvals.custom_item, t.overrideCents) && 'custom_item'].filter(Boolean) as ('discount' | 'custom_item')[];
  const deniedDiscount = t.discount > 0 && can('discount.apply') === 'deny';

  const addItem = (it: Item) => setCart((c) => {
    const existing = c.lines.find((l) => l.variantId === it[0] && l.unitPriceCents === it[5]);
    if (existing) return { ...c, lines: c.lines.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l)) };
    return { ...c, lines: [...c.lines, { key: uuid(), variantId: it[0], title: `${it[1]}${it[2] && it[2] !== 'Default Title' ? ` · ${it[2]}` : ''}`, sku: it[3], unitPriceCents: it[5], listPriceCents: it[5], quantity: 1, discountCents: 0 }] };
  });
  const updateLine = (key: string, patch: Partial<Line>) => setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)).filter((l) => l.quantity > 0), approvals: {} }));

  const complete = (pays: Pay[]) => {
    const at = new Date().toISOString();
    const next = Math.max(seq, boot.till.lastSaleSeq) + 1;
    const yy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili', year: 'numeric' }).format(new Date()).slice(2);
    const number = `${session.training ? 'TRN' : 'S'}-${boot.till.short}-${yy}-${String(next).padStart(6, '0')}`;
    const approvals = (Object.entries(cart.approvals) as ['discount' | 'custom_item', Approval][]);
    enqueue({
      kind: 'sale', id: cart.id, number, sessionId: session.id, staffId: user.id, at,
      lines: cart.lines.map((l) => ({ variantId: l.variantId, title: l.title, quantity: l.quantity, unitPriceCents: l.unitPriceCents, discountCents: l.discountCents })),
      cartDiscountCents: cart.cartDiscountCents, customer: { name: cart.customerName || undefined, phone: cart.customerPhone || undefined }, payments: pays, training: session.training, offline: !online,
      approvals: approvals.filter(([, a]) => a.id && !a.offline).map(([type, a]) => ({ type, id: a.id })),
      offlineApprovals: approvals.filter(([, a]) => a.offline).map(([type, a]) => ({ type, ...a.offline })),
    });
    setSeq(next);
    const paid = pays.reduce((n, p) => n + p.amountCents, 0);
    const change = pays.reduce((n, p) => n + Math.max(0, (p.tenderedCents ?? p.amountCents) - p.amountCents), 0);
    setReceipt({ number, at, staff: user.name, lines: cart.lines, subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total, payments: pays, change, training: session.training, customer: cart.customerName || cart.customerPhone || undefined, offline: !online });
    setRecent((r) => [{ id: cart.id, number, total: paid, at }, ...r]);
    // Local stock goes down too, so the next sale sees it
    setBoot((b) => b && { ...b, items: b.items.map((it) => { const l = cart.lines.find((x) => x.variantId === it[0]); return l ? ([...it.slice(0, 7), it[7] - l.quantity] as Item) : it; }) });
    setCart(newCart());
    setModal('receipt');
  };

  return (
    <Shell boot={boot} user={user} online={online} queue={queue.length} problems={problems.length} session={session} onLock={() => setUser(null)} onMenu={() => setModal('menu')}>
      {offlineTooLong && <div className="till-banner bad">This till has been offline longer than {boot.settings.offlineLimitHours} hours. Reconnect before selling.</div>}
      {session.training && <div className="till-banner warn">Training mode: nothing here changes stock, cash or reports.</div>}
      <div className="till-main">
        <Catalogue items={boot.items} onAdd={addItem} onCustom={() => setModal('custom')} canCustom={can('sale.custom_item') !== 'deny'} />
        <section className="till-cart" aria-label="Cart">
          <div className="till-cart-head">
            <b>Sale</b>
            <div className="till-row">
              {parked.length > 0 && <select aria-label="Parked sales" value="" onChange={(e) => { const p = parked.find((x) => x.id === e.target.value); if (p) { if (cart.lines.length) setParked((ps) => [...ps.filter((x) => x.id !== p.id), cart]); else setParked((ps) => ps.filter((x) => x.id !== p.id)); setCart(p); } }}>
                <option value="">Parked ({parked.length})</option>
                {parked.map((p) => <option key={p.id} value={p.id}>{p.customerName || p.customerPhone || 'Walk-in'} · {money(totals(p, boot.settings.taxPercent).total)}</option>)}
              </select>}
              <button className="till-icon" disabled={!cart.lines.length} onClick={() => { setParked((p) => [...p, cart]); setCart(newCart()); flash('Sale parked.'); }} title="Park this sale"><PauseCircle size={20} /></button>
              <button className="till-icon" disabled={!cart.lines.length} onClick={() => setCart(newCart())} title="Clear"><Trash2 size={20} /></button>
            </div>
          </div>
          <div className="till-lines">
            {cart.lines.map((l) => (
              <div className="till-line" key={l.key}>
                <div className="till-line-title">{l.title}<small>{l.sku}{l.listPriceCents != null && l.unitPriceCents !== l.listPriceCents && <> · was {money(l.listPriceCents)}</>}</small></div>
                <div className="till-qty">
                  <button onClick={() => updateLine(l.key, { quantity: l.quantity - 1 })} aria-label="One less"><Minus size={16} /></button>
                  <span>{l.quantity}</span>
                  <button onClick={() => updateLine(l.key, { quantity: l.quantity + 1 })} aria-label="One more"><Plus size={16} /></button>
                </div>
                <button className="till-price" onClick={() => setAmountEdit({ title: `Price each: ${l.title}`, cents: l.unitPriceCents, apply: (c) => updateLine(l.key, { unitPriceCents: c }) })} title="Change price">{money(l.unitPriceCents * l.quantity - l.discountCents)}</button>
              </div>
            ))}
            {!cart.lines.length && <p className="till-empty">Scan a barcode or search to add items.</p>}
          </div>
          <div className="till-cart-foot">
            <div className="till-fields">
              <input placeholder="Customer name" value={cart.customerName} onChange={(e) => setCart({ ...cart, customerName: e.target.value })} />
              <input placeholder="Phone" inputMode="tel" value={cart.customerPhone} onChange={(e) => setCart({ ...cart, customerPhone: e.target.value })} />
            </div>
            <div className="till-sum"><span>Subtotal</span><span>{money(t.subtotal)}</span></div>
            <div className="till-sum">
              <button className="till-link" disabled={!cart.lines.length || can('discount.apply') === 'deny'} onClick={() => setAmountEdit({ title: 'Discount on the whole sale', cents: cart.cartDiscountCents, apply: (c) => setCart((x) => ({ ...x, cartDiscountCents: Math.min(c, t.subtotal), approvals: {} })) })}>Discount</button>
              <span>{t.discount ? `−${money(t.discount)}` : '—'}</span>
            </div>
            {t.tax > 0 && <div className="till-sum"><span>Tax</span><span>{money(t.tax)}</span></div>}
            <div className="till-sum total"><span>Total</span><span>{money(t.total)}</span></div>
            {deniedDiscount && <p className="till-note bad">Your role can’t give discounts.</p>}
            {blockedBy.length > 0 && <button className="till-btn warn" onClick={() => setModal('approval')}><ShieldCheck size={18} /> {cart.approvals[blockedBy[0]]?.status === 'pending' ? 'Waiting for approval…' : `Needs approval: ${blockedBy.map((b) => (b === 'discount' ? 'discount' : 'price change')).join(' and ')}`}</button>}
            <button className="till-btn primary big" disabled={!cart.lines.length || blockedBy.length > 0 || deniedDiscount || offlineTooLong || t.total < 0} onClick={() => setModal('pay')}>Pay {money(t.total)}</button>
          </div>
        </section>
      </div>

      {modal === 'pay' && <PayModal total={t.total} tenders={boot.settings.tenders} online={online} onClose={() => setModal(null)} onPaid={complete} />}
      {modal === 'custom' && <CustomItem onClose={() => setModal(null)} onAdd={(title, cents) => { setCart((c) => ({ ...c, lines: [...c.lines, { key: uuid(), variantId: null, title, sku: 'CUSTOM', unitPriceCents: cents, listPriceCents: null, quantity: 1, discountCents: 0 }], approvals: {} })); setModal(null); }} />}
      {modal === 'approval' && <ApprovalModal deviceKey={deviceKey} online={online} staff={boot.staff} user={user} cart={cart} needs={blockedBy} amounts={{ discount: t.discount, custom_item: t.overrideCents }} session={session}
        onClose={() => setModal(null)} onUpdate={(type, a) => setCart((c) => ({ ...c, approvals: { ...c.approvals, [type]: a } }))} />}
      {modal === 'receipt' && receipt && <ReceiptView r={receipt} boot={boot} onClose={() => setModal(null)} />}
      {modal === 'menu' && <Menu boot={boot} user={user} online={online} queue={queue} problems={problems} recent={recent} session={session} lastSyncAt={lastSyncAt} deviceKey={deviceKey}
        onClose={() => setModal(null)} onCash={() => setModal('cash')} onCloseSession={() => setModal('close')} onSync={sync} onRefresh={refresh}
        onClearProblem={(i) => setProblems((p) => p.filter((_, j) => j !== i))}
        onVoid={(saleId, reason, approvalId) => { enqueue({ kind: 'void', id: uuid(), orderId: saleId, sessionId: session.id, staffId: user.id, at: new Date().toISOString(), reason, ...(approvalId ? { approvalId } : {}) }); setRecent((r) => r.map((x) => (x.id === saleId ? { ...x, voided: true } : x))); flash('Void sent.'); }} />}
      {modal === 'cash' && <CashModal user={user} online={online} deviceKey={deviceKey} session={session} onClose={() => setModal(null)} onDone={(op) => { enqueue(op); setModal(null); flash('Cash movement recorded.'); }} />}
      {modal === 'close' && <CloseModal onClose={() => setModal(null)} onCount={(counted, note) => { enqueue({ kind: 'close_session', id: uuid(), sessionId: session.id, staffId: user.id, at: new Date().toISOString(), countedCents: counted, note }); setSession(null); setModal(null); setUser(null); flash('Closing the session. The result shows once it syncs.'); }} />}
      {amountEdit && <AmountModal title={amountEdit.title} cents={amountEdit.cents} onClose={() => setAmountEdit(null)} onSave={(c) => { amountEdit.apply(c); setAmountEdit(null); }} />}
      {toast && <div className="till-toast" role="status">{toast}</div>}
    </Shell>
  );
}

function AmountModal({ title, cents, onClose, onSave }: { title: string; cents: number; onClose: () => void; onSave: (cents: number) => void }) {
  const [v, setV] = useState(cents ? (cents / 100).toFixed(2) : '');
  return (
    <Modal title={title} onClose={onClose}>
      <input className="till-input big" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onSave(parseMoney(v))} placeholder="0.00" autoFocus aria-label="Amount in dollars" />
      <div className="till-row">
        {cents > 0 && <button className="till-btn" onClick={() => onSave(0)}>Remove</button>}
        <button className="till-btn primary" style={{ flex: 1 }} onClick={() => onSave(parseMoney(v))}>Save</button>
      </div>
    </Modal>
  );
}

// ---- Pieces ----

function Shell({ boot, user, online, queue, problems, session, onLock, onMenu, children }: { boot: Boot; user: User; online: boolean; queue: number; problems: number; session?: Session; onLock: () => void; onMenu?: () => void; children: React.ReactNode }) {
  return (
    <div className="till">
      <header className="till-top">
        <img src="/assets/ml-logo-footer-wide.png" alt="Mr. Loriku" />
        <span className="till-chip">{boot.till.code}</span>
        {session && <span className="till-chip">{session.number ?? 'New session'}{session.training ? ' · training' : ''}</span>}
        <span className={`till-chip ${online ? 'ok' : 'bad'}`}>{online ? <Cloud size={14} /> : <CloudOff size={14} />} {online ? 'Online' : 'Offline'}{queue ? ` · ${queue} to send` : ''}</span>
        {problems > 0 && <button className="till-chip bad" onClick={onMenu}>{problems} need attention</button>}
        <span className="till-grow" />
        <span className="till-user">{user.name}</span>
        {onMenu && <button className="till-icon light" onClick={onMenu} title="Menu"><Banknote size={20} /></button>}
        <button className="till-icon light" onClick={onLock} title="Lock"><LogOut size={20} /></button>
      </header>
      {children}
    </div>
  );
}

function Setup({ deviceKey, onDone, onRetry }: { deviceKey: string | null; onDone: (k: string) => void; onRetry: () => void }) {
  const [k, setK] = useState('');
  return (
    <div className="till-center">
      <div className="till-card">
        <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" className="till-logo" />
        {deviceKey ? (
          <>
            <h1>Connecting…</h1>
            <p>This till needs to reach the server once to download products and staff.</p>
            <button className="till-btn primary" onClick={onRetry}>Try again</button>
          </>
        ) : (
          <>
            <h1>Set up this till</h1>
            <p>Register the till in the back office (Devices › Register a device, type Till), then enter the device key it shows.</p>
            <input className="till-input" value={k} onChange={(e) => setK(e.target.value.trim())} placeholder="Device key" autoFocus />
            <button className="till-btn primary" disabled={k.length < 20} onClick={() => onDone(k)}>Connect</button>
          </>
        )}
      </div>
    </div>
  );
}

function PinPad({ value, onChange, onEnter }: { value: string; onChange: (v: string) => void; onEnter: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key) && value.length < 4) onChange(value + e.key);
      else if (e.key === 'Backspace') onChange(value.slice(0, -1));
      else if (e.key === 'Enter') onEnter();
    };
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, [value, onChange, onEnter]);
  return (
    <>
      <div className="till-dots" aria-label={`${value.length} of 4 digits`}>{[0, 1, 2, 3].map((i) => <span key={i} className={i < value.length ? 'on' : ''} />)}</div>
      <div className="till-pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((d) => (
          d === '' ? <span key="blank" /> :
          <button key={d} onClick={() => (d === '⌫' ? onChange(value.slice(0, -1)) : value.length < 4 && onChange(value + d))} aria-label={d === '⌫' ? 'Delete' : d}>{d === '⌫' ? <Delete size={22} /> : d}</button>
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

function Lock({ boot, online, deviceKey, onUnlock }: { boot: Boot; online: boolean; deviceKey: string; onUnlock: (u: User) => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fails = useRef(0);
  const enter = useCallback(async () => {
    if (pin.length !== 4 || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (online) {
        const r = await api('/api/v1/till/unlock', deviceKey, { method: 'POST', body: JSON.stringify({ pin }) }).catch(() => null);
        if (r?.ok) return onUnlock({ id: r.body.staff.id, name: r.body.staff.name, permissions: r.body.permissions });
        if (r) { setError(r.status === 429 ? 'Too many tries. Wait 15 minutes.' : 'That PIN didn’t work.'); return; }
      }
      // Offline: check against the cached copies, with the same lockout locally
      if (fails.current >= 5) { setError('Too many tries. Wait for a Manager.'); return; }
      const s = await offlineMatch(boot.staff, pin);
      if (s) { fails.current = 0; return onUnlock({ id: s.id, name: s.name, permissions: s.permissions }); }
      fails.current++;
      setError('That PIN didn’t work.');
    } finally {
      setPin('');
      setBusy(false);
    }
  }, [pin, busy, online, deviceKey, boot.staff, onUnlock]);
  useEffect(() => { if (pin.length === 4) void enter(); }, [pin, enter]);
  return (
    <div className="till-center dark">
      <div className="till-card">
        <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" className="till-logo" />
        <h1>Enter your PIN</h1>
        <p className="till-muted">{boot.till.code} · {online ? 'Online' : 'Offline'}</p>
        <PinPad value={pin} onChange={setPin} onEnter={enter} />
        {error && <p className="till-note bad">{error}</p>}
      </div>
    </div>
  );
}

function OpenSession({ canOpen, canTrain, onOpen }: { canOpen: boolean; canTrain: boolean; onOpen: (floatCents: number, training: boolean) => void }) {
  const [float, setFloat] = useState('');
  return (
    <div className="till-center">
      <div className="till-card">
        <h1>Open the cash session</h1>
        {canOpen ? (
          <>
            <p>Count the cash in the drawer (the float) before the first sale.</p>
            <label className="till-label">Float counted<input className="till-input" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} placeholder="0.00" autoFocus /></label>
            <button className="till-btn primary" disabled={float === ''} onClick={() => onOpen(parseMoney(float), false)}>Open session</button>
          </>
        ) : <p className="till-note">Your role can’t open the cash drawer. Ask a Cashier or Manager.</p>}
        {canTrain && <button className="till-btn" onClick={() => onOpen(0, true)}>Practice in training mode</button>}
      </div>
    </div>
  );
}

function Catalogue({ items, onAdd, onCustom, canCustom }: { items: Item[]; onAdd: (i: Item) => void; onCustom: () => void; canCustom: boolean }) {
  const [q, setQ] = useState('');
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
    const exact = items.find((it) => it[4] === s || it[3].toLowerCase() === s.toLowerCase());
    if (exact) { onAdd(exact); setQ(''); }
    else if (results.length === 1) { onAdd(results[0]); setQ(''); }
  };
  useEffect(() => { input.current?.focus(); }, []);
  return (
    <section className="till-cat" aria-label="Products">
      <div className="till-search">
        <Search size={20} />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Scan a barcode, or type a name or SKU" aria-label="Search products" />
        {q && <button className="till-icon" onClick={() => setQ('')} aria-label="Clear search"><X size={18} /></button>}
      </div>
      <div className="till-results">
        {results.map((it) => (
          <button key={it[0]} className="till-result" onClick={() => { onAdd(it); input.current?.focus(); }}>
            <span><b>{it[1]}</b><small>{it[2] !== 'Default Title' ? it[2] : ''} {it[3] && `· ${it[3]}`}</small></span>
            <span className="till-result-right"><b>{money(it[5])}</b><small className={it[6] && it[7] <= 0 ? 'bad' : ''}>{it[6] ? `${it[7]} in stock` : 'service'}</small></span>
          </button>
        ))}
        {q.trim().length >= 2 && !results.length && <p className="till-empty">Nothing matches “{q}”.</p>}
        {q.trim().length < 2 && <p className="till-empty">{items.length.toLocaleString()} items ready, even offline.</p>}
      </div>
      {canCustom && <button className="till-btn" onClick={onCustom}>Custom item</button>}
    </section>
  );
}

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="till-modal-bg" onClick={onClose}>
      <div className={`till-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="till-modal-head"><b>{title}</b><button className="till-icon" onClick={onClose} aria-label="Close"><X size={20} /></button></div>
        {children}
      </div>
    </div>
  );
}

function CustomItem({ onClose, onAdd }: { onClose: () => void; onAdd: (title: string, cents: number) => void }) {
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  return (
    <Modal title="Custom item" onClose={onClose}>
      <label className="till-label">Description<input className="till-input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      <label className="till-label">Price<input className="till-input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></label>
      <button className="till-btn primary" disabled={!title.trim() || !price} onClick={() => onAdd(title.trim(), parseMoney(price))}>Add</button>
    </Modal>
  );
}

function PayModal({ total, tenders, online, onClose, onPaid }: { total: number; tenders: string[]; online: boolean; onClose: () => void; onPaid: (p: Pay[]) => void }) {
  const [pays, setPays] = useState<Pay[]>([]);
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const paid = pays.reduce((n, p) => n + p.amountCents, 0);
  const due = Math.max(0, total - paid);
  const options = [...new Set([...tenders, 'wallet'])].filter((m) => ['cash', 'bank_transfer', 'store_credit', 'wallet'].includes(m)) as Pay['method'][];
  const add = (method: Pay['method']) => {
    const entered = amount ? parseMoney(amount) : due;
    if (!entered) return;
    if (method === 'cash') setPays([...pays, { method, amountCents: Math.min(entered, due), tenderedCents: entered }]);
    else setPays([...pays, { method, amountCents: Math.min(entered, due), reference: ref || undefined }]);
    setAmount('');
    setRef('');
  };
  const change = pays.reduce((n, p) => n + Math.max(0, (p.tenderedCents ?? p.amountCents) - p.amountCents), 0);
  return (
    <Modal title={`Payment · ${money(total)}`} onClose={onClose} wide>
      <div className="till-pay">
        <div>
          <label className="till-label">Amount (leave blank for the rest: {money(due)})<input className="till-input big" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={(due / 100).toFixed(2)} autoFocus /></label>
          <label className="till-label">Reference (bank transfer, wallet)<input className="till-input" value={ref} onChange={(e) => setRef(e.target.value)} /></label>
          <div className="till-tenders">
            {options.map((m) => (
              <button key={m} className="till-btn" disabled={!due || (m === 'wallet' && !online)} onClick={() => add(m)} title={m === 'wallet' && !online ? 'Not available offline' : undefined}>
                {m === 'cash' ? <Banknote size={18} /> : <Wallet size={18} />} {TENDER_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
        <div className="till-pay-list">
          {pays.map((p, i) => (
            <div className="till-sum" key={i}><span>{TENDER_LABEL[p.method]}{p.reference ? ` · ${p.reference}` : ''}</span><span>{money(p.amountCents)} <button className="till-link" onClick={() => setPays(pays.filter((_, j) => j !== i))}>remove</button></span></div>
          ))}
          <div className="till-sum total"><span>Still due</span><span>{money(due)}</span></div>
          {change > 0 && <div className="till-sum change"><span>Change</span><span>{money(change)}</span></div>}
          <button className="till-btn primary big" disabled={due > 0} onClick={() => onPaid(pays)}>Complete sale</button>
          <button className="till-btn" disabled={!pays.length || due === 0} onClick={() => onPaid(pays)}>Part paid: complete and collect later</button>
        </div>
      </div>
    </Modal>
  );
}

function ApprovalModal({ deviceKey, online, staff, user, cart, needs, amounts, session, onClose, onUpdate }: {
  deviceKey: string; online: boolean; staff: StaffOff[]; user: User; cart: Cart; needs: ('discount' | 'custom_item')[]; amounts: Record<'discount' | 'custom_item', number>; session: Session;
  onClose: () => void; onUpdate: (type: 'discount' | 'custom_item', a: Approval) => void;
}) {
  const type = needs[0] ?? 'discount';
  const current = cart.approvals[type];
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const reasons = type === 'discount' ? DISCOUNT_REASONS : CUSTOM_REASONS;
  const amount = amounts[type];

  // Approved for enough: nothing left to do here
  useEffect(() => {
    if (current && (current.offline || ((current.status === 'approved' || current.status === 'approved_with_changes') && (current.approvedAmountCents ?? current.amountCents) >= amount))) onClose();
  }, [current, amount, onClose]);

  // Poll a pending request
  useEffect(() => {
    if (!current?.id || current.status !== 'pending') return;
    const t = setInterval(async () => {
      const r = await api(`/api/v1/till/approvals?ids=${current.id}`, deviceKey).catch(() => null);
      const a = r?.body?.approvals?.[0];
      if (a && a.status !== 'pending') onUpdate(type, { ...current, status: a.status, approvedAmountCents: a.approvedAmountCents });
    }, 3000);
    return () => clearInterval(t);
  }, [current, deviceKey, type, onUpdate]);

  const ask = async () => {
    setError(null);
    const r = await api('/api/v1/till/approvals', deviceKey, { method: 'POST', body: JSON.stringify({ action: 'request', staffId: user.id, type, refType: 'cart', refId: cart.id, amountCents: amount, details: { lines: cart.lines.length, total: amount, session: session.id }, reason, note, clientId: `${cart.id}:${type}`, sessionId: session.id }) }).catch(() => null);
    if (!r?.ok) return setError(r?.body?.error ?? 'Couldn’t reach the server. Use a Manager PIN instead.');
    onUpdate(type, { id: r.body.id, number: r.body.number, status: r.body.status, amountCents: amount });
  };

  // A Manager or Owner at the till enters their PIN
  const approveHere = async () => {
    setError(null);
    if (online && current?.id) {
      const r = await api('/api/v1/till/approvals', deviceKey, { method: 'POST', body: JSON.stringify({ action: 'decide_on_till', approvalId: current.id, pin, decision: 'approve' }) }).catch(() => null);
      setPin('');
      if (!r?.ok) return setError(r?.body?.error ?? 'Couldn’t approve.');
      return onUpdate(type, { ...current, status: r.body.status, approvedAmountCents: r.body.approvedAmountCents });
    }
    const s = await offlineMatch(staff, pin);
    setPin('');
    const perm = type === 'discount' ? 'discount.apply' : 'sale.custom_item';
    if (!s || s.id === user.id || s.permissions[perm] !== 'allow') return setError('That PIN isn’t a Manager’s or the Owner’s (and nobody approves their own request).');
    onUpdate(type, { status: 'approved', amountCents: amount, offline: { approverStaffId: s.id, decidedAt: new Date().toISOString(), reason: reason || reasons[0] } });
  };

  return (
    <Modal title={type === 'discount' ? `Approve a ${money(amount)} discount` : 'Approve a price change'} onClose={onClose}>
      {current?.status === 'pending' && <p className="till-note">Request {current.number} sent. Waiting for a Manager or the Owner… You can park this sale and serve the next customer.</p>}
      {current?.status === 'rejected' && <p className="till-note bad">Rejected. Change the sale or ask again.</p>}
      {(current?.status === 'approved' || current?.status === 'approved_with_changes') && (current.approvedAmountCents ?? amount) < amount && <p className="till-note bad">Approved for {money(current.approvedAmountCents ?? 0)} only. Lower it to that.</p>}
      {(!current || ['rejected', 'expired', 'cancelled'].includes(current.status)) && (
        <>
          <label className="till-label">Reason<select className="till-input" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Choose…</option>{reasons.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="till-label">Note<input className="till-input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {online && <button className="till-btn primary" disabled={!reason} onClick={ask}>Send request to Managers</button>}
        </>
      )}
      <div className="till-sep">or a Manager approves here</div>
      <PinPad value={pin} onChange={setPin} onEnter={approveHere} />
      <button className="till-btn" disabled={pin.length !== 4 || (!online && !reason) || (online && !current?.id)} onClick={approveHere}>Approve with Manager PIN</button>
      {online && !current?.id && <p className="till-muted small">Send the request first; then a Manager can approve it here with their PIN.</p>}
      {error && <p className="till-note bad">{error}</p>}
    </Modal>
  );
}

function CashModal({ user, online, deviceKey, session, onClose, onDone }: { user: User; online: boolean; deviceKey: string; session: Session; onClose: () => void; onDone: (op: Op) => void }) {
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [approval, setApproval] = useState<{ id: number; number: string; status: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [id] = useState(uuid);
  const needs = user.permissions['cash.session.adjust'] === 'approval' && !session.training;
  const denied = user.permissions['cash.session.adjust'] === 'deny';
  useEffect(() => {
    if (!approval || approval.status !== 'pending') return;
    const t = setInterval(async () => {
      const r = await api(`/api/v1/till/approvals?ids=${approval.id}`, deviceKey).catch(() => null);
      const a = r?.body?.approvals?.[0];
      if (a && a.status !== 'pending') setApproval({ ...approval, status: a.status });
    }, 3000);
    return () => clearInterval(t);
  }, [approval, deviceKey]);
  const cents = parseMoney(amount);
  const fullNote = [reason, note].filter(Boolean).join(': ');
  const ask = async () => {
    const r = await api('/api/v1/till/approvals', deviceKey, { method: 'POST', body: JSON.stringify({ action: 'request', staffId: user.id, type: 'cash_movement', refType: 'cash_movement', refId: id, amountCents: cents, details: { direction }, reason, note, clientId: `${id}:cash_movement`, sessionId: session.id }) }).catch(() => null);
    if (!r?.ok) return setError(r?.body?.error ?? 'Couldn’t reach the server.');
    setApproval({ id: r.body.id, number: r.body.number, status: r.body.status });
  };
  const approved = approval && (approval.status === 'approved' || approval.status === 'approved_with_changes');
  return (
    <Modal title="Cash in or out" onClose={onClose}>
      {denied ? <p className="till-note">Your role can’t move cash.</p> : (
        <>
          <div className="till-seg">{(['in', 'out'] as const).map((d) => <button key={d} aria-pressed={direction === d} onClick={() => setDirection(d)}>{d === 'in' ? 'Cash in' : 'Cash out'}</button>)}</div>
          {direction === 'out' && !online && <p className="till-note bad">Cash can’t be taken out while offline.</p>}
          <label className="till-label">Amount<input className="till-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="till-label">Reason<select className="till-input" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Choose…</option>{CASH_REASONS.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="till-label">Note<input className="till-input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {needs && !approved && (approval?.status === 'pending' ? <p className="till-note">Request {approval.number} sent. Waiting…</p> : <button className="till-btn warn" disabled={!cents || !reason || !online} onClick={ask}>Ask a Manager to approve</button>)}
          <button className="till-btn primary" disabled={!cents || !reason || (needs && !approved) || (direction === 'out' && !online)}
            onClick={() => onDone({ kind: 'cash_move', id, sessionId: session.id, staffId: user.id, at: new Date().toISOString(), direction, amountCents: cents, note: fullNote, approvalId: approval?.id, offline: !online })}>Record</button>
          {error && <p className="till-note bad">{error}</p>}
        </>
      )}
    </Modal>
  );
}

function CloseModal({ onClose, onCount }: { onClose: () => void; onCount: (counted: number, note?: string) => void }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  return (
    <Modal title="Close the cash session" onClose={onClose}>
      <p>Count all the cash in the drawer. The expected figure shows only after you enter your count.</p>
      <label className="till-label">Cash counted<input className="till-input big" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} autoFocus /></label>
      <label className="till-label">Note (needed if the count is off)<input className="till-input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <button className="till-btn primary" disabled={counted === ''} onClick={() => onCount(parseMoney(counted), note || undefined)}>Close session</button>
    </Modal>
  );
}

function Menu({ boot, user, online, queue, problems, recent, session, lastSyncAt, deviceKey, onClose, onCash, onCloseSession, onSync, onRefresh, onClearProblem, onVoid }: {
  boot: Boot; user: User; online: boolean; queue: Op[]; problems: Problem[]; recent: { id: string; number: string; total: number; at: string; voided?: boolean }[]; session: Session; lastSyncAt: number; deviceKey: string;
  onClose: () => void; onCash: () => void; onCloseSession: () => void; onSync: () => void; onRefresh: () => void; onClearProblem: (i: number) => void; onVoid: (id: string, reason: string, approvalId?: number) => void;
}) {
  // Cashiers and Sales Staff ask a Manager first; once approved, the void goes through with the approval
  const voidRule = user.permissions['sale.void'];
  const [asks, setAsks] = useState<Record<string, { id: number; number: string; status: string; reason: string; error?: string }>>({});
  const askVoid = async (r: { id: string; number: string; total: number }, reason: string) => {
    if (voidRule === 'allow') return onVoid(r.id, reason);
    const res = await api('/api/v1/till/approvals', deviceKey, { method: 'POST', body: JSON.stringify({ action: 'request', staffId: user.id, type: 'void', refType: 'order', refId: r.id, amountCents: r.total, details: { number: r.number }, reason, clientId: `${r.id}:void`, sessionId: session.id }) }).catch(() => null);
    setAsks((a) => ({ ...a, [r.id]: res?.ok ? { id: res.body.id, number: res.body.number, status: res.body.status, reason } : { id: 0, number: '', status: 'failed', reason, error: res?.body?.error ?? 'Couldn’t reach the server.' } }));
  };
  const checkVoid = async (saleId: string) => {
    const a = asks[saleId];
    const res = await api(`/api/v1/till/approvals?ids=${a.id}`, deviceKey).catch(() => null);
    const x = res?.body?.approvals?.[0];
    if (!x) return;
    if (x.status === 'approved' || x.status === 'approved_with_changes') { onVoid(saleId, a.reason, a.id); setAsks((m) => { const { [saleId]: _, ...rest } = m; void _; return rest; }); }
    else setAsks((m) => ({ ...m, [saleId]: { ...a, status: x.status } }));
  };
  return (
    <Modal title="Till" onClose={onClose} wide>
      <div className="till-menu">
        <div>
          <button className="till-btn" onClick={onCash}>Cash in or out</button>
          <button className="till-btn" onClick={onCloseSession} disabled={user.permissions['cash.session.open_close'] !== 'allow' && !session.training}>Close cash session</button>
          <button className="till-btn" onClick={() => { onSync(); onRefresh(); }} disabled={!online}>Sync now</button>
          <p className="till-muted small">{online ? 'Online' : 'Offline'} · {queue.length} waiting to send · last sync {lastSyncAt ? new Date(lastSyncAt).toLocaleTimeString() : 'never'} · {boot.items.length.toLocaleString()} items cached</p>
          {problems.length > 0 && (
            <>
              <h3>Need attention</h3>
              {problems.map((p, i) => (
                <div key={i} className="till-problem"><b>{String(p.op.kind).replace('_', ' ')} {String(p.op.number ?? '')}</b><span>{p.error}</span><button className="till-link" onClick={() => onClearProblem(i)}>Dismiss</button></div>
              ))}
            </>
          )}
        </div>
        <div>
          <h3>Recent sales</h3>
          {recent.slice(0, 12).map((r) => (
            <div key={r.id} className="till-sum">
              <span>{r.number}<small> · {new Date(r.at).toLocaleTimeString()}</small></span>
              <span>{money(r.total)} {r.voided ? <em>voided</em> : asks[r.id] && asks[r.id].status !== 'failed' && asks[r.id].status !== 'rejected' ? (
                <small>{asks[r.id].number} {asks[r.id].status.replace(/_/g, ' ')} <button className="till-link" onClick={() => void checkVoid(r.id)}>Check</button></small>
              ) : voidRule && voidRule !== 'deny' && online && (
                <>{asks[r.id] && <small>{asks[r.id].error ?? `${asks[r.id].number} ${asks[r.id].status}`} </small>}<select className="till-input small" value="" aria-label={voidRule === 'allow' ? 'Void this sale' : 'Ask to void this sale'} onChange={(e) => e.target.value && void askVoid(r, e.target.value)}><option value="">{voidRule === 'allow' ? 'Void…' : 'Ask to void…'}</option>{['Wrong items', 'Customer changed mind', 'Payment problem', 'Duplicate sale'].map((x) => <option key={x}>{x}</option>)}</select></>
              )}</span>
            </div>
          ))}
          {!recent.length && <p className="till-muted">No sales yet on this till.</p>}
        </div>
      </div>
    </Modal>
  );
}

function ReceiptView({ r, boot, onClose }: { r: Receipt; boot: Boot; onClose: () => void }) {
  return (
    <Modal title="Sale complete" onClose={onClose}>
      <div className={`till-receipt w${boot.settings.receiptWidth}`} id="receipt">
        <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" />
        <p className="c">Mr. Loriku · {boot.till.locationCode}</p>
        {r.training && <p className="c"><b>TRAINING: NOT A SALE</b></p>}
        <p>{r.number}<br />{new Date(r.at).toLocaleString('en-AU', { timeZone: 'Asia/Dili' })}<br />Served by {r.staff}{r.customer && <><br />Customer: {r.customer}</>}</p>
        <hr />
        {r.lines.map((l) => (
          <div key={l.key} className="rl"><span>{l.quantity} × {l.title}</span><span>{money(l.unitPriceCents * l.quantity - l.discountCents)}</span></div>
        ))}
        <hr />
        <div className="rl"><span>Subtotal</span><span>{money(r.subtotal)}</span></div>
        {r.discount > 0 && <div className="rl"><span>Discount</span><span>−{money(r.discount)}</span></div>}
        {r.tax > 0 && <div className="rl"><span>Tax</span><span>{money(r.tax)}</span></div>}
        <div className="rl b"><span>Total</span><span>{money(r.total)}</span></div>
        {r.payments.map((p, i) => <div className="rl" key={i}><span>{TENDER_LABEL[p.method]}</span><span>{money(p.tenderedCents ?? p.amountCents)}</span></div>)}
        {r.change > 0 && <div className="rl b"><span>Change</span><span>{money(r.change)}</span></div>}
        <hr />
        <p className="c">{boot.settings.receiptFooter}</p>
      </div>
      {r.change > 0 && <p className="till-change">Give change: {money(r.change)}</p>}
      <div className="till-row">
        <button className="till-btn" onClick={() => window.print()}><Printer size={18} /> Print receipt</button>
        <button className="till-btn primary" onClick={onClose} autoFocus>Next customer</button>
      </div>
    </Modal>
  );
}
