import { createHash } from 'node:crypto';
import { matchBrand } from '@/lib/brand-name';
import { decryptConnectorSecret, encryptConnectorSecret } from '@/lib/connector-credentials';
import { getMeta, setMeta } from '@/lib/db';

// Orders by the visit that started and the visit that ended the journey, from the Commerce CDP.
// The CDP reads Shopify and decides the channels; nothing is worked out again here.
const CDP = 'https://cdp.agilitas.digital';
const ENDPOINT = `${CDP}/api/v1/analytics/acquisition-2`;
const KEYS = 'cdp_keys_v1';
/** The longest period the CDP answers for. */
export const MAX_DAYS = 92;

export const GROUPS = ['Paid', 'Organic', 'Direct', 'Owned', 'Unknown', 'none'] as const;
export type Group = (typeof GROUPS)[number];
export type Tally = { orders: number; revenue: number; newCustomers: number };
export type Touch = { bucket: string; group: Group; label: string; basis: string; source: string; medium: string; sourceType: string; reason: string };
export type Attribution = {
  generatedAt: string | null; currency: string; stores: { name: string; domain: string; orders: number }[];
  totals: Tally & { withJourney: number; withCheckout: number; days: number | null };
  first: (Tally & { bucket: string; group: Group })[]; last: (Tally & { bucket: string; group: Group })[];
  matrix: Record<Group, Record<Group, Tally>>;
  sources: (Tally & Touch & { touch: 'first' | 'last' })[];
  hourly: boolean; trend: (Tally & { at: string; partial: boolean; first: Record<Group, Tally>; last: Record<Group, Tally> })[];
  recent: { name: string; createdAt: string; revenue: number; order: number | null; days: number | null; first: Touch; last: Touch }[];
  notes: string[];
};

/** `key`: missing or refused. `wait`: the CDP is still reading Shopify. `stores`: the key reads a store nobody confirmed for this brand. */
export type Reason = 'key' | 'access' | 'wait' | 'limit' | 'stores' | 'request' | 'temporary';
export class AttributionError extends Error {
  constructor(readonly reason: Reason, message: string) { super(message); }
}

type Any = Record<string, unknown>;
const object = (value: unknown): Any => value && typeof value === 'object' && !Array.isArray(value) ? value as Any : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const maybe = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown) => typeof value === 'string' ? value : '';
const groupOf = (value: unknown): Group => value == null ? 'none' : GROUPS.find((group) => group === value) ?? 'Unknown';
const tally = (value: unknown): Tally => { const row = object(value); return { orders: num(row.orders), revenue: num(row.revenue), newCustomers: num(row.newCustomers) }; };
const byGroup = (value: unknown) => Object.fromEntries(GROUPS.map((group) => [group, tally(object(value)[group])])) as Record<Group, Tally>;
const touchOf = (value: unknown): Touch => { const row = object(value); return { bucket: text(row.bucket) || 'none', group: groupOf(row.group), label: text(row.label), basis: text(row.basis) || 'none', source: text(row.source), medium: text(row.medium), sourceType: text(row.sourceType), reason: text(row.reason) }; };

