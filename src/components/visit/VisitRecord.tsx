'use client';
// src/components/visit/VisitRecord.tsx — THE VISIT PAGE'S RECORD OF THE WORK (board VS-01, round 1d): today's goal, the
// business's own check before starting, formula history, access and comfort, and one activity timeline with an icon for
// each kind of moment and the face of whoever did it. The words and rules are lib/visit-record, lib/visit-checks and
// lib/visit-activity; these only show them and take edits. Everything here is staff only.
import * as React from 'react';
import { format } from 'date-fns';
import { Camera, Star, CalendarPlus, Mail, MessageSquare, Eye, MessageCircle, FileCheck2, DoorOpen, Navigation, Play, ArrowLeftRight, Users,
  CheckCircle2, CreditCard, Undo2, CalendarClock, XCircle, UserX, Target, ClipboardCheck, NotebookPen, Pencil, type LucideIcon } from 'lucide-react';
import { goalOf, goalHints, GOAL_MAX, accessOf, accessWords, type Goal, type PastFormula, type Access } from '@/lib/visit-record';
import { checkRecordOf, checkLine, GO_AHEAD, type VisitCheck, type GoAhead, type CheckRecord } from '@/lib/visit-checks';
import type { ActivityItem, ActivityKind } from '@/lib/visit-activity';

const MUTED = { color: 'var(--muted)' } as const;
const when = (iso: string, withDay = true) => { const t = Date.parse(iso); return Number.isFinite(t) ? format(new Date(t), withDay ? 'MMM d, h:mm a' : 'h:mm a') : ''; };
const firstOf = (v: any) => String(v || '').trim().split(/\s+/)[0] || '';
const field = 'w-full rounded-xl border px-3 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]';
const fieldStyle = { borderColor: 'var(--line)', background: 'var(--card)', color: 'var(--ink)' } as const;
const btn = 'inline-flex min-h-11 items-center justify-center rounded-full px-4 text-[14px] font-semibold';

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2.5 rounded-[20px] p-4" style={{ background: 'var(--card)', border: '1px solid var(--line)' }}>
      <div className="flex min-h-6 items-center justify-between gap-3"><h3 className="text-[15.5px] font-semibold">{title}</h3>{aside}</div>
      {children}
    </section>);
}
const EditButton = ({ onClick, label = 'Edit' }: { onClick: () => void; label?: string }) =>
  <button type="button" onClick={onClick} className={`${btn} -my-2 -mr-2 px-3`} style={{ color: 'var(--ink)' }}>{label}</button>;
function SaveRow({ busy, onSave, onCancel, disabled }: { busy: boolean; onSave: () => void; onCancel: () => void; disabled?: boolean }) {
  return (
    <div className="flex gap-2 pt-1">
      <button type="button" disabled={busy || disabled} onClick={onSave} className={`${btn} disabled:opacity-50`} style={{ background: 'var(--ink)', color: 'var(--card)' }}>{busy ? 'Saving' : 'Save'}</button>
      <button type="button" disabled={busy} onClick={onCancel} className={btn} style={{ background: 'var(--soft)', color: 'var(--ink)' }}>Cancel</button>
    </div>);
}

