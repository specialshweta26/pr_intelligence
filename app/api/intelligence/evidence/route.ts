import { resolveIntelligenceContext } from '@/lib/intelligence-context';
import { getIntelligenceEvidence, intelligenceEvidenceOptions } from '@/lib/intelligence-query';

function csvCell(value: unknown) {
  let text = value instanceof Date ? value.toISOString() : String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const context = await resolveIntelligenceContext(params);
  if (!context) return new Response(null, { status: 404 });
  const options = intelligenceEvidenceOptions(params);
  const data = await getIntelligenceEvidence(context, { ...options, page: 1 }, 5000);
  const columns = ['id', 'kind', 'source', 'channel', 'title', 'preview', 'author', 'url', 'published_at', 'collected_at',
    'country', 'language', 'sentiment', 'topics', 'format', 'reported_interactions'];
  const rows = data.rows.map((row) => [row.item_id, row.kind, row.platform, row.channel, row.title, row.preview, row.author,
    row.url, row.published_at, row.collected_at, row.country, row.language, row.sentiment, row.topics.join(', '), row.format, row.interactions]);
  return new Response([columns, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="agilitas-brand-intelligence-evidence.csv"',
      'Cache-Control': 'private, no-store',
    },
  });
}
