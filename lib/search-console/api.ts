import { createPrivateKey, createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { decryptConnectorSecret, encryptConnectorSecret } from '@/lib/connector-credentials';
import { getMeta, setMeta } from '@/lib/db';

const KEYS = 'search_console_keys_v1';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/webmasters/v3';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
export const ROWS = 25_000;

/** `key`: the key is missing or refused. `access`: the account may not read the property. `limit`: try later. `request`: Google did not accept what was asked. */
export type Reason = 'key' | 'access' | 'limit' | 'request' | 'temporary';
export class SearchConsoleError extends Error {
  constructor(readonly reason: Reason, message: string) { super(message); }
}

type Keys = Record<string, string>;
export type Row = { keys: string[]; clicks: number; impressions: number; position: number };
type Filter = { dimension: string; operator?: string; expression: string };
export type Ask = { startDate: string; endDate: string; dimensions: string[]; filters?: Filter[]; max?: number };

/** What a key file downloaded from Google Cloud holds, or null when it is something else. */
export function parseKey(text: string): { account: string; key: string } | null {
  try {
    const { type, client_email, private_key } = JSON.parse(text) as Record<string, unknown>;
    if (type !== 'service_account' || typeof client_email !== 'string' || typeof private_key !== 'string' || !/^[^@\s]+@[^@\s]+\.gserviceaccount\.com$/.test(client_email)) return null;
    return createPrivateKey(private_key).asymmetricKeyType === 'rsa' ? { account: client_email.toLowerCase(), key: private_key } : null;
  } catch { return null; }
}

/** Saved keys by service account. A key file on the server (GSC_SERVICE_ACCOUNT_KEY_FILE) works without saving one. */
async function savedKeys(): Promise<Keys> {
  const [blob, path] = [await getMeta<string>(KEYS), process.env.GSC_SERVICE_ACCOUNT_KEY_FILE?.trim()];
  const fromFile = path ? parseKey(await readFile(/* turbopackIgnore: true */ path, 'utf8').catch(() => '')) : null;
  let saved: Keys = {};
  try { if (blob) saved = JSON.parse(decryptConnectorSecret(blob)) as Keys; } catch { /* saved under another SESSION_SECRET: the key must be added again */ }
  return { ...(fromFile ? { [fromFile.account]: fromFile.key } : {}), ...saved };
}

/** The accounts that have a key. The keys themselves never leave this file. */
export const keyAccounts = async () => Object.keys(await savedKeys());

export async function saveKey({ account, key }: { account: string; key: string }) {
  await setMeta(KEYS, encryptConnectorSecret(JSON.stringify({ ...await savedKeys(), [account]: key })));
  tokens.delete(account);
}

const tokens = new Map<string, { token: string; until: number }>();
const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

async function accessToken(account: string, send: typeof fetch) {
  const known = tokens.get(account);
  if (known && known.until > Date.now()) return known.token;
  const key = (await savedKeys())[account];
  if (!key) throw new SearchConsoleError('key', `No key is saved for ${account}.`);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64({ alg: 'RS256', typ: 'JWT' })}.${base64({ iss: account, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
  const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(key).toString('base64url')}`;
  const response = await reach(() => send(TOKEN_URL, { method: 'POST', signal: AbortSignal.timeout(20_000), body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) }));
  const body = await response.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !body.access_token) throw new SearchConsoleError(response.status >= 500 ? 'temporary' : 'key', `Google did not accept the key (${body.error ?? response.status}).`);
  tokens.set(account, { token: body.access_token, until: Date.now() + Math.max(0, (body.expires_in ?? 3600) - 120) * 1000 });
  return body.access_token;
}

async function reach(run: () => Promise<Response>) {
  try { return await run(); } catch { throw new SearchConsoleError('temporary', 'Google could not be reached.'); }
}

async function call<T>(account: string, path: string, body?: object, send: typeof fetch = fetch): Promise<T> {
  const token = await accessToken(account, send);
  const response = await reach(() => send(`${API}/${path}`, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }));
  if (response.ok) return await response.json() as T;
  const { error } = await response.json().catch(() => ({})) as { error?: { message?: string; errors?: { reason?: string }[] } };
  const why = error?.errors?.[0]?.reason ?? '';
  const message = (error?.message ?? `Google answered ${response.status}.`).slice(0, 300);
  if (response.status === 401) tokens.delete(account);
  const reason: Reason = response.status === 429 || /quota|rateLimit/i.test(why) ? 'limit' : response.status === 401 ? 'key' : [403, 404].includes(response.status) ? 'access' : response.status >= 500 ? 'temporary' : 'request';
  throw new SearchConsoleError(reason, message);
}

/** The properties an account can read. */
export async function readableProperties(account: string, send?: typeof fetch) {
  const { siteEntry = [] } = await call<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>(account, 'sites', undefined, send);
  return siteEntry.filter(({ permissionLevel }) => permissionLevel !== 'siteUnverifiedUser').map(({ siteUrl }) => siteUrl);
}

/** Every row Google gives, page by page. Fresh days are included; `incomplete` is the first day it may still change. */
export async function searchAnalytics(account: string, property: string, { startDate, endDate, dimensions, filters, max = 50_000 }: Ask, send?: typeof fetch) {
  const rows: Row[] = [];
  let incomplete: string | undefined;
  while (rows.length < max) {
    const rowLimit = Math.min(ROWS, max - rows.length);
    const page = await call<{ rows?: Row[]; metadata?: { first_incomplete_date?: string; firstIncompleteDate?: string } }>(account, `sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
      startDate, endDate, dimensions, type: 'web', dataState: 'all', rowLimit, startRow: rows.length,
      ...(filters ? { dimensionFilterGroups: [{ groupType: 'and', filters }] } : {}),
    }, send);
    incomplete ??= page.metadata?.first_incomplete_date ?? page.metadata?.firstIncompleteDate;
    rows.push(...page.rows ?? []);
    if ((page.rows?.length ?? 0) < rowLimit) break;
  }
  return { rows, incomplete };
}
