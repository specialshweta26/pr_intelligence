import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DDL, type DB } from './index';

// Numbered migrations, each applied once and recorded in schema_migrations, under a lock so two containers
// starting together cannot run them twice. To change the tables, add the next number here; never edit one
// that has run, except migration 1, which is safe to run again and runs again whenever its text changes.

type Migration = { version: number; name: string; statements: string[]; rerunWhenChanged?: boolean };

export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'tables before numbered migrations', statements: DDL, rerunWhenChanged: true },
  { version: 2, name: 'resume points and refresh history', statements: [
  `CREATE TABLE IF NOT EXISTS refresh_runs (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    trigger TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', queued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ, collected_at TIMESTAMPTZ, finished_at TIMESTAMPTZ, inserted INTEGER, analysed INTEGER, error TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS refresh_runs_project_idx ON refresh_runs (project_id, queued_at)`,
  `CREATE TABLE IF NOT EXISTS source_cursors (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, source TEXT NOT NULL, term TEXT NOT NULL,
    last_ok_at TIMESTAMPTZ, last_try_at TIMESTAMPTZ, last_count INTEGER, last_error TEXT,
    PRIMARY KEY (project_id, source, term)
  )`,
  ] },
  { version: 3, name: 'YouTube collection engine', statements: [
    `CREATE TABLE IF NOT EXISTS "youtube_audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" integer,
	"project_id" integer,
	"action" text NOT NULL,
	"detail" text
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_brand_channels" (
	"project_id" integer NOT NULL,
	"channel_id" text NOT NULL,
	"role" text DEFAULT 'creator' NOT NULL,
	"status" text DEFAULT 'suggested' NOT NULL,
	"priority" integer DEFAULT 50 NOT NULL,
	"relevant_videos" integer DEFAULT 0 NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_video_at" timestamp with time zone,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "youtube_brand_channels_project_id_channel_id_pk" PRIMARY KEY("project_id","channel_id")
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_brand_settings" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"priority" integer DEFAULT 50 NOT NULL,
	"exclude_terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"context_terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"region_code" text,
	"relevance_language" text,
	"backfill_days" integer DEFAULT 90 NOT NULL,
	"backfill_paused" boolean DEFAULT false NOT NULL,
	"backfill_started_at" timestamp with time zone,
	"comments" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_brand_videos" (
	"project_id" integer NOT NULL,
	"video_id" text NOT NULL,
	"category" text NOT NULL,
	"relevant" boolean NOT NULL,
	"reason" text NOT NULL,
	"matched_groups" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"matched_terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"review" text DEFAULT 'auto' NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"times_seen" integer DEFAULT 1 NOT NULL,
	"first_window_id" integer,
	CONSTRAINT "youtube_brand_videos_project_id_video_id_pk" PRIMARY KEY("project_id","video_id")
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_channels" (
	"channel_id" text PRIMARY KEY NOT NULL,
	"title" text,
	"handle" text,
	"uploads_playlist" text,
	"thumbnail" text,
	"refreshed_at" timestamp with time zone
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_collection_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer,
	"kind" text NOT NULL,
	"label" text,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_collection_windows" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"group_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"channel_id" text,
	"query" text,
	"priority" integer NOT NULL,
	"day" date NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"order_by" text DEFAULT 'relevance' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"page_token" text,
	"pages" integer DEFAULT 0 NOT NULL,
	"results" integer DEFAULT 0 NOT NULL,
	"new_videos" integer DEFAULT 0 NOT NULL,
	"new_to_brand" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"parent_id" integer,
	"next_try_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_comments" (
	"comment_id" text PRIMARY KEY NOT NULL,
	"video_id" text NOT NULL,
	"parent_id" text,
	"author" text,
	"author_channel_id" text,
	"text" text NOT NULL,
	"likes" integer,
	"replies" integer,
	"published_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_discovery_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"window_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"video_id" text NOT NULL,
	"source" text NOT NULL,
	"new_video" boolean NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_error_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"window_id" integer,
	"endpoint" text NOT NULL,
	"status" integer,
	"reason" text,
	"message" text NOT NULL
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_keyword_groups" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'brand' NOT NULL,
	"terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"exclude_terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"priority" integer DEFAULT 50 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_quota_usage" (
	"day" date NOT NULL,
	"category" text NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "youtube_quota_usage_day_category_pk" PRIMARY KEY("day","category")
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_video_statistics" (
	"video_id" text NOT NULL,
	"day" date NOT NULL,
	"views" double precision,
	"likes" double precision,
	"comments" double precision,
	CONSTRAINT "youtube_video_statistics_video_id_day_pk" PRIMARY KEY("video_id","day")
)`,
    `CREATE TABLE IF NOT EXISTS "youtube_videos" (
	"video_id" text PRIMARY KEY NOT NULL,
	"channel_id" text,
	"channel_title" text,
	"title" text NOT NULL,
	"description" text,
	"tags" jsonb,
	"thumbnail" text,
	"published_at" timestamp with time zone NOT NULL,
	"duration_seconds" integer,
	"live_status" text,
	"language" text,
	"views" double precision,
	"likes" double precision,
	"comments" double precision,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"comments_off" boolean DEFAULT false NOT NULL,
	"comments_read_at" timestamp with time zone,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL
)`,
    `ALTER TABLE "youtube_audit_logs" ADD CONSTRAINT "youtube_audit_logs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE set null ON UPDATE no action`,
    `ALTER TABLE "youtube_brand_channels" ADD CONSTRAINT "youtube_brand_channels_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_brand_settings" ADD CONSTRAINT "youtube_brand_settings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_brand_videos" ADD CONSTRAINT "youtube_brand_videos_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_brand_videos" ADD CONSTRAINT "youtube_brand_videos_video_id_youtube_videos_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "youtube_videos"("video_id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_collection_jobs" ADD CONSTRAINT "youtube_collection_jobs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_collection_windows" ADD CONSTRAINT "youtube_collection_windows_job_id_youtube_collection_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "youtube_collection_jobs"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_collection_windows" ADD CONSTRAINT "youtube_collection_windows_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_comments" ADD CONSTRAINT "youtube_comments_video_id_youtube_videos_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "youtube_videos"("video_id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_discovery_logs" ADD CONSTRAINT "youtube_discovery_logs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_keyword_groups" ADD CONSTRAINT "youtube_keyword_groups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "youtube_video_statistics" ADD CONSTRAINT "youtube_video_statistics_video_id_youtube_videos_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "youtube_videos"("video_id") ON DELETE cascade ON UPDATE no action`,
    `CREATE INDEX IF NOT EXISTS "youtube_audit_at" ON "youtube_audit_logs" USING btree ("at")`,
    `CREATE INDEX IF NOT EXISTS "youtube_brand_videos_seen" ON "youtube_brand_videos" USING btree ("project_id","first_seen_at")`,
    `CREATE INDEX IF NOT EXISTS "youtube_windows_queue" ON "youtube_collection_windows" USING btree ("status","priority","start_at")`,
    `CREATE INDEX IF NOT EXISTS "youtube_windows_day" ON "youtube_collection_windows" USING btree ("project_id","day")`,
    `CREATE INDEX IF NOT EXISTS "youtube_windows_job" ON "youtube_collection_windows" USING btree ("job_id")`,
    `CREATE INDEX IF NOT EXISTS "youtube_comments_video" ON "youtube_comments" USING btree ("video_id","published_at")`,
    `CREATE INDEX IF NOT EXISTS "youtube_discovery_video" ON "youtube_discovery_logs" USING btree ("video_id")`,
    `CREATE INDEX IF NOT EXISTS "youtube_discovery_window" ON "youtube_discovery_logs" USING btree ("window_id")`,
    `CREATE INDEX IF NOT EXISTS "youtube_errors_at" ON "youtube_error_logs" USING btree ("at")`,
    `CREATE INDEX IF NOT EXISTS "youtube_keyword_groups_project" ON "youtube_keyword_groups" USING btree ("project_id")`,
    `CREATE INDEX IF NOT EXISTS "youtube_videos_published" ON "youtube_videos" USING btree ("published_at")`,
    `CREATE INDEX IF NOT EXISTS "youtube_videos_channel" ON "youtube_videos" USING btree ("channel_id")`,
    `CREATE INDEX IF NOT EXISTS "youtube_videos_refreshed" ON "youtube_videos" USING btree ("refreshed_at")`,
  ] },
  { version: 4, name: 'YouTube geography', statements: [
  `ALTER TABLE youtube_brand_settings ADD COLUMN IF NOT EXISTS target_countries JSONB NOT NULL DEFAULT '["IN"]'::jsonb`,
  `ALTER TABLE youtube_brand_settings ADD COLUMN IF NOT EXISTS worldwide TEXT NOT NULL DEFAULT 'daily'`,
  `UPDATE youtube_brand_settings SET target_countries = CASE WHEN region_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(region_code) END`,
  `ALTER TABLE youtube_collection_windows ADD COLUMN IF NOT EXISTS region TEXT`,
  `UPDATE youtube_collection_windows w SET region = coalesce(b.region_code, '') FROM youtube_brand_settings b WHERE b.project_id = w.project_id AND w.channel_id IS NULL AND w.region IS NULL`,
  `ALTER TABLE youtube_channels ADD COLUMN IF NOT EXISTS country TEXT, ADD COLUMN IF NOT EXISTS description TEXT, ADD COLUMN IF NOT EXISTS keywords TEXT,
    ADD COLUMN IF NOT EXISTS default_language TEXT, ADD COLUMN IF NOT EXISTS details_read_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS missing BOOLEAN NOT NULL DEFAULT false`,
  `CREATE INDEX IF NOT EXISTS youtube_channels_details ON youtube_channels (details_read_at)`,
  `ALTER TABLE youtube_videos ADD COLUMN IF NOT EXISTS default_language TEXT, ADD COLUMN IF NOT EXISTS audio_language TEXT, ADD COLUMN IF NOT EXISTS region_allowed JSONB,
    ADD COLUMN IF NOT EXISTS region_blocked JSONB, ADD COLUMN IF NOT EXISTS privacy TEXT, ADD COLUMN IF NOT EXISTS recording_place TEXT, ADD COLUMN IF NOT EXISTS recording_latitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS recording_longitude DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS status_read_at TIMESTAMPTZ`,
  `CREATE TABLE IF NOT EXISTS youtube_channel_geography (
    channel_id TEXT PRIMARY KEY, country TEXT, status TEXT NOT NULL DEFAULT 'UNKNOWN', score DOUBLE PRECISION, level TEXT NOT NULL DEFAULT 'none',
    evidence JSONB NOT NULL DEFAULT '[]'::jsonb, explanation TEXT NOT NULL DEFAULT '', method TEXT NOT NULL DEFAULT 'none', version TEXT NOT NULL,
    manual BOOLEAN NOT NULL DEFAULT false, classified_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS youtube_video_geography (
    video_id TEXT PRIMARY KEY REFERENCES youtube_videos(video_id) ON DELETE CASCADE, country TEXT, status TEXT NOT NULL DEFAULT 'UNKNOWN', score DOUBLE PRECISION, level TEXT NOT NULL DEFAULT 'none',
    evidence JSONB NOT NULL DEFAULT '[]'::jsonb, explanation TEXT NOT NULL DEFAULT '', method TEXT NOT NULL DEFAULT 'none', version TEXT NOT NULL,
    manual BOOLEAN NOT NULL DEFAULT false, classified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    segment TEXT NOT NULL DEFAULT 'unknown', placed TEXT NOT NULL DEFAULT 'unknown:checked', recording_country TEXT, ai JSONB
  )`,
  `CREATE INDEX IF NOT EXISTS youtube_video_geography_segment ON youtube_video_geography (segment)`,
  `CREATE TABLE IF NOT EXISTS youtube_quota_ledger (
    day DATE NOT NULL, endpoint TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 0, window_id INTEGER NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, endpoint, project_id, window_id)
  )`,
  ] },
  { version: 5, name: 'Google Search Console', statements: [
  `CREATE TABLE IF NOT EXISTS search_properties (
    project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, property TEXT NOT NULL UNIQUE, account TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT true,
    brand_terms JSONB NOT NULL DEFAULT '[]'::jsonb, people_terms JSONB NOT NULL DEFAULT '[]'::jsonb, competitor_terms JSONB NOT NULL DEFAULT '[]'::jsonb,
    product_terms JSONB NOT NULL DEFAULT '[]'::jsonb, exclude_terms JSONB NOT NULL DEFAULT '[]'::jsonb, days JSONB NOT NULL DEFAULT '{}'::jsonb,
    first_day DATE, final_day DATE, issue TEXT, read_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS search_days (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, day DATE NOT NULL, dimension TEXT NOT NULL, key TEXT NOT NULL,
    clicks DOUBLE PRECISION NOT NULL, impressions DOUBLE PRECISION NOT NULL, position DOUBLE PRECISION NOT NULL, PRIMARY KEY (project_id, dimension, day, key)
  )`,
  `CREATE TABLE IF NOT EXISTS search_terms (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, query TEXT NOT NULL,
    kind TEXT NOT NULL, segment TEXT NOT NULL, intent TEXT NOT NULL, product TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS search_terms_query ON search_terms (project_id, query)`,
  `CREATE TABLE IF NOT EXISTS search_term_days (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, day DATE NOT NULL, term_id INTEGER NOT NULL REFERENCES search_terms(id) ON DELETE CASCADE,
    clicks DOUBLE PRECISION NOT NULL, impressions DOUBLE PRECISION NOT NULL, position DOUBLE PRECISION NOT NULL, PRIMARY KEY (project_id, day, term_id)
  )`,
  `CREATE INDEX IF NOT EXISTS search_term_days_term ON search_term_days (term_id)`,
  `CREATE TABLE IF NOT EXISTS search_term_pages (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, day DATE NOT NULL, term_id INTEGER NOT NULL REFERENCES search_terms(id) ON DELETE CASCADE, page TEXT NOT NULL,
    clicks DOUBLE PRECISION NOT NULL, impressions DOUBLE PRECISION NOT NULL, position DOUBLE PRECISION NOT NULL, PRIMARY KEY (project_id, day, term_id, page)
  )`,
  `CREATE INDEX IF NOT EXISTS search_term_pages_term ON search_term_pages (term_id)`,
  ] },
  { version: 6, name: 'campaign planner', statements: [
  `CREATE TABLE IF NOT EXISTS campaign_plans (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, goal TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
    proof JSONB NOT NULL DEFAULT '[]'::jsonb, focus JSONB NOT NULL DEFAULT '{}'::jsonb, audience TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '',
    channels TEXT NOT NULL DEFAULT '', budget TEXT NOT NULL DEFAULT '', market TEXT, start_date DATE, end_date DATE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS campaign_plans_project ON campaign_plans (project_id, created_at)`,
  ] },
  { version: 7, name: 'brand guides, campaign content and targets', statements: [
  `ALTER TABLE campaign_plans ADD COLUMN IF NOT EXISTS targets JSONB NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN IF NOT EXISTS learned TEXT NOT NULL DEFAULT ''`,
  `CREATE TABLE IF NOT EXISTS brand_guides (
    project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, about TEXT NOT NULL DEFAULT '', audiences TEXT NOT NULL DEFAULT '', products TEXT NOT NULL DEFAULT '',
    messages TEXT NOT NULL DEFAULT '', visual TEXT NOT NULL DEFAULT '', avoid TEXT NOT NULL DEFAULT '', updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS campaign_content (
    id SERIAL PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES campaign_plans(id) ON DELETE CASCADE, channel TEXT NOT NULL, parts JSONB NOT NULL DEFAULT '{}'::jsonb, day DATE,
    by_ai BOOLEAN NOT NULL DEFAULT false, approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL, approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS campaign_content_plan ON campaign_content (plan_id, created_at)`,
  ] },
  { version: 8, name: 'outreach belongs to a planner campaign', statements: [
  `ALTER TABLE pr_campaigns ALTER COLUMN name DROP NOT NULL, ADD COLUMN IF NOT EXISTS plan_id INTEGER UNIQUE REFERENCES campaign_plans(id) ON DELETE SET NULL`,
  `ALTER TABLE pr_pitches ADD COLUMN IF NOT EXISTS content_id INTEGER REFERENCES campaign_content(id) ON DELETE SET NULL`,
  `INSERT INTO pr_campaigns (project_id, plan_id, created_at) SELECT project_id, id, created_at FROM campaign_plans ON CONFLICT (plan_id) DO NOTHING`,
  ] },
  // To go back: DROP the marketing_* tables, the function marketing_versions_fixed, and the two new columns of campaign_content. Nothing older reads them.
  { version: 9, name: 'marketing workspace', statements: [
  `CREATE TABLE IF NOT EXISTS marketing_settings (
    project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, enabled BOOLEAN NOT NULL DEFAULT false, data_mode TEXT NOT NULL DEFAULT 'sample' CHECK (data_mode IN ('sample', 'live')),
    paused BOOLEAN NOT NULL DEFAULT false, rules JSONB NOT NULL DEFAULT '{}'::jsonb, updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS marketing_members (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
    PRIMARY KEY (project_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS marketing_campaigns (
    plan_id INTEGER PRIMARY KEY REFERENCES campaign_plans(id) ON DELETE CASCADE, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, data_mode TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', version INTEGER NOT NULL DEFAULT 0, brief JSONB NOT NULL, product JSONB NOT NULL, submitted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    submitted_fingerprint TEXT, spent BIGINT, updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS marketing_campaigns_project ON marketing_campaigns (project_id, status)`,
  `CREATE TABLE IF NOT EXISTS marketing_versions (
    id SERIAL PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES marketing_campaigns(plan_id) ON DELETE CASCADE, version INTEGER NOT NULL, snapshot JSONB NOT NULL, evidence JSONB NOT NULL,
    calc_version TEXT NOT NULL, fingerprint TEXT NOT NULL, request_id TEXT, via TEXT NOT NULL DEFAULT 'app', created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (plan_id, version), UNIQUE (plan_id, request_id)
  )`,
  // A saved version never changes. Only the link to a deleted user may be cleared.
  `CREATE OR REPLACE FUNCTION marketing_versions_fixed() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF (NEW.plan_id, NEW.version, NEW.snapshot, NEW.evidence, NEW.calc_version, NEW.fingerprint) IS DISTINCT FROM (OLD.plan_id, OLD.version, OLD.snapshot, OLD.evidence, OLD.calc_version, OLD.fingerprint)
    THEN RAISE EXCEPTION 'A saved campaign version cannot be changed'; END IF; RETURN NEW; END $$`,
  `DROP TRIGGER IF EXISTS marketing_versions_fixed ON marketing_versions`,
  `CREATE TRIGGER marketing_versions_fixed BEFORE UPDATE ON marketing_versions FOR EACH ROW EXECUTE FUNCTION marketing_versions_fixed()`,
  `CREATE TABLE IF NOT EXISTS marketing_approvals (
    id SERIAL PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES marketing_campaigns(plan_id) ON DELETE CASCADE, version INTEGER NOT NULL, fingerprint TEXT NOT NULL, kind TEXT NOT NULL, approved BOOLEAN NOT NULL,
    reason TEXT NOT NULL DEFAULT '', user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS marketing_approvals_plan ON marketing_approvals (plan_id, fingerprint)`,
  `CREATE TABLE IF NOT EXISTS marketing_concepts (
    plan_id INTEGER NOT NULL REFERENCES marketing_campaigns(plan_id) ON DELETE CASCADE, letter TEXT NOT NULL CHECK (letter IN ('A', 'B')), name TEXT NOT NULL DEFAULT '', idea TEXT NOT NULL DEFAULT '',
    image_brief TEXT NOT NULL DEFAULT '', video_brief TEXT NOT NULL DEFAULT '', assets JSONB NOT NULL DEFAULT '[]'::jsonb, by_ai BOOLEAN NOT NULL DEFAULT false,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (plan_id, letter)
  )`,
  `CREATE TABLE IF NOT EXISTS marketing_jobs (
    id SERIAL PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES marketing_campaigns(plan_id) ON DELETE CASCADE, version INTEGER NOT NULL, channel TEXT NOT NULL, day DATE NOT NULL, variant TEXT NOT NULL,
    batch INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'planned', recipients INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
    tries INTEGER NOT NULL DEFAULT 0, provider TEXT NOT NULL DEFAULT 'simulated', provider_ref TEXT, note TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (plan_id, version, channel, day, variant, batch)
  )`,
  `CREATE TABLE IF NOT EXISTS marketing_events (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, plan_id INTEGER NOT NULL REFERENCES marketing_campaigns(plan_id) ON DELETE CASCADE, source TEXT NOT NULL,
    external_id TEXT NOT NULL, kind TEXT NOT NULL, order_ref TEXT, grp TEXT, net BIGINT NOT NULL DEFAULT 0, units INTEGER NOT NULL DEFAULT 0, restocked INTEGER NOT NULL DEFAULT 0,
    at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (project_id, source, external_id)
  )`,
  `CREATE INDEX IF NOT EXISTS marketing_events_plan ON marketing_events (plan_id, kind)`,
  `CREATE TABLE IF NOT EXISTS marketing_audit (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, plan_id INTEGER REFERENCES campaign_plans(id) ON DELETE SET NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    via TEXT NOT NULL DEFAULT 'app', action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS marketing_audit_plan ON marketing_audit (project_id, plan_id, at)`,
  `CREATE TABLE IF NOT EXISTS marketing_tokens (
    id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL, last_used_at TIMESTAMPTZ
  )`,
  `ALTER TABLE campaign_content ADD COLUMN IF NOT EXISTS concept TEXT, ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL`,
  ] },
];

