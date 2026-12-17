import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Studio Graph: uno strumento libero è anche un modo elegante per pubblicare
// un numero sbagliato. Questi test sorvegliano i tre punti dove può succedere.
//
//   1. l'aritmetica: somme, medie e ultimo-valore devono dare il numero che
//      si otterrebbe a mano — verificato su righe vere, non su firme;
//   2. i campi: nessuna stringa scelta dal client può diventare SQL;
//   3. le avvertenze: un tasso sommato, una torta con dodici fette e una
//      linea fra categorie devono essere DETTI, non impediti.
//
// Gira su un PGlite usa-e-getta: nessun database di sviluppo viene sfiorato.
// ---------------------------------------------------------------------------

const dir = mkdtempSync(join(tmpdir(), 'agilitas-studio-'));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;
delete process.env.DEMO_MODE;

type Studio = typeof import('../lib/studio');
let studio: Studio;
let projectId: number;
// Le fonti escono con il nome leggibile, non con lo slug: le attese si
// calcolano dallo stesso vocabolario che usa l'app, non a mano.
let LI: string;
let IG: string;

const iso = (d: number) => new Date(Date.now() - d * 86400_000);

before(async () => {
  studio = await import('../lib/studio');
  const { sourceLabel } = await import('../lib/source-label');
  LI = sourceLabel('linkedin');
  IG = sourceLabel('instagram');
  const dbMod = await import('../lib/db');
  const schema = await import('../lib/db/schema');
  const db = await dbMod.getDb();

  const [p] = await db.insert(schema.projects).values({
    name: 'Studio test', keywords: ['x'], languages: ['it'], mode: 'upload',
  }).returning();
  projectId = p.id;

  // Contenuti: due canali, tre giorni, numeri scelti per essere ricontrollabili
  // a mente. LinkedIn 10+20+30 = 60; Instagram 5+5 = 10.
  await db.insert(schema.mentions).values([
    { projectId, source: 'linkedin', externalId: 'a1', content: 'a', publishedAt: iso(1), engagementScore: 10, sentiment: 'positive', custom: { PILLAR: 'Persone' } },
    { projectId, source: 'linkedin', externalId: 'a2', content: 'b', publishedAt: iso(2), engagementScore: 20, sentiment: 'positive', custom: { PILLAR: 'Persone' } },
    { projectId, source: 'linkedin', externalId: 'a3', content: 'c', publishedAt: iso(3), engagementScore: 30, sentiment: 'negative', custom: { PILLAR: 'Innovazione' } },
    { projectId, source: 'instagram', externalId: 'b1', content: 'd', publishedAt: iso(1), engagementScore: 5, sentiment: 'neutral', custom: { PILLAR: 'Innovazione' } },
    { projectId, source: 'instagram', externalId: 'b2', content: 'e', publishedAt: iso(2), engagementScore: 5, sentiment: 'neutral' },
  ]);

  // Misure: i follower sono un totale cumulato — sommarli è sbagliato, l'ultimo
  // valore è il solo numero giusto. 1000 → 1200 su LinkedIn.
  await db.insert(schema.metricPoints).values([
    { projectId, entity: 'LinkedIn', metric: 'Follower', date: iso(30), value: 1000, dims: { piattaforma: 'LinkedIn' } },
    { projectId, entity: 'LinkedIn', metric: 'Follower', date: iso(2), value: 1200, dims: { piattaforma: 'LinkedIn' } },
    { projectId, entity: 'Instagram', metric: 'Follower', date: iso(30), value: 500, dims: { piattaforma: 'Instagram' } },
    { projectId, entity: 'Instagram', metric: 'Follower', date: iso(2), value: 400, dims: { piattaforma: 'Instagram' } },
  ]);
});

after(() => rmSync(dir, { recursive: true, force: true }));

const base = {
  source: 'mentions' as const, chart: 'bar' as const,
  x: 'source', y: 'count', yAgg: 'count' as const,
  days: 90, limit: 50, palette: 'categorical',
};

test('saving one8 queries updates archived Listening, dashboard and chart results together', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { dashboardData, listeningData, mediaData } = await import('../lib/data');
  const { savePlan, retagMentions } = await import('../lib/query-builder');
  const { compareCacheKey } = await import('../lib/one8-coverage');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'one8 PR Intelligence' }).returning();
  const scopeId = project.id;
  const plan = {
    concepts: [
      { id: 'one8', label: 'one8', role: 'subject', terms: ['one8'] },
      { id: 'puma', label: 'Puma', role: 'competitor', terms: ['Puma'] },
      { id: 'footwear', label: 'Footwear', role: 'context', terms: ['running shoes', 'café'] },
    ],
    queries: [
      { id: 'one8-core', name: 'one8 coverage', kind: 'core', all: ['one8'] },
      { id: 'puma', name: 'Puma comparison', kind: 'competitor', all: ['puma'] },
    ],
  };
  const fixtures = [
    { source: 'googlenews', kind: 'article', externalId: 'one8-news', content: 'one8 launches running shoes' },
    { source: 'instagram', kind: 'post', externalId: 'one8-post', content: 'one8 training apparel' },
    { source: 'instagram', kind: 'post', externalId: 'one8-accent', content: 'one8 at the cafe' },
    { source: 'googlenews', kind: 'article', externalId: 'puma', content: 'Puma launches running shoes' },
    { source: 'googlenews', kind: 'article', externalId: 'commune', content: 'one8 Commune opens a café' },
    { source: 'googlenews', kind: 'article', externalId: 'near-match', content: 'one 8 running shoes' },
  ] as const;
  await db.insert(mentions).values(fixtures.map((item) => ({ ...item, projectId: scopeId, publishedAt: iso(1) })));

  const original = await savePlan(scopeId, plan);
  assert.equal((await dashboardData(scopeId)).kpi.total7, 3);
  assert.equal((await studio.runStudio(scopeId, base)).total, 3);

  const saved = await savePlan(scopeId, {
    ...plan,
    queries: [{ ...plan.queries[0], all: ['one8', 'footwear'] }, plan.queries[1]],
  });
  assert.notEqual(compareCacheKey({ ...project, queryPlan: original.plan }), compareCacheKey({ ...project, queryPlan: saved.plan }));
  assert.equal((await dashboardData(scopeId)).kpi.total7, 2);
  assert.equal((await studio.runStudio(scopeId, base)).total, 2);
  assert.deepEqual((await mediaData(scopeId)).news.map((row) => row.externalId), ['one8-news']);
  assert.equal((await listeningData(scopeId, { one8Scope: 'coverage' })).total, 2);
  assert.deepEqual((await listeningData(scopeId, { queryId: 'puma' })).rows.map((row) => row.externalId), ['puma']);
  assert.equal((await listeningData(scopeId, { allCoverage: true })).total, 6);
  assert.equal(await retagMentions(scopeId, saved.plan), 3);
  assert.equal(await retagMentions(scopeId, original.plan), 0);
});

test('un conteggio per canale dà i numeri veri', async () => {
  const r = await studio.runStudio(projectId, base);
  const byX = Object.fromEntries(r.rows.map((x) => [x.x, x.y]));
  assert.equal(byX[LI], 3);
  assert.equal(byX[IG], 2);
  assert.equal(r.total, 5);
});

