// Page text in the staff member's language. The English text is the key: tr('Save changes') returns the
// Tetun from lib/i18n/tet/ when the staff member reads Tetun, else the English. Variable parts are
// {placeholders}: tr('{n} sales today', { n }). Messages that arrive as finished English text (an action's
// ?error= or a service's error) go through tr.msg(), which also matches entries that have placeholders.
import type { Lang } from './index';

type Vars = Record<string, string | number>;
export type Tr = ((en: string, vars?: Vars) => string) & { lang: Lang; msg: (text: string) => string };

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);
const escape = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');

// Entries with placeholders, as patterns for tr.msg(). In one with fewer than two fixed words ('{from} to {to}',
// '{number} approved') a placeholder matches a single word only, or it would swallow whole sentences.
const literalWords = (en: string) => en.replace(/\{\w+\}/g, ' ').split(/[^A-Za-z’']+/).filter((w) => w.length > 1).length;
const patterns = new WeakMap<Record<string, string>, { re: RegExp; names: string[]; tet: string }[]>();
function compiled(dict: Record<string, string>) {
  if (!patterns.has(dict)) patterns.set(dict, Object.entries(dict).filter(([en]) => /\{\w+\}/.test(en)).map(([en, tet]) => {
    const names: string[] = [];
    const part = literalWords(en) >= 2 ? '(.+?)' : '(\\S+)';
    const re = new RegExp('^' + en.split(/(\{\w+\})/).map((p) => { const m = p.match(/^\{(\w+)\}$/); if (m) { names.push(m[1]); return part; } return escape(p); }).join('') + '$');
    return { re, names, tet };
  }));
  return patterns.get(dict)!;
}

/** A translator over one dictionary. Client components pass only the area files they need. */
export function makeTrFrom(chosen: Lang, dict: Record<string, string>): Tr {
  // English only, for staff and customers alike (Han, 4 Dec 2026); the Tetun dictionaries stay unused
  void chosen;
  const lang = 'en' as Lang;
  const tr = ((en: string, vars?: Vars) => fill(lang === 'en' ? en : dict[en] ?? en, vars)) as Tr;
  tr.lang = lang;
  tr.msg = (text: string) => {
    if (lang === 'en' || !text) return text;
    if (dict[text]) return dict[text];
    for (const p of compiled(dict)) {
      const m = text.match(p.re);
      if (m) return fill(p.tet, Object.fromEntries(p.names.map((n, i) => [n, m[i + 1]])));
    }
    return text;
  };
  return tr;
}

