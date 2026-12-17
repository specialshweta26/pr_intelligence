export const MAX_PROJECT_FEEDS = 32;

type FeedStatus = 'Publisher permission required' | 'Commercial permission unverified' | 'Endpoint failed';

type Candidate = {
  publisher: string;
  url: string;
  status: FeedStatus;
  detail: string;
};

const permission = 'Publisher permission required';
const review = 'Commercial permission unverified';
const failed = 'Endpoint failed';

function feed(publisher: string, url: string, status: FeedStatus, detail: string): Candidate {
  return { publisher, url, status, detail };
}

export const indiaFeedRegistry = [
  {
    category: 'Mainstream and national news',
    feeds: [
      feed('Times of India', 'https://timesofindia.indiatimes.com/rssfeedstopstories.cms', permission, 'Current RSS. Personal-use terms.'),
      feed('The Hindu', 'https://www.thehindu.com/news/national/feeder/default.rss', review, 'Current RSS.'),
      feed('Indian Express', 'https://indianexpress.com/feed/', permission, 'Current RSS. Personal and non-commercial terms.'),
      feed('Hindustan Times', 'https://www.hindustantimes.com/feeds/rss/india-news/rssfeed.xml', permission, 'Current RSS. Personal and non-commercial terms.'),
      feed('NDTV', 'https://feeds.feedburner.com/ndtvnews-top-stories', permission, 'Current RSS. Personal and non-commercial terms.'),
    ],
  },
  {
    category: 'Business and corporate news',
    feeds: [
      feed('Economic Times', 'https://economictimes.indiatimes.com/rssfeedstopstories.cms', permission, 'Current RSS. Aggregation requires consent.'),
      feed('Mint', 'https://www.livemint.com/rss/companiesRSS', failed, 'HTTP 404.'),
      feed('Business Standard', 'https://www.business-standard.com/rss/latest.rss', failed, 'HTTP 403.'),
      feed('Financial Express', 'https://www.financialexpress.com/feed/', failed, 'HTTP 410.'),
      feed('Moneycontrol', 'https://www.moneycontrol.com/rss/latestnews.xml', failed, 'HTTP 403.'),
    ],
  },
  {
    category: 'Advertising, marketing and PR',
    feeds: [
      feed('afaqs!', 'https://www.afaqs.com/rss', review, 'Current RSS.'),
      feed('exchange4media', 'https://www.exchange4media.com/rss', failed, 'Response did not parse as a feed.'),
      feed('Social Samosa', 'https://www.socialsamosa.com/feed/', failed, 'HTTP 404.'),
      feed('MediaNews4U', 'https://www.medianews4u.com/feed/', review, 'Current RSS.'),
      feed('Marketing Mind', 'https://marketingmind.in/feed/', review, 'Current RSS at the redirected URL.'),
    ],
  },
  {
    category: 'Retail, fashion and lifestyle',
    feeds: [
      feed('Retail4Growth', 'https://www.retail4growth.com/rss', failed, 'HTTP 404.'),
      feed('Vogue Business', 'https://www.voguebusiness.com/rss', failed, 'HTTP 404.'),
      feed('The Business of Fashion', 'https://www.businessoffashion.com/arc/outboundfeeds/rss/?outputType=xml', review, 'Current RSS at the redirected URL.'),
      feed('FashionNetwork', 'https://fashionnetwork.com/rss/news.xml', failed, 'HTTP 403.'),
      feed('Apparel Resources', 'https://apparelresources.com/feed/', review, 'Current RSS after trimming whitespace.'),
    ],
  },
  {
    category: 'Startups and consumer brands',
    feeds: [
      feed('YourStory', 'https://yourstory.com/feed', permission, 'Current RSS. Site terms restrict automated collection.'),
      feed('Inc42', 'https://inc42.com/feed/', review, 'Current RSS.'),
      feed('Entrackr', 'https://entrackr.com/feed/', failed, 'HTTP 404.'),
      feed('TechCrunch', 'https://techcrunch.com/feed/', permission, 'Current RSS. Feed terms limit reuse to attributed display with links.'),
    ],
  },
];