test('PR intelligence deduplicates editorial coverage and separates wire releases from share of voice', async () => {
  const { getDb } = await import('../lib/db');
  const { benchmarkEntities, mentions, projects } = await import('../lib/db/schema');
  const { prIntelligence } = await import('../lib/pr-intelligence');
  const db = await getDb();
  const [project] = await db.insert(projects).values({
    name: 'AeroRun', keywords: ['AeroRun'],
    keyMessages: [{ id: 'distance', text: 'Built for distance', terms: ['long distance'] }],
  }).returning();
  await db.insert(benchmarkEntities).values({ projectId: project.id, name: 'TrailCo', keywords: ['TrailCo'] });
  const title = 'AeroRun and TrailCo introduce shoes';
  const article = { projectId: project.id, kind: 'article' as const, country: 'in', publishedAt: iso(2) };
  await db.insert(mentions).values([
    { ...article, source: 'rss', externalId: 'original', title, content: title, community: 'Sport Daily', url: 'https://sport.example/shoes?utm_source=rss' },
    { ...article, source: 'googlenews', externalId: 'wrapper', title: `${title} - Sport Daily`, content: title, community: 'Sport Daily', url: 'https://news.google.com/rss/articles/abc', sentiment: 'positive', reach: 2500, articleText: 'Designed for long distance running.' },
    { ...article, source: 'newsdata', externalId: 'other-copy', title, content: title, url: 'https://sport.example/shoes' },
    { ...article, source: 'rss', externalId: 'release', content: 'AeroRun and TrailCo announce a partnership', url: 'https://www.businesswire.com/news/release' },
    { ...article, source: 'rss', externalId: 'competitor', content: 'TrailCo announces results', url: 'https://wire.example/trailco' },
    { ...article, source: 'rss', externalId: 'previous', content: 'AeroRun opens a store', publishedAt: iso(10) },
    { ...article, source: 'rss', externalId: 'us', content: 'AeroRun sponsors a race', country: 'us' },
    { ...article, source: 'x', externalId: 'social', content: 'AeroRun at the race', kind: 'post' },
  ]);

  const report = await prIntelligence(project, 7, 'in');
  assert.deepEqual([report.total, report.previous, report.releases], [1, 1, 1]);
  assert.deepEqual(report.countries, ['in', 'us']);
  assert.deepEqual(report.publications, [{ key: 'sport daily', name: 'Sport Daily', tier: null, count: 1, positive: 1, negative: 0 }]);
  assert.deepEqual(report.benchmark.map(({ name, current, share }) => [name, current, Math.round(share ?? 0)]),
    [['AeroRun', 1, 33], ['TrailCo', 2, 67]]);
  assert.deepEqual(report.reach, { available: 1, sum: 2500 });
  assert.equal(report.messageMatches[0].matched, 1);
});

test('Listening compares social channels within the query and market, with missing metrics distinct from zero', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { listeningChannels } = await import('../lib/data');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'one8 PR Intelligence' }).returning();
  const posts = [
    { source: 'instagram', content: 'one8', country: 'in', engagement: { likes: 0, comments: 4 }, sentiment: 'positivo' },
    { source: 'facebook', content: 'one8', country: 'in', engagement: {}, sentiment: 'negative' },
    { source: 'x', content: 'one8', country: 'in', engagement: { views: 90 } },
    { source: 'x', content: 'one8', country: 'us', engagement: { likes: 10 } },
    { source: 'x', content: 'Puma', country: 'in', engagement: { likes: 20 } },
  ];
  await db.insert(mentions).values(posts.map((post, index) => ({
    ...post, projectId: project.id, externalId: String(index), kind: 'post' as const, publishedAt: iso(1),
  })));

  const rows = await listeningChannels(project.id, { country: 'in', source: 'instagram', one8Scope: 'coverage' });
  assert.deepEqual(rows.map((row) => [row.source, row.posts, row.measured, row.likes, row.comments, row.views]), [
    ['facebook', 1, 0, null, null, null],
    ['instagram', 1, 1, 0, 4, null],
    ['x', 1, 0, null, null, 90],
  ]);
  assert.equal(rows.find((row) => row.source === 'instagram')?.positive, 1);
});

test('a brand can start with aliases and competitors while brand insights exclude competitor-only posts', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { dashboardData, listeningData, listeningChannels } = await import('../lib/data');
  const { brandStarterPlan } = await import('../lib/query-plan');
  const db = await getDb();
  const queryPlan = brandStarterPlan({
    brand: 'Acme Run',
    aliases: ['@acmerun'],
    competitors: ['Echo Run', 'Acme Run'],
    exclusions: ['Acme Run Clubhouse'],
  });
  const [project] = await db.insert(projects).values({ name: 'Acme India PR', queryPlan }).returning();
  await db.insert(mentions).values([
    { source: 'instagram', content: '@acmerun launches Aero Velocity sneakers at Phoenix Mall' },
    { source: 'facebook', content: 'Echo Run announces Summit Trail trainers' },
    { source: 'x', content: 'Acme Run Clubhouse serving lunch' },
  ].map((post, index) => ({ ...post, projectId: project.id, externalId: String(index), publishedAt: iso(1) })));

  const [rival] = queryPlan.queries.filter((query) => query.kind === 'competitor');
  assert.equal(queryPlan.queries.length, 2);
  assert.equal((await dashboardData(project.id)).kpi.total7, 1);
  assert.equal((await listeningData(project.id, { queryId: rival.id })).total, 1);
  assert.deepEqual((await listeningChannels(project.id, {})).map(({ source }) => source), ['instagram']);
  const brand = await listeningData(project.id, { events: true });
  assert.equal(brand.events?.length, 1);
  assert.match(brand.events![0].title, /Aero Velocity/);
  const rivalEvents = await listeningData(project.id, { events: true, queryId: rival.id });
  assert.equal(rivalEvents.events?.length, 1);
  assert.match(rivalEvents.events![0].title, /Summit Trail/);
});

test('re-collecting a post updates event interactions without duplicating the post', async () => {
  const { getDb } = await import('../lib/db');
  const { projects } = await import('../lib/db/schema');
  const { getBrandEvents } = await import('../lib/data');
  const { ingestProject } = await import('../lib/ingest');
  const { CONNECTORS } = await import('../lib/connectors');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Horizon Run', keywords: ['Horizon Run'] }).returning();
  const publishedAt = iso(1);
  let engagement = { likes: 3, comments: 2 } as { likes: number; comments?: number };
  const original = CONNECTORS.splice(0, CONNECTORS.length, {
    id: 'instagram', label: 'Instagram fixture', tier: 'premium', enabled: () => true,
    async fetchMentions() {
      return [{
        source: 'instagram', externalId: 'repeat', content: 'Horizon Run launches the Trail Horizon shoe',
        url: 'https://instagram.com/p/repeat', publishedAt, engagement,
      }];
    },
  });
  try {
    assert.equal((await ingestProject(project)).inserted, 1);
    engagement = { likes: 10 };
    assert.equal((await ingestProject(project)).inserted, 0);
    const [event] = await getBrandEvents(project.id);
    assert.equal(event.items.length, 1);
    assert.equal(event.interactions, 12);
  } finally {
    CONNECTORS.splice(0, CONNECTORS.length, ...original);
  }
});

