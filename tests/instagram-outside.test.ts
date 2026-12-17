import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeOutsidePosts, outsideSummary, postCode } from '@/lib/instagram-outside';

const at = new Date('2026-12-10T10:00:00Z');
const tag = (id: string, url: string, author: string, likes: number, sentiment = 'neutral') => ({
  id, url, author, likes, comments: 1, engagement: likes + 1, sentiment, caption: id, followers: 100, publishedAt: at }) as never;
const hashtag = (id: string, url: string, likes: number | null, sentiment: string | null = 'positive') => ({ id, url, content: id, publishedAt: at, likes, comments: likes === null ? null : 0, sentiment });

test('reads the same code from every kind of Instagram link', () => {
  assert.equal(postCode('https://www.instagram.com/p/AbC_1-x/'), 'AbC_1-x');
  assert.equal(postCode('https://www.instagram.com/someone/reel/AbC_1-x/?igsh=1'), 'AbC_1-x');
  assert.equal(postCode('https://example.com/p/1'), null);
});

test('counts a tagged post with a brand hashtag once and leaves out our own posts', () => {
  const posts = mergeOutsidePosts([
    tag('t1', 'https://www.instagram.com/reel/both/', 'fan', 5), tag('t2', 'https://www.instagram.com/p/tagged/', 'fan', 3), tag('t3', 'https://www.instagram.com/p/group/', 'One8World', 900),
  ], [
    hashtag('h1', 'https://www.instagram.com/p/both/', 9), hashtag('h2', 'https://www.instagram.com/p/hash/', null, null),
    hashtag('h3', 'https://www.instagram.com/p/own/', 50), hashtag('h4', 'https://www.instagram.com/p/group/', 900),
  ], { codes: new Set(['own']), handles: new Set(['one8world']) });
  assert.deepEqual(posts.map(({ id, foundBy }) => [id, foundBy]), [['both', 'both'], ['tagged', 'tag'], ['hash', 'hashtag']]);
  const both = posts[0];
  assert.deepEqual([both.likes, both.comments, both.engagement, both.tone, both.author], [9, 1, 10, 'positive', 'fan']);
  const total = outsideSummary(posts);
  assert.deepEqual([total.posts, total.tagged, total.hashtag, total.both, total.likes, total.engagement, total.perPost], [3, 2, 2, 1, 12, 14, 7]);
  assert.deepEqual(total.tone, { positive: 1, neutral: 1, mixed: 0, negative: 0, unclassified: 1 });
  assert.deepEqual(total.people, [{ name: 'fan', posts: 2, followers: 100, engagement: 14 }]);
});
