// layout-check: measure the numbers that make a page read as considered. Usage: node layout-check.js <url-or-file> [width]
/* eslint-disable @typescript-eslint/no-require-imports -- vendored from the craft-check master copy, run as plain CommonJS */
const { chromium } = require('playwright');
const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
(async () => {
  const target = process.argv[2]; const width = parseInt(process.argv[3] || '1280', 10); const scheme = process.argv[4] === 'dark' ? 'dark' : 'light';
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  // STORAGE=<file> loads a saved Playwright session, for pages behind a sign-in
  const p = await b.newPage({ viewport: { width, height: 900 }, colorScheme: scheme, ...(process.env.STORAGE ? { storageState: process.env.STORAGE } : {}) });
  await p.goto(target.startsWith('http') ? target : 'file://' + require('path').resolve(target)); await p.waitForTimeout(1500);
  const r = await p.evaluate(() => {
    const cs = (el) => getComputedStyle(el); const px = (v) => parseFloat(v) || 0;
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const out = {};
    const h1 = [...document.querySelectorAll('h1')].filter(vis);
    out.h1_count = h1.length; out.h1_px = h1.map(e => px(cs(e).fontSize)); out.h1_font = h1.map(e => cs(e).fontFamily.split(',')[0]);
    const body = cs(document.body); out.body_px = px(body.fontSize); out.body_font = body.fontFamily.split(',')[0];
    const sizes = new Set([...document.querySelectorAll('body *')].filter(vis).map(e => Math.round(px(cs(e).fontSize)))); out.distinct_font_sizes = [...sizes].sort((a, b) => a - b);
    const radii = new Set([...document.querySelectorAll('body *')].filter(vis).map(e => cs(e).borderRadius).filter(v => v && v !== '0px')); out.distinct_radii = [...radii];
    const ps = [...document.querySelectorAll('p, li')].filter(vis).filter(e => e.textContent.trim().length > 80); out.max_measure_ch = Math.round(Math.max(0, ...ps.map(e => e.getBoundingClientRect().width / (px(cs(e).fontSize) * 0.5)))); out.widest_text = ps.sort((a,b)=>b.getBoundingClientRect().width-a.getBoundingClientRect().width)[0]?.textContent.trim().slice(0,60);
    const secs = [...document.querySelectorAll('section, main > div, main > article')].filter(vis);
    out.section_vpad_px = secs.map(e => Math.round(px(cs(e).paddingTop) + px(cs(e).paddingBottom))).filter(v => v > 0);
    const targets = [...document.querySelectorAll('a, button, input, select, textarea, [role=button]')].filter(vis);
    out.small_targets = targets.filter(e => { const r = e.getBoundingClientRect(); return r.height < 44 || r.width < 44; }).length; out.targets = targets.length;
    const heads = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(vis); let skips = 0, empty = 0, last = 0;
    heads.forEach(h => { const n = +h.tagName[1]; if (!h.textContent.trim()) empty++; if (last && n > last + 1) skips++; last = n; }); out.heading_skips = skips; out.empty_headings = empty;
    out.landmarks = ['header', 'nav', 'main', 'footer'].filter(t => document.querySelector(t)); out.skip_link = !!document.querySelector('a[href^="#"][class*=skip], a[href="#main"], a[href="#content"]');
        const firstText = [...document.querySelectorAll('h1,h2,p')].filter(vis)[0]; out.gutter = firstText ? Math.round(firstText.getBoundingClientRect().left) : 0;
    out.horizontal_scroll = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    out.uppercase_tracked = [...document.querySelectorAll('body *')].filter(vis).filter(e => cs(e).textTransform === 'uppercase' && px(cs(e).letterSpacing) > 0.5).length;
    out.eyebrows = [...document.querySelectorAll('h1,h2,h3')].filter(vis).filter(h => { const e = h.previousElementSibling; return e && vis(e) && !/^H[1-6]$/.test(e.tagName) && e.textContent.trim().length > 0 && e.textContent.trim().length <= 40 && px(cs(e).fontSize) <= px(cs(h).fontSize) * 0.6 && e.getBoundingClientRect().bottom <= h.getBoundingClientRect().top + 4; }).length;

    // 60-30-10 proportion: share of the page painted in a saturated (accent) background; accent belongs on the ~10%
    const satv = (rgb) => { const m = rgb.match(/[\d.]+/g); if (!m || (m[3] !== undefined && +m[3] < 0.5)) return 0; const [r, g, b] = m.slice(0, 3).map(x => x / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx === 0 ? 0 : (mx - mn) / mx; };
    const pageArea = document.documentElement.scrollWidth * document.documentElement.scrollHeight; let accentArea = 0;
    [...document.querySelectorAll('body *')].filter(vis).forEach(e => { if (satv(cs(e).backgroundColor) > 0.45 && !(e.parentElement && satv(cs(e.parentElement).backgroundColor) > 0.45)) { const r = e.getBoundingClientRect(); accentArea += r.width * r.height; } });
    out.accent_area_pct = Math.round(1000 * accentArea / pageArea) / 10;
    out.gradients = [...document.querySelectorAll('body *')].filter(e => cs(e).backgroundImage.includes('gradient')).length;

    // 1. 8-pt spacing: margins, paddings and gaps off the 4px grid (8pt system, 4 for fine steps)
    const offGrid = new Set(); let spacingVals = 0;
    [...document.querySelectorAll('body *')].filter(vis).forEach(e => { const c = cs(e);
      ['marginTop','marginBottom','marginLeft','marginRight','paddingTop','paddingBottom','paddingLeft','paddingRight','rowGap','columnGap'].forEach(k => { const v = px(c[k]); if (v > 0) { spacingVals++; if (Math.abs(v - Math.round(v / 4) * 4) > 0.5) offGrid.add(Math.round(v * 10) / 10); } }); });
    out.offgrid_spacing = [...offGrid].sort((a, b) => a - b); out.spacing_vals = spacingVals;
    // 3. colour discipline: distinct saturated colours used for text, backgrounds and borders
    const sat = (rgb) => { const m = rgb.match(/[\d.]+/g); if (!m || (m[3] !== undefined && +m[3] < 0.2)) return null; const [r, g, b] = m.slice(0, 3).map(Number); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return (mx - mn) > 40 ? `${Math.round(r/16)},${Math.round(g/16)},${Math.round(b/16)}` : null; };
    const hues = new Set(); [...document.querySelectorAll('body *')].filter(vis).forEach(e => { const c = cs(e); [c.color, c.backgroundColor, c.borderTopColor].forEach(v => { const h = sat(v); if (h) hues.add(h); }); });
    out.accent_colours = hues.size;
    // 4. consistent icons: svg stroke widths, filled vs outlined mix, icon box sizes, emoji used as icons
    const svgs = [...document.querySelectorAll('svg')].filter(vis).filter(s => { const r = s.getBoundingClientRect(); return r.width <= 48 && r.height <= 48; });
    const strokes = new Set(), iconSizes = new Set(); let filled = 0, outlined = 0;
    svgs.forEach(s => { const r = s.getBoundingClientRect(); iconSizes.add(Math.round(r.width)); const shapes = [...s.querySelectorAll('path,circle,rect,line,polyline,polygon')]; const sw = shapes.map(x => cs(x).strokeWidth).find(v => v && v !== '0px' && cs(shapes[0]).stroke !== 'none'); if (sw) strokes.add(sw); const isFilled = shapes.some(x => cs(x).fill !== 'none' && cs(x).fill !== 'rgba(0, 0, 0, 0)'); const isStroked = shapes.some(x => cs(x).stroke !== 'none'); if (isFilled && !isStroked) filled++; else if (isStroked) outlined++; });
    out.icons = svgs.length; out.icon_stroke_widths = [...strokes]; out.icon_sizes = [...iconSizes]; out.icon_mix = filled && outlined ? `${filled} filled + ${outlined} outlined` : '';
    out.emoji_icons = [...document.querySelectorAll('li, button, a, h2, h3, span')].filter(vis).filter(e => /^[\u{1F300}-\u{1FAFF}☀-➿]/u.test(e.textContent.trim())).length;
    // 5. alignment: distinct left edges of text blocks inside main at this width (grid columns + a few insets is normal)
    const root = document.querySelector('main') || document.body; const edges = new Map();
    [...root.querySelectorAll('h1,h2,h3,p,li,table,form,img,figure')].filter(vis).forEach(e => { const x = Math.round(e.getBoundingClientRect().left / 2) * 2; edges.set(x, (edges.get(x) || 0) + 1); });
    out.left_edges = [...edges.entries()].filter(([, n]) => n >= 1).length; out.stray_edges = [...edges.entries()].filter(([, n]) => n === 1).map(([x]) => x).sort((a, b) => a - b);

    // Dark mode (run with `dark`): #121212-style base, elevation by lighter surfaces, dimmed white, desaturated accent
    const rgbOf = v => { const m = (v || '').match(/[\d.]+/g); return m && (m[3] === undefined || +m[3] > 0.5) ? m.slice(0, 3).map(Number) : null; };
    const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const bgOf = e => { for (let n = e; n; n = n.parentElement) { const c = rgbOf(cs(n).backgroundColor); if (c) return c; } return [255, 255, 255]; };
    const els = [...document.querySelectorAll('body *')].filter(vis);
    out.page_bg = bgOf(document.querySelector('main') || document.body);
    out.pure_black_surfaces = els.filter(e => { const c = rgbOf(cs(e).backgroundColor); const r = e.getBoundingClientRect(); return c && c[0] + c[1] + c[2] === 0 && r.width * r.height > 20000; }).length;
    out.pure_white_text = els.filter(e => e.childNodes.length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && (rgbOf(cs(e).color) || []).join() === '255,255,255').length;
    out.shadow_elevation = els.filter(e => cs(e).boxShadow && cs(e).boxShadow !== 'none').length;
    out.low_contrast_text = els.filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 2) && !e.closest('[disabled],[aria-disabled=true]')).filter(e => { const c = rgbOf(cs(e).color); if (!c) return false; const big = px(cs(e).fontSize) >= 24 || (px(cs(e).fontSize) >= 18.66 && +cs(e).fontWeight >= 700); return ratio(c, bgOf(e)) < (big ? 3 : 4.5); }).length;
    out.loud_accents = [...new Set(els.flatMap(e => [cs(e).backgroundColor, cs(e).color]).filter(v => { const c = rgbOf(v); if (!c) return false; const mx = Math.max(...c), mn = Math.min(...c); return mx > 0 && (mx - mn) / mx > 0.85 && mx > 150; }))];
    return out;
  });
  const flags = [];
  if (r.low_contrast_text) flags.push(`${r.low_contrast_text} text elements under 4.5:1 (3:1 large)`);
  if (scheme === 'dark') {
    if (r.page_bg.join() === '0,0,0') flags.push('dark base is pure #000 (use ~#121212 unless an OLED-black choice is stated)');
    if (lum(r.page_bg) > 0.03) flags.push(`dark base too light rgb(${r.page_bg})`);
    if (r.pure_black_surfaces) flags.push(`${r.pure_black_surfaces} pure-black surfaces`);
    if (r.pure_white_text) flags.push(`${r.pure_white_text} pure #FFF text (dim to ~#E0E0E0 / 87%)`);
    if (r.shadow_elevation > 2) flags.push(`${r.shadow_elevation} shadows in dark mode (elevate with lighter surfaces)`);
    if (r.loud_accents.length) flags.push(`saturated accents ${r.loud_accents.slice(0, 3)} (desaturate/lighten for dark)`);
  }
  if (r.h1_count !== 1) flags.push(`h1 count ${r.h1_count}`);
  if (width >= 1024 && r.h1_px.some(v => v < 49)) flags.push(`h1 ${r.h1_px}px < 49 desktop`);
  if (width >= 1024 && r.body_px < 18) flags.push(`body ${r.body_px}px < 18 desktop`);
  if (r.max_measure_ch > 75) flags.push(`measure ${r.max_measure_ch}ch > 75`);
  if (width >= 1024 && r.section_vpad_px.some(v => v < 96)) flags.push(`section padding ${r.section_vpad_px} has < 96`);
  if (r.distinct_font_sizes.length > 8) flags.push(`${r.distinct_font_sizes.length} font sizes`);
  if (r.small_targets) flags.push(`${r.small_targets}/${r.targets} targets < 44px`);
  if (r.heading_skips || r.empty_headings) flags.push(`heading skips ${r.heading_skips}, empty ${r.empty_headings}`);
  if (r.landmarks.length < 4) flags.push(`landmarks ${r.landmarks}`); if (!r.skip_link) flags.push('no skip link');
  if (r.horizontal_scroll) flags.push('horizontal scroll'); if (width < 500 && r.gutter < 16) flags.push(`gutter ${r.gutter}px`);
  if (r.uppercase_tracked) flags.push(`${r.uppercase_tracked} uppercase tracked labels`); if (r.gradients) flags.push(`${r.gradients} gradients`); if (r.eyebrows) flags.push(`${r.eyebrows} eyebrow labels above headings`);

  if (r.offgrid_spacing.length) flags.push(`off-4px-grid spacing values ${r.offgrid_spacing.slice(0,8)}`);
  if (r.accent_colours > 4) flags.push(`${r.accent_colours} saturated colours (60-30-10: one accent + semantic set)`);
  if (r.icon_stroke_widths.length > 1) flags.push(`icon stroke widths ${r.icon_stroke_widths}`);
  if (r.icon_sizes.length > 3) flags.push(`icon sizes ${r.icon_sizes}`);
  if (r.icon_mix) flags.push(`icons mixed ${r.icon_mix}`); if (r.emoji_icons) flags.push(`${r.emoji_icons} emoji used as icons`);
  if (r.stray_edges.length > 3) flags.push(`${r.stray_edges.length} stray left edges ${r.stray_edges.slice(0,6)} (align to the grid)`);
  if (r.accent_area_pct > 12) flags.push(`accent covers ${r.accent_area_pct}% of the page (60-30-10: <=10%)`);
  console.log(JSON.stringify({ width, scheme, page_bg: r.page_bg, accent_pct: r.accent_area_pct, h1: r.h1_px, h1_font: r.h1_font, body: r.body_px, body_font: r.body_font, sizes: r.distinct_font_sizes.length, radii: r.distinct_radii.length, measure: r.max_measure_ch, widest: r.widest_text, sections: r.section_vpad_px, left_edges: r.left_edges, colours: r.accent_colours, icons: r.icons }));
  console.log(flags.length ? 'FLAGS: ' + flags.join(' | ') : 'FLAGS: none');
  await b.close(); process.exit(flags.length ? 1 : 0);
})();
