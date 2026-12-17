'use client';

import { useActionState, type ReactNode } from 'react';
import { buttonClass, quietButtonClass } from './relation-styles';

type Result = { ok: boolean; msg: string };
export type RelationAction = (previous: Result | null, data: FormData) => Promise<Result>;

export function RelationForm({ action, label, children, secondary, className }: {
  action: RelationAction; label: string; children: ReactNode; secondary?: boolean; className?: string;
}) {
  const [result, submit, pending] = useActionState(action, null);
  return (
    <form action={submit} className={className ?? 'space-y-3'}>
      {children}
      <button type="submit" disabled={pending} className={secondary ? quietButtonClass : buttonClass}>
        {pending ? 'Saving…' : label}
      </button>
      {result && <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-xs text-emerald-300' : 'text-xs text-rose-300'}>{result.msg}</p>}
    </form>
  );
}

export function HiddenFields({ fields }: { fields: Record<string, string | number | undefined> }) {
  return Object.entries(fields).map(([name, value]) =>
    value === undefined ? null : <input key={name} type="hidden" name={name} value={value} />);
}
