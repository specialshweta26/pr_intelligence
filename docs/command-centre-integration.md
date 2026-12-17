# Fitting the command-centre requirements into Agilitas Brand Intelligence

Covers sections 8.4 to 8.7 as pasted, checked against Agilitas Brand Intelligence's code and a copy of its database on 15 December 2026.

- **BRD-03 is deferred**, as you asked. Other requirements that use sentiment keep using Agilitas Brand Intelligence's own classification.
- **Performance marketing:** the paste has only the purpose line, with no requirement IDs, so it is not mapped line by line.
- **Not tested:** the Agilitas data gateway was not running. What it can supply below comes from its tool descriptions, not from live results.

## Recommendation

Keep Agilitas Brand Intelligence as the home for **Brand, PR and Community**. Add **Creator** as a new module that joins social results to sales. Leave **ad performance, orders and revenue in Pulse**, and show only their results in Agilitas Brand Intelligence.

Read Konnect data through the existing Social Hub instead of building a second Konnect integration. Two integrations would give two different numbers for the same handle.

## Foundations to build first

Most of the requirements depend on these five pieces.

| Foundation | Why it is needed | Used by |
| --- | --- | --- |
| Daily metric history | **Built.** Table `metric_history` keeps one reading per account or post, metric and IST day, with its source. It fills from the daily run and each manual refresh. Nothing before the first run can be recovered, and X accounts are read only when someone refreshes them, because X bills each read | BRD-01, 02, 05, COM-01, 05, CRE-01 to 06 |
| Social Hub and Pulse connector | Supplies Konnect social, UGC, creator and sales data | BRD-05, CRE, COM-01, 02 |
| Outlet list with tier, category and reach | **Built, needs data.** Admins set tier, category and audience at PR & media → Outlets. No collected article has a reach figure, so the audience must come from a source you can name | PRD-01, 03, 04, 05 |
| Article full text | Only 7 of 349 brand articles have text. The other sources are Google News links, which do not expose it | PRD-05, quality scoring, PRD-06 |
| Shared event calendar | **Built.** Add events on the Timeline page. They are numbered on the trend charts of All brands, Brand overview and Themes | BRD-06, PRD-06, CRE-05 |

## Brand dashboard

Extend **Brand overview** and **Health Index**.

| ID | Today | What to add |
| --- | --- | --- |
| BRD-01 (M) | Partly there. A 0 to 100 index exists with fixed weights: sentiment 35%, positive share 25%, momentum 20%, resonance 20% | Share of search, awareness and CXI-02 as inputs; weights stored by version; methodology page; saved daily scores so a restatement is visible |
| BRD-02 (M) | Partly there. Google Trends share of search, on an unofficial feed limited to five names | Search Console for real query volume, competitor sets per category, more than five names |
| BRD-03 (M) | Deferred | Nothing for now |
| BRD-04 (S) | Missing | Study import with sample, method and date; no trend line until two comparable studies exist |
| BRD-05 (M) | Partly there. Mentions and search can be compared | Competitor followers and engagement in daily history; one side-by-side table |
| BRD-06 (S) | Partly there. Events and interactive trends exist separately | Events are drawn on the trend charts. Next: connect CXI-04 |

## PR dashboard

This is the closest fit. Extend **PR Intelligence**.

| ID | Today | What to add |
| --- | --- | --- |
| PRD-01 (M) | Partly there. Counts by brand, topic and publication, with links to articles | Tiers and outlet audience are in PR Intelligence. Next: rate the outlets, then a quality score from tier, prominence, tone and message match. Keep the Media value page out of this dashboard: it prices coverage like advertising, which conflicts with "AVE-free" |
| PRD-02 (M) | Mostly there. Every sentiment figure opens its articles, and Agilitas is separate from the brands | A rule for articles that name both Agilitas and a brand |
| PRD-03 (S) | Partly there. Journalist search and media lists | Ranking by volume, reach and tone; a relationship owner on each contact. Check author names first: only 11 of 56 Agilitas articles have one |
| PRD-04 (M) | Partly there. Editorial share of voice by period | Categories for competitors |
| PRD-05 (M) | Partly there. A daily brief exists | Full text first, then summaries in which each quote is checked against the article |
| PRD-06 (M) | Partly there. Volume-spike and sentiment-drop alerts, with Telegram | Negative-coverage speed, sensitive-topic list, owner and acknowledgement, CXI-03 and the Section 13 routes |
| PRD-07 (S) | Mostly there. Themes with trends, and narratives | A trend line per theme and lasting narrative identities |

