import { getCurrentProject } from '@/lib/data';
import { agilitasEvidenceHref } from '@/lib/agilitas-evidence';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { Count } from '@/components/insight-kit';
import { emotionDistribution } from '@/lib/insights';
import { PageHeader, EmptyState } from '@/components/ui';
import { getT } from '@/lib/i18n';
import { EmotionChart } from '@/components/insight-charts';

export const metadata = { title: 'Emotion profile' };

const LABEL: Record<string, string> = {
  joy: 'Joy', trust: 'Trust', fear: 'Fear', anger: 'Anger', sadness: 'Sadness', surprise: 'Surprise',
};

export default async function EmotionsInsightPage() {
  const t = await getT();
  const project = await getCurrentProject();
  if (!project) return <EmptyState message={t('ui.noProject', 'No project configured.')} />;
  const [data, scope] = await Promise.all([emotionDistribution(project.id, 30), getAgilitasScope()]);
  const sources = (emotion: string) => agilitasEvidenceHref(project.id, scope, { emotion, giorni: scope ? undefined : 30 }, '/listening');
  const top = [...data].sort((a, b) => b.value - a.value)[0];

  return (
    <>
      <PageHeader
        title={t('ins.emotions.title', 'Emotion profile')}
        info="The emotional fingerprint of the conversation beyond sentiment (joy, trust, fear, anger, sadness, surprise). Data: the AI emotion tag on each mention. Period: last 30 days. Source: your collected mentions across all active sources."
        subtitle="Beyond positive/negative: the emotional fingerprint of the conversation in the selected period. It separates a crisis driven by fear from one driven by anger — very different responses. Emotions are AI-tagged on newly analyzed mentions."
      />
      {data.length === 0 ? (
        <EmptyState message="No emotion-tagged mentions yet. Tagging runs automatically as new mentions are analyzed." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <section className="panel px-4 py-5">
            <EmotionChart data={data} />
          </section>
          <section className="panel px-5 py-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-300">Breakdown</h2>
            {top && (
              <p className="mb-3 text-xs text-slate-500">
                Dominant emotion: <span className="text-violet-300">{LABEL[top.emotion] ?? top.emotion}</span> ({top.share}%).
              </p>
            )}
            <div className="flex flex-col gap-2.5">
              {[...data].sort((a, b) => b.value - a.value).map((d) => (
                <div key={d.emotion} className="flex items-center gap-2 text-sm">
                  <span className="w-20 shrink-0 text-slate-300">{LABEL[d.emotion] ?? d.emotion}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-700/40">
                    <div className="h-full rounded-full bg-violet-400/70" style={{ width: `${d.share}%` }} />
                  </div>
                  <span className="w-20 shrink-0 text-right text-xs text-slate-400"><Count value={d.value} href={sources(d.emotion)} label={`${d.emotion} mentions`} /> · {d.share}%</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
