'use client';
// src/components/before/BeforeTheVisit.tsx — BEFORE THE VISIT, the Front desk's Coming up tab (approved design, canvas row
// 25 "Front desk → visits that need a decision"; design board L: Coming up is the desk's second tab). The next 8 days of visits with a check (lib/prep-check): first what needs a person — a change
// that doesn't fit, a client's question, a safety answer — then what's waiting on the provider, clients picking a new
// time, and what's settled. For a change that doesn't fit: ask the client to pick a new time (free, not counted), keep it
// as booked (do what fits), approve it anyway when it fits now, or cancel with no fee — freed time goes to the waitlist.
// At the top: who isn't ready yet, today and tomorrow (components/before/NotReady).
import * as React from 'react';
import { collection, query, where, type Firestore } from 'firebase/firestore';
import { useCollection, useFirebase, useMemoFirebase } from '@/firebase';
import { useTenant } from '@/context/TenantContext';
import { payPost } from '@/components/pay/pay-client';
import { accuracyOf } from '@/lib/prep-accuracy';
import { isSoloTeam } from '@/lib/solo';
import { shapeOf, othersCanTake } from '@/lib/business-shape';
import { NotReady } from './NotReady';

const INK = 'hsl(var(--foreground))', MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))', GREEN = '#1f7a4d', AMBER = '#b45309', RED = '#b42318', BLUE = '#3d5a99', PURPLE = '#7a4b8c';
const money = (n: number) => `$${Number.isInteger(Math.round(n * 100) / 100) ? Math.round(n) : n.toFixed(2)}`;
const STATE: Record<string, { label: string; bg: string; fg: string }> = {
  needs_desk: { label: 'Needs you', bg: '#fdf3e6', fg: AMBER }, question: { label: 'Has a question', bg: '#fdf3e6', fg: AMBER }, safety: { label: 'Call first', bg: '#fff7ed', fg: AMBER },
  answered: { label: 'With the provider', bg: '#e6ecf7', fg: BLUE }, agreed: { label: 'Client agreed', bg: '#e6ecf7', fg: BLUE }, asked_move: { label: 'Picking a new time', bg: '#efe6f3', fg: PURPLE },
  approved: { label: 'On the booking', bg: '#e9f3ed', fg: GREEN }, kept: { label: 'Kept as booked', bg: SOFT, fg: INK }, moved: { label: 'Moved', bg: '#e9f3ed', fg: GREEN }, cancelled: { label: 'Canceled, no fee', bg: SOFT, fg: MUTED },
};

/** The next 8 days of visits with a check, sorted into what needs a person, what's with the provider, who is picking a
 *  new time, what isn't answered yet, and what's settled. The desk reads it for Coming up's count too. */
