'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useCart } from '@/lib/cart';
import { GarmentViews, garmentHex, garmentShape, spotView } from './GarmentViews.client';
import { Select } from '@/components/ui/Select.client';
import { LeaveConfirm, useLeaveGuard } from './LeaveConfirm.client';
import type { EmbProduct, EmbProductHit } from '@/app/api/embroidery/products/route';
import {
  EMB_GROUP, EMB_JOB, MAX_ITEMS, MAX_LOGOS, MAX_POSITIONS, NAME_MAX, OWN_TYPES, PNG_ONLY, TEXT_MAX, looksLikePng, money,
  sizeCm, sizeFraction, sizeWords, placementCm, spotAreaCm, TEXT_LETTER_CM,
  OWN_SLEEVE_CHOICE, SLEEVE_LABELS, defaultSleeve, garmentStyle, ownStyle as styleOfType,
  type EmbJob, type EmbPrices, type LogoSource, type Sleeve,
} from '@/lib/embroidery-shared';

// The embroidery order flow (Han, 3 Dec 2026): 1. what to embroider (store items, or the customer's own items
// dropped off at the shop), 2. the design (logo, text, positions, size), 3. review the price and add to cart.
// Everything becomes ordinary cart lines (garments + embroidery service lines) tied together by a group id;
// checkout turns each group into one customisation job, and staff send a proof before anything is stitched.

type Kind = 'store' | 'own';
// One logo being set up (Han, 3 Dec 2026: an order can have several logos, each with its own file, size and positions)
type LogoDraft = { id: number; source: LogoSource; file: { path: string; name: string } | null; preview: string | null; size: number | null; positions: string[] };
type Step = 1 | 2 | 3;

const LOGO_MAX_MB = 15; // app/api/embroidery/_logos.ts LOGO_MAX_BYTES
const colourIndex = (p: EmbProduct) => p.options.findIndex((o) => /colou?r/i.test(o));
const img = (src: string | null, w = 160) => (src ? `${src}${src.includes('?') ? '&' : '?'}width=${w}` : null);

