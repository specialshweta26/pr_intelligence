import { getCurrentProject } from '@/lib/data';
import { getCampaignActivity, getCampaigns, positiveId } from '@/lib/media-relations';
import { one8LeadLabels } from '@/lib/one8-coverage';
import { isDemoMode } from '@/lib/session';

function cell(value: string) {
  const escaped = /^(?:\s*[=+\-@]|[\t\r\n])/.test(value) ? `'${value}` : value;
  return `"${escaped.replaceAll('"', '""')}"`;
}

export async function GET(request: Request) {
  const project = await getCurrentProject();
  const params = new URL(request.url).searchParams;
  if (isDemoMode() || !project || project.id !== positiveId(params.get('project'))) {
    return new Response('Project unavailable.', { status: 404 });
  }
  const campaign = (await getCampaigns(project.id)).find(({ id }) => id === positiveId(params.get('campaign')));
  if (!campaign) return new Response('Campaign unavailable.', { status: 404 });
  const { pitches, placements } = await getCampaignActivity(project.id, campaign.id);
  const pitchSubjects = new Map(pitches.map(({ id, subject }) => [id, subject]));
  const rows = [
    ['Campaign', 'Event', 'Article', 'Publication', 'URL', 'Published (UTC)', 'Lead', 'Confirmed (UTC)', 'Linked pitch'],
    ...placements.map((row) => [
      campaign.name, row.eventTitle, row.title, row.outlet, row.url ?? '', row.publishedAt.toISOString(),
      row.lead ? one8LeadLabels[row.lead] : '', row.confirmedAt.toISOString(), row.pitchId ? pitchSubjects.get(row.pitchId) ?? '' : '',
    ]),
  ];
  return new Response(rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="agilitas-brand-intelligence-campaign-${campaign.id}-placements.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