export function useBeforeTheVisit(on = true) {
  const { selectedTenant } = useTenant() as any; const { firestore } = useFirebase(); const tenantId = selectedTenant?.id || '';
  // Today and the 8 days after it, moving on at midnight on a screen left open (the desk stays up all day).
  const [day, setDay] = React.useState(() => new Date().toDateString());
  React.useEffect(() => { const id = setInterval(() => setDay(new Date().toDateString()), 60000); return () => clearInterval(id); }, []);
  const [from, to] = React.useMemo(() => { const d = new Date(day); d.setHours(0, 0, 0, 0); const e = new Date(d); e.setDate(e.getDate() + 9); return [d.toISOString(), e.toISOString()]; }, [day]);
  const q = useMemoFirebase(() => (on && firestore && tenantId ? query(collection(firestore as Firestore, `tenants/${tenantId}/appointments`), where('startTime', '>=', from), where('startTime', '<', to)) : null), [on, firestore, tenantId, from, to]);
  const { data, isLoading } = useCollection<any>(q);
  const sq = useMemoFirebase(() => (on && firestore && tenantId ? collection(firestore as Firestore, `tenants/${tenantId}/staff`) : null), [on, firestore, tenantId]);
  const { data: team } = useCollection<any>(sq); const solo = !!team && isSoloTeam(team);   // one person is provider and desk: one queue
  const others = !solo && othersCanTake(shapeOf(selectedTenant, team || null));   // someone else could take the visit
  const tz = selectedTenant?.timezone || 'America/New_York';
  return React.useMemo(() => {
    // A renter's visit runs on the renter's own Before the visit, never the business's desk (lib/prep-ctx renterVisit).
    const renters = new Set((team || []).filter((m: any) => m?.role === 'renter' || m?.isRenter === true).map((m: any) => String(m.id)));
    const renterVisit = (a: any) => a.isRenterBooking === true || renters.has(String(a.renterProviderId || a.staffId || ''));
    const rows = (data || []).filter((a: any) => (a.prep || a.prepSentAt) && !renterVisit(a)).sort((a: any, b: any) => String(a.startTime).localeCompare(String(b.startTime)));
    const statusOf = (a: any) => (a.prep?.status || (a.prepSentAt ? 'waiting' : ''));
    const need = rows.filter((a) => ['needs_desk', 'question', 'safety'].includes(statusOf(a)) || (solo && ['answered', 'agreed'].includes(statusOf(a)) && a.prep?.quote?.changed));
    const provider = solo ? [] : rows.filter((a) => ['answered', 'agreed'].includes(statusOf(a)) && a.prep?.quote?.changed);
    const moving = rows.filter((a) => statusOf(a) === 'asked_move');
    const settled = rows.filter((a) => ['approved', 'kept', 'moved', 'cancelled'].includes(statusOf(a)) || (['answered', 'agreed'].includes(statusOf(a)) && !a.prep?.quote?.changed));
    const waiting = rows.filter((a) => statusOf(a) === 'waiting');
    return { tenantId, firestore, isLoading, rows, need, provider, moving, settled, waiting, solo, others, tz };
  }, [data, team, solo, others, tenantId, firestore, isLoading, tz]);
}

/** Coming up: what needs a decision first, then the rest. */
export function BeforeTheVisitList({ d }: { d: ReturnType<typeof useBeforeTheVisit> }) {
  const { tenantId, firestore, isLoading, rows, need, provider, moving, settled, waiting, solo, others, tz } = d;
  const when = (iso: string) => { const t = new Date(iso); return `${t.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz })} at ${t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz })}`; };
  const group = (title: string, list: any[], sub?: string, actions = false) => list.length > 0 && <section className="space-y-2">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h2 className="text-[17px] font-semibold">{title}, {list.length}</h2>{sub && <p className="text-[13px]" style={{ color: MUTED }}>{sub}</p>}</div>
    <div className="overflow-hidden rounded-[18px] border bg-card" style={{ borderColor: LINE }}>{list.map((a, i) => <Row key={a.id} a={a} first={i === 0} when={when} tenantId={tenantId} actions={actions} solo={solo} others={others} />)}</div></section>;
  return (
    <div className="space-y-6" style={{ color: INK }}>
      <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-[26px] font-light tracking-[-0.02em]">{need.length ? `${need.length} ${need.length === 1 ? 'visit needs' : 'visits need'} a decision` : 'Nothing needs you in the next 8 days'}</h2>
        <p className="text-[14px]" style={{ color: MUTED }}>Every visit in the next 8 days is checked before it happens. Nothing changes on a client’s booking or price until they’ve seen it, and changes we suggest are always free to move or cancel.</p></div>
        <a href="/settings/before-the-visit" className="inline-flex h-11 items-center rounded-full border bg-card px-4 text-[14px]" style={{ borderColor: LINE }}>Questions and rules</a></div>
      {tenantId && <NotReady tenantId={tenantId} />}
      {isLoading && <p style={{ color: MUTED }}>Loading…</p>}
      {!isLoading && !rows.length && <p className="rounded-[18px] p-6 text-[14.5px]" style={{ background: SOFT, color: MUTED }}>No checks in the next 8 days. Turn on questions for a service in <a className="underline" href="/settings/before-the-visit">Before the visit settings</a>.</p>}
      {group('Needs you', need, solo ? 'A change to approve, a question, or a safety answer' : 'Doesn’t fit, a question, or a safety answer', true)}
      {group('With the provider', provider, 'They approve or keep it. It comes here 12 hours before if nobody has.', true)}
      {group('Picking a new time', moving, 'Free and not counted. They choose from their visit link.', true)}
      {group('Not answered yet', waiting, 'If they don’t answer, the weeks since their last visit decide the suggestion. Or fill it in with them by phone.', true)}
      {group('Settled', settled)}
      {firestore && tenantId && <Accuracy firestore={firestore as Firestore} tenantId={tenantId} />}
    </div>);
}

