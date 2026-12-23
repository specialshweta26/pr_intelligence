import Link from 'next/link';
import { asc, eq } from 'drizzle-orm';
import { HiddenFields, RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { dayName, stamp } from '@/app/youtube/parts';
import { link, Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { connectedBrands } from '@/lib/attribution';
import { isAdmin } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject } from '@/lib/data';
import { getDb } from '@/lib/db';
import { marketingMembers, users } from '@/lib/db/schema';
import { capabilitiesOf, workspaceOf } from '@/lib/marketing/access';
import { productsFor, stockAccess } from '@/lib/marketing/sources';
import { tokensOf } from '@/lib/marketing/tokens';
import { CAPABILITIES, REVIEWS, type Capability } from '@/lib/marketing/workflow';
import { dropStockKey, makeChatKey, pauseEverything, refreshStock, removeChatKey, saveMember, saveRules, saveStockKey, saveStockName, saveSwitches } from '../marketing-actions';
import { PlannerTabs } from '../parts';

export const metadata = { title: 'Workspace setup' };
export const dynamic = 'force-dynamic';

const label = 'grid gap-1 text-xs text-slate-400';
const NUMBERS = { targetWeeks: 'Weeks of stock to aim for', marginFloor: 'Lowest margin allowed, %', safety: 'Safety stock, units per product', taxPct: 'Tax inside the price, %', staleHours: 'Stock figures are too old after, hours', skipBoughtDays: 'Leave out people who bought in the last, days', skipMessagedDays: 'Leave out people messaged in the last, days', holdoutPct: 'People held back to measure, %', returnDays: 'Days customers can return' } as const;

export default async function SetupPage() {
  const project = await getCurrentProject();
  if (!project) return <EmptyState message="Select a brand first." />;
  const work = await workspaceOf(project.id);
  const name = brandName(project.name);
  const head = <><PageHeader title="Workspace setup" subtitle={`Switches, keys, rules and roles for ${name}. Each brand has its own.`} /><PlannerTabs here="/planner/setup" projectId={project.id} /></>;
  const may = work?.actor.caps.has('administrator');
  if (!work || !may && !(work.settings.enabled && work.actor.caps.size)) return <div className="space-y-5">{head}<EmptyState message="Only an admin, the brand’s owner or someone with the administrator role can open this." /></div>;
  const { settings, user, actor } = work;
  const db = await getDb();
  const [people, members, stock, cdp, live, tokens] = await Promise.all([db.select().from(users).orderBy(asc(users.name)), db.select().from(marketingMembers).where(eq(marketingMembers.projectId, project.id)), stockAccess(), connectedBrands(), productsFor(project.id, 'live', new Date()), tokensOf(actor)]);
  const roles = await Promise.all(people.map(async (person) => ({ id: person.id, name: person.name, shut: !isAdmin(person) && project.ownerId !== person.id && project.visibility !== 'shared', given: members.find(({ userId }) => userId === person.id)?.capabilities ?? [], all: await capabilitiesOf(person, project) })));
  const ids = { projectId: project.id };
  const admin = isAdmin(user);
  const names = stock.brands[project.id];
  const unsigned = Object.values(REVIEWS).filter(({ by }) => !roles.some(({ all }) => all.has(by)));
  return <div className="space-y-5">{head}
    {may && <Section title="Switches" note={settings.enabled ? 'The workspace is on.' : 'The workspace is off. The rest of the planner works as before.'}>
      <RelationForm action={saveSwitches} label="Save switches" className="space-y-3 text-sm text-slate-200"><HiddenFields fields={ids} />
        <label className="flex items-center gap-2"><input key={String(settings.enabled)} type="checkbox" name="enabled" defaultChecked={settings.enabled} /> Use the marketing workspace for {name}</label>
        <fieldset className="space-y-1"><legend className="text-xs text-slate-400">New campaigns use</legend>
          <label className="flex items-center gap-2"><input type="radio" name="dataMode" value="sample" defaultChecked={settings.dataMode === 'sample'} /> Made-up data, to try everything safely</label>
          <label className="flex items-center gap-2"><input type="radio" name="dataMode" value="live" defaultChecked={settings.dataMode === 'live'} /> Real products from Sales & Stock. These campaigns stop at approval: this app sends nothing to real people</label></fieldset>
        <label className="flex items-center gap-2"><input key={`p${settings.paused}`} type="checkbox" name="paused" defaultChecked={settings.paused} /> Pause all sending of {name}</label></RelationForm>
      {admin && <RelationForm action={pauseEverything} label={settings.allPaused ? 'Allow sending again for every brand' : 'Stop sending for every brand'} secondary className="mt-4 space-y-1"><HiddenFields fields={{ ...ids, to: settings.allPaused ? 'allowed' : 'paused' }} />{settings.allPaused && <p className="text-sm text-amber-200">Sending is stopped for every brand.</p>}</RelationForm>}
    </Section>}

    <Section title="Keys" note="Kept encrypted, used only on the server and never shown again. Paste them here, never in a chat.">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3 text-sm"><h3 className="font-medium text-slate-100">Sales & Stock <State on={stock.connected}>{stock.connected ? 'Key saved' : 'Not connected'}</State></h3>
          <p className="text-slate-400">One token for all brands. It gives products, stock, sales and cost of goods. An admin makes it in <a className={link} href="https://ssa-gold.agilitas.digital/#apidocs" target="_blank" rel="noreferrer">Sales & Stock</a>: Administration, API & MCP, Tokens & consumers, New token. Choose “MCP + read-only API”, not “MCP only”. It starts with ssa_.</p>
          {admin ? <><RelationForm action={saveStockKey} label={stock.connected ? 'Replace key' : 'Check and save key'} className="space-y-2"><HiddenFields fields={ids} /><label className={label}>Key<input name="key" type="password" required autoComplete="new-password" spellCheck={false} className={fieldClass} /></label></RelationForm>
            {stock.connected && <><RelationForm action={saveStockName} label="Save name" secondary className="space-y-2"><HiddenFields fields={ids} /><label className={label}>What Sales & Stock calls {name}, exactly. Several names with commas<input key={names?.join()} name="names" required defaultValue={names?.join(', ') ?? stock.known.find((known) => known.toLowerCase() === name.toLowerCase()) ?? name} className={fieldClass} /></label>{stock.known.length > 0 && <p className="text-xs text-slate-400">Names there: {stock.known.join(', ')}</p>}</RelationForm>
              <RelationForm action={dropStockKey} label="Remove key" secondary className="space-y-1"><HiddenFields fields={ids} /></RelationForm></>}</> : <p className="text-slate-400">An admin adds the key.</p>}
          {names && <RelationForm action={refreshStock} label={`Read ${name}’s products now`} secondary className="space-y-1"><HiddenFields fields={ids} /></RelationForm>}
          {live.readAt && <p className="text-xs text-slate-400">{live.products.length.toLocaleString('en-IN')} products, stock as of {stamp.format(new Date(live.asOf!))}, read {stamp.format(new Date(live.readAt))} IST.</p>}</div>
        <div className="space-y-3 text-sm"><h3 className="font-medium text-slate-100">Commerce CDP <State on={Boolean(cdp[project.id])}>{cdp[project.id] ? 'Key saved' : 'Not connected'}</State></h3>
          <p className="text-slate-400">One key can cover every brand. It is the same key that Order attribution uses, so it is added there once. It gives counts of people, never names or contacts.</p>
          {admin && <Link href={`/attribution/setup?rs=1&brand=${project.id}`} className={link}>{cdp[project.id] ? 'Change' : 'Add'} {name}’s CDP key</Link>}</div>
      </div></Section>

    {may && <Section title="Rules" note="Products and offers that break a rule cannot be promoted. Leave the tax or cost empty if you do not know it: the margin then shows as unknown.">
      <RelationForm action={saveRules} label="Save rules" className="grid gap-3 sm:grid-cols-3 [&>button]:w-fit"><HiddenFields fields={ids} />
        {Object.entries(NUMBERS).map(([key, text]) => { const value = settings.rules[key as keyof typeof NUMBERS]; return <label key={key} className={label}>{text}<input key={value} name={key} inputMode="decimal" defaultValue={value ?? ''} required={key !== 'taxPct'} className={fieldClass} /></label>; })}
        <label className={label}>Delivery, payment and packing per unit, ₹<input key={settings.rules.variable} name="variable" inputMode="decimal" defaultValue={settings.rules.variable === null ? '' : settings.rules.variable / 100} className={fieldClass} /></label></RelationForm></Section>}

    <Section title="Roles" note="Admins and the owner can plan and write. Signing off has to be given by name, and nobody can sign off a campaign they worked on.">
      {unsigned.length > 0 && <p className="mb-3 text-sm text-amber-200">Nobody can sign off yet: {unsigned.map(({ label: text }) => text.toLowerCase()).join(', ')}.</p>}
      {people.length < 2 && <p className="mb-3 text-sm text-amber-200">You are the only person in this app. A second person is needed to sign off your campaigns. <Link href="/team" className={link}>Add a teammate</Link></p>}
      <ul className="divide-y divide-white/5">{roles.map((person) => <li key={person.id} className="py-3"><h3 className="text-sm font-medium text-slate-100">{person.name}</h3>{person.shut && <p className="text-xs text-amber-200">Cannot open {name} yet: the brand is private. Share it with the team in Settings first.</p>}
        {may ? <RelationForm action={saveMember} label="Save roles" secondary className="mt-2 space-y-2"><HiddenFields fields={{ ...ids, userId: person.id }} /><div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">{(Object.entries(CAPABILITIES) as [Capability, string][]).map(([key, text]) => { const fixed = person.all.has(key) && !person.given.includes(key);
          return <label key={key} className="flex items-start gap-2 text-sm text-slate-300"><input key={String(person.given.includes(key))} type="checkbox" name="cap" value={key} defaultChecked={person.all.has(key)} disabled={fixed} className="mt-1" /><span>{text}{fixed && <span className="text-xs text-slate-500"> (as admin or owner)</span>}</span></label>; })}</div></RelationForm>
          : <p className="text-sm text-slate-400">{[...person.all].map((key) => CAPABILITIES[key]).join(' · ') || 'No role'}</p>}</li>)}</ul></Section>

    {settings.enabled && <Section title="Your chat keys" note={`For ChatGPT or another assistant. A key acts as you, for ${name} only: it reads facts and saves drafts. It cannot approve, send or spend.`}>
      {tokens.length > 0 && <ul className="mb-4 space-y-2 text-sm">{tokens.map((token) => <li key={token.id} className="flex flex-wrap items-center gap-3"><span>{token.label}</span><span className="text-xs text-slate-400">Works until {dayName(token.expiresAt.toISOString().slice(0, 10))}{token.lastUsedAt ? `, last used ${stamp.format(token.lastUsedAt)}` : ', not used yet'}</span><RelationForm action={removeChatKey} label="Remove" secondary className="space-y-1"><HiddenFields fields={{ ...ids, tokenId: token.id }} /></RelationForm></li>)}</ul>}
      <RelationForm action={makeChatKey} label="Make a key" secondary className="max-w-md space-y-2 [&>p]:break-all"><HiddenFields fields={ids} /><label className={label}>Name it, such as ChatGPT<input name="label" maxLength={60} className={fieldClass} /></label></RelationForm>
      <p className="mt-3 text-xs text-slate-500">Address: /api/mcp/marketing on this app, with the key as a Bearer token. ChatGPT on the web can use it only once this app has a public address and its own sign-in for ChatGPT.</p></Section>}
  </div>;
}
const State = ({ on, children }: { on: boolean; children: React.ReactNode }) => <span className={`ml-2 rounded px-1.5 py-0.5 text-xs font-normal ${on ? 'bg-emerald-400/10 text-emerald-200' : 'bg-white/5 text-slate-300'}`}>{children}</span>;
