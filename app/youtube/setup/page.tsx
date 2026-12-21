import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { EmptyState, PageHeader } from '@/components/ui';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject, getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { users, youtubeAuditLogs, youtubeBrandSettings, youtubeKeywordGroups } from '@/lib/db/schema';
import { adminUser, editorOf } from '@/lib/youtube/access';
import { brandChannels } from '@/lib/youtube/report';
import { geoRules } from '@/lib/youtube/enrich';
import { HOME, nameOf, type GeoWeight } from '@/lib/youtube/geography';
import { WORK_KINDS, youtubeSettings } from '@/lib/youtube/settings';
import { searchQueries } from '@/lib/youtube/windows';
import { runJob, saveBrand, saveChannel, saveEngine, saveGeography, saveGroup } from '../actions';
import { ActionForm } from '../action-form';
import { Attribution, button, field, primary, stamp, YoutubeTabs } from '../parts';

export const metadata = { title: 'YouTube setup' };
export const dynamic = 'force-dynamic';

const KINDS = { brand: 'Brand', product: 'Product', category: 'Category', campaign: 'Campaign', ambassador: 'Ambassador', hashtag: 'Hashtag', regional: 'Regional language', competitor: 'Competitor', recognise: 'Recognise only', custom: 'Other' };
const ROLES = { official: 'Official', influencer: 'Influencer', reviewer: 'Reviewer', creator: 'Sports creator', media: 'News or media', retailer: 'Retailer', ambassador: 'Ambassador', competitor: 'Competitor' };
const WORK_NAMES = { daily: 'scheduled collection', retry: 'retries', reconcile: 'rechecks', backfill: 'backfill', extra: 'extra searches' };

const WEIGHT_NAMES: Record<GeoWeight, string> = { placeTitle: 'Place in the title or tags', placeText: 'Place in the description', launch: 'Launch words', currency: 'Prices', retail: 'Shops', audience: 'Audience words', language: 'Language of the video',
  homeBrand: 'About an Indian brand', channelPlace: 'Channel page names a place', channelContact: 'Channel contact or web address', channelLanguage: 'Channel language' };

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1 text-xs text-slate-400">{label}{children}{hint && <span className="text-slate-500">{hint}</span>}</label>;
}
const options = (map: Record<string, string>) => Object.entries(map).map(([key, label]) => <option key={key} value={key}>{label}</option>);

