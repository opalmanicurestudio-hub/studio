'use client';
// src/components/planner/VisitNext.tsx — THE TOP OF A VISIT'S PAGE (design canvas VS-01, "The visit page on a phone"):
// one big "what's next" panel in the visit's own color (lib/visit-state, the same look as its card on the planner, Today
// and the front desk). Who, at a glance: their photo or initials, the name large, and the three facts that change how you
// greet them (member, how many visits, who they prefer). Then the status, said once, with its icon (a check pops in when
// they're here, the ring fills while it's in progress; once, and never with reduced motion), what it means right now,
// the service and the time, the plan with setup and cleanup on the clock, and the button for what comes next.
import * as React from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { CheckCircle2, Clock, Car, CreditCard, Inbox, Hourglass, Calendar, Timer, Coffee } from 'lucide-react';
import { visitTone, toneStyle, TONE, TONE_WORD, initialsOf, type VisitTone } from '@/lib/visit-state';
import { visitClock, startedAt } from '@/lib/visit-clock';
import { useStepStatus } from '@/components/planner/StepTimeline';
import { timeSpan } from '@/components/planner/PlannerRows';
import { useNow } from '@/components/planner/AgendaView';
import { companionsOf } from '@/lib/visit-together';
import { arrivalOf, arrivalCardText, arrivalDetails, arrivalShown, onTrip } from '@/lib/arrivals';
import { isRenterVisit } from '@/lib/visit-economics';
import { getAuth } from 'firebase/auth';

const ms = (v: any) => { const n = v?.toDate ? v.toDate().getTime() : typeof v === 'object' && v && 'seconds' in v ? Number(v.seconds) * 1000 : Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
const first = (n: any) => String(n || '').trim().split(/\s+/)[0] || '';
const mins = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;
const hm = (t: number) => format(new Date(t), 'h:mm');

/** The map of their trip: the business and where they are (only while they share it; the server draws it and checks the
 *  person asking may see this visit). Drawn again when a new reading comes in. */
function useTripPicture(tenantId: string | undefined, id: string | undefined, at: number | null): string | null {
  const [url, setUrl] = React.useState<string | null>(null);
  const held = React.useRef<string | null>(null);
  const show = (u: string | null) => { if (held.current && held.current !== u) URL.revokeObjectURL(held.current); held.current = u; setUrl(u); };
  const key = tenantId && id && at ? Math.floor(at / 60000) : 0;
  // Another visit, or no trip: nothing until its own picture comes (never someone else's map under this name).
  React.useEffect(() => { show(null); }, [tenantId, id]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!key) { show(null); return; }
    let gone = false;
    (async () => {
      const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
      const r = await fetch('/api/desk/arrivals', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, picture: true, id }) }).catch(() => null);
      if (gone) return;
      if (!r?.ok) { show(null); return; }
      const blob = await r.blob(); if (gone) return;
      show(URL.createObjectURL(blob));
    })();
    return () => { gone = true; };
  }, [tenantId, id, key]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => () => { if (held.current) URL.revokeObjectURL(held.current); held.current = null; }, []);
  return url;
}

export type NextAction = { label: string; onClick?: () => void; href?: string; disabled?: boolean; why?: string } | null;

/** The ring while it's in progress: how far through the visit, with the minutes so far in the middle. */
function Ring({ done, label, color }: { done: number; label: string; color: string }) {
  const r = 22, c = 2 * Math.PI * r; const [shown, setShown] = React.useState(0);
  React.useEffect(() => { const t = requestAnimationFrame(() => setShown(Math.max(0, Math.min(1, done)))); return () => cancelAnimationFrame(t); }, [done]);
  return (
    <span className="relative inline-flex h-14 w-14 shrink-0 items-center justify-center" aria-hidden="true">
      <svg width="56" height="56" viewBox="0 0 56 56" className="absolute inset-0 -rotate-90">
        <circle cx="28" cy="28" r={r} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="5" />
        <circle cx="28" cy="28" r={r} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - shown)}
          className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-out" />
      </svg>
      <span className="text-[15px] font-semibold tabular-nums">{label}</span>
    </span>);
}

