// Copies everything in this computer's database to a deployed copy of the app: `npm run db:copy`.
// Projects, collected data, settings and saved keys go. Accounts and passwords do not: the server keeps its own,
// and its first admin becomes the owner of what is copied.
// Saved keys are locked with SESSION_SECRET, so they are unlocked here and locked again with the server's secret.
// The server is backed up to .data first, and either everything is replaced or nothing is.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import pg from 'pg';
import { decryptConnectorSecret, encryptConnectorSecret } from '../lib/connector-credentials';

const BATCH = 4000;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
/** Accounts stay the server's own, and the migration list describes its tables. */
const KEPT = new Set(['users', 'schema_migrations']);
/** What a running app holds at this moment, which would mislead another one. */
const LIVE = String.raw`^(worker_heartbeat$|pipeline_lock|youtube_slot_)`;
const LOCKED_TABLES = new Set(['meta', 'social_accounts', 'instagram_owned_accounts']);
const LOCKED = /"([A-Za-z0-9+/]{16}:[A-Za-z0-9+/]{22}==:[A-Za-z0-9+/]+={0,2})"/g;

async function* answers() {
  // What is typed is never shown.
  const input = createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal: Boolean(process.stdin.isTTY) });
  input.on('SIGINT', () => process.exit(130));
  for await (const line of input) yield line.trim();
}

const tablesOf = async (client: pg.Client) => (await client.query<{ table: string; columns: string[] }>(`
  select c.table_name as "table", json_agg(c.column_name order by c.column_name) as columns
  from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
  where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.is_generated = 'NEVER' group by 1 order by 1`)).rows;
const projectsOf = async (client: pg.Client) => (await client.query<{ name: string; items: number }>(`
  select p.name, (select count(*)::int from mentions m where m.project_id = p.id) as items from projects p order by p.id`)).rows;
const versionsOf = async (client: pg.Client) => JSON.stringify((await client.query('select version from schema_migrations')).rows.map((row) => Number(row.version)).sort((x, y) => x - y));

