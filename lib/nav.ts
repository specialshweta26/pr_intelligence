import {
  CalendarCheck, LayoutDashboard, Ear, Newspaper, BarChart3, Users,
  Star, Bell, FileText, Settings, Activity, MessageSquareText, GitBranch,
  Diff, PenLine, MonitorPlay, Network, History, LayoutGrid, Lightbulb,
  MessageSquareQuote, IndianRupee, Award, Trophy, FileClock, BookOpen, LineChart,
  UserRound, Search, Shapes, Globe2, Share2, UploadCloud, Gauge, SearchCheck, FlaskConical, Podcast, PlugZap, Blocks, Target,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Le destinazioni di Agilitas Brand Intelligence, in un posto solo.
//
// Le usano il menù laterale e la ricerca rapida (⌘K): due modi di arrivare
// nello stesso posto, e nessuno dei due deve poter dimenticare una pagina.
//
// Due cose che il menù non riusciva a dire da solo:
//
//   PESO — quattro voci si aprono ogni giorno, le altre una volta al mese.
//   Un elenco dove "Dashboard" e "Stakeholder map" hanno la stessa dimensione
//   costringe a leggerle tutte per trovarne una. `primary` le distingue: si
//   legge per peso, non per posizione, e non serve un clic in più.
//
//   PARENTELA — pagine che rispondono alla stessa domanda erano quattro voci
//   diverse. Ora sono schede dentro una pagina sola: le voci del menù calano,
//   ma non si nasconde niente — le schede sono lì, visibili.
// ---------------------------------------------------------------------------

export type NavLink = {
  href: string;
  label: string;
  /** Chiave di traduzione. */
  key: string;
  icon: typeof LayoutDashboard;
  /** Aperta ogni giorno: nel menù pesa di più. */
  primary?: boolean;
  accent?: 'reviews' | 'sport' | 'wikipedia';
  /** Parole con cui la si cerca ma che non compaiono nell'etichetta. */
  also?: string[];
};

/** `collapsed` sections start closed in the menu and open when they hold the current page. */
export type NavItem = NavLink | { section: string; key: string; collapsed?: boolean };
export type NavSection = { section: string; key: string; collapsed?: boolean; links: NavLink[] };

export const NAV: NavItem[] = [
  { section: 'Overview', key: 'nav.overview' },
  { href: '/portfolio', label: 'All brands', key: 'nav.portfolio', icon: LayoutGrid, primary: true, also: ['portfolio', 'compare brands', 'company'] },
  { href: '/week', label: 'Marketing week', key: 'nav.week', icon: CalendarCheck, primary: true, also: ['weekly', 'marketing head', 'summary', 'actions', 'what to do', 'report'] },
  { href: '/', label: 'Brand overview', key: 'nav.brandOverview', icon: LayoutDashboard, primary: true },
  { href: '/themes', label: 'Themes & sentiment', key: 'nav.themes', icon: Shapes, primary: true, also: ['topics', 'tone', 'subjects'] },
  { href: '/markets', label: 'Country & language', key: 'nav.geo', icon: Globe2, primary: true, also: ['india', 'country', 'geography', 'region', 'language', 'hindi', 'market'] },
  { href: '/intelligence/evidence', label: 'Evidence explorer', key: 'nav.evidenceExplorer', icon: SearchCheck, primary: true, also: ['source evidence', 'investigate'] },
  { href: '/alerts', label: 'Alerts', key: 'nav.alerts', icon: Bell, primary: true, also: ['spike', 'warning'] },

  { section: 'Plan', key: 'nav.plan' },
  { href: '/planner', label: 'Campaign planner', key: 'nav.planner', icon: Target, primary: true, also: ['campaign', 'brief', 'opportunities', 'ideas', 'before and after', 'results', 'workspace setup', 'calendar', 'products', 'sales and stock key', 'ssa', 'cdp key', 'sign-off'] },

  { section: 'PR & media', key: 'nav.prSection' },
  { href: '/media/intelligence', label: 'PR Intelligence', key: 'nav.prIntelligence', icon: BarChart3, also: ['publications', 'editorial', 'press release', 'media coverage'] },
  { href: '/media', label: 'News monitoring', key: 'nav.newsMonitoring', icon: Newspaper, also: ['news', 'stories', 'press'] },
  { href: '/media/markets', label: 'Market coverage', key: 'nav.markets', icon: Newspaper, also: ['india', 'countries', 'events'] },
  { href: '/media/review', label: 'Coverage review', key: 'nav.coverageReview', icon: SearchCheck, also: ['triage', 'prominence', 'priority', 'dismissed'] },
  { href: '/media/outlets', label: 'Outlets', key: 'nav.outlets', icon: Newspaper, also: ['tier', 'publications', 'reach', 'audience'] },
  { href: '/media/campaigns', label: 'Pitches & placements', key: 'nav.campaigns', icon: PenLine, also: ['campaigns', 'outreach', 'coverage', 'journalists'] },
  { href: '/media/lists', label: 'Media Lists', key: 'nav.mediaLists', icon: Users, also: ['journalists', 'contacts', 'beats'] },
  { href: '/media/collection', label: 'Collection breakdown', key: 'nav.collection', icon: BarChart3, also: ['new articles', 'refresh counts', 'connector', 'feed'] },
  { href: '/emv', label: 'Media value', key: 'nav.emv', icon: IndianRupee, also: ['emv', 'earned'] },

  { section: 'Social', key: 'nav.socialSection' },
  { href: '/channels', label: 'Social channels', key: 'nav.channels', icon: Share2, primary: true, also: ['ugc', 'platforms', 'instagram', 'youtube', 'sentiment trend', 'hashtags'] },
  { href: '/youtube', label: 'YouTube', key: 'nav.youtube', icon: MonitorPlay, also: ['videos', 'creators', 'reviews', 'channels'] },
  { href: '/youtube/geography', label: 'YouTube geography', key: 'nav.youtubeGeography', icon: Globe2, also: ['india', 'creator country', 'international creators', 'geographic', 'market'] },
  { href: '/social-accounts', label: 'Handles & accounts', key: 'nav.handles', icon: Users, also: ['owned accounts', 'handles', 'Instagram', 'Facebook', 'LinkedIn', 'X'] },
  { href: '/listening', label: 'Listening', key: 'nav.listening', icon: Ear, also: ['mentions', 'post', 'stream'] },
  { href: '/insights/instagram/overview', label: 'Instagram overview', key: 'nav.instagramOverview', icon: LayoutDashboard, also: ['owned', 'earned', 'stakeholders', 'hashtags', 'tagged'] },
  { href: '/insights/instagram', label: 'Instagram performance', key: 'nav.instagram', icon: BarChart3, also: ['reach', 'reels', 'formats', 'stories', 'followers', 'engagement rate'] },
  { href: '/insights/instagram/compare', label: 'Instagram, all brands', key: 'nav.instagramCompare', icon: LayoutGrid, also: ['compare handles', 'brands'] },
  { href: '/insights/instagram/audience', label: 'Community conversations', key: 'nav.community', icon: MessageSquareText, also: ['comments', 'replies', 'dm'] },
  { href: '/audience', label: 'Audience', key: 'nav.audience', icon: Users, also: ['authors', 'communities'] },
  { href: '/content', label: 'Top content', key: 'nav.content', icon: Star, also: ['best posts', 'quality'] },
  { href: '/insights/owned', label: 'Owned vs earned', key: 'nav.owned', icon: BarChart3, also: ['share', 'brand posts'] },

  { section: 'Sales', key: 'nav.sales' },
  { href: '/attribution', label: 'Order attribution', key: 'nav.attribution', icon: IndianRupee, also: ['first touch', 'last touch', 'first visit', 'paid', 'organic', 'shopify', 'orders', 'revenue', 'acquisition'] },
  { section: 'Google Search', key: 'nav.searchSection' },
  { href: '/search', label: 'Search demand', key: 'nav.searchDemand', icon: Search, also: ['google search console', 'gsc', 'seo', 'branded', 'organic', 'intent'] },
  { href: '/search/queries', label: 'Search queries', key: 'nav.searchQueries', icon: SearchCheck, also: ['keywords', 'ranking', 'position', 'ctr', 'rising'] },
  { href: '/search/pages', label: 'Landing pages', key: 'nav.searchPages', icon: FileText, also: ['page', 'seo', 'website'] },
  { href: '/search/impact', label: 'PR impact on search', key: 'nav.searchImpact', icon: LineChart, also: ['campaign', 'lift', 'correlation'] },

  { section: 'Analyze', key: 'nav.analyze', collapsed: true },
  { href: '/insights', label: 'Chart library', key: 'nav.chartLibrary', icon: LayoutGrid, also: ['charts', 'galaxy', 'map', 'emotions', 'flow'] },
  { href: '/intelligence', label: 'Metric explorer', key: 'nav.metricExplorer', icon: BarChart3, also: ['overview', 'auditable metrics'] },
  { href: '/benchmark', label: 'Benchmark', key: 'nav.benchmark', icon: BarChart3, also: ['competitors', 'share of voice', 'sov', 'trends'] },
  { href: '/changes', label: 'What changed', key: 'nav.changes', icon: Diff, also: ['diff', 'since'] },
  { href: '/kpi', label: 'KPIs & reliability', key: 'nav.kpi', icon: Gauge, also: ['kpi', 'nss', 'net sentiment', 'soe', 'share of engagement', 'engagement rate', 'affidabilità', 'reliability', 'formule', 'glossario', 'analisi critica'] },
  { href: '/measures', label: 'Measures & people', key: 'nav.measures', icon: LineChart, also: ['people', 'personal branding', 'followers', 'metrics', 'spreadsheet'] },
  { href: '/graph', label: 'Studio Graph', key: 'nav.graph', icon: Shapes, also: ['chart builder', 'axes'] },
  { href: '/pov', label: 'Point of View', key: 'nav.pov', icon: Lightbulb, also: ['thesis', 'pov'] },
  { href: '/riscontri', label: 'Facts & checks', key: 'nav.facts', icon: SearchCheck, also: ['fact check', 'verifiche', 'bufale', 'disinformazione', 'studi clinici', 'clinical trials', 'evidenze', 'podcast', 'riscontri', 'hype'] },
  { href: '/story', label: 'Story & stakeholders', key: 'nav.story', icon: GitBranch, also: ['narratives', 'timeline', 'stakeholders', 'messages', 'pull-through'] },
  { href: '/ask', label: 'Ask the data', key: 'nav.ask', icon: MessageSquareText, also: ['question', 'chat'] },

  { section: 'Reports & content', key: 'nav.createSection', collapsed: true },
  { href: '/report', label: 'Custom report', key: 'nav.report', icon: BookOpen, also: ['pdf', 'export', 'pages'] },
  { href: '/brief', label: 'Daily brief', key: 'nav.brief', icon: FileText },
  { href: '/studio', label: 'Content Studio', key: 'nav.studio', icon: PenLine, also: ['ideas', 'hooks', 'copy'] },
  { href: '/tv', label: 'War Room', key: 'nav.tv', icon: MonitorPlay, also: ['wall', 'screen'] },

  { section: 'Setup', key: 'nav.setup', collapsed: true },
  { href: '/settings', label: 'Projects', key: 'nav.settings', icon: Settings, also: ['sources', 'keys', 'budget', 'delete'] },
  { href: '/data-health', label: 'Data health', key: 'nav.dataHealth', icon: Activity, also: ['refresh history', 'queue', 'worker', 'sources failing', 'gaps', 'catch-up'] },
  { href: '/youtube/health', label: 'YouTube collection', key: 'nav.youtubeHealth', icon: Activity, also: ['backfill', 'quota', 'coverage', 'youtube setup', 'keywords'] },
  { href: '/query', label: 'Queries', key: 'nav.query', icon: Blocks, also: ['query', 'keywords', 'parole chiave', 'booleana', 'boolean', 'competitor', 'mattoncini', 'ricerca'] },
  { href: '/import', label: 'Import a file', key: 'nav.import', icon: UploadCloud, also: ['excel', 'csv', 'upload', 'sheet'] },
  { href: '/mcp', label: 'MCP', key: 'nav.mcp', icon: PlugZap, also: ['claude', 'copilot', 'model context protocol', 'token', 'prompt', 'libreria', 'agent'] },

  { section: 'Beyond mentions', key: 'nav.beyondSection', collapsed: true },
  { href: '/reviews', label: 'Reviews', key: 'nav.reviews', icon: Award, accent: 'reviews', also: ['stars', 'app store', 'yelp'] },
  { href: '/sport', label: 'Sport', key: 'nav.sport', icon: Trophy, accent: 'sport', also: ['matches', 'club'] },
  { href: '/wikipedia', label: 'Wikipedia', key: 'nav.wikipedia', icon: FileClock, accent: 'wikipedia', also: ['edits', 'revert'] },
];

export const NAV_SECTIONS = NAV.reduce<NavSection[]>((sections, item) => {
  if ('section' in item) sections.push({ ...item, links: [] });
  else sections.at(-1)!.links.push(item);
  return sections;
}, []);

/** Le sole destinazioni, senza le intestazioni di sezione. */
export const NAV_LINKS = NAV.filter((i): i is NavLink => 'href' in i);

/**
 * Le pagine che ora vivono come schede dentro un'altra.
 *
 * Restano raggiungibili al loro indirizzo — un link salvato non deve morire
 * per una riorganizzazione del menù — e la ricerca continua a trovarle.
 */
export const NAV_TABS: NavLink[] = [
  { href: '/narratives', label: 'Narratives', key: 'nav.narratives', icon: GitBranch },
  { href: '/timeline', label: 'Timeline', key: 'nav.timeline', icon: History },
  { href: '/stakeholders', label: 'Stakeholder map', key: 'nav.stakeholders', icon: Network },
  { href: '/messages', label: 'Message pull-through', key: 'nav.messages', icon: MessageSquareQuote },
  { href: '/people', label: 'People', key: 'nav.people', icon: UserRound },
  { href: '/verifiche', label: 'Fact checks', key: 'nav.factchecks', icon: SearchCheck, also: ['fact check', 'bufale', 'debunk'] },
  { href: '/evidenze', label: 'Clinical trials', key: 'nav.trials', icon: FlaskConical, also: ['clinicaltrials', 'studi clinici', 'farmaci'] },
  { href: '/podcast', label: 'Podcasts', key: 'nav.podcasts', icon: Podcast, also: ['audio', 'episodi'] },
];

/** Tutto ciò che la ricerca rapida può aprire. */
export const SEARCHABLE: NavLink[] = [...NAV_LINKS, ...NAV_TABS];
