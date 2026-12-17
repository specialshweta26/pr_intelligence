import Link from 'next/link';
import { sourceLabel } from '@/lib/source-label';
import { countryName } from '@/lib/country-codes';
import { intelligenceBuckets, intelligenceFilterKeys, intelligenceHref, intelligenceInteractions, intelligenceKinds,
  intelligenceSentiments, type IntelligenceScope } from '@/lib/intelligence-scope';
import { languageLabel, marketBases, marketLabel } from '@/lib/markets';
import { themeLabel, themes } from '@/lib/themes';
import type { intelligenceFacets } from '@/lib/intelligence-query';

const fieldStyle = 'mt-1 block w-full rounded-md border border-white/10 bg-[var(--panel-2)] px-2 py-1.5 text-sm text-slate-200';
const labels = { kind: 'Content', source: 'Source', account: 'Instagram account', interaction: 'Interaction', post: 'Post', market: 'Market', basis: 'Market found by', country: 'Stated country', language: 'Language', author: 'Author', sentiment: 'Sentiment',
  theme: 'Theme', topic: 'Topic', community: 'Publication or community', aspect: 'Topic sentiment', format: 'Format', campaign: 'Campaign', q: 'Search' };
const title = (value: string) => value[0].toUpperCase() + value.slice(1);

