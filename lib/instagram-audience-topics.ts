export const audienceSources = ['comment', 'reply', 'dm', 'mention', 'tag'] as const;
export type AudienceSource = typeof audienceSources[number];
export const audienceSentiments = ['positive', 'negative', 'neutral', 'mixed', 'unclassified'] as const;
export type AudienceSentiment = typeof audienceSentiments[number];
export type AudienceTopic = { name: string; sentiment: AudienceSentiment };

const topics = [
  ['Sizing & fit', /\b(?:siz(?:e|es|ing)|fit(?:s|ting)?|tight|loose|wide feet|narrow|true to size|runs (?:small|large))\b/i],
  ['Comfort', /\b(?:comfort\w*|cushion\w*|blisters?|foot pain|soft|breathab\w*)\b/i],
  ['Design & colour', /\b(?:design\w*|colou?r\w*|looks?|style|styling|aesthetic\w*|colourway\w*|colorway\w*)\b/i],
  ['Quality & durability', /\b(?:quality|durab\w*|stitch\w*|sole|peel\w*|torn|tear\w*|material\w*|manufactur\w*)\b/i],
  ['Sport & performance', /\b(?:running|training|gym|cricket|performance|grip|stability|traction|workouts?|marathon\w*)\b/i],
  ['Price & offers', /\b(?:pric\w*|cost\w*|expensive|affordable|overpriced|cheap|worth|discount\w*|offer\w*|sale|budget|value for money)\b|₹/i],
  ['Stock & stores', /\b(?:stock|restock\w*|sold out|availability|available|stores?|where (?:to|can i) buy)\b/i],
  ['Orders & delivery', /\b(?:order\w*|deliv\w*|ship\w*|courier|track\w*|parcel|dispatch\w*)\b/i],
  ['Returns & customer support', /\b(?:refund\w*|return\w*|exchange\w*|support|customer (?:care|service)|helpline|respond\w*|no reply)\b/i],
  ['Virat Kohli', /\b(?:virat|kohli|king kohli)\b/i],
  ['Launches & collaborations', /\b(?:launch\w*|collab\w*|partnership\w*|collection\w*|campaign\w*|new drop)\b/i],
] as const;

const positive = /\b(?:love\w*|love|great|amazing|excellent|awesome|perfect\w*|nice|best|good|beautiful|stylish|comfortable|soft|affordable|worth it|fantastic|impress\w*|satisfied|fast|quick|thank\w*|congrat\w*)\b|❤️|🔥|😍|👏|👍|🙌/giu;
const negative = /\b(?:hate\w*|bad|worst|poor|terrible|awful|disappoint\w*|uncomfort\w*|hurt\w*|overpriced|expensive|delay\w*|late|broken|defect\w*|scam|frustrat\w*|unacceptab\w*|torn|blisters?|never arrived|no reply|out of stock|too (?:small|large|tight|loose)|(?:still waiting|not received|no refund))\b|😡|👎|🤬|😞/giu;

function tone(value: string): AudienceSentiment {
  if (!value.replace(/@\S+|https?:\/\/\S+/g, '').trim()) return 'unclassified';
  let pro = 0;
  let con = 0;
  for (const [pattern, sign] of [[positive, 1], [negative, -1]] as const) {
    for (const match of value.matchAll(pattern)) {
      const prefix = value.slice(0, match.index).match(/[^.!?;,]*$/)?.[0] ?? '';
      const negated = /\b(?:not|never|no|isn't|wasn't|don't|didn't|can't)(?:\s+[a-z]+){0,2}\s*$/i.test(prefix);
      if (sign * (negated ? -1 : 1) > 0) pro++;
      else con++;
    }
  }
  if (pro && con) return 'mixed';
  if (pro) return 'positive';
  if (con) return 'negative';
  return /\b(?:what|which|how|where|when|will|can|is|are|the|for|with|this|your)\b|\?/.test(value)
    ? 'neutral' : 'unclassified';
}

export function classifyInstagramAudience(text: string) {
  const normalized = text.normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'")
    .replace(/https?:\/\/\S+|@[\w.]+/g, ' ').trim();
  const segments = normalized.split(/[.!?;\n]+|\b(?:but|however|although)\b/).filter(Boolean);
  const sentiment = tone(normalized);
  const labels = topics.flatMap(([name, pattern]): AudienceTopic[] => {
    const matches = segments.filter((segment) => pattern.test(segment));
    if (!matches.length) return [];
    const sentiments = new Set(matches.map(tone));
    // Count a topic once per polarity and item, even when the text repeats it.
    const polarities = (['positive', 'negative'] as const).filter((entry) => sentiments.has(entry));
    return (polarities.length ? polarities : [sentiments.has('mixed') ? 'mixed' : 'neutral'] as const)
      .map((entry) => ({ name, sentiment: entry }));
  });
  return { sentiment, topics: labels };
}