/** The CDP's answer in the shape the page uses, or an error when it is not this report. */
export function parseAttribution(raw: unknown): Attribution {
  const body = object(raw);
  if (maybe(object(body.totals).orders) === null || !Array.isArray(body.first) || !Array.isArray(body.last)) throw new AttributionError('request', 'The CDP sent something other than the order attribution report.');
  const channels = (value: unknown) => list(value).map((row) => ({ ...tally(row), bucket: text(row.bucket) || 'none', group: groupOf(row.group) })).toSorted((a, b) => b.orders - a.orders);
  const totals = object(body.totals);
  return {
    generatedAt: text(body.generatedAt) || null, currency: /^[A-Z]{3}$/.test(text(body.currency)) ? text(body.currency) : 'INR',
    stores: list(body.stores).map((row) => ({ name: text(row.store), domain: text(row.shopDomain) || text(row.store), orders: num(row.orders) })),
    totals: { ...tally(totals), withJourney: num(totals.withJourney), withCheckout: num(totals.withCheckout), days: maybe(totals.avgDaysToConversion) },
    first: channels(body.first), last: channels(body.last),
    matrix: Object.fromEntries(GROUPS.map((group) => [group, byGroup(object(body.matrix)[group])])) as Attribution['matrix'],
    sources: list(body.sources).map((row) => ({ ...tally(row), ...touchOf(row), touch: row.touch === 'first' ? 'first' as const : 'last' as const })),
    hourly: body.trendUnit === 'hour',
    trend: list(body.trend).map((row) => ({ ...tally(row), at: text(row.at), partial: row.partial === true, first: byGroup(row.first), last: byGroup(row.last) })),
    recent: list(body.recent).map((row) => ({ name: text(row.name), createdAt: text(row.createdAt), revenue: num(row.revenue), order: maybe(row.customerOrderIndex), days: maybe(row.daysToConversion), first: touchOf(row.first), last: touchOf(row.last) })),
    notes: Array.isArray(body.notes) ? body.notes.filter((note): note is string => typeof note === 'string') : [],
  };
}

/** `brand`: the CDP's own id of the brand, kept when the key covers several, so that only this brand's orders are asked for. */
type Saved = Record<string, { key: string; stores: string[]; brand?: string }>;
async function savedKeys(): Promise<Saved> {
  const blob = await getMeta<string>(KEYS);
  try { return blob ? JSON.parse(decryptConnectorSecret(blob)) as Saved : {}; } catch { return {}; } // saved under another SESSION_SECRET: the key must be added again
}

/** The stores each connected brand reads. The keys themselves never leave this file. */
export async function connectedBrands(): Promise<Record<number, string[]>> {
  return Object.fromEntries(Object.entries(await savedKeys()).map(([id, { stores }]) => [id, stores]));
}

