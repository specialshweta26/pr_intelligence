import { one8LeadLabels } from '@/lib/one8-coverage';
import type { BrandEvent } from '@/lib/brand-events';
import { sourceLabel } from '@/lib/source-label';

export const ONE8_BRIEF_EVENT_DAYS = 90;
export const BRAND_BRIEF_EVENT_DAYS = 30;

export function briefEvents(events: BrandEvent[]) {
  return events.map(({ title, lead, counts, sources, one8 }) => ({ title, lead, counts, sources, one8 }));
}

export type BriefEvents = ReturnType<typeof briefEvents>;

const format = new Intl.NumberFormat('en-IN');
const quantity = (n: number, singular: string, plural = `${singular}s`) => `${format.format(n)} ${n === 1 ? singular : plural}`;
const split = ({ kohli, brand, unclear }: BrandEvent['counts']) => `${kohli} Kohli-led, ${brand} brand-led, ${unclear} mixed or unclear`;

function markdownText(value: string) {
  return value.replace(/\s+/g, ' ').replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!)
    .replace(/[\\`*_\[\]|]/g, '\\$&');
}

export function formatBriefEvents(events: BriefEvents, days: number): string {
  const heading = `## Event coverage and engagement · Last ${days} days`;
  if (!events.length) return `${heading}\n\nNo event coverage matched the brand's saved queries in this window.`;

  const sections = events.map(({ title, lead, counts, sources, one8 }) => {
    const articles = sources.reduce((sum, source) => sum + source.articles, 0);
    const posts = sources.reduce((sum, source) => sum + source.posts, 0);
    const badge = lead ? one8LeadLabels[lead] : 'Related coverage only';
    const lines = sources.map(({ source, articles, posts, related, items, counts: sourceCounts, interactions }) => {
      const coverage = [articles ? quantity(articles, 'article') : '', posts ? quantity(posts, 'post') : ''].filter(Boolean).join(', ');
      const { likes, comments, shares, views, measuredItems } = interactions;
      const counts = [likes === null ? '' : quantity(likes, 'like'), comments === null ? '' : quantity(comments, 'comment'),
        shares === null ? '' : quantity(shares, 'share')].filter(Boolean).join(', ');
      const engagement = measuredItems
        ? `${quantity((likes ?? 0) + (comments ?? 0) + (shares ?? 0), 'interaction')} (${counts})${measuredItems < items ? `, reported on ${measuredItems} of ${items} items` : ''}`
        : 'interactions unavailable';
      const exposure = views === null ? '' : ` · ${format.format(views)} views / impressions`;
      return `- **${markdownText(sourceLabel(source))}** — ${coverage}${related ? ` (${related} related)` : ''} · ${engagement}${exposure}${one8 ? ` · ${split(sourceCounts)}` : ''}.`;
    });
    return `### ${markdownText(title)}\n\n${one8 ? `**${badge}** · ` : ''}${quantity(articles, 'unique article')} · ${quantity(posts, 'post')}${one8 ? ` · ${split(counts)}` : ''}.\n\n${lines.join('\n')}`;
  });
  const attribution = events.some(({ one8 }) => one8)
    ? 'Lead is estimated from headlines and captions. Event labels reflect direct coverage. Related product posts count toward the source totals.\n\n' : '';
  return `${heading}\n\n${attribution}${sections.join('\n\n')}`;
}
