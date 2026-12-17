import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-mcp-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('an assistant gets PR and social answers, and never private messages or false growth', async () => {
  const { getDb } = await import('../lib/db');
  const { instagramAudienceItems, instagramOwnedAccounts, mentions, projects } = await import('../lib/db/schema');
  const { createAgilitasMcpServer, MCP_TOOLS } = await import('../lib/mcp');
  const db = await getDb();
  const [hoka] = await db.insert(projects).values({ name: 'Hoka PR Intelligence' }).returning();
  const [lotto] = await db.insert(projects).values({ name: 'Lotto India' }).returning();
  const now = new Date(Date.now() - 60_000);
  const item = (externalId: string, kind: 'article' | 'post', sentiment: string, publishedAt = now) => ({ projectId: hoka.id, source: kind === 'article' ? 'newsapi' : 'reddit', kind, externalId, sentiment, publishedAt,
    title: kind === 'article' ? `Story ${externalId}` : null, content: `Text ${externalId}`, community: 'Mint', url: `https://example.com/${externalId}`, topics: ['launch'] });
  await db.insert(mentions).values([item('a1', 'article', 'positive'), item('a2', 'article', 'negative'), item('p1', 'post', 'positive'), item('old', 'article', 'positive', new Date(Date.now() - 45 * 86_400_000))]);
  const accountId = '17840000000000001';
  await db.insert(instagramOwnedAccounts).values({ projectId: hoka.id, accountId, username: 'hoka_test' });
  const audience = (itemKey: string, source: 'comment' | 'dm') => ({ projectId: hoka.id, accountId, itemKey, source, body: `${source} words`, author: 'private_person', publishedAt: now, sentiment: 'negative' as const, topics: [], format: 'unknown' as const });
  await db.insert(instagramAudienceItems).values([audience('c1', 'comment'), audience('d1', 'dm')]);

  const [left, right] = InMemoryTransport.createLinkedPair();
  const server = createAgilitasMcpServer();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(left), client.connect(right)]);
  const raw = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
    return { error: Boolean(result.isError), text: result.content[0].text };
  };
  const ask = async (name: string, args: Record<string, unknown> = {}) => {
    const { error, text } = await raw(name, args);
    assert.equal(error, false, `${name}: ${text}`);
    return JSON.parse(text);
  };

  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name).sort(), MCP_TOOLS.map(({ name }) => name).sort());

  const pr = await ask('agilitas_pr', { brand: 'hoka' });
  assert.equal(pr.editorial_articles, 2);
  assert.equal(pr.period.compared_with, null);
  assert.equal('previous' in pr, false, 'growth needs an earlier period');
  assert.equal(pr.latest_articles.length, 2);

  const everything = await ask('agilitas_search', { brand: 'Hoka' });
  assert.equal(everything.total, 4);
  assert.doesNotMatch(JSON.stringify(everything), /dm words|private_person/);
  assert.equal((await ask('agilitas_search', { project_id: hoka.id, kind: 'article', sentiment: 'negative' })).total, 1);

  const social = await ask('agilitas_social', { brand: 'hoka' });
  assert.equal(social.public_posts.items, 1);
  assert.equal(social.comments_and_tags_on_own_handles.items, 1);
  const { brands } = await ask('agilitas_brands');
  const row = brands.find((entry: { project_id: number }) => entry.project_id === hoka.id);
  assert.deepEqual([row.news_articles.items, row.social_posts.items, row.comments_and_tags_on_own_handles.items], [2, 1, 1]);

  for (const { name } of MCP_TOOLS) assert.equal((await raw(name, name === 'agilitas_projects' ? {} : { brand: 'Lotto India' })).error, false, `${name} answers for a brand with no data`);
  assert.ok((await raw('agilitas_pr')).text.includes(`Lotto India (${lotto.id})`), 'an unnamed brand returns the choices');
  assert.ok((await raw('agilitas_pr', { brand: 'nike' })).error);
  assert.ok((await raw('agilitas_pr', { brand: 'hoka', start: '2020-01-01', end: '2099-01-01' })).error, 'an impossible period is refused');
  await client.close();
});
