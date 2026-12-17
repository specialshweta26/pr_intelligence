export type ContentLocale = 'en' | 'it';

export async function getContentLocale(): Promise<ContentLocale> {
  return 'en';
}

export function localeDirective(locale: ContentLocale): string {
  const language = locale === 'it' ? 'Italian' : 'English';
  return `\n\nWrite all user-facing output in ${language}. Keep JSON keys and controlled values as specified. Preserve names, literal search terms, quotes, and source excerpts in their original language when the task calls for them.`;
}
