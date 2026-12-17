export const instagramFormatLabels = {
  image: 'Images', reel: 'Reels', video: 'Videos', carousel: 'Carousels', unknown: 'Unknown',
} as const;

export type InstagramFormat = keyof typeof instagramFormatLabels;

// The public hashtag endpoint reports Reels as VIDEO. An explicit Instagram
// Reel permalink identifies a Reel even when the product field is unavailable.
export const instagramReelPermalink = '^https://(www[.])?instagram[.]com/reels?/';

export function instagramFormat(mediaType?: string, productType?: string, url?: string): InstagramFormat {
  if (productType === 'REELS' || new RegExp(instagramReelPermalink, 'i').test(url ?? '')) return 'reel';
  if (mediaType === 'IMAGE') return 'image';
  if (mediaType === 'CAROUSEL_ALBUM') return 'carousel';
  if (mediaType === 'VIDEO') return 'video';
  return 'unknown';
}
