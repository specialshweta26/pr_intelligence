import { loadProjectCoverage } from '@/lib/one8-coverage';
import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { listeningChannels } from '@/lib/data';
import { getConnectorCredStatuses } from '@/lib/connector-credentials';

const TZ = 'Europe/Rome';

/**
 * Fonti che portano i TUOI post, non ciò che altri dicono di te: la pagina
 * Facebook e la pagina aziendale LinkedIn, prese dalle rispettive API
 * ufficiali con le TUE credenziali (l'app non può leggere pagine di terzi
 * con questi connettori — è scritto nei loro stessi commenti). Instagram,
 * X, YouTube e tutto il resto restano earned anche quando cercano hashtag o
 * parole chiave sulla stessa piattaforma: cercare non è possedere.
 */
export const OWNED_SOURCES = ['linkedin', 'facebook'] as const;
export type OwnedSource = (typeof OWNED_SOURCES)[number];

export type OwnedVsEarned = {
  /** Connettori owned con credenziali impostate — non necessariamente con dati raccolti. */
  configured: OwnedSource[];
  ownedVolume: number; earnedVolume: number;
  ownedEngagement: number | null; earnedEngagement: number | null;
  ownedMeasured: number; earnedMeasured: number;
  bySource: { source: OwnedSource; volume: number; measured: number; engagement: number | null; views: number | null }[];
  /** Attività dei soli canali owned: quando i tuoi post escono davvero. */
  heat: number[][];
};

export async function ownedVsEarned(projectId: number, days = 30): Promise<OwnedVsEarned> {
  const db = await getDb();
  const [{ where: scope, filters }, credentials, channels] = await Promise.all([
    loadProjectCoverage(projectId), getConnectorCredStatuses(), listeningChannels(projectId, { days }),
  ]);
  const since = filters?.from ?? new Date(Date.now() - days * 86400_000).toISOString();
  const ownedList = sql.join(OWNED_SOURCES.map((s) => sql`${s}`), sql`, `);

  const configured = OWNED_SOURCES.filter((source) => credentials[source]?.configured);
  const isOwned = (source: string) => OWNED_SOURCES.some((id) => id === source);
  const interactions = ({ likes, comments, shares }: (typeof channels)[number]) =>
    (likes ?? 0) + (comments ?? 0) + (shares ?? 0);
  const summarize = (rows: typeof channels) => {
    const measured = rows.reduce((n, row) => n + row.measured, 0);
    return {
      volume: rows.reduce((n, row) => n + row.posts, 0),
      measured,
      engagement: measured ? rows.reduce((n, row) => n + interactions(row), 0) : null,
    };
  };
  const owned = summarize(channels.filter(({ source }) => isOwned(source)));
  const earned = summarize(channels.filter(({ source }) => !isOwned(source)));
  const bySource = OWNED_SOURCES
    .map((source) => {
      const row = channels.find((channel) => channel.source === source);
      return { source, ...summarize(row ? [row] : []), views: row?.views ?? null };
    })
    .filter((s) => s.volume > 0 || configured.includes(s.source));

  const heatRows = (await db.execute(sql`
    SELECT
      EXTRACT(DOW FROM (published_at AT TIME ZONE ${TZ}))::int AS dow,
      EXTRACT(HOUR FROM (published_at AT TIME ZONE ${TZ}))::int AS hour,
      count(*) AS n
    FROM mentions
    WHERE ${scope} AND published_at >= ${since}::timestamptz
      AND kind = 'post' AND source IN (${ownedList})
    GROUP BY 1, 2
  `)).rows as { dow: number; hour: number; n: number }[];
  const heat: number[][] = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const r of heatRows) heat[Number(r.dow)][Number(r.hour)] = Number(r.n);

  return {
    configured,
    ownedVolume: owned.volume,
    earnedVolume: earned.volume,
    ownedEngagement: owned.engagement,
    earnedEngagement: earned.engagement,
    ownedMeasured: owned.measured,
    earnedMeasured: earned.measured,
    bySource,
    heat,
  };
}