function Row({ a, first, when, tenantId, actions, solo, others }: { a: any; first: boolean; when: (iso: string) => string; tenantId: string; actions: boolean; solo: boolean; others: boolean }) {
  const [busy, setBusy] = React.useState(''); const [msg, setMsg] = React.useState(''); const [confirm, setConfirm] = React.useState(false);
  const p = a.prep || {}; const q = p.quote; const st = p.status || 'waiting'; const look = STATE[st] || { label: 'Sent', bg: SOFT, fg: MUTED };
  const go = async (action: string) => { setBusy(action); setMsg(''); const r = await payPost('/api/prep-decide', { tenantId, appointmentId: a.id, action }); setBusy(''); setMsg(r.ok ? (action === 'cancel' && r.offered ? `Canceled, and offered to ${r.offered} on the waitlist.` : 'Done. The client has been told.') : r.error || 'That didn’t work.'); setConfirm(false); };
  const photos = Object.values(p.answers || {}).filter((v: any) => typeof v === 'string' && /^https:\/\//.test(v)) as string[];
  const phone = a.clientPhone || a.phone || '';
  const chip = (label: string, action: string, solid = false) => <button type="button" disabled={!!busy} onClick={() => go(action)} className="h-11 rounded-full px-4 text-[13.5px] font-semibold disabled:opacity-40" style={solid ? { background: INK, color: 'hsl(var(--background))' } : { background: SOFT }}>{busy === action ? '…' : label}</button>;
  return (
    <div className="grid gap-3 p-4 md:grid-cols-[1fr_1.4fr_auto] md:items-start md:px-5" style={{ borderTop: first ? undefined : `1px solid ${LINE}` }}>
      <div><p className="text-[15px] font-semibold">{a.clientName || 'Client'}, {when(a.startTime)}</p><p className="text-[13px]" style={{ color: MUTED }}>{a.serviceName || 'Visit'}{a.staffName ? ` with ${String(a.staffName).split(' ')[0]}` : ''}{p.answeredAt ? `. Answered ${new Date(p.answeredAt).toLocaleDateString('en-US', { weekday: 'long' })}` : a.prepSentAt ? '. Asked, no answer yet' : ''}</p>
        {photos.length > 0 && <div className="mt-2 flex gap-1.5">{photos.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="" className="h-12 w-12 rounded-[10px] object-cover" /></a>)}</div>}</div>
      <div className="space-y-2 text-[14px]">
        {st === 'safety' && <p className="rounded-[12px] px-3 py-2" style={{ background: '#fff7ed', color: AMBER }}>A safety answer. Call before anything else. Moving or canceling is free.</p>}
        {q?.changed && st !== 'safety' && <p><b>{(q.lines || []).join(', ')}</b>{q.newPrice !== q.oldPrice ? <span style={{ color: MUTED }}>, {money(q.oldPrice)} to {money(q.newPrice)}</span> : null}</p>}
        {!p.answeredAt && a.prepSuggestion && <p style={{ color: PURPLE }}>No answer. {a.prepSuggestion.why}. Suggests {a.prepSuggestion.serviceName}.</p>}
        {p.quote && !q?.changed && st !== 'safety' && <p style={{ color: GREEN }}>No change needed.</p>}
        {['needs_desk', 'answered', 'agreed', 'question'].includes(st) && q?.changed && <p className="text-[13px]" style={{ color: p.fits ? GREEN : AMBER }}>{p.fits ? `Fits${p.freeMinutes ? `, with ${p.freeMinutes} minutes free after` : ''}. The time is held.` : 'Doesn’t fit after this visit.'}</p>}
        {p.by === 'desk' && <p className="text-[13px]" style={{ color: MUTED }}>Answered with the desk by phone{p.agreedVia === 'phone' ? ', and they agreed on the call' : ''}.</p>}
        {a.depositTopUp?.cents > 0 && <p className="text-[13px]" style={{ color: a.depositTopUp.status === 'paid' ? GREEN : AMBER }}>{a.depositTopUp.status === 'paid' ? `Deposit topped up by ${money(a.depositTopUp.cents / 100)}.` : `Deposit top-up of ${money(a.depositTopUp.cents / 100)} asked for, not paid yet. It can be taken at checkout.`}</p>}
        {actions && (st === 'waiting' || (!p.answeredAt && a.prepSentAt)) && <button type="button" disabled={!!busy} onClick={async () => { setBusy('phone'); const r = await payPost('/api/prep-decide', { tenantId, appointmentId: a.id, action: 'desk_link' }); setBusy(''); if (r.ok && r.path) window.open(r.path, '_blank', 'noopener'); else setMsg(r.error || 'That didn’t work.'); }} className="h-11 rounded-full px-4 text-[13.5px] font-semibold" style={{ background: SOFT }}>{busy === 'phone' ? '…' : 'Fill it in with them by phone'}</button>}
        {Array.isArray(p.questions) && p.questions.length > 0 && <p className="rounded-[12px] px-3 py-2" style={{ background: SOFT }}>“{p.questions[p.questions.length - 1].text}”</p>}
        {actions && ['needs_desk', 'question', 'safety', 'answered', 'agreed'].includes(st) && <div className="flex flex-wrap gap-1.5">
          {q?.changed && p.fits && st !== 'safety' && chip('Approve', 'approve', true)}
          {st !== 'safety' && q?.changed && chip('Ask them to pick a new time', 'move', !p.fits)}
          {others && st !== 'safety' && q?.changed && !p.fits && <OtherProvider a={a} tenantId={tenantId} onDone={(m) => setMsg(m)} />}
          {chip('Keep as booked', 'keep')}
          {!confirm ? <button type="button" disabled={!!busy} onClick={() => setConfirm(true)} className="h-11 rounded-full px-4 text-[13.5px]" style={{ background: SOFT, color: RED }}>Cancel, no fee</button>
            : <button type="button" disabled={!!busy} onClick={() => go('cancel')} className="h-11 rounded-full px-4 text-[13.5px] font-semibold text-white" style={{ background: RED }}>{busy === 'cancel' ? 'Canceling…' : 'Yes, cancel it'}</button>}
          {phone && <a href={`tel:${phone}`} className="inline-flex h-11 items-center rounded-full px-4 text-[13.5px]" style={{ background: SOFT }}>Call</a>}</div>}
        {msg && <p className="text-[13px]" style={{ color: msg.startsWith('Done') || msg.startsWith('Canceled') ? GREEN : AMBER }}>{msg}</p>}
      </div>
      <div><span className="inline-flex h-7 items-center rounded-full px-2.5 text-[12px] font-semibold" style={{ background: look.bg, color: look.fg }}>{look.label}</span></div>
    </div>);
}