// ── Today's goal ────────────────────────────────────────────────────────────────────────────────────────────────────
export function TodayGoal({ appointment, canEdit, onSave }: { appointment: any; canEdit: boolean; onSave: (text: string) => Promise<boolean> }) {
  const goal: Goal | null = goalOf(appointment); const hints = goalHints(appointment);
  const [editing, setEditing] = React.useState(false); const [text, setText] = React.useState(''); const [busy, setBusy] = React.useState(false);
  if (!goal && !hints.length && !canEdit) return null;
  const open = () => { setText(goal?.text || ''); setEditing(true); };
  const save = async () => { setBusy(true); const ok = await onSave(text); setBusy(false); if (ok) setEditing(false); };
  return (
    <Section title="Today’s goal" aside={canEdit && !editing && goal ? <EditButton onClick={open} /> : undefined}>
      {editing ? <>
        <label className="sr-only" htmlFor={`goal-${appointment?.id}`}>What they want today</label>
        <textarea id={`goal-${appointment?.id}`} value={text} maxLength={GOAL_MAX} rows={3} onChange={(e) => setText(e.target.value)} placeholder="What do they want today?" className={`${field} py-2.5`} style={fieldStyle} />
        <SaveRow busy={busy} onSave={() => void save()} onCancel={() => setEditing(false)} />
      </> : goal ? <>
        <p className="text-[16px] leading-snug">{goal.text}</p>
        <p className="text-[13px]" style={MUTED}>{[goal.byName ? `Set by ${firstOf(goal.byName)}` : 'Set', when(goal.at) ? `on ${when(goal.at)}` : ''].filter(Boolean).join(' ')}</p>
      </> : canEdit ? <button type="button" onClick={open} className={`${btn} w-full`} style={{ background: 'var(--soft)', color: 'var(--ink)' }}>Write what they want today</button> : null}
      {hints.length > 0 && <div className="space-y-1 border-t pt-2.5" style={{ borderColor: 'var(--line)' }}>
        <p className="text-[13px] font-semibold" style={MUTED}>From their booking</p>
        <ul className="space-y-0.5 text-[14px]">{hints.map((h) => <li key={h}>{h}</li>)}</ul>
      </div>}
    </Section>);
}

