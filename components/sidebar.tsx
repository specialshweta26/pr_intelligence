'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, Menu, X, UserCog, LogOut, UserCircle2 } from 'lucide-react';
import { RefreshButton } from './refresh-button';
import { Brand } from './brand';
import { tFor, type Locale } from '@/lib/i18n-dict';
import { NAV_LINKS, NAV_SECTIONS } from '@/lib/nav';
import { CommandPalette, CommandHint } from './command-palette';
import { brandName } from '@/lib/brand-name';
import { carriedScope, mergeAgilitasParams, agilitasPage, agilitasParams, readAgilitasScope } from '@/lib/agilitas-scope';

// Menu organizzato per INTENZIONE (cosa stai facendo), non per tecnologia:
// monitorare → analizzare → interpretare → produrre → configurare.
// I 16 insight non stanno più in elenco: vivono nell'hub /insights, raggruppati
// per tema. Così il menu resta leggibile e ogni grafico è spiegato dove sta.
//
// In fondo, staccate da una riga, le sezioni che NON sono un'intenzione ma un
// mondo di dati a sé: hanno fonti proprie, tabelle proprie e un'analisi che non
// passa dalle mention. Tenerle nell'elenco principale le faceva sembrare un
// altro modo di guardare le stesse cose, che non sono.
const ACCENT: Record<string, string> = {
  reviews: 'text-emerald-400/80',
  sport: 'text-amber-400/80',
  wikipedia: 'text-slate-400',
};



type Props = {
  projects: { id: number; name: string }[];
  currentId: number | null;
  lastIngest: string | null;
  alertCount?: number;
  /** Quante persone ha il progetto: il menù lo dice, altrimenti non si trovano. */
  peopleCount?: number;
  user?: { name: string; role: string } | null;
  locale?: Locale;
};

