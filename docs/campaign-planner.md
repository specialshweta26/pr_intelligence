# Campaign planner

`/planner` finds what is worth a campaign for a brand, creates the campaign, writes its content, and compares the days before, during and after.
It works for every brand. A brand with little data gets fewer opportunities and can still create a campaign of its own.

The app plans, writes and measures. It does not publish posts, send emails, start ads or spend money.

| Page | What it does |
| --- | --- |
| `/planner` | Every campaign, and ideas for the chosen brand |
| `/planner/new` | Creates a campaign: goal, story, dates, budget, content and targets |
| `/planner/research` | Where news, social posts and the community disagree |
| `/planner/guide` | The brand guide that copy follows and is checked against |
| `/planner/<id>` | One campaign: brief, content, results |

## Opportunities

Fixed rules over counts, for the dates in the filter bar (`lib/campaign-planner.ts`). No AI is used, and a rule cannot tell whether a campaign would work.

| Goal | Rule |
| --- | --- |
| Protect trust | A theme with at least 3 negative items that are at least 10% of it |
| Protect trust | At least 50 impressions for searches about fakes, complaints or refunds |
| Grow awareness | A theme with 20 or more social items and comments, and news at most 5% of that |
| Grow awareness | A theme up at least 50%, only when the earlier days were collected |
| Grow awareness | A theme with at least 10 positive items that are at least 60% of it |
| Capture demand | Google searches that are rising, rarely clicked, or without a strong page |

“Brand & market” and “General mentions” are too broad to plan on and are left out. A search that names neither the brand, its people nor a known
product is left out too, because it can be about something else.

## Brief

Starting a brief counts the opportunity again and saves its figures with their links, so the brief keeps what was true that day. Up to two articles and
two posts are added as examples. Comments and messages from people are never copied.

End a line with `[1]` to name its source. A line without one is marked “No source: your judgement”.

**Add lines with AI** is optional. It sends the sources, the campaign name, the brand guide and lessons from earlier campaigns to the AI provider chosen in Settings. A line
is kept only if it names a source and uses no figure that is missing from it. Orders and the budget are never sent. It adds lines and never replaces them.

## Content

A campaign holds up to 60 pieces: posts, ads, emails, landing pages, pitches to journalists, video scripts and briefs for a designer. Each has a day, its
words and an approval. The app makes no images or videos.

A piece cannot be approved while a part is empty or too long, or while it uses something the brand guide says never to say. A figure that is in no source,
brief or guide is pointed out, but does not stop an approval. Changing the words takes the approval back.

Writing with AI sends the brief, its sources, the brand guide, lessons and up to two approved pieces for the same channel of the same brand.

## Brand guide

Pasted guidelines are sorted into the empty fields by AI. A line that uses any word the pasted text does not is thrown away, so nothing is invented. The tone of
voice is the same field as in Settings, so Content Studio uses it too.

## Pitches and placements

Every planner campaign has one row in `pr_campaigns`, where its pitches and confirmed articles are logged on `/media/campaigns`. The row takes its name from the
planner, so a rename shows in both places. An approved pitch can be logged from the campaign; the app does not send it. A campaign made before the two were
connected, or by someone who may not change the planner, is marked “Not in the planner” and can be added by the brand’s owner or an admin.

Deleting a planner campaign keeps its logged pitches and placements. “Confirmed placements” counts articles by the day they were published in India, and has no
figure until something is logged.

## Before and after

All three spans have the same number of days, and only days that are over count. “After” appears once as many days have passed as the campaign lasted.
A campaign can last up to 90 days, because the CDP answers for at most 92.

- **Coverage** uses the market the brief was made with, and each figure opens its records.
- **Google searches** need Search Console. A span stays empty until Google has finished all its days.
- **Orders** need the brand’s CDP key, and only its owner and admins see them.

The comparison shows what changed, not what caused it.

## Targets, tests and lessons

A target is compared with the campaign days. A measure without a figure is named as a gap in the data, not as a miss. After the campaign, the target missed
by the largest share chooses one test for the next campaign from a fixed list in `lib/campaign-results.ts`. Lessons people write are given to the AI for the
brand’s next campaigns.
