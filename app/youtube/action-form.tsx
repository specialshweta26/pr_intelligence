'use client';

import { useActionState } from 'react';
import type { Result } from './actions';

/** A form for a server action that shows what happened under it. */
export function ActionForm({ action, children, className }: { action: (prev: Result, form: FormData) => Promise<Result>; children: React.ReactNode; className?: string }) {
  const [state, run, pending] = useActionState(action, { ok: true, msg: '' });
  return <form action={run} className={className}>
    <fieldset disabled={pending} className="contents">{children}</fieldset>
    <p role="status" className={`w-full text-xs empty:hidden ${state.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{pending ? 'Saving…' : state.msg}</p>
  </form>;
}
