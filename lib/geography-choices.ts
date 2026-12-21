/** The filter's choices, in its order. */
export const geographyChoices = {
  all: 'Global: all content', in: 'India: all relevant', declared: 'India: declared Indian channels', inferred: 'India: inferred Indian channels', targeting: 'India: international creators', aimed: 'India: publisher country unknown',
  other: 'International', unknown: 'Unknown geography', conflict: 'Conflicting evidence',
} as const;
