import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { agilitasParams } from '@/lib/agilitas-scope';
import { desc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { studioCharts } from '@/lib/db/schema';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getCurrentProject } from '@/lib/data';
import { PageHeader, EmptyState } from '@/components/ui';
import { StudioGraph } from '@/components/studio-graph';
import { projectCoverage } from '@/lib/one8-coverage';

export const metadata = { title: 'Studio Graph' };
export const dynamic = 'force-dynamic';

// ---------------------------------------------------------------------------
// Studio Graph: il grafico che non era previsto.
//
// Tutto il resto di Agilitas Brand Intelligence risponde a domande decise da noi. Qui la domanda la
// fa l'utente, scegliendo i tre assi fra i campi che il suo progetto contiene
// davvero — quelli del listening e quelli arrivati dai fogli di calcolo, nello
// stesso elenco, perché a chi guarda non importa da dove viene un numero.
// ---------------------------------------------------------------------------

export default async function GraphPage({ searchParams }: {
  searchParams: Promise<{ chart?: string; preset?: string }>;
}) {
  const project = await getCurrentProject();
  if (!project) {
    return (
      <div className="space-y-4">
        <PageHeader title="Studio Graph" subtitle="Build a chart from your project data." />
        <EmptyState message="Choose a project in the sidebar to see its fields." />
      </div>
    );
  }
  if (!isAdmin(await getCurrentUser())) {
    return (
      <div className="space-y-4">
        <PageHeader title="Studio Graph" subtitle="Build a chart from your project data." />
        <EmptyState message="Administrators can build charts. Saved charts are available in custom reports." />
      </div>
    );
  }

  // ?chart=<id> apre un grafico preciso: è il modo in cui ci si arriva
  // dall'hub degli insight, dove ogni scheda è un grafico salvato.
  const [sp, scope] = await Promise.all([searchParams, getAgilitasScope()]);
  const wanted = Number(sp.chart);
  const db = await getDb();
  const rows = await db.select().from(studioCharts)
    .where(eq(studioCharts.projectId, project.id))
    .orderBy(desc(studioCharts.updatedAt));
  const saved = wanted ? rows.filter((r) => r.id === wanted) : rows.slice(0, 1);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Studio Graph"
        subtitle="Choose the axes and chart type. For geographic coverage, use Country on the X axis and Source on the Z axis."
      />
      <StudioGraph key={project.id} agilitasQuery={scope ? agilitasParams(scope).toString() : undefined} coverageRevision={projectCoverage(project).revision} preset={sp.preset === 'map' ? 'map' : undefined} initial={saved[0]
        ? { id: saved[0].id, title: saved[0].title, spec: saved[0].spec as never }
        : undefined} />
    </div>
  );
}
