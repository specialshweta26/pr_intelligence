import { AttributionError, cdpBrand, readCdp } from '@/lib/attribution';
import { matchBrand } from '@/lib/brand-name';
import { decryptConnectorSecret, encryptConnectorSecret } from '@/lib/connector-credentials';
import { getMeta, setMeta } from '@/lib/db';
import { talkOf } from './demand';
import type { Peak, UnitSales } from './effect';
import { groupProducts, type Product } from './products';
import { sampleProducts } from './sample';

// Stock, sales and cost of goods from the Sales & Stock service. Read when someone asks for it, then kept: never on a page view.
const SSA = 'https://ssa-gold.agilitas.digital';
const KEYS = 'ssa_access_v1';
const snapshot = (projectId: number) => `marketing_products:${projectId}`;

export class SourceError extends Error {}
class Refused extends SourceError {}
type Saved = { key: string; /** SSA's own names of each brand, by project. */ brands: Record<string, string[]>; /** Every brand name SSA has. */ known?: string[] };
async function saved(): Promise<Saved | null> {
  const blob = await getMeta<string>(KEYS);
  try { return blob ? JSON.parse(decryptConnectorSecret(blob)) as Saved : null; } catch { return null; } // saved under another SESSION_SECRET
}
const keep = (value: Saved) => setMeta(KEYS, encryptConnectorSecret(JSON.stringify(value)));

/** Whether a key is saved, and the names SSA uses for each brand. The key itself never leaves this file. */
export async function stockAccess(): Promise<{ connected: boolean; brands: Record<string, string[]>; known: string[] }> {
  const access = await saved();
  return { connected: Boolean(access), brands: access?.brands ?? {}, known: access?.known ?? [] };
}

type Row = Record<string, unknown>;
const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const maybe = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown) => typeof value === 'string' ? value : '';

async function ask(send: typeof fetch, path: string, init: RequestInit): Promise<Row> {
  let response: Response;
  try { response = await send(`${SSA}${path}`, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(45_000) }); }
  catch { throw new SourceError('Sales & Stock did not answer in time. Try again in a few minutes.'); }
  if (response.status === 401 || response.status === 403) throw new Refused('Sales & Stock refused the token. It may have been revoked or have expired.');
  if (!response.ok) throw new SourceError(`Sales & Stock answered with error ${response.status}.`);
  const body = object(await response.json().catch(() => null));
  if (!Object.keys(body).length) throw new SourceError('Sales & Stock sent something this app cannot read.');
  return body;
}

/** Whether SSA's chat server takes the token: true for tokens made for chat only, which cannot read the data this app needs. */
async function chatOnly(key: string, send: typeof fetch) {
  try {
    const response = await send(`${SSA}/mcp`, { method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'key-check', version: '1' } } }) });
    await response.body?.cancel();
    return response.ok;
  } catch { return false; }
}

