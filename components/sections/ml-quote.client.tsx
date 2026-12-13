'use client';

// The quote form and builder: React port of assets/ml-quote.js (<ml-quote-builder>).
// Search runs against /api/quote/search, photos upload to /api/quote/upload, and the request is
// posted as JSON to /api/quote with the same plain-text item list the theme put in contact[body].

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Block } from '@/lib/types';
import type { QuoteProduct } from '@/app/api/quote/search/route';
import MlFormField from '@/components/forms/ml-form-field';
import { AfterFormSignup, FormErrors, FormSuccess } from '@/components/forms/form-parts';
import { LAST_EMAIL_KEY, collectContact, storageSet, submitJson } from '@/components/forms/form-submit';
import { QUOTE_PREFILL, type QuotePrefill } from '@/lib/sticker-quote';

type Settings = {
  form_name?: string;
  products_heading?: string;
  products_text?: string;
  search_label?: string;
  search_placeholder?: string;
  empty_text?: string;
  custom_button?: string;
  custom_help?: string;
  uploads: boolean;
  fallback_label?: string;
  details_heading?: string;
  required_note?: string;
  privacy_text?: string;
  button_label?: string;
  success_heading?: string;
  success_text?: string;
  again_label?: string;
};

type Props = { sectionId: string; path: string; blocks: (Block & { id: string })[]; s: Settings };

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const COLOUR = /colou?r/i;
const SIZE = /size/i;

const T = {
  results: '[count] products found',
  noResults: 'No products found.',
  addAsCustom: 'Add “[term]” as an item we don’t stock',
  added: 'Added [title]',
  removed: 'Removed [title]',
  removeItem: 'Remove [title]',
  sizesFor: 'Quantity per size for [title]',
  quantity: 'Quantity',
  sizes: 'Sizes',
  total: 'Total: [count]',
  sku: 'SKU',
  anotherColour: '+ Add another colour',
  customTag: 'Item we don’t stock',
  customAdded: 'Added an item we don’t stock',
  itemName: 'Item name',
  itemQty: 'Quantity and sizes',
  itemQtyPlaceholder: 'e.g. 40, or S 10, M 20, L 10',
  link: 'Link',
  photo: 'Photo',
  removePhoto: 'Remove photo',
  uploading: 'Uploading photo…',
  uploaded: 'Photo uploaded',
  uploadError: 'The photo didn’t upload. Try again, or paste a link instead.',
  photoType: 'Choose an image file, such as a JPG or PNG.',
  photoSize: 'That photo is over 10 MB. Choose a smaller one.',
  loadError: 'That product didn’t load. Try again.',
  noItems: 'Add at least one item to your quote.',
  needQty: 'Enter a quantity for [title].',
  wholeQty: 'Enter whole numbers for [title], like 2 or 10.',
  needName: 'Give the item a name.',
  needRef: 'Add a photo or a link for [title], so we can find it.',
  waitUpload: 'Wait for the photo to finish uploading.',
  emailProducts: 'PRODUCTS FROM THE STORE',
  emailCustom: 'ITEMS NOT IN THE STORE',
};

/** Replaces [key] placeholders, e.g. fill('Added [title]', { title: 'Polo' }). */
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\[(\w+)\]/g, (match, key) => (key in values ? String(values[key]) : match));

