import { sql } from 'drizzle-orm';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import { createHash } from 'node:crypto';
import { placedExpression } from '@/lib/markets';
import * as schema from './schema';

// One type for both drivers: drizzle's query API is identical, only the
// transport changes (a Postgres server when DATABASE_URL is set, else PGlite).
export type DB = PgliteDatabase<typeof schema>;

const g = globalThis as unknown as { __socialAgilitasDb?: Promise<DB> };

export function getDb(): Promise<DB> {
  if (!g.__socialAgilitasDb) {
    g.__socialAgilitasDb = init().catch((e) => {
      // Non lasciare in cache una promise fallita: il prossimo tentativo riparte da zero.
      g.__socialAgilitasDb = undefined;
      throw e;
    });
  }
  return g.__socialAgilitasDb;
}

async function init(): Promise<DB> {
  let db: DB;
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    // count(*) is a bigint: return it as a number, as PGlite does.
    pg.types.setTypeParser(pg.types.builtins.INT8, Number);
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 10_000 });
    // Without a listener, a dropped idle connection (server restart) would end the process.
    pool.on('error', (error) => console.error('Postgres connection lost:', error.message));
    db = drizzle(pool, { schema }) as unknown as DB;
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const { mkdirSync } = await import('node:fs');
    const dir = process.env.PGLITE_DIR || '.data/pglite';
    mkdirSync(dir, { recursive: true });
    const client = new PGlite(dir);
    db = drizzle(client, { schema }) as unknown as DB;
  }
  await ensureSchema(db);
  if (process.env.DEMO_MODE === '1') {
    const { seedDemo } = await import('./demo-seed');
    await seedDemo(db);
  } else {
    if (!process.env.AGILITAS_ORGANIZATION_NAME?.trim()) await seed(db);
    await seedUsers(db);
  }
  return db;
}

const placedVersion = createHash('sha256').update(placedExpression).digest('hex').slice(0, 16);

