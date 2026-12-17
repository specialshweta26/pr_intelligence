import Link from 'next/link';
import { Count } from '@/components/insight-kit';
import { agilitasEvidenceHref, topicPostsHref } from '@/lib/agilitas-evidence';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { audienceData, getCurrentProject } from '@/lib/data';
import { PageHeader, EmptyState, SourceBadge } from '@/components/ui';
import { getT } from '@/lib/i18n';
import { HBars } from '@/components/charts';
import { CreatorEnrichmentButton, InfluencerButton } from '@/components/influencer-button';
import { claudeAvailable } from '@/lib/claude';
import { getStoredKey } from '@/lib/connector-credentials';
import { getCurrentUser, userAiEnabled } from '@/lib/auth';
import { creatorPlatform } from '@/lib/creator-enrichment';

export const metadata = { title: 'Audience' };

export default async function AudiencePage() {
  const t = await getT();
  const project = await getCurrentProject();
  if (!project) return <EmptyState message={t('ui.noProject', 'No project configured.')} />;
  const [data, aiOn, user, lolly, scope] = await Promise.all([
    audienceData(project.id), claudeAvailable(), getCurrentUser(), getStoredKey('LOLLY_API_KEY'), getAgilitasScope(),
  ]);
  const sources = (filters: Record<string, string | undefined>) => agilitasEvidenceHref(project.id, scope, { giorni: scope ? undefined : 14, ...filters }, '/listening');
  const enrichEnabled = userAiEnabled(user) && Boolean(lolly || process.env.LOLLY_API_KEY?.trim()) && process.env.DEMO_MODE !== '1';

  return (
    <>
      <PageHeader
        title={t('page.audience.title2', 'Audience Insights')}
        subtitle={scope ? 'Communities, languages and voices in the selected period' : t('page.audience.subtitle', 'Who discusses the topic: communities, languages and most influential voices (last 14 days)')}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="panel px-5 py-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-300">Most active communities</h2>
          {data.communities.length ? (
            <div className="flex flex-col gap-2.5">
              {data.communities.map((c) => (
                <div key={`${c.source}:${c.community}`} className="flex items-center gap-2 text-sm">
                  <SourceBadge source={c.source} />
                  <span className="truncate">{c.community}</span>
                  <span className="ml-auto shrink-0 text-xs text-slate-400"><Count value={c.n} href={sources({ fonte: c.source, community: c.community ?? undefined })} label={`mentions in ${c.community}`} /> mentions</span>
                  {c.avgSentiment !== null && (
                    <span className={`shrink-0 text-xs ${c.avgSentiment > 0.15 ? 'text-emerald-400' : c.avgSentiment < -0.15 ? 'text-red-400' : 'text-slate-500'}`}>
                      {c.avgSentiment.toFixed(2)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-slate-500">No data.</p>}
        </section>

        <section className="panel px-5 py-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-300">Conversation languages</h2>
          {data.languages.length
            ? <HBars items={data.languages.map((l) => ({ label: l.language.toUpperCase(), value: l.n, href: sources({ lingua: l.language }) }))} color="#a78bfa" />
            : <p className="text-sm text-slate-500">Awaiting AI analysis.</p>}
        </section>

        <section className="panel px-5 py-4">
          <h2 className="mb-1 text-sm font-semibold text-slate-300">Most influential authors</h2>
          <p className="mb-3 text-xs text-slate-600">
            Click the magnifier for the AI profile with a personalized outreach draft.
          </p>
          {data.authors.length ? (
            <div className="flex flex-col gap-2.5">
              {data.authors.map((a) => (
                <div key={`${a.source}:${a.authorHandle ?? a.author}`} className="flex flex-wrap items-center gap-2 text-sm">
                  <SourceBadge source={a.source} />
                  <span className="truncate">{a.author}</span>
                  {a.authorHandle && a.authorHandle !== a.author && (
                    <span className="truncate text-xs text-slate-500">{a.authorHandle}</span>
                  )}
                  <span className="ml-auto shrink-0 text-xs text-slate-500">
                    <Count value={a.n} href={sources({ fonte: a.source, autore: a.authorHandle ?? a.author ?? undefined })} label={`posts by ${a.author}`} /> posts · engagement {Math.round(a.engagement).toLocaleString('en-US')}
                  </span>
                  {aiOn && (
                    <InfluencerButton author={a.authorHandle ?? a.author ?? ''} source={a.source} />
                  )}
                  {enrichEnabled && a.authorHandle && creatorPlatform(a.source, a.authorHandle) && (
                    <CreatorEnrichmentButton handle={a.authorHandle} source={a.source} />
                  )}
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-slate-500">No data.</p>}
        </section>

        <section className="panel px-5 py-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-300">Topics by community</h2>
          {data.topicsByCommunity.length ? (
            <div className="flex flex-col gap-1.5 text-sm">
              {data.topicsByCommunity.slice(0, 15).map((t) => (
                <Link key={`${t.source}:${t.community}:${t.topic}`}
                  href={topicPostsHref(t.topic, { projectId: scope ? project.id : undefined, scope, community: t.community, source: t.source, days: scope ? undefined : 14 })}
                  className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-white/5 focus-visible:outline focus-visible:outline-sky-400"
                  aria-label={`View ${Number(t.n)} posts for ${t.topic} in ${t.community}`}>
                  <span className="truncate text-slate-400">{t.community}</span>
                  <span className="rounded bg-sky-500/10 px-1.5 py-0.5 text-xs text-sky-300">{t.topic}</span>
                  <span className="ml-auto text-xs text-slate-600">{Number(t.n)}</span>
                </Link>
              ))}
            </div>
          ) : <p className="text-sm text-slate-500">Awaiting AI analysis.</p>}
        </section>
      </div>
    </>
  );
}