// ── The check before starting (the business's own, from Settings) ──────────────────────────────────────────────────
type CheckDraft = { values: Record<string, string>; okay: GoAhead; note: string; photoUrls: string[] };
export function VisitCheckCard({ appointment, check, previous, canEdit, onSave, onAddPhotos, onOpenPhoto }: {
  appointment: any; check: VisitCheck; previous: { date: string; record: CheckRecord } | null; canEdit: boolean;
  onSave: (d: CheckDraft) => Promise<boolean>; onAddPhotos: (files: FileList) => Promise<string[]>; onOpenPhoto: (urls: string[], i: number) => void;
}) {
  const r = checkRecordOf(appointment); const title = r?.name || check.name;
  const [draft, setDraft] = React.useState<CheckDraft | null>(null); const [busy, setBusy] = React.useState(false); const [adding, setAdding] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  if (!r && !canEdit) return null;
  const open = () => setDraft({ values: Object.fromEntries((r?.answers || []).map((x) => [check.items.find((i) => i.id === x.id || i.label === x.label)?.id || x.id, x.value])), okay: r?.okay || 'yes', note: r?.note || '', photoUrls: r?.photoUrls || [] });
  const save = async () => { if (!draft) return; setBusy(true); const ok = await onSave(draft); setBusy(false); if (ok) setDraft(null); };
  const tap = (id: string, v: string) => setDraft((d) => { if (!d) return d; const cur = d.values[id] || ''; const has = cur.toLowerCase().split(', ').includes(v.toLowerCase());
    return { ...d, values: { ...d.values, [id]: !cur ? v : has ? cur : `${cur}, ${v.toLowerCase()}` } }; });
  const addPhotos = async (files: FileList | null) => { if (!files?.length || !draft) return; setAdding(true); try { const urls = await onAddPhotos(files); setDraft((d) => d && ({ ...d, photoUrls: [...d.photoUrls, ...urls].slice(0, 6) })); } finally { setAdding(false); if (fileRef.current) fileRef.current.value = ''; } };
  const okTone = (o: GoAhead | null) => (o === 'no' ? 'var(--vs-late-ink)' : o === 'adjusted' ? 'var(--ink)' : 'var(--vs-here-ink)');
  const Thumbs = ({ urls }: { urls: string[] }) => urls.length ? <div className="flex flex-wrap gap-2">{urls.map((u, i) =>
    <button key={u} type="button" onClick={() => onOpenPhoto(urls, i)} aria-label={`Before photo ${i + 1}`} className="h-16 w-16 overflow-hidden rounded-xl" style={{ border: '1px solid var(--line)' }}><img src={u} alt="" className="h-full w-full object-cover" /></button>)}</div> : null;
  const empty = !!draft && !Object.values(draft.values).some((v) => v.trim()) && !draft.note.trim() && !draft.photoUrls.length;
  return (
    <Section title={title} aside={canEdit && !draft && r ? <EditButton onClick={open} /> : undefined}>
      {draft ? <div className="space-y-3">
        {check.items.map((it) => (
          <div key={it.id} className="space-y-1.5">
            <label htmlFor={`chk-${it.id}-${appointment?.id}`} className="block text-[14px] font-semibold">{it.label}</label>
            <input id={`chk-${it.id}-${appointment?.id}`} value={draft.values[it.id] || ''} maxLength={160} onChange={(e) => setDraft({ ...draft, values: { ...draft.values, [it.id]: e.target.value } })} className={`${field} h-11`} style={fieldStyle} />
            {it.choices.length > 0 && <div className="flex flex-wrap gap-1.5">{it.choices.map((x) => <button key={x} type="button" onClick={() => tap(it.id, x)} className="min-h-11 rounded-full px-3.5 text-[13.5px]" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>{x}</button>)}</div>}
          </div>))}
        {check.goAhead && <fieldset className="space-y-1.5"><legend className="text-[14px] font-semibold">Okay to go ahead</legend>
          <div role="radiogroup" className="flex flex-wrap gap-1.5">{GO_AHEAD.map((g) => { const on = draft.okay === g.value;
            return <button key={g.value} type="button" role="radio" aria-checked={on} onClick={() => setDraft({ ...draft, okay: g.value })} className="min-h-11 rounded-full px-4 text-[14px] font-semibold"
              style={{ background: on ? 'var(--ink)' : 'var(--soft)', color: on ? 'var(--card)' : 'var(--ink)' }}>{g.label}</button>; })}</div>
        </fieldset>}
        <div className="space-y-1.5"><label htmlFor={`chk-note-${appointment?.id}`} className="block text-[14px] font-semibold">Note <span className="font-normal" style={MUTED}>(optional)</span></label>
          <input id={`chk-note-${appointment?.id}`} value={draft.note} maxLength={280} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder={draft.okay === 'no' ? 'Why not today' : 'Where, or what you changed'} className={`${field} h-11`} style={fieldStyle} /></div>
        {check.photos && <div className="space-y-1.5"><p className="text-[14px] font-semibold">Before photos</p><Thumbs urls={draft.photoUrls} />
          {draft.photoUrls.length < 6 && <><input ref={fileRef} type="file" accept="image/*" capture="environment" multiple className="sr-only" id={`chk-photo-${appointment?.id}`} onChange={(e) => void addPhotos(e.target.files)} />
            <label htmlFor={`chk-photo-${appointment?.id}`} className={`${btn} cursor-pointer gap-2`} style={{ background: 'var(--soft)', color: 'var(--ink)' }}><Camera className="h-4 w-4" aria-hidden />{adding ? 'Adding' : 'Add a photo'}</label></>}
        </div>}
        <SaveRow busy={busy || adding} onSave={() => void save()} onCancel={() => setDraft(null)} disabled={empty} />
      </div> : r ? <>
        <dl className="divide-y text-[14.5px]" style={{ borderColor: 'var(--line)' }}>
          {r.answers.map((x) => <div key={x.id || x.label} className="flex justify-between gap-3 py-1.5"><dt style={MUTED}>{x.label}</dt><dd className="text-right font-semibold">{x.value}</dd></div>)}
          {r.okay && <div className="flex justify-between gap-3 py-1.5"><dt style={MUTED}>Okay to go ahead</dt><dd className="text-right font-semibold" style={{ color: okTone(r.okay) }}>{GO_AHEAD.find((g) => g.value === r.okay)?.label}</dd></div>}
        </dl>
        {r.note && <p className="text-[14px]">{r.note}</p>}
        <Thumbs urls={r.photoUrls} />
        <p className="text-[13px]" style={MUTED}>{[r.byName ? `Checked by ${firstOf(r.byName)}` : 'Checked', when(r.at) ? `on ${when(r.at)}` : ''].filter(Boolean).join(' ')}</p>
      </> : <button type="button" onClick={open} className={`${btn} w-full`} style={{ background: 'var(--soft)', color: 'var(--ink)' }}>Record the check</button>}
      {previous && !draft && checkLine(previous.record) && <p className="border-t pt-2.5 text-[13.5px]" style={{ borderColor: 'var(--line)', ...MUTED }}>Last time, {format(new Date(previous.date), 'MMM d')}: {checkLine(previous.record)}.</p>}
    </Section>);
}