test('community topics drill down to the same tagged posts and exclude other communities and sources', async () => {
  const { getDb } = await import('../lib/db');
  const { projects, mentions } = await import('../lib/db/schema');
  const { audienceData, listeningData } = await import('../lib/data');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Exact topics fixture' }).returning();
  const seed = { projectId: project.id, kind: 'post' as const, content: 'A story', publishedAt: new Date() };
  await db.insert(mentions).values([
    { ...seed, source: 'instagram', community: '#one8', externalId: 'tagged', topics: ['Footwear', 'footwear'] },
    { ...seed, source: 'instagram', community: '#one8', externalId: 'body-only', content: 'footwear' },
    { ...seed, source: 'instagram', community: '#another', externalId: 'another-community', topics: ['footwear'] },
    { ...seed, source: 'youtube', community: '#one8', externalId: 'another-source', topics: ['footwear'] },
  ]);
  const audience = await audienceData(project.id);
  const row = audience.topicsByCommunity.find(({ topic, community, source }) =>
    topic === 'footwear' && community === '#one8' && source === 'instagram');
  assert.equal(Number(row?.n), 1);
  const posts = await listeningData(project.id, { topic: 'Footwear', community: '#one8', source: 'instagram' });
  assert.equal(posts.total, 1);
  assert.equal(posts.rows[0].externalId, 'tagged');
});

test('intelligence uses the same evidence and scope for totals, trends, and drill-downs', async () => {
  const { getDb } = await import('../lib/db');
  const { projects, mentions, instagramAudienceItems } = await import('../lib/db/schema');
  const { getIntelligenceOverview, getIntelligenceEvidence } = await import('../lib/intelligence-query');
  const { intelligenceScope, intelligenceHref } = await import('../lib/intelligence-scope');
  const db = await getDb();
  const [project, other] = await db.insert(projects).values([{ name: 'Intelligence fixture' }, { name: 'Other brand fixture' }]).returning();
  const now = new Date('2026-12-14T07:00:00Z');
  const atISTStart = new Date('2026-12-13T18:30:00Z');
  const beforeISTStart = new Date('2026-12-13T18:29:59Z');
  const article = { projectId: project.id, kind: 'article' as const, content: 'Launch story', sentiment: 'positivo',
    topics: ['Launches'], publishedAt: atISTStart, fetchedAt: now };
  await db.insert(mentions).values([
    { ...article, source: 'rss', externalId: 'article-a', url: 'https://example.test/story' },
    { ...article, source: 'googlenews', externalId: 'article-b', url: 'https://example.test/story#top' },
    { ...article, source: 'rss', externalId: 'article-old', publishedAt: beforeISTStart, url: 'https://example.test/previous' },
    { ...article, projectId: other.id, source: 'rss', externalId: 'other-article' },
    { projectId: project.id, source: 'instagram', externalId: 'post-positive', content: 'New launch',
      publishedAt: now, sentiment: 'negative', topics: ['Launches', 'launches'], engagement: { likes: 3, comments: 2, views: 900 } },
  ]);
  await db.insert(instagramAudienceItems).values({
    projectId: project.id, accountId: 'test-account', itemKey: 'comment-test', source: 'comment', format: 'image',
    publishedAt: atISTStart, sentiment: 'neutral', topics: [{ name: 'Launches', sentiment: 'positive' }],
  });
  const scope = intelligenceScope({ brand: String(project.id), period: 'today', bucket: 'day', timeline: 'topic' }, now);
  const context = { project, scope, instagramAccounts: ['test-account'] };
  const overview = await getIntelligenceOverview(context);
  const results = new Map(overview.filter(({ section }) => section === 'metric').map((row) => [row.label, row]));
  assert.equal(results.get('articles')?.value, 1);
  assert.equal(results.get('articles')?.previous, 1);
  assert.equal(results.get('interactions')?.value, 5);
  assert.equal(results.get('sentiment')?.value, 0);
  assert.equal(overview.find(({ section, label }) => section === 'time' && label === '2026-12-14|launches')?.value, 3);
  const topicEvidence = await getIntelligenceEvidence({ ...context, scope: { ...scope, topic: 'launches' } }, { page: 1 });
  assert.equal(topicEvidence.total, 3);
  const evidence = await getIntelligenceEvidence(context, { metric: 'articles', bucket: '2026-12-14', page: 1 });
  assert.equal(evidence.total, 1);
  assert.equal(evidence.rows[0].url, 'https://example.test/story');
  const privateRows = await getIntelligenceEvidence(context, { metric: 'audience', page: 1 });
  assert.equal(privateRows.total, 1);
  assert.equal(privateRows.rows[0].preview, null);
  assert.equal((await getIntelligenceEvidence({ ...context, scope: { ...scope, topic: 'launches', aspect: 'positive' } }, { page: 1 })).total, 1);
  assert.equal((await getIntelligenceEvidence({ ...context, scope: { ...scope, topic: 'launches', aspect: 'negative' } }, { page: 1 })).total, 0);
  assert.equal((await getIntelligenceEvidence({ project, scope }, { metric: 'audience', page: 1 })).total, 0);
  const url = new URL(intelligenceHref('/intelligence/evidence', scope, { topic: 'Launches' }), 'http://localhost');
  assert.equal(url.searchParams.get('brand'), String(project.id));
  assert.equal(url.searchParams.get('period'), 'today');
  assert.equal(url.searchParams.get('timeline'), 'topic');
});

