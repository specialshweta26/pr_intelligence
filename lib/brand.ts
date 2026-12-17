export const DEFAULT_NAME = 'Agilitas Brand Intelligence';
/** Shown in the menu, page titles and exported files. Both can be changed in the environment. */
export const APP_NAME = process.env.NEXT_PUBLIC_BRAND_NAME || DEFAULT_NAME;
/** The line under the logo. The logo already says Agilitas. */
export const APP_BYLINE = process.env.NEXT_PUBLIC_BRAND_BYLINE || (APP_NAME === DEFAULT_NAME ? 'Brand Intelligence' : '');
