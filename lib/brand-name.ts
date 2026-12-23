/** "one8 PR Intelligence" reads as "one8" wherever brands sit next to each other. */
export const brandName = (name: string) => name.replace(/\s+(PR|brand|media)\s+intelligence$/i, '').trim() || name;

const fold = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The one entry another system has for a brand: “Lotto” for “Lotto India”. Nothing when none fits, or several do. */
export function matchBrand<T extends { name: string }>(name: string, there: T[]): T | null {
  const own = fold(name);
  const exact = there.filter((item) => fold(item.name) === own);
  const near = there.map((item) => [item, fold(item.name)] as const).filter(([, other]) => Math.min(own.length, other.length) > 2 && (own.startsWith(other) || other.startsWith(own))).map(([item]) => item);
  return exact.length === 1 ? exact[0] : !exact.length && near.length === 1 ? near[0] : null;
}