/** How often what clients said before the visit matched what the provider found on the day — last 90 days, by service. */
function Accuracy({ firestore, tenantId }: { firestore: Firestore; tenantId: string }) {
  const [from] = React.useState(() => new Date(Date.now() - 90 * 864e5).toISOString()); const [to] = React.useState(() => new Date().toISOString());
  const q = useMemoFirebase(() => query(collection(firestore, `tenants/${tenantId}/appointments`), where('startTime', '>=', from), where('startTime', '<=', to)), [firestore, tenantId, from, to]);
  const { data } = useCollection<any>(q);
  const r = React.useMemo(() => accuracyOf(data || []), [data]);
  if (!r.rows.length) return null;
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : 'None yet');
  return (<section className="space-y-2">
    <div className="flex items-baseline justify-between"><h2 className="text-[17px] font-semibold">How accurate are the answers?</h2><p className="text-[13px]" style={{ color: MUTED }}>Last 90 days, from what was found on the day</p></div>
    <div className="overflow-x-auto rounded-[18px] border bg-card" style={{ borderColor: LINE }}>
      <table className="w-full min-w-[560px] text-[14px]"><thead><tr className="text-left text-[12.5px]" style={{ color: MUTED }}><th className="px-4 py-3 font-normal">Service</th><th className="px-3 font-normal">Asked</th><th className="px-3 font-normal">Answered</th><th className="px-3 font-normal">Matched on the day</th><th className="px-3 font-normal">More found</th></tr></thead>
        <tbody>{r.rows.map((x) => <tr key={x.service} style={{ borderTop: `1px solid ${LINE}` }}><td className="px-4 py-3">{x.service}</td><td className="px-3">{x.asked}</td><td className="px-3">{pct(x.answered, x.asked)}</td>
          <td className="px-3" style={{ color: x.answered && x.matched / x.answered < 0.8 ? AMBER : GREEN }}>{pct(x.matched, x.answered)}</td><td className="px-3">{x.moreAfterAnswer + x.moreNoAnswer ? `${x.moreAfterAnswer + x.moreNoAnswer}${x.moreNoAnswer ? ` (${x.moreNoAnswer} didn’t answer)` : ''}` : 'None'}</td></tr>)}</tbody></table></div>
    {r.tips.map((t) => <p key={t} className="text-[13.5px]" style={{ color: MUTED }}>{t}</p>)}
  </section>);
}