// ── Formula history ─────────────────────────────────────────────────────────────────────────────────────────────────
export function FormulaHistory({ items, first, canEdit, onFavorite }: { items: PastFormula[]; first: string; canEdit: boolean; onFavorite: (visitId: string, on: boolean) => void }) {
  if (!items.length) return null;
  return (
    <Section title="Formula history">
      <ul className="divide-y" style={{ borderColor: 'var(--line)' }}>
        {items.map((f) => (
          <li key={f.id} className="flex items-start gap-2 py-2 first:pt-0 last:pb-0">
            <span className="w-14 shrink-0 pt-0.5 text-[13.5px] tabular-nums" style={MUTED}>{format(new Date(f.date), 'MMM d')}</span>
            <span className="min-w-0 flex-1"><span className="block text-[14.5px]">{f.items}</span>
              {(f.heldUp || f.favorite) && <span className="block text-[13px]" style={MUTED}>{[f.favorite ? `${firstOf(first) || 'Their'}’s favorite` : '', f.heldUp].filter(Boolean).join('. ')}</span>}</span>
            {canEdit ? <button type="button" aria-pressed={f.favorite} aria-label={f.favorite ? 'Favorite, tap to unmark' : 'Mark as a favorite'} onClick={() => onFavorite(f.id, !f.favorite)}
              className="-my-2 -mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"><Star className="h-4 w-4" aria-hidden style={{ color: f.favorite ? 'var(--ink)' : 'var(--muted)', fill: f.favorite ? 'var(--ink)' : 'none' }} /></button> : null}
          </li>))}
      </ul>
    </Section>);
}

// ── Access and comfort ──────────────────────────────────────────────────────────────────────────────────────────────
export function AccessComfort({ client, canEdit, onSave }: { client: any; canEdit: boolean; onSave: (x: Access) => Promise<boolean> }) {
  const x = accessOf(client); const first = firstOf(client?.name);
  const [draft, setDraft] = React.useState<Access | null>(null); const [busy, setBusy] = React.useState(false);
  if (!x && !canEdit) return null;
  const save = async () => { if (!draft) return; setBusy(true); const ok = await onSave(draft); setBusy(false); if (ok) setDraft(null); };
  return (
    <Section title="Access and comfort" aside={canEdit && !draft && x ? <EditButton onClick={() => setDraft({ ...x })} /> : undefined}>
      {draft ? <div className="space-y-3">
        <div className="space-y-1.5"><label htmlFor={`acc-st-${client?.id}`} className="block text-[14px] font-semibold">Preferred station <span className="font-normal" style={MUTED}>(optional)</span></label>
          <input id={`acc-st-${client?.id}`} value={draft.station} maxLength={80} onChange={(e) => setDraft({ ...draft, station: e.target.value })} placeholder="The window station" className={`${field} h-11`} style={fieldStyle} /></div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[14.5px]"><input type="checkbox" checked={draft.stepFree} onChange={(e) => setDraft({ ...draft, stepFree: e.target.checked })} className="h-5 w-5" />Needs a step-free entrance</label>
        <div className="space-y-1.5"><label htmlFor={`acc-note-${client?.id}`} className="block text-[14px] font-semibold">Anything else that makes visits easier <span className="font-normal" style={MUTED}>(optional)</span></label>
          <input id={`acc-note-${client?.id}`} value={draft.note} maxLength={240} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="Quiet visits, a chair with arms" className={`${field} h-11`} style={fieldStyle} /></div>
        <SaveRow busy={busy} onSave={() => void save()} onCancel={() => setDraft(null)} />
      </div> : x ? <p className="text-[14.5px] leading-snug">{accessWords(x, first)}</p>
        : <button type="button" onClick={() => setDraft({ station: '', stepFree: false, note: '' })} className={`${btn} w-full`} style={{ background: 'var(--soft)', color: 'var(--ink)' }}>Add a preferred station or a need</button>}
    </Section>);
}

