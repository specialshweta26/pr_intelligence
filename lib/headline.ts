export const externalUrl = (url?: string | null) => url && /^https?:\/\//i.test(url) ? url : undefined;

/** Google News appends " - Publisher" to each headline. The publisher has its own place in the row. */
export function cleanHeadline(title?: string | null, publisher?: string | null) {
  const value = title?.trim() ?? '';
  const suffix = publisher?.trim() ? ` - ${publisher.trim()}` : '';
  return suffix && value.toLowerCase().endsWith(suffix.toLowerCase()) ? value.slice(0, -suffix.length).trim() : value;
}
