import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { mentions, trends } from '@/lib/db/schema';
import { callClaude, claudeAvailable, MODELS } from '@/lib/claude';
import { coverageCacheSuffix, loadProjectCoverage } from '@/lib/one8-coverage';

export type Trend = typeof trends.$inferSelect;

/**
 * Analisi predittiva: temi la cui velocità nelle ultime 24h è anomala rispetto
 * alla media giornaliera dei 4 giorni precedenti. Solo SQL (costo zero);
 * le spiegazioni AI si aggiungono con explainTrends nel giro giornaliero.
 */
export async function computeTrends(projectId: number): Promise<number> {
  const db = await getDb();
  const coverageStartedAt = new Date();
  const { where: scope, revision } = await loadProjectCoverage(projectId);
  const { projects } = await import('@/lib/db/schema');
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  // I temi che coincidono con le keyword monitorate non sono "emergenti": sono la query stessa
  const selfTopics = new Set((project?.keywords ?? []).map((k) => k.toLowerCase()));
  const h24 = new Date(Date.now() - 24 * 3600_000).toISOString();
  const d5 = new Date(Date.now() - 5 * 86400_000).toISOString();

  const rows = await db.execute(sql`
    SELECT t AS topic,
      count(*) FILTER (WHERE published_at >= ${h24}::timestamptz) AS n24,
      count(*) FILTER (WHERE published_at < ${h24}::timestamptz) / 4.0 AS baseline
    FROM mentions, jsonb_array_elements_text(topics) AS t
    WHERE ${scope} AND published_at >= ${d5}::timestamptz
    GROUP BY t
    HAVING count(*) FILTER (WHERE published_at >= ${h24}::timestamptz) >= 4
  `);

  const emerging = (rows.rows as { topic: string; n24: number; baseline: number }[])
    .map((r) => ({
      topic: r.topic,
      n24: Number(r.n24),
      baseline: Number(r.baseline),
      // Cap a 50: nei primi giorni la baseline è ~0 e i rapporti sarebbero assurdi
      score: Math.min(50, Number(r.n24) / Math.max(0.5, Number(r.baseline))),
    }))
    .filter((r) => r.score >= 2.5 && !selfTopics.has(r.topic.toLowerCase()))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  // La pagina mostra sempre la fotografia più recente: si rigenera a ogni giro
  await db.delete(trends).where(eq(trends.projectId, projectId));
  if (emerging.length === 0) return 0;
  await db.insert(trends).values(emerging.map((e) => ({ projectId, createdAt: coverageStartedAt, ...e })));
  if (revision) await setMeta(`trends:${projectId}${coverageCacheSuffix(revision)}`, coverageStartedAt.toISOString());
  return emerging.length;
}

/** Aggiunge a ogni trend una spiegazione AI del perché sta crescendo. */
export async function explainTrends(projectId: number): Promise<number> {
  const db = await getDb();
  if (!await claudeAvailable()) return 0;
  const { where: scope } = await loadProjectCoverage(projectId);
  const current = (await getTrends(projectId)).filter((trend) => trend.explanation === null).slice(0, 5);
  if (current.length === 0) return 0;

  const h48 = new Date(Date.now() - 48 * 3600_000);
  let explained = 0;
  for (const t of current) {
    const sample = await db.select({ title: mentions.title, content: mentions.content, source: mentions.source })
      .from(mentions)
      .where(and(
        scope,
        gte(mentions.publishedAt, h48),
        sql`${mentions.topics} @> ${JSON.stringify([t.topic])}::jsonb`,
      ))
      .orderBy(desc(mentions.engagementScore)).limit(8);
    const text = await callClaude(
      MODELS.haiku, 'trend_topics',
      'You are a media analyst. Explain in ONE sentence in English (max 30 words) why this topic is growing right now, based on the provided content. Respond only with the sentence.',
      `Growing topic: "${t.topic}" (${t.n24} mentions in 24h, baseline ${t.baseline.toFixed(1)}/day)\n\nContent:\n${sample.map((s) => `- ${(s.title ?? s.content).slice(0, 150)}`).join('\n')}`,
      150, true,
    );
    if (text) {
      await db.update(trends).set({ explanation: text.trim() }).where(eq(trends.id, t.id));
      explained++;
    }
  }
  return explained;
}

export async function getTrends(projectId: number): Promise<Trend[]> {
  const db = await getDb();
  const { revision } = await loadProjectCoverage(projectId, 'unfiltered');
  const generatedAt = revision && await getMeta<string>(`trends:${projectId}${coverageCacheSuffix(revision)}`);
  if (revision && !generatedAt) return [];
  return db.select().from(trends)
    .where(and(eq(trends.projectId, projectId), generatedAt ? eq(trends.createdAt, new Date(generatedAt)) : undefined))
    .orderBy(desc(trends.score));
}
