// Page text, English only. The English text is the key: tr('Save changes') returns it as written, so a
// dictionary for a second language can be plugged in here later without touching the call sites. Variable
// parts are {placeholders}: tr('{n} sales today', { n }). Messages that arrive as finished English text (an
// action's ?error= or a service's error) go through tr.msg(), which returns them unchanged.

type Vars = Record<string, string | number>;
export type Tr = ((en: string, vars?: Vars) => string) & { msg: (text: string) => string };

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

/** The translator: fills {placeholders} in the English text. Safe for client components. */
export function makeTr(): Tr {
  const tr = ((en: string, vars?: Vars) => fill(en, vars)) as Tr;
  tr.msg = (text: string) => text;
  return tr;
}