export default async function YoutubeSetupPage() {
  const [project, projects, settings, admin] = await Promise.all([getCurrentProject(), getProjects(), youtubeSettings(), adminUser()]);
  if (!project) return <EmptyState message="Select a brand to set up its YouTube collection." />;
  const db = await getDb();
  const canEdit = Boolean(await editorOf(project.id));
  const [[brand], groups, channels, rules, log] = await Promise.all([
    db.select().from(youtubeBrandSettings).where(eq(youtubeBrandSettings.projectId, project.id)),
    db.select().from(youtubeKeywordGroups).where(eq(youtubeKeywordGroups.projectId, project.id)).orderBy(desc(youtubeKeywordGroups.priority), youtubeKeywordGroups.id),
    brandChannels(project.id),
    geoRules(),
    db.select({ log: youtubeAuditLogs, name: users.name }).from(youtubeAuditLogs).leftJoin(users, eq(users.id, youtubeAuditLogs.userId))
      .where(admin ? undefined : eq(youtubeAuditLogs.projectId, project.id)).orderBy(desc(youtubeAuditLogs.id)).limit(20),
  ]);
  const queries = searchQueries(groups.filter(({ active }) => active), brand?.excludeTerms ?? [], settings.termsPerSearch);
  const perRun = queries.length * Math.max(1, brand?.targetCountries.length ?? 1);
  const extra = brand?.worldwide === 'off' || !brand?.targetCountries.length ? 0 : queries.length;
  const home = rules.countries.find(({ code }) => code === HOME)!;
  const watched = channels.filter(({ link }) => link.status !== 'suggested' && link.status !== 'rejected');
  const suggested = channels.filter(({ link }) => link.status === 'suggested');
  const hidden = <input type="hidden" name="projectId" value={project.id} />;

  return <div className="space-y-6">
    <div>
      <PageHeader title="YouTube setup" subtitle={`What is searched for ${project.name}, and how much of the YouTube quota it may use`} />
      <YoutubeTabs here="/youtube/setup" />
      <div className="flex flex-wrap items-center gap-2">
        {projects.map(({ id, name }) => <Link key={id} href={`/youtube/setup?rs=1&brand=${id}`} aria-current={id === project.id ? 'true' : undefined}
          className={`rounded-full border px-3 py-1 text-xs ${id === project.id ? 'border-sky-400 bg-sky-500/20 text-sky-100' : 'border-white/15 text-slate-300'}`}>{brandName(name)}</Link>)}
        <Link href="/settings" className="text-xs text-sky-300 hover:underline">Add a brand</Link>
      </div>
    </div>
    {!canEdit && <p className="panel p-4 text-sm text-slate-300">You can read this setup. Only an admin or the brand’s owner can change it.</p>}

    <fieldset disabled={!canEdit} className="min-w-0 space-y-6">
      <section className="panel p-4">
        <h2 className="mb-3 text-sm font-semibold">Collection for this brand</h2>
        <ActionForm key={project.id} action={saveBrand} className="grid gap-4 md:grid-cols-3">{hidden}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={brand?.active ?? true} />Collect YouTube videos for this brand</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="comments" defaultChecked={brand?.comments ?? true} />Collect comments on relevant videos</label>
          <Field label="Priority, 0 to 100" hint="Higher goes first when searches run short."><input name="priority" type="number" min={0} max={100} defaultValue={brand?.priority ?? 50} className={field} /></Field>
          <Field label="Words that rule a video out" hint="One per line. Also taken out of the search itself."><textarea name="excludeTerms" rows={5} defaultValue={brand?.excludeTerms.join('\n')} className={field} /></Field>
          <Field label="Words that confirm the brand" hint="Only for a name with other meanings, such as Lotto: without one of these, the video goes to review."><textarea name="contextTerms" rows={5} defaultValue={brand?.contextTerms.join('\n')} className={field} /></Field>
          <div className="space-y-3">
            <Field label="Target countries (two letters, comma between)" hint="Each is a search of its own. YouTube returns videos that can be watched there, not only those made there. Empty searches worldwide."><input name="targetCountries" defaultValue={(brand?.targetCountries ?? ['IN']).join(', ')} className={field} /></Field>
            <Field label="Worldwide searches as well" hint="Finds videos the country searches miss."><select key={brand?.worldwide} name="worldwide" defaultValue={brand?.worldwide ?? 'daily'} className={field}><option value="off">Off</option><option value="daily">Once a day, last 72 hours</option><option value="backfill">Once a day, and in the backfill</option></select></Field>
            <Field label="Preferred language (two letters)" hint="Leave empty for every language."><input name="relevanceLanguage" defaultValue={brand?.relevanceLanguage ?? ''} maxLength={2} className={field} /></Field>
          </div>
          <div className="md:col-span-3"><button className={primary}>Save brand</button></div>
        </ActionForm>
      </section>

      <section className="panel p-4">
        <h2 className="text-sm font-semibold">Keyword groups</h2>
        <p className="mb-3 mt-1 text-xs text-slate-400">Groups are joined into {queries.length} {queries.length === 1 ? 'search' : 'searches'}, up to {settings.termsPerSearch} terms each.
          That uses about {perRun * settings.schedule.length + extra} of the {settings.searchesPerDay} searches a day for the schedule, and {(perRun + (brand?.worldwide === 'backfill' ? extra : 0)) * 90} in all for a 90-day backfill; crowded days need more. Each target country repeats every search. A “Recognise only” group is never searched: its words only tell that a video found some other way is about the brand.</p>
        <div className="space-y-3">{[...groups, null].map((group) => <ActionForm key={group ? group.id : `new:${project.id}:${groups.length}`} action={saveGroup}
          className="grid items-end gap-3 border-t border-white/10 pt-3 md:grid-cols-[1fr_9rem_2fr_1.2fr_5rem_auto]">{hidden}{group && <input type="hidden" name="id" value={group.id} />}
          <Field label={group ? 'Name' : 'New group'}><input name="name" defaultValue={group?.name} className={field} /></Field>
          <Field label="Kind"><select key={group?.kind} name="kind" defaultValue={group?.kind ?? 'brand'} className={field}>{options(KINDS)}</select></Field>
          <Field label="Terms, one per line"><textarea name="terms" rows={3} defaultValue={group?.terms.join('\n')} className={field} /></Field>
          <Field label="Rule out"><textarea name="excludeTerms" rows={3} defaultValue={group?.excludeTerms.join('\n')} className={field} /></Field>
          <Field label="Priority"><input name="priority" type="number" min={0} max={100} defaultValue={group?.priority ?? 50} className={field} /></Field>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" name="active" defaultChecked={group?.active ?? true} />On</label>
            <button className={button}>{group ? 'Save' : 'Add'}</button>
            {group && <button name="intent" value="delete" className="text-xs text-rose-300 hover:underline">Delete</button>}
          </div>
        </ActionForm>)}</div>
      </section>

      <section className="panel p-4">
        <h2 className="mb-1 text-sm font-semibold">Backfill and searches by hand</h2>
        <p className="mb-3 text-xs text-slate-400">{brand?.backfillStartedAt ? `Backfill of ${brand.backfillDays} days, started ${stamp.format(brand.backfillStartedAt)}${brand.backfillPaused ? ', paused' : ''}.` : 'Not started.'}
          {' '}Newest days go first. A day already searched with the same words is not searched twice. <Link className="text-sky-300 hover:underline" href="/youtube/health">See progress</Link></p>
        <div className="flex flex-wrap items-end gap-6">
          <ActionForm action={runJob} className="flex flex-wrap items-end gap-2">{hidden}
            <Field label="Days back"><input name="days" type="number" min={1} max={365} list="ranges" defaultValue={brand?.backfillDays ?? 90} className={`${field} w-24`} /></Field>
            <datalist id="ranges">{[30, 45, 90, 180, 365].map((n) => <option key={n} value={n} />)}</datalist>
            <button name="intent" value="estimate" className={button}>Estimate</button>
            <button name="intent" value="backfill" className={primary}>Start backfill</button>
            <button name="intent" value={brand?.backfillPaused ? 'resume' : 'pause'} className={button}>{brand?.backfillPaused ? 'Resume' : 'Pause'}</button></ActionForm>
          <ActionForm action={runJob} className="flex flex-wrap items-end gap-2">{hidden}
            <Field label="From"><input name="start" type="date" className={field} /></Field><Field label="To"><input name="end" type="date" className={field} /></Field>
            <button name="intent" value="recheck" className={button}>Search these days again</button></ActionForm>
          <ActionForm action={runJob} className="flex flex-wrap items-end gap-2">{hidden}
            <button name="intent" value="collect" className={button}>Collect now</button><button name="intent" value="retry" className={button}>Retry failed searches</button></ActionForm>
        </div>
      </section>

      <section className="panel p-4">
        <h2 className="text-sm font-semibold">Channels</h2>
        <p className="mb-3 mt-1 text-xs text-slate-400">Every upload of a watched channel is read at each collection, without using searches. A channel with two or more relevant videos is suggested here.</p>
        <ActionForm key={`${project.id}:${channels.length}`} action={saveChannel} className="flex flex-wrap items-end gap-2">{hidden}
          <Field label="Channel ID, @handle or link"><input name="channel" className={`${field} w-72`} /></Field>
          <Field label="Role"><select name="role" className={field}>{options(ROLES)}</select></Field><button className={button}>Watch channel</button></ActionForm>
        {[{ title: `Watched (${watched.length})`, rows: watched }, { title: `Suggested (${suggested.length})${suggested.length > 30 ? ', the first 30' : ''}`, rows: suggested.slice(0, 30) }].map(({ title, rows }) => rows.length > 0 && <div key={title}>
          <h3 className="mb-1 mt-4 text-xs font-semibold text-slate-300">{title}</h3>
          <ul className="divide-y divide-white/10">{rows.map(({ link, channel }) => <li key={link.channelId} className="py-2">
            <ActionForm key={`${link.status}${link.role}${link.priority}`} action={saveChannel} className="flex flex-wrap items-center gap-2 text-sm">{hidden}<input type="hidden" name="channelId" value={link.channelId} />
              <a href={`https://www.youtube.com/channel/${link.channelId}`} target="_blank" rel="noreferrer" className="min-w-52 text-slate-200 hover:underline">{channel?.title ?? link.channelId}</a>
              <span className="w-36 text-xs text-slate-400">{link.relevantVideos} relevant videos</span>
              <select name="role" defaultValue={link.role} aria-label="Role" className={field}>{options(ROLES)}</select>
              <input name="priority" type="number" min={0} max={100} defaultValue={link.priority} aria-label="Priority" className={`${field} w-20`} />
              <button name="status" value="active" className={button}>{link.status === 'active' ? 'Save' : 'Watch'}</button>
              {link.status === 'suggested' ? <button name="status" value="rejected" className={button}>Reject</button> : link.status === 'active' && <button name="status" value="inactive" className={button}>Stop</button>}
              <span className="text-xs text-slate-500">{link.status === 'inactive' ? 'Stopped' : link.lastCheckedAt ? `Read ${stamp.format(link.lastCheckedAt)}` : ''}</span></ActionForm></li>)}</ul></div>)}
      </section>
    </fieldset>

    {admin && <section id="geography" className="panel p-4">
      <h2 className="mb-1 text-sm font-semibold">Geography rules, for every brand</h2>
      <p className="mb-3 text-xs text-slate-400">What counts as a sign of a country, and how much. Saving a change classifies every stored video again; corrections by hand stay.
        A country needs {rules.likely} to be called likely, and must beat the next by {rules.margin}, else the video is unknown or conflicting. One word or phrase per line.</p>
      <ActionForm action={saveGeography} className="grid gap-4 md:grid-cols-3">
        {([['places', 'Indian places'], ['currency', 'Rupee prices'], ['retail', 'Indian shops'], ['launch', 'Launch words'], ['audience', 'Audience words'], ['contact', 'Contact details'], ['languages', 'Languages (two letters)']] as const).map(([key, label]) =>
          <Field key={key} label={label}><textarea name={key} rows={5} defaultValue={home[key].join('\n')} className={field} /></Field>)}
        <Field label="Not a place" hint="Phrases that hold a place’s name, such as shoe models."><textarea name="notPlaces" rows={5} defaultValue={rules.notPlaces.join('\n')} className={field} /></Field>
        <Field label="Tags left out of topics"><textarea name="ignoredTopics" rows={5} defaultValue={rules.ignoredTopics.join('\n')} className={field} /></Field>
        <div className="md:col-span-3"><Field label="Other countries: code | places | prices | shops | languages" hint="One country per line, commas between words."><textarea name="others" rows={8} defaultValue={rules.countries.filter(({ code }) => code !== HOME).map((c) => [c.code, c.places.join(', '), c.currency.join(', '), c.retail.join(', '), c.languages.join(', ')].join(' | ')).join('\n')} className={`${field} font-mono text-xs`} /></Field></div>
        <div className="grid gap-3 sm:grid-cols-3 md:col-span-3 lg:grid-cols-5">
          {(Object.keys(WEIGHT_NAMES) as GeoWeight[]).map((key) => <Field key={key} label={WEIGHT_NAMES[key]}><input name={`w:${key}`} type="number" min={0} max={0.95} step={0.01} defaultValue={rules.weights[key]} className={field} /></Field>)}
          <Field label="Score needed"><input name="likely" type="number" min={0.3} max={0.95} step={0.01} defaultValue={rules.likely} className={field} /></Field>
          <Field label="Lead needed"><input name="margin" type="number" min={0} max={0.95} step={0.01} defaultValue={rules.margin} className={field} /></Field></div>
        <label className="flex items-start gap-2 text-sm md:col-span-3"><input type="checkbox" name="ai" defaultChecked={rules.ai} className="mt-1" /><span>Ask the AI about relevant videos the rules leave open
          <span className="block text-xs text-slate-400">{settings.derivedAnalysisApproved ? 'It must quote the video’s own words, and is never as sure as a declared country.' : 'Does nothing until YouTube’s approval for derived analysis is recorded below.'} Countries with rules: {rules.countries.map(({ code }) => nameOf(code)).join(', ')}.</span></span></label>
        <div className="md:col-span-3"><button className={primary}>Save geography rules</button></div>
      </ActionForm>
    </section>}

    {admin && <section className="panel p-4">
      <h2 className="mb-1 text-sm font-semibold">Engine and quota, for every brand</h2>
      <p className="mb-3 text-xs text-slate-400">Copy your own limits from Google Cloud Console → YouTube Data API v3 → Quotas. To get more, ask YouTube with its{' '}
        <a className="text-sky-300 underline" href="https://support.google.com/youtube/contact/yt_api_form" target="_blank" rel="noreferrer">quota and audit form</a>. Using several projects or keys to get around a limit is against its rules.</p>
      <ActionForm action={saveEngine} className="grid gap-4 md:grid-cols-4">
        <label className="flex items-center gap-2 text-sm md:col-span-4"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} />YouTube engine on</label>
        <Field label="Searches a day"><input name="searchesPerDay" type="number" min={0} defaultValue={settings.searchesPerDay} className={field} /></Field>
        <Field label="Kept for scheduled work" hint="A backfill never uses these."><input name="reservedSearches" type="number" min={0} defaultValue={settings.reservedSearches} className={field} /></Field>
        <Field label="Other units a day"><input name="unitsPerDay" type="number" min={0} defaultValue={settings.unitsPerDay} className={field} /></Field>
        <Field label="Collection times, IST"><input name="schedule" defaultValue={settings.schedule.join(', ')} className={field} /></Field>
        <Field label="Split a window after this many pages"><input name="splitAfterPages" type="number" min={1} max={20} defaultValue={settings.splitAfterPages} className={field} /></Field>
        <Field label="Shortest window, hours"><select key={settings.minWindowHours} name="minWindowHours" defaultValue={settings.minWindowHours} className={field}>{[1, 3, 6, 12].map((n) => <option key={n}>{n}</option>)}</select></Field>
        <Field label="Most pages in the shortest window"><input name="maxPages" type="number" min={1} max={20} defaultValue={settings.maxPages} className={field} /></Field>
        <Field label="Terms in one search"><input name="termsPerSearch" type="number" min={1} max={25} defaultValue={settings.termsPerSearch} className={field} /></Field>
        <Field label="Found late after, hours"><input name="lateHours" type="number" min={1} defaultValue={settings.lateHours} className={field} /></Field>
        <Field label="Comments on videos newer than, days"><input name="commentDays" type="number" min={1} max={90} defaultValue={settings.commentDays} className={field} /></Field>
        <div className="md:col-span-2"><Field label="What goes first" hint={WORK_KINDS.map((kind) => `${kind}: ${WORK_NAMES[kind]}`).join(', ')}><input name="order" defaultValue={settings.order.join(', ')} className={field} /></Field></div>
        <label className="flex items-start gap-2 text-sm md:col-span-4"><input type="checkbox" name="derivedAnalysisApproved" defaultChecked={settings.derivedAnalysisApproved} className="mt-1" />
          <span>YouTube has approved derived analysis for this project
            <span className="block text-xs text-slate-400">YouTube’s developer policies (III.E.4.h and III.E.2.a) do not allow new metrics made from its data, or totals across unrelated channels, without its approval. While this is off, YouTube videos are left out of new AI analysis, engagement totals and media value. Tick it only once you have that approval.</span></span></label>
        <div><button className={primary}>Save engine</button></div>
      </ActionForm>
    </section>}

    <section className="panel p-4">
      <h2 className="mb-2 text-sm font-semibold">Stored data</h2>
      <p className="text-sm text-slate-300">Video details and figures are refreshed every day in a video’s first month and at least every 25 days after that. What cannot be refreshed within 30 days is deleted, as are comments and daily figures older than 30 days. A video removed on YouTube is removed here. Videos themselves are never downloaded.</p>
      <h2 className="mb-2 mt-5 text-sm font-semibold">Latest changes</h2>
      {log.length ? <ul className="space-y-1 text-xs text-slate-400">{log.map(({ log: row, name }) => <li key={row.id} className="break-words">{stamp.format(row.at)} · {name ?? 'Set up from the command line'} · {row.action}{row.detail ? `: ${row.detail}` : ''}</li>)}</ul> : <p className="text-sm text-slate-400">None yet.</p>}
    </section>
    <Attribution />
  </div>;
}
