import Link from 'next/link';
import { Suspense } from 'react';
import { EmptyState, PageHeader } from '@/components/ui';
import { dayName, stamp } from '@/app/youtube/parts';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { attributionDays, AttributionError, connectedBrands, MAX_DAYS, inTime, readAttribution } from '@/lib/attribution';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject } from '@/lib/data';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { editorOf } from '@/lib/youtube/access';
import { Report } from './report';

export const metadata = { title: 'Order attribution' };
export const dynamic = 'force-dynamic';

export default async function AttributionPage() {
  const [project, given] = await Promise.all([getCurrentProject(), getAgilitasScope()]);
  if (!project) return <EmptyState message="Select a brand to see where its orders come from." />;
  const scope = given ?? intelligenceScope({});
  const name = brandName(project.name);
  const setup = `/attribution/setup?rs=1&brand=${project.id}`;
  const head = <PageHeader title="Order attribution" subtitle={`Which visit first brought ${name}’s buyers, and which one led to the order.`} />;
  // The CDP shows orders and their value to owners and admins only, so this page does too.
  if (!await editorOf(project.id)) return <>{head}<EmptyState message="Only an admin or the brand’s owner can see orders and their value." /></>;
  if (!(project.id in await connectedBrands())) return <>{head}<Message text={`Order attribution is not connected for ${name} yet. Its place is ready: add a CDP key that covers ${name}.`} href={setup} action={`Connect ${name}`} /></>;
  const today = intelligenceScope({ period: 'today' }).end;
  const days = attributionDays(scope, today);
  if (!days) return <>{head}<EmptyState message="These days are in the future." /></>;
  return <>{head}<Suspense key={`${project.id}:${days.start}:${days.end}`} fallback={<div role="status" className="panel px-6 py-14 text-center text-sm text-slate-300">Reading {name}’s orders. A long period can take up to a minute.</div>}>
    <Orders projectId={project.id} days={days} today={today} setup={setup} /></Suspense></>;
}

function Message({ text, href, action }: { text: string; href: string; action: string }) {
  return <section className="panel flex flex-col items-center gap-4 px-6 py-14 text-center"><p className="max-w-xl text-sm text-slate-300">{text}</p><Link href={href} className="rounded-lg bg-sky-500/80 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500">{action}</Link></section>;
}

async function Orders({ projectId, days, today, setup }: { projectId: number; days: { start: string; end: string; cut: boolean }; today: string; setup: string }) {
  const result = await inTime(readAttribution(projectId, days, { today })).catch((error: unknown) => {
    if (error instanceof AttributionError) return error;
    throw error;
  });
  if (result instanceof AttributionError) {
    const again = ['wait', 'limit', 'temporary', 'request'].includes(result.reason);
    // A plain link loads the page afresh, so it asks the CDP again.
    return again ? <section role="status" className="panel flex flex-col items-center gap-4 px-6 py-14 text-center"><p className="max-w-xl text-sm text-slate-300">{result.message}</p>
      <a href={`/attribution?rs=1&brand=${projectId}&period=custom&start=${days.start}&end=${days.end}`} className="rounded-lg bg-sky-500/80 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500">Try again</a></section>
      : <Message text={result.message} href={setup} action="Open setup" />;
  }
  const { data, at, issue } = result;
  const read = data.generatedAt && Number.isFinite(Date.parse(data.generatedAt)) ? new Date(data.generatedAt) : new Date(at);
  return <>
    <p className="mb-2 text-xs text-slate-400">{days.start === days.end ? dayName(days.start) : `${dayName(days.start)} to ${dayName(days.end)}`}{days.cut && `, the longest period the CDP gives (${MAX_DAYS} days)`}. Read from Shopify {stamp.format(read)} IST{days.end === today && '; today refreshes every 10 minutes'}. Store: {data.stores.map(({ domain }) => domain).join(', ')}.
      {issue && <span className="text-amber-300"> This is an older reading. {issue}</span>} <Link href={setup} className="text-sky-300 hover:underline">Setup</Link></p>
    <details className="mb-5 text-xs text-slate-400"><summary className="cursor-pointer text-slate-300">How this page counts</summary><p className="mt-1 max-w-4xl">Orders only, not visitors. Test orders are left out. The CDP takes each order’s first and last visit from Shopify. Where Shopify kept none, as with GoKwik and FlexyPe checkouts, it uses what the checkout saved. “Unpaid” is every traced order that did not come from paid media. Order value is what the CDP reports, before returns are known. {data.notes.join(' ')}</p></details>
    <Report data={data} />
  </>;
}
