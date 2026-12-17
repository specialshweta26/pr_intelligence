import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { coverageClassification, coverageDecisions, coverageProminence } from '@/lib/coverage-decision';
import { coverageReviewQueue } from '@/lib/coverage-review';
import { getCurrentProject } from '@/lib/data';
import { positiveId, webUrl } from '@/lib/media-relations';
import { publicationName } from '@/lib/pr-intelligence';
import { isDemoMode } from '@/lib/session';
import { sourceLabel } from '@/lib/source-label';
import { HiddenFields, RelationForm } from '../relation-form';
import { buttonClass, fieldClass } from '../relation-styles';
import { saveCoverageReview } from './actions';

export const metadata = { title: 'Coverage review' };

const views = { pending: 'Needs review', priority: 'Priority', included: 'Kept', excluded: 'Dismissed', all: 'All articles' } as const;
const periods = [7, 30, 90] as const;
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const pageSize = 20;

export default async function CoverageReviewPage({ searchParams }: {
  searchParams: Promise<{ view?: string; days?: string; q?: string; article?: string; page?: string }>;
}) {
  const [project, params] = await Promise.all([getCurrentProject(), searchParams]);
  if (!project) return <EmptyState message="Choose a project to review coverage." />;
  const article = positiveId(params.article);
  const days = article ? 90 : periods.find((period) => String(period) === params.days) ?? 30;
  const view = Object.keys(views).find((key) => key === params.view) as keyof typeof views | undefined;
  const current = article ? 'all' : view ?? 'pending';
  const search = typeof params.q === 'string' && !article ? params.q.trim().slice(0, 100) : '';
  const all = await coverageReviewQueue(project, { days, article });
  const rows = all.filter(({ mention, review }) => {
    if (current === 'priority' && !review?.priority) return false;
    if (current !== 'priority' && current !== 'all' && (review?.decision ?? 'pending') !== current) return false;
    return !search || `${mention.title ?? ''} ${publicationName(mention)} ${mention.content}`.toLowerCase().includes(search.toLowerCase());
  }).sort((a, b) => (b.review?.priority ?? 0) - (a.review?.priority ?? 0));
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(positiveId(params.page) ?? 1, pages);
  const pageHref = (n: number) => '/media/review?' + new URLSearchParams({ view: current, days: String(days), q: search, page: String(n) });

  return <>
    <PageHeader title="Coverage review" subtitle={`${project.name} · ${rows.length} unique ${rows.length === 1 ? 'article' : 'articles'}`} />
    <div className="mb-4 flex flex-wrap gap-4 text-sm">
      <Link href="/media/intelligence" className="text-sky-300 hover:underline">PR Intelligence</Link>
      <Link href="/media/collection" className="text-sky-300 hover:underline">Collection breakdown</Link>
      {article && <Link href="/media/review" className="text-sky-300 hover:underline">Back to review queue</Link>}
    </div>
    {!article && <form action="/media/review" className="panel mb-4 flex flex-wrap items-end gap-3 p-4">
      <label className="text-xs text-slate-300">Review status
        <select name="view" defaultValue={current} className={`${fieldClass} mt-1`}>
          {Object.entries(views).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="text-xs text-slate-300">Publication date
        <select name="days" defaultValue={days} className={`${fieldClass} mt-1`}>
          {periods.map((period) => <option key={period} value={period}>Last {period} days</option>)}
        </select>
      </label>
      <label className="min-w-48 flex-1 text-xs text-slate-300">Search coverage
        <input name="q" defaultValue={search} maxLength={100} placeholder="Article, outlet, or topic" className={`${fieldClass} mt-1`} />
      </label>
      <button className={buttonClass}>Apply filters</button>
    </form>}
    <p className="mb-3 text-xs text-slate-400">Dismissed articles are excluded from PR Intelligence, the seven-day editorial snapshot, and Listening event groups. The collected records stay in the archive.</p>
    {rows.length === 0 && <EmptyState message={article ? 'This article is unavailable in the active project or outside the 90-day review window.' : 'No articles match these filters.'} />}
    <div className="space-y-3">
      {rows.slice((page - 1) * pageSize, page * pageSize).map(({ mention, review, copies, release }) => {
        const url = webUrl(mention.url);
        return <article key={mention.id} className="panel p-4">
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="text-sm font-semibold">{url
              ? <a href={url} target="_blank" rel="noreferrer" className="text-sky-300 hover:underline">{mention.title || 'Open article'}</a>
              : mention.title || 'Untitled article'}</h2>
            <p className="text-xs text-slate-400">{coverageDecisions[review?.decision ?? 'pending']}{review?.priority ? ' · Priority' : ''}</p>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {publicationName(mention)} · {date.format(mention.publishedAt)} · {sourceLabel(mention.source)}
            {' · '}{release ? coverageClassification.release : coverageClassification.editorial}
            {copies > 1 && ` · ${copies} collected copies`}
          </p>
          {mention.content && <p className="mt-2 text-sm text-slate-300">{mention.content.slice(0, 360)}</p>}
          {review?.notes && <p className="mt-2 text-xs text-slate-300">{review.notes}</p>}
          {!isDemoMode() && <details className="mt-3 border-t border-white/10 pt-2" open={article !== undefined}>
            <summary className="cursor-pointer text-sm text-sky-300">Review article</summary>
            <RelationForm action={saveCoverageReview} label="Save review" className="mt-3 space-y-3">
              <HiddenFields fields={{ projectId: project.id, mentionId: review?.mentionId ?? mention.id }} />
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-xs text-slate-300">Decision
                  <select name="decision" defaultValue={review?.decision ?? 'pending'} className={`${fieldClass} mt-1`}>
                    {Object.entries(coverageDecisions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="text-xs text-slate-300">Brand prominence
                  <select name="prominence" defaultValue={review?.prominence ?? ''} className={`${fieldClass} mt-1`}>
                    <option value="">Unclassified</option>
                    {Object.entries(coverageProminence).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="text-xs text-slate-300">Coverage type
                  <select name="classification" defaultValue={review?.classification ?? ''} className={`${fieldClass} mt-1`}>
                    <option value="">Use automatic classification</option>
                    {Object.entries(coverageClassification).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input name="priority" type="checkbox" defaultChecked={Boolean(review?.priority)} /> Flag as priority
              </label>
              <label className="block text-xs text-slate-300">Team note (optional)
                <input name="notes" maxLength={400} defaultValue={review?.notes ?? ''} className={`${fieldClass} mt-1`} />
              </label>
            </RelationForm>
          </details>}
        </article>;
      })}
    </div>
    {pages > 1 && <nav aria-label="Coverage review pages" className="mt-4 flex items-center justify-between text-sm text-slate-400">
      {page > 1 ? <Link href={pageHref(page - 1)} className="text-sky-300">Previous</Link> : <span />}
      <span>Page {page} of {pages}</span>
      {page < pages ? <Link href={pageHref(page + 1)} className="text-sky-300">Next</Link> : <span />}
    </nav>}
  </>;
}