export function VisitNext({ appointment, client, service, staff, allAppointments, allServices = [], visitsBefore, prefersName, action, holdText, flags = [], button = false, tenantId }: {
  appointment: any; client: any; service: any; staff: any[]; allAppointments: any[];
  /** For the map of their trip (api/desk/arrivals draws it; only for a visit the person asking may see). */ tenantId?: string;
  /** Every service, so add-ons booked with the visit count toward its length. */ allServices?: any[];
  /** Draw the next step here (where the page has no bar of its own for it). */ button?: boolean;
  /** Finished visits before this one, and the provider they see most (only when they've been more than once). */ visitsBefore: number; prefersName?: string | null;
  action: NextAction; holdText?: string | null;
  /** What the desk must not miss about the client (banned, an open dispute, store credit). */ flags?: { label: string; tone: 'warn' | 'ok' }[];
}) {
  const now = useNow(30000).getTime();
  const tone: VisitTone = visitTone(appointment, now);
  const T = TONE[tone]; const live = tone === 'live';
  const step = useStepStatus(service, appointment);
  const start = ms(appointment?.startTime), end = ms(appointment?.endTime) || start + (Number(service?.duration) || 60) * 60000;
  const prov = (staff || []).find((s: any) => s.id === appointment?.staffId);
  const provFirst = first(prov?.name);
  const padBefore = Number(service?.padBefore) || 0, padAfter = Number(service?.padAfter) || 0;
  const name = String(client?.name || appointment?.clientName || 'Guest');
  const photo = client?.avatarUrl || client?.photoUrl || null;

  // Who, at a glance.
  const facts = [client?.activeMembershipId ? 'Member' : null, visitsBefore > 0 ? `${visitsBefore} visit${visitsBefore === 1 ? '' : 's'}` : 'First visit', prefersName ? `prefers ${first(prefersName)}` : null,
    companionsOf(appointment) ? `bringing ${companionsOf(appointment)}` : null].filter(Boolean).join(', ');

  // The next visit with the same provider today, after this one.
  const nextUp = (() => {
    if (!appointment?.staffId || !start) return null;
    const day = new Date(start).toDateString();
    const nx = (allAppointments || []).filter((x: any) => x.id !== appointment.id && x.staffId === appointment.staffId && !['cancelled', 'no_show', 'declined', 'completed'].includes(String(x.status))
      && ms(x.startTime) >= end - 60000 && new Date(ms(x.startTime)).toDateString() === day).sort((a: any, b: any) => ms(a.startTime) - ms(b.startTime))[0];
    return nx ? { name: first(nx.clientName), at: ms(nx.startTime) } : null;
  })();
  // Is their provider with someone else right now?
  const provBusyUntil = (() => {
    if (!appointment?.staffId) return 0;
    const cur = (allAppointments || []).find((x: any) => x.id !== appointment.id && x.staffId === appointment.staffId && String(x.status) === 'servicing');
    return cur ? Math.max(ms(cur.endTime), now) : 0;
  })();

  const clock = live ? visitClock(appointment, service, allServices || []) : null;
  const arr = arrivalOf(appointment, now, hm);
  const tripText = arrivalShown(arr) && !isRenterVisit(appointment, prov) ? arrivalCardText(arr, hm) : null;   // (a renter's guest's trip is the renter's)
  const tripLines = tripText ? arrivalDetails(arr, start, now, hm) : [];
  const mapPic = useTripPicture(tripText && onTrip(arr) && (arr.source === 'device' || arr.source === 'pin') ? tenantId : undefined, appointment?.id, arr.lastAt);
  const status: { Icon: any; title: string; sub: string } = (() => {
    const ci = String(appointment?.checkInStatus || '');
    if (tone === 'live') {
      if (step?.free) return { Icon: Coffee, title: 'In progress, processing', sub: `${step.text}.` };
      const so = clock ? Math.floor(clock.secs / 60) : 0;
      return { Icon: Timer, title: clock?.over ? `In progress, ${mins(clock.overMinutes)} over` : 'In progress', sub: `${clock && clock.expected ? `${so} of ${clock.expected} minutes, ` : ''}started ${hm(startedAt(appointment) || start)}.` };
    }
    if (tone === 'here') {
      const at = ms(appointment?.checkInStatusTimestamp) || ms(appointment?.arrivedAt);
      const who = provFirst ? (provBusyUntil ? ` ${provFirst} is with someone until about ${hm(provBusyUntil)}.` : ` ${provFirst} is free now.`) : '';
      return { Icon: CheckCircle2, title: action?.label === 'Start' && !action.disabled ? 'Here, ready to start' : 'Here', sub: `${at ? `Checked in at ${hm(at)}.` : 'Checked in.'}${who}` };
    }
    // On their way with their trip (lib/arrivals, the same reading as the front desk's arrivals): when, against the
    // booked time, how far, and how we know. An estimate, never the booked time.
    if (tripText && (tone === 'way' || tone === 'late' || tone === 'booked')) return { Icon: Car, title: tripText, sub: '' };
    if (tone === 'late') {
      if (ci === 'running_late') { const eta = ms(appointment?.etaAt) || (Number(appointment?.lateTimeMinutes) ? start + Number(appointment.lateTimeMinutes) * 60000 : 0);
        return { Icon: Clock, title: eta ? `Running late, about ${hm(eta)}` : 'Running late', sub: `Booked for ${hm(start)}.` }; }
      const late = Math.max(1, Math.round((now - Math.max(start, ms(appointment?.expectedStartAt))) / 60000));
      return { Icon: Clock, title: 'Not here yet', sub: `${late >= 60 ? 'Booked' : `${mins(late)} late, booked`} for ${hm(start)}.` };
    }
    if (tone === 'way') return { Icon: Car, title: 'On the way', sub: `Booked for ${hm(start)}.` };
    if (tone === 'pay') return { Icon: CreditCard, title: 'Ready to pay', sub: 'Finished. Their total is ready at checkout.' };
    if (tone === 'request') return { Icon: Inbox, title: 'A request', sub: holdText || 'Waiting for your answer. Nothing is booked until you say yes.' };
    if (tone === 'owed') return { Icon: Hourglass, title: holdText || 'Waiting on the deposit', sub: `Booked for ${format(new Date(start), 'EEE, MMM d')} at ${hm(start)}.` };
    if (tone === 'done') { const st = String(appointment?.status || '');
      return { Icon: CheckCircle2, title: st === 'cancelled' ? 'Canceled' : st === 'no_show' ? 'No-show' : st === 'declined' ? 'Declined' : 'Done', sub: '' }; }
    const today = new Date(start).toDateString() === new Date(now).toDateString();
    return { Icon: Calendar, title: 'Booked', sub: today ? `Today at ${hm(start)}.` : `${format(new Date(start), 'EEEE, MMMM d')} at ${hm(start)}.` };
  })();
  const SI = status.Icon;


  // The plan: setup before they sit down, the service, the finish, and when cleanup leaves the provider free.
  const plan: [string, string][] = [
    ...(padBefore ? [['Setup', hm(start - padBefore * 60000)] as [string, string]] : []),
    [live ? 'Started' : 'Service', hm(live ? startedAt(appointment) || start : start)],
    ['Finish', hm(live && clock?.endsAt ? clock.endsAt : end)],
    ...(padAfter ? [['Free at', hm((live && clock?.endsAt ? clock.endsAt : end) + padAfter * 60000)] as [string, string]] : []),
  ];

  const S = toneStyle(tone);
  const btn = live ? { background: 'var(--vs-on-live)', color: 'var(--vs-live)' } : { background: 'var(--vs-ink)', color: 'var(--vs-card)' };
  const btnCls = 'flex min-h-[50px] w-full items-center justify-center rounded-full px-5 text-[15.5px] font-semibold active:scale-[0.98] transition-transform disabled:opacity-45';
  const wordColor = live ? 'var(--vs-on-live)' : TONE_WORD[tone];

  return (
    <section aria-label="What’s next" className="space-y-3.5 rounded-[24px] border p-4" style={{ ...S, borderWidth: 1 }}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full text-[16px] font-semibold" style={{ background: live ? 'rgb(255 255 255 / 0.16)' : 'var(--vs-soft)', color: live ? 'var(--vs-on-live)' : 'var(--vs-ink)' }}>
          {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : initialsOf(name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[21px] font-semibold leading-tight tracking-[-0.02em]">{name}</span>
          <span className="block truncate text-[13.5px]" style={{ color: T.soft }}>{facts}</span>
          {flags.length > 0 && <span className="mt-1 flex flex-wrap gap-1">{flags.map((f) => <span key={f.label} className="rounded-full px-2 py-0.5 text-[12px] font-semibold"
            style={live ? { background: 'rgb(255 255 255 / 0.14)', color: 'var(--vs-on-live)' } : { background: 'var(--vs-card)', color: f.tone === 'warn' ? 'var(--vs-late-ink)' : 'var(--vs-here-ink)', boxShadow: `inset 0 0 0 1px ${f.tone === 'warn' ? 'var(--vs-late-line)' : 'var(--vs-here-line)'}` }}>{f.label}</span>)}</span>}
        </span>
        {live && clock && clock.expected > 0 && <Ring done={clock.secs / 60 / clock.expected} label={String(Math.floor(clock.secs / 60))} color={clock.over ? '#f2b36b' : 'var(--vs-on-live)'} />}
      </div>

      <div className="flex items-start gap-2.5">
        <SI className={`mt-0.5 h-5 w-5 shrink-0${tone === 'here' ? ' vs-pop' : ''}`} style={{ color: wordColor }} aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-[17px] font-semibold leading-snug" style={{ color: wordColor }}>{status.title}</p>
          {status.sub && <p className="text-[14px] leading-snug" style={{ color: T.soft }}>{status.sub}</p>}
          {tripLines.map((l) => <p key={l} className="text-[14px] leading-snug" style={{ color: T.soft }}>{l}</p>)}
          {live && nextUp && <p className="text-[14px] leading-snug" style={{ color: T.soft }}>Next: {nextUp.name || 'someone'} at {hm(nextUp.at)}.</p>}
        </div>
      </div>

      {mapPic && <img src={mapPic} alt={first(name) ? `Map of ${first(name)}’s trip to you` : 'Map of their trip to you'} className="w-full rounded-2xl" style={{ aspectRatio: '640 / 400', border: '1px solid var(--vs-line)' }} />}

      <div className="space-y-0.5 text-[14px]">
        <p className="font-semibold">{service?.name || appointment?.serviceName || 'Service'}, {new Date(start).toDateString() === new Date(now).toDateString() ? '' : `${format(new Date(start), 'EEE, MMM d')}, `}{timeSpan(new Date(start), new Date(end))}{provFirst ? `, with ${provFirst}` : ''}</p>
      </div>

      {tone !== 'done' && <ol className="grid gap-1" style={{ gridTemplateColumns: `repeat(${plan.length}, minmax(0, 1fr))` }} aria-label="The plan">
        {plan.map(([k, v], i) => (
          <li key={k} className="min-w-0 rounded-xl px-2 py-1.5" style={{ background: live ? 'rgb(255 255 255 / 0.1)' : 'var(--vs-soft)', ...(i === 0 && k === 'Setup' ? { backgroundImage: 'repeating-linear-gradient(-45deg, transparent 0 5px, rgb(127 127 127 / 0.12) 5px 7px)' } : {}) }}>
            <span className="block truncate text-[12px]" style={{ color: live ? T.soft : 'var(--vs-muted-strong)' }}>{k}</span>
            <span className="block truncate text-[14px] font-semibold tabular-nums">{v}</span>
          </li>))}
      </ol>}

      {button && action && (<div className="space-y-1.5">
        {action.disabled && action.why && <p className="text-[13px]" style={{ color: live ? 'var(--vs-on-live)' : 'var(--vs-late-ink)' }}>{action.why}</p>}
        {action.href
          ? <Link href={action.href} className={btnCls} style={btn}>{action.label}</Link>
          : <button type="button" onClick={action.onClick} disabled={action.disabled} className={btnCls} style={btn}>{action.label}</button>}
      </div>)}
    </section>);
}
