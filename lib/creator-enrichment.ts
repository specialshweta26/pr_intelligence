const platforms: Record<string, string> = {
  instagram: 'instagram', tiktok: 'tiktok', youtube: 'youtube', x: 'twitter', snapchat: 'snapchat',
};

export function creatorPlatform(source: string, handle: string) {
  if (!Object.hasOwn(platforms, source) || !/^@[\p{L}\d._-]{1,100}$/u.test(handle)) return null;
  return platforms[source];
}

export type CreatorSnapshot = {
  followers: number | null;
  engagementRate: number | null;
  audienceCountry: string | null;
  fetchedAt: string;
};

export function parseCreatorSnapshot(payload: unknown, fetchedAt: string): CreatorSnapshot {
  function fields(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  }
  const numberOrNull = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  const data = fields(fields(payload).data);
  const performance = fields(data.performance_engagement);
  const country = fields(data.audience).top_country;
  return {
    followers: numberOrNull(performance.followers),
    engagementRate: numberOrNull(performance.engagement_rate),
    audienceCountry: typeof country === 'string' && /^[A-Z]{2}$/i.test(country) ? country.toUpperCase() : null,
    fetchedAt,
  };
}
