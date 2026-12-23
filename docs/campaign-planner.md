# Campaign planner

`/planner` finds what is worth a campaign for a brand, keeps a brief with a source for each claim, and compares the days before, during and after.
It works for every brand. A brand with little data gets fewer opportunities and can still start an empty brief.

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

**Add lines with AI** is optional. It sends the sources, the campaign name and the brand’s tone of voice to the AI provider chosen in Settings. A line
is kept only if it names a source and uses no figure that is missing from it. Orders and the budget are never sent. It adds lines and never replaces them.

## Before and after

All three spans have the same number of days, and only days that are over count. “After” appears once as many days have passed as the campaign lasted.
A campaign can last up to 90 days, because the CDP answers for at most 92.

- **Coverage** uses the market the brief was made with, and each figure opens its records.
- **Google searches** need Search Console. A span stays empty until Google has finished all its days.
- **Orders** need the brand’s CDP key, and only its owner and admins see them.

The comparison shows what changed, not what caused it.
