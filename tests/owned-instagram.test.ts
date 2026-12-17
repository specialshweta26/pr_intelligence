import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchOwnedInstagram } from '../lib/owned-instagram';

const account = '123456';

test('owned Instagram fetches account reach and lifetime post metrics, preserving missing metrics and zeros', async () => {
  const requests: string[] = [];
  const fakeFetch: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    requests.push(url.pathname);
    assert.equal(url.hostname, 'graph.facebook.com');
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer test-token');
    assert.ok(!url.searchParams.has('access_token'));
    if (url.pathname.endsWith('/media')) {
      if (url.searchParams.get('after') === 'second-page') {
        assert.equal(url.searchParams.get('limit'), '49');
        return Response.json({ data: [{ id: '654322', media_type: 'IMAGE' }] });
      }
      return Response.json({
        data: [{ id: '654321', media_product_type: 'REELS', caption: 'Product launch', like_count: 0 }],
        paging: { next: 'https://graph.facebook.com/v21.0/123456/media?after=second-page', cursors: { after: 'second-page' } },
      });
    }
    if (url.pathname.endsWith('/654321/insights')) return Response.json({
      data: url.searchParams.get('metric')?.includes('ig_reels_avg_watch_time') ? [
        { name: 'ig_reels_avg_watch_time', values: [{ value: 8200 }] },
        { name: 'ig_reels_video_view_total_time', total_value: { value: 40_000 } },
      ] : [
        { name: 'reach', values: [{ value: 1500 }] }, { name: 'saved', total_value: { value: 12 } },
        { name: 'views', values: [{ value: 2075 }] },
      ],
    });
    if (url.pathname.endsWith('/654322/insights')) return Response.json({ data: [] });
    if (url.pathname.endsWith('/insights')) return Response.json({
      data: [{ name: 'reach', values: [{ value: 100, end_time: '2026-12-09T08:00:00+0000' }] }],
    });
    if (url.pathname.endsWith('/me/accounts')) return Response.json({
      data: [{ name: 'Example Page', instagram_business_account: { id: account } }],
    });
    return Response.json({ id: account, username: 'examplebrand', followers_count: 100, media_count: 8 });
  };
  const result = await fetchOwnedInstagram(account, 'test-token', { fetcher: fakeFetch });
  assert.equal(requests.length, 8);
  assert.equal(result.page, 'Example Page');
  assert.deepEqual(result.dailyReach, [{ endDate: '2026-12-09', reach: 100 }]);
  assert.equal(result.posts[0].likes, 0);
  assert.equal(result.posts[0].shares, null);
  assert.equal(result.posts[0].saves, 12);
  assert.equal(result.posts[0].format, 'reel');
  assert.equal(result.posts[0].views, 2075);
  assert.equal(result.posts[0].averageWatchMs, 8200);
  assert.equal(result.posts[0].totalWatchMs, 40_000);
  assert.equal(result.posts[1].format, 'image');
  assert.equal(result.posts[1].averageWatchMs, null);
});