// ── Activity ───────────────────────────────────────────────────────────────────────────────────────────────────────
const ICON: Record<ActivityKind, LucideIcon> = { booked: CalendarPlus, email: Mail, text: MessageSquare, opened: Eye, reply: MessageCircle, form: FileCheck2, arrived: DoorOpen,
  onTheWay: Navigation, started: Play, handoff: ArrowLeftRight, assigned: Users, finished: CheckCircle2, paid: CreditCard, refund: Undo2, moved: CalendarClock,
  canceled: XCircle, noShow: UserX, goal: Target, check: ClipboardCheck, note: NotebookPen, change: Pencil };
const TONE: Record<string, { bg: string; ink: string }> = {
  good: { bg: 'color-mix(in srgb, var(--vs-here) 16%, var(--card))', ink: 'var(--vs-here-ink)' },
  warn: { bg: 'color-mix(in srgb, var(--vs-late) 16%, var(--card))', ink: 'var(--vs-late-ink)' },
  plain: { bg: 'var(--soft)', ink: 'var(--ink)' } };
/** A team member's face for a line they did: their photo, else their first letter. */
function Face({ by, staff }: { by: NonNullable<ActivityItem['by']>; staff: any[] }) {
  const m = by.id ? (staff || []).find((s: any) => s?.id === by.id) : null; const src = m?.avatarUrl || m?.photoUrl || m?.photoURL || null;
  const [bad, setBad] = React.useState(false);
  return src && !bad
    ? <img src={src} alt="" onError={() => setBad(true)} className="h-5 w-5 shrink-0 rounded-full object-cover" style={{ border: '1px solid var(--line)' }} />
    : <span aria-hidden className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>{by.name.charAt(0).toUpperCase()}</span>;
}
export function VisitActivity({ items, staff = [] }: { items: ActivityItem[]; staff?: any[] }) {
  const [all, setAll] = React.useState(false);
  if (!items.length) return <Section title="Activity"><p className="text-[14px]" style={MUTED}>Nothing has happened on this visit yet.</p></Section>;
  const shown = all || items.length <= 12 ? items : items.slice(-12);
  return (
    <Section title="Activity">
      {shown.length < items.length && <button type="button" onClick={() => setAll(true)} className={`${btn} -mt-1 w-full`} style={{ background: 'var(--soft)', color: 'var(--ink)' }}>Show {items.length - shown.length} earlier</button>}
      <ol className="relative space-y-3.5 pl-10" aria-label="What happened, oldest first">
        <span aria-hidden className="absolute bottom-3 left-[13px] top-3 w-px" style={{ background: 'var(--line)' }} />
        {shown.map((i, k) => { const Icon = ICON[i.kind] || Pencil; const t = TONE[i.tone] || TONE.plain;
          return (
          <li key={`${i.at}-${k}`} className="relative">
            <span aria-hidden className="absolute -left-10 top-0 inline-flex h-[27px] w-[27px] items-center justify-center rounded-full" style={{ background: t.bg, color: t.ink, boxShadow: '0 0 0 3px var(--card)' }}><Icon className="h-[14px] w-[14px]" strokeWidth={2.2} /></span>
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 text-[14.5px] font-semibold leading-snug" style={i.tone === 'warn' ? { color: 'var(--vs-late-ink)' } : undefined}>{i.title}</p>
              <span className="shrink-0 text-[12.5px] tabular-nums" style={MUTED}>{when(i.at)}</span>
            </div>
            {i.detail && <p className="text-[13.5px] leading-snug" style={MUTED}>{i.detail}</p>}
            {i.by && <p className="mt-1 flex items-center gap-1.5 text-[13px]" style={MUTED}><Face by={i.by} staff={staff} />By {i.by.name}</p>}
          </li>); })}
      </ol>
    </Section>);
}