async function ask(key: string, query: Record<string, string>, send: typeof fetch): Promise<Attribution> {
  let response: Response;
  try {
    response = await send(`${ENDPOINT}?${new URLSearchParams({ ...query, timeZone: 'Asia/Kolkata' })}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(60_000) });
  } catch (error) {
    throw error instanceof Error && error.name === 'TimeoutError' ? new AttributionError('wait', 'The CDP is still reading these orders from Shopify. Try again in a minute.') : new AttributionError('temporary', 'The CDP could not be reached.');
  }
  if (response.ok) return parseAttribution(await response.json().catch(() => null));
  const { status } = response;
  if (status === 503) throw new AttributionError('wait', 'The CDP is still reading these orders from Shopify. Try again in a minute.');
  if (status === 401) throw new AttributionError('key', 'The CDP refused the key. It may be mistyped, expired or revoked.');
  if (status === 403) throw new AttributionError('access', 'The key may not read this report. It must be an “MCP + API” token made by an owner or admin of the CDP.');
  if (status === 429) throw new AttributionError('limit', 'The CDP is being asked too often. Try again in a few minutes.');
  throw new AttributionError(status >= 500 ? 'temporary' : 'request', `The CDP answered with error ${status}.`);
}

/** Check a key and keep it for one brand. Orders of two brands must never be mixed, so every store it reads is confirmed first. */
export async function connectBrand(projectId: number, key: string, { several = false, send = fetch }: { several?: boolean; send?: typeof fetch } = {}) {
  const others = Object.entries(await savedKeys()).filter(([id]) => Number(id) !== projectId);
  if (others.some(([, saved]) => saved.key === key)) throw new AttributionError('stores', 'Another brand already uses this key. Each brand needs its own.');
  const { stores } = await ask(key, { range: 'today' }, send);
  const domains = stores.map(({ domain }) => domain);
  if (!domains.length) throw new AttributionError('stores', 'This key reads no store.');
  const taken = domains.find((domain) => others.some(([, saved]) => saved.stores.includes(domain)));
  if (taken) throw new AttributionError('stores', `This key reads ${taken}, which belongs to another brand here. Limit the key to one brand in the CDP.`);
  if (domains.length > 1 && !several) throw new AttributionError('stores', `This key reads ${domains.length} stores: ${domains.join(', ')}. Their orders would be mixed. Limit the key to one brand in the CDP, or tick the box if all of them belong to this brand.`);
  await setMeta(KEYS, encryptConnectorSecret(JSON.stringify({ ...await savedKeys(), [projectId]: { key, stores: domains } })));
  return domains;
}

/** The brands a key covers. Empty when the CDP does not say. */
async function brandsOf(key: string, send: typeof fetch): Promise<{ id: string; name: string }[]> {
  let response: Response;
  try { response = await send(`${CDP}/api/v1/brands`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000) }); }
  catch { throw new AttributionError('temporary', 'The CDP could not be reached.'); }
  if (response.status === 401) throw new AttributionError('key', 'The CDP refused the key. It may be mistyped, expired or revoked.');
  if (response.status === 429) throw new AttributionError('limit', 'The CDP is being asked too often. Try again in a few minutes.');
  if (response.status === 403 || response.status === 404) return []; // the report itself then says what is wrong
  if (!response.ok) throw new AttributionError('temporary', `The CDP answered with error ${response.status}.`);
  return list(await response.json().catch(() => null)).map(({ id, name }) => ({ id: text(id), name: text(name) })).filter(({ id, name }) => id && name);
}

/**
 * Keep a key for the brand it was added to or, when it covers several brands, for each of them that is here under the same name.
 * Every brand then asks for its own orders only. Nothing is saved unless each store belongs to one brand.
 */
export async function connectKey(projectId: number, key: string, projects: { id: number; name: string }[], { several = false, send = fetch }: { several?: boolean; send?: typeof fetch } = {}): Promise<{ connected: { id: number; stores: string[] }[]; missing: string[] }> {
  const covered = await brandsOf(key, send);
  if (covered.length < 2) return { connected: [{ id: projectId, stores: await connectBrand(projectId, key, { several, send }) }], missing: [] };
  const pairs = projects.flatMap((project) => {
    const brand = matchBrand(project.name, covered);
    return brand ? [{ id: project.id, brand }] : [];
  });
  const twice = pairs.find(({ brand }, i) => pairs.findIndex((pair) => pair.brand.id === brand.id) !== i);
  if (twice) throw new AttributionError('stores', `Two brands here have a name like ${twice.brand.name}, so it is not clear which one its orders belong to.`);
  if (!pairs.length) throw new AttributionError('stores', `This key covers ${covered.map(({ name }) => name).join(', ')}, and no brand here has one of these names.`);
  const read = await Promise.all(pairs.map(async ({ id, brand }) => ({ id, brand, stores: (await ask(key, { range: 'today', brandId: brand.id }, send)).stores.map(({ domain }) => domain) })));
  const found = read.filter(({ stores }) => stores.length);
  if (!found.length) throw new AttributionError('stores', 'This key reads no store.');
  const saved = await savedKeys();
  const owners = [...found.map(({ id, stores }) => ({ id, stores })), ...Object.entries(saved).filter(([id]) => !found.some((brand) => brand.id === Number(id))).map(([id, { stores }]) => ({ id: Number(id), stores }))];
  const shared = found.flatMap(({ id, stores }) => stores.filter((domain) => owners.some((owner) => owner.id !== id && owner.stores.includes(domain))))[0];
  if (shared) throw new AttributionError('stores', `${shared} would belong to two brands here, so their orders would be mixed.`);
  await setMeta(KEYS, encryptConnectorSecret(JSON.stringify({ ...saved, ...Object.fromEntries(found.map(({ id, brand, stores }) => [id, { key, stores, brand: brand.id }])) })));
  return { connected: found.map(({ id, stores }) => ({ id, stores })), missing: covered.filter(({ id }) => !found.some(({ brand }) => brand.id === id)).map(({ name }) => name) };
}

/** Counts the CDP may give besides orders. Never a path that returns people. */
const COUNT_PATHS = ['/api/v1/activation/reach', '/api/v1/audiences'] as const;
/** One of the counts above, read with the brand's own key. Status 0: no key (body is false) or no answer (null). */
export async function readCdp(projectId: number, path: (typeof COUNT_PATHS)[number], query: Record<string, string>, send: typeof fetch = fetch, patience = 30_000): Promise<{ status: number; body: unknown }> {
  if (!COUNT_PATHS.includes(path)) throw new Error('This CDP path is not allowed.');
  const saved = (await savedKeys())[projectId];
  if (!saved) return { status: 0, body: false };
  try {
    const response = await send(`${CDP}${path}?${new URLSearchParams({ ...query, ...saved.brand && { brandId: saved.brand } })}`, { headers: { Authorization: `Bearer ${saved.key}`, Accept: 'application/json' }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(patience) });
    return { status: response.status, body: response.ok ? await response.json().catch(() => null) : null };
  } catch { return { status: 0, body: null }; }
}

/** The CDP's id of a brand, or null when its key does not settle which one it is. */
export async function cdpBrand(projectId: number, send: typeof fetch = fetch): Promise<string | null> {
  const saved = (await savedKeys())[projectId];
  if (!saved || saved.brand) return saved?.brand ?? null;
  const covered = await brandsOf(saved.key, send);
  return covered.length === 1 ? covered[0].id : null;
}

export async function disconnectBrand(projectId: number) {
  const { [projectId]: gone, ...rest } = await savedKeys();
  if (gone) await setMeta(KEYS, encryptConnectorSecret(JSON.stringify(rest)));
}

type Reading = { data: Attribution; at: number; /** Why this older reading is shown. */ issue?: string };
const readings = new Map<string, Reading>();
const running = new Map<string, Promise<Attribution>>();

/** One brand's orders between two IST days, both included. Kept in memory: 10 minutes when the period holds today, as the CDP does, else an hour. */
export async function readAttribution(projectId: number, { start, end }: { start: string; end: string }, { today, send = fetch }: { today: string; send?: typeof fetch }): Promise<Reading> {
  const saved = (await savedKeys())[projectId];
  if (!saved) throw new AttributionError('key', 'No key is saved for this brand.');
  const id = [projectId, saved.brand ?? '', start, end, createHash('sha256').update(saved.key).digest('hex')].join(':');
  const known = readings.get(id);
  if (known && Date.now() - known.at < (end >= today ? 10 : 60) * 60_000) return known;
  try {
    const work = running.get(id) ?? ask(saved.key, { from: start, to: end, ...saved.brand && { brandId: saved.brand } }, send).finally(() => running.delete(id));
    running.set(id, work);
    const data = await work;
    const extra = data.stores.filter(({ domain }) => !saved.stores.includes(domain));
    if (extra.length) throw new AttributionError('stores', `The key now also reads ${extra.map(({ domain }) => domain).join(', ')}, which was not confirmed for this brand. Add the key again to confirm it.`);
    const reading = { data, at: Date.now() };
    readings.delete(id); readings.set(id, reading);
    if (readings.size > 40) readings.delete(readings.keys().next().value!);
    return reading;
  } catch (error) {
    if (known && error instanceof AttributionError && ['wait', 'limit', 'temporary'].includes(error.reason)) return { ...known, issue: error.message };
    throw error;
  }
}

/**
 * Orders for a page. A gateway in front of the app cuts a page off after 30 seconds, and the CDP can take a minute, so the
 * page says it is still reading instead. The reading goes on and is kept, so opening the page again finds it.
 */
export async function inTime<T>(work: Promise<T>, limit = 20_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new AttributionError('wait', 'The CDP is still reading these orders from Shopify. Try again in a minute.')), limit); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

/** The days to ask for: never the future, never more than the CDP allows. */
export function attributionDays(scope: { start: string; end: string }, today: string) {
  const end = scope.end > today ? today : scope.end;
  const earliest = new Date(Date.parse(`${end}T00:00:00Z`) - (MAX_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return scope.start > end ? null : { start: scope.start < earliest ? earliest : scope.start, end, cut: scope.start < earliest };
}
