// Apply the database migrations: `npm run db:migrate`. In a cluster this runs once per release, before the web app and worker start.
import { getDb } from '@/lib/db';
import { migrate, pendingMigrations } from '@/lib/db/migrate';

async function main() {
  process.env.MIGRATIONS = 'manual';
  const db = await getDb();
  const ran = await migrate(db);
  console.log(ran.length ? `Applied migrations ${ran.join(', ')}.` : 'The database is up to date.');
  const left = await pendingMigrations(db);
  if (left.length) throw new Error(`Still pending: ${left.join(', ')}`);
  process.exit(0);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
