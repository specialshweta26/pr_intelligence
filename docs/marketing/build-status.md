# Marketing workspace: build status

The “Social Hub” of the master prompt is this application. The workspace extends the Campaign planner for every brand. Updated 23 December 2026.

Words used below. **Simulated**: works on made-up data only. **Ready to connect**: code exists and is tested against a stand-in, but has not spoken to the
real system. **Live-checked**: seen working with the real system.

## State

| Part | State | Where |
| --- | --- | --- |
| Calculations: stock that can be sold, cover, extra stock, margin, extra profit | Done, tested | `lib/marketing/metrics.ts`, `products.ts`, `audience.ts` |
| Switch per brand (off by default), roles, saved versions, sign-off, activity log | Done, tested | `lib/marketing/access.ts`, `workflow.ts`, `campaigns.ts` |
| Marketing week: every brand’s orders, ads, searches, mentions, tone, best sellers and up to three actions from fixed rules | Done, tested, live-checked | `/week`, `lib/week.ts` |
| Ads and stock: running Meta ads whose product is nearly out | Done, tested, live-checked for one brand | `/insights/instagram?view=ads`, `lib/ad-stock.ts` |
| Products to promote | Done. Reading Sales & Stock is live-checked for one brand; its figures still have to be compared with the source | `/planner/products` |
| Offer and people | Simulated. Counting a real CDP segment: ready to connect, but the CDP refuses it today | `/planner/{id}/workspace` |
| Segment names and estimated sizes from the CDP | Done, live-checked for one brand. Only segments limited to the brand can be chosen | same page |
| Ideas and words, calendar, sign-off | Done | same page, and `/planner/calendar` |
| Sending | Simulated only. There is no code that can reach a real person | `campaigns.ts` |
| Results against the people held back | Simulated only | `campaigns.ts` |
| Did it work: sales of a real campaign’s product before, during and after, against similar products without one | Done, tested. The reading and the rule were tried on real sales; no real campaign has run yet | `/planner/{id}`, `lib/marketing/effect.ts` |
| Chat tools: five that read, one that saves a draft | Done, tested. Not usable from ChatGPT on the web yet | `/api/mcp/marketing` |

## Decisions

- Meta does not say which product an ad promotes. It is read from the names of the ad, ad set and campaign, in that order. An ad that names none is counted as not checked and never guessed.
- “Did it work” needs a product to beat all of 8 to 10 similar ones, by a quarter. Tried on real sales of products without a campaign, that still happened to about 1 in 10, and the page says so. A softer rule (nine in ten) gave twice as many false hits.
- No verdict when one day holds over half of a brand’s sales in a period: orders were probably recorded together.
- YouTube videos get no tone. YouTube does not allow scores made from its data without its approval.
- Sales & Stock keeps a row for each colour, and for some brands for each size. The app adds rows with the same name and price into one product. Another price is another product, because a campaign promises one price.
- One campaign list: a workspace campaign is a planner campaign with an offer. Pages that existed before keep working when the switch is off.
- A campaign keeps the data it began with, made up or real. Made-up ones are named `SAMPLE:` and marked on every page.
- Sign-off is tied to a fingerprint of the exact product, price, cost, offer, dates, people, ideas and words. Any change gives another fingerprint, so old sign-offs stop counting by themselves.
- Admins and owners can plan and write. The four sign-offs are given by name. Nobody signs off a campaign they worked on.
- Rules exclude products before anything is ranked. A missing cost, tax rate or stock figure shows as unknown and never as zero.
- Nobody recorded a consent = no.
- A figure in the words without a source blocks submission.
- Content Studio is for quick posts and saves nothing. Campaign words are written in “Ideas and words”, saved, checked and signed off.
- Real campaigns stop at approval.

## Risks

- Stock from Sales & Stock includes shops, where reserved units may still be counted. Core sizes are not known yet.
- HOKA India was missing from the older Sales & Stock service. Compare HOKA with the console before using it.
- The cost of one unit is worked out as net sales less gross profit, over about three months. Finance has to confirm it, and whether net sales exclude tax.
- In the made-up result everyone pays the offer price, also those held back. Real held-back people pay the normal price.
- The result is not a proof: the app shows the difference and does not claim statistical significance.

## Acceptance figures (synthetic), in `tests/marketing-*.test.ts`

- 1,200 on hand − 100 reserved − 50 blocked − 50 safety = 1,000; at 100 a week 10 weeks; 400 more than 6 weeks need. Style B is left out for core sizes.
- 12,000 people − 2,000 = 4,500 + 4,500 messaged + 1,000 held back, the same split every time, nobody held back is messaged.
- 270 of 9,000 against 20 of 1,000, ₹800 a unit, ₹20,000 cost: 90 extra purchases, ₹52,000.
- Also: repeated order with its sales posting and a partial refund, missing attribution, no spend, no sales, old stock figure, changed price, claim without a source, expired picture rights, opt-out after approval, another brand’s campaign, two people saving at once, change after approval, repeated events, no answer from the provider, partial failure, pause, provider down.

## Checked on 23 December 2026

369 automated tests pass, lint has no errors and the production build passes. In a separate copy with made-up data, two people took one campaign from product to
result in the browser, and 17 pages were opened at phone width. Real products of one brand were read from Sales & Stock. A CDP key that covers several brands has only been tested with made-up keys.

Developer mode (`npm run dev`) can freeze on a small computer while posts are being collected. For daily use run `npm run build` once after each change, then `npm start`.

## Database

Migration 9 adds ten `marketing_*` tables and two columns to `campaign_content`. It changes no existing data. To go back, drop them as the note above the migration says.

## Waiting for others

| Who | What |
| --- | --- |
| Admin | The Sales & Stock token (“MCP + read-only API”) saved in **Workspace setup**; a CDP key, for one brand or several, saved in **Order attribution setup**; the tax rate and delivery cost of each brand; who signs off |
| CDP team | `activation/reach` for our keys; results by campaign for messaged and held-back people; a campaign permission for the pilot |
| Sales & Stock team | Core sizes per product, TheKit.in, shop reservations, safety stock |
| Finance | Final sales record, tax in net sales, delivery, payment and return costs |
| Hosting | A public address and a ChatGPT sign-in (OAuth) before ChatGPT on the web can use the chat tools |

## Next

1. Read the other brands’ products and compare ten of them with the Sales & Stock screens.
2. Match Sales & Stock articles with the shop’s products.
3. Agree on the pilot: one brand, one segment, one email, a provider, and people who give the final yes.
