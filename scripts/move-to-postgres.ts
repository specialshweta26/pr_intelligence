// Copies the embedded database (.data/pglite) into the empty Postgres database
// named by DATABASE_URL. Stop Agilitas Brand Intelligence first. The embedded files are only copied,
// never changed, so clearing DATABASE_URL returns to them.
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { ensureSchema, type DB } from '../lib/db';

const BATCH = 500;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
type Query = <T>(text: string, values?: unknown[]) => Promise<T[]>;

const columnsOf = (query: Query) => query<{ table: string; columns: string[] }>(`
  select c.table_name as "table", json_agg(c.column_name order by c.column_name) as columns
  from information_schema.columns c
  join information_schema.tables t using (table_schema, table_name)
  where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.is_generated = 'NEVER' group by 1 order by 1`);

/**
 * Row count plus a hash of every value, so both sides can be compared exactly.
 * JSON, because the text form of a row is quoted differently under different locales.
 */
async function fingerprint(query: Query, table: string, columns: string[]) {
  const [row] = await query<{ rows: number; hash: string | null }>(`
    select count(*)::int as rows, md5(string_agg(h, '' order by h collate "C")) as hash
    from (select md5(row_to_json(t)::text) as h from (select ${columns.map(quote).join(', ')} from ${quote(table)}) t) hashed`);
  return row;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL (for example in .env.local) first.');
  const source = path.resolve(process.env.PGLITE_DIR || '.data/pglite');
  if (!existsSync(path.join(source, 'PG_VERSION'))) throw new Error(`No embedded database in ${source}.`);

  const work = mkdtempSync(path.join(tmpdir(), 'agilitas-move-'));
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  let embedded: PGlite | undefined;
  try {
    cpSync(source, path.join(work, 'db'), { recursive: true });
    rmSync(path.join(work, 'db', 'postmaster.pid'), { force: true });
    embedded = new PGlite(path.join(work, 'db'));
    const from: Query = async <T>(text: string, values?: unknown[]) => (await embedded!.query<T>(text, values)).rows;
    const to: Query = async <T>(text: string, values?: unknown[]) => (await pool.query(text, values)).rows as T[];

    const present = new Set((await columnsOf(to)).map(({ table }) => table));
    for (const table of present) {
      const [{ used }] = await to<{ used: boolean }>(`select exists (select 1 from ${quote(table)}) as used`);
      if (used) throw new Error(`The Postgres database already has data (table ${table}). Use an empty database.`);
    }
    await ensureSchema(drizzle(pool) as unknown as DB);

    for (const query of [from, to]) await query(`set time zone 'UTC'`);
    const tables = await columnsOf(from);
    const target = new Map((await columnsOf(to)).map(({ table, columns }) => [table, new Set(columns)]));
    for (const { table, columns } of tables) {
      const missing = target.has(table) ? columns.filter((column) => !target.get(table)!.has(column)) : ['(whole table)'];
      if (missing.length) throw new Error(`Agilitas Brand Intelligence's schema has no place for ${table}: ${missing.join(', ')}.`);
    }

    // Parents before children, so foreign keys hold while copying.
    const links = await from<{ child: string; parent: string }>(`
      select child.relname as child, parent.relname as parent from pg_constraint k
      join pg_class child on child.oid = k.conrelid join pg_class parent on parent.oid = k.confrelid
      where k.contype = 'f' and k.conrelid <> k.confrelid`);
    const ordered: typeof tables = [];
    while (ordered.length < tables.length) {
      const done = new Set(ordered.map(({ table }) => table));
      const ready = tables.filter(({ table }) => !done.has(table)
        && links.every(({ child, parent }) => child !== table || done.has(parent)));
      if (!ready.length) throw new Error('The tables refer to each other in a circle.');
      ordered.push(...ready);
    }

    // One transaction: either everything arrives and matches, or nothing does.
    await to('begin');
    let total = 0;
    for (const { table, columns } of ordered) {
      const list = columns.map(quote).join(', ');
      const before = await fingerprint(from, table, columns);
      for (let offset = 0; offset < before.rows; offset += BATCH) {
        const [{ rows }] = await from<{ rows: string }>(`
          select json_agg(t)::text as rows from (select ${list} from ${quote(table)} order by ctid limit ${BATCH} offset ${offset}) t`);
        await to(`insert into ${quote(table)} (${list}) select ${list} from json_populate_recordset(null::${quote(table)}, $1::json)`, [rows]);
      }
      const after = await fingerprint(to, table, columns);
      if (after.rows !== before.rows || after.hash !== before.hash) throw new Error(`${table} does not match after copying. Nothing was saved.`);
      total += before.rows;
      if (before.rows) console.log(`${table}: ${before.rows} rows match`);
    }
    // New rows continue after the copied ids.
    const serials = await from<{ table: string; column: string; last: string | null }>(`
      select c.relname as "table", a.attname as "column", s.last_value::text as last
      from pg_depend d join pg_class q on q.oid = d.objid and q.relkind = 'S'
      join pg_class c on c.oid = d.refobjid join pg_attribute a on a.attrelid = c.oid and a.attnum = d.refobjsubid
      join pg_sequences s on s.schemaname = 'public' and s.sequencename = q.relname where d.deptype = 'a'`);
    for (const { table, column, last } of serials) {
      if (last) await to('select setval(pg_get_serial_sequence($1, $2), $3::bigint)', [quote(table), column, last]);
    }
    await to('commit');
    console.log(`Done: ${total} rows in ${tables.length} tables copied and checked.`);
  } finally {
    await embedded?.close();
    await pool.end();
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(`Not moved: ${error.message}`); process.exitCode = 1; });
