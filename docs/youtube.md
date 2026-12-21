# YouTube collection

Code: `lib/youtube`. Pages: `/youtube` (videos), `/youtube/health` (what has been searched), `/youtube/setup` (words, channels, quota).

## Starting it

1. Enable **YouTube Data API v3** in one Google Cloud project and add its key in Settings → Sources → YouTube (or `YOUTUBE_API_KEY`). The key is only used on the server.
2. Run `npm run db:migrate` (migration 3 adds the tables). The engine needs Postgres and the worker: the web app runs it, or `npm run worker` with `WORKER=external`.
3. In `/youtube/setup`, copy the limits shown on the project's Quotas page, switch the engine on, add each brand's keyword groups and start its backfill.

## How it works

- Every five minutes the worker takes the most urgent work: scheduled collection, retries, rechecks, backfill, then extra searches. It looks again after every search, so a backfill never holds up the schedule.
- **Scheduled collection** (06:00, 12:00, 18:00 and 23:30 IST) searches the last 24 hours, or up to 7 days after a stop, and reads the uploads of watched channels.
- **Rechecks**, once a day: the day before yesterday, one more day of the last week, and one day of the last month if searches are left. A longer recheck is started by hand.
- **Backfill** searches one IST day at a time, newest first. A day with more results than the page limit is split 24 → 12 → 6 → 3 → 1 hours. One still too full is marked partly collected and searched in other orders and by single keyword group; those extra searches never split or add more.
- The page reached is saved after every page. A stopped worker or used-up quota continues from there.
- A video is stored once, by its YouTube id, and linked to every brand it is about, with the reason. Rules decide, not AI. A person's correction is never overwritten.
- `totalResults` is not used: YouTube only estimates it. "Completed" means every search was read to its last page, not that YouTube listed every video.
- YouTube does not say whether a video is a Short, so the app does not guess from its length.

## Quota

YouTube counts searches as calls (100 a day by default) and everything else as units (10,000 a day by default; 1 per call), starting again at midnight Pacific time. A search page costs one call. By default 45 calls are kept for scheduled work, which leaves 55 a day for the backfill. More quota comes from YouTube's [audit and quota form](https://support.google.com/youtube/contact/yt_api_form). Several projects or keys to get around a limit are against its terms, and the app does not support them.

## YouTube's rules

| Rule (Developer Policies) | What the app does |
|---|---|
| III.E.4: stored data is refreshed or deleted within 30 days | Refreshed daily for a video's first month, then every 25 days; deleted at 30. Daily figures and comments are deleted after 30 days. |
| III.E.4.h: no new metrics made from YouTube data | YouTube is left out of AI analysis, engagement totals and media value until an admin records YouTube's approval in Setup. |
| III.E.2.a: no totals across unrelated channels | Views are shown for each video and never added up. Pages count videos. |
| III.F: YouTube named as the source, terms linked | On every YouTube page. |
| III.E.1, III.E.6: no downloads, no scraping | Only the official API is used. Thumbnails are shown from YouTube. |

Still for the owner to settle: a published privacy policy (Terms of Service 7), and whether the counts and the kinds of video this app works out need YouTube's review. This is not legal advice.
