'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Lang } from '@/lib/i18n';
import { common } from '@/lib/i18n/tet/common';
import { inventory } from '@/lib/i18n/tet/inventory';
import { sales } from '@/lib/i18n/tet/sales';
import { makeTrFrom } from '@/lib/i18n/tr-core';
import { phone as fmtPhone } from '@/lib/format';

// Proof of delivery on the driver's phone. A signed record goes into a queue kept on the phone
// (localStorage) and is posted to /api/dockets/<id>/deliver whenever there is signal: on load, when the
// phone comes back online, and every 30 seconds while something waits. Each record carries its own
// clientId, so sending it twice is harmless. Business errors (422, final) are dropped from the queue and
// shown; network errors and sign-in problems keep the record queued.

type Docket = { id: number; number: string; status: string; orderNumber: string; customer: string; phone: string | null; address: string | null; packages: number; receivedByName: string | null };
type Line = { id: number; title: string; sku: string | null; quantity: number };
type ExceptionType = 'short' | 'damaged' | 'refused';
type Exception = { type: ExceptionType | ''; quantity: number; note: string };
type DeliveryRecord = {
  clientId: string;
  receivedByName: string;
  signature: string;
  photos: string[];
  deliveredAt: string;
  notes?: string;
  exceptions: { docketLineId: number; type: ExceptionType; quantity: number; note?: string }[];
};
type Queued = { docketId: number; docketNumber: string; savedAt: string; record: DeliveryRecord };
type Dropped = { docketNumber: string; docketId: number; error: string };

const KEY = 'ml-docket-deliveries-v1';
const MAX_PHOTOS = 6;
const PHOTO_MAX_SIDE = 1280;

function loadQueue(): Queued[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as Queued[]).filter((q) => q && typeof q.docketId === 'number' && q.record?.clientId) : [];
  } catch {
    return [];
  }
}

