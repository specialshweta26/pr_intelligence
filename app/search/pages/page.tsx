import Link from 'next/link';
import { Section, StatLink } from '@/components/insight-kit';
import { KINDS } from '@/lib/search-console/classify';
import { pairs, split } from '@/lib/search-console/report';
import { Change, count, FiguresTable, openSearch, place, rate } from '../parts';

export const metadata = { title: 'Landing pages' };
export const dynamic = 'force-dynamic';

const PER_PAGE = 50;
const path = (url: string) => { try { const { host, pathname, search } = new URL(url); return `${pathname === '/' && !search ? `${host}/` : pathname + search}`; } catch { return url; } };

export default async function LandingPagesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const opened = await openSearch('/search/pages', 'Landing pages', 'Which pages of {brand}’s website Google shows, and what people searched to find them.');
  if (!opened.ready) return opened.body;
  const { project, window, link } = opened.ready;
  const pages = await split(project.id, 'page', window);
  const chosen = pages.find(({ key }) => key === params.url);
  if (chosen) {
    const found = await pairs(project.id, window, { page: chosen.key });
    return <div className="space-y-5">{opened.head}
      <p className="text-sm"><Link href={link('/search/pages')} className="text-sky-300 hover:underline">All pages</Link></p>
      <h2 className="break-all text-lg font-semibold">{/^https?:\/\//.test(chosen.key) ? <a href={chosen.key} target="_blank" rel="noreferrer" className="hover:underline">{chosen.key}</a> : chosen.key}</h2>
      <section className="grid gap-3 sm:grid-cols-4"><StatLink label="Impressions" value={count(chosen.now.impressions)} note={<Change row={chosen} window={window} />} /><StatLink label="Clicks" value={count(chosen.now.clicks)} note={<Change row={chosen} of="clicks" window={window} />} />
        <StatLink label="Click rate" value={rate(chosen.now)} /><StatLink label="Position" value={place(chosen.now.position)} note={<Change row={chosen} of="position" window={window} />} /></section>
      <Section title="Searches that found it" note="From the largest rows of each of the last 100 days, so they add up to less than the page’s total.">{found.length ? <FiguresTable head="Search" window={window} rows={found.slice(0, 100).map((row) => ({ ...row, key: String(row.termId), label: <>{row.query} <span className="text-xs text-slate-500">{KINDS[row.kind]}</span></>, href: link('/search/queries', { term: String(row.termId) }) }))} /> : <p className="text-sm text-slate-400">No search was saved for this page in these dates.</p>}</Section>
    </div>;
  }
  const last = Math.max(1, Math.ceil(pages.length / PER_PAGE));
  const at = Math.min(last, Math.max(1, Math.round(Number(params.page)) || 1));
  return <div className="space-y-5">{opened.head}
    <Section title={`${count(pages.length)} pages`} note="When two pages of the site show for one search, Google counts each, so pages add up to more than the site’s total. Most clicks first.">
      <FiguresTable head="Page" window={window} rows={pages.slice((at - 1) * PER_PAGE, at * PER_PAGE).map((row) => ({ ...row, label: path(row.key), href: link('/search/pages', { url: row.key }) }))} />
      {last > 1 && <nav aria-label="Pages" className="mt-3 flex items-center gap-4 text-sm text-slate-400">{at > 1 && <Link className="text-sky-300 hover:underline" href={link('/search/pages', { page: String(at - 1) })}>Previous</Link>}Page {at} of {last}{at < last && <Link className="text-sky-300 hover:underline" href={link('/search/pages', { page: String(at + 1) })}>Next</Link>}</nav>}
    </Section>
  </div>;
}
