import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-keys-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('a new key clears the old error of its own source only', async () => {
  const { getMeta, setMeta } = await import('@/lib/db');
  const { saveConnectorCredentials } = await import('@/lib/connector-credentials');
  await setMeta('source_status', { newsapi: { ok: false, error: 'rejected' }, rss: { ok: true } });
  await saveConnectorCredentials('newsapi', { NEWSAPI_KEY: '' });
  assert.deepEqual(Object.keys((await getMeta<object>('source_status'))!).sort(), ['newsapi', 'rss']);
  await saveConnectorCredentials('newsapi', { NEWSAPI_KEY: 'fixture-only' });
  assert.deepEqual(Object.keys((await getMeta<object>('source_status'))!), ['rss']);
});
