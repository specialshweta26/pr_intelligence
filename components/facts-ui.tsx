import type { Lang } from '@/lib/kpi-standard';

export const L = (lang: Lang, it: string, en: string) => (lang === 'it' ? it : en);

export function Section({ title, hint, children, className = '' }: {
  title: string; hint?: string; children: React.ReactNode; className?: string;
}) {
  return (
    <section className={`panel px-5 py-4 ${className}`}>
      <h2 className="text-sm font-semibold text-slate-200">{title}</h2>
      {hint && <p className="mb-3 mt-0.5 text-[11px] leading-snug text-slate-500">{hint}</p>}
      {!hint && <div className="mb-3" />}
      {children}
    </section>
  );
}
