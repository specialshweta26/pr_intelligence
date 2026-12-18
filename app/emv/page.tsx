import Link from 'next/link';
import { AlertTriangle, IndianRupee } from 'lucide-react';
import { getCurrentProject } from '@/lib/data';
import { emvReport, EMV_ASSUMPTIONS } from '@/lib/emv';
import { PageHeader, EmptyState } from '@/components/ui';
import { getT } from '@/lib/i18n';
import { sourceLabel } from '@/lib/export-data';

export const metadata = { title: 'Earned Media Value' };

const format = new Intl.NumberFormat('en-IN');
const num = (n: number) => format.format(n);
const inr = (n: number) => `₹${num(n)}`;

export default async function EmvPage() {
  const t = await getT();
  const project = await getCurrentProject();
  if (!project) return <EmptyState message="No project configured." />;
  const r = await emvReport(project.id, 30);
  const period = r.period ? `${r.period.start} to ${r.period.end}` : `last ${r.days} days`;
  const socialRate = `₹${r.socialCpm.rate.toFixed(0)}`;
  const { own, others } = r.instagram;
  const rateText = r.instagram.rate.toFixed(1);
  const rateSource = r.instagram.basis === 'brand' ? `measured on the latest ${r.instagram.posts} posts of this brand’s handles, without ads`
    : r.instagram.basis === 'group' ? `measured on ${r.instagram.posts} posts of all connected handles, without ads, because this brand has too few posts of its own` : 'an assumption until a connected handle has enough posts';
  const perPost = (amount: number, posts: number) => posts ? num(Math.round(amount / posts)) : '—';
  const comparison: [string, string, string][] = [
    ['Posts', num(own.posts), num(others.posts)], ['Likes', num(own.likes), num(others.likes)], ['Comments', num(own.comments), num(others.comments)],
    ['Views', own.posts ? num(own.views) : '—', `${num(others.views)} (estimated)`], ['Views per post', perPost(own.views, own.measured), `${perPost(others.views, others.posts)} (estimated)`],
    [`Cost of the same views as ads, at ${socialRate} per 1,000`, own.posts ? inr(own.cost) : '—', inr(others.cost)],
    ['Counted as earned media value', 'Not counted', inr(others.emv)],
  ];
  const range = r.emvHigh !== r.emv ? `${inr(r.emv)}–${inr(r.emvHigh)}` : inr(r.emv);
  const maxSource = Math.max(1, ...r.bySource.map((s) => s.emv));
  const maxDay = Math.max(1, ...r.daily.map((d) => d.emv));
  const estimatedShare = r.items ? Math.round(((r.items - r.withRealReach) / r.items) * 100) : 0;

  return (
    <>
      <PageHeader
        title={t('page.emv.title', 'Earned Media Value')}
        info="An estimate of what your earned coverage would have cost to buy. It is deliberately conservative and fully transparent: real reach is used when a source provides it, otherwise impressions are estimated per source type; negative coverage is valued at zero and reported separately as exposure; and there is no arbitrary 'PR multiplier'. Every figure can be recomputed by hand from the assumptions shown at the bottom."
        subtitle="The question management always asks: what is this coverage worth? Here is a defensible answer — with every assumption on the table, because an EMV without its assumptions is just a number to argue about."
      />

      {/* Spiegazione in chiaro: senza, "₹14.519" è un numero che nessuno sa difendere. */}
      <section className="panel mb-4 border-emerald-500/20 px-5 py-4">
        <p className="text-sm leading-relaxed text-slate-300">
          <strong className="text-slate-100">{t('emv.what', 'People are talking about you — and you did not pay for it.')}</strong>{' '}
          {t('emv.what.body', 'Journalists write articles, users post, communities discuss. All of that attention reached real people. If you had wanted the same attention through advertising, you would have had to buy it. This page estimates that bill: what your earned coverage would have cost as paid media.')}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-white/[0.03] px-3 py-2" title="Every article and post about your topic in the period">
            <p className="text-[11px] uppercase tracking-wide text-slate-500">1 · {t('emv.step1', 'The coverage')}</p>
            <p className="mt-0.5 text-sm text-slate-300">
              {num(r.items)} {t('emv.step1.body', 'pieces talking about your topic')}
            </p>
          </div>
          <div className="rounded-lg bg-white/[0.03] px-3 py-2" title="How many people plausibly saw it: real reach where the source publishes it, a conservative estimate otherwise">
            <p className="text-[11px] uppercase tracking-wide text-slate-500">2 · {t('emv.step2', 'How many saw it')}</p>
            <p className="mt-0.5 text-sm text-slate-300">
              {num(r.impressions)} {t('emv.step2.body', 'estimated views')}
            </p>
          </div>
          <div className="rounded-lg bg-emerald-500/[0.07] px-3 py-2" title="Advertising is sold per thousand views (CPM). Same views, bought at a conservative market rate.">
            <p className="text-[11px] uppercase tracking-wide text-slate-500">3 · {t('emv.step3', 'What it would have cost')}</p>
            <p className="mt-0.5 text-sm font-semibold text-emerald-300">
              {range} {t('emv.step3.body', 'in advertising')}
            </p>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          {t('emv.caveat2', 'It is an estimate, not an invoice. News articles count everyone who visits the outlet in a month, their potential reach, so the news part is a ceiling and is shown as a range; negative coverage is worth nothing. The full method is at the bottom of the page.')}
        </p>
      </section>

      {r.items === 0 ? (
        <EmptyState message="No coverage in this period yet." />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="panel border-emerald-500/30 px-4 py-3"
              title="Estimated cost of buying the equivalent attention in this period">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Earned media value</p>
              <p className="mt-1 text-2xl font-bold text-emerald-300">{range}</p>
              <p className="text-xs text-slate-500">{period}{r.emvHigh !== r.emv ? '. Charts below use the low end' : ''}</p>
            </div>
            <div className="panel px-4 py-3" title="Total estimated impressions across all coverage in the period">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Impressions</p>
              <p className="mt-1 text-2xl font-bold">{r.impressionsHigh !== r.impressions ? `${num(r.impressions)}–${num(r.impressionsHigh)}` : num(r.impressions)}</p>
              <p className="text-xs text-slate-500">{num(r.items)} pieces of coverage</p>
            </div>
            <div className="panel px-4 py-3"
              title="Negative coverage is valued at zero: it is exposure, not value. Shown here so it is never hidden inside the total.">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Negative exposure</p>
              <p className="mt-1 text-2xl font-bold text-red-300">{num(r.negativeImpressions)}</p>
              <p className="text-xs text-slate-500">{num(r.negativeItems)} pieces · valued at ₹0</p>
            </div>
            <div className="panel px-4 py-3"
              title="Share of coverage where impressions had to be estimated because the source does not publish real reach">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Estimated reach</p>
              <p className="mt-1 text-2xl font-bold">{estimatedShare}%</p>
              <p className="text-xs text-slate-500">{num(r.withRealReach)} had real reach</p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="panel px-5 py-4">
              <h2 className="mb-1 text-sm font-semibold text-slate-300">Where the value comes from</h2>
              <p className="mb-3 text-[11px] text-slate-500">By source, over the period.</p>
              <ul className="flex flex-col gap-1.5 text-xs">
                {r.bySource.slice(0, 10).map((s) => (
                  <li key={s.source} className="flex items-center gap-2"
                    title={`${sourceLabel(s.source)}: ${inr(s.emv)} from ${num(s.items)} pieces and ${num(s.impressions)} estimated impressions`}>
                    <Link href={`/source/${s.source}`} className="w-32 shrink-0 truncate text-slate-300 hover:text-sky-300">
                      {sourceLabel(s.source)}
                    </Link>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-white/5">
                      <span className="block h-full rounded-full bg-emerald-400/70"
                        style={{ width: `${Math.round((s.emv / maxSource) * 100)}%` }} />
                    </span>
                    <span className="w-24 shrink-0 text-right tabular-nums text-slate-400">{inr(s.emv)}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="panel px-5 py-4">
              <h2 className="mb-1 text-sm font-semibold text-slate-300">Value earned day by day</h2>
              <p className="mb-3 text-[11px] text-slate-500">Spikes mark the days that paid off.</p>
              <div className="flex h-32 items-end gap-0.5">
                {r.daily.map((d) => (
                  <span key={d.day} className="flex-1" title={`${d.day}: ${inr(d.emv)}`}>
                    <span className="block rounded-t bg-emerald-500/60"
                      style={{ height: `${Math.max(2, (d.emv / maxDay) * 120)}px` }} />
                  </span>
                ))}
              </div>
              <p className="mt-1 text-[10px] text-slate-600">
                {r.daily[0]?.day} → {r.daily[r.daily.length - 1]?.day}
              </p>
            </section>
          </div>

          {(own.posts > 0 || others.posts > 0) && <section className="panel mt-4 overflow-x-auto px-5 py-4">
            <h2 className="mb-1 text-sm font-semibold text-slate-300">Instagram: our handles and posts with brand hashtags</h2>
            <p className="mb-3 text-xs text-slate-400">{own.handles.length ? own.handles.join(', ') : 'No handle is connected'} next to posts by other people found through brand hashtags, {period}.</p>
            <table className="w-full min-w-[32rem] text-sm">
              <thead><tr className="text-right text-xs text-slate-400"><th className="pb-2 text-left font-normal"><span className="sr-only">Figure</span></th><th scope="col" className="px-3 pb-2 font-normal">Our handles</th><th scope="col" className="pb-2 pl-3 font-normal">Other people</th></tr></thead>
              <tbody className="divide-y divide-white/5">{comparison.map(([label, ours, theirs]) => <tr key={label}><th scope="row" className="py-2 pr-3 text-left font-normal text-slate-300">{label}</th>
                <td className="px-3 text-right tabular-nums">{ours}</td><td className="pl-3 text-right tabular-nums">{theirs}</td></tr>)}</tbody>
            </table>
            <p className="mt-3 text-xs leading-relaxed text-slate-400">Our views come from Meta and leave out ads. For other people, views are likes plus 2 × comments, × {rateText}, {rateSource}. {num(others.atMinimum)} of their {num(others.posts)} posts use the minimum of {EMV_ASSUMPTIONS.socialMinImpressions} views.
              {own.measured < own.posts ? ` Meta has not reported views for ${num(own.posts - own.measured)} of our posts.` : ''} Our own posts are not earned media, so they are not part of the total above.</p>
          </section>}

          <section className="panel mt-4 px-5 py-4">
            <h2 className="mb-1 text-sm font-semibold text-slate-300">Top earning coverage</h2>
            <p className="mb-3 text-[11px] text-slate-500">The pieces that generated most of the value — click to open.</p>
            <ul className="flex flex-col gap-1 text-xs">
              {r.top.map((t) => (
                <li key={t.id} className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-right font-semibold tabular-nums text-emerald-300">{inr(t.emv)}</span>
                  <Link href={`/listening?ids=${t.id}`} className="min-w-0 flex-1 truncate text-slate-300 hover:text-sky-300"
                    title={`${t.title}\n${sourceLabel(t.source)} · ${t.date} · ${num(t.impressions)} estimated impressions${t.sentiment ? ` · ${t.sentiment}` : ''}`}>
                    {t.title}
                  </Link>
                  <span className="shrink-0 text-slate-600">{sourceLabel(t.source)}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Le assunzioni: senza queste, un EMV è solo un numero su cui litigare. */}
          <section className="panel mt-4 border-amber-500/25 px-5 py-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-300">
              <AlertTriangle className="size-4" /> How this is calculated — and why you should read it
            </h2>
            <p className="mb-3 text-xs leading-relaxed text-slate-400">
              EMV is an <strong className="text-slate-300">estimate</strong>, not an accounting figure. Anyone selling it as a precise
              number is bluffing. These are the rules used here, so you can defend — or challenge — every rupee:
            </p>
            <ul className="flex flex-col gap-1.5 text-xs text-slate-400">
              <li><IndianRupee className="mr-1 inline size-3 text-emerald-400" />
                <strong className="text-slate-300">Formula:</strong> impressions ÷ 1,000 × CPM × sentiment factor, summed over every piece.
              </li>
              <li>• <strong className="text-slate-300">Impressions:</strong> the real reach when the source publishes it
                ({num(r.withRealReach)} pieces here); otherwise the views worked out below for news articles,
                or engagement × a number of views for social posts, and never fewer than {EMV_ASSUMPTIONS.socialMinImpressions}. Engagement is likes plus 2 × comments.
              </li>
              <li>• <strong className="text-slate-300">Each article counted once:</strong> when two news sources find the same article, by its address or by outlet, day and headline, it is counted once.
                {r.duplicateCopies ? ` ${num(r.duplicateCopies)} extra ${r.duplicateCopies === 1 ? 'copy was' : 'copies were'} left out in this period.` : ''}</li>
              <li>• <strong className="text-slate-300">News article reach:</strong> each article counts the outlet’s unique monthly visitors, its potential reach. That is the measured figure when entered, otherwise monthly visits ÷ {EMV_ASSUMPTIONS.visitsPerVisitor.low} for the low end and ÷ {EMV_ASSUMPTIONS.visitsPerVisitor.high} for the high end (Similarweb’s benchmark for news sites), times the share of visits from India when known.
                It counts everyone who visited the outlet that month, not only readers of the article, so it is a ceiling.
                {' '}{num(r.news.outlet.articles)} articles used their outlet’s figures, {num(r.news.tier.articles)} the typical value for their outlet’s tier{r.news.tiers.length ? ` (${r.news.tiers.map(({ tier, low, high }) => `tier ${tier}: ${num(low)}–${num(high)}`).join(', ')})` : ''},
                and {num(r.news.flat.articles)} the standard {num(EMV_ASSUMPTIONS.newsBaseImpressions)} because their outlet has no figures. <Link href="/media/outlets" className="text-sky-300 hover:underline">Add outlet figures</Link></li>
              <li>• <strong className="text-slate-300">Views for each engagement point:</strong> {rateText} on Instagram, {rateSource}. Other channels without views use {EMV_ASSUMPTIONS.socialEngagementMultiplier}, an assumption.
                Instagram does not share how many people saw someone else’s post, and other accounts can differ from ours.</li>
              <li>• <strong className="text-slate-300">CPM:</strong> ₹{EMV_ASSUMPTIONS.cpmNews} for news, an assumption inside the ₹80–250 agencies quote for premium Indian news sites.{' '}
                {r.socialCpm.paid ? `${socialRate} for social, which is what your connected Meta ad accounts pay for 1,000 impressions on average. It updates with your ads and is the same for every brand.`
                  : `${socialRate} for social, an assumption used until a connected ad account has enough data.`}
              </li>
              <li>• <strong className="text-slate-300">Sentiment:</strong> positive ×{EMV_ASSUMPTIONS.factorPositive},
                neutral ×{EMV_ASSUMPTIONS.factorNeutral}, negative ×{EMV_ASSUMPTIONS.factorNegative} — negative coverage
                produces no value, so it is excluded from the total and reported as exposure instead.
              </li>
              <li>• <strong className="text-slate-300">No PR multiplier:</strong> the classic AVE ×3 “editorial credibility” bonus is not applied. It has no evidence behind it.</li>
            </ul>
          </section>
        </>
      )}
    </>
  );
}
