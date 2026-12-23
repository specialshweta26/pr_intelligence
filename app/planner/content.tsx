import { Fragment } from 'react';
import { logPitch } from '@/app/media/actions';
import { HiddenFields, RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { dayName, stamp } from '@/app/youtube/parts';
import { CopyButton } from '@/components/copy-button';
import { Section } from '@/components/insight-kit';
import { CHANNELS, checksOf, isChannel, lengthOf, partsOf, type ChannelId } from '@/lib/campaign-content';
import type { campaignContent } from '@/lib/db/schema';
import { addPiece, approvePiece, removePiece, savePiece, writeAll, writePiece } from './actions';

type Piece = typeof campaignContent.$inferSelect;
/** What is needed to log an approved pitch as sent. */
type Outreach = { campaignId: number; today: string; contacts: { id: number; name: string; outlet: string }[]; pitches: { id: number; contentId: number | null; recipient: string; status: string }[] };
type Rules = { avoid: string; sources: string[]; names: string[] };

/** What will be published, in the order it should go out, with the words, checks and approval of each piece. */
export function ContentPlan({ pieces, ids, rules, canEdit, aiReady, outreach }: { outreach: Outreach | null; pieces: Piece[]; ids: { projectId: number; id: number }; rules: Rules; canEdit: boolean; aiReady: boolean }) {
  const known = pieces.flatMap((piece) => isChannel(piece.channel) ? [{ ...piece, channel: piece.channel }] : []).toSorted((a, b) => (a.day ?? '9999').localeCompare(b.day ?? '9999') || a.id - b.id);
  const approved = known.filter(({ approvedAt }) => approvedAt).length;
  const empty = known.filter(({ parts }) => !Object.values(parts).some(Boolean)).length;
  return <Section title="Content" note={known.length ? `${known.length} ${known.length === 1 ? 'piece' : 'pieces'}, ${approved} approved. The app publishes nothing: copy approved pieces to their channel yourself.` : 'Posts, ads, emails and pages for this campaign.'}>
    {known.length > 0 && <ul className="space-y-3">{known.map((piece) => <PieceCard key={piece.id} outreach={outreach} piece={piece} ids={ids} rules={rules} canEdit={canEdit} aiReady={aiReady} />)}</ul>}
    {canEdit && <div className="mt-4 flex flex-wrap items-start gap-x-8 gap-y-3">
      <RelationForm action={addPiece} label="Add" secondary className="flex flex-wrap items-center gap-2"><HiddenFields fields={ids} /><select name="channel" aria-label="Channel" className={`${fieldClass} !w-auto`}>{Object.entries(CHANNELS).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}</select></RelationForm>
      {aiReady && empty > 1 && <RelationForm action={writeAll} label={`Write ${Math.min(empty, 6)} empty pieces with AI`} secondary className="space-y-2"><HiddenFields fields={ids} /></RelationForm>}
    </div>}
    {canEdit && known.length > 0 && <p className="mt-3 text-xs text-slate-500">{aiReady ? 'Writing with AI sends the brief, its sources, the brand guide and earlier approved copy to the AI provider chosen in Settings. The budget and orders are never sent.' : 'AI writing is off: the spending limit is reached or no key is set. You can write each piece yourself.'}</p>}
  </Section>;
}

/** `whole`: the words are signed off with the whole campaign, so the piece has no approval of its own. */
export function PieceCard({ piece, ids, rules, canEdit, aiReady, outreach, whole = false }: { whole?: boolean; outreach: Outreach | null; piece: Piece & { channel: ChannelId }; ids: { projectId: number; id: number }; rules: Rules; canEdit: boolean; aiReady: boolean }) {
  const { label } = CHANNELS[piece.channel];
  const parts = partsOf(piece.channel);
  const written = Object.values(piece.parts).some(Boolean);
  const checks = written ? checksOf(piece.channel, piece.parts, rules) : [];
  const fields = { ...ids, pieceId: piece.id };
  return <li className="rounded-lg border border-white/10 p-3">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h3 className="font-medium text-slate-100">{label}</h3><span className="text-xs text-slate-400">{piece.day ? dayName(piece.day) : 'No day yet'}</span>
      <span className={`rounded px-1.5 py-0.5 text-xs ${piece.approvedAt ? 'bg-emerald-400/10 text-emerald-200' : 'bg-white/5 text-slate-300'}`}>{piece.approvedAt ? `Approved ${stamp.format(piece.approvedAt)}` : written ? piece.byAi ? 'Draft, started with AI' : 'Draft' : 'Empty'}</span>
      {written && <span className="ml-auto"><CopyButton text={parts.map(([key]) => piece.parts[key]).filter(Boolean).join('\n\n')} /></span>}</div>
    {written && (piece.channel === 'email' ? <EmailPreview parts={piece.parts} /> : <dl className="mt-2 space-y-2 text-sm">{parts.map(([key, part]) => <div key={key}><dt className="text-xs text-slate-500">{part.label}</dt><dd className="whitespace-pre-line break-words text-slate-200">{piece.parts[key] || '—'}</dd></div>)}</dl>)}
    {checks.length > 0 && <ul className="mt-2 space-y-1 text-xs">{checks.map(({ blocks, text }) => <li key={text} className={blocks ? 'text-rose-300' : 'text-amber-200'}>{blocks ? 'Fix: ' : ''}{text}</li>)}</ul>}
    {piece.channel === 'pitch' && outreach && <SentTo piece={piece} projectId={ids.projectId} outreach={outreach} canEdit={canEdit} />}
    {canEdit && <div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-2">
      {/* A new form for new words, so an old “Approved” message does not stay beside them. */}
      {written && !whole && <RelationForm key={piece.updatedAt.toISOString()} action={approvePiece} label={piece.approvedAt ? 'Take back approval' : 'Approve'} secondary className="space-y-1"><HiddenFields fields={fields} /></RelationForm>}
      {aiReady && !written && <RelationForm action={writePiece} label="Write with AI" secondary className="space-y-1"><HiddenFields fields={fields} /></RelationForm>}
      <details className="min-w-0 flex-1 basis-full text-sm" open={false}><summary className="cursor-pointer text-xs text-slate-400">{written ? 'Edit' : 'Write it yourself, or change the day'}</summary>
        <RelationForm action={savePiece} label="Save" secondary className="mt-2 space-y-3"><Fragment key={piece.updatedAt.toISOString()}><HiddenFields fields={fields} />
          <label className="grid w-44 gap-1 text-xs text-slate-400">Goes out on<input type="date" name="day" defaultValue={piece.day ?? ''} className={fieldClass} /></label>
          {parts.map(([key, part]) => <label key={key} className="grid gap-1 text-xs text-slate-400"><span>{part.label}, up to {part.max.toLocaleString('en-IN')} characters{piece.parts[key] ? ` (now ${lengthOf(piece.parts[key]).toLocaleString('en-IN')})` : ''}</span>
            {part.rows ? <textarea name={`part_${key}`} rows={part.rows} defaultValue={piece.parts[key] ?? ''} className={fieldClass} /> : <input name={`part_${key}`} defaultValue={piece.parts[key] ?? ''} className={fieldClass} />}</label>)}</Fragment></RelationForm>
        <div className="mt-3 flex flex-wrap gap-4">{aiReady && written && <details className="text-xs"><summary className="cursor-pointer text-slate-400">Write it again with AI</summary><RelationForm action={writePiece} label="Replace these words" secondary className="mt-2 space-y-1"><HiddenFields fields={fields} /></RelationForm></details>}
          <details className="text-xs"><summary className="cursor-pointer text-slate-400">Remove this piece</summary><RelationForm action={removePiece} label="Remove for good" secondary className="mt-2 space-y-1"><HiddenFields fields={fields} /></RelationForm></details></div>
      </details></div>}
  </li>;
}

function SentTo({ piece, projectId, outreach, canEdit }: { piece: Piece; projectId: number; outreach: Outreach; canEdit: boolean }) {
  const sent = outreach.pitches.filter(({ contentId }) => contentId === piece.id);
  return <div className="mt-3 text-sm">
    {sent.length > 0 && <p className="text-slate-300"><span className="text-slate-400">Logged for:</span> {sent.map(({ recipient, status }) => `${recipient} (${status})`).join(', ')}</p>}
    {canEdit && piece.approvedAt && <details className="mt-1"><summary className="cursor-pointer text-xs text-sky-300">Log who you sent it to</summary>
      <RelationForm action={logPitch} label="Log pitch" secondary className="mt-2 grid gap-3 sm:grid-cols-4 [&>button]:w-fit"><HiddenFields fields={{ projectId, campaignId: outreach.campaignId, contentId: piece.id, status: 'sent' }} />
        {outreach.contacts.length > 0 && <label className="grid gap-1 text-xs text-slate-400 sm:col-span-2">From your media lists<select name="contactId" className={fieldClass}><option value="">Someone else</option>{outreach.contacts.map(({ id, name, outlet }) => <option key={id} value={id}>{name} · {outlet}</option>)}</select></label>}
        <label className="grid gap-1 text-xs text-slate-400">{outreach.contacts.length ? 'Someone else' : 'Name or outlet'}<input name="recipient" maxLength={250} className={fieldClass} /></label>
        <label className="grid gap-1 text-xs text-slate-400">Sent on<input type="date" name="date" required defaultValue={outreach.today} className={fieldClass} /></label></RelationForm></details>}
  </div>;
}

/** Roughly how the email looks in the inbox, on a computer and on a phone. */
function EmailPreview({ parts }: { parts: Record<string, string> }) {
  const mail = <div className="rounded-md bg-white p-4 text-slate-800"><p className="whitespace-pre-line break-words text-sm leading-relaxed">{parts.body}</p>{parts.button && <p className="mt-4"><span className="inline-block rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white">{parts.button}</span></p>}</div>;
  return <div className="mt-2"><p className="truncate text-sm"><span className="font-medium text-slate-100">{parts.subject || 'No subject'}</span> <span className="text-slate-400">{parts.preview}</span></p>
    <div className="mt-2 grid items-start gap-3 md:grid-cols-[minmax(0,1fr)_320px]"><div className="hidden md:block"><p className="mb-1 text-xs text-slate-500">Computer</p>{mail}</div><div className="max-w-80"><p className="mb-1 text-xs text-slate-500">Phone</p>{mail}</div></div></div>;
}