const imageUrl = (src: string | null | undefined, width: number) => {
  if (!src) return '';
  const url = src.startsWith('//') ? `https:${src}` : src;
  if (!/cdn\.shopify\.com|\/cdn\/shop\//.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}width=${width}`;
};

type ProductLine = {
  key: number;
  type: 'product';
  product: QuoteProduct;
  pickers: { name: string; values: string[] }[]; // option selects (all options but size)
  picks: Record<string, string>;
  sizeOption?: { name: string; values: string[] };
  qty: Record<string, string>; // size label -> quantity ('' key when there are no sizes)
};
type CustomLine = {
  key: number;
  type: 'custom';
  name: string;
  qty: string;
  link: string;
  photoUrl: string;
  preview: string;
  status: { text: string; state: '' | 'busy' | 'done' | 'error' };
  token: object | null;
  fileKey: number;
};
type Line = ProductLine | CustomLine;

// Negative or blank sizes count as 0 (QA loop 2026-12-03, S2-19: 20 − 5 + 10 showed 25)
const quantityOf = (line: ProductLine) => Object.values(line.qty).reduce((sum, v) => sum + Math.max(0, parseInt(v, 10) || 0), 0);

function productOptions(product: QuoteProduct) {
  return product.options.filter((o) => !(o.values.length === 1 && o.values[0] === 'Default Title'));
}

function chosenVariant(line: ProductLine, needImage: boolean) {
  const chosen = line.pickers.map((p) => line.picks[p.name]);
  return line.product.variants.find((v) => (!needImage || v.featured_image) && chosen.every((value) => v.options.includes(value)));
}

export default function QuoteForm({ sectionId, path, blocks, s }: Props) {
  const builderId = `QuoteBuilder-${sectionId}`;
  const [ready, setReady] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [formKey, setFormKey] = useState(0);

  // Builder state
  const [lines, setLines] = useState<Line[]>([]);
  const linesRef = useRef<Line[]>([]);
  linesRef.current = lines;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ products: QuoteProduct[]; term: string } | null>(null);
  const [active, setActive] = useState(-1);
  const [error, setError] = useState('');
  const [live, setLive] = useState('');
  const counter = useRef(0);
  const uploads = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const focusNext = useRef<string | null>(null);
  const [origin, setOrigin] = useState('');

  // Progressive enhancement: without JavaScript the plain "items" textarea is used instead
  useEffect(() => {
    setReady(true);
    setOrigin(window.location.origin);
  }, []);

  // Move focus once the DOM for a new/removed line exists
  useEffect(() => {
    if (!focusNext.current) return;
    const target = focusNext.current === 'search' ? searchRef.current : listRef.current?.querySelector<HTMLElement>(focusNext.current);
    focusNext.current = null;
    (target ?? searchRef.current)?.focus();
  });

  const announce = useCallback((text: string) => {
    setLive('');
    requestAnimationFrame(() => setLive(text));
  }, []);

  // (Han, 3 Dec 2026: stickers go to the quote form.) A sticker design from the product page's Customize studio
  // arrives once through sessionStorage: the product with its colour and quantity, and the sticker choices
  // (positions, sizes, artwork links) in Notes.
  useEffect(() => {
    if (!ready) return;
    let pre: QuotePrefill | null = null;
    try {
      pre = JSON.parse(sessionStorage.getItem(QUOTE_PREFILL) ?? 'null');
      sessionStorage.removeItem(QUOTE_PREFILL);
    } catch {}
    if (!pre || typeof pre.handle !== 'string') return;
    const p = pre;
    const notes = document.querySelector<HTMLTextAreaElement>('#QuoteForm textarea[name="contact[Notes]"]');
    if (notes && !notes.value) notes.value = String(p.notes ?? '').slice(0, 2000);
    void (async () => {
      let product: QuoteProduct | undefined;
      try {
        const res = await fetch(`/api/quote/search?${new URLSearchParams({ q: p.title })}`);
        product = ((await res.json()).products as QuoteProduct[] | undefined)?.find((x) => x.handle === p.handle);
      } catch {}
      const qty = Math.max(1, Math.floor(Number(p.quantity)) || 1);
      if (!product) {
        // Not found by search: the item by name, with a link to it
        const key = (counter.current += 1);
        insert({ key, type: 'custom', name: p.title, qty: String(qty), link: `${window.location.origin}/products/${p.handle}`, photoUrl: '', preview: '', status: { text: '', state: '' }, token: null, fileKey: 0 });
        return;
      }
      const options = productOptions(product);
      const sizeOption = options.find((o) => SIZE.test(o.name));
      const pickers = options.filter((o) => o !== sizeOption);
      const v = product.variants.find((x) => x.id === p.variantId);
      const picks: Record<string, string> = {};
      for (const o of pickers) picks[o.name] = (v && o.values.find((val) => v.options.includes(val))) || o.values[0];
      const q: Record<string, string> = {};
      if (sizeOption) {
        for (const val of sizeOption.values) q[val] = '';
        const size = v && sizeOption.values.find((val) => v.options.includes(val));
        q[size ?? sizeOption.values[0]] = String(qty);
      } else q[''] = String(qty);
      const key = (counter.current += 1);
      insert({ key, type: 'product', product, pickers, picks, sizeOption, qty: q });
    })();
  }, [ready]);

  /* Search */

  const closeResults = () => {
    setResults(null);
    setActive(-1);
  };

  const clearSearch = () => {
    window.clearTimeout(timer.current);
    controller.current?.abort();
    setQuery('');
    closeResults();
  };

  const runSearch = async (term: string) => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    let products: QuoteProduct[] = [];
    try {
      const res = await fetch(`/api/quote/search?${new URLSearchParams({ q: term })}`, { signal: ctrl.signal });
      products = (await res.json()).products || [];
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
    setResults({ products, term });
    setActive(-1);
    announce(products.length ? fill(T.results, { count: products.length }) : T.noResults);
  };

  const onInput = (value: string) => {
    setQuery(value);
    window.clearTimeout(timer.current);
    const term = value.trim();
    if (term.length < 2) {
      closeResults();
      return;
    }
    timer.current = window.setTimeout(() => runSearch(term), 250);
  };

  const optionCount = results ? results.products.length + 1 : 0;
  const optionId = (i: number) => `${builderId}-option-${i}`;

  const choose = (index: number) => {
    if (!results) return;
    if (index < results.products.length) pick(results.products[index]);
    else {
      const term = results.term;
      clearSearch();
      addCustom(term);
    }
  };

  const onKeydown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // Never submit the whole form from the search box
      e.preventDefault();
      if (results && active >= 0) choose(active);
      return;
    }
    if (!results || !optionCount) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = active < 0 ? (step > 0 ? 0 : optionCount - 1) : (active + step + optionCount) % optionCount;
      setActive(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Escape') {
      closeResults();
    }
  };

  const pick = (product: QuoteProduct) => {
    clearSearch();
    // The search result already carries the full product data (Shopify fetched /products/x.js here)
    if (!product?.variants) {
      setError(T.loadError);
      return;
    }
    addProduct(product);
  };

  /* Lines */

  const insert = (line: Line, after?: number) => {
    setLines((prev) => {
      const i = after != null ? prev.findIndex((l) => l.key === after) : -1;
      if (i < 0) return [...prev, line];
      return [...prev.slice(0, i + 1), line, ...prev.slice(i + 1)];
    });
    setError('');
  };

  const addProduct = (product: QuoteProduct, colour?: string, after?: number) => {
    const options = productOptions(product);
    const sizeOption = options.find((o) => SIZE.test(o.name));
    const colourOption = options.find((o) => COLOUR.test(o.name));
    const pickers = options.filter((o) => o !== sizeOption);
    const picks: Record<string, string> = {};
    for (const o of pickers) picks[o.name] = colour && o === colourOption ? colour : o.values[0];
    const qty: Record<string, string> = {};
    if (sizeOption) for (const v of sizeOption.values) qty[v] = '';
    else qty[''] = '1';
    const key = (counter.current += 1);
    insert({ key, type: 'product', product, pickers, picks, sizeOption, qty }, after);
    focusNext.current = `[data-line="${key}"] .ml-qb__num`;
    announce(fill(T.added, { title: product.title }));
  };

  const anotherColour = (line: ProductLine) => {
    const colourOption = productOptions(line.product).find((o) => COLOUR.test(o.name));
    if (!colourOption) return;
    const used = linesRef.current
      .filter((other): other is ProductLine => other.type === 'product' && other.product.id === line.product.id)
      .map((other) => other.picks[colourOption.name]);
    const next = colourOption.values.find((v) => !used.includes(v)) || colourOption.values[0];
    addProduct(line.product, next, line.key);
  };

  const addCustom = (name = '') => {
    const key = (counter.current += 1);
    insert({ key, type: 'custom', name, qty: '', link: '', photoUrl: '', preview: '', status: { text: '', state: '' }, token: null, fileKey: 0 });
    focusNext.current = `#${CSS.escape(`${builderId}-custom-${key}-${name ? 'qty' : 'name'}`)}`;
    announce(T.customAdded);
  };

  const patch = (key: number, change: Partial<ProductLine> | Partial<CustomLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? ({ ...l, ...change } as Line) : l)));

  const removeLine = (line: Line) => {
    const index = linesRef.current.findIndex((l) => l.key === line.key);
    if (index < 0) return;
    if (line.type === 'custom' && line.preview) URL.revokeObjectURL(line.preview);
    const rest = linesRef.current.filter((l) => l.key !== line.key);
    setLines(rest);
    announce(fill(T.removed, { title: line.type === 'product' ? line.product.title : line.name.trim() || T.customTag }));
    const next = rest[index] || rest[index - 1];
    focusNext.current = next ? `[data-line="${next.key}"] :is(input, select)` : 'search';
  };

  /* Photos */

  const getCustom = (key: number) => linesRef.current.find((l): l is CustomLine => l.key === key && l.type === 'custom');

  const photoError = (key: number, message: string) => {
    const line = getCustom(key);
    if (line?.preview) URL.revokeObjectURL(line.preview);
    patch(key, { token: null, photoUrl: '', preview: '', status: { text: message, state: 'error' }, fileKey: (line?.fileKey ?? 0) + 1 });
  };

  const upload = async (key: number, file: File) => {
    if (!file.type.startsWith('image/')) return photoError(key, T.photoType);
    if (file.size > MAX_PHOTO_BYTES) return photoError(key, T.photoSize);
    const token = {};
    const old = getCustom(key);
    if (old?.preview) URL.revokeObjectURL(old.preview);
    patch(key, { token, photoUrl: '', preview: URL.createObjectURL(file), status: { text: T.uploading, state: 'busy' } });
    // Keep the ref in step so a quick submit sees the pending upload
    uploads.current += 1;
    try {
      const body = new FormData();
      body.append('photo', file, file.name);
      const res = await fetch('/api/quote/upload', { method: 'POST', body, headers: { Accept: 'application/json' } });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.url) throw new Error('Upload failed');
      // A newer photo, or removing the item, replaces this upload
      if (getCustom(key)?.token !== token) return;
      patch(key, { photoUrl: data.url, status: { text: T.uploaded, state: 'done' } });
    } catch {
      if (getCustom(key)?.token === token) photoError(key, T.uploadError);
    } finally {
      uploads.current -= 1;
    }
  };

  const clearPhoto = (key: number) => {
    const line = getCustom(key);
    if (line?.preview) URL.revokeObjectURL(line.preview);
    patch(key, { token: null, photoUrl: '', preview: '', status: { text: '', state: '' }, fileKey: (line?.fileKey ?? 0) + 1 });
    focusNext.current = `#${CSS.escape(`${builderId}-custom-${key}-photo`)}`;
  };

  /* Submit */

  const check = (): { message: string; focus?: string } | null => {
    if (uploads.current > 0) return { message: T.waitUpload };
    const all = linesRef.current;
    if (!all.length) return { message: T.noItems, focus: 'search' };
    for (const line of all) {
      if (line.type === 'product') {
        // 2.5 was counted as 2 without a word: a part quantity is refused (QA loop 2026-12-03, SO3-19)
        if (Object.values(line.qty).some((v) => v.trim() !== '' && !/^\d+$/.test(v.trim()))) return { message: fill(T.wholeQty, { title: line.product.title }), focus: `[data-line="${line.key}"] .ml-qb__num` };
        if (!quantityOf(line)) return { message: fill(T.needQty, { title: line.product.title }), focus: `[data-line="${line.key}"] .ml-qb__num` };
        continue;
      }
      const name = line.name.trim();
      const id = (f: string) => `#${CSS.escape(`${builderId}-custom-${line.key}-${f}`)}`;
      if (!name) return { message: T.needName, focus: id('name') };
      if (!line.qty.trim()) return { message: fill(T.needQty, { title: name }), focus: id('qty') };
      if (!line.photoUrl && !line.link.trim()) return { message: fill(T.needRef, { title: name }), focus: id('link') };
    }
    return null;
  };

  const skuOf = (line: ProductLine) => (chosenVariant(line, false) || line.product.variants[0])?.sku || '';

  /** Plain-text list for the email, numbered across both groups (same text as the theme). */
  const serialize = () => {
    const all = linesRef.current;
    const products = all.filter((l): l is ProductLine => l.type === 'product');
    const custom = all.filter((l): l is CustomLine => l.type === 'custom');
    const out: string[] = [];
    let number = 0;
    if (products.length) out.push(T.emailProducts, '');
    for (const line of products) {
      const { product } = line;
      number += 1;
      out.push(`${number}. ${product.title}${product.vendor ? ` (${product.vendor})` : ''}`);
      if (line.pickers.length) out.push(`   ${line.pickers.map((p) => `${p.name}: ${line.picks[p.name]}`).join(', ')}`);
      if (line.sizeOption) {
        const sizes = Object.entries(line.qty)
          .filter(([, v]) => parseInt(v, 10) > 0)
          .map(([label, v]) => `${label} × ${parseInt(v, 10)}`);
        out.push(`   ${T.sizes}: ${sizes.join(', ')} (${fill(T.total, { count: quantityOf(line) })})`);
      } else {
        out.push(`   ${T.quantity}: ${quantityOf(line)}`);
      }
      const sku = skuOf(line);
      if (sku) out.push(`   ${T.sku}: ${sku}`);
      out.push(`   ${origin}/products/${product.handle}`, '');
    }
    if (custom.length) out.push(T.emailCustom, '');
    for (const line of custom) {
      number += 1;
      out.push(`${number}. ${line.name.trim()}`, `   ${T.quantity}: ${line.qty.trim()}`);
      if (line.link.trim()) out.push(`   ${T.link}: ${line.link.trim()}`);
      if (line.photoUrl) out.push(`   ${T.photo}: ${line.photoUrl}`);
      out.push('');
    }
    return out.join('\n').trim();
  };

  /** The same list as data, for the backend. */
  const items = () =>
    linesRef.current.map((line) =>
      line.type === 'product'
        ? {
            type: 'product',
            handle: line.product.handle,
            title: line.product.title,
            vendor: line.product.vendor,
            sku: skuOf(line),
            options: line.picks,
            quantities: Object.fromEntries(Object.entries(line.qty).filter(([, v]) => parseInt(v, 10) > 0).map(([k, v]) => [k || T.quantity, parseInt(v, 10)])),
            total: quantityOf(line),
          }
        : { type: 'custom', name: line.name.trim(), quantity: line.qty.trim(), link: line.link.trim(), photo: line.photoUrl },
    );

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const contact = collectContact(form);
    if (ready) {
      const problem = check();
      if (problem) {
        setError(problem.message);
        if (problem.focus === 'search') searchRef.current?.focus();
        else if (problem.focus) form.querySelector<HTMLElement>(problem.focus)?.focus();
        return;
      }
      setError('');
      contact.body = serialize();
    }
    if (contact.email) storageSet('sessionStorage', LAST_EMAIL_KEY, contact.email.trim());
    setBusy(true);
    const res = await submitJson('/api/quote', { form_type: 'contact', contact, items: ready ? items() : [] });
    setBusy(false);
    if (res.ok) {
      setErrors([]);
      setSent(true);
    } else setErrors(res.errors);
  };

  const again = () => {
    for (const l of linesRef.current) if (l.type === 'custom' && l.preview) URL.revokeObjectURL(l.preview);
    setLines([]);
    clearSearch();
    setError('');
    setErrors([]);
    setSent(false);
    setFormKey((k) => k + 1);
  };

  /* Render */

  const removeButton = (line: Line, title: string) => (
    <button type="button" className="ml-qb__remove" aria-label={fill(T.removeItem, { title })} onClick={() => removeLine(line)}>
      <span aria-hidden="true">×</span>
    </button>
  );

  const renderProduct = (line: ProductLine) => {
    const { product } = line;
    const sku = product.variants[0]?.sku;
    const meta = [product.vendor, sku && `${T.sku} ${sku}`].filter(Boolean).join(' · ');
    const thumbSrc = product.featured_image ? imageUrl(chosenVariant(line, true)?.featured_image || product.featured_image, 160) : '';
    const colourOption = productOptions(product).find((o) => COLOUR.test(o.name));
    const setQty = (label: string, value: string) => patch(line.key, { qty: { ...line.qty, [label]: value } });
    return (
      <li className="ml-qb__line" key={line.key} data-line={line.key}>
        {thumbSrc ? <img className="ml-qb__thumb" src={thumbSrc} alt="" width={64} height={64} loading="lazy" /> : <span className="ml-qb__thumb" />}
        <div className="ml-qb__body">
          <div className="ml-qb__head">
            <a className="ml-qb__title" href={`/products/${product.handle}`} target="_blank" rel="noopener">
              {product.title}
            </a>
            {removeButton(line, product.title)}
          </div>
          {meta ? <p className="ml-qb__meta">{meta}</p> : null}
          {line.pickers.length ? (
            <div className="ml-qb__opts">
              {line.pickers.map((o) => (
                <label className="ml-qb__opt" key={o.name}>
                  <span>{o.name}</span>
                  <select className="ml-qb__select" value={line.picks[o.name]} onChange={(e) => patch(line.key, { picks: { ...line.picks, [o.name]: e.target.value } })}>
                    {o.values.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          ) : null}
          {line.sizeOption ? (
            <>
              <div className="ml-qb__sizes" role="group" aria-label={fill(T.sizesFor, { title: product.title })}>
                {line.sizeOption.values.map((v) => (
                  <label className="ml-qb__size" key={v}>
                    <span>{v}</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      placeholder="0"
                      className="ml-qb__num"
                      value={line.qty[v] ?? ''}
                      onChange={(e) => setQty(v, e.target.value)}
                    />
                  </label>
                ))}
              </div>
              {/* 2.5 isn't shown as part of a total: ask for whole numbers instead (QA loop 2026-12-03, W4-15) */}
              <p className="ml-qb__total">{Object.values(line.qty).some((v) => v.trim() !== '' && !/^\d+$/.test(v.trim())) ? fill(T.wholeQty, { title: product.title }) : fill(T.total, { count: quantityOf(line) })}</p>
            </>
          ) : (
            <div className="ml-qb__sizes">
              <label className="ml-qb__size">
                <span>{T.quantity}</span>
                <input type="number" min="1" step="1" inputMode="numeric" className="ml-qb__num" value={line.qty['']} onChange={(e) => setQty('', e.target.value)} />
              </label>
            </div>
          )}
          {colourOption && colourOption.values.length > 1 ? (
            <button type="button" className="ml-qb__link" onClick={() => anotherColour(line)}>
              {T.anotherColour}
            </button>
          ) : null}
        </div>
      </li>
    );
  };

  const renderCustom = (line: CustomLine) => {
    const id = `${builderId}-custom-${line.key}`;
    const field = (f: string, label: string, required: boolean, input: React.ReactNode) => (
      <div className="ml-qb__field">
        <label htmlFor={`${id}-${f}`}>
          {label}
          {required ? <span aria-hidden="true"> *</span> : null}
        </label>
        {input}
      </div>
    );
    return (
      <li className="ml-qb__line ml-qb__line--custom" key={line.key} data-line={line.key}>
        <span className="ml-qb__thumb ml-qb__thumb--photo">{line.preview ? <img src={line.preview} alt="" /> : null}</span>
        <div className="ml-qb__body">
          <div className="ml-qb__head">
            <p className="ml-qb__tag">{T.customTag}</p>
            {removeButton(line, T.customTag)}
          </div>
          {s.custom_help ? <p className="ml-qb__hint">{s.custom_help}</p> : null}
          <div className="ml-qb__custom-grid">
            {field(
              'name',
              T.itemName,
              true,
              <input type="text" id={`${id}-name`} className="ml-qb__input" autoComplete="off" value={line.name} onChange={(e) => patch(line.key, { name: e.target.value })} />,
            )}
            {field(
              'qty',
              T.itemQty,
              true,
              <input
                type="text"
                id={`${id}-qty`}
                className="ml-qb__input"
                placeholder={T.itemQtyPlaceholder}
                autoComplete="off"
                value={line.qty}
                onChange={(e) => patch(line.key, { qty: e.target.value })}
              />,
            )}
            {field(
              'link',
              T.link,
              false,
              <input
                type="url"
                id={`${id}-link`}
                className="ml-qb__input"
                placeholder="https://"
                autoComplete="off"
                value={line.link}
                onChange={(e) => patch(line.key, { link: e.target.value })}
              />,
            )}
            {s.uploads ? (
              <div className="ml-qb__field">
                <label htmlFor={`${id}-photo`}>{T.photo}</label>
                <input
                  key={line.fileKey}
                  type="file"
                  id={`${id}-photo`}
                  accept="image/*"
                  className="ml-qb__file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) upload(line.key, file);
                  }}
                />
                <p className="ml-qb__file-status" aria-live="polite" data-state={line.status.state || undefined}>
                  {line.status.text}
                </p>
                <button type="button" className="ml-qb__link" hidden={!line.photoUrl} onClick={() => clearPhoto(line.key)}>
                  {T.removePhoto}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="ml-quote__panel ml-form-panel">
      <form method="post" action="/api/quote" id="QuoteForm" acceptCharset="UTF-8" className="ml-quote__form" onSubmit={onSubmit} key={formKey}>
        {sent ? (
          <FormSuccess heading={s.success_heading ?? ''} text={s.success_text} againLabel={s.again_label} againHref={path} onAgain={again} />
        ) : (
          <>
            <FormErrors errors={errors} />
            {s.form_name ? <input type="hidden" name="contact[Form]" value={s.form_name} /> : null}

            <fieldset className="ml-quote__step">
              <legend className="ml-quote__step-title">{s.products_heading}</legend>
              {s.products_text ? <p className="ml-quote__step-text">{s.products_text}</p> : null}

              <ml-quote-builder id={builderId} className="ml-qb" hidden={!ready}>
                <label className="ml-field__label" htmlFor={`QuoteSearch-${sectionId}`}>
                  {s.search_label}
                </label>
                <div className="ml-qb__combo">
                  <span className="ml-qb__search-icon" aria-hidden="true">
                    <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none">
                      <circle cx="9" cy="9" r="4.75" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" />
                      <path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="var(--icon-stroke-width)" d="m12.5 12.5 3.25 3.25" />
                    </svg>
                  </span>
                  <input
                    ref={searchRef}
                    id={`QuoteSearch-${sectionId}`}
                    className="ml-qb__search"
                    type="search"
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={results ? 'true' : 'false'}
                    aria-controls={`QuoteResults-${sectionId}`}
                    aria-activedescendant={results && active >= 0 ? optionId(active) : undefined}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={s.search_placeholder}
                    data-search=""
                    value={query}
                    onChange={(e) => onInput(e.target.value)}
                    onKeyDown={onKeydown}
                    onBlur={closeResults}
                  />
                  <ul
                    ref={resultsRef}
                    id={`QuoteResults-${sectionId}`}
                    className="ml-qb__results"
                    role="listbox"
                    hidden={!results}
                    data-results=""
                    // Keep focus in the search box while a result is clicked
                    onPointerDown={(e) => e.preventDefault()}
                  >
                    {results ? (
                      <>
                        {!results.products.length ? <li className="ml-qb__result-empty" role="presentation">{T.noResults}</li> : null}
                        {results.products.map((product, i) => (
                          <li
                            key={product.handle}
                            id={optionId(i)}
                            className="ml-qb__result"
                            role="option"
                            aria-selected={active === i ? 'true' : 'false'}
                            onClick={() => choose(i)}
                          >
                            {product.featured_image ? (
                              <img src={imageUrl(product.featured_image, 96)} alt="" width={40} height={40} loading="lazy" />
                            ) : (
                              <span className="ml-qb__result-img" />
                            )}
                            <span className="ml-qb__result-text">
                              <span className="ml-qb__result-title">{product.title}</span>
                              {product.vendor ? <span className="ml-qb__result-meta">{product.vendor}</span> : null}
                            </span>
                          </li>
                        ))}
                        <li
                          id={optionId(results.products.length)}
                          className="ml-qb__result ml-qb__result--custom"
                          role="option"
                          aria-selected={active === results.products.length ? 'true' : 'false'}
                          onClick={() => choose(results.products.length)}
                        >
                          <span className="ml-qb__result-plus" aria-hidden="true">
                            +
                          </span>
                          <span className="ml-qb__result-title">{fill(T.addAsCustom, { term: results.term })}</span>
                        </li>
                      </>
                    ) : null}
                  </ul>
                </div>

                <p className="ml-qb__empty" data-empty="" hidden={lines.length > 0}>
                  {s.empty_text}
                </p>
                <ol ref={listRef} className="ml-qb__lines" aria-label={s.products_heading} hidden={lines.length === 0} data-lines="">
                  {lines.map((line) => (line.type === 'product' ? renderProduct(line) : renderCustom(line)))}
                </ol>
                <button type="button" className="ml-qb__add" data-add-custom="" onClick={() => addCustom()}>
                  <span aria-hidden="true">+</span> {s.custom_button}
                </button>
                <p className="ml-qb__error" role="alert" hidden={!error} data-error="">
                  {error}
                </p>
                <p className="visually-hidden" aria-live="polite" data-live="">
                  {live}
                </p>
              </ml-quote-builder>

              <div className="ml-field" data-fallback="" hidden={ready}>
                <label className="ml-field__label" htmlFor={`QuoteMessage-${sectionId}`}>
                  {s.fallback_label} <span aria-hidden="true">*</span>
                </label>
                <textarea id={`QuoteMessage-${sectionId}`} name="contact[body]" rows={5} required={!ready} data-message="" defaultValue="" />
              </div>
            </fieldset>

            <fieldset className="ml-quote__step">
              <legend className="ml-quote__step-title">{s.details_heading}</legend>
              {s.required_note ? <p className="ml-form-note">{s.required_note}</p> : null}
              <div className="ml-form-fields">
                {blocks.map((b) => (
                  <MlFormField key={b.id} block={b} />
                ))}
              </div>
            </fieldset>

            <p className="ml-form-privacy">{s.privacy_text ? `${s.privacy_text} ` : ''}See our <a href="/pages/privacy">privacy policy</a>.</p>
            <button type="submit" className="ml-btn ml-btn--accent ml-form-submit" disabled={busy} aria-busy={busy || undefined}>
              {s.button_label}
            </button>
          </>
        )}
      </form>
      <AfterFormSignup formSent={sent} />
    </div>
  );
}
