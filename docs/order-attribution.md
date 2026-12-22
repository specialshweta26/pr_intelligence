# Order attribution

Page: `/attribution`. Keys: `/attribution/setup`. Code: `lib/attribution.ts`.

Shows which visit first brought a buyer and which led to the order, from the Commerce CDP: `GET /api/v1/analytics/acquisition-2`. The CDP reads Shopify and decides the channels; the app works nothing out again.

- **One key per brand.** An “MCP + API” token made by a CDP owner or admin, limited to one brand. Saving a key reads today once to learn its store. A key or store another brand uses is refused, and so is one with several stores unless they are confirmed. If a key later reads another store, the page stops instead of mixing brands.
- Keys are stored encrypted, sent only to the CDP and never shown again. Admins manage them. The page is for admins and the brand's owner, as in the CDP.
- The date filter is used, in IST, up to 92 days ending no later than today. One day is shown by the hour.
- Answers stay in memory: 10 minutes when the period holds today, otherwise an hour. Orders are not saved in the database.
- The CDP answers 503 while it is still reading Shopify. The page says so and offers to try again.