export function EmbroideryWizard({ prices, storePositions, start }: { prices: EmbPrices; storePositions: string[]; start: { product: string | null; variant: number | null; qty?: number } }) {
  const cart = useCart();
  const top = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step>(1);
  const [kind, setKind] = useState<Kind | null>(start.product ? 'store' : null);
  const [error, setError] = useState('');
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
  const newLogo = (id: number): LogoDraft => ({ id, source: 'upload', file: null, preview: null, size: prices.logo[0]?.id ?? null, positions: [] });
  // (Han, 3 Dec 2026) The design step starts empty: the customer adds a logo, text, or both
  const logoSeq = useRef(0);
  const [logos, setLogos] = useState<LogoDraft[]>([]);
  const [active, setActive] = useState(0); // the logo that tapping the drawing places
  const [uploading, setUploading] = useState<number | null>(null); // id of the logo being uploaded
  const [textMode, setTextMode] = useState<'none' | 'same' | 'each'>('none');
  const [text, setText] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [paste, setPaste] = useState('');
  const [textPos, setTextPos] = useState('');
  const [textSize, setTextSize] = useState<number | null>(prices.text[0]?.id ?? null);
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
    setChosen((c) => [...c, p]);
    if (ci >= 0 && v) setColour((c) => ({ ...c, [p.handle]: v.options[ci] }));
    if (variant && v?.id === variant && v.available) setQty((x) => ({ ...x, [v.id]: x[v.id] || start.qty || 1 }));
    setQ('');
    setHits([]);
  };

  // (Han, 3 Dec 2026: "from an earlier order" has no setup fee, so it is only offered to a signed-in customer
  // with an earlier embroidery job; checkout checks it again.) null until known.
  const [onFile, setOnFile] = useState<{ signedIn: boolean; eligible: boolean } | null>(null);
  useEffect(() => {
    fetch('/api/embroidery/logo-on-file').then((r) => r.json()).then((d) => setOnFile({ signedIn: !!d.signedIn, eligible: !!d.eligible })).catch(() => setOnFile({ signedIn: false, eligible: false }));
  }, []);
  const onFileWhy = !onFile || onFile.eligible ? '' : onFile.signedIn ? 'We don’t have an earlier logo on your account' : 'Sign in to use a logo from an earlier order';
  // A logo set to "earlier order" before we knew moves back to upload
  useEffect(() => {
    if (onFile && !onFile.eligible) setLogos((ls) => (ls.some((l) => l.source === 'on-file') ? ls.map((l) => (l.source === 'on-file' ? { ...l, source: 'upload' } : l)) : ls));
  }, [onFile]);

  // Product page shortcut: /embroidery?product=<handle>&variant=<id>
  useEffect(() => {
    if (start.product) void loadProduct(start.product, start.variant);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
  const allPositions = kind === 'own' ? ownPositions
    : storeLook?.sleeve === 'none' ? storePositions.filter((p) => !/\b(arm|sleeve)\b/i.test(p)) : storePositions;
  const logoOn = logos.length > 0;
  const many = logos.length > 1;
  const logoName = (k: number) => (many ? `Logo ${k + 1}` : 'Logo');
  // Each logo: its size, its quantity (one per item per position) and, for a new logo, its setup fee
  const logoLines = logos.map((l, k) => {
    const size = prices.logo.find((s) => s.id === l.size) ?? null;
    return { l, k, size, qty: count * l.positions.length, setup: l.source !== 'on-file' && size ? prices.setup[size.id] ?? null : null };
  });
  const positions = logos.flatMap((l) => l.positions); // every position with a logo
  const ownerOf = (p: string) => logos.findIndex((l) => l.positions.includes(p));
  const textS = prices.text.find((s) => s.id === textSize) ?? null;
  const patchLogo = (id: number, patch: Partial<LogoDraft>) => setLogos((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  // One name box per item: store items by size and colour, own items numbered
  const slots = kind === 'own'
    ? Array.from({ length: Math.min(count, MAX_ITEMS) }, (_, k) => ({ key: `o${k}`, v: null as number | null, group: 'Your items', item: `Item ${k + 1}` }))
    : storeLines.flatMap(({ p, v, n }) => Array.from({ length: n }, (_, k) => ({ key: `${v.id}:${k}`, v: v.id as number | null, group: `${p.title}${v.title ? `, ${v.title}` : ''}`, item: `${v.title || p.title} #${k + 1}` })));
  const filled = slots.filter((x) => names[x.key]?.trim()).map((x) => ({ v: x.v, item: x.item, name: names[x.key].trim().slice(0, NAME_MAX) }));
  const shownName = filled.length ? filled[nameAt % filled.length] : null;
  const textQty = textMode === 'same' && text.trim() ? count : textMode === 'each' ? filled.length : 0;
  const textOn = textQty > 0;
  // Text never shares a spot with a logo, and doesn't default to one (QA loop 2026-12-03, W4-2)
  const textFree = allPositions.filter((p) => !positions.includes(p));
  const textAt = textFree.includes(textPos) ? textPos : textFree.includes('Right chest') ? 'Right chest' : textFree[0] ?? '';
  const total = garments + logoLines.reduce((n, x) => n + (x.size ? x.size.price * x.qty : 0) + (x.setup?.price ?? 0), 0) + (textOn && textS ? textS.price * textQty : 0);

  const shape = garmentShape(kind === 'own' ? ownType : null);
  // (Han, 3 Dec 2026: garment styles) the drawing: own items as chosen; store items from the product's title, type
  // and tags (the first line being ordered, as for the colour)
  const ownStyle = styleOfType(ownType) ?? 'polo';
  const ownSleeve: Sleeve = OWN_SLEEVE_CHOICE.includes(ownType) ? ownSleeves[ownType] ?? defaultSleeve(ownStyle) : defaultSleeve(ownStyle);
  // (Han, 3 Dec 2026) Real sizes on the preview: each mark's width as a share of the garment's width
  const garmentType = kind === 'own' ? ownType : 'shirt';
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
  const cmOf = (label?: string) => (label ? sizeCm(label) : null);
  const marks: Record<string, number> = {};
  for (const { l, size } of logoLines) { const cm = cmOf(size?.label); if (cm) for (const p of l.positions) marks[p] = sizeFraction(placementCm(cm, p, garmentType), garmentType); }
  // Text, name or company name alike, stays inside its spot's area (Han, 3 Dec 2026)
  if (textMode !== 'none' && textAt) marks[textAt] = sizeFraction(spotAreaCm(textAt, garmentType), garmentType);
  const zoomAt = zoom && shape && allPositions.includes(zoom.pos) && spotView(shape, zoom.pos) ? zoom.pos : null;
  const zoomInfo = (() => {
    if (!zoomAt) return '';
    const o = ownerOf(zoomAt);
    const isText = o < 0 && textMode !== 'none' && textAt === zoomAt;
    const what = o >= 0 ? prices.logo.find((x) => x.id === logos[o].size) : isText ? textS : null;
    if (!what) return 'Nothing here yet';
    if (isText) return `${sizeWords(what.label)}, fits within ${Math.round(spotAreaCm(zoomAt, garmentType) * 10) / 10} cm`;
    const full = cmOf(what.label);
    const cm = full ? placementCm(full, zoomAt, garmentType) : null;
    // say so when the spot is smaller than the size chosen (Han, 3 Dec 2026)
    const capped = full && cm && cm < full ? ` (the most that fits on the ${zoomAt.toLowerCase()})` : '';
    return `${o >= 0 && many ? `${logoName(o)} · ` : ''}${sizeWords(what.label)}${cm ? `, ${cm} cm wide${capped}` : ''}`;
  })();
  const zoomTo = (pos: string) => setZoom({ pos });
  // (Han, 3 Dec 2026: one logo or one text per position.) Tapping a free spot adds it to the logo being edited;
  // tapping one of its own spots removes it. A spot that holds another logo or the text is taken: free it there first.
  const textHere = (p: string) => textMode !== 'none' && textAt === p;
  const takenFor = (p: string, k: number) => logos.some((l, i) => i !== k && l.positions.includes(p)) || textHere(p);
  const togglePos = (p: string, k = active) =>
    setLogos((ls) => {
      const target = ls[k];
      if (!target) return ls;
      if (target.positions.includes(p)) return ls.map((l, i) => (i === k ? { ...l, positions: l.positions.filter((x) => x !== p) } : l));
      if (target.positions.length >= MAX_POSITIONS || ls.some((l, i) => i !== k && l.positions.includes(p)) || textHere(p)) return ls;
      return ls.map((l, i) => (i === k ? { ...l, positions: [...l.positions, p] } : l));
    });
  // (Han, 3 Dec 2026) Nothing new can be added while a logo or the text already added is still empty, so a second
  // tap on "Add another logo" doesn't stack up empty logos: the empty one is shown instead, with what it needs.
  const [addNote, setAddNote] = useState('');
  useEffect(() => setAddNote(''), [logos, text, names, textMode]);
  const unfinished = (): { note: string; focus: string } | null => {
    const k = logos.findIndex((l) => l.source === 'upload' && !l.file);
    if (k >= 0) {
      const l = logos[k];
      const name = many ? logoName(k) : 'the logo';
      return { note: uploading === l.id ? `Wait for ${name} to finish uploading.` : `Choose the file for ${name} first.`, focus: `#emb-logo-${l.id} .ml-emb__file-input` };
    }
    if (textMode === 'same' && !text.trim()) return { note: 'Type the text to embroider first.', focus: '#emb-text' };
    if (textMode === 'each' && !filled.length) return { note: 'Type at least one name first.', focus: '.ml-emb__namegrid input' };
    return null;
  };
  const blocked = () => {
    const u = unfinished();
    if (!u) return false;
    setAddNote(u.note);
    const el = document.querySelector<HTMLElement>(u.focus);
    el?.closest('.ml-emb__logo, .ml-acct__field, .ml-emb__names')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.focus({ preventScroll: true });
    return true;
  };
  const addLogo = () => {
    if (logos.length >= MAX_LOGOS || blocked()) return;
    setLogos((ls) => [...ls, newLogo(logoSeq.current++)]);
    setActive(logos.length);
  };
  const addText = () => {
    if (blocked()) return;
    setTextMode('same');
  };
  const removeLogo = (k: number) => {
    setLogos((ls) => ls.filter((_, i) => i !== k));
    setActive((a) => Math.max(0, a > k ? a - 1 : a === k ? 0 : a));
  };

  const fillFromPaste = () => {
    const list = paste.split(/[\n,;]/).map((n) => n.trim()).filter(Boolean);
    setNames(Object.fromEntries(slots.map((x, i) => [x.key, (list[i] ?? '').slice(0, NAME_MAX)])));
    // Names cut to fit are named, so the customer can shorten them themselves (QA loop 2026-12-03, W4-12)
    const cut = list.slice(0, slots.length).filter((n) => n.length > NAME_MAX);
    setError([
      list.length > slots.length ? `You pasted ${list.length} names for ${slots.length} items. The last ${list.length - slots.length} were left out.` : '',
      cut.length ? `${cut.length === 1 ? `“${cut[0]}” is` : `${cut.length} names are`} longer than ${NAME_MAX} characters and ${cut.length === 1 ? 'was' : 'were'} cut short. Check ${cut.length === 1 ? 'it' : 'them'} below and shorten ${cut.length === 1 ? 'it' : 'them'} if needed.` : '',
    ].filter(Boolean).join(' '));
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
    setStep(s);
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const next1 = () => {
    if (!kind) return setError('Choose where the items come from.');
    if (count < 1) return setError(kind === 'store' ? 'Add at least one item and choose how many.' : 'Enter how many items you’ll bring.');
    if (count > MAX_ITEMS) return setError(`For more than ${MAX_ITEMS} items, ask us for a quote.`);
    setLogos((ls) => ls.map((l) => ({ ...l, positions: l.positions.filter((p) => allPositions.includes(p)) })));
    go(2);
  };
  const next2 = () => {
    if (textMode === 'same' && !text.trim()) return setError('Enter the text, or remove the text.');
    if (textMode === 'each' && !filled.length) return setError('Enter at least one name, or remove the text.');
    if (!logoOn && textMode === 'none') return setError('Add a logo, text, or both.');
    for (const { l, k, size } of logoLines) {
      // Sentence case with or without the logo name in front (QA loop 2026-12-03, L1 S-17)
      const say = (m: string) => setError(many ? `${logoName(k)}: ${m}` : m.charAt(0).toUpperCase() + m.slice(1));
      if (!l.positions.length) return say('choose where the logo goes.');
      if (l.source === 'upload' && !l.file) return uploading === l.id ? setError('Wait for the logo to finish uploading.') : say('upload the logo, or choose another option.');
      if (!size) return say('choose the logo size.');
    }
    if (textOn && !textS) return setError('Choose the text size.');
    if (textOn && !textAt) return setError(`Every spot has a logo. Take a logo off one spot to make room for the ${textMode === 'each' ? 'names' : 'text'}.`); // (QA loop 2026-12-03, W4-2)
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

  const summary = [...logos.map((l, k) => `${logoName(k)}: ${l.positions.join(', ')}`), textOn && (textMode === 'each' ? `Names (${textAt})` : `Text: “${text.trim()}” (${textAt})`)].filter(Boolean).join(' · ');
  const namesOn = (v: number | null) => filled.filter((n) => n.v === v).map((n) => n.name).join(', ');

  // Text or names without a logo start straight away, with no proof (29 Nov test, R2-M10): say so, and ask for a
  // spelling check now instead of promising a proof (QA loop 2026-12-03, W4-3)
  const proofNote = logoOn
    ? 'We send you a proof to approve before we stitch anything.'
    : `We stitch the ${textMode === 'each' ? 'names exactly as you typed them' : 'text exactly as you typed it'}, with no proof first. Check the spelling now.`;

  const addToCart = () => {
    const group = `E${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const job: EmbJob = {
      own: kind === 'own', items: itemsLabel, count,
      logos: logos.map((l) => ({ source: l.source, file: l.source === 'upload' ? l.file?.path ?? null : null, size: l.size, positions: l.positions })),
      text: textMode === 'same' ? text.trim() : '', textSize: textOn ? textS?.id ?? null : null,
      names: textMode === 'each' ? filled : [], textPosition: textOn ? textAt : '', note: '',
    };
    if (kind === 'store') {
      for (const { p, v, n } of storeLines) {
        cart.add({ variantId: v.id, productHandle: p.handle, productTitle: p.title, variantTitle: v.title || null, sku: v.sku, price: v.price / 100, compareAtPrice: v.compareAt ? v.compareAt / 100 : null, image: v.image ?? p.image, properties: { Embroidery: summary, ...(textMode === 'each' && namesOn(v.id) ? { 'Crew names': namesOn(v.id) } : {}), [EMB_GROUP]: group } }, n);
      }
    }
    const service = (id: number, title: string, variant: string, n: number, first: boolean, price: number, extra: Record<string, string> = {}) =>
      cart.add({ variantId: id, productHandle: 'embroidery-logo', productTitle: title, variantTitle: variant, sku: null, price: price / 100, compareAtPrice: null, image: null, properties: { For: itemsLabel, ...extra, [EMB_GROUP]: group, ...(first ? { [EMB_JOB]: JSON.stringify(job) } : {}) } }, n);
    let first = true;
    // One line per logo (and one setup per new logo); the "Logo" property tells them apart in the cart
    for (const { l, k, size, qty: n, setup } of logoLines) {
      if (!size) continue;
      // The logo number and positions go in the line's own title, so the cart, checkout, the order and staff all
      // tell the logos apart; "_Logo" keeps each logo's lines separate in the cart and tells checkout which is which
      const which = { _Logo: String(k) };
      const who = many ? `${logoName(k)}: ` : '';
      service(size.id, 'Embroidery – logo', `${who}${l.positions.join(', ')} · ${size.label}`, n, first, size.price, which);
      first = false;
      if (setup) service(setup.id, 'Embroidery – logo setup', `${many ? `${logoName(k)} · ` : ''}One-off, ${size.label.toLowerCase()}`, 1, false, setup.price, which);
    }
    if (textOn && textS) {
      if (textMode === 'each') service(textS.id, 'Embroidery – names', `One per item, ${textAt} · ${textS.label}`, textQty, first, textS.price, kind === 'own' ? { 'Crew names': namesOn(null) } : {});
      else service(textS.id, 'Embroidery – text', `“${text.trim()}”, ${textAt} · ${textS.label}`, textQty, first, textS.price);
    }
    setAdded(true);
    cart.open();
  };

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
            <span>{i + 1}</span>{t}
          </li>
        ))}
      </ol>

      {step === 1 && (
        <section className="ml-emb__panel" aria-labelledby="emb-s1">
          <h2 id="emb-s1">What should we embroider?</h2>
          <div className="ml-emb__kinds" role="radiogroup" aria-label="Where the items come from">
            <button type="button" role="radio" aria-checked={kind === 'store'} className="ml-emb__kind" onClick={() => setKind('store')}>
              <strong>Items from our store</strong>
              <span>Choose polos, shirts, jackets and more. We embroider them before you collect.</span>
            </button>
            <button type="button" role="radio" aria-checked={kind === 'own'} className="ml-emb__kind" onClick={() => setKind('own')}>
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
                    {colours.length > 1 && (
                      <div className="ml-acct__field">
                        <label htmlFor={`emb-c-${p.handle}`}>{p.options[ci]}</label>
                        {/* (Han, 3 Dec 2026) the site's own dropdown, not the system menu */}
                        <Select id={`emb-c-${p.handle}`} value={colour[p.handle] ?? ''} options={colours.map((c) => ({ value: c, label: c }))} onChange={(v) => setColour((c) => ({ ...c, [p.handle]: v }))} />
                      </div>
                    )}
                    <div className="ml-emb__sizes">
                      {shown.map((v) => {
                        const name = v.options.filter((_, i) => i !== ci).join(' / ') || 'Quantity';
                        return (
                          <label key={v.id} className={v.available ? '' : 'is-off'}>
                            <span>{name}</span>
                            <input type="number" inputMode="numeric" min={0} max={MAX_ITEMS} disabled={!v.available} value={qty[v.id] ?? ''} placeholder={v.available ? '0' : '–'}
                              onChange={(e) => setQty((x) => ({ ...x, [v.id]: Math.max(0, Math.min(MAX_ITEMS, Math.floor(Number(e.target.value) || 0))) }))} aria-label={`${p.title} ${v.title} quantity`} />
                            <small>{v.available ? money(v.price) : 'Sold out'}</small>
                          </label>
                        );
                      })}
                    </div>
                    {n > 0 && <p className="ml-acct__hint">{n} selected{colours.length > 1 ? ' across all colours' : ''}</p>}
                  </article>
                );
              })}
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
                <div className="ml-emb__chips" role="group" aria-label="Sleeves">
                  {(['short', 'long'] as const).map((v) => (
                    <button key={v} type="button" className="ml-emb__chip" aria-pressed={ownSleeve === v} onClick={() => setOwnSleeves((m) => ({ ...m, [ownType]: v }))}>{SLEEVE_LABELS[v]}</button>
                  ))}
                </div>
              )}
              <div className="ml-acct__field">
                <label htmlFor="emb-desc">Colour and description <span className="ml-acct__opt">(optional)</span></label>
                <div className="ml-acct__control"><input id="emb-desc" maxLength={80} value={ownDesc} onChange={(e) => setOwnDesc(e.target.value)} placeholder="Navy cotton polos" /></div>
              </div>
              <p className="ml-emb__note">Drop off only: bring the items to our shop in Dili after you order. We start when they arrive and the proof is approved.</p>
            </div>
          )}

          {error && <p className="ml-acct__alert" role="alert">{error}</p>}
          <div className="ml-emb__nav">
            <span className="ml-emb__count">{count > 0 && `${count} item${count > 1 ? 's' : ''}`}</span>
            <button type="button" className="ml-acct__submit" onClick={next1}>Continue to design</button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className={`ml-emb__panel${shape ? ' ml-emb__panel--design' : ''}`} aria-labelledby="emb-s2">
          <h2 id="emb-s2">Your design</h2>
          {shape && (
            <div className="ml-emb__preview">
              <GarmentViews shape={shape} style={look.style} sleeve={look.sleeve} garmentType={garmentType} colour={garmentColour} positions={allPositions} logo={positions} textAt={textOn || textMode !== 'none' ? textAt : null} onToggle={(p) => logoOn && togglePos(p)}
                labels={many ? Object.fromEntries(logos.flatMap((l, k) => l.positions.map((p) => [p, String(k + 1)]))) : undefined}
                images={Object.fromEntries(logos.flatMap((l) => (l.preview ? l.positions.map((p) => [p, l.preview!]) : [])))}
                zoomAt={zoomAt} marks={marks} textSample={textMode === 'same' ? text.trim() : textMode === 'each' ? shownName?.name : ''}
                textFont={sizeFraction(TEXT_LETTER_CM, garmentType)} textPlaceholder={textMode === 'each' ? 'Name' : 'Your text'} onZoomOut={() => setZoom(null)} />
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
                    <span>{logoOn ? `Tap a spot on the garment, or choose a position in the list, to add ${many ? 'the logo you’re editing' : 'your logo'} there.` : textMode !== 'none' ? 'Choose where the text goes from the list.' : 'Add a logo or text to place it on the garment.'}{allPositions.some((p) => /arm/i.test(p)) ? ' Arms are on the side views.' : ''}</span>
                  )}
                </p>
                {/* (Han, 3 Dec 2026) With a name per item, flip through the names on the preview */}
                {textMode === 'each' && filled.length > 1 && shownName && (
                  <p className="ml-emb__names-nav">
                    <button type="button" className="ml-emb__step-btn" aria-label="Previous name" onClick={() => { setNameAt((i) => (i + filled.length - 1) % filled.length); if (textAt) zoomTo(textAt); }}>‹</button>
                    <span role="status">Showing <strong>{shownName.name}</strong> · {(nameAt % filled.length) + 1} of {filled.length}</span>
                    <button type="button" className="ml-emb__step-btn" aria-label="Next name" onClick={() => { setNameAt((i) => (i + 1) % filled.length); if (textAt) zoomTo(textAt); }}>›</button>
                  </p>
                )}
              </div>
            </div>
          )}

          <fieldset className="ml-emb__group">
            <legend>What to embroider</legend>
            {!logoOn && textMode === 'none' && <p className="ml-acct__hint">Add a logo, text, or both. You can add more than one logo.</p>}
            {logos.map((l, k) => {
              const others = (p: string) => { const o = ownerOf(p); return o >= 0 && o !== k ? o : -1; };
              return (
                <div key={l.id} id={`emb-logo-${l.id}`} className={`ml-emb__logo${many && active === k ? ' is-active' : ''}`} onFocusCapture={() => setActive(k)} onPointerDown={() => setActive(k)}>
                  <div className="ml-emb__logo-head">
                    <strong>{many ? logoName(k) : 'Logo'}</strong>
                    <button type="button" className="ml-emb__link" onClick={() => removeLogo(k)}>Remove</button>
                  </div>
                  <div className="ml-emb__choices">
                    {([['upload', 'Upload the logo'], ['on-file', 'You have it from an earlier order'], ['email', 'I’ll send it later']] as const).map(([v, t]) => {
                      const off = v === 'on-file' && !onFile?.eligible; // (Han, 3 Dec 2026)
                      return (
                        <label key={v} className={`ml-acct__check${off ? ' is-disabled' : ''}`}>
                          <input type="radio" name={`emb-logo-${l.id}`} checked={l.source === v} disabled={off} aria-describedby={off && onFileWhy ? `emb-onfile-${l.id}` : undefined} onChange={() => patchLogo(l.id, { source: v })} />
                          {/* (Han, 3 Dec 2026) the reason on its own line under the choice */}
                          <span className="ml-emb__choice-text"><span>{t}</span>{off && onFileWhy && <small id={`emb-onfile-${l.id}`} className="ml-emb__why">{onFileWhy}{!onFile?.signedIn && <> · <a href="/account/login?next=/embroidery">Sign in</a></>}</small>}</span>
                        </label>
                      );
                    })}
                  </div>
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
                  {l.source === 'email' && <p className="ml-acct__hint">Send the file to us on WhatsApp or by email after you order, with your order number.</p>}
                  <p className="ml-emb__label">Where should {many ? 'this logo' : 'the logo'} go? <span className="ml-acct__opt">Choose up to {MAX_POSITIONS}</span></p>
                  <div className="ml-emb__chips">
                    {allPositions.map((p) => {
                      const on = l.positions.includes(p);
                      const o = others(p);
                      const taken = !on && takenFor(p, k); // (Han, 3 Dec 2026: one per position)
                      return (
                        <button key={p} type="button" aria-pressed={on} className="ml-emb__chip" disabled={taken || (!on && l.positions.length >= MAX_POSITIONS)}
                          title={taken ? `${o >= 0 ? logoName(o) : 'The text'} is here. Remove it there first.` : undefined} onClick={() => { togglePos(p, k); zoomTo(p); }} onFocus={() => zoomTo(p)}>
                          {p}{o >= 0 ? <small> · {logoName(o)}</small> : textHere(p) && !on ? <small> · Text</small> : null}
                        </button>
                      );
                    })}
                  </div>
                  <p className="ml-emb__label">Logo size</p>
                  <div className="ml-emb__sizeopts">
                    {prices.logo.map((sz) => (
                      <label key={sz.id} className="ml-emb__sizeopt">
                        <input type="radio" name={`emb-size-${l.id}`} checked={l.size === sz.id} onChange={() => patchLogo(l.id, { size: sz.id })}
                          onFocus={() => { const at = zoom && l.positions.includes(zoom.pos) ? zoom.pos : l.positions[0]; if (at) zoomTo(at); }} />
                        <span><strong>{sz.label}</strong>{money(sz.price)} per position{l.source !== 'on-file' && prices.setup[sz.id] ? `, plus ${money(prices.setup[sz.id].price)} one-off setup` : ''}</span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
            {textMode !== 'none' && (
              <div className="ml-emb__logo ml-emb__textcard">
                <div className="ml-emb__logo-head">
                  <strong>Text</strong>
                  <button type="button" className="ml-emb__link" onClick={() => setTextMode('none')}>Remove</button>
                </div>
                <div className="ml-emb__choices">
                  {([['same', 'The same text on every item'], ['each', 'A different name on each item']] as const).map(([v, l]) => (
                    <label key={v} className="ml-acct__check"><input type="radio" name="emb-tmode" checked={textMode === v} onChange={() => setTextMode(v)} />{l}</label>
                  ))}
                </div>
            {textMode === 'same' && (
              <div className="ml-acct__field">
                <label htmlFor="emb-text">Text to embroider</label>
                <div className="ml-acct__control"><input id="emb-text" maxLength={TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder="Company name" /></div>
              </div>
            )}
            {textMode === 'each' && (
              <div className="ml-emb__names">
                <p className="ml-acct__hint">One name per item, up to {NAME_MAX} characters. Leave a box empty for an item without a name; you only pay for the names.</p>
                <details className="ml-emb__paste">
                  <summary>Paste a list of names</summary>
                  <textarea className="ml-emb__textarea" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Maria\nJoão\nAna'} aria-label="Names, one per line" />
                  <button type="button" className="ml-acct__submit ml-acct__submit--outline" onClick={fillFromPaste}>Fill the boxes in order</button>
                </details>
                {[...new Set(slots.map((x) => x.group))].map((g) => (
                  <div key={g} className="ml-emb__namegroup">
                    <p className="ml-emb__label">{g}</p>
                    <div className="ml-emb__namegrid">
                      {slots.filter((x) => x.group === g).map((x, k) => (
                        <label key={x.key}>
                          <span>{k + 1}</span>
                          <input maxLength={NAME_MAX} value={names[x.key] ?? ''} onChange={(e) => setNames((m) => ({ ...m, [x.key]: e.target.value }))} aria-label={`Name for ${x.item}`} />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="ml-emb__count">{filled.length} of {slots.length} named</p>
              </div>
            )}
            {(
              <>
                <p className="ml-emb__label">Where should the {textMode === 'each' ? 'names' : 'text'} go?</p>
                <div className="ml-emb__chips">
                  {allPositions.map((p) => {
                    const o = ownerOf(p); // a spot with a logo can't take the text too (QA loop 2026-12-03, W4-2)
                    return (
                      <button key={p} type="button" aria-pressed={textAt === p} className="ml-emb__chip" disabled={o >= 0} title={o >= 0 ? `${logoName(o)} is here` : undefined} onClick={() => { setTextPos(p); zoomTo(p); }} onFocus={() => zoomTo(p)}>
                        {p}{o >= 0 && <small> · {logoName(o)}</small>}
                      </button>
                    );
                  })}
                </div>
                {/* The customer's chosen spot now has a logo, so the text moved: say where (QA loop 2026-12-03, W5-7) */}
                {textPos && textAt && textPos !== textAt && ownerOf(textPos) >= 0 && (
                  <p className="ml-acct__hint" role="status">{logoName(ownerOf(textPos))} is now on {textPos}, so the {textMode === 'each' ? 'names' : 'text'} moved to {textAt}. Choose another spot above if you prefer.</p>
                )}
                <p className="ml-emb__label">Text size</p>
                <div className="ml-emb__sizeopts">
                  {prices.text.map((s) => (
                    <label key={s.id} className="ml-emb__sizeopt">
                      <input type="radio" name="emb-tsize" checked={textSize === s.id} onChange={() => setTextSize(s.id)} onFocus={() => textAt && zoomTo(textAt)} />
                      <span><strong>{s.label}</strong>{money(s.price)} per item</span>
                    </label>
                  ))}
                </div>
              </>
            )}
              </div>
            )}
            {/* (Han, 3 Dec 2026) Add buttons: a logo (several allowed) and the text (once) */}
            <div className="ml-emb__adds">
              {logos.length < MAX_LOGOS && (
                <button type="button" className="ml-acct__submit ml-acct__submit--outline ml-emb__add-logo" onClick={addLogo}>
                  {logoOn ? 'Add another logo' : 'Add a logo'}
                </button>
              )}
              {textMode === 'none' && (
                <button type="button" className="ml-acct__submit ml-acct__submit--outline ml-emb__add-logo" onClick={addText}>Add text</button>
              )}
            </div>
            <p className="ml-emb__add-note" role="status">{addNote}</p>
            {logoOn && logos.length < MAX_LOGOS && <p className="ml-acct__hint">Another logo goes on the same items, for example a client’s logo on the sleeve. Each new logo has its own setup fee.</p>}
          </fieldset>

          {/* (Han, 3 Dec 2026: the "Anything else?" note is removed; the proof step covers details) */}
          {error && <p className="ml-acct__alert" role="alert">{error}</p>}
          <div className="ml-emb__nav">
            <button type="button" className="ml-acct__submit ml-acct__submit--outline" onClick={() => go(1)}>Back</button>
            <button type="button" className="ml-acct__submit" onClick={next2} disabled={uploading != null}>Review price</button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="ml-emb__panel" aria-labelledby="emb-s3">
          <h2 id="emb-s3">Review</h2>
          <table className="ml-emb__table">
            <tbody>
              {kind === 'store' && storeLines.map(({ p, v, n }) => (
                <tr key={v.id}><th scope="row">{p.title}{v.title && <small>{v.title}</small>}</th><td>{n} × {money(v.price)}</td><td>{money(n * v.price)}</td></tr>
              ))}
              {kind === 'own' && (
                <tr><th scope="row">{itemsLabel}<small>Drop off at our shop in Dili</small></th><td></td><td>–</td></tr>
              )}
              {logoLines.map(({ l, k, size, qty: n, setup }) => size && (
                <Fragment key={l.id}>
                  <tr><th scope="row">{many ? `${logoName(k)}, ${size.label.toLowerCase()}` : size.label}<small>{l.positions.join(', ')}</small></th><td>{n} × {money(size.price)}</td><td>{money(n * size.price)}</td></tr>
                  {setup && <tr><th scope="row">{many ? `${logoName(k)} setup` : 'Logo setup'}<small>One-off, for a new logo</small></th><td>1 × {money(setup.price)}</td><td>{money(setup.price)}</td></tr>}
                </Fragment>
              ))}
              {textOn && textS && (
                <tr><th scope="row">{textMode === 'each' ? 'Names, one per item' : textS.label}<small>{textMode === 'each' ? [...new Set(slots.map((x) => x.group))].map((g) => { const ns = slots.filter((x) => x.group === g && names[x.key]?.trim()).map((x) => names[x.key].trim()); return ns.length ? `${g}: ${ns.join(', ')}` : ''; }).filter(Boolean).join(' · ') : `“${text.trim()}”`} · {textAt}</small></th><td>{textQty} × {money(textS.price)}</td><td>{money(textQty * textS.price)}</td></tr>
              )}
            </tbody>
            <tfoot><tr><th scope="row">Total</th><td></td><td>{money(total)}</td></tr></tfoot>
          </table>
          <ul className="ml-emb__notes">
            <li>{proofNote}</li>
            {logos.some((l) => l.source === 'email') && <li>Send us {many ? 'the logos you haven’t uploaded' : 'your logo'} after you order, with your order number.</li>}
            {logos.some((l) => l.source === 'on-file') && <li>We’ll use {many ? 'the logos' : 'the logo'} from your earlier order. If we can’t find {many ? 'one' : 'it'}, we’ll ask you for it (setup fee may apply).</li>}
            {kind === 'own' && <li>Bring your {ownCount} item{ownCount > 1 ? 's' : ''} to our shop in Dili. We start when they arrive.</li>}
          </ul>
          {error && <p className="ml-acct__alert" role="alert">{error}</p>}
          <div className="ml-emb__nav">
            <button type="button" className="ml-acct__submit ml-acct__submit--outline" onClick={() => go(2)}>Back</button>
            <button type="button" className="ml-acct__submit" onClick={addToCart}>Add to cart · {money(total)}</button>
          </div>
        </section>
      )}
    </div>
  );
}
