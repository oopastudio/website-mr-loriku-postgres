'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useCart } from '@/lib/cart';
import { GarmentViews, garmentHex, garmentShape, spotView } from './GarmentViews.client';
import { Select } from '@/components/ui/Select.client';
import { dotBackground } from '@/lib/colour-dots';
import { LeaveConfirm, useLeaveGuard } from './LeaveConfirm.client';
import type { EmbProduct, EmbProductHit } from '@/app/api/embroidery/products/route';
import {
  EMB_GROUP, EMB_JOB, MAX_ITEMS, MAX_LOGOS, MAX_POSITIONS, NAME_MAX, OWN_TYPES, PNG_ONLY, TEXT_MAX, looksLikePng, mergeLogoCards, money,
  sizeCm, sizeFraction, sizeWords, placementCm, spotAreaCm, TEXT_LETTER_CM, logoSizeFits,
  OWN_SLEEVE_CHOICE, SLEEVE_LABELS, defaultSleeve, garmentStyle, ownStyle as styleOfType, hatKind, hatPositions,
  threadChoices, threadHex,
  type EmbJob, type EmbPrices, type LogoSource, type Sleeve,
} from '@/lib/embroidery-shared';

// The embroidery order flow (Han, 3 Dec 2026): 1. what to embroider (store items, or the customer's own items
// dropped off at the shop), 2. the design (logo, text, positions, size), 3. review the price and add to cart.
// Everything becomes ordinary cart lines (garments + embroidery service lines) tied together by a group id;
// checkout turns each group into one customisation job, and staff send a proof before anything is stitched.