/** The tables as they were built before numbered migrations: migration 1. Every statement can run again safely. */
export const DDL = [
  `CREATE TABLE IF NOT EXISTS projects (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    keywords JSONB NOT NULL DEFAULT '[]',
    languages JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS benchmark_entities (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    keywords JSONB NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE IF NOT EXISTS mentions (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    url TEXT,
    title TEXT,
    content TEXT NOT NULL DEFAULT '',
    author TEXT,
    author_handle TEXT,
    community TEXT,
    published_at TIMESTAMPTZ NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    language TEXT,
    engagement JSONB,
    engagement_score REAL NOT NULL DEFAULT 0,
    reach INTEGER,
    sentiment TEXT,
    sentiment_score REAL,
    topics JSONB,
    entities JSONB,
    quality JSONB,
    analyzed_at TIMESTAMPTZ,
    story_id INTEGER,
    UNIQUE (project_id, source, external_id)
  )`,
  // Migrazioni additive per database esistenti
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS all_terms JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS exclude_terms JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS countries JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS telegram_channels JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS brand_voice TEXT`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS semantic_context TEXT`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS rss_feeds JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'listening'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS talkwalker_project TEXT`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS talkwalker_topics JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS key_messages JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS relevance INTEGER`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS relevance_reason TEXT`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS translations JSONB`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS emotion TEXT`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'post'`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS article_text TEXT`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS article_at TIMESTAMPTZ`,
  // Le mention già in archivio sono nate senza "kind": si assegna dalla fonte,
  // una volta sola (le successive nascono già classificate dall'ingest).
  `UPDATE mentions SET kind = 'article'
     WHERE kind = 'post' AND source IN ('googlenews','gdelt','newsapi','rss','upload')`,
  // Coda di estrazione: gli articoli senza testo ancora da tentare.
  `CREATE INDEX IF NOT EXISTS mentions_article_todo ON mentions (project_id)
     WHERE kind = 'article' AND article_at IS NULL`,
  `ALTER TABLE benchmark_entities ADD COLUMN IF NOT EXISTS is_own_brand INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    ai_enabled INTEGER NOT NULL DEFAULT 0,
    must_change_password INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_id INTEGER`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private'`,
  `CREATE TABLE IF NOT EXISTS trends (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    n24 INTEGER NOT NULL,
    baseline REAL NOT NULL,
    score REAL NOT NULL,
    explanation TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS narratives (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    stance TEXT,
    coordinated INTEGER NOT NULL DEFAULT 0,
    accounts JSONB NOT NULL DEFAULT '[]',
    mention_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE narratives ADD COLUMN IF NOT EXISTS mention_ids JSONB NOT NULL DEFAULT '[]'`,
  `CREATE TABLE IF NOT EXISTS influencer_profiles (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    author TEXT NOT NULL,
    source TEXT NOT NULL,
    profile_md TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS content_ideas (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    content_md TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS share_links (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS timeline_events (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    event_date DATE NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    importance INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS mentions_proj_pub ON mentions (project_id, published_at DESC)`,
  `CREATE INDEX IF NOT EXISTS mentions_pending ON mentions (project_id) WHERE analyzed_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS stories (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    summary TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS alerts (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'media',
    message TEXT NOT NULL,
    data JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS briefs (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    brief_date DATE NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, brief_date)
  )`,
  `CREATE TABLE IF NOT EXISTS api_usage (
    id SERIAL PRIMARY KEY,
    ts TIMESTAMPTZ NOT NULL DEFAULT now(),
    model TEXT NOT NULL,
    purpose TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value JSONB
  )`,
  `CREATE TABLE IF NOT EXISTS review_sources (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    identifier TEXT NOT NULL,
    label TEXT NOT NULL,
    country TEXT,
    last_fetched_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_id INTEGER NOT NULL REFERENCES review_sources(id) ON DELETE CASCADE,
    external_id TEXT NOT NULL,
    rating INTEGER NOT NULL,
    title TEXT,
    content TEXT NOT NULL DEFAULT '',
    author TEXT,
    url TEXT,
    published_at TIMESTAMPTZ NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source_id, external_id)
  )`,
  `CREATE INDEX IF NOT EXISTS reviews_proj_pub ON reviews (project_id, published_at DESC)`,
  `CREATE TABLE IF NOT EXISTS sport_sources (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    competition TEXT NOT NULL,
    team_id TEXT NOT NULL,
    team_name TEXT NOT NULL,
    ticker TEXT,
    last_fetched_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS sport_matches (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_id INTEGER NOT NULL REFERENCES sport_sources(id) ON DELETE CASCADE,
    external_id TEXT NOT NULL,
    competition TEXT NOT NULL,
    home_team TEXT NOT NULL,
    away_team TEXT NOT NULL,
    home_score INTEGER,
    away_score INTEGER,
    status TEXT NOT NULL,
    utc_date TIMESTAMPTZ NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source_id, external_id)
  )`,
  `CREATE INDEX IF NOT EXISTS sport_matches_proj_date ON sport_matches (project_id, utc_date DESC)`,
  `CREATE TABLE IF NOT EXISTS stock_prices (
    id SERIAL PRIMARY KEY,
    ticker TEXT NOT NULL,
    date DATE NOT NULL,
    close REAL NOT NULL,
    change_pct REAL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (ticker, date)
  )`,
  `CREATE TABLE IF NOT EXISTS search_interest (
    id SERIAL PRIMARY KEY,
    entity_id INTEGER NOT NULL REFERENCES benchmark_entities(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    value INTEGER NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (entity_id, date)
  )`,
  `CREATE TABLE IF NOT EXISTS wiki_pages (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    last_fetched_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS wiki_edits (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    page_id INTEGER NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
    rev_id INTEGER NOT NULL,
    "user" TEXT NOT NULL,
    is_anon INTEGER NOT NULL DEFAULT 0,
    is_minor INTEGER NOT NULL DEFAULT 0,
    comment TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL,
    size_diff INTEGER,
    tags JSONB NOT NULL DEFAULT '[]',
    "timestamp" TIMESTAMPTZ NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (page_id, rev_id)
  )`,
  `CREATE INDEX IF NOT EXISTS wiki_edits_page_ts ON wiki_edits (page_id, "timestamp" DESC)`,
  `CREATE TABLE IF NOT EXISTS import_files (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    row_count INTEGER NOT NULL DEFAULT 0,
    columns JSONB NOT NULL DEFAULT '[]',
    profiles JSONB NOT NULL DEFAULT '[]',
    proposal JSONB,
    mapping JSONB NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'uploaded',
    report JSONB,
    raw_purged INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    imported_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS import_rows (
    id SERIAL PRIMARY KEY,
    file_id INTEGER NOT NULL REFERENCES import_files(id) ON DELETE CASCADE,
    row_index INTEGER NOT NULL,
    data JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS import_rows_file ON import_rows (file_id, row_index)`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS used_ai INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS issues JSONB`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS sheet_name TEXT`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'mentions'`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS metric_map JSONB`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS extras JSONB NOT NULL DEFAULT '{}'`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS archetype TEXT`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS people INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS custom JSONB`,
  `CREATE TABLE IF NOT EXISTS metric_points (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    import_file_id INTEGER,
    entity TEXT NOT NULL,
    metric TEXT NOT NULL,
    date TIMESTAMPTZ NOT NULL,
    value REAL NOT NULL,
    dims JSONB NOT NULL DEFAULT '{}'
  )`,
  `CREATE INDEX IF NOT EXISTS metric_points_proj ON metric_points (project_id, metric, date)`,
  `CREATE INDEX IF NOT EXISTS metric_points_file ON metric_points (import_file_id)`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS import_file_id INTEGER`,
  `CREATE INDEX IF NOT EXISTS mentions_import_file ON mentions (import_file_id)`,
  `CREATE TABLE IF NOT EXISTS custom_reports (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    days INTEGER NOT NULL DEFAULT 30,
    pages JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS custom_reports_project ON custom_reports (project_id)`,
  `CREATE TABLE IF NOT EXISTS periodic_reports (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    cadence TEXT NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    pages JSONB NOT NULL DEFAULT '[]',
    provenance JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS periodic_reports_project ON periodic_reports (project_id, cadence, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS studio_charts (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    spec JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS studio_charts_project ON studio_charts (project_id)`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS country TEXT`,
  `CREATE INDEX IF NOT EXISTS mentions_country ON mentions (project_id, country)`,
  `ALTER TABLE studio_charts ADD COLUMN IF NOT EXISTS comment TEXT`,
  `ALTER TABLE studio_charts ADD COLUMN IF NOT EXISTS comment_at TIMESTAMPTZ`,
  `ALTER TABLE studio_charts ADD COLUMN IF NOT EXISTS comment_for TEXT`,
  `ALTER TABLE import_files ADD COLUMN IF NOT EXISTS constants JSONB NOT NULL DEFAULT '{}'`,
  `ALTER TABLE periodic_reports ADD COLUMN IF NOT EXISTS pov JSONB`,
  // Verifiche dei fact-checker e studi clinici: fatti con una data e una
  // fonte, non menzioni da interpretare (lib/factcheck, lib/trials).
  `CREATE TABLE IF NOT EXISTS fact_checks (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    claim_key TEXT NOT NULL,
    claim TEXT NOT NULL,
    claimant TEXT,
    claim_date TIMESTAMPTZ,
    reviews JSONB NOT NULL DEFAULT '[]',
    verdict TEXT NOT NULL,
    language TEXT,
    query TEXT NOT NULL,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    circulation JSONB,
    UNIQUE (project_id, claim_key)
  )`,
  `CREATE INDEX IF NOT EXISTS fact_checks_project ON fact_checks (project_id, verdict)`,
  `CREATE TABLE IF NOT EXISTS clinical_trials (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    nct_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    phases JSONB NOT NULL DEFAULT '[]',
    study_type TEXT,
    sponsor TEXT,
    sponsor_class TEXT,
    conditions JSONB NOT NULL DEFAULT '[]',
    interventions JSONB NOT NULL DEFAULT '[]',
    enrollment INTEGER,
    start_date TEXT,
    completion_date TEXT,
    first_posted TEXT,
    last_update TEXT,
    has_results INTEGER NOT NULL DEFAULT 0,
    countries JSONB NOT NULL DEFAULT '[]',
    query TEXT NOT NULL,
    news JSONB,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, nct_id)
  )`,
  `CREATE INDEX IF NOT EXISTS clinical_trials_project ON clinical_trials (project_id, status)`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS evidence_terms JSONB NOT NULL DEFAULT '[]'`,
  // Il piano d'ascolto e le query che hanno trovato ogni menzione.
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS query_plan JSONB`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS query_ids JSONB NOT NULL DEFAULT '[]'`,
  `CREATE INDEX IF NOT EXISTS mentions_query_ids ON mentions USING gin (query_ids)`,
  `CREATE TABLE IF NOT EXISTS media_lists (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS media_lists_project_name ON media_lists (project_id, lower(name))`,
  `CREATE TABLE IF NOT EXISTS media_list_contacts (
    id SERIAL PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES media_lists(id) ON DELETE CASCADE,
    identity TEXT NOT NULL, name TEXT NOT NULL, outlet TEXT NOT NULL, beat TEXT NOT NULL,
    email TEXT, evidence_url TEXT, notes TEXT, UNIQUE (list_id, identity)
  )`,
  `CREATE TABLE IF NOT EXISTS pr_campaigns (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL, objective TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS pr_campaigns_project_name ON pr_campaigns (project_id, lower(name))`,
  `CREATE TABLE IF NOT EXISTS pr_pitches (
    id SERIAL PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES pr_campaigns(id) ON DELETE CASCADE,
    recipient TEXT NOT NULL, subject TEXT NOT NULL, status TEXT NOT NULL, activity_date DATE NOT NULL,
    notes TEXT, logged_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS pr_pitches_campaign ON pr_pitches (campaign_id, activity_date)`,
  `CREATE TABLE IF NOT EXISTS pr_placements (
    id SERIAL PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES pr_campaigns(id) ON DELETE CASCADE,
    pitch_id INTEGER REFERENCES pr_pitches(id) ON DELETE SET NULL, coverage_key TEXT NOT NULL,
    article_id INTEGER, event_title TEXT NOT NULL, title TEXT NOT NULL, outlet TEXT NOT NULL,
    url TEXT, lead TEXT, published_at TIMESTAMPTZ NOT NULL, confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    confirmed_by INTEGER REFERENCES users(id) ON DELETE SET NULL, UNIQUE (campaign_id, coverage_key)
  )`,
  `CREATE TABLE IF NOT EXISTS coverage_reviews (
    mention_id INTEGER PRIMARY KEY REFERENCES mentions(id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('pending', 'included', 'excluded')),
    prominence TEXT CHECK (prominence IN ('headline', 'substantial', 'passing')),
    classification TEXT CHECK (classification IN ('editorial', 'release')),
    priority INTEGER NOT NULL DEFAULT 0 CHECK (priority IN (0, 1)), notes TEXT,
    reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL, reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS mentions_article_collected_idx ON mentions (project_id, fetched_at) WHERE kind = 'article'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS instagram_hashtags JSONB`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS instagram_format TEXT`,
  `CREATE TABLE IF NOT EXISTS instagram_audience_items (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL, item_key TEXT NOT NULL, source TEXT NOT NULL,
    mentioned BOOLEAN NOT NULL DEFAULT FALSE, media_id TEXT, format TEXT NOT NULL,
    published_at TIMESTAMPTZ NOT NULL, sentiment TEXT NOT NULL, topics JSONB NOT NULL,
    PRIMARY KEY (project_id, account_id, item_key)
  )`,
  `ALTER TABLE instagram_audience_items ADD COLUMN IF NOT EXISTS body TEXT`,
  `CREATE INDEX IF NOT EXISTS instagram_audience_period ON instagram_audience_items (project_id, account_id, published_at)`,
  `CREATE TABLE IF NOT EXISTS instagram_owned_accounts (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL, username TEXT, added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, account_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS instagram_owned_account_assignment ON instagram_owned_accounts (account_id)`,
  `ALTER TABLE instagram_owned_accounts ADD COLUMN IF NOT EXISTS credential TEXT`,
  `CREATE TABLE IF NOT EXISTS social_accounts (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('facebook', 'linkedin', 'x')),
    identifier TEXT NOT NULL, label TEXT, credential TEXT, shared_credential BOOLEAN NOT NULL DEFAULT false,
    checked_at TIMESTAMPTZ, refreshed_at TIMESTAMPTZ, issue TEXT, followers INTEGER, provider_id TEXT,
    posts JSONB NOT NULL DEFAULT '{}'::jsonb,
    UNIQUE (project_id, platform, identifier)
  )`,
  `ALTER TABLE timeline_events ADD COLUMN IF NOT EXISTS kind TEXT`,
  `ALTER TABLE timeline_events ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL`,
  `CREATE TABLE IF NOT EXISTS metric_history (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    entity TEXT NOT NULL CHECK (entity IN ('account', 'account_post', 'mention')),
    entity_key TEXT NOT NULL, metric TEXT NOT NULL, day DATE NOT NULL,
    value DOUBLE PRECISION NOT NULL, source TEXT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (project_id, entity, entity_key, metric, day)
  )`,
  `ALTER TABLE instagram_audience_items ADD COLUMN IF NOT EXISTS author TEXT`,
  `ALTER TABLE instagram_audience_items ADD COLUMN IF NOT EXISTS details JSONB`,
  `CREATE TABLE IF NOT EXISTS instagram_days (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL, day DATE NOT NULL, metrics JSONB NOT NULL, recorded_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (project_id, account_id, day)
  )`,
  `CREATE TABLE IF NOT EXISTS instagram_profiles (
    username TEXT PRIMARY KEY, followers INTEGER, following INTEGER, posts INTEGER, checked_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS instagram_stories (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL, story_id TEXT NOT NULL, published_at TIMESTAMPTZ NOT NULL, media_type TEXT NOT NULL,
    caption TEXT, url TEXT, metrics JSONB NOT NULL, checked_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (project_id, account_id, story_id)
  )`,
  `CREATE TABLE IF NOT EXISTS ad_accounts (
    account_id TEXT PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    handle TEXT NOT NULL, name TEXT NOT NULL, currency TEXT NOT NULL, timezone TEXT NOT NULL,
    days JSONB NOT NULL DEFAULT '{}'::jsonb, issue TEXT, checked_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS ads (
    ad_id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES ad_accounts(account_id) ON DELETE CASCADE,
    name TEXT NOT NULL, campaign_id TEXT NOT NULL, campaign TEXT NOT NULL, adset TEXT NOT NULL,
    status TEXT, created_at TIMESTAMPTZ, url TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS ads_account ON ads (account_id)`,
  `CREATE TABLE IF NOT EXISTS ad_days (
    ad_id TEXT NOT NULL REFERENCES ads(ad_id) ON DELETE CASCADE, day DATE NOT NULL, platform TEXT NOT NULL,
    spend DOUBLE PRECISION NOT NULL, impressions DOUBLE PRECISION NOT NULL, clicks DOUBLE PRECISION NOT NULL,
    purchases DOUBLE PRECISION NOT NULL, value DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (ad_id, day, platform)
  )`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS market_mode TEXT NOT NULL DEFAULT 'all'`,
  `ALTER TABLE mentions ADD COLUMN IF NOT EXISTS market_override TEXT CHECK (market_override IN ('in', 'other', 'unknown'))`,
  // Rebuilt only when the rules in lib/markets change. The comment says which rules the column holds.
  `DO $do$ BEGIN
    IF coalesce(col_description('mentions'::regclass, (SELECT attnum FROM pg_attribute
      WHERE attrelid = 'mentions'::regclass AND attname = 'placed' AND NOT attisdropped)), '') <> '${placedVersion}' THEN
      ALTER TABLE mentions DROP COLUMN IF EXISTS placed;
      ALTER TABLE mentions ADD COLUMN placed TEXT GENERATED ALWAYS AS (${placedExpression}) STORED;
      COMMENT ON COLUMN mentions.placed IS '${placedVersion}';
    END IF;
  END $do$`,
  `CREATE TABLE IF NOT EXISTS outlets (
    key TEXT PRIMARY KEY, name TEXT NOT NULL, tier INTEGER CHECK (tier IN (1, 2, 3)), category TEXT,
    audience INTEGER, audience_source TEXT,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE outlets ADD COLUMN IF NOT EXISTS pages_per_visit REAL`,
  `ALTER TABLE outlets ADD COLUMN IF NOT EXISTS india_share REAL`,
  `ALTER TABLE outlets ADD COLUMN IF NOT EXISTS bounce_rate REAL`,
  `ALTER TABLE outlets ADD COLUMN IF NOT EXISTS visit_duration INTEGER`,
  `ALTER TABLE outlets ADD COLUMN IF NOT EXISTS unique_visitors INTEGER`,
  `ALTER TABLE outlets ADD COLUMN IF NOT EXISTS domain TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS outlets_domain ON outlets (domain) WHERE domain IS NOT NULL`,
];

/** Bring the tables up to date. In a cluster (MIGRATIONS=versioned) a separate step runs the migrations and the app only checks them. */
export async function ensureSchema(db: DB) {
  const { migrate, pendingMigrations } = await import('./migrate');
  if (process.env.MIGRATIONS !== 'versioned') return void await migrate(db);
  const pending = await pendingMigrations(db);
  if (pending.length) throw new Error(`The database needs migrations ${pending.join(', ')}: run npm run db:migrate first.`);
}

// Demo project on first run: the user edits it from Settings.
async function seed(db: DB) {
  const existing = await db.select({ id: schema.projects.id }).from(schema.projects).limit(1);
  if (existing.length > 0) return;
  const [proj] = await db.insert(schema.projects).values({
    name: 'Artificial Intelligence',
    keywords: ['artificial intelligence', 'generative AI'],
    languages: ['en'],
  }).returning();
  await db.insert(schema.benchmarkEntities).values([
    { projectId: proj.id, name: 'OpenAI', keywords: ['OpenAI', 'ChatGPT', 'GPT-5'] },
    { projectId: proj.id, name: 'Anthropic', keywords: ['Anthropic', 'Claude'] },
    { projectId: proj.id, name: 'Google', keywords: ['Gemini', 'Google DeepMind', 'DeepMind'] },
    { projectId: proj.id, name: 'Meta', keywords: ['Meta AI', 'Llama'] },
  ]);
}

// Amministratore iniziale, creato al primo avvio se il database è vuoto.
// Configuralo con le variabili d'ambiente ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME.
// Se non le imposti, viene creato un admin di default con password nota: in quel
// caso l'app OBBLIGA a cambiarla al primo accesso. Nuovi membri si aggiungono
// dalla UI (Impostazioni → Team), non serve toccare il codice.
function seedAdmin() {
  const email = (process.env.ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'changeme';
  const name = process.env.ADMIN_NAME || 'Admin';
  // Password di default (nessuna ADMIN_PASSWORD impostata) => forza il cambio.
  const mustChange = process.env.ADMIN_PASSWORD ? 0 : 1;
  return { name, email, password, mustChange };
}

async function seedUsers(db: DB) {
  const existing = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
  if (existing.length > 0) return;

  const { hashPassword } = await import('@/lib/password');
  const a = seedAdmin();
  const [admin] = await db.insert(schema.users).values({
    name: a.name, email: a.email, role: 'admin',
    aiEnabled: 1, mustChangePassword: a.mustChange,
    passwordHash: hashPassword(a.password),
  }).returning();

  // I progetti già esistenti (creati prima del multi-utente) vanno all'admin
  if (admin) {
    await db.execute(sql`UPDATE projects SET owner_id = ${admin.id} WHERE owner_id IS NULL`);
  }
}

export async function getMeta<T>(key: string): Promise<T | null> {
  const db = await getDb();
  const rows = await db.select().from(schema.meta).where(sql`${schema.meta.key} = ${key}`);
  return rows.length ? (rows[0].value as T) : null;
}

/** Strings inside a stored value made safe for Postgres JSON: a lone half of an emoji or a null character makes the whole save fail. */
function storable(value: unknown): unknown {
  if (typeof value === 'string') return value.toWellFormed().replace(/\u0000/g, '');
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, storable(entry)]));
  }
  return value;
}

export async function setMeta(key: string, raw: unknown) {
  const db = await getDb();
  const value = storable(raw);
  await db.insert(schema.meta).values({ key, value })
    .onConflictDoUpdate({ target: schema.meta.key, set: { value } });
}
