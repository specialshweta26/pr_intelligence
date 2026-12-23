import {
  pgTable, serial, text, integer, real, jsonb, timestamp, date, boolean, primaryKey, doublePrecision, bigint, unique, index, uniqueIndex, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export type Engagement = {
  likes?: number; comments?: number; shares?: number; views?: number;
};

export const instagramAudienceItems = pgTable('instagram_audience_items', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  itemKey: text('item_key').notNull(),
  source: text('source').$type<import('@/lib/instagram-audience-topics').AudienceSource>().notNull(),
  mentioned: boolean('mentioned').notNull().default(false),
  mediaId: text('media_id'),
  format: text('format').$type<import('@/lib/instagram-formats').InstagramFormat>().notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  sentiment: text('sentiment').$type<import('@/lib/instagram-audience-topics').AudienceSentiment>().notNull(),
  topics: jsonb('topics').$type<import('@/lib/instagram-audience-topics').AudienceTopic[]>().notNull(),
  /** Public text only. Direct messages are private, so theirs is never stored. */
  body: text('body'),
  /** Username of a public comment or tagged post, when Meta shares it. Never set for direct messages. */
  author: text('author'),
  /** Link, format and public counters of a post that tags the brand. */
  details: jsonb('details').$type<import('@/lib/instagram-audience').TaggedDetails>(),
}, (table) => [primaryKey({ columns: [table.projectId, table.accountId, table.itemKey] })]);

/** Public counters of people who tagged a brand. They are empty when Meta does not share them. */
export const instagramProfiles = pgTable('instagram_profiles', {
  /** In lower case. */
  username: text('username').primaryKey(),
  followers: integer('followers'),
  following: integer('following'),
  posts: integer('posts'),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
});

/** Account figures per Meta reporting day, named by the date on which the day ends. */
export const instagramDays = pgTable('instagram_days', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  day: date('day').notNull(),
  metrics: jsonb('metrics').$type<import('@/lib/instagram-insights').DayMetrics>().notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
}, (table) => [primaryKey({ columns: [table.projectId, table.accountId, table.day] })]);

/** Stories saved while they were live, with the last figures Meta gave. */
export const instagramStories = pgTable('instagram_stories', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  storyId: text('story_id').notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  mediaType: text('media_type').$type<'image' | 'video'>().notNull(),
  caption: text('caption'),
  url: text('url'),
  metrics: jsonb('metrics').$type<import('@/lib/instagram-insights').StoryMetrics>().notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
}, (table) => [primaryKey({ columns: [table.projectId, table.accountId, table.storyId] })]);

/** Meta ad accounts of a brand. An account belongs to one brand, so its spend is never counted twice. */
export const adAccounts = pgTable('ad_accounts', {
  accountId: text('account_id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  /** The Instagram handle whose Meta token reads this account. */
  handle: text('handle').notNull(),
  name: text('name').notNull(),
  currency: text('currency').notNull(),
  timezone: text('timezone').notNull(),
  /** When each day was last read, in the account's own calendar. A day without ads is read too. */
  days: jsonb('days').$type<Record<string, string>>().notNull().default({}),
  issue: text('issue'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
});

export const ads = pgTable('ads', {
  adId: text('ad_id').primaryKey(),
  accountId: text('account_id').notNull().references(() => adAccounts.accountId, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  campaignId: text('campaign_id').notNull(),
  campaign: text('campaign').notNull(),
  adset: text('adset').notNull(),
  status: text('status'),
  createdAt: timestamp('created_at', { withTimezone: true }),
  url: text('url'),
});

/** What one ad did on one day on one Meta platform. These figures can be added up; people reached cannot, so reach is not stored. */
export const adDays = pgTable('ad_days', {
  adId: text('ad_id').notNull().references(() => ads.adId, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  platform: text('platform').notNull(),
  spend: doublePrecision('spend').notNull(),
  impressions: doublePrecision('impressions').notNull(),
  clicks: doublePrecision('clicks').notNull(),
  purchases: doublePrecision('purchases').notNull(),
  value: doublePrecision('value').notNull(),
}, (table) => [primaryKey({ columns: [table.adId, table.day, table.platform] })]);

export const instagramOwnedAccounts = pgTable('instagram_owned_accounts', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  username: text('username'),
  credential: text('credential'),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.projectId, table.accountId] })]);

export const socialAccounts = pgTable('social_accounts', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  platform: text('platform').$type<'facebook' | 'linkedin' | 'x'>().notNull(),
  identifier: text('identifier').notNull(),
  label: text('label'),
  credential: text('credential'),
  sharedCredential: boolean('shared_credential').notNull().default(false),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  refreshedAt: timestamp('refreshed_at', { withTimezone: true }),
  issue: text('issue'),
  followers: integer('followers'),
  providerId: text('provider_id'),
  posts: jsonb('posts').$type<Record<string, import('@/lib/social-account-platforms').AccountPost>>().notNull().default({}),
});

// One reading per metric and IST day. Accounts and posts are refreshed in place elsewhere, so this
// is the only record of how their counters moved.
export const metricHistory = pgTable('metric_history', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  entity: text('entity').$type<'account' | 'account_post' | 'mention'>().notNull(),
  entityKey: text('entity_key').notNull(),
  metric: text('metric').notNull(),
  day: date('day').notNull(),
  value: doublePrecision('value').notNull(),
  source: text('source').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
}, (table) => [primaryKey({ columns: [table.projectId, table.entity, table.entityKey, table.metric, table.day] })]);

// Publications rated by the team, shared by every brand. `key` is the folded publication name.
export const outlets = pgTable('outlets', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  tier: integer('tier'),
  category: text('category'),
  audience: integer('audience'),
  audienceSource: text('audience_source'),
  /** Pages a visit views, from the same measurement as the audience. */
  pagesPerVisit: real('pages_per_visit'),
  /** Percentage of visits from India. */
  indiaShare: real('india_share'),
  /** Percentage of visits that view one page and leave. Shown for context; it does not lower reach. */
  bounceRate: real('bounce_rate'),
  /** Average visit duration, in seconds. */
  visitDuration: integer('visit_duration'),
  /** Unique monthly visitors, when the measurement gives them. Otherwise they are worked out from visits. */
  uniqueVisitors: integer('unique_visitors'),
  /** The outlet's website, such as livemint.com. Articles from it count as this outlet whatever name their feed gives. */
  domain: text('domain'),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Quality = {
  score: number; relevance: number; virality: number;
  risk: 'low' | 'medium' | 'high'; note?: string;
};

/** One refresh of a brand: when it was asked for, collected and analysed, and what it found. */
export const refreshRuns = pgTable('refresh_runs', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  /** manual, daily or hashtags. */
  trigger: text('trigger').notNull(),
  /** queued, collecting, analysing, done, partial (collected, analysis failed) or failed. */
  status: text('status').notNull().default('queued'),
  queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  collectedAt: timestamp('collected_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  inserted: integer('inserted'),
  analysed: integer('analysed'),
  error: text('error'),
}, (table) => [index('refresh_runs_project_idx').on(table.projectId, table.queuedAt)]);

/** Where each source stopped reading, for each brand and search term. */
export const sourceCursors = pgTable('source_cursors', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  source: text('source').notNull(),
  /** The search term, a plan query's term, or a competitor's term. */
  term: text('term').notNull(),
  lastOkAt: timestamp('last_ok_at', { withTimezone: true }),
  lastTryAt: timestamp('last_try_at', { withTimezone: true }),
  lastCount: integer('last_count'),
  lastError: text('last_error'),
}, (table) => [primaryKey({ columns: [table.projectId, table.source, table.term] })]);

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('member'), // 'admin' | 'member'
  // AI attiva per i progetti di questo utente (admin sempre true).
  // I membri restano "dormienti" finché l'admin non li accende (serve budget).
  aiEnabled: integer('ai_enabled').notNull().default(0),
  mustChangePassword: integer('must_change_password').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type KeyMessage = { id: string; text: string; terms: string[] };

