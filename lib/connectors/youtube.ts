import type { Connector, RawMention } from './types';
import { fetchJson, truncate } from './util';
import { cfg } from '@/lib/connector-config';

type SearchItem = {
  id: { videoId?: string };
  snippet: {
    title: string; description: string; channelTitle: string;
    publishedAt: string; defaultAudioLanguage?: string;
  };
};
type VideoDetails = { id: string; snippet?: { description?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } };

export const youtube: Connector = {
  id: 'youtube',
  label: 'YouTube',
  tier: 'freekey',
  enabled: () => Boolean(cfg('YOUTUBE_API_KEY')),
  disabledReason: 'Requires a YouTube API key (free from Google Cloud Console): enter it here',
  async fetchMentions(q) {
    const key = cfg('YOUTUBE_API_KEY')!;
    const out: RawMention[] = [];
    const market = q.countries.length === 1 ? q.countries[0] : undefined;
    const language = q.languages.length === 1 ? q.languages[0] : undefined;
    // La quota gratuita (10.000 unità/giorno) si consuma in fretta con search
    // (100 unità a chiamata): limitiamo a 2 keyword per esecuzione.
    // A search costs the same for 50 results, the most YouTube returns, as for fewer.
    for (const kw of q.anyTerms.slice(0, 2)) {
      const params = new URLSearchParams({ part: 'snippet', type: 'video', order: 'date', maxResults: '50', q: kw, key });
      if (market) params.set('regionCode', market.toUpperCase());
      // Only videos since the resume point, so the 50 results are all new ones.
      if (q.since) params.set('publishedAfter', q.since.toISOString().replace(/\.\d{3}Z$/, 'Z'));
      if (language) params.set('relevanceLanguage', language);
      const search = await fetchJson<{ items?: SearchItem[] }>(
        `https://www.googleapis.com/youtube/v3/search?${params}`,
      );
      const items = (search.items ?? []).filter((i) => i.id.videoId);
      if (items.length === 0) continue;
      const ids = items.map((i) => i.id.videoId).join(',');
      // Search shortens descriptions, which can cut off the brand name. The full text comes with the counters at no extra cost.
      const details = await fetchJson<{ items?: VideoDetails[] }>(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${ids}&key=${key}`,
      );
      const byId = new Map((details.items ?? []).map((video) => [video.id, video]));
      for (const it of items) {
        const video = byId.get(it.id.videoId!);
        const s = video?.statistics ?? {};
        out.push({
          source: 'youtube',
          externalId: it.id.videoId!,
          url: `https://www.youtube.com/watch?v=${it.id.videoId}`,
          title: it.snippet.title,
          content: truncate(video?.snippet?.description || it.snippet.description || it.snippet.title, 2000),
          author: it.snippet.channelTitle,
          community: it.snippet.channelTitle,
          publishedAt: new Date(it.snippet.publishedAt),
          language: it.snippet.defaultAudioLanguage?.slice(0, 2),
          engagement: {
            likes: Number(s.likeCount ?? 0),
            comments: Number(s.commentCount ?? 0),
            views: Number(s.viewCount ?? 0),
          },
          reach: Number(s.viewCount ?? 0),
        });
      }
    }
    return out;
  },
};
