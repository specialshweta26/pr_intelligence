import Link from 'next/link';
import type { InstagramWatchlistReport } from '@/lib/instagram-watchlist';

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
});
const states = { ok: 'Checked', partial: 'Partial', error: 'Failed', quota: 'Quota reached' };

export function InstagramHashtagResults({ projectId, hashtags, report, configured }: {
  projectId: number;
  hashtags: string[];
  report: InstagramWatchlistReport | null;
  configured: boolean;
}) {
  const latest = new Map(report?.results.map((result) => [result.tag, result]));

  return (
    <section id="instagram-hashtag-results" className="panel mb-4 scroll-mt-6 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Instagram hashtag results</h2>
        <div className="flex flex-wrap gap-3 text-sm text-sky-300">
          <Link className="hover:underline" href="/insights/instagram">Media format trends</Link>
          <Link className="hover:underline" href={`/settings?p=${projectId}#instagram-watchlist`}>Edit watchlist</Link>
        </div>
      </div>
      {!configured && <p className="mt-2 text-sm text-amber-300">Connect Instagram in Sources to run this watchlist.</p>}
      {!hashtags.length ? (
        <p className="mt-2 text-sm text-slate-400">Hashtag listening is paused. Add tags to resume collection.</p>
      ) : (
        <>
          <p className="my-2 text-sm text-slate-400">
            {report ? `Last refresh ${dateFormat.format(new Date(report.at))} IST. Each refresh checks the whole list, except tags checked in the last hour.`
              : 'Use Refresh now to collect posts for this watchlist.'}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400">
                <tr className="border-b border-white/10">
                  <th scope="col" className="p-2">Hashtag</th>
                  <th scope="col" className="p-2">Status</th>
                  <th scope="col" className="p-2">Pages</th>
                  <th scope="col" className="p-2">Found</th>
                  <th scope="col" className="p-2">Matched</th>
                  <th scope="col" className="p-2">New</th>
                  <th scope="col" className="p-2">Last checked (IST)</th>
                </tr>
              </thead>
              <tbody>
                {hashtags.map((tag) => {
                  const result = latest.get(tag);
                  return (
                    <tr key={tag} className="border-b border-white/5 align-top">
                      <th scope="row" className="min-w-28 p-2 font-medium">
                        #{tag}
                        {Boolean(result?.examples.length) && (
                          <details className="mt-1 font-normal text-sky-300">
                            <summary className="cursor-pointer">Matched examples</summary>
                            <ul className="mt-1 max-w-sm space-y-1">
                              {result?.examples.map((example) => (
                                <li key={example.url}>
                                  <a className="hover:underline" href={example.url} target="_blank" rel="noreferrer">
                                    {example.caption}
                                  </a>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </th>
                      <td className="min-w-28 p-2">
                        {result ? states[result.state] : 'Queued'}
                        {result?.issue && <p className="mt-1 text-amber-300">{result.issue}</p>}
                      </td>
                      <td className="p-2 tabular-nums">{result?.pages ?? '—'}</td>
                      <td className="p-2 tabular-nums">{result?.found ?? '—'}</td>
                      <td className="p-2 tabular-nums">{result?.matched ?? '—'}</td>
                      <td className="p-2 tabular-nums">{result?.inserted ?? '—'}</td>
                      <td className="p-2 text-slate-400">{result ? dateFormat.format(new Date(result.checkedAt)) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Figures are for the last check only, which reads up to 500 posts of a hashtag that is mostly about the brand, and 150 of others. Between refreshes, Agilitas Brand Intelligence checks the brand’s own hashtags every three hours and reads only newer posts. Found counts unique posts Meta returned for each tag. Matched counts posts that passed the project query and date checks.
            New counts posts added to Listening, once per project even if several hashtags found them.
          </p>
        </>
      )}
    </section>
  );
}
