// Translation scaffolding (brief M1: i18n). Tetun is the default language (brief A7), English one tap away.
// Every user-facing string in the back office goes through t(); add a key to both dictionaries.
// The Tetun strings are first drafts and need a check by a Tetun speaker before launch (NOTES.md).

export const LANGS = ['tet', 'en'] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = 'tet';

const en = {
  'nav.dashboard': 'Dashboard',
  'nav.staff': 'Staff',
  'nav.roles': 'Roles and permissions',
  'nav.devices': 'Devices',
  'nav.settings': 'Settings',
  'nav.audit': 'Audit log',
  'nav.website': 'View website',
  'nav.group.people': 'People',
  'nav.group.system': 'System',
  'nav.menu': 'Menu',
  'nav.collapse': 'Collapse sidebar',
  'dash.welcome': 'Welcome',
  'dash.subtitle': 'Figures show only information recorded in the system.',
  'dash.people': 'People and access',
  'dash.system': 'System',
  'dash.activity': 'Recent activity',
  'auth.sign_in': 'Sign in',
  'auth.sign_out': 'Sign out',
  'auth.email': 'Email',
  'auth.password': 'Password',
  'auth.code': 'Six-digit code',
  'auth.verify': 'Verify',
  'auth.sign_in_help': 'For Mr. Loriku staff. Use your work email.',
  'auth.show': 'Show',
  'auth.hide': 'Hide',
  'auth.use_other_account': 'Sign in with a different account',
  'auth.back_to_site': 'Back to the website',
  'auth.staff_only': 'Staff only. Customers sign in on the website.',
  'auth.invalid': 'That email and password don’t match an active account.',
  'auth.locked': 'Too many attempts. Try again in 15 minutes.',
  'auth.code_invalid': 'That code didn’t work. Check your authenticator app and try again.',
  'auth.enroll_title': 'Set up two-factor sign-in',
  'auth.enroll_help': 'Scan this code with an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password), then enter the six-digit code it shows.',
  'auth.verify_title': 'Two-factor check',
  'auth.verify_help': 'Enter the six-digit code from your authenticator app.',
  'common.save': 'Save',
  'common.saved': 'Saved.',
  'common.not_allowed': 'Your role doesn’t allow that.',
  'lang.switch': 'Tetun',
  'lang.switch_long': 'Switch to Tetun',
} as const;

export type Key = keyof typeof en;

const tet: Record<Key, string> = {
  'nav.dashboard': 'Painél',
  'nav.staff': 'Funsionáriu',
  'nav.roles': 'Knaar no permisaun',
  'nav.devices': 'Ekipamentu',
  'nav.settings': 'Konfigurasaun',
  'nav.audit': 'Rejistu auditoria',
  'nav.website': 'Haree website',
  'nav.group.people': 'Ema',
  'nav.group.system': 'Sistema',
  'nav.menu': 'Menu',
  'nav.collapse': 'Hamenus menu sorin',
  'dash.welcome': 'Bemvindu',
  'dash.subtitle': 'Númeru sira hatudu de’it informasaun ne’ebé rejistu ona iha sistema.',
  'dash.people': 'Ema no asesu',
  'dash.system': 'Sistema',
  'dash.activity': 'Atividade foin lalais',
  'auth.sign_in': 'Tama',
  'auth.sign_out': 'Sai',
  'auth.email': 'Email',
  'auth.password': 'Liafuan-xave',
  'auth.code': 'Kódigu númeru neen',
  'auth.verify': 'Verifika',
  'auth.sign_in_help': 'Ba funsionáriu Mr. Loriku. Uza ita-nia email serbisu.',
  'auth.show': 'Hatudu',
  'auth.hide': 'Subar',
  'auth.use_other_account': 'Tama ho konta seluk',
  'auth.back_to_site': 'Fila ba website',
  'auth.staff_only': 'Funsionáriu de’it. Kliente sira tama iha website.',
  'auth.invalid': 'Email no liafuan-xave la loos.',
  'auth.locked': 'Koko barak liu ona. Koko fali iha minutu 15.',
  'auth.code_invalid': 'Kódigu la loos. Haree fali ita-nia aplikasaun autentikadór.',
  'auth.enroll_title': 'Prepara tama ho pasu rua',
  'auth.enroll_help': 'Eskaneia kódigu ida-ne’e ho aplikasaun autentikadór, depois hatama kódigu númeru neen ne’ebé nia hatudu.',
  'auth.verify_title': 'Verifikasaun pasu rua',
  'auth.verify_help': 'Hatama kódigu númeru neen husi ita-nia aplikasaun autentikadór.',
  'common.save': 'Rai',
  'common.saved': 'Rai ona.',
  'common.not_allowed': 'Ita-nia knaar la permite ida-ne’e.',
  'lang.switch': 'English',
  'lang.switch_long': 'Muda ba English',
};

const DICTS: Record<Lang, Record<Key, string>> = { en, tet };

export const isLang = (v: unknown): v is Lang => LANGS.includes(v as Lang);
export const t = (lang: Lang, key: Key) => DICTS[lang][key] ?? en[key];
export const translator = (lang: Lang) => (key: Key) => t(lang, key);
