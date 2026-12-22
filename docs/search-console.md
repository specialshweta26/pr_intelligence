# Google Search Console

Code: `lib/search-console`. Pages: `/search` (overview), `/search/queries`, `/search/pages`, `/search/impact` (searches beside news, posts and events), `/search/setup`.

## Connecting a brand

Each brand has a place on `/search/setup`. One without a property shows as not connected and nothing else changes.

1. In Google Cloud, enable the **Google Search Console API** and make a JSON key for a service account.
2. In Search Console, open the property's Settings → Users and permissions and add the service account with restricted access.
3. On `/search/setup`, add the key file (admins only) and give the brand its property, as Search Console names it: `sc-domain:example.com` or `https://www.example.com/`.

One key can read several properties. Keys are stored encrypted and used only on the server; `GSC_SERVICE_ACCOUNT_KEY_FILE` can name a key file on the server instead. A property belongs to one brand. Tables come with migration 5.

## How it works

- The worker looks every 15 minutes and reads a property every six hours. The first reading goes back 485 days, newest first. Each finished day is saved, so a limit or a restart continues from there; after a refusal it waits an hour.
- Days Google has not finished counting are read again until it has. Reports end on the last complete day. A period with only newer days, such as yesterday, is shown as preliminary.
- Growth is shown only when at least 90% of the days before were read too.
- Days are Google's, in US Pacific time. All countries are counted: Google gives countries as a split, not for each search here, so the geography filter does not apply.
- Google does not name rare searches. Totals, devices and countries include them; everything about single searches does not, and the page says how much is named.
- Which page a search found is kept for 100 days, from the 5,000 largest rows of a day.

## Sorting searches

Rules in `lib/search-console/classify.ts`, not AI, using the words in Setup: kind (branded, celebrity, non-branded, unrelated), segment, intent and product. Saving new words sorts the saved searches again. Google's own branded split is shown beside it when Google offers it for the property.

## Findings

The rules are in `findRows` and `insights`. A search needs at least 50 impressions, or 0.02% of the total if that is more. "Seen but not clicked" compares a search with the site's own usual click rate at that position, branded and non-branded apart.

`/search/impact` compares the 7 days before and after an event, lists days when branded searches jumped, and shows how closely day-to-day changes move together at different delays. None of it proves a cause.

Organic users and revenue need Google Analytics 4 or order attribution, which are not connected.
