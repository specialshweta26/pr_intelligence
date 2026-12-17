/**
 * Hashtags only one8 uses, so a post carrying one counts even if its caption never says “one8”.
 * Broad ones it also watches, such as #ViratKohli or #Sneakers, are left out on purpose.
 */
export const one8OwnHashtags = ['one8world', 'one8shoes', 'one8footwear', 'one8sneakers', 'one8sports', 'one8running', 'one8cricket', 'one8india',
  'seamxviii', 'seam18', 'seamxviiisignature', 'seamxviiiog', 'seampavilion'];

export const one8BrandPattern = String.raw`(\mone8\M|#(${one8OwnHashtags.join('|')})\M)`;
export const one8RestaurantPattern = String.raw`\mone8[[:space:]_-]*commune\M`;

const brand = new RegExp(String.raw`(?<![\p{L}\p{N}_])one8(?![\p{L}\p{N}_])|#(?:${one8OwnHashtags.join('|')})(?![\p{L}\p{N}_])`, 'iu');

export function matchesOne8Brand(text: string) {
  return brand.test(text)
    && !/(?<![\p{L}\p{N}_])one8[\s_-]*commune(?![\p{L}\p{N}_])/iu.test(text);
}