export function Sidebar({ projects, currentId, lastIngest, alertCount = 0, peopleCount = 0, user = null, locale = 'en' }: Props) {
  const t = tFor(locale);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  async function logout() {
    await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ logout: true }),
    });
    window.location.href = '/login';
  }

  const userBlock = user && (
    <div className="border-t border-[var(--border)] pt-2">
      <div className="flex items-center gap-1 px-2 py-1">
        <UserCircle2 className="mr-1 size-5 shrink-0 text-slate-500" />
        <p className="min-w-0 flex-1 truncate text-xs font-medium text-slate-300">{user.name}
          <span className="block text-[11px] font-normal text-slate-500">{user.role === 'admin' ? t('nav.admin', 'Admin') : t('nav.member', 'Member')}</span></p>
        <Link href="/impostazioni/account" onClick={() => setOpen(false)} title={t('nav.account', 'Settings')} aria-label={t('nav.account', 'Settings')}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200"><UserCog className="size-4" /></Link>
        <button type="button" onClick={logout} title={t('nav.logout', 'Log out')} aria-label={t('nav.logout', 'Log out')}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-red-300"><LogOut className="size-4" /></button>
      </div>
    </div>
  );

  return (
    <>
      <CommandPalette locale={locale} />

      {/* Header mobile/tablet (sotto lg) */}
      <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-[var(--border)] bg-[#0c1226]/95 px-4 py-2.5 backdrop-blur lg:hidden">
        <button onClick={() => setOpen(true)} aria-label="Open menu"
          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10">
          <Menu className="size-5" />
        </button>
        <Brand size="sm" />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <ProjectSelect projects={projects} currentId={currentId} compact />
        </div>
      </header>

      {/* Drawer mobile */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col gap-4 overflow-y-auto bg-[#0c1226] px-3 py-4 shadow-2xl">
            <div className="flex items-center gap-2 px-2">
              <Brand />
              <button onClick={() => setOpen(false)} aria-label="Close menu"
                className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-white/10">
                <X className="size-5" />
              </button>
            </div>
            <CommandHint locale={locale} />
            <NavLinks pathname={pathname} alertCount={alertCount} peopleCount={peopleCount} t={t} onNavigate={() => setOpen(false)} />
            {userBlock}
            <FooterBlock lastIngest={lastIngest} />
          </div>
        </div>
      )}

      {/* Sidebar desktop (da lg in su) */}
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col gap-3 border-r border-[var(--border)] bg-[#0c1226] px-3 py-5 lg:flex">
        <div className="px-2 [&_span_span_span:last-child]:block">
          <Brand />
        </div>
        <CommandHint locale={locale} />
        <NavLinks pathname={pathname} alertCount={alertCount} peopleCount={peopleCount} t={t} />
        <div className="mt-auto flex flex-col gap-3">
          {userBlock}
          <FooterBlock lastIngest={lastIngest} />
        </div>
      </aside>
    </>
  );
}

function ProjectSelect({ projects, currentId, compact }: {
  projects: Props['projects']; currentId: number | null; compact?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const scope = readAgilitasScope(new URLSearchParams(params));
  const selectedId = projects.some(({ id }) => id === scope?.brand) ? scope?.brand : currentId;
  if (projects.length === 0) return null;
  return (
    <select
      value={selectedId ?? undefined}
      onChange={(e) => {
        document.cookie = `sr_project=${e.target.value};path=/;max-age=31536000`;
        if (scope) {
          const target = new URLSearchParams(params);
          for (const key of ['campaign', 'account', 'event', 'ids', 'page', 'pagina']) target.delete(key);
          for (const [key, value] of agilitasParams({ ...scope, market: undefined, brand: Number(e.target.value) })) target.set(key, value);
          window.location.assign(`${pathname}?${target}`);
        }
        else router.refresh();
      }}
      className={`rounded-lg border border-[var(--border)] bg-[var(--panel)] text-sm outline-none ${
        compact ? 'max-w-[38vw] truncate px-2 py-1 text-xs' : 'mx-1 w-[calc(100%-0.5rem)] truncate px-2 py-1.5'
      }`}
    >
      {projects.map((p) => (
        <option key={p.id} value={p.id}>{brandName(p.name)}</option>
      ))}
    </select>
  );
}

const pageParents: Record<string, string> = {
  '/verifiche': '/riscontri', '/evidenze': '/riscontri', '/podcast': '/riscontri',
  '/narratives': '/story', '/timeline': '/story', '/stakeholders': '/story', '/messages': '/story', '/people': '/measures',
};

/**
 * Il menù, letto per PESO.
 *
 * Le voci non sono tutte uguali: quattro si aprono ogni giorno, le altre una
 * volta al mese. Un elenco che le disegna identiche costringe a leggerle tutte
 * per trovarne una. Qui le principali sono più grandi e con l'icona; le altre
 * restano al loro posto, più piccole e in grigio. Non si nasconde niente e non
 * serve un clic in più: cambia solo quanto pesano sull'occhio.
 */
function NavLinks({ pathname, alertCount = 0, peopleCount = 0, t, onNavigate }: {
  pathname: string; alertCount?: number; peopleCount?: number;
  t: (k: string, f: string) => string; onNavigate?: () => void;
}) {
  const params = useSearchParams();
  const scope = carriedScope(pathname, readAgilitasScope(new URLSearchParams(params)));
  // A page belongs to the link with the longest matching address, so "/insights/instagram"
  // lights its own entry and "/insights/flow" lights the chart library.
  const parent = pageParents[pathname] ?? pathname;
  const current = NAV_LINKS.filter(({ href }) => parent === href || (href !== '/' && parent.startsWith(`${href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto">
      {NAV_SECTIONS.map(({ section, key: sectionKey, collapsed, links }) => {
        const entries = links.map(({ href, label, key, icon: Icon, primary, accent }) => {
          const active = href === current;
          return (
          <Link
            key={href}
            href={scope && agilitasPage(href) ? `${href}?${mergeAgilitasParams(new URLSearchParams(), agilitasParams(scope))}` : href}
            onClick={onNavigate}
            className={`flex items-center gap-2.5 rounded-lg transition-colors ${
              primary ? 'px-3 py-1.5 text-[15px]' : 'py-1 pl-3 pr-3 text-[13px]'
            } ${
              active
                ? 'bg-sky-500/15 font-medium text-sky-300'
                : primary
                  ? 'text-slate-300 hover:bg-white/5 hover:text-slate-100'
                  : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
            }`}
          >
            {primary || accent
              ? <Icon className={`size-4 shrink-0 ${!active && accent ? ACCENT[accent] : ''}`} />
              // Le voci di tutti i giorni portano l'icona; le altre no. Con
              // venti icone tutte accese nessuna aiuta più a distinguere.
              : <span className="ml-[3px] mr-[7px] size-[3px] shrink-0 rounded-full bg-current opacity-40" />}
            <span className="truncate">{t(key, label)}</span>
            {/* Le persone stanno dentro questa voce come scheda: senza il
                numero, un progetto che ne contiene quindici sembra non averne
                nessuna — e la pagina non la cerca più nessuno. */}
            {href === '/measures' && peopleCount > 0 && (
              <span title={`${peopleCount} people in this project`}
                className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-white/10 px-1.5 text-[11px] font-semibold text-slate-300">
                {peopleCount}
              </span>
            )}
            {href === '/alerts' && alertCount > 0 && (
              <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500/90 px-1.5 text-[11px] font-bold text-white">
                {alertCount > 9 ? '9+' : alertCount}
              </span>
            )}
          </Link>
          );
        });
        const holdsPage = links.some(({ href }) => href === current);
        const heading = 'px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500';
        return collapsed ? <details key={`${sectionKey}:${holdsPage}`} open={holdsPage} className="group mt-2">
          <summary className={`${heading} flex cursor-pointer list-none items-center gap-1 py-1 hover:text-slate-300`}>
            {t(sectionKey, section)}<ChevronRight className="ml-auto size-3 transition group-open:rotate-90" />
          </summary>
          <div className="flex flex-col gap-px">{entries}</div>
        </details> : <div key={sectionKey} className="mt-3 flex flex-col gap-px first:mt-0">
          <p className={`${heading} mb-1`}>{t(sectionKey, section)}</p>{entries}
        </div>;
      })}
    </nav>
  );
}

function FooterBlock({ lastIngest }: { lastIngest: string | null }) {
  return (
    <div className="mt-auto flex flex-col gap-2 px-1">
      <RefreshButton />
      <p className="px-1 text-[11px] leading-4 text-slate-500">
        {lastIngest
          ? `Last update: ${new Date(lastIngest).toLocaleString('en-US', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
          : 'No data collected yet'}
      </p>
    </div>
  );
}