test('Instagram audience reads permitted sources and counts replayed mentions only once', async (t) => {
  const { getDb } = await import('../lib/db');
  const { projects, instagramAudienceItems } = await import('../lib/db/schema');
  const { ownedInstagramConnection, ownedInstagramToken, registerOwnedInstagramAccount, saveOwnedInstagramAccount } = await import('../lib/owned-instagram');
  const { refreshInstagramAudience, saveInstagramMention } = await import('../lib/instagram-audience');
  const { getInstagramAudienceReport } = await import('../lib/instagram-audience-report');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Instagram Audience fixture' }).returning();
  const account = '123456';
  const page = '234567';
  const post = '345678';
  const comment = '456789';
  const reply = '567890';
  const tag = '678901';
  await saveOwnedInstagramAccount(project.id, account);
  const savedToken = process.env.META_ACCESS_TOKEN;
  const savedPageToken = process.env.INSTAGRAM_PAGE_ACCESS_TOKEN;
  process.env.META_ACCESS_TOKEN = 'fixture-user-token';
  process.env.INSTAGRAM_PAGE_ACCESS_TOKEN = 'fixture-other-page-token';
  t.after(() => {
    if (savedToken === undefined) delete process.env.META_ACCESS_TOKEN;
    else process.env.META_ACCESS_TOKEN = savedToken;
    if (savedPageToken === undefined) delete process.env.INSTAGRAM_PAGE_ACCESS_TOKEN;
    else process.env.INSTAGRAM_PAGE_ACCESS_TOKEN = savedPageToken;
  });
  const now = new Date().toISOString();
  t.mock.method(globalThis, 'fetch', async (input: URL, init?: RequestInit) => {
    assert.equal(input.origin, 'https://graph.facebook.com');
    const path = input.pathname.replace(/^\/v21\.0\//, '');
    if (path === `${account}/media`) return Response.json({ data: [{ id: post, media_product_type: 'REELS' }] });
    if (path === `${post}/comments`) return Response.json({ data: [
      { id: comment, text: 'Great design but delivery was late', timestamp: now, replies: { data: [{ id: reply, text: 'I love the colour', timestamp: now }] } },
      { id: '321012', text: 'Thanks for the feedback', timestamp: now, from: { username: 'examplebrand' } },
    ] });
    if (path === `${account}/tags`) return Response.json({ data: [{ id: tag, caption: 'Great design', timestamp: now }] });
    if (path === 'me/accounts') return Response.json({
      data: [{ id: page, access_token: 'fixture-page-token', instagram_business_account: { id: account } }],
    });
    if (path === `${page}/conversations`) {
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-page-token');
      assert.equal(input.searchParams.get('platform'), 'instagram');
      return Response.json({ data: [{ id: 'thread-123' }] });
    }
    if (path === 'thread-123/messages') return Response.json({ data: [
      { id: 'dm-in', message: 'The shoes are comfortable', created_time: now, from: { id: 'sender' } },
      { id: 'dm-out', message: 'Thanks', created_time: now, from: { id: account } },
    ] });
    if (path === post) return Response.json({ id: post, media_product_type: 'REELS', owner: { id: account } });
    if (path === tag) return Response.json({ id: tag });
    if (path === '777001') {
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-regional-token');
      return Response.json({ id: '777001', username: 'examplebrandregional' });
    }
    if (path === account) {
      const fields = input.searchParams.get('fields') ?? '';
      if (fields.includes('mentioned_comment')) return Response.json({ username: 'examplebrand',
        mentioned_comment: { id: comment, text: 'Great design but delivery was late', timestamp: now } });
      if (fields.includes('mentioned_media')) return Response.json({ username: 'examplebrand',
        mentioned_media: { id: tag, caption: 'Great design', timestamp: now } });
      return Response.json({ id: account, username: 'examplebrand' });
    }
    assert.fail(`Unexpected Meta fixture path: ${path}`);
  });
  const refresh = await refreshInstagramAudience(project);
  assert.equal(refresh.sources.reply.count, 1);
  assert.equal(refresh.sources.dm.count, 1);
  await saveInstagramMention(project, account, post, comment);
  await saveInstagramMention(project, account, tag);
  await refreshInstagramAudience(project);
  const result = await getInstagramAudienceReport(project.id, account, 30);
  assert.equal(result.total, 4);
  assert.equal(result.formats.reel.total, 2);
  assert.equal(result.sources.find(({ source }) => source === 'mention')?.count, 2);
  assert.equal(result.negative[0].topic, 'Orders & delivery');
  assert.equal(result.negative[0].formats.reel, 1);
  const stored = JSON.stringify(await db.select().from(instagramAudienceItems));
  assert.ok(!stored.includes('The shoes are comfortable'));
  assert.ok(!stored.includes('dm-in'));
  const { getIntelligenceEvidence } = await import('../lib/intelligence-query');
  const { intelligenceScope } = await import('../lib/intelligence-scope');
  const evidence = await getIntelligenceEvidence({ project, scope: intelligenceScope({ topic: 'Orders & delivery', aspect: 'negative' }), instagramAccounts: [account] } as unknown as Parameters<typeof getIntelligenceEvidence>[0], { page: 1 });
  assert.deepEqual(evidence.rows.map(({ preview }) => preview), ['Great design but delivery was late']);
  await registerOwnedInstagramAccount(project, '777001', 'fixture-regional-token');
  assert.equal(await ownedInstagramToken(project.id, '777001'), 'fixture-regional-token');
  assert.equal(await ownedInstagramToken(project.id, account), 'fixture-user-token');
  const connection = await ownedInstagramConnection(project, '777001');
  assert.equal(connection.accountId, '777001');
  assert.equal((await getInstagramAudienceReport(project.id, '777001', 30)).total, 0);
  assert.deepEqual(connection.accounts.map(({ accountId }) => accountId), [account, '777001']);
  const [otherProject] = await db.insert(projects).values({ name: 'Other owned account fixture' }).returning();
  await assert.rejects(registerOwnedInstagramAccount(otherProject, '777001'), /belongs to another brand/);
  assert.equal((await ownedInstagramConnection(otherProject, '777001')).accountId, null);
});

test('Instagram format trends use IST publication weeks and preserve missing engagement', async () => {
  const { getDb } = await import('../lib/db');
  const { projects, mentions } = await import('../lib/db/schema');
  const { instagramPeriod, publicInstagramFormats, ownedInstagramFormats } = await import('../lib/instagram-format-report');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Format fixture' }).returning();
  const date = new Date('2026-12-13T19:00:00Z'); // Monday in India.
  const earlier = new Date('2026-12-13T18:00:00Z');
  await db.insert(mentions).values([
    { projectId: project.id, source: 'instagram', externalId: 'format-1', content: 'Fixture', publishedAt: date,
      instagramFormat: 'carousel', engagement: { likes: 0 } },
    { projectId: project.id, source: 'instagram', externalId: 'format-2', content: 'Fixture', publishedAt: earlier,
      url: 'https://www.instagram.com/reel/format-fixture/', engagement: { comments: 4 } },
  ]);
  const period = instagramPeriod(30, new Date('2026-12-14T06:00:00Z'));
  const carousel = { week: '2026-12-14', format: 'carousel', posts: 1, likes: 0, comments: null };
  assert.deepEqual(await publicInstagramFormats(project, period), [
    { week: '2026-12-07', format: 'reel', posts: 1, likes: null, comments: 4 },
    carousel,
  ]);
  assert.deepEqual(ownedInstagramFormats([{
    id: '123456', date: date.toISOString(), title: 'Fixture', url: null, format: 'Carousel',
    likes: 0, comments: null, reach: null, saves: null, shares: null,
  }], period), [carousel]);
});

test('Instagram shares the rolling hashtag limit across projects using the same account', async () => {
  const { reserveInstagramHashtag } = await import('../lib/instagram-hashtag-budget');
  const now = new Date('2026-12-10T12:00:00Z');
  for (let i = 0; i < 29; i++) {
    assert.equal(await reserveInstagramHashtag('budget-test', `tag${i}`, now), true);
  }
  const lastSlot = await Promise.all(['last-a', 'last-b'].map((tag) => reserveInstagramHashtag('budget-test', tag, now)));
  assert.equal(lastSlot.filter(Boolean).length, 1);
  const tomorrow = new Date('2026-12-11T12:00:00Z');
  assert.equal(await reserveInstagramHashtag('budget-test', 'tag0', tomorrow), true);
  assert.equal(await reserveInstagramHashtag('budget-test', 'overflow', tomorrow), false);
  assert.equal(await reserveInstagramHashtag('other-account', 'overflow', tomorrow), true);
  assert.equal(await reserveInstagramHashtag('budget-test', 'overflow', new Date('2026-12-17T12:01:00Z')), true);
});

test('review themes count matching reviews and keep star ratings visible', async () => {
  const { getDb } = await import('../lib/db');
  const { projects, reviews, reviewSources } = await import('../lib/db/schema');
  const { reviewStats } = await import('../lib/reviews');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Review fixture' }).returning();
  const [src] = await db.insert(reviewSources).values({
    projectId: project.id, type: 'upload', identifier: 'fixture', label: 'Fixture reviews',
  }).returning();
  await db.insert(reviews).values([
    { rating: 1, content: 'Late delivery and the shoe runs small.' },
    { rating: 5, content: 'Fast delivery.' },
    { rating: 4, content: 'Love the color.' },
  ].map((row, index) => ({ ...row, projectId: project.id, sourceId: src.id, externalId: String(index), publishedAt: iso(1) })));
  const stats = await reviewStats(project.id, 12, 'delivery');
  assert.deepEqual(stats.topics.find(({ id }) => id === 'delivery'),
    { id: 'delivery', label: 'Delivery', total: 2, lowRated: 1, average: 3 });
  assert.equal(stats.total, 3);
  assert.deepEqual(stats.recent.map(({ rating }) => rating).sort(), [1, 5]);
});

test('somma e media danno risultati diversi e corretti', async () => {
  const somma = await studio.runStudio(projectId, { ...base, y: 'engagement_score', yAgg: 'sum' });
  const media = await studio.runStudio(projectId, { ...base, y: 'engagement_score', yAgg: 'avg' });
  const s = Object.fromEntries(somma.rows.map((x) => [x.x, x.y]));
  const m = Object.fromEntries(media.rows.map((x) => [x.x, x.y]));
  assert.equal(s[LI], 60);
  assert.equal(m[LI], 20, '60 su tre righe fa 20, non 60');
  assert.equal(s[IG], 10);
  assert.equal(m[IG], 5);
});

test('l’ultimo valore è l’unica lettura giusta di un totale cumulato', async () => {
  const spec = {
    ...base, source: 'metrics' as const, x: 'entity', y: 'value', yAgg: 'last' as const,
  };
  const r = await studio.runStudio(projectId, spec);
  const v = Object.fromEntries(r.rows.map((x) => [x.x, x.y]));
  assert.equal(v['LinkedIn'], 1200, 'l’ultimo dato, non 1000+1200');
  assert.equal(v['Instagram'], 400, 'anche quando scende');

  const sommati = await studio.runStudio(projectId, { ...spec, yAgg: 'sum' });
  assert.equal(Object.fromEntries(sommati.rows.map((x) => [x.x, x.y]))['LinkedIn'], 2200,
    'la somma resta possibile: si avvisa, non si impedisce');
});

test('una seconda dimensione divide in serie senza perdere il totale', async () => {
  const r = await studio.runStudio(projectId, { ...base, z: 'sentiment' });
  assert.equal(r.rows.reduce((s, x) => s + x.y, 0), 5, 'nessuna riga persa nella divisione');
  const li = r.rows.filter((x) => x.x === LI);
  assert.equal(li.find((x) => x.z === 'positive')?.y, 2);
  assert.equal(li.find((x) => x.z === 'negative')?.y, 1);
});

test('un campo di Excel funziona anche come SERIE, non solo come asse', async () => {
  // Questo caso è sfuggito ai test finché non l'ho provato sui dati veri:
  // raggruppare per un'espressione parametrica (`custom ->> $1`) rompeva la
  // query, perché per Postgres il parametro nella SELECT e quello nel GROUP BY
  // non sono lo stesso nodo. Ora il raggruppamento usa le posizioni.
  const r = await studio.runStudio(projectId, { ...base, x: 'source', z: 'custom:PILLAR' });
  assert.ok(r.rows.length > 0, 'la query deve andare a buon fine');
  assert.equal(r.rows.reduce((s, x) => s + x.y, 0), 5,
    'nessuna riga sparisce: quella senza PILLAR resta, in una serie sua');
  assert.deepEqual(r.series.sort(), ['Innovazione', 'Persone', '—'],
    'il vuoto si mostra come "—", non si nasconde e non diventa una categoria inventata');

  const m = await studio.runStudio(projectId, {
    ...base, source: 'metrics', x: 'month', y: 'value', yAgg: 'last', z: 'dim:piattaforma',
  });
  assert.ok(m.rows.length > 0);
  assert.deepEqual(m.series.sort(), ['Instagram', 'LinkedIn']);
});

test('un campo personalizzato arrivato da Excel è un asse come gli altri', async () => {
  const r = await studio.runStudio(projectId, { ...base, x: 'custom:PILLAR' });
  const v = Object.fromEntries(r.rows.map((x) => [x.x, x.y]));
  assert.equal(v['Persone'], 2);
  assert.equal(v['Innovazione'], 2);
  assert.equal(r.rows.length, 2, 'la riga senza PILLAR non inventa una categoria');
});

test('una dimensione delle misure arrivata dai fogli funziona', async () => {
  const r = await studio.runStudio(projectId, {
    ...base, source: 'metrics', x: 'dim:piattaforma', y: 'value', yAgg: 'last',
  });
  assert.equal(Object.fromEntries(r.rows.map((x) => [x.x, x.y]))['LinkedIn'], 1200);
});

test('nessuna stringa scelta dal client diventa SQL', async () => {
  for (const evil of [
    "day'); DROP TABLE mentions; --",
    'source UNION SELECT password_hash FROM users',
    'engagement_score) , (select count(*) from users',
    'inesistente',
    '',
  ]) {
    await assert.rejects(
      () => studio.runStudio(projectId, { ...base, x: evil }),
      /Invalid fields/,
      `dimensione accettata: ${evil}`,
    );
    await assert.rejects(
      () => studio.runStudio(projectId, { ...base, y: evil, yAgg: 'sum' }),
      /Invalid fields/,
      `misura accettata: ${evil}`,
    );
  }
  // La tabella è ancora lì: nessuna delle stringhe sopra è stata eseguita.
  const alive = await studio.runStudio(projectId, base);
  assert.equal(alive.total, 5);
});

test('un campo personalizzato ostile resta un valore, non codice', async () => {
  // Un progetto può davvero avere una colonna chiamata così. Deve dare zero
  // righe, non un errore e tantomeno una query eseguita.
  const r = await studio.runStudio(projectId, { ...base, x: "custom:x'); DROP TABLE mentions; --" });
  assert.equal(r.rows.length, 0);
  const alive = await studio.runStudio(projectId, base);
  assert.equal(alive.total, 5, 'le mention sono ancora tutte lì');
});

test('sommare un tasso viene detto', async () => {
  const r = await studio.runStudio(projectId, { ...base, y: 'sentiment_score', yAgg: 'sum' });
  assert.ok(r.warnings.some((w) => /average/i.test(w)),
    `atteso l’avviso sulla media, ricevuto: ${r.warnings.join(' | ')}`);

  const ok = await studio.runStudio(projectId, base);
  assert.equal(ok.warnings.filter((w) => /average/i.test(w)).length, 0,
    'un conteggio sommato non va segnalato');
});

test('una torta con troppe fette viene segnalata', async () => {
  // Un progetto a parte con sei giorni distinti: la torta diventa illeggibile
  // ben prima che il grafico sia sbagliato, e va detto mentre lo si costruisce.
  const dbMod = await import('../lib/db');
  const schema = await import('../lib/db/schema');
  const db = await dbMod.getDb();
  const [p] = await db.insert(schema.projects).values({
    name: 'Torta', keywords: ['z'], languages: ['it'], mode: 'upload',
  }).returning();
  await db.insert(schema.mentions).values(
    [1, 2, 3, 4, 5, 6].map((d) => ({
      projectId: p.id, source: 'linkedin', externalId: `t${d}`,
      content: 'x', publishedAt: iso(d), engagementScore: d,
    })),
  );

  const r = await studio.runStudio(p.id, { ...base, chart: 'pie', x: 'day' });
  assert.ok(r.rows.length > 4, `servono più di quattro fette, ricevute ${r.rows.length}`);
  assert.ok(r.warnings.some((w) => /pie chart|slices/i.test(w)),
    `atteso l’avviso sulla torta, ricevuto: ${r.warnings.join(' | ')}`);

  const poche = await studio.runStudio(p.id, { ...base, chart: 'pie' });
  assert.equal(poche.warnings.filter((w) => /pie chart|slices/i.test(w)).length, 0,
    'due sole fette non vanno segnalate');
});

test('una linea fra categorie viene segnalata, una nel tempo no', async () => {
  const male = await studio.runStudio(projectId, { ...base, chart: 'line' });
  assert.ok(male.warnings.some((w) => /continuous axis/i.test(w)));

  const bene = await studio.runStudio(projectId, { ...base, chart: 'line', x: 'day' });
  assert.equal(bene.warnings.filter((w) => /continuous axis/i.test(w)).length, 0);
});

test('le fonti escono con il nome leggibile, non con lo slug', async () => {
  const r = await studio.runStudio(projectId, base);
  const xs = r.rows.map((x) => x.x);
  assert.ok(!xs.includes('linkedin'), 'lo slug tecnico non deve arrivare sull’asse');
  assert.ok(xs.includes(LI) && /^[A-Z]/.test(LI), `atteso un nome leggibile, ricevuto ${xs.join(', ')}`);
});

test('la palette categorica resta nell’ordine in cui è stata validata', async () => {
  const { PALETTES, paletteColor } = await import('../lib/entity-colors');
  // L'ordine non è estetico: le otto tinte sono validate come SEQUENZA per la
  // separazione in deuteranopia e protanopia. Scambiare il terzo con il quinto
  // porta due serie vicine a ΔE 1,6, cioè indistinguibili.
  assert.deepEqual(PALETTES.categorical.colors.slice(0, 3), ['#3987e5', '#d95926', '#199e70']);
  assert.equal(paletteColor('categorical', 0), '#3987e5');
  // Oltre l'ottava serie non si inventano colori: si degrada al grigio.
  assert.equal(paletteColor('categorical', 99), '#64748b');
});

test('le rampe si campionano su tutta l’estensione', async () => {
  const { PALETTES, paletteColor } = await import('../lib/entity-colors');
  const ramp = PALETTES.sequential.colors;
  // Con tre serie servono gli estremi e il centro, non tre passi consecutivi
  // che a occhio sono lo stesso azzurro.
  assert.equal(paletteColor('sequential', 0, 3), ramp[0]);
  assert.equal(paletteColor('sequential', 2, 3), ramp[ramp.length - 1]);
  assert.notEqual(paletteColor('sequential', 0, 3), paletteColor('sequential', 1, 3));
});

test('il blocco Studio Graph sopravvive alla ripulitura della scaletta', async () => {
  const { sanitizePages } = await import('../lib/custom-report');
  const pages = sanitizePages([{
    title: 'Pagina',
    blocks: [
      { type: 'studio', chartId: 7 },
      { type: 'studio', chartId: 'non un numero' },
      { type: 'studio' },
      { type: 'chart', section: 'volume' },
    ],
  }]);
  assert.deepEqual(
    pages[0].blocks.filter((b) => b.type === 'studio'),
    [{ type: 'studio', chartId: 7 }],
  );
});

test('un grafico cancellato non fa fallire il report che lo cita', async () => {
  const resolved = await studio.resolveStudioBlocks(projectId, [999_999]);
  assert.equal(resolved.size, 0, 'nessun risultato, nessuna eccezione');
});

test('un grafico salvato viene rieseguito con i dati di oggi', async () => {
  const dbMod = await import('../lib/db');
  const schema = await import('../lib/db/schema');
  const db = await dbMod.getDb();
  const [saved] = await db.insert(schema.studioCharts).values({
    projectId, title: 'Interazioni per canale',
    spec: { ...base, y: 'engagement_score', yAgg: 'sum' },
  }).returning();

  const resolved = await studio.resolveStudioBlocks(projectId, [saved.id]);
  const chart = resolved.get(saved.id);
  assert.ok(chart, 'il grafico salvato deve essere risolto');
  assert.equal(chart.title, 'Interazioni per canale');
  assert.equal(chart.rows.find((r) => r.x === LI)?.y, 60);
  assert.equal(chart.palette[0], '#3987e5', 'la palette segue il grafico dentro il PDF');
});

test('un grafico di un altro progetto non si può citare', async () => {
  const dbMod = await import('../lib/db');
  const schema = await import('../lib/db/schema');
  const db = await dbMod.getDb();
  const [other] = await db.insert(schema.projects).values({
    name: 'Altro', keywords: ['y'], languages: ['it'], mode: 'upload',
  }).returning();
  const [chart] = await db.insert(schema.studioCharts).values({
    projectId: other.id, title: 'Riservato', spec: base,
  }).returning();

  const resolved = await studio.resolveStudioBlocks(projectId, [chart.id]);
  assert.equal(resolved.size, 0, 'i grafici non attraversano i confini di progetto');
});

test('media relations finds beat bylines and scopes repeatable campaign confirmations to their project', async () => {
  const { getDb } = await import('../lib/db');
  const { mediaListContacts, mediaLists, mentions, prCampaigns, prPitches, projects, users } = await import('../lib/db/schema');
  const { getBrandEvents } = await import('../lib/data');
  const { confirmCampaignPlacement, getCampaignActivity, getMediaContacts, searchJournalists } = await import('../lib/media-relations');
  const db = await getDb();
  const [brand, other] = await db.insert(projects).values([{ name: 'AeroRun PR' }, { name: 'Other brand' }]).returning();
  const [user] = await db.select().from(users).limit(1);
  const [list] = await db.insert(mediaLists).values({ projectId: brand.id, name: 'Sportswear press' }).returning();
  await db.insert(mediaListContacts).values({ listId: list.id, identity: 'somya', name: 'Somya Shah', outlet: 'Footwear Newsroom', beat: 'Footwear' });
  assert.equal((await getMediaContacts(brand.id, list.id)).length, 1);
  assert.equal((await getMediaContacts(other.id, list.id)).length, 0);
  const [article] = await db.insert(mentions).values([
    { projectId: brand.id, source: 'rss', externalId: 'report', kind: 'article', author: 'Somya Shah', community: 'Footwear Newsroom',
      title: 'AeroRun launches running footwear', content: 'New shoes', url: 'https://example.com/shoes?utm_source=rss', publishedAt: iso(1), country: 'in' },
    { projectId: brand.id, source: 'googlenews', externalId: 'alias', kind: 'article', author: 'Footwear Newsroom', community: 'Footwear Newsroom',
      title: 'AeroRun launches running footwear - Footwear Newsroom', content: 'New shoes', url: 'https://news.google.com/rss/articles/123', publishedAt: iso(1), country: 'in' },
    { projectId: other.id, source: 'rss', externalId: 'other', kind: 'article', author: 'Other Reporter', community: 'Other Outlet',
      title: 'A different footwear launch', content: 'Different story', url: 'https://example.net/other', publishedAt: iso(1), country: 'in' },
  ]).returning();
  assert.deepEqual((await searchJournalists(brand.id, 'footwear', 'in')).map(({ name }) => name), ['Somya Shah']);
  assert.deepEqual(await searchJournalists(brand.id, 'footwear', 'us'), []);
  const [campaign, unrelated] = await db.insert(prCampaigns).values([
    { projectId: brand.id, name: 'Launch' }, { projectId: other.id, name: 'Other launch' },
  ]).returning();
  const [pitch, wrongPitch] = await db.insert(prPitches).values([
    { campaignId: campaign.id, subject: 'Launch preview', recipient: 'Somya Shah', status: 'sent', activityDate: '2026-12-08' },
    { campaignId: unrelated.id, subject: 'Other preview', recipient: 'Other Reporter', status: 'sent', activityDate: '2026-12-08' },
  ]).returning();
  const [event] = await getBrandEvents(brand.id);
  const request = { projectId: brand.id, campaignId: campaign.id, eventId: event.id, articleId: article.id, userId: user.id, filters: {} };
  assert.equal((await confirmCampaignPlacement({ ...request, projectId: other.id })).ok, false);
  assert.equal((await confirmCampaignPlacement({ ...request, pitchId: wrongPitch.id })).ok, false);
  assert.equal((await confirmCampaignPlacement({ ...request, articleId: article.id + 100 })).ok, false);
  assert.equal((await confirmCampaignPlacement({ ...request, pitchId: pitch.id })).ok, true);
  assert.equal((await confirmCampaignPlacement({ ...request, pitchId: pitch.id })).ok, true);
  const report = await getCampaignActivity(brand.id, campaign.id);
  assert.equal(report.placements.length, 1);
  assert.equal(report.placements[0].pitchId, pitch.id);
  assert.equal(report.placements[0].coverageKey, 'https://example.com/shoes');
  assert.deepEqual(await getCampaignActivity(other.id, campaign.id), { pitches: [], placements: [] });
});

test('coverage decisions apply to duplicate editions while collection totals preserve imported rows', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { getBrandEvents } = await import('../lib/data');
  const { prIntelligence } = await import('../lib/pr-intelligence');
  const { coverageReviewQueue, saveArticleReview } = await import('../lib/coverage-review');
  const { collectionTime, collectedCoverage } = await import('../lib/coverage-collection');
  const { editorialEventItems } = await import('../lib/media-relations');
  const db = await getDb();
  const [project, other] = await db.insert(projects).values([{ name: 'Triage test' }, { name: 'Separate project' }]).returning();
  const from = new Date(Date.now() - 3_600_000);
  const through = new Date(Date.now() + 60_000);
  const [direct, wrapper] = await db.insert(mentions).values([
    { projectId: project.id, kind: 'article', source: 'rss', externalId: 'direct', title: 'Triage launches new shoes',
      content: 'Triage launches new shoes', community: 'Trade Daily', url: 'https://trade.example/launch', publishedAt: iso(2), fetchedAt: new Date() },
    { projectId: project.id, kind: 'article', source: 'googlenews', externalId: 'wrapper', title: 'Triage launches new shoes - Trade Daily',
      content: 'Triage launches new shoes', community: 'Trade Daily', url: 'https://news.google.com/rss/articles/wrapper', publishedAt: iso(2), fetchedAt: new Date() },
    { projectId: project.id, kind: 'article', source: 'rss', externalId: 'older-import', title: 'Triage opens a warehouse',
      content: 'Triage opens a warehouse', community: 'Logistics Daily', publishedAt: iso(1), fetchedAt: iso(1) },
  ]).returning();

  assert.equal(collectionTime('2026-02-30T10:00'), null);
  assert.equal(collectionTime('2026-12-10T16:34')?.toISOString(), '2026-12-10T16:34:00.000Z');
  let report = await collectedCoverage(project, from, through);
  assert.deepEqual([report.rows.length, report.unique, report.rows.filter((row) => row.event).length], [2, 1, 2]);
  assert.deepEqual((await collectedCoverage(other, from, through)).rows, []);
  const review = { mentionId: wrapper.id, priority: 1, notes: null, reviewedBy: null, prominence: 'headline' as const };
  assert.equal(await saveArticleReview(other.id, { ...review, decision: 'included', classification: 'release' }), false);
  assert.equal(await saveArticleReview(project.id, { ...review, decision: 'included', classification: 'release' }), true);

  let press = await prIntelligence(project, 7);
  assert.deepEqual([press.total, press.releases], [1, 1]);
  let events = await getBrandEvents(project.id);
  const launch = events.find((event) => event.items.some(({ mention }) => mention.id === direct.id));
  assert.ok(launch);
  assert.equal(editorialEventItems(launch.items).length, 0);
  assert.equal(launch.items[0].review?.priority, 1);

  await saveArticleReview(project.id, { ...review, priority: 0, decision: 'excluded', classification: null });
  press = await prIntelligence(project, 7);
  assert.deepEqual([press.total, press.releases], [1, 0]);
  events = await getBrandEvents(project.id);
  assert.equal(events.some((event) => event.items.some(({ mention }) => mention.id === direct.id)), false);
  report = await collectedCoverage(project, from, through);
  assert.deepEqual([report.rows.length, report.unique, report.rows.filter((row) => row.event).length], [2, 1, 0]);

  const [dismissed] = await coverageReviewQueue(project, { article: direct.id, days: 30 });
  assert.equal(dismissed.review?.decision, 'excluded');
  await saveArticleReview(project.id, { ...review, decision: 'included', classification: 'editorial' });
  press = await prIntelligence(project, 7);
  assert.deepEqual([press.total, press.prominence.headline, press.priority], [2, 1, 1]);
});

