import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { portfolioProjects } from '@/lib/portfolio';
import { AgilitasFilters } from '@/components/agilitas-filters';
import { getDb } from '@/lib/db';
import { mentions } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { Sidebar } from '@/components/sidebar';
import { getLocale, localeTag, setServerLocaleTag } from '@/lib/i18n';
import { AutoRefresh } from '@/components/auto-refresh';
import { ExportBar } from '@/components/export-bar';
import { getCurrentProject, getLastIngestAt, getProjects, getPulse, getRecentAlertCount } from '@/lib/data';
import { NavigationNudge } from '@/components/navigation-nudge';
import { APP_NAME } from '@/lib/brand';
import { LiveFavicon } from '@/components/live-favicon';
import { getCurrentUser } from '@/lib/auth';
import { countPeople } from '@/lib/people-insights';

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] });
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] });

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s — ${APP_NAME}`,
  },
  description: 'Social listening and media intelligence',
};

// Tutte le pagine leggono dal database a ogni richiesta: niente prerender statico.
export const dynamic = 'force-dynamic';

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const [projects, current, lastIngest, user, { hidden }] = await Promise.all([
    getProjects(), getCurrentProject(), getLastIngestAt(), getCurrentUser(), portfolioProjects(),
  ]);
  const hiddenBrands = new Set(hidden.map(({ id }) => id));
  const db = current ? await getDb() : null;
  const projectSources = db && current ? await db.selectDistinct({ source: mentions.source }).from(mentions)
    .where(eq(mentions.projectId, current.id)) : [];
  const alertCount = current ? await getRecentAlertCount(current.id) : 0;
  const peopleCount = current ? await countPeople(current.id) : 0;
  const pulse = current ? await getPulse(current.id) : { mentions24h: 0, sentiment: null };
  const stale = !lastIngest || Date.now() - lastIngest.getTime() > 2 * 3600_000;

  const demo = process.env.DEMO_MODE === '1';
  const locale = await getLocale();
  // Le date lato server seguono la lingua scelta (fmtDate legge questo tag).
  setServerLocaleTag(locale);

  return (
    <html lang={locale} className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full">
        {demo && (
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-sky-500/15 px-4 py-2 text-center text-xs text-sky-200">
            <span>🛰️ <strong>Live demo</strong> — read-only, sample data. Interactive AI features run when you self-host with your own key.</span>
          </div>
        )}
        <div className="flex min-h-screen flex-col lg:flex-row">
          <Sidebar
            projects={projects.map((p) => ({ id: p.id, name: p.name }))}
            currentId={current?.id ?? null}
            lastIngest={lastIngest?.toISOString() ?? null}
            alertCount={alertCount}
            peopleCount={peopleCount}
            user={user ? { name: user.name, role: user.role } : null}
            locale={locale}
          />
          <div className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-10 lg:py-6">
            <div className="mx-auto max-w-[1250px]">
              <div className="mb-5 flex items-start gap-2">
                <AgilitasFilters brands={projects.filter(({ id }) => id === current?.id || !hiddenBrands.has(id)).map(({ id, name, marketMode }) => ({ id, name, marketMode }))} currentId={current?.id ?? null} sources={projectSources.map(({ source }) => source)} />
                <ExportBar />
              </div>
              <NavigationNudge />
              <main>{children}</main>
            </div>
          </div>
        </div>
        <AutoRefresh stale={Boolean(current) && stale} projectId={current?.id} />
        <LiveFavicon sentiment={pulse.sentiment} alerts={alertCount} />
      </body>
    </html>
  );
}