export function IntelligenceFilters({ scope, accounts, facets, evidence, selection }: {
  scope: IntelligenceScope;
  accounts: { accountId: string; username: string | null }[];
  facets: Awaited<ReturnType<typeof intelligenceFacets>>;
  evidence?: boolean; selection?: { metric?: string; bucket?: string };
}) {
  const path = evidence ? '/intelligence/evidence' : '/intelligence';
  const selected = { metric: selection?.metric, point: selection?.bucket };
  const valueLabel = (key: typeof intelligenceFilterKeys[number], value: string | number) => {
    const string = String(value);
    if (key === 'kind') return intelligenceKinds[value as keyof typeof intelligenceKinds];
    if (key === 'interaction') return intelligenceInteractions[value as keyof typeof intelligenceInteractions];
    if (key === 'theme') return themeLabel(string);
    if (key === 'source') return sourceLabel(string);
    if (key === 'account') return accounts.find(({ accountId }) => accountId === string)?.username ?? string;
    if (key === 'country') return string === 'unknown' ? 'Unknown' : countryName(string);
    if (key === 'market') return marketLabel(string);
    if (key === 'basis') return marketBases[value as keyof typeof marketBases];
    if (key === 'language') return languageLabel(string);
    if (key === 'campaign') return facets.campaigns.find(({ id }) => id === value)?.name ?? string;
    return string;
  };
  const optionsFor = (field: 'source' | 'country' | 'language') => {
    const values = facets.values.filter((row) => row.field === field).map((row) => row.label);
    if (scope[field]) values.push(scope[field]);
    if (field !== 'source') values.push('unknown');
    return [...new Set(values)].map((value) => ({ value, label: valueLabel(field, value) }));
  };
  const activeKeys = intelligenceFilterKeys.filter((key) => scope[key] !== undefined && !(key === 'market' && scope.market === 'all'));
  return (
    <section aria-label="Intelligence filters" className="panel mb-5 space-y-3 p-4">
      <nav aria-label="Intelligence workspace" className="flex flex-wrap gap-2 border-b border-white/10 pb-3 text-sm">
        <Link href={intelligenceHref('/intelligence', scope)} aria-current={!evidence ? 'page' : undefined}
          className={`rounded-md px-3 py-1.5 ${evidence ? 'text-slate-300 hover:bg-white/5' : 'bg-sky-500/15 text-sky-200'}`}>Overview</Link>
        <Link href={intelligenceHref('/intelligence/evidence', scope)} aria-current={evidence ? 'page' : undefined}
          className={`rounded-md px-3 py-1.5 ${evidence ? 'bg-sky-500/15 text-sky-200' : 'text-slate-300 hover:bg-white/5'}`}>Evidence explorer</Link>
      </nav>
      <form action={path} method="get" className="space-y-3">
        {/* Brand and dates belong to the bar at the top of every page. */}
        <input type="hidden" name="rs" value="1" />
        {scope.brand && <input type="hidden" name="brand" value={scope.brand} />}
        <input type="hidden" name="period" value={scope.period} />
        {scope.period === 'custom' && <><input type="hidden" name="start" value={scope.start} /><input type="hidden" name="end" value={scope.end} /></>}
        {scope.theme && <input type="hidden" name="theme" value={scope.theme} />}
        <input type="hidden" name="timeline" value={scope.timeline} />
        {scope.basis && <input type="hidden" name="basis" value={scope.basis} />}
        {scope.interaction && <input type="hidden" name="interaction" value={scope.interaction} />}
        {scope.author && <input type="hidden" name="author" value={scope.author} />}
        {scope.aspect && <input type="hidden" name="aspect" value={scope.aspect} />}
        {selection?.metric && <input type="hidden" name="metric" value={selection.metric} />}
        <details>
          <summary className="cursor-pointer text-sm text-sky-300">More filters</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select name="clock" label="Date field" value={scope.clock} options={[{ value: 'published', label: 'Publication date' }, { value: 'collected', label: 'Collection date' }]} />
          <Select name="bucket" label="Group by" value={scope.bucket} options={Object.entries(intelligenceBuckets).map(([value, label]) => ({ value, label }))} />
            <Select name="kind" label="Content type" value={scope.kind} empty="All content" options={Object.entries(intelligenceKinds).map(([value, label]) => ({ value, label }))} />
            <Select name="source" label="Platform or source" value={scope.source} empty="All sources" options={optionsFor('source')} />
            {(accounts.length > 0 || scope.account) && <Select name="account" label="Owned Instagram account" value={scope.account}
              empty="All accounts" options={accounts.map(({ accountId, username }) => ({ value: accountId, label: username ? `@${username}` : accountId }))} />}
            <Select name="market" label="Market" value={scope.market ?? 'all'}
              options={[...new Set(['all', 'in', 'other', 'unknown', ...(scope.market ? [scope.market] : [])])].map((value) => ({ value, label: marketLabel(value) }))} />
            <Select name="country" label="Stated country" value={scope.country} empty="All countries" options={optionsFor('country')} />
            <Select name="language" label="Language" value={scope.language} empty="All languages" options={optionsFor('language')} />
            <Select name="sentiment" label="Sentiment" value={scope.sentiment} empty="All sentiments"
              options={intelligenceSentiments.map((value) => ({ value, label: title(value) }))} />
            <Select name="format" label="Media format" value={scope.format} empty="All formats" options={['image', 'reel', 'video', 'carousel', 'unknown'].map((value) => ({ value, label: title(value) }))} />
            <Select name="campaign" label="Campaign" value={scope.campaign} empty="All campaigns" options={facets.campaigns.map(({ id, name }) => ({ value: id, label: name }))} />
            <label className="text-xs text-slate-400">Community<input name="community" maxLength={240} defaultValue={scope.community} className={fieldStyle} /></label>
            <label className="text-xs text-slate-400">Topic<input name="topic" maxLength={100} defaultValue={scope.topic} className={fieldStyle} /></label>
            <label className="text-xs text-slate-400 sm:col-span-2">Search evidence<input name="q" maxLength={180} defaultValue={scope.q} className={fieldStyle} /></label>
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="rounded-md bg-sky-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-300">Apply filters</button>
          {activeKeys.map((key) => <Link key={key} href={intelligenceHref(path, scope, { ...selected, [key]: key === 'market' ? 'all' : undefined })}
            className="rounded-full bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10" aria-label={`Remove ${labels[key]} filter`}>
            {labels[key]} · {valueLabel(key, scope[key]!)} ×
          </Link>)}
          {selection?.metric && <Link href={intelligenceHref(path, scope, { point: selected.point })}
            className="rounded-full bg-violet-500/15 px-3 py-1.5 text-xs text-violet-200">Metric ×</Link>}
          {selection?.bucket && <Link href={intelligenceHref(path, scope, { metric: selected.metric })}
            className="rounded-full bg-violet-500/15 px-3 py-1.5 text-xs text-violet-200">Selected time bucket ×</Link>}
          <Link href={`${path}?brand=${scope.brand}`} className="text-xs text-slate-400 hover:text-slate-100">Reset filters</Link>
        </div>
        {scope.invalidRange && <p role="alert" className="text-xs text-amber-300">Enter a valid date range of up to 365 days ending today or earlier. Showing the last 30 days.</p>}
      </form>
    </section>
  );
}

function Select({ name, label, value, options, empty }: {
  name: string; label: string; value?: string | number;
  options: { value: string | number; label: string }[]; empty?: string;
}) {
  return <label className="min-w-0 text-xs text-slate-400">{label}
    <select name={name} defaultValue={value ?? ''} className={fieldStyle}>
      {empty && <option value="">{empty}</option>}
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;
}
