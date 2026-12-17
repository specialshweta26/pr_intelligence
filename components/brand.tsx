import { LOGO_HEIGHT, LOGO_LETTERS, LOGO_SLASH, LOGO_WIDTH } from '@/lib/brand-logo';
import { APP_BYLINE, APP_NAME, DEFAULT_NAME } from '@/lib/brand';

/** The Agilitas logo. The letters take the surrounding text colour, so it reads on dark and light. */
export function BrandLogo({ className = 'h-7' }: { className?: string }) {
  return (
    <svg viewBox={`0 0 ${LOGO_WIDTH} ${LOGO_HEIGHT}`} className={`${className} w-auto shrink-0`} role="img" aria-label="Agilitas">
      {LOGO_LETTERS.map((d) => <path key={d} d={d} fill="currentColor" />)}
      {LOGO_SLASH.map(({ d, fill }) => <path key={d} d={d} fill={fill} />)}
    </svg>
  );
}

export function Brand({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const logo = size === 'lg' ? 'h-11' : size === 'sm' ? 'h-6' : 'h-8';
  const line = size === 'lg' ? 'text-[11px]' : 'text-[9px]';
  // A name set through the environment is not Agilitas, so it is written instead of drawn.
  return (
    <span className="flex min-w-0 flex-col items-start leading-none">
      {APP_NAME === DEFAULT_NAME ? <BrandLogo className={`${logo} text-slate-100`} />
        : <span className={`${size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-base' : 'text-lg'} font-semibold`}>{APP_NAME}</span>}
      {APP_BYLINE && <span className={`${line} mt-1 hidden whitespace-nowrap font-medium uppercase tracking-[0.14em] text-slate-400 sm:block`}>{APP_BYLINE}</span>}
    </span>
  );
}
