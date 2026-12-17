import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { loadProjectCoverage } from '@/lib/one8-coverage';
import { and, eq, gte, lt, sql, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { alerts, mentions } from '@/lib/db/schema';
import { callClaude, claudeAvailable, MODELS } from '@/lib/claude';

/** Contesto salvato dentro l'alert: spiega COSA lo ha fatto scattare. */
export type AlertContext = {
  explanation?: string;
  topics?: string[];
  bySource?: { source: string; n: number }[];
  keyMentions?: { title: string; url?: string; source: string; sentiment?: string }[];
};

/** Fotografa le ultime 24h: fonti, temi e contenuti chiave + spiegazione AI. */
async function buildAlertContext(scope: ReturnType<typeof eq>, kind: 'volume' | 'sentiment', withAi: boolean, until: Date): Promise<AlertContext> {
  const db = await getDb();
  const h24 = new Date(until.getTime() - 24 * 3600_000);
  const base = and(scope, gte(mentions.publishedAt, h24), lt(mentions.publishedAt, until));

  const bySource = await db.select({ source: mentions.source, n: sql<number>`count(*)` })
    .from(mentions).where(base)
    .groupBy(mentions.source).orderBy(desc(sql`count(*)`));

  const topicsRes = await db.execute(sql`
    SELECT t AS topic, count(*) AS n FROM mentions, jsonb_array_elements_text(topics) AS t
    WHERE ${base}
    GROUP BY t ORDER BY n DESC LIMIT 5
  `);

  const key = await db.select({
    title: mentions.title, content: mentions.content, url: mentions.url,
    source: mentions.source, sentiment: mentions.sentiment,
  }).from(mentions)
    .where(kind === 'sentiment' ? and(base, eq(mentions.sentiment, 'negative')) : base)
    .orderBy(
      kind === 'sentiment'
        ? sql`${mentions.sentimentScore} ASC NULLS LAST`
        : sql`${mentions.relevance} DESC NULLS LAST, ${mentions.engagementScore} DESC`,
    )
    .limit(3);

  const topics = (topicsRes.rows as { topic: string }[]).map((r) => r.topic);
  const keyMentions = key.map((k) => ({
    title: (k.title ?? k.content).slice(0, 160),
    url: k.url ?? undefined,
    source: k.source,
    sentiment: k.sentiment ?? undefined,
  }));

  let explanation: string | undefined;
  if (withAi && await claudeAvailable()) {
    const text = await callClaude(
      MODELS.haiku, 'alert_explanation',
      `You are a media analyst. Explain in at most 2 sentences in English what is causing this ${kind === 'volume' ? 'spike in conversations' : 'drop in sentiment'} and why it deserves attention. Be concrete, cite facts from the provided content. Respond only with the 2 sentences.`,
      `Topics of the last 24h: ${topics.join(', ') || 'n/a'}\n\nKey content:\n${keyMentions.map((m) => `- [${m.source}] ${m.title}`).join('\n')}`,
      200, true,
    );
    if (text) explanation = text.trim();
  }

  return {
    explanation,
    topics,
    bySource: bySource.map((s) => ({ source: s.source, n: Number(s.n) })),
    keyMentions,
  };
}

/**
 * Rileva anomalie sulle ultime 24 ore rispetto alla settimana precedente:
 * - picco di volume (mention 24h > 2.5x la media giornaliera dei 7 giorni prima)
 * - crollo di sentiment (media 24h molto sotto la baseline, con abbastanza dati)
 * Evita duplicati: non crea alert dello stesso tipo se ne esiste uno nelle 24h.
 */
export async function detectAlerts(projectId: number, opts: { aiContext?: boolean } = {}): Promise<number> {
  const withAi = opts.aiContext ?? true;
  const { where: scope, revision } = await loadProjectCoverage(projectId);
  const db = await getDb();
  const now = Date.now();
  const h24 = new Date(now - 24 * 3600_000);
  const d8 = new Date(now - 8 * 86400_000);

  const recentAlerts = await db.select({ type: alerts.type }).from(alerts)
    .where(and(eq(alerts.projectId, projectId), gte(alerts.createdAt, h24), alertScope(revision)));
  const hasRecent = (type: string) => recentAlerts.some((a) => a.type === type);

  let created = 0;

  // --- Volume ---
  const [vol] = await db.select({
    last24: sql<number>`count(*) FILTER (WHERE ${mentions.publishedAt} >= ${h24})`,
    prev7: sql<number>`count(*) FILTER (WHERE ${mentions.publishedAt} < ${h24})`,
  }).from(mentions)
    .where(and(scope, gte(mentions.publishedAt, d8)));

  const last24 = Number(vol.last24);
  const avgDaily = Number(vol.prev7) / 7;
  if (!hasRecent('volume_spike') && avgDaily >= 3 && last24 > Math.max(10, 2.5 * avgDaily)) {
    const context = await buildAlertContext(scope, 'volume', withAi, new Date(now));
    await db.insert(alerts).values({
      projectId,
      type: 'volume_spike',
      severity: last24 > 5 * avgDaily ? 'high' : 'medium',
      message: `Volume spike: ${last24} mentions in the last 24h vs an average of ${avgDaily.toFixed(0)}/day.`,
      createdAt: new Date(now),
      data: { last24, avgDaily: Math.round(avgDaily), ...context, coverageRevision: revision },
    });
    created++;
  }

  // --- Sentiment ---
  const [sent] = await db.select({
    avg24: sql<number | null>`avg(${mentions.sentimentScore}) FILTER (WHERE ${mentions.publishedAt} >= ${h24})`,
    n24: sql<number>`count(${mentions.sentimentScore}) FILTER (WHERE ${mentions.publishedAt} >= ${h24})`,
    avgPrev: sql<number | null>`avg(${mentions.sentimentScore}) FILTER (WHERE ${mentions.publishedAt} < ${h24})`,
  }).from(mentions)
    .where(and(scope, gte(mentions.publishedAt, d8)));

  const avg24 = sent.avg24 === null ? null : Number(sent.avg24);
  const avgPrev = sent.avgPrev === null ? null : Number(sent.avgPrev);
  if (!hasRecent('sentiment_drop') && avg24 !== null && avgPrev !== null
    && Number(sent.n24) >= 10 && avg24 < avgPrev - 0.25 && avg24 < 0) {
    const context = await buildAlertContext(scope, 'sentiment', withAi, new Date(now));
    await db.insert(alerts).values({
      projectId,
      type: 'sentiment_drop',
      severity: avg24 < avgPrev - 0.4 ? 'high' : 'medium',
      message: `Sharp sentiment drop: average ${avg24.toFixed(2)} in the last 24h (baseline ${avgPrev.toFixed(2)}).`,
      createdAt: new Date(now),
      data: { avg24, avgPrev, ...context, coverageRevision: revision },
    });
    created++;
  }

  return created;
}

export function alertScope(revision: string | null) {
  return revision ? sql`${alerts.data}->>'coverageRevision' = ${revision}` : undefined;
}

export async function getRecentAlerts(projectId: number, limit = 50) {
  const [{ revision }, filters] = await Promise.all([loadProjectCoverage(projectId, 'unfiltered'), getAgilitasScope()]);
  const db = await getDb();
  return db.select().from(alerts)
    .where(and(eq(alerts.projectId, projectId), alertScope(revision),
      filters ? and(gte(alerts.createdAt, new Date(filters.from)), lt(alerts.createdAt, new Date(filters.to))) : undefined,
      filters?.source ? sql`exists (select 1 from jsonb_array_elements(
        coalesce(${alerts.data}->'bySource', '[]'::jsonb) || coalesce(${alerts.data}->'keyMentions', '[]'::jsonb)
      ) as entry where entry->>'source' = ${filters.source})` : undefined))
    .orderBy(desc(alerts.createdAt))
    .limit(limit);
}