async function main() {
  const from = process.env.DATABASE_URL;
  if (!from) throw new Error('DATABASE_URL is not set in .env.local.');
  const typed = answers();
  const ask = async (question: string) => { process.stdout.write(`${question}\n> `); const { value } = await typed.next(); process.stdout.write('\n'); return value || ''; };
  const to = await ask('Paste the server’s DATABASE_URL and press Enter (it stays hidden):');
  const secret = await ask('Paste the server’s SESSION_SECRET and press Enter (it stays hidden):');
  if (!/^postgres(ql)?:\/\//.test(to)) throw new Error('That is not a postgres:// address.');
  if (secret.length < 16) throw new Error('That SESSION_SECRET is too short.');
  const [a, b] = [new URL(from), new URL(to)];
  if (a.host === b.host && a.pathname === b.pathname) throw new Error('Both addresses are the same database.');

  const source = new pg.Client({ connectionString: from });
  const target = new pg.Client({ connectionString: to });
  // A dropped connection fails the running query. Without this it would also end the program with a raw error.
  for (const client of [source, target]) client.on('error', () => {});
  try {
    await source.connect();
    await target.connect();
    for (const client of [source, target]) await client.query(`set time zone 'UTC'`);
    if (await versionsOf(source) !== await versionsOf(target)) throw new Error('The two databases are at different versions. Deploy the same code first.');
    const theirs = new Map((await tablesOf(target)).map(({ table, columns }) => [table, new Set(columns)]));
    // An older database can hold columns the app stopped using. A new server never had them.
    const unused: string[] = [];
    const tables = (await tablesOf(source)).filter(({ table }) => !KEPT.has(table)).map(({ table, columns }) => {
      const there = theirs.get(table);
      if (!there) throw new Error(`The server has no table ${table}.`);
      const unknown = [...there].filter((column) => !columns.includes(column));
      if (unknown.length) throw new Error(`The server's table ${table} has columns this computer does not: ${unknown.join(', ')}.`);
      unused.push(...columns.filter((column) => !there.has(column)).map((column) => `${table}.${column}`));
      return { table, columns: columns.filter((column) => there.has(column)) };
    });
    const extra = [...theirs.keys()].filter((table) => !KEPT.has(table) && !tables.some((own) => own.table === table));
    if (extra.length) throw new Error(`The server has tables this computer does not: ${extra.join(', ')}.`);
    const { rows: [owner] } = await target.query<{ id: number }>(`select id from users where role = 'admin' order by id limit 1`);
    if (!owner) throw new Error('The server has no admin yet. Open it and sign in once first.');

    const show = (list: { name: string; items: number }[]) => list.map(({ name, items }) => `  ${name} (${items.toLocaleString('en-IN')} items)`).join('\n') || '  none';
    console.log(`Copied from this computer:\n${show(await projectsOf(source))}\n\nREPLACED on ${b.hostname}${b.pathname}:\n${show(await projectsOf(target))}\n\nThe server keeps its accounts and passwords. All other data there is replaced.${unused.length ? `\nLeft out, because the app no longer uses them: ${unused.join(', ')}.` : ''}`);
    if ((await ask('Type REPLACE to go on, or anything else to stop:')) !== 'REPLACE') { console.log('Stopped. Nothing was changed.'); return; }

    mkdirSync('.data', { recursive: true });
    const backup = `.data/server-before-copy-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`;
    // The password goes through the environment, so the process list does not show it.
    execFileSync('pg_dump', ['--format=custom', '--no-owner', '--schema=public', `--file=${backup}`], { stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, PGHOST: b.hostname, PGPORT: b.port || '5432', PGDATABASE: decodeURIComponent(b.pathname.slice(1)), PGUSER: decodeURIComponent(b.username), PGPASSWORD: decodeURIComponent(b.password), PGSSLMODE: b.searchParams.get('sslmode') ?? 'prefer' } });
    chmodSync(backup, 0o600);
    console.log(`The server’s data was saved to ${backup}.`);

    const mine = process.env.SESSION_SECRET;
    const relock = (blob: string) => {
      let plain: string;
      try { plain = decryptConnectorSecret(blob); } catch { return null; }
      process.env.SESSION_SECRET = secret;
      try { return encryptConnectorSecret(plain); } finally { if (mine === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = mine; }
    };

    const people = new Set((await source.query<{ key: string }>(`
      select k.conrelid::regclass::text || '.' || a.attname as key from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
      where k.contype = 'f' and k.confrelid = 'users'::regclass`)).rows.map(({ key }) => key.replaceAll('"', ''))).add('projects.owner_id');
    // One reading of this computer's data, however long it takes, while the app may still be running.
    await source.query('begin isolation level repeatable read read only');
    let [total, locked, unreadable] = [0, 0, 0];
    const sizes = new Map<string, number>();
    // Everything is uploaded beside the real tables first, so the server stands still only for the final swap.
    for (const [i, { table, columns }] of tables.entries()) {
      const list = columns.map(quote).join(', ');
      const picked = columns.map((column) => people.has(`${table}.${column}`) ? `case when ${quote(column)} is null then null else ${Number(owner.id)} end as ${quote(column)}` : quote(column)).join(', ');
      await target.query(`create temp table ${quote(`copy_${i}`)} (like public.${quote(table)})`);
      await source.query(`declare rows_out no scroll cursor for select row_to_json(t)::text as row from (select ${picked} from public.${quote(table)}${table === 'meta' ? ` where key !~ '${LIVE}'` : ''}) t`);
      let count = 0;
      for (;;) {
        const { rows } = await source.query<{ row: string }>(`fetch ${BATCH} from rows_out`);
        if (!rows.length) break;
        let text = `[${rows.map(({ row }) => row).join(',')}]`;
        if (LOCKED_TABLES.has(table)) text = text.replace(LOCKED, (whole, blob: string) => { const fresh = relock(blob); if (fresh) locked++; else unreadable++; return fresh ? `"${fresh}"` : whole; });
        await target.query(`insert into ${quote(`copy_${i}`)} (${list}) select ${list} from json_populate_recordset(null::public.${quote(table)}, $1::json)`, [text]);
        count += rows.length;
      }
      await source.query('close rows_out');
      sizes.set(table, count);
      total += count;
      if (count >= 5000) console.log(`${table}: ${count.toLocaleString('en-IN')} rows uploaded`);
    }
    await source.query('commit');

    // Parents before children, so the links between tables hold.
    const { rows: links } = await target.query<{ child: string; parent: string }>(`
      select child.relname as child, parent.relname as parent from pg_constraint k join pg_class child on child.oid = k.conrelid join pg_class parent on parent.oid = k.confrelid
      where k.contype = 'f' and k.conrelid <> k.confrelid`);
    const order: number[] = [];
    while (order.length < tables.length) {
      const waiting = new Set(tables.flatMap(({ table }, i) => order.includes(i) ? [] : [table]));
      const ready = tables.flatMap(({ table }, i) => waiting.has(table) && links.every(({ child, parent }) => child !== table || !waiting.has(parent)) ? [i] : []);
      if (!ready.length) throw new Error('The tables refer to each other in a circle.');
      order.push(...ready);
    }
    await target.query('begin');
    await target.query(`set local lock_timeout = '60s'`);
    await target.query(`truncate ${tables.map(({ table }) => `public.${quote(table)}`).join(', ')}`);
    for (const i of order) {
      const { table, columns } = tables[i];
      const list = columns.map(quote).join(', ');
      const { rowCount } = await target.query(`insert into public.${quote(table)} (${list}) select ${list} from ${quote(`copy_${i}`)}`);
      if (rowCount !== sizes.get(table)) throw new Error(`${table} did not arrive whole.`);
      // New rows continue after the copied ids.
      for (const column of columns) {
        const { rows: [{ name }] } = await target.query<{ name: string | null }>('select pg_get_serial_sequence($1, $2) as name', [`public.${quote(table)}`, column]);
        if (name) await target.query(`select setval($1, coalesce((select max(${quote(column)}) from public.${quote(table)}), 0) + 1, false)`, [name]);
      }
    }
    await target.query('commit');
    console.log(`\nDone. ${total.toLocaleString('en-IN')} rows in ${tables.length} tables copied, and ${locked} locked ${locked === 1 ? 'entry' : 'entries'} of saved keys locked again for the server.`);
    if (unreadable) console.log(`${unreadable} could not be unlocked on this computer either. Add those keys again on the server.`);
  } finally {
    await Promise.allSettled([source.end(), target.end()]);
  }
}

main().then(() => process.exit(0), (error) => { console.error(`\nNot copied: ${error instanceof Error ? error.message : error}`); process.exit(1); });
