'use client';

import { useActionState } from 'react';
import { findJournalists, saveMediaContact } from '../actions';
import { HiddenFields, RelationForm } from '../relation-form';
import { buttonClass, fieldClass } from '../relation-styles';

export function JournalistSearch({ projectId, listId, indiaPilot }: {
  projectId: number; listId?: number; indiaPilot: boolean;
}) {
  const [state, action, pending] = useActionState(findJournalists, null);
  return <>
    <form action={action} className="space-y-3">
      <input type="hidden" name="projectId" value={projectId} />
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end">
        <label className="block text-xs text-slate-300">Beat
          <input name="beat" list="journalist-beats" required minLength={2} maxLength={100}
            defaultValue={state?.beat} className={`${fieldClass} mt-1`} placeholder="e.g. Footwear" />
        </label>
        <datalist id="journalist-beats">
          {(indiaPilot ? ['Footwear', 'Sportswear', 'Sports business', 'Retail', 'Consumer brands', 'Startups']
            : ['Business', 'Retail', 'Technology', 'Sports', 'Sustainability']).map((beat) => <option key={beat} value={beat} />)}
        </datalist>
        <label className="block text-xs text-slate-300">Source country
          <input name="country" maxLength={2} pattern="[A-Za-z]{2}" placeholder="Any · e.g. IN"
            className={`${fieldClass} mt-1`} />
        </label>
        <button className={buttonClass} disabled={pending}>{pending ? 'Searching…' : 'Find journalists'}</button>
      </div>
      <label className="flex items-center gap-2 text-xs text-slate-300">
        <input type="checkbox" name="live" /> Search beyond this project with NewsCatcher (uses provider credits)
      </label>
    </form>
    {state?.msg && <p role={state.ok ? 'status' : 'alert'} className="mt-3 text-sm text-amber-200">{state.msg}</p>}
    {state?.results && <div className="mt-4 space-y-2" aria-live="polite">
      <p className="text-xs text-slate-400">{state.results.length} matching {state.results.length === 1 ? 'byline' : 'bylines'} for {state.beat}</p>
      {!state.results.length && <p className="text-sm text-slate-300">Try a broader beat or search all source countries. Agilitas Brand Intelligence needs an article with a named byline to suggest a journalist.</p>}
      {state.results.map((result) => <div className="rounded-lg border border-[var(--border)] px-3 py-3" key={`${result.name}|${result.outlet}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">{result.name}</h3>
            <p className="text-xs text-slate-400">{result.outlet}{result.country ? ` · ${result.country.toUpperCase()}` : ''} · {result.date}</p>
            <a href={result.url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-sm text-sky-300 hover:underline">{result.title}</a>
          </div>
          {listId && <RelationForm action={saveMediaContact} label="Save to list" secondary>
            <HiddenFields fields={{ projectId, listId, name: result.name, outlet: result.outlet, beat: state.beat, evidence: result.url }} />
          </RelationForm>}
        </div>
      </div>)}
      {!!state.results.length && !listId && <p className="text-xs text-slate-400">Create a media list to save journalists.</p>}
    </div>}
  </>;
}