## Creator dashboard

This is the largest gap. Agilitas Brand Intelligence has an EMV estimate, author profiles and an optional creator lookup, but no creator records, costs, coupons or sales.

| ID | Today | What to add |
| --- | --- | --- |
| CRE-01 (M) | Missing | Creator records with handles on each platform, follower tier, fees and seeded products |
| CRE-02 (M) | Missing | Scorecard and content gallery; coupon and affiliate sales from Pulse or Shopify |
| CRE-03 (M) | Partly there. Top authors and top content by engagement | Ranking by EMV and sales, per brand and campaign |
| CRE-04 (M) | Missing | ROI with a versioned EMV weight. Show cash ROI beside it, because EMV is not revenue |
| CRE-05 (M) | Missing | One campaign record shared by PR, creators and ads, with brief targets |
| CRE-06 (S) | Missing | Flags from AIA-04; follower spikes need daily history first |

Use one EMV definition everywhere. The current one is in euros and gives a fixed 5,000 views to each news item without known reach.

## Community dashboard

Extend **Handles & accounts** and **Community conversations**.

| ID | Today | What to add |
| --- | --- | --- |
| COM-01 (M) | Partly there. Instagram, Facebook, X and LinkedIn accounts | YouTube and Threads accounts, stories, and all handles for each brand |
| COM-02 (S) | Partly there. Hashtag and tagged posts | Rights status: not asked, requested, granted, expired; with proof and end date |
| COM-03 (M) | Partly there. A reviews section exists but holds no reviews | D2C and marketplace reviews from the Marketplace module |
| COM-04 (C) | Mostly missing. Discord and Telegram supply messages only | Active members, where the platform allows it |
| COM-05 (S) | Partly there. Hashtag tracking | Speed scoring from metric history, checked more often than daily |

## Performance marketing

Pulse already describes Meta and Google spend, ROAS, CAC and top ads for one8. Agilitas Brand Intelligence should show a small summary that links to Pulse and place ad campaigns on the event calendar. Hoka and Agilitas are marked "coming soon" in Pulse.

## Order of work

1. **Fix the base:** add Lotto, all handles and competitor sets; build metric history and the outlet list.
2. **Brand and PR:** BRD-01, 02, 05 and PRD-01, 02, 04, 06. Add PRD-05 once full text is available.
3. **Community:** COM-01 and 03, then 02 and 05.
4. **Creator:** CRE-01, 02 and 05, then 03 and 04. Start only when coupon or affiliate sales can be matched to a creator.
5. **The rest:** BRD-04, BRD-06, PRD-03, PRD-07, CRE-06 and COM-04.

## Data problems to fix now

- **Hoka has no share-of-search data for itself.** It is sixth in a list limited to five, and "Hoka India" is listed as a separate entity. Combine the two.
- **Agilitas has no competitors** configured, so it has no share of voice.
- **Lotto has no workspace.**
- **Known limits in Social Hub**, from its own descriptions: it covers eight one8 handles, counts LinkedIn followers twice, and undercounts Instagram on busy days.

## Decisions needed

1. Is Konnect, through Social Hub, the official source for social figures? I recommend yes for owned accounts, with Agilitas Brand Intelligence keeping news and public listening.
2. Which source supplies article reach and full text? This is the main blocker for PRD-01 and PRD-05.
3. How is a sale credited to a creator: coupon, affiliate link, or both?
4. Who approves the Brand Health Index weights and restatements?
5. Please send the missing items: the performance-marketing requirement table, Section 10, Section 13, OD-04, and the CXI and AIA specifications.
