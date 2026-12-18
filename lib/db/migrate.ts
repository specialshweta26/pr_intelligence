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