/** Returns false when the phone would not keep it (private mode, storage full). */
function saveQueue(items: Queued[]): boolean {
  try {
    if (items.length) window.localStorage.setItem(KEY, JSON.stringify(items));
    else window.localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    const b = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
}

/** Shrinks a photo to at most 1280 px on its long side and returns a JPEG data URL. */
async function shrinkPhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('That file isn’t a photo the phone can read.'));
      i.src = url;
    });
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('This phone can’t prepare photos.');
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function SignDelivery({ docket, lines, lang, unpaid = null }: { docket: Docket; lines: Line[]; lang: Lang; unpaid?: string | null }) {
  // Messages are kept in English (they can come from the server) and translated where they are shown
  const tr = useMemo(() => makeTrFrom(lang, { ...common, ...sales, ...inventory }), [lang]);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [exceptions, setExceptions] = useState<Record<number, Exception>>({});
  const [hasInk, setHasInk] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [queue, setQueue] = useState<Queued[]>([]);
  const queueRef = useRef<Queued[]>([]);
  const [stored, setStored] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentHere, setSentHere] = useState(false);
  const [dropped, setDropped] = useState<Dropped[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const flushing = useRef(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);

  const setQ = useCallback((items: Queued[]) => {
    queueRef.current = items;
    setQueue(items);
    setStored(saveQueue(items));
  }, []);

  // ---- Sending ----

  const flush = useCallback(async () => {
    if (flushing.current || !queueRef.current.length) return;
    flushing.current = true;
    setSending(true);
    try {
      for (const item of [...queueRef.current]) {
        let res: Response;
        try {
          res = await fetch(`/api/dockets/${item.docketId}/deliver`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item.record), credentials: 'same-origin' });
        } catch {
          setProblem(null);
          break; // no signal: try again later
        }
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; final?: boolean };
        const remove = () => setQ(queueRef.current.filter((q) => q.record.clientId !== item.record.clientId));
        if (res.ok) {
          remove();
          if (item.docketId === docket.id) setSentHere(true);
          setProblem(null);
        } else if (res.status === 401) {
          setProblem('Sign in again to send. The delivery stays saved on this phone.');
          break;
        } else if (body.final || res.status === 400 || res.status === 413) {
          // Won't fix itself on retry: drop it and say why
          remove();
          setDropped((d) => [...d, { docketId: item.docketId, docketNumber: item.docketNumber, error: body.error ?? 'The delivery was not accepted.' }]);
        } else if (res.status === 403) {
          setProblem('Your role can’t record deliveries. Ask a Manager to sign in on this phone. The delivery stays saved.');
          break;
        } else {
          setProblem('The server didn’t answer properly. It will try again.');
          break;
        }
      }
    } finally {
      flushing.current = false;
      setSending(false);
    }
  }, [docket.id, setQ]);

  // Keep this page available offline: the worker caches it, then this page is fetched once through it
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
    navigator.serviceWorker.register('/dockets-sw.js', { scope: '/staff/dockets/' })
      .then(() => navigator.serviceWorker.ready)
      .then(() => fetch(window.location.pathname, { credentials: 'same-origin' }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const items = loadQueue();
    queueRef.current = items;
    setQueue(items);
    setOnline(navigator.onLine);
    void flush();
    const goOnline = () => { setOnline(true); void flush(); };
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    const timer = window.setInterval(() => { if (queueRef.current.length && navigator.onLine) void flush(); }, 30_000);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.clearInterval(timer);
    };
  }, [flush]);

  // Kept only in memory: warn before the page closes
  useEffect(() => {
    if (stored || !queue.length) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [stored, queue.length]);

  // ---- Signature pad ----

  const prepareCanvas = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth, h = c.clientHeight;
    c.width = Math.round(w * ratio);
    c.height = Math.round(h * ratio);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111';
    setHasInk(false);
  }, []);

  const showForm = docket.status === 'dispatched' && !sentHere && !queue.some((q) => q.docketId === docket.id);
  useEffect(() => { if (showForm) prepareCanvas(); }, [showForm, prepareCanvas]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const p = point(e);
    last.current = p;
    const ctx = e.currentTarget.getContext('2d');
    if (ctx) { ctx.beginPath(); ctx.arc(p.x, p.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = '#111'; ctx.fill(); }
    setHasInk(true);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = e.currentTarget.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };
  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    drawing.current = false;
    last.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  // ---- Photos ----

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setPhotoBusy(true);
    setFormError(null);
    try {
      const room = MAX_PHOTOS - photos.length;
      const picked = Array.from(files).slice(0, Math.max(0, room));
      const out: string[] = [];
      for (const f of picked) out.push(await shrinkPhoto(f));
      setPhotos((p) => [...p, ...out].slice(0, MAX_PHOTOS));
      if (files.length > room) setFormError(`Up to ${MAX_PHOTOS} photos per delivery.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'That photo couldn’t be added.');
    } finally {
      setPhotoBusy(false);
    }
  };

  // ---- Submit ----

  const setEx = (lineId: number, patch: Partial<Exception>) => setExceptions((x) => ({ ...x, [lineId]: { ...(x[lineId] ?? { type: '', quantity: 1, note: '' }), ...patch } }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) return setFormError('Enter the name of the person who received it.');
    if (!hasInk || !canvasRef.current) return setFormError('Ask them to sign in the box.');
    // Tell the driver instead of quietly changing a quantity that doesn't fit the line (29 Nov test, R2-L4)
    const bad = lines.find((l) => {
      const x = exceptions[l.id];
      return x?.type && (!Number.isInteger(x.quantity) || x.quantity < 1 || x.quantity > l.quantity);
    });
    if (bad) return setFormError(tr('{title}: {n} were sent, so enter between 1 and {n} items with a problem.', { title: bad.title, n: bad.quantity }));
    const ex = lines.flatMap((l) => {
      const x = exceptions[l.id];
      if (!x?.type) return [];
      return [{ docketLineId: l.id, type: x.type, quantity: x.quantity, note: x.note.trim() || undefined }];
    });
    const record: DeliveryRecord = {
      clientId: newId(),
      receivedByName: name.trim(),
      signature: canvasRef.current.toDataURL('image/png'),
      photos,
      deliveredAt: new Date().toISOString(),
      notes: notes.trim() || undefined,
      exceptions: ex,
    };
    setDropped((d) => d.filter((x) => x.docketId !== docket.id));
    setQ([...queueRef.current, { docketId: docket.id, docketNumber: docket.number, savedAt: record.deliveredAt, record }]);
    void flush();
  };

  const mine = queue.find((q) => q.docketId === docket.id);
  const others = queue.filter((q) => q.docketId !== docket.id);
  const myDrop = dropped.find((d) => d.docketId === docket.id);

  return (
    <div className="sg">
      <style>{`
        body.adm { background: #f4f4f4; }
        .sg { max-width: 560px; margin: 0 auto; padding: 16px 16px 40px; font-size: 16px; }
        .sg h1 { font-size: 22px; margin: 4px 0 2px; }
        .sg h2 { font-size: 17px; margin: 22px 0 8px; }
        .sg-card { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; margin-top: 14px; }
        .sg label { display: block; font-weight: 600; margin-bottom: 6px; }
        .sg input[type=text], .sg input[type=number], .sg textarea, .sg select { width: 100%; min-height: 48px; font: inherit; font-size: 16px; padding: 10px 12px; border: 1px solid #c8c8c8; border-radius: 10px; background: #fff; box-sizing: border-box; }
        .sg textarea { min-height: 80px; }
        .sg-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 10px 18px; font: inherit; font-weight: 600; border-radius: 10px; border: 1px solid var(--ink); background: var(--ink); color: #fff; cursor: pointer; text-decoration: none; }
        .sg-btn.ghost { background: #fff; color: var(--ink); }
        .sg-btn.wide { width: 100%; margin-top: 18px; font-size: 17px; }
        .sg-btn:disabled { opacity: .5; }
        .sg-pad { position: relative; }
        .sg-pad canvas { display: block; width: 100%; height: 200px; border: 2px dashed #bbb; border-radius: 12px; background: #fff; touch-action: none; }
        .sg-pad .sg-btn { position: absolute; right: 8px; top: 8px; min-height: 44px; }
        .sg-hint { color: #666; font-size: 14px; margin-top: 4px; }
        .sg-line { border-top: 1px solid var(--line); padding-top: 12px; margin-top: 12px; }
        .sg-line:first-child { border-top: 0; padding-top: 0; margin-top: 0; }
        .sg-ex { display: grid; grid-template-columns: 1fr 96px; gap: 8px; margin-top: 8px; }
        .sg-photos { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 10px; }
        .sg-photos div { position: relative; }
        .sg-photos img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 8px; display: block; }
        .sg-photos button { position: absolute; right: 4px; top: 4px; min-width: 44px; min-height: 44px; border-radius: 22px; border: 0; background: rgba(0,0,0,.65); color: #fff; font: inherit; font-size: 13px; }
        .sg-file { position: absolute; opacity: 0; width: 1px; height: 1px; }
        .sg-status { border-radius: 12px; padding: 16px; margin-top: 14px; font-weight: 600; }
        .sg-status.wait { background: #fff6dd; border: 1px solid #f0d58a; }
        .sg-status.ok { background: #e6f6ea; border: 1px solid #a6dcb3; }
        .sg-status.bad { background: #fde8e8; border: 1px solid #f1b0b0; }
        .sg-status p { font-weight: 400; margin: 6px 0 0; }
      `}</style>

      <a className="adm-back" href={`/staff/dockets/${docket.id}`}>{tr('Back')}</a>
      <h1>{tr('Sign for delivery')}</h1>
      <div className="adm-muted">{docket.number} · {tr('order {number}', { number: docket.orderNumber })} · {docket.packages === 1 ? tr('{n} package', { n: docket.packages }) : tr('{n} packages', { n: docket.packages })}</div>
      <div className="sg-card">
        <b>{docket.customer}</b>
        {docket.phone && <div><a href={`tel:${docket.phone}`}>{fmtPhone(docket.phone)}</a></div>}{/* +670 7723 4567 (QA loop 2026-12-03, L1 O-22) */}
        {docket.address && <div style={{ whiteSpace: 'pre-line' }}>{docket.address}</div>}
      </div>

      {!online && <div className="sg-status wait">{tr('No signal right now.')}<p>{tr('You can still sign. The delivery is saved on this phone and sent when you are back online.')}</p></div>}

      {mine && (
        <div className="sg-status wait">
          {sending ? tr('Sending…') : tr('Saved on this phone, will send when online.')}
          <p>{tr('Received by {name}', { name: mine.record.receivedByName })}{mine.record.exceptions.length ? ` · ${mine.record.exceptions.length === 1 ? tr('{n} item with a problem', { n: 1 }) : tr('{n} items with a problem', { n: mine.record.exceptions.length })}` : ''}. {tr('Keep this page or come back to it later; it sends by itself.')}</p>
          {!stored && <p><b>{tr('This phone couldn’t store it.')}</b> {tr('Keep this page open until it says Delivery recorded.')}</p>}
          {problem && <p>{tr.msg(problem)}</p>}
          {!sending && online && <button type="button" className="sg-btn ghost" style={{ marginTop: 12 }} onClick={() => void flush()}>{tr('Try sending now')}</button>}
        </div>
      )}
      {sentHere && !mine && <div className="sg-status ok">{tr('Delivery recorded.')}<p>{/* not "Sent.", which read like dispatch (QA loop 2026-12-03, L1 O-22) */}{tr('The delivery is recorded and the customer is told.')}</p></div>}
      {myDrop && <div className="sg-status bad">{tr('Not accepted: {error}', { error: tr.msg(myDrop.error) })}<p>{tr('Nothing was recorded for this docket. Check with the shop, then sign again if needed.')}</p></div>}
      {dropped.filter((d) => d.docketId !== docket.id).map((d, i) => <div key={i} className="sg-status bad">{tr('{number} was not accepted: {error}', { number: d.docketNumber, error: tr.msg(d.error) })}</div>)}
      {others.length > 0 && <div className="sg-status wait">{others.length === 1 ? tr('{n} other delivery saved on this phone: {numbers}.', { n: 1, numbers: others.map((q) => q.docketNumber).join(', ') }) : tr('{n} other deliveries saved on this phone: {numbers}.', { n: others.length, numbers: others.map((q) => q.docketNumber).join(', ') })}{problem && !mine && <p>{tr.msg(problem)}</p>}</div>}

      {!showForm && !mine && !sentHere && (
        docket.status === 'draft' ? <div className="sg-status bad">{tr('This docket hasn’t been dispatched yet.')}<p>{tr('Dispatch it in the back office before it leaves.')}</p></div>
          : docket.status === 'cancelled' ? <div className="sg-status bad">{tr('This docket was cancelled.')}</div>
            : <div className="sg-status ok">{docket.receivedByName ? tr('Already delivered, signed by {name}.', { name: docket.receivedByName }) : tr('Already delivered.')}</div>
      )}

      {/* (Han, 3 Dec 2026: unpaid orders don't leave) the driver sees it before asking for a signature */}
      {showForm && unpaid && <div className="sg-status bad" role="alert">{tr.msg(unpaid)}</div>}

      {showForm && (
        <form onSubmit={submit} noValidate>
          <h2>{tr('What was delivered')}</h2>
          <div className="sg-card">
            {lines.map((l) => {
              const x = exceptions[l.id];
              return (
                <div key={l.id} className="sg-line">
                  <div><b>{l.quantity} ×</b> {l.title}{l.sku && <div className="sg-hint">{l.sku}</div>}</div>
                  <div className="sg-ex">
                    <select value={x?.type ?? ''} onChange={(e) => setEx(l.id, { type: e.target.value as Exception['type'] })} aria-label={tr('Problem with {item}', { item: l.title })}>
                      <option value="">{tr('All received')}</option>
                      <option value="short">{tr('Short (missing)')}</option>
                      <option value="damaged">{tr('Damaged')}</option>
                      <option value="refused">{tr('Refused')}</option>
                    </select>
                    {x?.type ? <input type="number" inputMode="numeric" min={1} max={l.quantity} value={x.quantity} onChange={(e) => setEx(l.id, { quantity: Number(e.target.value) })} aria-label={tr('How many')} /> : <span />}
                  </div>
                  {x?.type && <input type="text" style={{ marginTop: 8 }} value={x.note} maxLength={300} onChange={(e) => setEx(l.id, { note: e.target.value })} placeholder={tr('What happened (optional)')} aria-label={tr('Note for {item}', { item: l.title })} />}
                </div>
              );
            })}
          </div>

          <h2>{tr('Received by')}</h2>
          <label htmlFor="sg-name" className="adm-muted" style={{ fontWeight: 400 }}>{tr('Name of the person receiving')}</label>
          <input id="sg-name" type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={200} required />

          <h2>{tr('Signature')}</h2>
          <div className="sg-pad">
            <canvas ref={canvasRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} aria-label={tr('Signature pad: sign with a finger')} role="img" />
            <button type="button" className="sg-btn ghost" onClick={prepareCanvas}>{tr('Clear')}</button>
          </div>
          <div className="sg-hint">{tr('Ask the receiver to sign with a finger.')}</div>

          <h2>{tr('Photos (optional)')}</h2>
          <label className="sg-btn ghost" style={{ display: 'inline-flex', fontWeight: 600, margin: 0, position: 'relative' }}>
            {photoBusy ? tr('Preparing…') : tr('Take or add a photo')}
            <input className="sg-file" type="file" accept="image/*" capture="environment" multiple disabled={photoBusy || photos.length >= MAX_PHOTOS} onChange={(e) => { void addPhotos(e.target.files); e.target.value = ''; }} />
          </label>
          {photos.length > 0 && (
            <div className="sg-photos">
              {photos.map((p, i) => (
                <div key={i}>
                  <img src={p} alt={tr('Photo {n}', { n: i + 1 })} />
                  <button type="button" onClick={() => setPhotos((ps) => ps.filter((_, j) => j !== i))} aria-label={tr('Remove photo {n}', { n: i + 1 })}>{tr('Remove')}</button>
                </div>
              ))}
            </div>
          )}

          <h2>{tr('Notes (optional)')}</h2>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder={tr('For example: left with security at the gate')} aria-label={tr('Notes')} />

          {formError && <div className="sg-status bad" role="alert">{tr.msg(formError)}</div>}
          <button className="sg-btn wide" disabled={photoBusy}>{tr('Save delivery')}</button>
        </form>
      )}
    </div>
  );
}
