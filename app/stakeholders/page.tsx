import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { getCurrentProject } from '@/lib/data';
import { PageHeader, EmptyState } from '@/components/ui';
import { getT } from '@/lib/i18n';
import { StakeholderMap } from '@/components/stakeholder-map';
import { SectionTabs } from '@/components/section-tabs';
import { loadProjectCoverage } from '@/lib/one8-coverage';

export const metadata = { title: 'Stakeholder map' };

export default async function StakeholdersPage() {
  const t = await getT();
  const project = await getCurrentProject();
  if (!project) return <EmptyState message={t('ui.noProject', 'No project configured.')} />;
  const db = await getDb();
  const { where: scope, filters } = await loadProjectCoverage(project.id);
  // The dates of the filter bar when it has any, else the last two weeks.
  const d14 = filters?.from ?? new Date(Date.now() - 14 * 86400_000).toISOString();

  // Entità nominate nei contenuti (estratte dall'analisi AI)
  const entities = await db.execute(sql`
    SELECT e AS name, count(*) AS n, avg(sentiment_score) AS sentiment
    FROM mentions, jsonb_array_elements_text(entities) AS e
    WHERE ${scope} AND published_at >= ${d14}::timestamptz
    GROUP BY e HAVING count(*) >= 2
    ORDER BY n DESC LIMIT 28
  `);

  // Voci: autori con più engagement
  const authors = await db.execute(sql`
    SELECT coalesce(author_handle, author) AS name, source,
      count(*) AS n, sum(engagement_score) AS influence, avg(sentiment_score) AS sentiment
    FROM mentions
    WHERE ${scope} AND published_at >= ${d14}::timestamptz
      AND coalesce(author_handle, author) IS NOT NULL
      AND source NOT IN ('googlenews', 'gdelt')
    GROUP BY 1, 2
    ORDER BY influence DESC LIMIT 22
  `);

  const entityNodes = (entities.rows as { name: string; n: number; sentiment: number | null }[])
    .filter((e) => !project.keywords.some((k) => k.toLowerCase() === e.name.toLowerCase()))
    .map((e) => ({
      name: e.name,
      value: Number(e.n),
      sentiment: e.sentiment === null ? null : Number(e.sentiment),
      kind: 'entità' as const,
    }));
  const authorNodes = (authors.rows as { name: string; source: string; n: number; influence: number; sentiment: number | null }[])
    .map((a) => ({
      name: a.name,
      value: Math.max(1, Math.round(Number(a.influence))),
      sentiment: a.sentiment === null ? null : Number(a.sentiment),
      kind: 'voce' as const,
      source: a.source,
      posts: Number(a.n),
    }));

  return (
    <>
      <SectionTabs group="story" />
      <PageHeader
        title={t('page.stakeholders.title', 'Stakeholder map')}
        subtitle="Who matters in the conversation: size = weight, color = sentiment. The most influential are at the center."
      />
      {entityNodes.length + authorNodes.length < 5 ? (
        <EmptyState message="Few actors detected yet: more AI-analyzed mentions are needed." />
      ) : (
        <StakeholderMap entities={entityNodes} authors={authorNodes} />
      )}
    </>
  );
}