const reading = (key: string): RequestInit => ({ headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
/** Try the token on the list of brand names, then keep it encrypted. A key of another system is not sent anywhere. */
export async function connectStock(key: string, send: typeof fetch = fetch) {
  if (!key.startsWith('ssa_')) throw new SourceError(`A Sales & Stock token starts with “ssa_”.${key.startsWith('cdp_') ? ' This one is a CDP key: add it under Order attribution.' : ''} Make one in Sales & Stock under Administration, API & MCP.`);
  let body: Row;
  try { body = await ask(send, '/api/v1/sales/facets', reading(key)); }
  catch (error) {
    if (!(error instanceof Refused)) throw error;
    throw new SourceError(await chatOnly(key, send) ? 'This token works for chat (MCP) only. Make a new one in Sales & Stock and choose “MCP + read-only API”.' : 'Sales & Stock does not know this token. It may have been revoked, have expired, or not be copied whole. Make a new one under Administration, API & MCP.');
  }
  const known = object(body.facets).brands;
  if (!Array.isArray(known)) throw new SourceError('Sales & Stock sent something other than its brand names.');
  await keep({ brands: (await saved())?.brands ?? {}, key, known: known.filter((name): name is string => typeof name === 'string').slice(0, 100) });
}
export const disconnectStock = () => setMeta(KEYS, null);
export async function nameBrand(projectId: number, names: string[]) {
  const access = await saved();
  if (!access) throw new SourceError('Save the key first.');
  const taken = names.find((name) => Object.entries(access.brands).some(([id, others]) => Number(id) !== projectId && others.includes(name)));
  const wrong = access.known?.length ? names.find((name) => !access.known!.some((known) => fold(known) === fold(name))) : undefined;
  if (wrong) throw new SourceError(`Sales & Stock has no brand “${wrong}”. It has: ${access.known!.join(', ')}.`);
  if (taken) throw new SourceError(`“${taken}” is already used for another brand here.`);
  await keep({ ...access, brands: { ...access.brands, [projectId]: names } });
}

/** Use the name Sales & Stock has for a brand, when one clearly fits and none was chosen. */
export async function nameBrandAs(projectId: number, name: string) {
  const access = await saved();
  if (!access) throw new SourceError('Sales & Stock is not connected.');
  if (access.brands[projectId]?.length) return;
  const fit = matchBrand(name, (access.known ?? []).map((known) => ({ name: known })));
  if (!fit) throw new SourceError(`Sales & Stock has no brand that is clearly ${name}.${access.known?.length ? ` It has: ${access.known.join(', ')}.` : ''} Choose the name in the workspace setup.`);
  await nameBrand(projectId, [fit.name]);
}

type Read = { products: Product[]; asOf: string; readAt: string; window: string };
const paise = (rupees: number) => Math.round(rupees * 100);
const fold = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** SSA's answers as products. A row of another brand is dropped, to be safe. */
export function toProducts(brands: string[], { stock, sales, asOf }: { stock: Row[]; sales: Row[]; asOf: string }): { products: Product[]; dropped: number } {
  const mine = new Set(brands.map(fold));
  const own = (rows: Row[]) => rows.filter(({ brand }) => mine.has(fold(text(brand))));
  const sold = new Map(own(sales).map((row) => [text(row.article), row]));
  const rows = own(stock).filter(({ article, mrp }) => text(article) && (maybe(mrp) ?? 0) > 0);
  return { dropped: stock.length - rows.length, products: rows.map((row): Product => {
    const article = text(row.article);
    const sale = sold.get(article);
    const [qty, net, profit] = [maybe(sale?.qty), maybe(sale?.net), maybe(sale?.gp)];
    const units28 = maybe(row.qty28);
    const returned = maybe(sale?.retPct);
    return { article, name: text(row.name) || article, category: text(row.category), image: /^https:\/\//.test(text(row.image)) ? text(row.image) : null, price: paise(maybe(row.mrp)!),
      // SSA gives gross profit, so the cost of one unit is what is left of net sales.
      cost: qty !== null && qty > 0 && net !== null && profit !== null && profit < net ? paise((net - profit) / qty) : null,
      onHand: maybe(row.stockUnits), reserved: 0, blocked: 0, weekly: units28 === null ? null : units28 / 4, sizes: null, restricted: false,
      returnPct: returned === null ? null : returned * 100, asOf, notes: ['Stock includes shops, and may include units already reserved.', 'Sales & Stock does not say here whether core sizes are in stock.'] };
  }) };
}

const day = (date: Date) => new Date(date.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const MOST = 3000;
/** Read one brand's products and keep them. */
export async function readStock(projectId: number, now = new Date(), send: typeof fetch = fetch) {
  const access = await saved();
  if (!access) throw new SourceError('Sales & Stock is not connected.');
  const brands = access.brands[projectId] ?? [];
  if (!brands.length) throw new SourceError('Enter the name Sales & Stock uses for this brand first.');
  const init = reading(access.key);
  const to = day(now);
  const from = `${day(new Date(now.getTime() - 90 * 86_400_000)).slice(0, 7)}-01`;
  // SSA compares names letter by letter and writes one brand in several ways (one8, One8). Every way is asked for.
  const ways = [...new Set(brands.flatMap((name) => [name, name.toLowerCase(), name.toUpperCase(), name[0].toUpperCase() + name.slice(1).toLowerCase()]))].join(',');
  const query = (more: Record<string, string>) => new URLSearchParams({ brand: ways, exhd: '0', from, to, ...more });
  // The day the stock was counted. The time SSA loaded its data says nothing about that.
  const counted = text((await ask(send, '/api/v1/stock/locations', init)).newest);
  const end = Date.parse(`${counted}T23:59:59+05:30`);
  if (!/^\d{4}-\d\d-\d\d$/.test(counted) || !Number.isFinite(end)) throw new SourceError('Sales & Stock did not say on which day the stock was counted.');
  const asOf = new Date(Math.min(end, now.getTime())).toISOString();
  const rowsOf = (body: Row) => { if (!Array.isArray(body.rows)) throw new SourceError('Sales & Stock sent something other than the report asked for.'); return list(body.rows); };
  const stock: Row[] = [];
  let total = 0;
  for (let offset = 0; offset < MOST; offset += 1000) {
    const body = await ask(send, `/api/v1/stock/articles?${query({ sort: 'stockUnits', limit: '1000', offset: String(offset) })}`, init);
    const rows = rowsOf(body);
    stock.push(...rows);
    total = maybe(body.total) ?? stock.length;
    if (!rows.length || stock.length >= total) break;
  }
  // Sales come at most 500 at a time: the best sellers first, then the rest of the stock by name.
  const best = await ask(send, `/api/v1/sales/top-articles?${query({ limit: '500' })}`, init);
  const sales = rowsOf(best);
  if ((maybe(best.matched) ?? 0) > sales.length) {
    const have = new Set(sales.map(({ article }) => text(article)));
    const rest = stock.filter(({ article, qty28 }) => !have.has(text(article)) && (maybe(qty28) ?? 0) > 0).map(({ article }) => text(article));
    for (let i = 0; i < rest.length; i += 150) sales.push(...rowsOf(await ask(send, `/api/v1/sales/top-articles?${query({ limit: '500', art: rest.slice(i, i + 150).join(',') })}`, init)));
  }
  const { products, dropped } = toProducts(brands, { stock, sales, asOf });
  if (!products.length) throw new SourceError(`Sales & Stock has no products under ${brands.join(', ')}. Check the name.`);
  const read: Read = { products, asOf, readAt: now.toISOString(), window: `${from} to ${to}` };
  await setMeta(snapshot(projectId), read);
  return { count: groupProducts(products).length, dropped, asOf, cut: total > stock.length };
}

type Days = { start: string; end: string };
export type SalesRead = { spans: { before: Days; during: Days; after: Days | null }; sales: UnitSales; peaks: Peak[]; readAt: string };
/** Units a brand sold of each article in the days before, during and after a campaign, which follow each other. */
export async function readSales(projectId: number, spans: SalesRead['spans'], now = new Date(), send: typeof fetch = fetch): Promise<SalesRead> {
  const access = await saved();
  if (!access) throw new SourceError('Sales & Stock is not connected.');
  const mine = new Set((access.brands[projectId] ?? []).map(fold));
  if (!mine.size) throw new SourceError('Enter the name Sales & Stock uses for this brand first.');
  const parts = [spans.before, spans.during, ...spans.after ? [spans.after] : []];
  const last = parts.at(-1)!.end;
  const sales: UnitSales = {};
  const days = new Map<string, number>();
  let newest = '';
  let built: unknown;
  let total = 1;
  // This report has no brand filter: it holds every brand's sales by article, shop and day, 5,000 rows a page.
  for (let offset = 0; offset < total; offset += 5000) {
    const body = await ask(send, `/api/v1/datasets/artDaily?${new URLSearchParams({ format: 'records', from: spans.before.start, to: last, limit: '5000', offset: String(offset) })}`, reading(access.key));
    const count = maybe(body.totalRows);
    if (!Array.isArray(body.data) || count === null || count > 1_000_000) throw new SourceError('Sales & Stock sent something other than the daily sales asked for.');
    // A reload halfway would count some sales twice and miss others.
    if (offset && (body.builtAt !== built || count !== total)) throw new SourceError('Sales & Stock loaded new data while it was being read. Try again.');
    if (offset + 5000 < count && body.data.length !== 5000) throw new SourceError('Sales & Stock sent only a part of the daily sales. Try again.');
    [built, total] = [body.builtAt, count];
    for (const row of list(body.data)) {
      const [date, article, units] = [text(row.date), text(row.article), maybe(row.qty)];
      if (date > newest) newest = date;
      const span = parts.findIndex(({ start, end }) => date >= start && date <= end);
      if (span < 0 || units === null || !article || !mine.has(fold(text(row.brand)))) continue;
      (sales[article] ??= [0, 0, 0])[span] += units;
      days.set(date, (days.get(date) ?? 0) + units);
    }
  }
  if (newest < last) throw new SourceError(newest ? `Sales & Stock has sales only up to ${newest}. Try again when ${last} is in.` : 'Sales & Stock has no sales for these days.');
  const peaks = parts.map(({ start, end }): Peak => {
    const inside = [...days].filter(([date]) => date >= start && date <= end);
    const [date, most] = inside.toSorted((a, b) => b[1] - a[1])[0] ?? [start, 0];
    const all = inside.reduce((sum, [, units]) => sum + units, 0);
    return { day: date, share: all > 0 ? most / all : 0 };
  });
  return { spans, sales, peaks, readAt: now.toISOString() };
}

/** The products a campaign may choose from: made up, or as last read from Sales & Stock, with today's count of mentions. */
export async function productsFor(projectId: number, mode: 'sample' | 'live', now: Date): Promise<{ products: Product[]; /** One for each colour and size, as the source keeps them. */ rows: Product[]; asOf: string | null; readAt: string | null }> {
  if (mode === 'sample') { const products = sampleProducts(now); return { products, rows: products, asOf: products[0].asOf, readAt: null }; }
  const read = await getMeta<Read>(snapshot(projectId));
  const talk = await talkOf(projectId, read?.products.map(({ name }) => name) ?? [], now);
  const rows = read?.products ?? [];
  return { products: groupProducts(rows).map((product) => ({ ...product, talk: talk.get(product.name) })), rows, asOf: read?.asOf ?? null, readAt: read?.readAt ?? null };
}

export type Segment = { id: string; name: string; published: boolean; /** The CDP's own estimate. Null when it has not counted yet. */ people: number | null; countedAt: string | null };
/** `own` are limited to this brand. `shared` hold customers of every brand, so a brand's campaign must not use them. */
export type Segments = { own: Segment[]; shared: Segment[] };
/**
 * The segments of a brand: names and estimated sizes, never people or rules. Only this brand's and those of no single brand are kept.
 */
export async function readSegments(projectId: number, send: typeof fetch = fetch): Promise<Segments> {
  let brand: string | null;
  try { brand = await cdpBrand(projectId, send); } catch (error) { throw new SourceError(error instanceof AttributionError ? error.message : 'The CDP could not be reached.'); }
  const answer = await readCdp(projectId, '/api/v1/audiences', {}, send, 8_000);
  if (answer.status === 0) throw new SourceError(answer.body === null ? 'The CDP could not be reached. Try again in a few minutes.' : 'Add this brand’s CDP key first.');
  if (answer.status !== 200 || !Array.isArray(answer.body)) throw new SourceError(`The CDP did not give its segments (${answer.status}).`);
  const result: Segments = { own: [], shared: [] };
  for (const row of list(answer.body)) {
    const [id, name, owner] = [text(row.id), text(row.name).trim().slice(0, 120), object(row.rules).brandId];
    if (!id || !name || row.status === 'archived' || owner && owner !== brand) continue;
    result[owner ? 'own' : 'shared'].push({ id, name, published: row.status === 'published', people: maybe(row.estimatedCount), countedAt: text(row.estimatedAt) || null });
  }
  return result;
}
const segments = new Map<number, { at: number; work: Promise<Segments> }>();
/** The same, kept for five minutes so that opening a page seldom asks the CDP. */
export function segmentsOf(projectId: number): Promise<Segments> {
  const known = segments.get(projectId);
  if (known && Date.now() - known.at < 5 * 60_000) return known.work;
  const work = readSegments(projectId);
  segments.set(projectId, { at: Date.now(), work });
  work.catch(() => segments.delete(projectId));
  return work;
}

type Reach = { yes: number; notAsked: number; no: number; noContact: number };
/** How many people of a CDP segment agreed to each channel. Counts only. Nobody recorded a consent = no. */
export async function readReach(projectId: number, segmentId: string, send: typeof fetch = fetch): Promise<{ total: number; email: Reach; whatsapp: Reach }> {
  const answer = await readCdp(projectId, '/api/v1/activation/reach', { type: 'segment', id: segmentId }, send);
  if (answer.status === 0) throw new SourceError(answer.body === null ? 'The CDP could not be reached. Try again in a few minutes.' : 'Add this brand’s CDP key first.');
  if (answer.status === 401) throw new SourceError('The CDP refused the key.');
  if (answer.status === 403) throw new SourceError('The CDP does not let our key count one segment yet. Its team has to open “activation/reach” for it.');
  if (answer.status !== 200) throw new SourceError(`The CDP answered with error ${answer.status}.`);
  const body = object(answer.body);
  const channel = (value: unknown): Reach => { const row = object(value); const counts = ['yes', 'notAsked', 'no', 'noContact'].map((key) => maybe(row[key])); if (counts.includes(null)) throw new SourceError('The CDP sent something other than reach counts.'); const [yes, notAsked, no, noContact] = counts as number[]; return { yes, notAsked, no, noContact }; };
  const total = maybe(body.total);
  if (total === null) throw new SourceError('The CDP sent something other than reach counts.');
  return { total, email: channel(body.email), whatsapp: channel(body.whatsapp) };
}