test('Instagram account refresh retains earlier publications for the handle', async (t) => {
  const { getDb } = await import('../lib/db');
  const { projects } = await import('../lib/db/schema');
  const { registerOwnedInstagramAccount, refreshOwnedInstagram } = await import('../lib/owned-instagram');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Social Instagram post history' }).returning();
  const handleId = '765432';
  let refresh = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL, options?: RequestInit) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer instagram-test');
    if (url.pathname.endsWith('/' + handleId)) return Response.json({ id: handleId, username: 'fixture_archive' });
    if (url.pathname.endsWith('/media')) {
      refresh++;
      return Response.json({ data: [{ id: `76543${refresh}`, timestamp: `2026-12-0${refresh}T10:00:00Z`, like_count: 1 }] });
    }
    return Response.json({ data: [] });
  });
  await registerOwnedInstagramAccount(project, handleId, 'instagram-test');
  assert.equal((await refreshOwnedInstagram(project, handleId)).posts.length, 1);
  const latest = await refreshOwnedInstagram(project, handleId);
  assert.deepEqual(latest.posts.map(({ id }) => id), ['765432', '765431']);
});

test('social accounts keep credentials and post histories scoped to the selected brand, platform and handle', async (t) => {
  const { getDb } = await import('../lib/db');
  const { projects, socialAccounts } = await import('../lib/db/schema');
  const { saveSocialAccount, socialAccountDashboard, syncSocialAccount } = await import('../lib/social-accounts');
  const db = await getDb();
  const [one, two] = await db.insert(projects).values([{ name: 'Social brand one' }, { name: 'Social brand two' }]).returning();
  const date = '2026-12-13T20:00:00Z';
  const range = { from: '2026-12-13T18:30:00.000Z', to: '2026-12-14T18:30:00.000Z' };
  let xRefreshes = 0;
  let failure = false;
  t.mock.method(globalThis, 'fetch', async (url: URL, options?: RequestInit) => {
    const token = new Headers(options?.headers).get('Authorization');
    if (url.hostname === 'api.x.com') {
      assert.equal(token, 'Bearer x-first');
      if (failure) return new Response(null, { status: 401 });
      if (url.pathname.endsWith('/by/username/first') || url.pathname.endsWith('/users/123')) {
        return Response.json({ data: { id: '123', username: 'first', public_metrics: { followers_count: 42 } } });
      }
      assert.equal(url.pathname, '/2/users/123/tweets');
      xRefreshes++;
      return Response.json({ data: [{
        id: String(1000 + xRefreshes), text: 'First brand post', author_id: '123',
        created_at: date, public_metrics: { like_count: xRefreshes, reply_count: 0, impression_count: 3 },
      }, { id: '9999', text: 'Other author', author_id: '456', created_at: date }] });
    }
    if (url.hostname === 'graph.facebook.com') {
      assert.equal(token, 'Bearer fb-page');
      if (url.pathname.endsWith('/me/accounts')) return Response.json({ data: [] });
      if (url.pathname.endsWith('/456/published_posts')) {
        return Response.json({ data: [{ id: '456_99', created_time: date, reactions: { summary: { total_count: 2 } } }] });
      }
      assert.ok(url.pathname.endsWith('/456'));
      return Response.json({ id: '456', name: 'Example Page', followers_count: 19 });
    }
    assert.equal(url.hostname, 'api.linkedin.com');
    assert.equal(token, 'Bearer li-org');
    if (url.pathname.endsWith('/posts')) {
      assert.equal(url.searchParams.get('author'), 'urn:li:organization:789');
      return Response.json({ elements: [{ id: 'urn:li:share:101', author: 'urn:li:organization:789',
        publishedAt: Date.parse(date), lifecycleState: 'PUBLISHED' }] });
    }
    assert.match(url.search, /ids=List\(urn%3Ali%3Ashare%3A101\)/);
    return Response.json({ results: { 'urn:li:share:101': { reactionSummaries: { LIKE: { count: 1 } }, commentSummary: { count: 0 } } } });
  });

  assert.equal(await saveSocialAccount(one.id, 'x', '@First', '', 'x-first', false), 'x:first');
  await saveSocialAccount(one.id, 'x', 'FIRST', '', '', false); // Idempotent and preserves the credential.
  await saveSocialAccount(one.id, 'x', '@second', 'Second', '', false);
  await saveSocialAccount(two.id, 'x', 'first', 'Other brand', '', false);
  await saveSocialAccount(one.id, 'facebook', '456', '', 'fb-page', false);
  await saveSocialAccount(one.id, 'linkedin', 'urn:li:organization:789', 'Company', 'li-org', false);
  await syncSocialAccount(one, 'x', 'first');
  await syncSocialAccount(one, 'x', 'first');
  await syncSocialAccount(one, 'facebook', '456');
  await syncSocialAccount(one, 'linkedin', '789');
  failure = true;
  await assert.rejects(syncSocialAccount(one, 'x', 'first'), /HTTP 401/);

  const scoped = await socialAccountDashboard(one, { ...range, source: 'x' });
  assert.equal(scoped.allCount, 4);
  assert.equal(scoped.accounts.length, 2);
  assert.deepEqual(scoped.accounts[0].totals, { posts: 2, measured: 2, likes: 3, comments: 0, shares: null, views: 6, reach: null });
  assert.match(scoped.accounts[0].issue ?? '', /HTTP 401/);
  assert.equal(scoped.accounts[1].totals.posts, 0);
  assert.equal((await socialAccountDashboard(two, range)).accounts[0].totals.posts, 0);
  const all = await socialAccountDashboard(one, range);
  assert.equal(all.accounts.find(({ platform }) => platform === 'linkedin')?.totals.comments, 0);
  assert.equal(all.accounts.find(({ platform }) => platform === 'facebook')?.totals.likes, 2);
  assert.equal((await socialAccountDashboard(one, { ...range, to: range.from })).accounts[0].totals.posts, 0);
  const serialized = JSON.stringify(await db.select().from(socialAccounts));
  assert.ok(!serialized.includes('x-first') && !serialized.includes('li-org') && !serialized.includes('fb-page'));
});