type Kind = 'store' | 'own';
// One logo card being set up (Han, 3 Dec 2026: an order can have several logos, each with its own file and size).
// (Han, 3 Dec 2026: one spot per logo or text) A card goes on one spot; "same" reuses an earlier card's logo (`same`
// is that card's id), with its file and size and no second setup fee.
type LogoDraft = { id: number; source: LogoSource | 'same'; same: number | null; saved?: number | null; file: { path: string; name: string } | null; preview: string | null; size: number | null; position: string | null };
// One text card: the same text on every item, or a name per item, on one spot
type TextDraft = { id: number; mode: 'same' | 'each'; text: string; names: Record<string, string>; paste: string; size: number | null; position: string | null; colour: string | null }; // colour: thread name, null = the best for the garment
type Card = { kind: 'logo' | 'text'; id: number };
// A logo saved on the customer's account (Han, 4 Dec 2026)
type SavedPick = { id: number; name: string; url: string; setUp: boolean };
type Step = 1 | 2 | 3;
// (Han, 3 Dec 2026: friendlier embroidery flow) a step's first problem: the message, the field to focus, its card
type Problem = { msg: string; focus: string; card?: Card };
// Smooth scrolling only when the customer hasn't asked for less motion
const scrollMode = (): ScrollBehavior => (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

const LOGO_MAX_MB = 15; // app/api/embroidery/_logos.ts LOGO_MAX_BYTES
const colourIndex = (p: EmbProduct) => p.options.findIndex((o) => /colou?r/i.test(o));
const img = (src: string | null, w = 160) => (src ? `${src}${src.includes('?') ? '&' : '?'}width=${w}` : null);

export function EmbroideryWizard({ prices, storePositions, start }: { prices: EmbPrices; storePositions: string[]; start: { product: string | null; variant: number | null; qty?: number } }) {
  const cart = useCart();
  const top = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step>(1);
  const [kind, setKind] = useState<Kind | null>(start.product ? 'store' : null);
  const [error, setError] = useState('');
  // (Han, 3 Dec 2026: friendlier embroidery flow) a problem found by Continue or Review price, kept apart from other
  // messages so it can go away by itself once fixed
  const [problem, setProblem] = useState<Problem | null>(null);
  const [added, setAdded] = useState(false);

  // Step 1: store items
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<EmbProductHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [chosen, setChosen] = useState<EmbProduct[]>([]);
  const [colour, setColour] = useState<Record<string, string>>({});
  const [qty, setQty] = useState<Record<number, number>>({});
  // Step 1: own items
  const [ownType, setOwnType] = useState(OWN_TYPES[0].id);
  const [ownCount, setOwnCount] = useState(1);
  const [ownDesc, setOwnDesc] = useState('');
  // (Han, 3 Dec 2026: garment styles) a T-shirt's, polo's or work shirt's sleeves, for the preview and for staff
  const [ownSleeves, setOwnSleeves] = useState<Record<string, Sleeve>>({});

  // Step 2: design
  // (Han, 3 Dec 2026: one spot per logo or text) every logo card and every text card goes on exactly one spot. To put
  // one logo in two places the customer adds another logo card and picks "The same logo as Logo 1".
  // (Han, 3 Dec 2026) The design step starts empty: the customer adds a logo, text, or both
  const logoSeq = useRef(0);
  const textSeq = useRef(0);
  const [logos, setLogos] = useState<LogoDraft[]>([]);
  const [texts, setTexts] = useState<TextDraft[]>([]);
  const [active, setActive] = useState<Card | null>(null); // the card that tapping the drawing places
  const [uploading, setUploading] = useState<number | null>(null); // id of the logo being uploaded
  // (Han, 3 Dec 2026) The position the preview is zoomed in on
  const [zoom, setZoom] = useState<{ pos: string } | null>(null);
  const [nameAt, setNameAt] = useState(0); // which name the preview shows (Han, 3 Dec 2026)

  // Ask before leaving once the customer has entered something, until it's in the cart
  const progress = !added && (step > 1 || Object.values(qty).some((n) => n > 0) || ownDesc.trim() !== '' || (kind === 'own' && ownCount !== 1));
  // Browser Back goes to the previous step first (QA loop 2026-12-03, W4-11)
  const guard = useLeaveGuard(progress, () => {
    if (step === 1) return false;
    go((step - 1) as Step);
    return true;
  });

  const loaded = useRef(new Set<string>());
  const loadProduct = async (handle: string, variant?: number | null) => {
    if (loaded.current.has(handle)) return;
    loaded.current.add(handle);
    const r = await fetch(`/api/embroidery/products?handle=${encodeURIComponent(handle)}`);
    const d = (await r.json()) as { ok: boolean; product?: EmbProduct; error?: string };
    if (!d.ok || !d.product) {
      loaded.current.delete(handle);
      return setError(d.error ?? 'That item can’t be embroidered here.');
    }
    const p = d.product;
    const ci = colourIndex(p);
    const v = p.variants.find((x) => x.id === variant) ?? p.variants.find((x) => x.available);
    setChosen((c) => [p, ...c]); // newest on top (Han, 10 Dec 2026)
    if (ci >= 0 && v) setColour((c) => ({ ...c, [p.handle]: v.options[ci] }));
    if (variant && v?.id === variant && v.available) setQty((x) => ({ ...x, [v.id]: x[v.id] || start.qty || 1 }));
    setQ('');
    setHits([]);
  };

  // (Han, 4 Dec 2026) The signed-in customer's saved logos: pick one instead of uploading. A logo staff have set up
  // pays no setup fee; checkout checks both again. null until known.
  const [onFile, setOnFile] = useState<{ signedIn: boolean; logos: SavedPick[] } | null>(null);
  useEffect(() => {
    fetch('/api/embroidery/logo-on-file').then((r) => r.json()).then((d) => setOnFile({ signedIn: !!d.signedIn, logos: Array.isArray(d.logos) ? d.logos : [] })).catch(() => setOnFile({ signedIn: false, logos: [] }));
  }, []);
  // (Han, 3 Dec 2026: friendlier embroidery flow) a guest doesn't see the saved-logo choice, only one sign-in line
  const guest = onFile?.signedIn === false;
  const savedList = onFile?.logos ?? [];
  const savedOf = (id: number | null | undefined) => savedList.find((x) => x.id === id) ?? null;
  const savedWhy = onFile?.signedIn && !savedList.length ? 'No logos saved on your account yet' : '';
  // Carts from before saved logos used "from an earlier order"; that, or a saved logo no longer there, moves back to upload
  useEffect(() => {
    if (onFile) setLogos((ls) => (ls.some((l) => l.source === 'on-file' || (l.source === 'saved' && l.saved != null && !onFile.logos.some((x) => x.id === l.saved))) ? ls.map((l) => (l.source === 'on-file' || (l.source === 'saved' && l.saved != null && !onFile.logos.some((x) => x.id === l.saved)) ? { ...l, source: 'upload', saved: null, file: null, preview: null } : l)) : ls));
  }, [onFile]);

  // Product page shortcut: /embroidery?product=<handle>&variant=<id>
  useEffect(() => {
    if (start.product) void loadProduct(start.product, start.variant);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // (Han, 10 Dec 2026) Popular items to pick from before searching
  const [picks, setPicks] = useState<EmbProductHit[]>([]);
  useEffect(() => {
    if (kind !== 'store' || picks.length) return;
    fetch('/api/embroidery/products?recommended=1').then((r) => r.json()).then((d) => setPicks(Array.isArray(d.hits) ? d.hits : [])).catch(() => {});
  }, [kind, picks.length]);

  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await fetch(`/api/embroidery/products?q=${encodeURIComponent(q.trim())}`);
        const d = (await r.json()) as { hits?: EmbProductHit[] };
        setHits(d.hits ?? []);
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  // Totals
  const storeLines = chosen.flatMap((p) => p.variants.filter((v) => (qty[v.id] ?? 0) > 0).map((v) => ({ p, v, n: qty[v.id] })));
  const count = kind === 'own' ? ownCount : storeLines.reduce((n, l) => n + l.n, 0);
  const garments = kind === 'store' ? storeLines.reduce((n, l) => n + l.n * l.v.price, 0) : 0;
  const ownPositions = OWN_TYPES.find((t) => t.id === ownType)?.positions ?? [];
  // (Han, 3 Dec 2026: garment styles) a store item's style comes from its title; a sleeveless one (vest, apron)
  // has no arm or sleeve spots
  const lookItem = storeLines[0]?.p ?? chosen[0];
  const storeLook = kind === 'store' && lookItem
    ? garmentStyle(lookItem.title, [lookItem.productType, ...(lookItem.tags ?? [])].filter(Boolean).join(' '))
    : null;
  // (Han, 11 Dec 2026) a store cap is drawn and embroidered as a cap, not a shirt
  const storeHat = kind === 'store' && lookItem ? hatKind(lookItem.title, [lookItem.productType, ...(lookItem.tags ?? [])].filter(Boolean).join(' ')) : null;
  const allPositions = kind === 'own' ? ownPositions
    : storeHat ? hatPositions(storeHat)
    : storeLook?.sleeve === 'none' ? storePositions.filter((p) => !/\b(arm|sleeve)\b/i.test(p)) : storePositions;

  // ---- Logo cards (Han, 3 Dec 2026: one spot per logo or text) ----
  const logoOn = logos.length > 0;
  const many = logos.length > 1;
  const logoName = (k: number) => (many ? `Logo ${k + 1}` : 'Logo');
  const logoIdx = (id: number) => logos.findIndex((l) => l.id === id);
  // A logo another card can reuse: uploaded, or from an earlier order
  const reusableLogo = (o: LogoDraft) => (o.source === 'upload' && !!o.file) || (o.source === 'saved' && o.saved != null) || o.source === 'on-file';
  // A "same as" card's original: an earlier card with a logo it can reuse
  const origOf = (l: LogoDraft) => (l.source === 'same' ? logos.find((o) => o.id === l.same && reusableLogo(o)) ?? null : l);
  const distinct = logos.filter((l) => l.source !== 'same');
  const cardsOf = (id: number) => logos.filter((l) => l.id === id || (l.source === 'same' && l.same === id)).length;
  // The logos card k can reuse: earlier ones with room for its spot (and its followers'), MAX_POSITIONS each
  const reusable = (k: number) => {
    const me = logos[k];
    const brings = me && me.source !== 'same' ? cardsOf(me.id) : 1;
    return logos.slice(0, k).filter((o) => reusableLogo(o) && cardsOf(o.id) - (me?.source === 'same' && me.same === o.id ? 1 : 0) + brings <= MAX_POSITIONS);
  };
  const sizeOf = (l: LogoDraft) => prices.logo.find((s) => s.id === origOf(l)?.size) ?? null;
  const merged = mergeLogoCards(logos.map((l) => ({ id: l.id, source: l.source, same: l.same, file: l.file?.path ?? null, saved: l.saved ?? null, size: l.size, position: l.position })));
  // Each distinct logo: its size, its quantity (one per item per spot) and, for a new logo, one setup fee however
  // many cards use it
  const logoLines = merged.logos.map((m, j) => {
    const card = distinct[j];
    const size = prices.logo.find((s) => s.id === m.size) ?? null;
    return { m, j, card, label: logoName(logoIdx(card.id)), uses: cardsOf(card.id), size, qty: count * m.positions.length, setup: m.source !== 'on-file' && !(m.source === 'saved' && savedOf(m.saved)?.setUp) && size ? prices.setup[size.id] ?? null : null };
  });
  const patchLogo = (id: number, patch: Partial<LogoDraft>) => setLogos((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  // ---- Text cards ----
  const manyTexts = texts.length > 1;
  const textName = (k: number) => (manyTexts ? `Text ${k + 1}` : 'Text');
  const patchText = (id: number, patch: Partial<TextDraft>) => setTexts((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  // One name box per item: store items by size and colour, own items numbered
  const slots = kind === 'own'
    ? Array.from({ length: Math.min(count, MAX_ITEMS) }, (_, k) => ({ key: `o${k}`, v: null as number | null, group: 'Your items', item: `Item ${k + 1}` }))
    : storeLines.flatMap(({ p, v, n }) => Array.from({ length: n }, (_, k) => ({ key: `${v.id}:${k}`, v: v.id as number | null, group: `${p.title}${v.title ? `, ${v.title}` : ''}`, item: `${v.title || p.title} #${k + 1}` })));
  const filledOf = (t: TextDraft) => (t.mode === 'each' ? slots.filter((x) => t.names[x.key]?.trim()).map((x) => ({ v: x.v, item: x.item, name: t.names[x.key].trim().slice(0, NAME_MAX) })) : []);
  // (my call) one text at most has a name per item, so the name boxes and the garments' names stay one list
  const eachCard = texts.find((t) => t.mode === 'each') ?? null;
  const filled = eachCard ? filledOf(eachCard) : [];
  const shownName = filled.length ? filled[nameAt % filled.length] : null;
  const textLines = texts.map((t, k) => {
    const fl = filledOf(t);
    return { t, k, filled: fl, size: prices.text.find((s) => s.id === t.size) ?? null, qty: t.mode === 'same' ? (t.text.trim() ? count : 0) : fl.length };
  });
  const total = garments
    + logoLines.reduce((n, x) => n + (x.size ? x.size.price * x.qty : 0) + (x.setup?.price ?? 0), 0)
    + textLines.reduce((n, x) => n + (x.size ? x.size.price * x.qty : 0), 0);

  // ---- Spots: one card each ----
  const cards: Card[] = [...logos.map((l) => ({ kind: 'logo' as const, id: l.id })), ...texts.map((t) => ({ kind: 'text' as const, id: t.id }))];
  const same = (a: Card | null, b: Card | null) => !!a && !!b && a.kind === b.kind && a.id === b.id;
  const posOf = (c: Card) => (c.kind === 'logo' ? logos.find((l) => l.id === c.id)?.position : texts.find((t) => t.id === c.id)?.position) ?? null;
  const holder = (p: string): Card | null => cards.find((c) => posOf(c) === p) ?? null;
  const cardName = (c: Card) => (c.kind === 'logo' ? logoName(logoIdx(c.id)) : textName(texts.findIndex((t) => t.id === c.id)));
  const free = allPositions.filter((p) => !holder(p));
  const room = allPositions.length - cards.length; // spots no card has claimed yet
  // The card being edited: the one last touched, else the newest
  const current = active && cards.some((c) => same(c, active)) ? active : cards[cards.length - 1] ?? null;

  const shape = garmentShape(kind === 'own' ? ownType : storeHat);
  // (Han, 3 Dec 2026: garment styles) the drawing: own items as chosen; store items from the product's title, type
  // and tags (the first line being ordered, as for the colour)
  const ownStyle = styleOfType(ownType) ?? 'polo';
  const ownSleeve: Sleeve = OWN_SLEEVE_CHOICE.includes(ownType) ? ownSleeves[ownType] ?? defaultSleeve(ownStyle) : defaultSleeve(ownStyle);
  // (Han, 3 Dec 2026) Real sizes on the preview: each mark's width as a share of the garment's width
  const garmentType = kind === 'own' ? ownType : storeHat ?? 'shirt';
  // (Han, 11 Dec 2026) A logo is offered only the sizes that come out bigger at every spot it goes (its own and
  // those of the cards reusing it); a size that no longer fits steps down, with a note on the card
  const spotsOf = (id: number) => logos.filter((x) => (x.id === id || (x.source === 'same' && x.same === id)) && x.position).map((x) => x.position!);
  const sizeLabels = prices.logo.map((s) => s.label);
  const sizesFor = (id: number) => prices.logo.filter((sz) => spotsOf(id).every((p) => logoSizeFits(sz.label, sizeLabels, p, garmentType)));
  const [sizeNote, setSizeNote] = useState<Record<number, string>>({});
  useEffect(() => {
    for (const l of logos) {
      if (l.source === 'same' || l.size == null) continue;
      const ok = sizesFor(l.id);
      if (ok.some((s) => s.id === l.size)) continue;
      const was = prices.logo.find((s) => s.id === l.size);
      const to = ok.at(-1) ?? prices.logo[0];
      if (!to || to.id === l.size) continue;
      const tight = spotsOf(l.id).find((p) => was && !logoSizeFits(was.label, sizeLabels, p, garmentType)) ?? '';
      patchLogo(l.id, { size: to.id });
      setSizeNote((n) => ({ ...n, [l.id]: `Changed to ${to.label.toLowerCase()}: ${was ? `a ${sizeWords(was.label).toLowerCase()} logo` : 'a larger size'} comes out the same size on the ${tight.toLowerCase()}.` }));
    }
  }, [logos, garmentType]); // eslint-disable-line react-hooks/exhaustive-deps
  // (Han, 3 Dec 2026: better mockup) The preview in the garment's colour: a store item's chosen colour (the first
  // line being ordered, else the first item's colour picker); own items stay white
  const firstLine = storeLines[0];
  const shownItem = firstLine?.p ?? chosen[0];
  const shownCi = shownItem ? colourIndex(shownItem) : -1;
  const garmentColour = kind === 'store' && shownItem && shownCi >= 0
    ? garmentHex(firstLine ? firstLine.v.options[shownCi] : colour[shownItem.handle], shownItem.title)
    : kind === 'own' && ownType === 'vest' ? garmentHex('Yellow', 'Hi-vis') // (Han, 3 Dec 2026: garment styles) a hi-vis vest is fluoro
    : '#ffffff';
  const look = storeLook ?? { style: ownStyle, sleeve: ownSleeve };
  // (Han, 11 Dec 2026) thread colours for text: the ones that stand out on this garment first
  const threads = threadChoices(garmentColour);
  const threadOf = (t: TextDraft) => t.colour ?? threads.recommended[0]?.name ?? 'Black';
  const cmOf = (label?: string) => (label ? sizeCm(label) : null);
  // (Han, 3 Dec 2026: one spot per logo or text) every card's mark at its own spot, at that card's real size
  const marks: Record<string, number> = {};
  const images: Record<string, string> = {};
  const labels: Record<string, string> = {};
  const textMarks: Record<string, { sample: string; placeholder: string; colour?: string | null }> = {};
  logos.forEach((l, k) => {
    if (!l.position) return;
    const cm = cmOf(sizeOf(l)?.label);
    if (cm) marks[l.position] = sizeFraction(placementCm(cm, l.position, garmentType), garmentType);
    const pv = origOf(l)?.preview;
    if (pv) images[l.position] = pv;
    if (many) labels[l.position] = String(k + 1);
  });
  // Text, name or company name alike, stays inside its spot's area (Han, 3 Dec 2026)
  for (const t of texts) {
    if (!t.position) continue;
    marks[t.position] = sizeFraction(spotAreaCm(t.position, garmentType), garmentType);
    const thread = threadHex(threadOf(t));
    textMarks[t.position] = t.mode === 'each' ? { sample: shownName?.name ?? '', placeholder: 'Name', colour: thread } : { sample: t.text.trim(), placeholder: 'Your text', colour: thread };
  }
  const zoomAt = zoom && shape && allPositions.includes(zoom.pos) && spotView(shape, zoom.pos) ? zoom.pos : null;
  const zoomInfo = (() => {
    if (!zoomAt) return '';
    const h = holder(zoomAt);
    if (!h) return 'Nothing here yet';
    const lead = cards.length > 1 ? `${cardName(h)} · ` : '';
    if (h.kind === 'text') {
      const s = prices.text.find((x) => x.id === texts.find((t) => t.id === h.id)?.size);
      return `${lead}${s ? `${sizeWords(s.label)}, ` : ''}fits within ${Math.round(spotAreaCm(zoomAt, garmentType) * 10) / 10} cm`;
    }
    const what = sizeOf(logos.find((l) => l.id === h.id)!);
    if (!what) return `${lead}No size yet`;
    const full = cmOf(what.label);
    const cm = full ? placementCm(full, zoomAt, garmentType) : null;
    // say so when the spot is smaller than the size chosen (Han, 3 Dec 2026)
    const capped = full && cm && cm < full ? ` (the most that fits on the ${zoomAt.toLowerCase()})` : '';
    return `${lead}${sizeWords(what.label)}${cm ? `, ${cm} cm wide${capped}` : ''}`;
  })();
  const zoomTo = (pos: string) => setZoom({ pos });
  // (Han, 3 Dec 2026: one spot per logo or text) Editing a card makes it the one the drawing places, and the zoom
  // follows it to its spot
  const edit = (c: Card) => {
    setActive(c);
    const p = posOf(c);
    if (p && allPositions.includes(p)) zoomTo(p);
  };
  // A card goes on one spot: choosing another moves it. A spot another card holds is taken: move that one first.
  const place = (p: string, c: Card) => {
    if (!allPositions.includes(p)) return;
    const h = holder(p);
    if (h && !same(h, c)) return;
    if (c.kind === 'logo') patchLogo(c.id, { position: p });
    else patchText(c.id, { position: p });
  };
  // Tapping the drawing: a free spot takes the card being edited; another card's spot opens that card instead
  const tap = (p: string) => {
    const h = holder(p);
    if (h && !same(h, current)) return edit(h);
    if (current) place(p, current);
  };

  // (Han, 3 Dec 2026) Nothing new can be added while a logo or text already added is still empty, so a second tap
  // on "Add another logo" doesn't stack up empty cards: the empty one is shown instead, with what it needs.
  const [addNote, setAddNote] = useState('');
  // (Han, 3 Dec 2026: friendlier embroidery flow) "Logo 1 is here", under the card whose taken spot was tapped
  const [spotNote, setSpotNote] = useState<{ card: string; msg: string } | null>(null);
  const cardKey = (c: Card) => `${c.kind}${c.id}`;
  useEffect(() => { setAddNote(''); setSpotNote(null); }, [logos, texts, active]);
  const unfinished = (): { note: string; focus: string; card: Card } | null => {
    for (const [k, l] of logos.entries()) {
      const name = many ? logoName(k) : 'the logo';
      if (l.source === 'saved' && l.saved == null) return { note: `Choose which saved logo is ${name}.`, focus: `#emb-logo-${l.id} .ml-emb__saved input`, card: { kind: 'logo', id: l.id } };
      if (l.source === 'upload' && !l.file) return { note: uploading === l.id ? `Wait for ${name} to finish uploading.` : `Choose the file for ${name} first.`, focus: `#emb-logo-${l.id} .ml-emb__file-input`, card: { kind: 'logo', id: l.id } };
      if (l.source === 'same' && !origOf(l)) return { note: `Choose which logo ${name} is first.`, focus: `#emb-logo-${l.id} input[type=radio]:not(:disabled)`, card: { kind: 'logo', id: l.id } };
    }
    for (const [k, t] of texts.entries()) {
      const name = manyTexts ? textName(k) : 'the text';
      if (t.mode === 'same' && !t.text.trim()) return { note: `Type ${manyTexts ? `the text for ${name}` : 'the text to embroider'} first.`, focus: `#emb-text-${t.id}`, card: { kind: 'text', id: t.id } };
      if (t.mode === 'each' && !filledOf(t).length) return { note: `Type at least one name${manyTexts ? ` for ${name}` : ''} first.`, focus: `#emb-names-${t.id} .ml-emb__namegrid input`, card: { kind: 'text', id: t.id } };
    }
    return null;
  };
  const blocked = () => {
    const u = unfinished();
    if (!u) return false;
    setAddNote(u.note);
    reveal(u.focus, u.card); // (Han, 3 Dec 2026: friendlier embroidery flow) opens the card if it was folded
    return true;
  };
  // Another logo: a new one while fewer than MAX_LOGOS different logos, else only the same as one already added;
  // never more cards than the garment has spots
  const newLogoOk = distinct.length < MAX_LOGOS;
  const canAddLogo = room > 0 && (newLogoOk || reusable(logos.length).length > 0);
  const canAddText = room > 0;
  // (Han, 3 Dec 2026: friendlier embroidery flow) With a logo already there, "Add another logo" first asks: the same
  // logo again (no setup fee) or a different one. `as` is the logo to reuse, or 'new'.
  const [askLogo, setAskLogo] = useState(false);
  const addLogo = (as?: number | 'new') => {
    if (!canAddLogo || blocked()) return;
    const options = reusable(logos.length);
    if (as === undefined && logos.length > 0 && newLogoOk && options.length > 0) {
      setAskLogo(true);
      setTimeout(() => document.querySelector<HTMLElement>('.ml-emb__ask button')?.focus(), 30);
      return;
    }
    setAskLogo(false);
    const id = logoSeq.current++;
    const reuse = typeof as === 'number' ? options.find((o) => o.id === as) ?? null : as === 'new' || newLogoOk ? null : options[0];
    setLogos((ls) => [...ls, { id, source: reuse ? 'same' : savedList.length ? 'saved' : 'upload', same: reuse?.id ?? null, saved: null, file: null, preview: null, size: prices.logo[0]?.id ?? null, position: null }]);
    setActive({ kind: 'logo', id });
  };
  const addText = () => {
    if (!canAddText || blocked()) return;
    setAskLogo(false);
    const id = textSeq.current++;
    setTexts((ts) => [...ts, { id, mode: 'same', text: '', names: {}, paste: '', size: prices.text[0]?.id ?? null, position: null, colour: null }]);
    setActive({ kind: 'text', id });
  };
  // (my call) Removing a logo also removes the cards that reuse it: they have nothing left to stitch
  const removeLogo = (k: number) => {
    const gone = logos[k];
    const followers = logos.filter((l) => l.source === 'same' && l.same === gone.id);
    setLogos((ls) => ls.filter((l) => l.id !== gone.id && !(l.source === 'same' && l.same === gone.id)));
    setActive(null);
    if (followers.length) setTimeout(() => setAddNote(`${followers.map((l) => logoName(logoIdx(l.id))).join(' and ')} used the same logo, so ${followers.length > 1 ? 'they were' : 'it was'} removed too.`), 0);
  };
  const removeText = (k: number) => {
    setTexts((ts) => ts.filter((_, i) => i !== k));
    setActive(null);
  };
  // A logo turned into "the same as" another: the cards that reused it now reuse that one
  const setSource = (l: LogoDraft, source: LogoDraft['source'], sameAs: number | null = null) =>
    setLogos((ls) => ls.map((x) => (x.id === l.id ? { ...x, source, same: sameAs } : source === 'same' && x.source === 'same' && x.same === l.id ? { ...x, same: sameAs } : x)));

  // (Han, 3 Dec 2026: friendlier embroidery flow) what a card still needs, for its folded line ('' when finished)
  // (Han, 3 Dec 2026: friendlier embroidery flow) shorter text size names, for the folded line only
  const shortText = (label: string) => (/short text/i.test(label) ? 'Short text' : label);
  const logoMissing = (l: LogoDraft) =>
    l.source === 'upload' && !l.file ? 'Needs the file' : l.source === 'saved' && l.saved == null ? 'Choose a saved logo' : l.source === 'same' && !origOf(l) ? 'Choose which logo' : !sizeOf(l) ? 'Needs a size' : !l.position ? 'Needs a spot' : '';
  const textMissing = (t: TextDraft) =>
    (t.mode === 'same' ? !t.text.trim() : !filledOf(t).length) ? (t.mode === 'same' ? 'Needs the text' : 'Needs names') : !prices.text.some((x) => x.id === t.size) ? 'Needs a size' : !t.position ? 'Needs a spot' : '';
  // Open a folded card and move focus into it
  const openCard = (c: Card, id: string) => {
    edit(c);
    setTimeout(() => {
      const el = document.getElementById(id);
      el?.scrollIntoView({ behavior: scrollMode(), block: 'nearest' });
      el?.focus({ preventScroll: true });
    }, 30);
  };
  // A folded card: thumbnail, name, what and where, and Edit
  const foldLine = (c: Card, id: string, name: string, thumb: ReactNode, detail: string, missing: string) => (
    <div key={`${c.kind}${c.id}`} id={id} className={`ml-emb__fold${missing ? ' is-missing' : ''}${same(problem?.card ?? null, c) ? ' is-error' : ''}`}>
      <span className="ml-emb__fold-thumb">{thumb}</span>
      <span className="ml-emb__fold-text"><strong>{name}</strong><small>{[detail, missing].filter(Boolean).join(' · ')}</small></span>
      <button type="button" className="ml-acct__submit ml-acct__submit--outline ml-emb__fold-edit" onClick={() => openCard(c, id)} aria-label={`Edit ${name}`}>Edit</button>
    </div>
  );

  const fillFromPaste = (t: TextDraft) => {
    const list = t.paste.split(/[\n,;]/).map((n) => n.trim()).filter(Boolean);
    patchText(t.id, { names: Object.fromEntries(slots.map((x, i) => [x.key, (list[i] ?? '').slice(0, NAME_MAX)])) });
    // Names cut to fit are named, so the customer can shorten them themselves (QA loop 2026-12-03, W4-12)
    const cut = list.slice(0, slots.length).filter((n) => n.length > NAME_MAX);
    setError([
      list.length > slots.length ? `You pasted ${list.length} names for ${slots.length} items. The last ${list.length - slots.length} were left out.` : '',
      cut.length ? `${cut.length === 1 ? `“${cut[0]}” is` : `${cut.length} names are`} longer than ${NAME_MAX} characters and ${cut.length === 1 ? 'was' : 'were'} cut short. Check ${cut.length === 1 ? 'it' : 'them'} below and shorten ${cut.length === 1 ? 'it' : 'them'} if needed.` : '',
    ].filter(Boolean).join(' '));
  };

  // (Han, 3 Dec 2026: friendlier embroidery flow) a store size's name without its colour
  const sizeName = (v: EmbProduct['variants'][number], ci: number) => v.options.filter((_, i) => i !== ci).join(' / ') || 'Quantity';
  // Arrow keys move between "Items from our store" and "My own items", and choose it, as in any radio group
  const kindKeys = (e: KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    // from the card that has focus, to the other one (there are two, so either arrow goes there)
    const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')];
    const at = radios.indexOf(document.activeElement as HTMLElement);
    const to = at === 0 ? 1 : 0;
    setKind(to === 0 ? 'store' : 'own');
    radios[to]?.focus();
  };

  const itemsLabel = useMemo(() => {
    if (kind === 'own') {
      const t = OWN_TYPES.find((x) => x.id === ownType)!.label;
      // (Han, 3 Dec 2026: garment styles) "Polo × 4, long sleeve, your own", so staff know the sleeves; the type
      // leads (or sits in brackets after the description) as the server reads it
      const sleeves = OWN_SLEEVE_CHOICE.includes(ownType) ? `, ${SLEEVE_LABELS[ownSleeve].toLowerCase()}` : '';
      return `${ownDesc.trim() ? `${ownDesc.trim()} (${t.toLowerCase()})` : t} × ${ownCount}${sleeves}, your own`;
    }
    return chosen
      .map((p) => {
        const ls = storeLines.filter((l) => l.p.handle === p.handle);
        return ls.length ? `${p.title}: ${ls.map((l) => `${l.v.title || 'each'} × ${l.n}`).join(', ')}` : '';
      })
      .filter(Boolean)
      .join('; ');
  }, [kind, ownType, ownDesc, ownCount, chosen, storeLines, ownSleeve]);

  const go = (s: Step) => {
    setError('');
    setProblem(null);
    setStep(s);
    top.current?.scrollIntoView({ behavior: scrollMode(), block: 'start' });
    // (Han, 3 Dec 2026: friendlier embroidery flow) focus the new step's heading, without a second scroll
    setTimeout(() => document.getElementById(`emb-s${s}`)?.focus({ preventScroll: true }), 30);
  };
  // (Han, 3 Dec 2026: friendlier embroidery flow) Take the customer to the field at fault: open its card, scroll the
  // field to the middle of the screen, focus it; the card is marked until the problem is fixed
  const reveal = (focus: string, card?: Card) => {
    if (card) setActive(card);
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(focus);
      if (!el) return;
      const at = el.classList.contains('ml-emb__file-input') ? el.parentElement ?? el : el;
      at.scrollIntoView({ behavior: scrollMode(), block: 'center' });
      el.focus({ preventScroll: true });
    }, 30);
  };
  const show = (p: Problem) => {
    setError('');
    setProblem(p);
    reveal(p.focus, p.card);
  };

  // (Han, 3 Dec 2026: friendlier embroidery flow) Each step's check returns the first problem, the field to focus and
  // the card it's in, so "Continue" and "Review price" can take the customer to it, and the message can go away as
  // soon as that problem is fixed.
  const check1 = (): Problem | null => {
    if (!kind) return { msg: 'Choose where the items come from.', focus: '.ml-emb__kind' };
    if (count < 1) return kind === 'store'
      ? { msg: 'Add at least one item and choose how many.', focus: chosen.length ? '.ml-emb__sizes input:not(:disabled)' : '#emb-q' }
      : { msg: 'Enter how many items you’ll bring.', focus: '#emb-count' };
    if (count > MAX_ITEMS) return { msg: `For more than ${MAX_ITEMS} items, ask us for a quote.`, focus: kind === 'own' ? '#emb-count' : '.ml-emb__sizes input:not(:disabled)' };
    return null;
  };
  const check2 = (): Problem | null => {
    if (!logoOn && !texts.length) return { msg: 'Add a logo, text, or both.', focus: '.ml-emb__adds button' };
    const noSpot = (what: string) => (free.length ? `choose where ${what} goes.` : `every spot is taken. Remove a logo or text to make room for ${what}.`);
    for (const [k, l] of logos.entries()) {
      // Sentence case with or without the logo name in front (QA loop 2026-12-03, L1 S-17)
      const card: Card = { kind: 'logo', id: l.id };
      const at = `#emb-logo-${l.id}`;
      const say = (m: string, focus: string): Problem => ({ msg: many ? `${logoName(k)}: ${m}` : m.charAt(0).toUpperCase() + m.slice(1), focus, card });
      if (l.source === 'same' && !origOf(l)) return say('choose which logo this is, or upload one.', `${at} input[type=radio]:not(:disabled)`);
      if (l.source === 'saved' && l.saved == null) return say('choose one of your saved logos, or upload one.', `${at} .ml-emb__saved input`);
      if (l.source === 'upload' && !l.file) return uploading === l.id ? { msg: 'Wait for the logo to finish uploading.', focus: `${at} .ml-emb__file-input`, card } : say('upload the logo, or choose another option.', `${at} .ml-emb__file-input`);
      if (!sizeOf(l)) return say('choose the logo size.', `${at} .ml-emb__sizeopt input`);
      if (!l.position) return say(noSpot('the logo'), free.length ? `${at} .ml-emb__chip:not(:disabled)` : at);
    }
    for (const x of textLines) {
      const card: Card = { kind: 'text', id: x.t.id };
      const at = `#emb-textcard-${x.t.id}`;
      const say = (m: string, focus: string): Problem => ({ msg: manyTexts ? `${textName(x.k)}: ${m}` : m.charAt(0).toUpperCase() + m.slice(1), focus, card });
      if (x.t.mode === 'same' && !x.t.text.trim()) return say('enter the text, or remove the text.', `#emb-text-${x.t.id}`);
      if (x.t.mode === 'each' && !x.filled.length) return say('enter at least one name, or remove the text.', `#emb-names-${x.t.id} .ml-emb__namegrid input`);
      if (!x.size) return say('choose the text size.', `${at} .ml-emb__sizeopt input`);
      if (!x.t.position) return say(noSpot(x.t.mode === 'each' ? 'the names' : 'the text'), free.length ? `${at} .ml-emb__chip:not(:disabled)` : at); // (QA loop 2026-12-03, W4-2)
    }
    return null;
  };
  const next1 = () => {
    const p = check1();
    if (p) return show(p);
    // A spot this garment doesn't have is cleared, so the card asks for another
    setLogos((ls) => ls.map((l) => (l.position && !allPositions.includes(l.position) ? { ...l, position: null } : l)));
    setTexts((ts) => ts.map((t) => (t.position && !allPositions.includes(t.position) ? { ...t, position: null } : t)));
    go(2);
  };
  const next2 = () => {
    const p = check2();
    if (p) return show(p);
    go(3);
  };

  const upload = async (id: number, f: File | undefined) => {
    if (!f) return;
    // (Han, 3 Dec 2026) PNG only: say so before sending anything else
    if (!looksLikePng(f)) return setError(PNG_ONLY);
    // Too big: say so before sending it (QA loop 2026-12-03, W4-13)
    if (f.size > LOGO_MAX_MB * 1024 * 1024) return setError(`That file is over ${LOGO_MAX_MB} MB. Choose a smaller one, or send it to us later.`);
    setError('');
    setUploading(id);
    try {
      const body = new FormData();
      body.set('logo', f);
      const r = await fetch('/api/embroidery/upload', { method: 'POST', body });
      const d = (await r.json()) as { ok: boolean; url?: string; error?: string };
      if (!d.ok || !d.url) throw new Error(d.error ?? 'The upload didn’t work. Try again.');
      // Preview from the customer's own file (the uploaded copy is staff-only)
      patchLogo(id, { file: { path: d.url, name: f.name }, preview: URL.createObjectURL(f) });
    } catch (e) {
      patchLogo(id, { file: null, preview: null });
      setError(e instanceof Error ? e.message : 'The upload didn’t work. Try again.');
    } finally {
      setUploading(null);
    }
  };

  const textSays = (x: (typeof textLines)[number]) => `${x.t.mode === 'each' ? `Names (${x.t.position})` : `Text: “${x.t.text.trim()}” (${x.t.position})`}, ${threadOf(x.t).toLowerCase()} thread`;
  const summary = [...logoLines.map((x) => `${x.label}: ${x.m.positions.join(', ')}`), ...textLines.filter((x) => x.qty > 0).map((x) => `${manyTexts ? `${textName(x.k)} · ` : ''}${textSays(x)}`)].join(' · ');
  const namesOn = (v: number | null) => filled.filter((n) => n.v === v).map((n) => n.name).join(', ');

  // Text or names without a logo start straight away, with no proof (29 Nov test, R2-M10): say so, and ask for a
  // spelling check now instead of promising a proof (QA loop 2026-12-03, W4-3)
  const hasSameText = texts.some((t) => t.mode === 'same');
  const proofNote = logoOn
    ? 'We send you a proof to approve before we stitch anything.'
    : `We stitch the ${eachCard ? (hasSameText ? 'text and names exactly as you typed them' : 'names exactly as you typed them') : 'text exactly as you typed it'}, with no proof first. Check the spelling now.`;

  const addToCart = () => {
    const group = `E${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const shown = textLines.filter((x) => x.qty > 0 && x.size);
    // (Han, 3 Dec 2026: one spot per logo or text) "same as" cards are merged into their logo's positions, so the
    // job keeps one entry (and one setup fee) per distinct logo
    const job: EmbJob = {
      own: kind === 'own', items: itemsLabel, count, logos: merged.logos,
      texts: shown.map(({ t, filled: fl }) => ({ text: t.mode === 'same' ? t.text.trim() : '', names: t.mode === 'each' ? fl : [], size: t.size, position: t.position ?? '', colour: threadOf(t) })),
      note: '',
    };
    if (kind === 'store') {
      for (const { p, v, n } of storeLines) {
        cart.add({ variantId: v.id, productHandle: p.handle, productTitle: p.title, variantTitle: v.title || null, sku: v.sku, price: v.price / 100, compareAtPrice: v.compareAt ? v.compareAt / 100 : null, image: v.image ?? p.image, properties: { Embroidery: summary, ...(eachCard && namesOn(v.id) ? { 'Crew names': namesOn(v.id) } : {}), [EMB_GROUP]: group } }, n);
      }
    }
    const service = (id: number, title: string, variant: string, n: number, first: boolean, price: number, extra: Record<string, string> = {}) =>
      cart.add({ variantId: id, productHandle: 'embroidery-logo', productTitle: title, variantTitle: variant, sku: null, price: price / 100, compareAtPrice: null, image: null, properties: { For: itemsLabel, ...extra, [EMB_GROUP]: group, ...(first ? { [EMB_JOB]: JSON.stringify(job) } : {}) } }, n);
    let first = true;
    // One line per distinct logo (and one setup per new logo); the "Logo" property tells them apart in the cart
    for (const { m, j, label, size, qty: n, setup } of logoLines) {
      if (!size) continue;
      // The logo name and positions go in the line's own title, so the cart, checkout, the order and staff all
      // tell the logos apart; "_Logo" keeps each logo's lines separate in the cart and tells checkout which is which
      const which = { _Logo: String(j) };
      const who = many ? `${label}: ` : '';
      service(size.id, 'Embroidery – logo', `${who}${m.positions.join(', ')} · ${size.label}`, n, first, size.price, which);
      first = false;
      if (setup) service(setup.id, 'Embroidery – logo setup', `${many ? `${label} · ` : ''}One-off, ${size.label.toLowerCase()}`, 1, false, setup.price, which);
    }
    // One line per text; "_Text" tells checkout which text a line is for (Han, 3 Dec 2026: one spot per logo or text)
    shown.forEach((x, j) => {
      const s = x.size!;
      const lead = manyTexts ? `${textName(x.k)}: ` : '';
      const which = { _Text: String(j) };
      if (x.t.mode === 'each') service(s.id, 'Embroidery – names', `${lead}One per item, ${x.t.position} · ${s.label}`, x.qty, first, s.price, { ...which, ...(kind === 'own' ? { 'Crew names': namesOn(null) } : {}) });
      else service(s.id, 'Embroidery – text', `${lead}“${x.t.text.trim()}”, ${x.t.position} · ${s.label}`, x.qty, first, s.price, which);
      first = false;
    });
    setAdded(true);
    cart.open();
  };

  // (Han, 3 Dec 2026: friendlier embroidery flow) Re-check as the customer fixes things: once the problem shown is
  // no longer the first one, it goes
  const live = step === 1 ? check1() : step === 2 ? check2() : null;
  useEffect(() => {
    if (problem && live?.msg !== problem.msg) setProblem(null);
  }, [live?.msg, problem]);
  const alertMsg = problem?.msg || error;

  if (added) {
    return (
      <div className="ml-emb__done" ref={top}>
        <h2>Added to your cart</h2>
        <p>{kind === 'own' ? 'After you order, bring your items to our shop in Dili. ' : ''}{proofNote}</p>
        <div className="ml-emb__actions">
          <a className="ml-acct__submit" href="/checkout">Go to checkout</a>
          <button type="button" className="ml-acct__submit ml-acct__submit--outline" onClick={() => window.location.assign('/embroidery')}>Start another embroidery order</button>
        </div>
      </div>
    );
  }

  return (
    <div className="ml-emb__wizard" ref={top}>
      <LeaveConfirm open={guard.asking} title="Leave your embroidery order?" onStay={guard.stay} onLeave={guard.leave} />
      <ol className="ml-emb__steps" aria-label="Steps">
        {(['Your items', 'Your design', 'Review'] as const).map((t, i) => (
          <li key={t} aria-current={step === i + 1 ? 'step' : undefined} className={step > i + 1 ? 'is-done' : ''}>
            {/* (Han, 3 Dec 2026: friendlier embroidery flow) a finished step can be opened again */}
            {step > i + 1
              ? <button type="button" className="ml-emb__step-link" onClick={() => go((i + 1) as Step)} aria-label={`Back to step ${i + 1}: ${t}`}><span>{i + 1}</span>{t}</button>
              : <><span>{i + 1}</span>{t}</>}
          </li>
        ))}
      </ol>

      {step === 1 && (
        <section className="ml-emb__panel" aria-labelledby="emb-s1">
          <h2 id="emb-s1" tabIndex={-1}>What should we embroider?</h2>
          {/* (Han, 3 Dec 2026: friendlier embroidery flow) a proper radio group: one tab stop, arrow keys move and choose */}
          <div className="ml-emb__kinds" role="radiogroup" aria-label="Where the items come from" onKeyDown={kindKeys}>
            <button type="button" role="radio" aria-checked={kind === 'store'} tabIndex={kind === 'own' ? -1 : 0} className="ml-emb__kind" onClick={() => setKind('store')}>
              <strong>Items from our store</strong>
              <span>Choose polos, shirts, jackets and more. We embroider them before you collect.</span>
            </button>
            <button type="button" role="radio" aria-checked={kind === 'own'} tabIndex={kind === 'own' ? 0 : -1} className="ml-emb__kind" onClick={() => setKind('own')}>
              <strong>My own items</strong>
              <span>Bring your garments to our shop in Dili after you order.</span>
            </button>
          </div>

          {kind === 'store' && (
            <div className="ml-emb__store">
              <div className="ml-acct__field">
                <label htmlFor="emb-q">Find an item</label>
                <div className="ml-acct__control">
                  <input id="emb-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Polo, hi-vis, chef jacket…" autoComplete="off" />
                </div>
              </div>
              {(hits.length > 0 || searching) && (
                <ul className="ml-emb__hits">
                  {searching && !hits.length && <li className="ml-acct__hint">Searching…</li>}
                  {hits.map((h) => (
                    <li key={h.handle}>
                      <button type="button" onClick={() => void loadProduct(h.handle)} disabled={chosen.some((p) => p.handle === h.handle)}>
                        {h.image && <img src={img(h.image, 120)!} alt="" width={48} height={48} />}
                        <span>{h.title}</span>
                        <small>from {money(h.from)}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {q.trim().length >= 2 && !searching && !hits.length && <p className="ml-acct__hint">No embroiderable items match “{q.trim()}”.</p>}


              {chosen.map((p) => {
                const ci = colourIndex(p);
                const colours = ci >= 0 ? [...new Set(p.variants.map((v) => v.options[ci]))] : [];
                const shown = p.variants.filter((v) => ci < 0 || v.options[ci] === colour[p.handle]);
                const n = p.variants.reduce((s, v) => s + (qty[v.id] ?? 0), 0);
                return (
                  <article key={p.handle} className="ml-emb__item">
                    <header>
                      {p.image && <img src={img(p.image)!} alt="" width={64} height={64} />}
                      <h3>{p.title}</h3>
                      <button type="button" className="ml-emb__link" onClick={() => { loaded.current.delete(p.handle); setChosen((c) => c.filter((x) => x.handle !== p.handle)); setQty((x) => { const y = { ...x }; p.variants.forEach((v) => delete y[v.id]); return y; }); }}>Remove</button>
                    </header>
                    {/* (Han, 3 Dec 2026) the site's own dropdown, not the system menu. (Han, 10 Dec 2026) an item in one colour
                        still shows it, greyed out, so every item reads the same */}
                    <div className="ml-acct__field">
                      <label htmlFor={`emb-c-${p.handle}`}>{ci >= 0 ? p.options[ci] : 'Colour'}</label>
                      {colours.length > 1
                        ? <Select id={`emb-c-${p.handle}`} value={colour[p.handle] ?? ''} options={colours.map((c) => ({ value: c, label: c, swatch: dotBackground(c) }))} onChange={(v) => setColour((c) => ({ ...c, [p.handle]: v }))} />
                        : <Select id={`emb-c-${p.handle}`} disabled value="one" options={[{ value: 'one', label: colours[0] ?? 'One colour only', swatch: colours[0] ? dotBackground(colours[0]) : undefined }]} onChange={() => {}} />}
                    </div>
                    {/* (Han, 3 Dec 2026: friendlier embroidery flow) a box for each size in stock; sold-out sizes on one line */}
                    {shown.some((v) => v.available) && <div className="ml-emb__sizes">
                      {shown.filter((v) => v.available).map((v) => (
                        <label key={v.id}>
                          <span>{sizeName(v, ci)}</span>
                          <input type="number" inputMode="numeric" min={0} max={MAX_ITEMS} value={qty[v.id] ?? ''} placeholder="0"
                            onChange={(e) => setQty((x) => ({ ...x, [v.id]: Math.max(0, Math.min(MAX_ITEMS, Math.floor(Number(e.target.value) || 0))) }))} aria-label={`${p.title} ${v.title} quantity`} />
                          <small>{money(v.price)}</small>
                        </label>
                      ))}
                    </div>}
                    {shown.some((v) => !v.available) && <p className="ml-emb__soldout">Sold out: {shown.filter((v) => !v.available).map((v) => sizeName(v, ci)).join(', ')}</p>}
                    {n > 0 && <p className="ml-acct__hint">{n} selected{colours.length > 1 ? ' across all colours' : ''}</p>}
                  </article>
                );
              })}
              {q.trim().length < 2 && picks.length > 0 && !chosen.length && (
                <section className="ml-emb__picks" aria-labelledby="emb-picks-title">
                  <h3 id="emb-picks-title">Popular for embroidery</h3>
                  <ul>
                    {picks.map((h) => {
                      const on = chosen.some((p) => p.handle === h.handle);
                      return (
                        <li key={h.handle}>
                          {/* (Han, 11 Dec 2026) laid out like the store's product cards: a square picture, the add
                              button on it, then the name, the brand and the price */}
                          <button type="button" onClick={() => void loadProduct(h.handle)} disabled={on} aria-pressed={on} aria-label={`${on ? 'Added' : 'Add'} ${h.title}`}>
                            <span className="ml-emb__pick-img">
                              {h.image ? <img src={img(h.image, 500)!} alt="" width={250} height={250} loading="lazy" /> : null}
                              <b className="ml-emb__pick-add" aria-hidden="true">{on ? '✓' : '+'}</b>
                            </span>
                            <span className="ml-emb__pick-title">{h.title}</span>
                            {h.vendor && <span className="ml-emb__pick-vendor">{h.vendor}</span>}
                            {h.colours && h.colours.length > 0 && (
                              <span className="ml-emb__pick-dots" aria-label={`Colours: ${h.colours.map((c) => c.name).join(', ')}`}>
                                {h.colours.slice(0, 6).map((c) => <i key={c.name} style={{ background: c.bg }} title={c.name} aria-hidden="true" />)}
                                {h.colours.length > 6 && <small aria-hidden="true">+{h.colours.length - 6}</small>}
                              </span>
                            )}
                            <span className="ml-emb__pick-price">
                              <span className={h.compareAt ? 'is-sale' : undefined}>From {money(h.from)}</span>
                              {h.compareAt ? <s>{money(h.compareAt)}</s> : null}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>
          )}

          {kind === 'own' && (
            <div className="ml-emb__own">
              <div className="ml-acct__row">
                <div className="ml-acct__field">
                  <label htmlFor="emb-type">Type of item</label>
                  {/* (Han, 3 Dec 2026) the site's own dropdown, not the system menu */}
                  <Select id="emb-type" value={ownType} options={OWN_TYPES.map((t) => ({ value: t.id, label: t.label }))} onChange={setOwnType} />
                </div>
                <div className="ml-acct__field">
                  <label htmlFor="emb-count">How many</label>
                  <div className="ml-acct__control"><input id="emb-count" type="number" inputMode="numeric" min={1} max={MAX_ITEMS} value={ownCount} onChange={(e) => setOwnCount(Math.max(0, Math.min(MAX_ITEMS, Math.floor(Number(e.target.value) || 0))))} /></div>
                </div>
              </div>
              {/* (Han, 3 Dec 2026: garment styles) a T-shirt's, polo's or work shirt's sleeves, for the preview */}
              {OWN_SLEEVE_CHOICE.includes(ownType) && (
                // (Han, 3 Dec 2026: friendlier embroidery flow) a visible label for the sleeve buttons
                <div className="ml-emb__field">
                <p className="ml-emb__label" id="emb-sleeves">Sleeves</p>
                <div className="ml-emb__chips" role="group" aria-labelledby="emb-sleeves">
                  {(['short', 'long'] as const).map((v) => (
                    <button key={v} type="button" className="ml-emb__chip" aria-pressed={ownSleeve === v} onClick={() => setOwnSleeves((m) => ({ ...m, [ownType]: v }))}>{SLEEVE_LABELS[v]}</button>
                  ))}
                </div>
                </div>
              )}
              <div className="ml-acct__field">
                <label htmlFor="emb-desc">Colour and description <span className="ml-acct__opt">(optional)</span></label>
                <div className="ml-acct__control"><input id="emb-desc" maxLength={80} value={ownDesc} onChange={(e) => setOwnDesc(e.target.value)} placeholder="Navy cotton polos" /></div>
              </div>
              <p className="ml-emb__note">Drop off only: bring the items to our shop in Dili after you order. We start when they arrive and the proof is approved.</p>
            </div>
          )}

          {/* (Han, 3 Dec 2026: friendlier embroidery flow) the message sits with the buttons, kept on screen on phones */}
          <div className="ml-emb__bar">
            {alertMsg && <p className="ml-acct__alert" role="alert">{alertMsg}</p>}
            <div className="ml-emb__nav">
              {/* (Han, 3 Dec 2026: friendlier embroidery flow) the running total sits by the main button */}
              <span className="ml-emb__count" aria-live="polite">{count > 0 && `${count} item${count > 1 ? 's' : ''}${garments > 0 ? ` · ${money(garments)}` : ''}`}</span>
              <button type="button" className="ml-acct__submit" onClick={next1}>Continue to design</button>
            </div>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className={`ml-emb__panel${shape ? ' ml-emb__panel--design' : ''}`} aria-labelledby="emb-s2">
          <h2 id="emb-s2" tabIndex={-1}>Your design</h2>
          {shape && (
            <div className="ml-emb__preview">
              <GarmentViews shape={shape} style={look.style} sleeve={look.sleeve} garmentType={garmentType} colour={garmentColour} positions={allPositions}
                logo={logos.flatMap((l) => (l.position ? [l.position] : []))} texts={textMarks} onToggle={tap}
                labels={many ? labels : undefined} images={images}
                zoomAt={zoomAt} marks={marks} textFont={sizeFraction(TEXT_LETTER_CM, garmentType)} onZoomOut={() => setZoom(null)} />
              {/* (Han, 3 Dec 2026) The legend, then how to use it, or what the zoomed view shows and how to go back */}
              <div className="ml-emb__legend">
                <ul className="ml-emb__keys" aria-label="Key">
                  <li><span className="ml-emb__key is-on" aria-hidden="true" />Logo</li>
                  <li><span className="ml-emb__key is-text" aria-hidden="true">Aa</span>Text or names</li>
                </ul>
                <p className="ml-emb__how" role="status">
                  {zoomAt ? (
                    <><span><strong>{zoomAt}</strong> · {zoomInfo}</span><button type="button" className="ml-emb__link" onClick={() => setZoom(null)}>Show all views</button></>
                  ) : (
                    // (Han, 3 Dec 2026: friendlier embroidery flow) shorter: what to do now, in one line
                    <span>{current ? `Tap a spot to place ${cards.length > 1 ? (cardName(current) === 'Text' ? 'the text' : cardName(current)) : current.kind === 'logo' ? 'your logo' : 'your text'}.` : 'Add a logo or text below.'}{current && allPositions.some((p) => /arm/i.test(p)) ? ' Arms are on the side views.' : ''}</span>
                  )}
                </p>
                {/* (Han, 3 Dec 2026: friendlier embroidery flow) the total so far, under the preview on desktop */}
                {total > 0 && <p className="ml-emb__sum">Total so far <strong>{money(total)}</strong></p>}
                {/* (Han, 3 Dec 2026) With a name per item, flip through the names on the preview */}
                {eachCard && filled.length > 1 && shownName && (
                  <p className="ml-emb__names-nav">
                    <button type="button" className="ml-emb__step-btn" aria-label="Previous name" onClick={() => { setNameAt((i) => (i + filled.length - 1) % filled.length); if (eachCard.position) zoomTo(eachCard.position); }}>‹</button>
                    <span role="status">Showing <strong>{shownName.name}</strong> · {(nameAt % filled.length) + 1} of {filled.length}</span>
                    <button type="button" className="ml-emb__step-btn" aria-label="Next name" onClick={() => { setNameAt((i) => (i + 1) % filled.length); if (eachCard.position) zoomTo(eachCard.position); }}>›</button>
                  </p>
                )}
              </div>
            </div>
          )}

          <fieldset className="ml-emb__group">
            <legend>What to embroider</legend>
            {!logoOn && !texts.length && <p className="ml-acct__hint">Add a logo, text, or both. Each one goes on one spot; add another to fill another spot.</p>}
            {guest && logoOn && <p className="ml-acct__hint ml-emb__signin">Saved a logo with us? <a href="/account/login?next=/embroidery">Sign in to use it</a></p>}
            {logos.map((l, k) => {
              const me: Card = { kind: 'logo', id: l.id };
              const o = origOf(l);
              const oName = o && o !== l ? logoName(logoIdx(o.id)) : '';
              const reuse = reusable(k);
              const size = sizeOf(l);
              // (Han, 3 Dec 2026: friendlier embroidery flow) a card that isn't being edited folds to one line
              if (!same(current, me)) {
                const miss = logoMissing(l);
                const thumb = o?.preview ? <img src={o.preview} alt="" /> : <span>{l.source === 'email' ? 'Later' : l.source === 'on-file' || o?.source === 'on-file' ? 'On file' : 'PNG'}</span>;
                const savedName = o?.source === 'saved' ? savedOf(o.saved)?.name ?? '' : '';
                const what = l.source === 'same' ? `Same as ${oName}` : l.source === 'email' ? 'File sent later' : l.source === 'on-file' ? 'From an earlier order' : savedName;
                return foldLine(me, `emb-logo-${l.id}`, logoName(k), thumb, [what, l.position, size && sizeWords(size.label)].filter(Boolean).join(' · '), miss);
              }
              const isSame = l.source === 'same';
              return (
                <div key={l.id} id={`emb-logo-${l.id}`} tabIndex={-1} className={`ml-emb__logo${cards.length > 1 ? ' is-active' : ''}${same(problem?.card ?? null, me) ? ' is-error' : ''}`} onFocusCapture={() => edit(me)} onPointerDown={() => edit(me)}>
                  <div className="ml-emb__logo-head">
                    <strong>{logoName(k)}{oName && <span className="ml-emb__same"> · same as {oName}</span>}</strong>
                    <button type="button" className="ml-emb__link" onClick={() => removeLogo(k)}>Remove</button>
                  </div>
                  {/* (Han, 3 Dec 2026: friendlier embroidery flow) a new logo shows where the file comes from; a reused one
                      shows which logo it is, with a link to switch */}
                  {!isSame && <div className="ml-emb__choices">
                    {([['saved', 'One of your saved logos'], ['upload', 'Upload a new logo'], ['email', 'I’ll send it later']] as const).filter(([v]) => v !== 'saved' || (onFile?.signedIn ?? false)).map(([v, t]) => {
                      const savedOff = v === 'saved' && !savedList.length; // (Han, 4 Dec 2026)
                      const off = savedOff;
                      const why = savedOff ? savedWhy : '';
                      return (
                        <label key={v} className={`ml-acct__check${off ? ' is-disabled' : ''}`}>
                          <input type="radio" name={`emb-logo-${l.id}`} checked={l.source === v} disabled={off} aria-describedby={off && why ? `emb-why-${l.id}-${v}` : undefined} onChange={() => (v === 'saved' ? patchLogo(l.id, { source: 'saved', same: null, saved: null, file: null, preview: null }) : setSource(l, v))} />
                          {/* (Han, 3 Dec 2026) the reason on its own line under the choice */}
                          <span className="ml-emb__choice-text"><span>{t}</span>{off && why && <small id={`emb-why-${l.id}-${v}`} className="ml-emb__why">{why} · <a href="/account#logos-h">Add one to your account</a></small>}</span>
                        </label>
                      );
                    })}
                  </div>}
                  {!isSame && reuse.length > 0 && (
                    <button type="button" className="ml-emb__link ml-emb__switch" onClick={() => setSource(l, 'same', reuse[0].id)}>Use the same logo as {logoName(logoIdx(reuse[0].id))} instead (no setup fee)</button>
                  )}
                  {/* (Han, 3 Dec 2026: one spot per logo or text) one logo in two places: reuse an earlier one, no second setup fee */}
                  {isSame && (reuse.length > 1 || !o) && <div className="ml-emb__choices">
                    {reuse.map((r) => (
                      <label key={`same-${r.id}`} className="ml-acct__check">
                        <input type="radio" name={`emb-logo-${l.id}`} checked={l.source === 'same' && l.same === r.id} onChange={() => setSource(l, 'same', r.id)} />
                        <span className="ml-emb__choice-text"><span>The same logo as {logoName(logoIdx(r.id))}</span></span>
                      </label>
                    ))}
                  </div>}
                  {l.source === 'saved' && (
                    <div className="ml-emb__saved" role="radiogroup" aria-label={`Which saved logo is ${logoName(k)}`}>
                      {savedList.map((sl) => (
                        <label key={sl.id} className={`ml-emb__saved-opt${l.saved === sl.id ? ' is-on' : ''}`}>
                          <input type="radio" name={`emb-saved-${l.id}`} checked={l.saved === sl.id} onChange={() => patchLogo(l.id, { saved: sl.id, file: { path: '', name: sl.name }, preview: sl.url })} />
                          <img src={sl.url} alt="" />
                          <span><strong>{sl.name}</strong><small className={sl.setUp ? 'is-ready' : ''}>{sl.setUp ? 'Set up · no setup fee' : 'Setup fee applies'}</small></span>
                        </label>
                      ))}
                    </div>
                  )}
                  {l.source === 'upload' && (
                    <div className="ml-emb__upload">
                      <div className="ml-emb__logo-preview" aria-hidden={!l.file}>
                        {l.preview ? <img src={l.preview} alt={`Preview of ${l.file?.name ?? 'the logo'}`} /> : <span>{l.file ? l.file.name.split('.').pop()?.toUpperCase() : 'No logo yet'}</span>}
                      </div>
                      <div className="ml-emb__upload-side">
                        <label className="ml-acct__submit ml-acct__submit--outline ml-emb__file-btn">
                          <input type="file" className="ml-emb__file-input" accept="image/png,.png" onChange={(e) => { void upload(l.id, e.target.files?.[0]); e.target.value = ''; }} />
                          {uploading === l.id ? 'Uploading…' : l.file ? 'Choose another file' : 'Choose a file'}
                        </label>
                        <p className="ml-acct__hint">{l.file ? l.file.name : 'PNG only, up to 15 MB. A PNG with a transparent background works best.'}</p>
                      </div>
                    </div>
                  )}
                  {l.source === 'same' && o && (
                    <div className="ml-emb__upload">
                      <div className="ml-emb__logo-preview">
                        {o.preview ? <img src={o.preview} alt={`${oName}’s logo`} /> : <span>{o.source === 'on-file' ? 'From your earlier order' : o.source === 'saved' ? savedOf(o.saved)?.name ?? 'Saved logo' : 'Same logo'}</span>}
                      </div>
                      <div className="ml-emb__upload-side">
                        <p className="ml-acct__hint">The same file as {oName}, at the same size. No second setup fee: you pay for this spot only.</p>
                      </div>
                    </div>
                  )}
                  {l.source === 'same' && !o && <p className="ml-acct__hint">Choose which logo goes here.</p>}
                  {isSame && newLogoOk && <button type="button" className="ml-emb__link ml-emb__switch" onClick={() => setSource(l, 'upload')}>Use a different logo instead</button>}
                  {l.source === 'email' && <p className="ml-acct__hint">Send the file to us on WhatsApp or by email after you order, with your order number.</p>}
                  <p className="ml-emb__label">Where should this logo go?</p>
                  <div className="ml-emb__chips" role="group" aria-label={`Where ${logoName(k)} goes`}>
                    {allPositions.map((p) => {
                      const on = l.position === p;
                      const h = holder(p);
                      const taken = !!h && !same(h, me); // (Han, 3 Dec 2026: one per position)
                      // (Han, 3 Dec 2026: friendlier embroidery flow) a taken spot stays readable; tapping it says who's there
                      return (
                        <button key={p} type="button" aria-pressed={on} className={`ml-emb__chip${taken ? ' is-taken' : ''}`} aria-disabled={taken || undefined}
                          onClick={() => { if (taken) { setSpotNote({ card: cardKey(me), msg: `${cardName(h!)} is here. Edit ${cardName(h!)} to move it.` }); zoomTo(p); return; } place(p, me); zoomTo(p); }} onFocus={() => zoomTo(p)}>
                          {p}{taken && <small> · {cardName(h!)}</small>}
                        </button>
                      );
                    })}
                  </div>
                  <p className="ml-emb__add-note" role="status">{spotNote?.card === cardKey(me) ? spotNote.msg : ''}</p>
                  <p className="ml-emb__label">Logo size</p>
                  {l.source === 'same' ? (
                    <p className="ml-acct__hint">{o && size ? `Same size as ${oName}: ${size.label.toLowerCase()}, ${money(size.price)} per position. No setup fee.` : `Same size as the logo it reuses.`}</p>
                  ) : (
                    <div className="ml-emb__sizeopts">
                      {sizesFor(l.id).map((sz) => (
                        <label key={sz.id} className="ml-emb__sizeopt">
                          <input type="radio" name={`emb-size-${l.id}`} checked={l.size === sz.id} onChange={() => { patchLogo(l.id, { size: sz.id }); setSizeNote((n) => ({ ...n, [l.id]: '' })); }}
                            onFocus={() => { if (l.position) zoomTo(l.position); }} />
                          <span><strong>{sz.label}</strong>{money(sz.price)} per position{l.source !== 'on-file' && !(l.source === 'saved' && savedOf(l.saved)?.setUp) && prices.setup[sz.id] ? `, plus ${money(prices.setup[sz.id].price)} one-off setup` : ''}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  {l.source !== 'same' && sizesFor(l.id).length < prices.logo.length && (
                    <p className="ml-acct__hint" role="status">{sizeNote[l.id] || `Only the small logo on the ${spotsOf(l.id).filter((p) => !prices.logo.every((sz) => logoSizeFits(sz.label, sizeLabels, p, garmentType))).map((p) => p.toLowerCase()).join(' and ')}: a larger one would be stitched at the same size there.`}</p>
                  )}
                  {l.source !== 'same' && cardsOf(l.id) > 1 && <p className="ml-acct__hint">{logos.filter((x) => x.source === 'same' && x.same === l.id).map((x) => logoName(logoIdx(x.id))).join(' and ')} use{cardsOf(l.id) > 2 ? '' : 's'} this logo too, at this size.</p>}
                </div>
              );
            })}
            {texts.map((t, k) => {
              const me: Card = { kind: 'text', id: t.id };
              const s = prices.text.find((x) => x.id === t.size) ?? null;
              const what = t.mode === 'each' ? 'names' : 'text';
              // (Han, 3 Dec 2026: friendlier embroidery flow) a card that isn't being edited folds to one line
              if (!same(current, me)) {
                const says = t.mode === 'each' ? `${filledOf(t).length} name${filledOf(t).length === 1 ? '' : 's'}` : t.text.trim() ? `“${t.text.trim()}”` : '';
                return foldLine(me, `emb-textcard-${t.id}`, textName(k), <span aria-hidden="true">Aa</span>, [says, t.position, s && shortText(s.label)].filter(Boolean).join(' · '), textMissing(t));
              }
              return (
                <div key={t.id} id={`emb-textcard-${t.id}`} tabIndex={-1} className={`ml-emb__logo ml-emb__textcard${cards.length > 1 ? ' is-active' : ''}${same(problem?.card ?? null, me) ? ' is-error' : ''}`} onFocusCapture={() => edit(me)} onPointerDown={() => edit(me)}>
                  <div className="ml-emb__logo-head">
                    <strong>{textName(k)}</strong>
                    <button type="button" className="ml-emb__link" onClick={() => removeText(k)}>Remove</button>
                  </div>
                  <div className="ml-emb__choices">
                    {([['same', 'The same text on every item'], ['each', 'A different name on each item']] as const).map(([v, label]) => {
                      // (my call) one text at most has a name per item
                      const off = v === 'each' && !!eachCard && eachCard.id !== t.id;
                      return (
                        <label key={v} className={`ml-acct__check${off ? ' is-disabled' : ''}`}>
                          <input type="radio" name={`emb-tmode-${t.id}`} checked={t.mode === v} disabled={off} aria-describedby={off ? `emb-twhy-${t.id}` : undefined} onChange={() => patchText(t.id, { mode: v })} />
                          <span className="ml-emb__choice-text"><span>{label}</span>{off && <small id={`emb-twhy-${t.id}`} className="ml-emb__why">{textName(texts.indexOf(eachCard!))} has the names. One text can have a name per item.</small>}</span>
                        </label>
                      );
                    })}
                  </div>
                  {t.mode === 'same' && (
                    <div className="ml-acct__field">
                      <label htmlFor={`emb-text-${t.id}`}>Text to embroider</label>
                      <div className="ml-acct__control"><input id={`emb-text-${t.id}`} maxLength={TEXT_MAX} value={t.text} onChange={(e) => patchText(t.id, { text: e.target.value })} placeholder="Company name" /></div>
                    </div>
                  )}
                  {t.mode === 'each' && (
                    <div className="ml-emb__names" id={`emb-names-${t.id}`}>
                      <p className="ml-acct__hint">One name per item, up to {NAME_MAX} characters. Leave a box empty for an item without a name; you only pay for the names.</p>
                      <details className="ml-emb__paste">
                        <summary>Paste a list of names</summary>
                        <textarea className="ml-emb__textarea" rows={4} value={t.paste} onChange={(e) => patchText(t.id, { paste: e.target.value })} placeholder={'Maria\nJoão\nAna'} aria-label="Names, one per line" />
                        <button type="button" className="ml-acct__submit ml-acct__submit--outline" onClick={() => fillFromPaste(t)}>Fill the boxes in order</button>
                      </details>
                      {[...new Set(slots.map((x) => x.group))].map((g) => (
                        <div key={g} className="ml-emb__namegroup">
                          <p className="ml-emb__label">{g}</p>
                          <div className="ml-emb__namegrid">
                            {slots.filter((x) => x.group === g).map((x, i) => (
                              <label key={x.key}>
                                <span>{i + 1}</span>
                                <input maxLength={NAME_MAX} value={t.names[x.key] ?? ''} onChange={(e) => patchText(t.id, { names: { ...t.names, [x.key]: e.target.value } })} aria-label={`Name for ${x.item}`} />
                              </label>
                            ))}
                          </div>
                        </div>
                      ))}
                      <p className="ml-emb__count">{filledOf(t).length} of {slots.length} named</p>
                    </div>
                  )}
                  <p className="ml-emb__label">Where should {manyTexts ? `this ${what === 'names' ? 'text' : what}` : `the ${what}`} go?</p>
                  <div className="ml-emb__chips" role="group" aria-label={`Where ${textName(k)} goes`}>
                    {allPositions.map((p) => {
                      const on = t.position === p;
                      const h = holder(p);
                      const taken = !!h && !same(h, me); // a spot with a logo or another text can't take this one (QA loop 2026-12-03, W4-2)
                      // (Han, 3 Dec 2026: friendlier embroidery flow) a taken spot stays readable; tapping it says who's there
                      return (
                        <button key={p} type="button" aria-pressed={on} className={`ml-emb__chip${taken ? ' is-taken' : ''}`} aria-disabled={taken || undefined}
                          onClick={() => { if (taken) { setSpotNote({ card: cardKey(me), msg: `${cardName(h!)} is here. Edit ${cardName(h!)} to move it.` }); zoomTo(p); return; } place(p, me); zoomTo(p); }} onFocus={() => zoomTo(p)}>
                          {p}{taken && <small> · {cardName(h!)}</small>}
                        </button>
                      );
                    })}
                  </div>
                  <p className="ml-emb__add-note" role="status">{spotNote?.card === cardKey(me) ? spotNote.msg : ''}</p>
                  <p className="ml-emb__label">Text size</p>
                  {prices.text.length > 1 ? (
                    <div className="ml-emb__sizeopts">
                      {prices.text.map((sz) => (
                        <label key={sz.id} className="ml-emb__sizeopt">
                          <input type="radio" name={`emb-tsize-${t.id}`} checked={t.size === sz.id} onChange={() => patchText(t.id, { size: sz.id })} onFocus={() => { if (t.position) zoomTo(t.position); }} />
                          <span><strong>{sz.label}</strong>{money(sz.price)} per item</span>
                        </label>
                      ))}
                    </div>
                  ) : s && <p className="ml-acct__hint">{s.label}, {money(s.price)} per item{t.mode === 'each' ? ' with a name' : ''}.</p>}
                  {/* (Han, 11 Dec 2026) thread colour: the colours that stand out on this garment first */}
                  <p className="ml-emb__label" id={`emb-thr-${t.id}`}>Thread colour</p>
                  <p className="ml-emb__thread-group">Stands out on this garment</p>
                  <div className="ml-emb__chips" role="group" aria-labelledby={`emb-thr-${t.id}`}>
                    {threads.recommended.map((c) => (
                      <button key={c.name} type="button" className="ml-emb__chip ml-emb__thread" aria-pressed={threadOf(t) === c.name} onClick={() => { patchText(t.id, { colour: c.name }); if (t.position) zoomTo(t.position); }}>
                        <i style={{ background: c.hex }} aria-hidden="true" />{c.name}
                      </button>
                    ))}
                  </div>
                  <details className="ml-emb__thread-more" open={threads.others.some((c) => c.name === t.colour) || undefined}>
                    <summary>More colours</summary>
                    <div className="ml-emb__chips" role="group" aria-label="More thread colours">
                      {threads.others.map((c) => (
                        <button key={c.name} type="button" className="ml-emb__chip ml-emb__thread" aria-pressed={threadOf(t) === c.name} onClick={() => { patchText(t.id, { colour: c.name }); if (t.position) zoomTo(t.position); }}>
                          <i style={{ background: c.hex }} aria-hidden="true" />{c.name}
                        </button>
                      ))}
                    </div>
                    <p className="ml-acct__hint">These are harder to read on this garment.</p>
                  </details>
                </div>
              );
            })}
            {/* (Han, 3 Dec 2026: one spot per logo or text) Add buttons: each adds one card for one more spot, while spots are free */}
            {/* (Han, 3 Dec 2026: friendlier embroidery flow) "Add another logo" asks first: the same logo or a different one */}
            {askLogo && canAddLogo && reusable(logos.length).length > 0 ? (
              <div className="ml-emb__ask" role="group" aria-labelledby="emb-ask">
                <p id="emb-ask" className="ml-emb__label">Which logo goes on the next spot?</p>
                <div className="ml-emb__adds">
                  {reusable(logos.length).map((r, i, all) => (
                    <button key={r.id} type="button" className="ml-acct__submit ml-acct__submit--outline ml-emb__add-logo" onClick={() => addLogo(r.id)}>
                      {all.length > 1 ? `Same as ${logoName(logoIdx(r.id))}` : 'Same logo again'} <small>(no setup fee)</small>
                    </button>
                  ))}
                  <button type="button" className="ml-acct__submit ml-acct__submit--outline ml-emb__add-logo" onClick={() => addLogo('new')}>A different logo</button>
                  <button type="button" className="ml-emb__link" onClick={() => setAskLogo(false)}>Cancel</button>
                </div>
              </div>
            ) : (
              <div className="ml-emb__adds">
                {canAddLogo && (
                  <button type="button" className="ml-acct__submit ml-acct__submit--outline ml-emb__add-logo" onClick={() => addLogo()}>
                    {logoOn ? 'Add another logo' : 'Add a logo'}
                  </button>
                )}
                {canAddText && (
                  <button type="button" className="ml-acct__submit ml-acct__submit--outline ml-emb__add-logo" onClick={addText}>{texts.length ? 'Add more text' : 'Add text'}</button>
                )}
              </div>
            )}
            <p className="ml-emb__add-note" role="status">{addNote}</p>
            {(logoOn || texts.length > 0) && room <= 0 && <p className="ml-acct__hint">Every spot on this item has a logo or text. Remove one to use its spot for something else.</p>}
          </fieldset>

          {/* (Han, 3 Dec 2026: the "Anything else?" note is removed; the proof step covers details) */}
          <div className="ml-emb__bar">
            {alertMsg && <p className="ml-acct__alert" role="alert">{alertMsg}</p>}
            <div className="ml-emb__nav">
              <button type="button" className="ml-acct__submit ml-acct__submit--outline" onClick={() => go(1)}>Back</button>
              <button type="button" className="ml-acct__submit" onClick={next2} disabled={uploading != null}>Review price{total > 0 ? ` · ${money(total)}` : ''}</button>
            </div>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="ml-emb__panel" aria-labelledby="emb-s3">
          <h2 id="emb-s3" tabIndex={-1}>Review</h2>
          {/* (Han, 3 Dec 2026: friendlier embroidery flow) a small picture of the design: only the spots in use are
              passed, so no empty dashed spots show, and only the front plus the views with a mark */}
          {shape && (
            <div className="ml-emb__review-pic" role="img" aria-label={`Your design: ${cards.map((c) => `${cardName(c)} on the ${(posOf(c) ?? '').toLowerCase()}`).join(', ')}`}>
              <GarmentViews shape={shape} style={look.style} sleeve={look.sleeve} garmentType={garmentType} colour={garmentColour} positions={allPositions.filter((p) => holder(p))}
                logo={logos.flatMap((l) => (l.position ? [l.position] : []))} texts={textMarks} onToggle={() => {}}
                labels={distinct.length > 1 ? labels : undefined} images={images} zoomAt={null} marks={marks} textFont={sizeFraction(TEXT_LETTER_CM, garmentType)} />
            </div>
          )}
          <table className="ml-emb__table">
            <tbody>
              {kind === 'store' && storeLines.map(({ p, v, n }) => (
                <tr key={v.id}><th scope="row">{p.title}{v.title && <small>{v.title}</small>}</th><td>{n} × {money(v.price)}</td><td>{money(n * v.price)}</td></tr>
              ))}
              {kind === 'own' && (
                <tr><th scope="row">{itemsLabel}<small>Drop off at our shop in Dili</small></th><td></td><td>–</td></tr>
              )}
              {logoLines.map(({ m, card, label, uses, size, qty: n, setup }) => size && (
                <Fragment key={card.id}>
                  <tr><th scope="row">{distinct.length > 1 ? `${label}, ${size.label.toLowerCase()}` : size.label}<small>{m.positions.join(', ')}{uses > 1 ? ` · the same logo on ${uses} spots` : ''}</small></th><td>{n} × {money(size.price)}</td><td>{money(n * size.price)}</td></tr>
                  {setup && <tr><th scope="row">{distinct.length > 1 ? `${label} setup` : 'Logo setup'}<small>One-off, for a new logo{uses > 1 ? `, once for ${uses === 2 ? 'both' : `all ${uses}`} spots` : ''}</small></th><td>1 × {money(setup.price)}</td><td>{money(setup.price)}</td></tr>}
                </Fragment>
              ))}
              {textLines.map(({ t, k, size: s, qty: n }) => s && n > 0 && (
                <tr key={`t${t.id}`}><th scope="row">{t.mode === 'each' ? (manyTexts ? `${textName(k)}, names` : 'Names, one per item') : manyTexts ? `${textName(k)}, ${s.label.toLowerCase()}` : s.label}<small>{t.mode === 'each' ? [...new Set(slots.map((x) => x.group))].map((g) => { const ns = slots.filter((x) => x.group === g && t.names[x.key]?.trim()).map((x) => t.names[x.key].trim()); return ns.length ? `${g}: ${ns.join(', ')}` : ''; }).filter(Boolean).join(' · ') : `“${t.text.trim()}”`} · {t.position} · {threadOf(t)} thread</small></th><td>{n} × {money(s.price)}</td><td>{money(n * s.price)}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><th scope="row">Total</th><td></td><td>{money(total)}</td></tr></tfoot>
          </table>
          <ul className="ml-emb__notes">
            <li>{proofNote}</li>
            {distinct.some((l) => l.source === 'email') && <li>Send us {distinct.length > 1 ? 'the logos you haven’t uploaded' : 'your logo'} after you order, with your order number.</li>}
            {distinct.some((l) => l.source === 'saved' && !savedOf(l.saved)?.setUp) && <li>A saved logo that isn’t set up yet pays its setup fee once. After we set it up, it has none.</li>}
            {distinct.some((l) => l.source === 'on-file') && <li>We’ll use {distinct.length > 1 ? 'the logos' : 'the logo'} from your earlier order. If we can’t find {distinct.length > 1 ? 'one' : 'it'}, we’ll ask you for it (setup fee may apply).</li>}
            {kind === 'own' && <li>Bring your {ownCount} item{ownCount > 1 ? 's' : ''} to our shop in Dili. We start when they arrive.</li>}
          </ul>
          <div className="ml-emb__bar">
            {alertMsg && <p className="ml-acct__alert" role="alert">{alertMsg}</p>}
            <div className="ml-emb__nav">
              <button type="button" className="ml-acct__submit ml-acct__submit--outline" onClick={() => go(2)}>Back</button>
              <button type="button" className="ml-acct__submit" onClick={addToCart}>Add to cart · {money(total)}</button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
