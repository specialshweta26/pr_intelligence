/** "one8 PR Intelligence" reads as "one8" wherever brands sit next to each other. */
export const brandName = (name: string) => name.replace(/\s+(PR|brand|media)\s+intelligence$/i, '').trim() || name;