const checksum = (statements: string[]) => createHash('sha256').update(statements.join('\n;\n')).digest('hex').slice(0, 16);

async function applied(db: DB) {
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`));
  const result = await db.execute(sql`SELECT version, checksum FROM schema_migrations`);
  return new Map((result.rows as { version: number; checksum: string }[]).map((row) => [Number(row.version), row.checksum]));
}

const due = (migration: Migration, done: Map<number, string>) =>
  !done.has(migration.version) || (migration.rerunWhenChanged && done.get(migration.version) !== checksum(migration.statements));

/** The migrations this database still needs. */
export async function pendingMigrations(db: DB) {
  const done = await applied(db);
  return MIGRATIONS.filter((migration) => due(migration, done)).map(({ version }) => version);
}

/** Apply what is missing, each migration in its own transaction. */
export async function migrate(db: DB) {
  await applied(db);
  const ran: number[] = [];
  for (const migration of MIGRATIONS) {
    await db.transaction(async (tx) => {
      // Another container may be migrating: wait for it, then look again.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(4821907)`);
      const result = await tx.execute(sql`SELECT checksum FROM schema_migrations WHERE version = ${migration.version}`);
      const done = new Map((result.rows as { checksum: string }[]).map((row) => [migration.version, row.checksum]));
      if (!due(migration, done)) return;
      for (const statement of migration.statements) await tx.execute(sql.raw(statement));
      await tx.execute(sql`INSERT INTO schema_migrations (version, name, checksum) VALUES (${migration.version}, ${migration.name}, ${checksum(migration.statements)})
        ON CONFLICT (version) DO UPDATE SET checksum = excluded.checksum, applied_at = now()`);
      ran.push(migration.version);
    });
  }
  return ran;
}