export const projects = pgTable('projects', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  // 'listening' = raccolta automatica da fonti web; 'upload' = ingestion di file
  // (Excel/CSV) caricati dall'utente, nessuno scraping; 'talkwalker' = i dati
  // arrivano dall'API Talkwalker aziendale, unica fonte attiva del progetto.
  mode: text('mode').notNull().default('listening'),
  /** Id del progetto Talkwalker da interrogare (solo mode='talkwalker'). */
  talkwalkerProject: text('talkwalker_project'),
  /** Topic Talkwalker da cui prendere i documenti; vuoto = tutto il progetto. */
  talkwalkerTopics: jsonb('talkwalker_topics').$type<string[]>().notNull().default([]),
  /**
   * Che cosa seguire negli studi clinici: farmaci, condizioni, sponsor.
   * Vuoto = la sezione è spenta. Non si riusano le parole chiave del progetto:
   * "Juventus" o "Bitcoin" in un registro di studi clinici trovano solo rumore.
   */
  evidenceTerms: jsonb('evidence_terms').$type<string[]>().notNull().default([]),
  /**
   * Il piano d'ascolto: concetti e query costruiti dalla richiesta in
   * linguaggio naturale (lib/query-plan). Null = progetto con la vecchia
   * query a tre campi, che resta valida finché il piano non viene salvato.
   */
  queryPlan: jsonb('query_plan').$type<import('@/lib/query-plan').QueryPlan>(),
  // Proprietario del progetto (chi lo ha creato); null = legacy/condiviso a tutti
  ownerId: integer('owner_id'),
  // 'private' = solo il proprietario e l'admin; 'shared' = tutto il team lo vede
  visibility: text('visibility').notNull().default('private'),
  // Query booleana: keywords = OR (almeno uno), allTerms = AND (tutti),
  // excludeTerms = NOT (nessuno)
  keywords: jsonb('keywords').$type<string[]>().notNull().default([]),
  allTerms: jsonb('all_terms').$type<string[]>().notNull().default([]),
  excludeTerms: jsonb('exclude_terms').$type<string[]>().notNull().default([]),
  languages: jsonb('languages').$type<string[]>().notNull().default([]),
  // Codici paese ISO (es. IT, US): filtra le fonti news per area geografica
  countries: jsonb('countries').$type<string[]>().notNull().default([]),
  /** Which market the pages open on: `all`, `strict` or `home` (lib/markets). */
  marketMode: text('market_mode').$type<import('@/lib/markets').MarketMode>().notNull().default('all'),
  /** Messaggi chiave del progetto: si misura quanto vengono ripresi (pull-through). */
  keyMessages: jsonb('key_messages').$type<KeyMessage[]>().notNull().default([]),
  // Canali Telegram pubblici da sorvegliare (username senza @)
  telegramChannels: jsonb('telegram_channels').$type<string[]>().notNull().default([]),
  // Feed RSS/Atom personalizzati da seguire (URL)
  rssFeeds: jsonb('rss_feeds').$type<string[]>().notNull().default([]),
  instagramHashtags: jsonb('instagram_hashtags').$type<string[]>(),
  // Tono di voce del brand, usato dal Content Studio
  brandVoice: text('brand_voice'),
  // Area semantica: descrizione del tema in linguaggio naturale; genera i
  // termini di ricerca via AI e guida il giudizio di rilevanza (stelle)
  semanticContext: text('semantic_context'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const benchmarkEntities = pgTable('benchmark_entities', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  name: text('name').notNull(),
  keywords: jsonb('keywords').$type<string[]>().notNull().default([]),
  // 1 = questa entità è "il tuo brand" (il soggetto dell'analisi), non un competitor.
  isOwnBrand: integer('is_own_brand').notNull().default(0),
});

export const mediaLists = pgTable('media_lists', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mediaListContacts = pgTable('media_list_contacts', {
  id: serial('id').primaryKey(),
  listId: integer('list_id').notNull().references(() => mediaLists.id, { onDelete: 'cascade' }),
  identity: text('identity').notNull(),
  name: text('name').notNull(),
  outlet: text('outlet').notNull(),
  beat: text('beat').notNull(),
  email: text('email'),
  evidenceUrl: text('evidence_url'),
  notes: text('notes'),
});

export const prCampaigns = pgTable('pr_campaigns', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  /** The planner campaign this outreach belongs to. Every one made in the planner has exactly one. */
  planId: integer('plan_id').unique().references((): AnyPgColumn => campaignPlans.id, { onDelete: 'set null' }),
  /** Null while a planner campaign gives it its name. Read it through getCampaigns. */
  name: text('name'),
  objective: text('objective'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const prPitches = pgTable('pr_pitches', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id').notNull().references(() => prCampaigns.id, { onDelete: 'cascade' }),
  /** The approved pitch in the planner that was sent, if it was written there. */
  contentId: integer('content_id').references((): AnyPgColumn => campaignContent.id, { onDelete: 'set null' }),
  recipient: text('recipient').notNull(),
  subject: text('subject').notNull(),
  status: text('status').$type<'planned' | 'sent' | 'replied' | 'declined'>().notNull(),
  activityDate: date('activity_date').notNull(),
  notes: text('notes'),
  loggedBy: integer('logged_by').references(() => users.id, { onDelete: 'set null' }),
});

export const prPlacements = pgTable('pr_placements', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id').notNull().references(() => prCampaigns.id, { onDelete: 'cascade' }),
  pitchId: integer('pitch_id').references(() => prPitches.id, { onDelete: 'set null' }),
  coverageKey: text('coverage_key').notNull(),
  articleId: integer('article_id'),
  eventTitle: text('event_title').notNull(),
  title: text('title').notNull(),
  outlet: text('outlet').notNull(),
  url: text('url'),
  lead: text('lead').$type<'kohli' | 'brand' | 'unclear'>(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull().defaultNow(),
  confirmedBy: integer('confirmed_by').references(() => users.id, { onDelete: 'set null' }),
});

export const mentions = pgTable('mentions', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  source: text('source').notNull(),
  externalId: text('external_id').notNull(),
  url: text('url'),
  title: text('title'),
  content: text('content').notNull().default(''),
  // Articolo di testata o post social? Dedotto dalla fonte (SOURCE_KIND).
  // È la distinzione che separa una rassegna stampa dall'ascolto sociale.
  kind: text('kind').$type<'article' | 'post'>().notNull().default('post'),
  // Testo integrale dell'articolo, estratto dalla pagina. Il feed RSS dà solo
  // titolo e sommario: senza questo non si sa se il tema è il soggetto del pezzo
  // o una citazione di passaggio.
  articleText: text('article_text'),
  // Quando si è TENTATA l'estrazione (anche fallita): evita di riprovare
  // all'infinito su paywall e pagine irraggiungibili.
  articleAt: timestamp('article_at', { withTimezone: true }),
  author: text('author'),
  authorHandle: text('author_handle'),
  community: text('community'),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  language: text('language'),
  /**
   * Paese di provenienza (ISO alpha-2 minuscolo), quando si sa.
   *
   * Dichiarato dalla fonte quando la fonte lo dichiara (GDELT), altrimenti
   * dedotto dal dominio nazionale dell'indirizzo (.it, .co.uk). Resta NULL
   * quando non si sa: su una mappa un colore inventato è indistinguibile da
   * uno vero, e la lingua NON è il paese — un post in spagnolo può venire da
   * Madrid come da Città del Messico.
   */
  country: text('country'),
  /** Market and how it was found, kept up to date by Postgres (lib/markets). */
  placed: text('placed').generatedAlwaysAs(sql`'unknown:'`),
  /** A person's correction: `in`, `other` or `unknown`. */
  marketOverride: text('market_override'),
  engagement: jsonb('engagement').$type<Engagement>(),
  engagementScore: real('engagement_score').notNull().default(0),
  instagramFormat: text('instagram_format').$type<import('@/lib/instagram-formats').InstagramFormat>(),
  reach: integer('reach'),
  sentiment: text('sentiment'),
  sentimentScore: real('sentiment_score'),
  // Emozione dominante (Plutchik-lite): joy/trust/fear/anger/sadness/surprise
  emotion: text('emotion'),
  // Rilevanza AI rispetto al tema del progetto: 1-5 stelle + motivazione breve
  relevance: integer('relevance'),
  relevanceReason: text('relevance_reason'),
  // Traduzioni cache: { it: { title, content }, en: {...} } — mai ritradotte
  translations: jsonb('translations').$type<Record<string, { title?: string; content: string }>>(),
  topics: jsonb('topics').$type<string[]>(),
  entities: jsonb('entities').$type<string[]>(),
  quality: jsonb('quality').$type<Quality>(),
  /**
   * Le colonne del file che non corrispondono a nessun campo di Agilitas Brand Intelligence ma che
   * NON vanno perse: pillar editoriale, rubrica, campagna, area semantica.
   * Etichetta scelta dall'utente → valore della riga.
   */
  custom: jsonb('custom').$type<Record<string, string>>(),
  /** Le query del piano che hanno trovato questa menzione. */
  queryIds: jsonb('query_ids').$type<string[]>().notNull().default([]),
  analyzedAt: timestamp('analyzed_at', { withTimezone: true }),
  storyId: integer('story_id'),
  // Da quale file importato proviene questa mention. Senza questo legame non
  // si può rimappare o cancellare un file senza toccare il resto del progetto.
  importFileId: integer('import_file_id'),
});

export const coverageReviews = pgTable('coverage_reviews', {
  mentionId: integer('mention_id').primaryKey().references(() => mentions.id, { onDelete: 'cascade' }),
  decision: text('decision').$type<'pending' | 'included' | 'excluded'>().notNull(),
  prominence: text('prominence').$type<'headline' | 'substantial' | 'passing'>(),
  classification: text('classification').$type<'editorial' | 'release'>(),
  priority: integer('priority').notNull().default(0),
  notes: text('notes'),
  reviewedBy: integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull().defaultNow(),
});

export const stories = pgTable('stories', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  title: text('title').notNull(),
  summary: text('summary'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const alerts = pgTable('alerts', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  type: text('type').notNull(),
  severity: text('severity').notNull().default('media'),
  message: text('message').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const briefs = pgTable('briefs', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  briefDate: date('brief_date').notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const apiUsage = pgTable('api_usage', {
  id: serial('id').primaryKey(),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  model: text('model').notNull(),
  purpose: text('purpose').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  costUsd: real('cost_usd').notNull().default(0),
});

export const meta = pgTable('meta', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>(),
});

// Trend emergenti: temi la cui velocità di crescita è anomala
export const trends = pgTable('trends', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  topic: text('topic').notNull(),
  n24: integer('n24').notNull(),
  baseline: real('baseline').notNull(),
  score: real('score').notNull(),
  explanation: text('explanation'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Narrazioni rilevate (cluster di messaggi che spingono la stessa tesi)
export const narratives = pgTable('narratives', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  title: text('title').notNull(),
  description: text('description'),
  stance: text('stance'),
  coordinated: integer('coordinated').notNull().default(0),
  accounts: jsonb('accounts').$type<string[]>().notNull().default([]),
  // Id delle mention che compongono la narrazione (per aprirne i post in Listening).
  mentionIds: jsonb('mention_ids').$type<number[]>().notNull().default([]),
  mentionCount: integer('mention_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Profili AI degli autori influenti + bozza di contatto
export const influencerProfiles = pgTable('influencer_profiles', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  author: text('author').notNull(),
  source: text('source').notNull(),
  profileMd: text('profile_md').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Idee di contenuto generate dal Content Studio
export const contentIdeas = pgTable('content_ideas', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  contentMd: text('content_md').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Link di condivisione read-only con scadenza
export const shareLinks = pgTable('share_links', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  token: text('token').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Timeline: eventi salienti del settore, estratti giorno per giorno dall'AI
export const timelineEvents = pgTable('timeline_events', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  eventDate: date('event_date').notNull(),
  title: text('title').notNull(),
  description: text('description'),
  importance: integer('importance').notNull().default(1),
  /** Set on events added by the team. Null means the AI extracted the event from the news. */
  kind: text('kind'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Recensioni — sezione autonoma, volutamente separata da `mentions` e dalla
// pagina Fonti: una recensione non nasce da una ricerca per parole chiave ma
// da un identificatore fisso (un app id, un place id), e porta un dato che il
// resto dell'app non ha — il voto — che È il sentiment, senza bisogno di AI.
// ---------------------------------------------------------------------------

// Una fonte configurata dall'utente: un'app sull'App Store, un luogo su
// Google, o un lotto importato da file. lastFetchedAt vive qui (non su ogni
// recensione) perché è lo stato della FONTE, non del singolo voto raccolto.
export const reviewSources = pgTable('review_sources', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  type: text('type').notNull(), // 'appstore' | 'googleplaces' | 'upload'
  identifier: text('identifier').notNull(), // app id / place id / nome del file importato
  label: text('label').notNull(),
  country: text('country'), // solo appstore: codice a 2 lettere, default 'us'
  lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const reviews = pgTable('reviews', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  sourceId: integer('source_id').notNull(),
  externalId: text('external_id').notNull(),
  rating: integer('rating').notNull(), // 1-5, dato di fatto: mai dedotto
  title: text('title'),
  content: text('content').notNull().default(''),
  author: text('author'),
  url: text('url'),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Sport — altra sezione autonoma, stesso principio delle Recensioni: un
// risultato sportivo non è una menzione, è un fatto con la sua data fissa,
// serve a incrociarlo con quello che l'ascolto già misura (sentiment) e,
// quando la società è quotata, con il prezzo dell'azione — non a inseguirlo
// con una ricerca per parole chiave.
// ---------------------------------------------------------------------------

// Una squadra seguita da un progetto: la competizione serve solo per mostrare
// calendario/classifica nel contesto giusto, la ricerca vera è per team id
// (una squadra gioca più competizioni, es. campionato + coppa europea).
export const sportSources = pgTable('sport_sources', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  competition: text('competition').notNull(), // codice football-data.org: SA, PL, CL, BL1, PD, FL1
  teamId: text('team_id').notNull(), // id squadra football-data.org
  teamName: text('team_name').notNull(),
  ticker: text('ticker'), // simbolo di borsa (es. JUVE.MI) - solo se quotata, opzionale
  lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sportMatches = pgTable('sport_matches', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  sourceId: integer('source_id').notNull(),
  externalId: text('external_id').notNull(), // id partita football-data.org
  competition: text('competition').notNull(),
  homeTeam: text('home_team').notNull(),
  awayTeam: text('away_team').notNull(),
  homeScore: integer('home_score'), // null finché non giocata
  awayScore: integer('away_score'),
  status: text('status').notNull(), // SCHEDULED | LIVE | FINISHED | POSTPONED | ...
  utcDate: timestamp('utc_date', { withTimezone: true }).notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

// Chiusure giornaliere: una riga per ticker per giorno, non per fonte — più
// progetti che seguono la stessa società condividono lo storico invece di
// duplicare le stesse chiamate (la quota gratuita è troppo stretta per sprecarla).
export const stockPrices = pgTable('stock_prices', {
  id: serial('id').primaryKey(),
  ticker: text('ticker').notNull(),
  date: date('date').notNull(),
  close: real('close').notNull(),
  changePct: real('change_pct'), // variazione vs la chiusura del giorno di borsa precedente
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

// Interesse di ricerca (Google Trends, API non ufficiale): una riga per entità
// di benchmark per giorno. Legata a benchmark_entities (non a un ticker come
// stock_prices) perché qui il confronto è nativo — Trends restituisce fino a
// 5 termini nella STESSA richiesta, già scalati l'uno rispetto all'altro
// (100 = picco fra tutti), che è esattamente cosa serve per uno "share of
// search" fra un brand e i suoi competitor.
export const searchInterest = pgTable('search_interest', {
  id: serial('id').primaryKey(),
  entityId: integer('entity_id').notNull(),
  date: date('date').notNull(),
  value: integer('value').notNull(), // 0-100, relativo agli altri termini della stessa richiesta
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

// Pagina Wikipedia sorvegliata: chi la modifica e quando spesso anticipa una
// crisi reputazionale (edit war, cancellazioni di sezioni scomode, comparsa
// di account anonimi). Una riga per pagina seguita — un progetto può
// seguirne più di una, come le squadre in Sport.
export const wikiPages = pgTable('wiki_pages', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  title: text('title').notNull(), // titolo esatto della pagina, mai scritto a mano dall'utente
  lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const wikiEdits = pgTable('wiki_edits', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  pageId: integer('page_id').notNull(),
  revId: integer('rev_id').notNull(),
  user: text('user').notNull(),
  isAnon: integer('is_anon').notNull().default(0),
  isMinor: integer('is_minor').notNull().default(0),
  comment: text('comment').notNull().default(''),
  size: integer('size').notNull(),
  sizeDiff: integer('size_diff'), // null se non calcolabile (prima revisione nota)
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Import di file come materiale GREZZO e riutilizzabile.
//
// Il file caricato non viene consumato una volta sola: le sue righe restano in
// archivio intatte, e le mention si DERIVANO dalla mappatura corrente. Cambiare
// l'assegnazione di una colonna significa quindi ri-derivare, non ricaricare —
// ed è per questo che le righe grezze si conservano invece di essere buttate
// dopo l'inserimento.
// ---------------------------------------------------------------------------
export const importFiles = pgTable('import_files', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  filename: text('filename').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  rowCount: integer('row_count').notNull().default(0),
  columns: jsonb('columns').$type<string[]>().notNull().default([]),
  /** Profilo osservato di ogni colonna: tipo, riempimento, campioni. */
  profiles: jsonb('profiles').$type<unknown[]>().notNull().default([]),
  /** Cosa aveva proposto l'AI: si conserva per poter mostrare le motivazioni
   *  anche a distanza di tempo, e per distinguere le scelte del modello da
   *  quelle fatte a mano dall'utente. */
  proposal: jsonb('proposal').$type<unknown[]>(),
  /** Mappatura in vigore: campo di Agilitas Brand Intelligence -> nome colonna. Modificabile sempre. */
  mapping: jsonb('mapping').$type<Record<string, string>>().notNull().default({}),
  /** uploaded = letto e profilato · mapped = mappatura confermata · imported = mention derivate */
  status: text('status').$type<'uploaded' | 'mapped' | 'imported'>().notNull().default('uploaded'),
  /** Esito dell'ultima derivazione: quante righe sono entrate e cosa è stato scartato. */
  report: jsonb('report').$type<Record<string, number>>(),
  /** Le righe grezze sono state eliminate per liberare spazio (niente più rimappatura). */
  rawPurged: integer('raw_purged').notNull().default(0),
  /** 1 se l'AI ha partecipato alla proposta; 0 se è solo riconoscimento deterministico. */
  usedAi: integer('used_ai').notNull().default(0),
  /** Cosa si è incontrato leggendo il foglio: formule, errori, formule senza valore. */
  issues: jsonb('issues').$type<Record<string, number>>(),
  /** Il foglio da cui viene, quando il file ne ha più d'uno. */
  sheetName: text('sheet_name'),
  /** mentions = righe con un testo · metrics = serie di misure senza testo. */
  kind: text('kind').$type<'mentions' | 'metrics'>().notNull().default('mentions'),
  /** Che tipo di foglio è: da qui nascono gli insight che può dare. */
  archetype: text('archetype'),
  /**
   * Campi che valgono per OGNI riga di questo foglio, e che nel foglio non
   * stanno in nessuna colonna.
   *
   * Il caso vero: quarantatré fogli con le stesse colonne, uno per manager, e
   * il nome del manager scritto solo nel nome del foglio. Senza questo, quel
   * dato — l'unico che rende confrontabili i fogli fra loro — si perde.
   */
  constants: jsonb('constants').$type<Record<string, string>>().notNull().default({}),
  /** Le entità di questo foglio sono persone (personal branding). */
  people: integer('people').notNull().default(0),
  /** Mappatura del foglio di metriche (data, entità, colonne valore, dimensioni). */
  metricMap: jsonb('metric_map').$type<Record<string, unknown>>(),
  /** Colonne conservate ma non mappate: nome colonna → etichetta. */
  extras: jsonb('extras').$type<Record<string, string>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  importedAt: timestamp('imported_at', { withTimezone: true }),
});

/** Le celle originali, esattamente come stavano nel file. Mai modificate. */
export const importRows = pgTable('import_rows', {
  id: serial('id').primaryKey(),
  fileId: integer('file_id').notNull(),
  rowIndex: integer('row_index').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
});

// ---------------------------------------------------------------------------
// Report personalizzati.
//
// Un report è una SCALETTA, non un documento: conserva quali grafici l'utente
// ha scelto, in che ordine, e i commenti che ha scritto o fatto scrivere
// all'AI. I numeri non si salvano mai qui — vengono ricalcolati dall'archivio
// a ogni esportazione, così lo stesso report riesportato la settimana dopo
// racconta i dati nuovi invece di fossilizzare quelli vecchi.
// ---------------------------------------------------------------------------
export const customReports = pgTable('custom_reports', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  title: text('title').notNull(),
  /** Finestra temporale su cui vengono ricalcolati i dati (giorni). */
  days: integer('days').notNull().default(30),
  /** [{ title, blocks: [{type:'chart',section} | {type:'text',text,ai}] }] */
  pages: jsonb('pages').$type<unknown[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Edizioni del report periodico.
//
// A differenza del report personalizzato, qui la scaletta SI CONGELA: un
// numero di luglio deve continuare a dire quello che diceva a luglio, anche
// riaperto a dicembre. È un archivio di ciò che è stato detto, non un modello
// da ricalcolare — ed è per questo che `pages` e `provenance` restano com'erano
// al momento della generazione.
// ---------------------------------------------------------------------------
export const periodicReports = pgTable('periodic_reports', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  /** daily · weekly · biweekly · monthly · quarterly · semiannual · annual */
  cadence: text('cadence').notNull(),
  periodStart: text('period_start').notNull(),
  periodEnd: text('period_end').notNull(),
  pages: jsonb('pages').$type<unknown[]>().notNull().default([]),
  /** Da dove viene la tesi: quando è stata scritta, su che finestra, su quanti dati. */
  provenance: jsonb('provenance').$type<Record<string, unknown>>(),
  /** La TESI usata, congelata: senza, il PDF ristamperebbe quella corrente e
   *  contraddirebbe la nota di provenienza stampata accanto. */
  pov: jsonb('pov').$type<unknown>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Punti di metrica.
//
// I database veri non contengono solo post: contengono SERIE. Follower per
// piattaforma, pubblicazioni per mese, engagement medio per manager, audience
// per azienda. Non hanno un testo né un autore — non sono mention, e infilarle
// lì dentro le distruggerebbe.
//
// La forma è volutamente minima e universale: chi, che cosa, quando, quanto, e
// le dimensioni che qualificano il punto. Qualunque foglio di aggregati, largo
// o lungo, si riduce a questo.
// ---------------------------------------------------------------------------
export const metricPoints = pgTable('metric_points', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  /** Da quale file/foglio viene: permette di rifarlo o toglierlo da solo. */
  importFileId: integer('import_file_id'),
  /** Chi: un canale, un manager, un brand. Il foglio stesso, se non c'è colonna. */
  entity: text('entity').notNull(),
  /** Che cosa: "Follower", "Impressions", "Eng. Rate"… */
  metric: text('metric').notNull(),
  date: timestamp('date', { withTimezone: true }).notNull(),
  value: real('value').notNull(),
  /** Le dimensioni che qualificano il punto: canale, pillar, azienda, ruolo. */
  dims: jsonb('dims').$type<Record<string, string>>().notNull().default({}),
});

// ---------------------------------------------------------------------------
// I grafici costruiti in Studio Graph.
//
// Si salva la DOMANDA (che campi, che aggregazione, che forma), mai i numeri:
// riaprendo il grafico fra un mese risponde con i dati di quel mese. È la
// stessa scelta del report personalizzato, per la stessa ragione.
// ---------------------------------------------------------------------------
export const studioCharts = pgTable('studio_charts', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  title: text('title').notNull(),
  /** La specifica: sorgente, tipo, assi, aggregazioni, periodo, palette. */
  spec: jsonb('spec').$type<Record<string, unknown>>().notNull(),
  /**
   * Il commento scritto dall'AI su questo grafico, e quando.
   *
   * `commentFor` è l'impronta dei numeri che il commento descrive. Quando il
   * grafico viene rieseguito e l'impronta non torna, il commento se ne va: un
   * testo che parla di numeri che non ci sono più non è un commento vecchio,
   * è un commento falso.
   */
  comment: text('comment'),
  commentAt: timestamp('comment_at', { withTimezone: true }),
  commentFor: text('comment_for'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Le verifiche dei fact-checker (Google Fact Check Tools).
//
// Una riga per affermazione verificata, per progetto. Le recensioni di più
// testate sulla stessa affermazione stanno insieme: che due fact-checker
// arrivino a verdetti diversi è un'informazione, non un doppione.
// ---------------------------------------------------------------------------
export type FactReview = {
  publisher: string; site?: string; url: string; title?: string;
  reviewDate?: string; rating: string; language?: string;
};
export type Circulation = {
  total: number; last7: number; prev7: number;
  sources: Record<string, number>;
  sampleIds: number[];
  lastSeen: string | null;
  /** Le parole con cui l'affermazione è stata cercata nelle menzioni. */
  terms: string[];
  at: string;
};
export const factChecks = pgTable('fact_checks', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  claimKey: text('claim_key').notNull(),
  claim: text('claim').notNull(),
  claimant: text('claimant'),
  claimDate: timestamp('claim_date', { withTimezone: true }),
  reviews: jsonb('reviews').$type<FactReview[]>().notNull().default([]),
  /** false | misleading | mixed | true | unverifiable | other */
  verdict: text('verdict').notNull(),
  language: text('language'),
  query: text('query').notNull(),
  firstSeen: timestamp('first_seen', { withTimezone: true }).notNull().defaultNow(),
  lastSeen: timestamp('last_seen', { withTimezone: true }).notNull().defaultNow(),
  /** Quanto l'affermazione circola nelle menzioni del progetto. */
  circulation: jsonb('circulation').$type<Circulation>(),
});

// ---------------------------------------------------------------------------
// Gli studi clinici (ClinicalTrials.gov).
// ---------------------------------------------------------------------------
export type TrialNews = {
  total: number; last30: number; sampleIds: number[]; terms: string[]; at: string;
  /** Le stesse misure per ciascun nome cercato (in minuscolo). */
  byTerm?: Record<string, { total: number; last30: number; sampleIds: number[] }>;
};
export const clinicalTrials = pgTable('clinical_trials', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  nctId: text('nct_id').notNull(),
  title: text('title').notNull(),
  status: text('status').notNull(),
  phases: jsonb('phases').$type<string[]>().notNull().default([]),
  studyType: text('study_type'),
  sponsor: text('sponsor'),
  sponsorClass: text('sponsor_class'),
  conditions: jsonb('conditions').$type<string[]>().notNull().default([]),
  interventions: jsonb('interventions').$type<{ type: string; name: string }[]>().notNull().default([]),
  enrollment: integer('enrollment'),
  startDate: text('start_date'),
  completionDate: text('completion_date'),
  firstPosted: text('first_posted'),
  lastUpdate: text('last_update'),
  hasResults: integer('has_results').notNull().default(0),
  countries: jsonb('countries').$type<string[]>().notNull().default([]),
  query: text('query').notNull(),
  /** Quanto le notizie del progetto parlano di questo studio. */
  news: jsonb('news').$type<TrialNews>(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// YouTube collection engine (lib/youtube). Videos are stored once, by YouTube video id, and linked to brands.
// Stored YouTube data is refreshed or deleted within 30 days (YouTube API Developer Policies III.E.4).

/** A brand's YouTube setup. The brand is a project. */
export const youtubeBrandSettings = pgTable('youtube_brand_settings', {
  projectId: integer('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  active: boolean('active').notNull().default(false),
  /** Higher goes first when searches are short. */
  priority: integer('priority').notNull().default(50),
  /** Terms that make a video not about the brand, for example lottery for Lotto. */
  excludeTerms: jsonb('exclude_terms').$type<string[]>().notNull().default([]),
  /** A plain brand name must appear with one of these, when set (Lotto with shoes, football, sportswear...). */
  contextTerms: jsonb('context_terms').$type<string[]>().notNull().default([]),
  regionCode: text('region_code'),
  /** Countries searched for, India unless changed. Each one is a search of its own. */
  targetCountries: jsonb('target_countries').$type<string[]>().notNull().default(['IN']),
  /** Searches without a country: off, once a day, or also for each day of the backfill. */
  worldwide: text('worldwide').$type<'off' | 'daily' | 'backfill'>().notNull().default('daily'),
  relevanceLanguage: text('relevance_language'),
  backfillDays: integer('backfill_days').notNull().default(90),
  backfillPaused: boolean('backfill_paused').notNull().default(false),
  backfillStartedAt: timestamp('backfill_started_at', { withTimezone: true }),
  comments: boolean('comments').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Terms searched together with YouTube's OR operator. */
export const youtubeKeywordGroups = pgTable('youtube_keyword_groups', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** brand, product, category, campaign, ambassador, hashtag, regional, competitor, recognise (not searched) or custom. */
  kind: text('kind').notNull().default('brand'),
  terms: jsonb('terms').$type<string[]>().notNull().default([]),
  excludeTerms: jsonb('exclude_terms').$type<string[]>().notNull().default([]),
  priority: integer('priority').notNull().default(50),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('youtube_keyword_groups_project').on(table.projectId)]);

export const youtubeChannels = pgTable('youtube_channels', {
  channelId: text('channel_id').primaryKey(),
  title: text('title'),
  handle: text('handle'),
  uploadsPlaylist: text('uploads_playlist'),
  thumbnail: text('thumbnail'),
  refreshedAt: timestamp('refreshed_at', { withTimezone: true }),
  /** What the channel states. Null: it states none, or detailsReadAt is null and it was not asked yet. */
  country: text('country'),
  description: text('description'),
  keywords: text('keywords'),
  defaultLanguage: text('default_language'),
  detailsReadAt: timestamp('details_read_at', { withTimezone: true }),
  /** YouTube no longer returns this channel. */
  missing: boolean('missing').notNull().default(false),
}, (table) => [index('youtube_channels_details').on(table.detailsReadAt)]);

const verdict = () => ({
  country: text('country'),
  status: text('status').$type<import('@/lib/youtube/geography').GeoStatus>().notNull().default('UNKNOWN'),
  /** Evidence added up by rule, 0 to 1. Not a measured probability. Null when declared or without evidence. */
  score: doublePrecision('score'),
  level: text('level').notNull().default('none'),
  evidence: jsonb('evidence').$type<import('@/lib/youtube/geography').Evidence[]>().notNull().default([]),
  explanation: text('explanation').notNull().default(''),
  method: text('method').notNull().default('none'),
  version: text('version').notNull(),
  /** Set by a person: never changed by the rules. */
  manual: boolean('manual').notNull().default(false),
  classifiedAt: timestamp('classified_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Where a channel is: declared by it or worked out from its own page (lib/youtube/geography). */
export const youtubeChannelGeography = pgTable('youtube_channel_geography', { channelId: text('channel_id').primaryKey(), ...verdict() });

/** Which market a video is for, and the one segment it is counted in. The verdict's columns are about the market. */
export const youtubeVideoGeography = pgTable('youtube_video_geography', {
  videoId: text('video_id').primaryKey().references(() => youtubeVideos.videoId, { onDelete: 'cascade' }),
  ...verdict(),
  segment: text('segment').$type<import('@/lib/youtube/geography').Segment>().notNull().default('unknown'),
  /** The segment as `code:how`, read by the market filter of every page (lib/markets). */
  placed: text('placed').notNull().default('unknown:checked'),
  recordingCountry: text('recording_country'),
  ai: jsonb('ai').$type<import('@/lib/youtube/geography').AiAnswer>(),
}, (table) => [index('youtube_video_geography_segment').on(table.segment)]);

/** Every call by day, endpoint, brand and search window. The window holds the keywords and the job. */
export const youtubeQuotaLedger = pgTable('youtube_quota_ledger', {
  day: date('day').notNull(),
  endpoint: text('endpoint').notNull(),
  /** 0 when the call served no single brand or window. */
  projectId: integer('project_id').notNull().default(0),
  windowId: integer('window_id').notNull().default(0),
  calls: integer('calls').notNull().default(0),
}, (table) => [primaryKey({ columns: [table.day, table.endpoint, table.projectId, table.windowId] })]);

/** Channels watched for a brand, and channels suggested because they published relevant videos. */
export const youtubeBrandChannels = pgTable('youtube_brand_channels', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  channelId: text('channel_id').notNull(),
  /** official, influencer, reviewer, creator, media, retailer, ambassador or competitor. */
  role: text('role').notNull().default('creator'),
  /** active, suggested, rejected or inactive. */
  status: text('status').notNull().default('suggested'),
  priority: integer('priority').notNull().default(50),
  relevantVideos: integer('relevant_videos').notNull().default(0),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  /** The newest upload already read, so a check stops there. */
  lastVideoAt: timestamp('last_video_at', { withTimezone: true }),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.projectId, table.channelId] })]);

export const youtubeVideos = pgTable('youtube_videos', {
  videoId: text('video_id').primaryKey(),
  channelId: text('channel_id'),
  channelTitle: text('channel_title'),
  title: text('title').notNull(),
  description: text('description'),
  tags: jsonb('tags').$type<string[]>(),
  thumbnail: text('thumbnail'),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  durationSeconds: integer('duration_seconds'),
  /** none, live or upcoming, as YouTube reports it. */
  liveStatus: text('live_status'),
  language: text('language'),
  defaultLanguage: text('default_language'),
  audioLanguage: text('audio_language'),
  /** Countries YouTube limits the video to, or blocks it in. Both null: no limits, once statusReadAt is set. */
  regionAllowed: jsonb('region_allowed').$type<string[]>(),
  regionBlocked: jsonb('region_blocked').$type<string[]>(),
  /** public, unlisted or private, as YouTube reports it. */
  privacy: text('privacy'),
  recordingPlace: text('recording_place'),
  recordingLatitude: doublePrecision('recording_latitude'),
  recordingLongitude: doublePrecision('recording_longitude'),
  /** When limits, privacy and recording place were read. Null: not asked yet, which is not the same as none. */
  statusReadAt: timestamp('status_read_at', { withTimezone: true }),
  views: doublePrecision('views'),
  likes: doublePrecision('likes'),
  comments: doublePrecision('comments'),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  /** The uploader turned comments off, so they are not asked for again. */
  commentsOff: boolean('comments_off').notNull().default(false),
  commentsReadAt: timestamp('comments_read_at', { withTimezone: true }),
  /** Details and figures last read from YouTube. Older than 30 days: refreshed or deleted. */
  refreshedAt: timestamp('refreshed_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('youtube_videos_published').on(table.publishedAt),
  index('youtube_videos_channel').on(table.channelId),
  index('youtube_videos_refreshed').on(table.refreshedAt),
]);

/** A video's place in a brand: why it matched, how it was found and whether it is about the brand. */
export const youtubeBrandVideos = pgTable('youtube_brand_videos', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  videoId: text('video_id').notNull().references(() => youtubeVideos.videoId, { onDelete: 'cascade' }),
  category: text('category').notNull(),
  relevant: boolean('relevant').notNull(),
  reason: text('reason').notNull(),
  matchedGroups: jsonb('matched_groups').$type<number[]>().notNull().default([]),
  matchedTerms: jsonb('matched_terms').$type<string[]>().notNull().default([]),
  /** search, channel or reconcile. */
  sources: jsonb('sources').$type<string[]>().notNull().default([]),
  /** auto, pending (needs a person), approved or rejected (set by a person, never changed by collection). */
  review: text('review').notNull().default('auto'),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  timesSeen: integer('times_seen').notNull().default(1),
  firstWindowId: integer('first_window_id'),
}, (table) => [
  primaryKey({ columns: [table.projectId, table.videoId] }),
  index('youtube_brand_videos_seen').on(table.projectId, table.firstSeenAt),
]);

/** Daily figures, for trends. Kept 30 days, the longest YouTube allows statistics to be stored. */
export const youtubeVideoStatistics = pgTable('youtube_video_statistics', {
  videoId: text('video_id').notNull().references(() => youtubeVideos.videoId, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  views: doublePrecision('views'),
  likes: doublePrecision('likes'),
  comments: doublePrecision('comments'),
}, (table) => [primaryKey({ columns: [table.videoId, table.day] })]);

export const youtubeComments = pgTable('youtube_comments', {
  commentId: text('comment_id').primaryKey(),
  videoId: text('video_id').notNull().references(() => youtubeVideos.videoId, { onDelete: 'cascade' }),
  parentId: text('parent_id'),
  author: text('author'),
  authorChannelId: text('author_channel_id'),
  text: text('text').notNull(),
  likes: integer('likes'),
  replies: integer('replies'),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('youtube_comments_video').on(table.videoId, table.publishedAt)]);

/** One kind of run: a backfill, a scheduled collection, a reconciliation or a manual request. */
export const youtubeCollectionJobs = pgTable('youtube_collection_jobs', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  /** daily, backfill, reconcile, channels, manual. */
  kind: text('kind').notNull(),
  label: text('label'),
  status: text('status').notNull().default('open'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

/**
 * One search of one time window, or one read of a channel's uploads. Its page token is the checkpoint: after every
 * page the token and counts are saved, so a stopped worker continues from the next page.
 */
export const youtubeCollectionWindows = pgTable('youtube_collection_windows', {
  id: serial('id').primaryKey(),
  jobId: integer('job_id').notNull().references(() => youtubeCollectionJobs.id, { onDelete: 'cascade' }),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  /** The keyword groups searched together. Empty for a channel read. */
  groupIds: jsonb('group_ids').$type<number[]>().notNull().default([]),
  channelId: text('channel_id'),
  query: text('query'),
  /** The country asked for; empty for a worldwide search; null for searches made before this was kept. */
  region: text('region'),
  /** 1 scheduled, 2 retry, 3 reconcile, 4 backfill, 5 extra. Lower goes first. */
  priority: integer('priority').notNull(),
  /** The IST day the window belongs to, for the coverage matrix. */
  day: date('day').notNull(),
  startAt: timestamp('start_at', { withTimezone: true }).notNull(),
  endAt: timestamp('end_at', { withTimezone: true }).notNull(),
  orderBy: text('order_by').notNull().default('relevance'),
  /** pending, running, done, partial, split, failed, quota or skipped (covered by a later collection). */
  status: text('status').notNull().default('pending'),
  pageToken: text('page_token'),
  pages: integer('pages').notNull().default(0),
  results: integer('results').notNull().default(0),
  newVideos: integer('new_videos').notNull().default(0),
  newToBrand: integer('new_to_brand').notNull().default(0),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  parentId: integer('parent_id'),
  nextTryAt: timestamp('next_try_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('youtube_windows_queue').on(table.status, table.priority, table.startAt),
  index('youtube_windows_day').on(table.projectId, table.day),
  index('youtube_windows_job').on(table.jobId),
]);

/** Each video found by each window: how and when, and whether it was new. */
export const youtubeDiscoveryLogs = pgTable('youtube_discovery_logs', {
  id: serial('id').primaryKey(),
  windowId: integer('window_id').notNull(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  videoId: text('video_id').notNull(),
  source: text('source').notNull(),
  newVideo: boolean('new_video').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('youtube_discovery_video').on(table.videoId), index('youtube_discovery_window').on(table.windowId)]);

/** Quota used per YouTube quota day (midnight to midnight Pacific time). */
export const youtubeQuotaUsage = pgTable('youtube_quota_usage', {
  day: date('day').notNull(),
  /** search (counted in calls) or general (counted in units). */
  category: text('category').notNull(),
  used: integer('used').notNull().default(0),
}, (table) => [primaryKey({ columns: [table.day, table.category] })]);

export const youtubeErrorLogs = pgTable('youtube_error_logs', {
  id: serial('id').primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  windowId: integer('window_id'),
  endpoint: text('endpoint').notNull(),
  status: integer('status'),
  reason: text('reason'),
  message: text('message').notNull(),
}, (table) => [index('youtube_errors_at').on(table.at)]);

/** Who changed the YouTube setup or corrected a video, and what. */
export const youtubeAuditLogs = pgTable('youtube_audit_logs', {
  id: serial('id').primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  userId: integer('user_id'),
  projectId: integer('project_id').references(() => projects.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  detail: text('detail'),
}, (table) => [index('youtube_audit_at').on(table.at)]);

/** The Search Console property of a brand. A property belongs to one brand, so its searches are never counted twice. */
export const searchProperties = pgTable('search_properties', {
  projectId: integer('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  /** As Search Console names it: `sc-domain:example.com` or `https://www.example.com/`. */
  property: text('property').notNull().unique(),
  /** The service account that reads it. Its key is kept encrypted, apart from this table. */
  account: text('account').notNull(),
  active: boolean('active').notNull().default(true),
  brandTerms: jsonb('brand_terms').$type<string[]>().notNull().default([]),
  peopleTerms: jsonb('people_terms').$type<string[]>().notNull().default([]),
  competitorTerms: jsonb('competitor_terms').$type<string[]>().notNull().default([]),
  /** One product per line: the name, or `name: word, word`. */
  productTerms: jsonb('product_terms').$type<string[]>().notNull().default([]),
  /** Searches with these words are about something else, such as a lottery. */
  excludeTerms: jsonb('exclude_terms').$type<string[]>().notNull().default([]),
  /** When each day was last read, or `final` once Google has stopped changing it. Days are Google's, in Pacific time. */
  days: jsonb('days').$type<Record<string, string>>().notNull().default({}),
  firstDay: date('first_day'),
  /** The last day Google calls complete. */
  finalDay: date('final_day'),
  issue: text('issue'),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A day's figures split one way: total, device, country, brand (Google's own split) or page. Page figures do not add up to the total. */
export const searchDays = pgTable('search_days', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  dimension: text('dimension').notNull(),
  key: text('key').notNull(),
  clicks: doublePrecision('clicks').notNull(),
  impressions: doublePrecision('impressions').notNull(),
  position: doublePrecision('position').notNull(),
}, (table) => [primaryKey({ columns: [table.projectId, table.dimension, table.day, table.key] })]);

/** Each search once per brand, with what the rules make of it. */
export const searchTerms = pgTable('search_terms', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  query: text('query').notNull(),
  kind: text('kind').notNull(),
  segment: text('segment').notNull(),
  intent: text('intent').notNull(),
  product: text('product'),
}, (table) => [uniqueIndex('search_terms_query').on(table.projectId, table.query)]);

export const searchTermDays = pgTable('search_term_days', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  termId: integer('term_id').notNull().references(() => searchTerms.id, { onDelete: 'cascade' }),
  clicks: doublePrecision('clicks').notNull(),
  impressions: doublePrecision('impressions').notNull(),
  position: doublePrecision('position').notNull(),
}, (table) => [primaryKey({ columns: [table.projectId, table.day, table.termId] }), index('search_term_days_term').on(table.termId)]);

/** Which page a search found. Kept for recent days only, and only the largest rows of a day. */
export const searchTermPages = pgTable('search_term_pages', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  termId: integer('term_id').notNull().references(() => searchTerms.id, { onDelete: 'cascade' }),
  page: text('page').notNull(),
  clicks: doublePrecision('clicks').notNull(),
  impressions: doublePrecision('impressions').notNull(),
  position: doublePrecision('position').notNull(),
}, (table) => [primaryKey({ columns: [table.projectId, table.day, table.termId, table.page] }), index('search_term_pages_term').on(table.termId)]);

/** A campaign brief. `proof` keeps the figures as they were counted when the brief was made, each with its link. */
export const campaignPlans = pgTable('campaign_plans', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  goal: text('goal').notNull(),
  reason: text('reason').notNull().default(''),
  proof: jsonb('proof').$type<{ text: string; href: string; source: string }[]>().notNull().default([]),
  /** What the campaign is meant to move: a theme people discuss, or searches in Google. */
  focus: jsonb('focus').$type<{ theme?: string; terms?: { id: number; query: string }[] }>().notNull().default({}),
  audience: text('audience').notNull().default(''),
  message: text('message').notNull().default(''),
  channels: text('channels').notNull().default(''),
  budget: text('budget').notNull().default(''),
  market: text('market'),
  /** What the campaign should reach while it runs, by measure. */
  targets: jsonb('targets').$type<Record<string, number>>().notNull().default({}),
  learned: text('learned').notNull().default(''),
  startDate: date('start_date'),
  endDate: date('end_date'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('campaign_plans_project').on(table.projectId, table.createdAt)]);

/** How a brand speaks and looks. Its tone of voice stays in projects.brand_voice, which the rest of the app reads. */
export const brandGuides = pgTable('brand_guides', {
  projectId: integer('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  about: text('about').notNull().default(''),
  audiences: text('audiences').notNull().default(''),
  products: text('products').notNull().default(''),
  messages: text('messages').notNull().default(''),
  visual: text('visual').notNull().default(''),
  /** Words and claims never to use, one per line. */
  avoid: text('avoid').notNull().default(''),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Copy written for a campaign. Nothing here is published by the app. */
export const campaignContent = pgTable('campaign_content', {
  id: serial('id').primaryKey(),
  planId: integer('plan_id').notNull().references(() => campaignPlans.id, { onDelete: 'cascade' }),
  channel: text('channel').notNull(),
  parts: jsonb('parts').$type<Record<string, string>>().notNull().default({}),
  /** The day it should go out. A plan only: the app publishes nothing. */
  day: date('day'),
  byAi: boolean('by_ai').notNull().default(false),
  approvedBy: integer('approved_by').references(() => users.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** Which of the campaign's two ideas it belongs to: 'A', 'B' or neither. */
  concept: text('concept'),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('campaign_content_plan').on(table.planId, table.createdAt)]);

// ---- Marketing workspace. Off for a brand until someone switches it on. ----
export const marketingSettings = pgTable('marketing_settings', {
  projectId: integer('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  /** 'sample' = made-up products, people and sales; 'live' = the connected sources. A campaign keeps the one it began with. */
  dataMode: text('data_mode').$type<'sample' | 'live'>().notNull().default('sample'),
  paused: boolean('paused').notNull().default(false),
  rules: jsonb('rules').$type<Partial<import('@/lib/marketing/workflow').BrandRules>>().notNull().default({}),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketingMembers = pgTable('marketing_members', {
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  capabilities: jsonb('capabilities').$type<string[]>().notNull().default([]),
}, (table) => [primaryKey({ columns: [table.projectId, table.userId] })]);

export const marketingCampaigns = pgTable('marketing_campaigns', {
  planId: integer('plan_id').primaryKey().references(() => campaignPlans.id, { onDelete: 'cascade' }),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  dataMode: text('data_mode').$type<'sample' | 'live'>().notNull(),
  status: text('status').$type<import('@/lib/marketing/workflow').Status>().notNull().default('draft'),
  version: integer('version').notNull().default(0),
  brief: jsonb('brief').$type<import('@/lib/marketing/workflow').Brief>().notNull(),
  /** The product as it was when the brief was saved. */
  product: jsonb('product').$type<import('@/lib/marketing/products').Product>().notNull(),
  submittedBy: integer('submitted_by').references(() => users.id, { onDelete: 'set null' }),
  submittedFingerprint: text('submitted_fingerprint'),
  /** What the campaign really cost, in paise. Until someone enters it, the budget stands in. */
  spent: bigint('spent', { mode: 'number' }),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('marketing_campaigns_project').on(table.projectId, table.status)]);

/** What a campaign was at one moment. The database refuses changes to a saved version. */
export const marketingVersions = pgTable('marketing_versions', {
  id: serial('id').primaryKey(),
  planId: integer('plan_id').notNull().references(() => marketingCampaigns.planId, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
  evidence: jsonb('evidence').$type<import('@/lib/marketing/workflow').Evidence[]>().notNull(),
  calcVersion: text('calc_version').notNull(),
  fingerprint: text('fingerprint').notNull(),
  requestId: text('request_id'),
  via: text('via').notNull().default('app'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique('marketing_versions_plan_id_version_key').on(table.planId, table.version), unique('marketing_versions_plan_id_request_id_key').on(table.planId, table.requestId)]);

export const marketingApprovals = pgTable('marketing_approvals', {
  id: serial('id').primaryKey(),
  planId: integer('plan_id').notNull().references(() => marketingCampaigns.planId, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  /** What exactly was approved. Another fingerprint means another campaign, so the approval no longer counts. */
  fingerprint: text('fingerprint').notNull(),
  kind: text('kind').$type<import('@/lib/marketing/workflow').ReviewKind>().notNull(),
  approved: boolean('approved').notNull(),
  reason: text('reason').notNull().default(''),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('marketing_approvals_plan').on(table.planId, table.fingerprint)]);

export const marketingConcepts = pgTable('marketing_concepts', {
  planId: integer('plan_id').notNull().references(() => marketingCampaigns.planId, { onDelete: 'cascade' }),
  letter: text('letter').$type<'A' | 'B'>().notNull(),
  name: text('name').notNull().default(''),
  idea: text('idea').notNull().default(''),
  imageBrief: text('image_brief').notNull().default(''),
  videoBrief: text('video_brief').notNull().default(''),
  /** Pictures and videos to use, and until when the brand may use them. */
  assets: jsonb('assets').$type<{ ref: string; until: string | null }[]>().notNull().default([]),
  byAi: boolean('by_ai').notNull().default(false),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.planId, table.letter] })]);

/** One batch of one message. It is written down before anything is handed over, and its key keeps it from going out twice. */
export const marketingJobs = pgTable('marketing_jobs', {
  id: serial('id').primaryKey(),
  planId: integer('plan_id').notNull().references(() => marketingCampaigns.planId, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  channel: text('channel').notNull(),
  day: date('day').notNull(),
  variant: text('variant').$type<'A' | 'B'>().notNull(),
  batch: integer('batch').notNull(),
  state: text('state').$type<'planned' | 'sending' | 'sent' | 'unknown' | 'failed' | 'cancelled'>().notNull().default('planned'),
  recipients: integer('recipients').notNull(),
  sent: integer('sent').notNull().default(0),
  skipped: integer('skipped').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  tries: integer('tries').notNull().default(0),
  provider: text('provider').notNull().default('simulated'),
  providerRef: text('provider_ref'),
  note: text('note'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique('marketing_jobs_plan_id_version_channel_day_variant_batch_key').on(table.planId, table.version, table.channel, table.day, table.variant, table.batch)]);

/** Orders, sales postings, refunds and opt-outs of a campaign. The same message received twice is kept once. */
export const marketingEvents = pgTable('marketing_events', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  planId: integer('plan_id').notNull().references(() => marketingCampaigns.planId, { onDelete: 'cascade' }),
  source: text('source').notNull(),
  externalId: text('external_id').notNull(),
  kind: text('kind').$type<'order' | 'posting' | 'refund' | 'optout'>().notNull(),
  orderRef: text('order_ref'),
  grp: text('grp').$type<'A' | 'B' | 'holdout'>(),
  net: bigint('net', { mode: 'number' }).notNull().default(0),
  units: integer('units').notNull().default(0),
  restocked: integer('restocked').notNull().default(0),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique('marketing_events_project_id_source_external_id_key').on(table.projectId, table.source, table.externalId), index('marketing_events_plan').on(table.planId, table.kind)]);

export const marketingAudit = pgTable('marketing_audit', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  planId: integer('plan_id').references(() => campaignPlans.id, { onDelete: 'set null' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  via: text('via').notNull().default('app'),
  action: text('action').notNull(),
  detail: text('detail').notNull().default(''),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('marketing_audit_plan').on(table.projectId, table.planId, table.at)]);

/** A personal key for one person and one brand, for ChatGPT and similar apps. Only its hash is kept. */
export const marketingTokens = pgTable('marketing_tokens', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  label: text('label').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
});