/** Doesn't fit with their provider → the same time with someone else certified and free for the whole visit. */
function OtherProvider({ a, tenantId, onDone }: { a: any; tenantId: string; onDone: (m: string) => void }) {
  const [list, setList] = React.useState<any[] | null>(null); const [busy, setBusy] = React.useState(''); const [moved, setMoved] = React.useState(false);
  if (moved) return null;
  if (list === null) return <button type="button" disabled={!!busy} onClick={async () => { setBusy('look'); const r = await payPost('/api/prep-decide', { tenantId, appointmentId: a.id, action: 'providers' }); setBusy(''); setList(r.ok ? r.providers || [] : []); if (!r.ok) onDone(r.error || 'That didn’t work.'); }} className="h-11 rounded-full px-4 text-[13.5px]" style={{ background: SOFT }}>{busy ? '…' : 'Same time, another provider?'}</button>;
  if (!list.length) return <span className="inline-flex h-11 items-center px-2 text-[13px]" style={{ color: MUTED }}>Nobody else is free for it then.</span>;
  return <>{list.map((p) => <button key={p.staffId} type="button" disabled={!!busy} onClick={async () => { setBusy(p.staffId); const r = await payPost('/api/prep-decide', { tenantId, appointmentId: a.id, action: 'move_provider', staffId: p.staffId }); setBusy(''); onDone(r.ok ? `Done. Moved to ${p.name}, and the client has been told.` : r.error || 'That didn’t work.'); if (r.ok) setMoved(true); }} className="h-11 rounded-full px-4 text-[13.5px] font-semibold" style={{ background: 'color-mix(in srgb, #3d5a99 12%, transparent)', color: '#22365f' }}>{busy === p.staffId ? '…' : `Move to ${String(p.name).split(' ')[0]}`}</button>)}</>;
}
