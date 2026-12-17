export const eventKinds = { launch: 'Launch', campaign: 'Campaign', pr: 'PR activity', incident: 'Incident', other: 'Other' } as const;

/** Events without a kind were extracted from the news by AI. */
export const eventLabel = (kind: string | null) =>
  kind && Object.hasOwn(eventKinds, kind) ? eventKinds[kind as keyof typeof eventKinds] : 'From the news';
