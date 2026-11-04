// Xero client for the accounting connector (spec section 8, phase 4): OAuth 2.0 sign-in, token refresh,
// the organisation list and manual journals. Only HTTP lives here; connectors.ts decides what to send.
// `fetch` is passed in so the tests can stand in for Xero.
//
// Set XERO_CLIENT_ID, XERO_CLIENT_SECRET and XERO_REDIRECT_URI (the app's callback,
// https://<site>/admin/settings/accounting/callback) from the app made at developer.xero.com.
// XERO_SCOPES overrides the scopes asked for, in case Xero's names for them change.

export type Fetch = typeof fetch;
export type Tokens = { accessToken: string; refreshToken: string; expiresAt: Date };
export type ManualJournal = { reference: string; date: string; narration: string; lines: { accountCode: string; amountCents: number; description: string }[] };

/** Holds the OAuth state between the Connect button and Xero's callback. */
export const XERO_STATE_COOKIE = 'adm-xero-state';

const AUTHORIZE = 'https://login.xero.com/identity/connect/authorize';
const TOKEN = 'https://identity.xero.com/connect/token';
const API = 'https://api.xero.com';
const DEFAULT_SCOPES = 'openid profile email offline_access accounting.transactions accounting.settings.read';

export class XeroError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter?: number) {
    super(message);
  }
}

export function xeroConfig() {
  const clientId = process.env.XERO_CLIENT_ID;
  const clientSecret = process.env.XERO_CLIENT_SECRET;
  const redirectUri = process.env.XERO_REDIRECT_URI;
  return clientId && clientSecret && redirectUri ? { clientId, clientSecret, redirectUri, scopes: process.env.XERO_SCOPES || DEFAULT_SCOPES } : null;
}
const configured = () => {
  const c = xeroConfig();
  if (!c) throw new XeroError('Xero is not set up: XERO_CLIENT_ID, XERO_CLIENT_SECRET and XERO_REDIRECT_URI are missing.', 0);
  return c;
};

export function authorizeUrl(state: string) {
  const c = configured();
  return `${AUTHORIZE}?${new URLSearchParams({ response_type: 'code', client_id: c.clientId, redirect_uri: c.redirectUri, scope: c.scopes, state })}`;
}

async function failed(res: Response): Promise<never> {
  const text = await res.text().catch(() => '');
  let detail = text.slice(0, 300);
  try {
    const j = JSON.parse(text) as { Message?: string; Detail?: string; error?: string; Elements?: { ValidationErrors?: { Message: string }[] }[] };
    detail = j.Elements?.[0]?.ValidationErrors?.map((v) => v.Message).join('; ') || j.Detail || j.Message || j.error || detail;
  } catch {}
  const retryAfter = Number(res.headers.get('retry-after')) || undefined;
  throw new XeroError(`Xero ${res.status}: ${detail || res.statusText}`, res.status, retryAfter);
}

async function token(f: Fetch, body: Record<string, string>): Promise<Tokens> {
  const c = configured();
  const res = await f(TOKEN, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) await failed(res);
  const j = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
  return { accessToken: j.access_token, refreshToken: j.refresh_token, expiresAt: new Date(Date.now() + (j.expires_in - 60) * 1000) };
}

export const exchangeCode = (f: Fetch, code: string) => token(f, { grant_type: 'authorization_code', code, redirect_uri: configured().redirectUri });
/** Xero rotates the refresh token on every use: store the new one. */
export const refreshTokens = (f: Fetch, refreshToken: string) => token(f, { grant_type: 'refresh_token', refresh_token: refreshToken });

export async function connections(f: Fetch, accessToken: string): Promise<{ tenantId: string; tenantName: string }[]> {
  const res = await f(`${API}/connections`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!res.ok) await failed(res);
  const rows = (await res.json()) as { tenantId: string; tenantName: string; tenantType: string }[];
  return rows.filter((r) => r.tenantType === 'ORGANISATION').map((r) => ({ tenantId: r.tenantId, tenantName: r.tenantName }));
}

/** Debits are positive line amounts and credits negative (Xero's manual journal convention). */
export function journalBody(j: ManualJournal, existingId?: string | null) {
  return {
    ManualJournals: [{
      ...(existingId ? { ManualJournalID: existingId } : {}),
      Narration: `${j.narration} (${j.reference})`.slice(0, 500),
      Date: j.date,
      Status: 'POSTED',
      LineAmountTypes: 'NoTax',
      JournalLines: j.lines.map((l) => ({ LineAmount: (l.amountCents / 100).toFixed(2), AccountCode: l.accountCode, Description: l.description.slice(0, 500) })),
    }],
  };
}

/** Creates the journal, or replaces it when Xero already has it (existingId). Returns Xero's id. */
export async function pushManualJournal(f: Fetch, auth: { accessToken: string; tenantId: string }, j: ManualJournal, opts: { existingId?: string | null; idempotencyKey: string }) {
  const res = await f(`${API}/api.xro/2.0/ManualJournals`, {
    method: 'POST',
    headers: { authorization: `Bearer ${auth.accessToken}`, 'xero-tenant-id': auth.tenantId, 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': opts.idempotencyKey },
    body: JSON.stringify(journalBody(j, opts.existingId)),
  });
  if (!res.ok) await failed(res);
  const out = (await res.json()) as { ManualJournals?: { ManualJournalID: string }[] };
  const id = out.ManualJournals?.[0]?.ManualJournalID;
  if (!id) throw new XeroError('Xero did not return a journal id', res.status);
  return id;
}