test('Hoka market coverage uses story geography and groups owned Instagram once with Hoka and Agilitas articles', async () => {
  const { getDb, setMeta } = await import('../lib/db');
  const { projects, mentions } = await import('../lib/db/schema');
  const { marketCoverage } = await import('../lib/market-coverage');
  const { intelligenceScope } = await import('../lib/intelligence-scope');
  const { validatePlan } = await import('../lib/query-plan');
  const db = await getDb();
  const { plan } = validatePlan({ concepts: [
    { id: 'hoka', label: 'Hoka', role: 'subject', terms: ['Hoka'] },
    { id: 'agilitas', label: 'Agilitas', role: 'context', terms: ['Agilitas'] },
  ], queries: [
    { id: 'main', name: 'Hoka coverage', kind: 'core', all: ['hoka'] },
    { id: 'partner', name: 'Agilitas coverage', kind: 'context', all: ['agilitas'] },
  ] });
  const [project] = await db.insert(projects).values({ name: 'Hoka test brand', queryPlan: plan }).returning();
  const scope = intelligenceScope({ brand: String(project.id), period: '90d' }, new Date('2026-12-14T11:00:00Z'));
  const date = new Date('2026-12-10T10:00:00Z');
  const hokaLaunch = 'Hoka launches in India with Agilitas';
  const common = { projectId: project.id, publishedAt: date, content: '', source: 'googlenews', kind: 'article' as const };
  await db.insert(mentions).values([
    { ...common, externalId: 'joint', country: 'us', title: hokaLaunch },
    { ...common, externalId: 'market-entry', title: 'Hoka to enter India through partnership with Agilitas Sports' },
    { ...common, externalId: 'partner', title: 'Agilitas opens a performance lab in Bengaluru' },
    { ...common, externalId: 'global', country: 'in', title: 'Hoka opens a store in London' },
    { ...common, externalId: 'unknown', title: 'Hoka shoe buyers guide' },
    { ...common, externalId: 'too-old', title: hokaLaunch, publishedAt: new Date('2026-08-01T10:00:00Z') },
    { ...common, externalId: 'instagram-listening', source: 'instagram', kind: 'post', url: 'https://www.instagram.com/reel/Launch01/?igsh=test',
      content: 'It’s almost time to fly, India! Stay tuned.', engagement: { likes: 2, comments: 0 } },
  ]);
  const account = '123456789';
  await setMeta(`owned-instagram:account:${project.id}`, { accountId: account });
  await setMeta(`owned-instagram:snapshot:${project.id}:${account}`, {
    checkedAt: date.toISOString(), username: 'hoka_ind', followers: 20, mediaCount: 1,
    dailyReach: [], page: null, issues: [], posts: [{
      id: '778899', date: date.toISOString(), title: 'It’s almost time to fly, India! Stay tuned.', format: 'reel', url: 'https://instagram.com/p/Launch01/',
      likes: 12, comments: 0, shares: 3, views: 100,
    }],
  });
  const report = await marketCoverage(project, scope);
  assert.equal(report.articles.length, 5);
  assert.deepEqual(new Map(report.articles.map(({ mention, market }) => [mention.externalId, market])),
    new Map([['joint', 'india'], ['market-entry', 'india'], ['partner', 'india'], ['global', 'global'], ['unknown', 'unclear']]));
  assert.equal(report.partnerArticles, 3);
  assert.equal(report.instagram.length, 1);
  assert.equal(report.instagram[0].owned, true);
  const event = report.events.find(({ title }) => title === 'Hoka’s India market launch with Agilitas');
  assert.equal(event?.items.length, 3);
  assert.deepEqual(event?.sources.find(({ source }) => source === 'instagram')?.interactions,
    { likes: 12, comments: 0, shares: 3, views: 100, measuredItems: 1 });
  assert.equal((await marketCoverage(project, { ...scope, source: 'googlenews' })).instagram.length, 0);
});
