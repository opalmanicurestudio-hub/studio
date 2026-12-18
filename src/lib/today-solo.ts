// src/lib/today-solo.ts — TODAY FOR A ONE-PERSON BUSINESS (design board K; the launch checklist's Today section).
// Pure: the page (app/(app)/dashboard, components/today/SoloToday) reads the data and draws what this returns.
//
//   One person does every visit, so the page follows their day on its own: with a client (how long is left, what
//   happens if they run over, and checking out), between clients (how long until the next, and whether anything needs
//   them), or done for the day (what the day came to and who booked again). The next visit says whether it is ready:
//   confirmed, forms filled in, deposit paid. Their day as a list, and tomorrow in one line.

import { stageOf, flagsOf, type Stage } from '@/lib/visit';
import { needsConfirm } from '@/lib/confirm-ask';
import { isSoloTeam } from '@/lib/solo';
import { canCheckIn, needsOf, soft, span, type DayVisit, type PanelFlag, type TodayAction, type Tone } from '@/lib/today-items';

const MIN = 60000;
const ms = (v: any): number => { if (!v) return 0; if (v instanceof Date) return v.getTime(); if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = typeof v === 'number' ? v : Date.parse(String(v)); return Number.isFinite(n) ? n : 0; };
const $ = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
/** "Seven clients", as the rest of Today counts. */
const counted = (n: number, one: string) => `${n >= 0 && n <= 10 ? WORDS[n] : n} ${n === 1 ? one : `${one}s`}`;
const timeOf = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const firstName = (s: any) => String(s || '').trim().split(/\s+/)[0] || '';
const endOf = (v: DayVisit) => ms(v.endTime) || ms(v.startTime) + 60 * MIN;
const GONE: Stage[] = ['cancelled', 'declined', 'expired'];
const HERE: Stage[] = ['arrived', 'waiting'];
const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const open = (v: DayVisit): TodayAction => ({ kind: 'link', label: 'Open the visit', href: `/planner?visit=${encodeURIComponent(v.id)}` });
const checkOut = (v: DayVisit): TodayAction => ({ kind: 'link', label: 'Check out', href: `/pos?checkout=${encodeURIComponent(v.id)}` });

/** One person runs the business (lib/solo: renters run their own books and don't count), and the page follows their day. */
export const isSolo = (team: any[]) => isSoloTeam(team);

export type SoloMode = 'with' | 'between' | 'done' | 'quiet';
export type SoloNow = { visitId: string; title: string; service: string; big: string; status: string; tone: Tone; note: string | null; actions: TodayAction[] };
export type SoloGap = { big: string; line: string; tone: Tone };
export type SoloNext = { visitId: string; head: string; title: string; flags: PanelFlag[]; summary: string; tone: Tone; actions: TodayAction[] };
export type SoloRow = { id: string; time: string; title: string; sub: string; state: 'done' | 'now' | 'ready' | 'next' | 'here' | 'late' | 'open' | 'noshow' | 'request' | 'marker' };
export type SoloWrap = { clients: number; services: number | null; rebooked: number; of: number; open: number };
export type SoloView = { mode: SoloMode; line: string; now: SoloNow | null; gap: SoloGap | null; next: SoloNext | null; wrap: SoloWrap | null; rows: SoloRow[]; dayNote: string; tomorrow: string; money: string | null };

/** How running over is handled, as the business set it (lib/delay delaySettings). */
export type OverRule = { clientMessages: 'desk' | 'auto' | 'off'; marginMin: number; autoMaxMin: number };

/** Their day, worked out. `today` is today's visits; `ahead` is what is booked after now (for who booked again and
 *  tomorrow); `waiting` is how many things wait on them on the page. Money only when they may see it. */
export function soloDay(today: DayVisit[], ahead: DayVisit[], now: number, o: { formsLeft?: Record<string, number>; over: OverRule; money: boolean; waiting: number }): SoloView {
  const forms = o.formsLeft || {};
  const live = today.filter((v) => !GONE.includes(stageOf(v))).sort((a, b) => ms(a.startTime) - ms(b.startTime));
  const st = (v: DayVisit) => stageOf(v);
  const cur = live.find((v) => st(v) === 'in_service') || live.find((v) => st(v) === 'ready_to_pay') || null;
  const isOpenEarlier = (v: DayVisit) => st(v) === 'booked' && endOf(v) <= now;
  const toCome = live.filter((v) => v !== cur && (HERE.includes(st(v)) || (st(v) === 'booked' && endOf(v) > now)));
  const next = toCome[0] || null;
  const done = live.filter((v) => st(v) === 'complete');
  const openEarlier = live.filter(isOpenEarlier);
  const clients = live.filter((v) => st(v) !== 'requested' && st(v) !== 'no_show');
  const date = new Date(now).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  // Done by: the last visit's end, or now for a visit running over (never a time already past).
  const lastEnd = Math.max(now, ...clients.map((v) => (v === cur && st(v) === 'in_service' ? Math.max(endOf(v), now) : endOf(v))));
  const requests = live.filter((v) => st(v) === 'requested' && ms(v.startTime) > now);
  const mode: SoloMode = cur ? 'with' : next ? 'between' : live.length ? 'done' : 'quiet';
  const asking = requests.length ? `${requests.length === 1 ? 'a booking request is' : `${requests.length} booking requests are`} waiting for an answer` : '';

  const line = mode === 'quiet' ? `${date}. Nothing is booked today.`
    : mode === 'done' ? `${date}. ${openEarlier.length ? `${openEarlier.length === 1 ? 'One visit isn’t' : `${openEarlier.length} visits aren’t`} checked in or out yet.` : asking ? `Every visit is done, and ${asking}.` : 'Every visit is done.'}`
    : mode === 'with' && done.length === 0 && !openEarlier.length ? `${date}. ${counted(clients.length, 'client')} today, and you’re done by ${timeOf(lastEnd)}.`
    : `${date}. ${counted(toCome.length + (cur && st(cur) === 'in_service' ? 1 : 0), 'visit')} to go, and you’re done by ${timeOf(lastEnd)}.`;

  // With a client: how long is left, or how far over, and what happens to the next client if it runs over.
  let nowCard: SoloNow | null = null;
  if (cur) {
    const end = endOf(cur); const over = Math.max(0, Math.round((now - end) / MIN)); const left = Math.max(0, Math.round((end - now) / MIN));
    // As the delay check works (lib/delay-tick): when the next start is pushed back by the margin, not when this visit
    // passes its end (slack in between absorbs it).
    const nf = next ? firstName(next.clientName) || 'the next client' : ''; const nt = next ? timeOf(ms(next.startTime)) : '';
    const m = o.over.marginMin;
    const note = !next || st(cur) === 'ready_to_pay' ? null
      : o.over.clientMessages === 'auto' ? `If this pushes ${nf}’s ${nt} start back ${m} minutes or more, ${nf} is told automatically by text or email, up to ${o.over.autoMaxMin} minutes late. Past that, you’re asked here first.`
      : o.over.clientMessages === 'desk' ? `If this pushes ${nf}’s ${nt} start back ${m} minutes or more, you’ll be asked here before ${nf} is told.` : null;
    nowCard = st(cur) === 'ready_to_pay'
      ? { visitId: cur.id, title: `With ${String(cur.clientName || 'a client').trim()}`, service: `${cur.serviceName ? `${cur.serviceName}, ` : ''}${timeOf(ms(cur.startTime))} to ${timeOf(end)}`, big: 'Finished', status: 'Ready to pay.', tone: 'ink', note, actions: [checkOut(cur), open(cur)] }
      : { visitId: cur.id, title: `With ${String(cur.clientName || 'a client').trim()}`, service: `${cur.serviceName ? `${cur.serviceName}, ` : ''}${timeOf(ms(cur.startTime))} to ${timeOf(end)}`,
          big: over > 0 ? plural(over, 'minute') + ' over' : plural(left, 'minute') + ' left', status: over > 0 ? `Running about ${plural(over, 'minute')} over.` : `Until ${timeOf(end)}.`, tone: over > 0 ? 'warn' : 'ink', note,
          actions: [checkOut(cur), ...(over > 0 && next ? [{ kind: 'link' as const, label: 'Tell the next clients', href: '/pos?attention=1' }] : []), open(cur)] };
  }

  // Between clients: how long until the next one, and whether anything needs them.
  let gap: SoloGap | null = null;
  if (!cur && next) {
    const nf = firstName(next.clientName) || 'the next client'; const start = ms(next.startTime); const mins = Math.round((start - now) / MIN);
    const big = HERE.includes(st(next)) ? `${nf} is here` : mins > 0 ? `${span(mins)} until ${nf}` : `${nf} is ${span(Math.max(1, -mins))} late`;
    gap = { big, tone: !HERE.includes(st(next)) && mins <= 0 ? 'warn' : 'ink', line: o.waiting ? `${o.waiting === 1 ? 'One thing waits' : `${o.waiting} things wait`} on you below.` : 'Nothing needs you right now.' };
  }

  // The next visit, and whether it is ready.
  let nextCard: SoloNext | null = null;
  if (next) {
    const f = flagsOf(next); const n = Number(forms[next.id]) || 0; const moved = ms(next.expectedStartAt) > ms(next.startTime) + MIN ? ms(next.expectedStartAt) : 0;
    const unconfirmed = !next.clientConfirmedAt && needsConfirm(next); const missing = needsOf(next, forms);
    const flags: PanelFlag[] = [
      ...(HERE.includes(st(next)) ? [{ text: 'Checked in', tone: 'good' as Tone }] : next.clientConfirmedAt ? [{ text: 'Guest confirmed', tone: 'good' as Tone }] : unconfirmed ? [{ text: 'Not confirmed yet', tone: 'warn' as Tone }] : []),
      ...(n ? [{ text: n === 1 ? 'A form not filled in' : `${n} forms not filled in`, tone: 'warn' as Tone }] : []),
      ...(f.depositDue ? [{ text: Number(next.depositAmount) > 0 ? `${$(Number(next.depositAmount))} deposit not paid` : 'Deposit not paid', tone: 'warn' as Tone }]
        : ['paid', 'covered', 'applied'].includes(String(next.depositStatus || '').toLowerCase()) ? [{ text: Number(next.depositAmount) > 0 ? `${$(Number(next.depositAmount))} deposit paid` : 'Deposit paid', tone: 'good' as Tone }] : []),
      ...(f.runningLate ? [{ text: 'Said they’re running late', tone: 'warn' as Tone }] : []),
    ];
    const still = [...(unconfirmed && !HERE.includes(st(next)) ? ['a confirmation'] : []), ...missing];
    nextCard = { visitId: next.id, head: moved ? `Next, at about ${timeOf(moved)}` : `Next, at ${timeOf(ms(next.startTime))}`, title: `${String(next.clientName || 'A client').trim()}${next.serviceName ? `, ${soft(next.serviceName)}` : ''}`, flags,
      summary: still.length ? `Still waiting on ${still.length < 2 ? still[0] : `${still.slice(0, -1).join(', ')} and ${still[still.length - 1]}`}.` : 'Nothing for you to do.', tone: still.length ? 'warn' : 'good',
      actions: [...(canCheckIn(next, now) ? [{ kind: 'undo' as const, label: `Check ${firstName(next.clientName) || 'them'} in`, pending: `Checking ${firstName(next.clientName) || 'them'} in`, done: `${firstName(next.clientName) || 'They'} ${firstName(next.clientName) ? 'is' : 'are'} checked in`, op: { type: 'check-in' as const, visitId: next.id } }] : []), open(next)] };
  }

  // Their day as a list, with where now is, and the openings of 30 minutes or more still to come: from when everything
  // before has ended, not before a client who is already here, and not the one before the next client between
  // clients (the Now row says it).
  const rows: SoloRow[] = [];
  let marked = false; let busyTo = 0;
  const marker = (v: DayVisit | null) => {
    if (marked) return; marked = true;
    if (mode === 'between' && v) { const start = ms(v.startTime); const nf = firstName(v.clientName) || 'the next client';
      rows.push({ id: 'now', time: timeOf(now), title: HERE.includes(st(v)) ? 'Now' : start > now ? `Now: ${span((start - now) / MIN)} free` : 'Now', sub: HERE.includes(st(v)) ? `${nf} is here` : `Before ${nf}`, state: 'marker' }); }
    else if (mode === 'done') rows.push({ id: 'now', time: timeOf(now), title: 'Now: you’re done', sub: openEarlier.length ? 'Close what’s left from the calendar' : asking ? `${asking.charAt(0).toUpperCase()}${asking.slice(1)}` : 'Every visit is done', state: 'marker' });
  };
  live.forEach((v, i) => {
    const s = st(v); const start = ms(v.startTime); const svc = String(v.serviceName || '');
    if ((mode === 'between' && v === next) || (mode === 'done' && start > now)) marker(v);
    const sub = s === 'complete' ? (svc ? `${svc}, done` : 'Done') : s === 'no_show' ? 'No-show' : s === 'requested' ? 'A booking request, not accepted yet'
      : s === 'ready_to_pay' ? (v === cur ? 'Now, ready to pay' : 'Ready to pay') : s === 'in_service' ? (v === cur ? `Now, until ${timeOf(endOf(v))}` : `In progress, until ${timeOf(endOf(v))}`)
      : HERE.includes(s) ? `${svc ? `${svc}, ` : ''}here`
      : isOpenEarlier(v) ? 'Not checked in or out' : start <= now ? `${svc ? `${svc}, ` : ''}late` : `${svc}${!v.clientConfirmedAt && needsConfirm(v) ? `${svc ? ', ' : ''}not confirmed` : ''}`;
    const state: SoloRow['state'] = s === 'complete' ? 'done' : s === 'no_show' ? 'noshow' : s === 'requested' ? 'request' : s === 'ready_to_pay' ? 'ready' : s === 'in_service' ? 'now' : HERE.includes(s) ? 'here' : isOpenEarlier(v) || start <= now ? 'late' : 'next';
    rows.push({ id: v.id, time: timeOf(start), title: String(v.clientName || 'A client').trim(), sub, state });
    if (s === 'requested' || s === 'no_show') return;
    busyTo = Math.max(busyTo, s === 'in_service' ? Math.max(endOf(v), now) : endOf(v));
    const after = live.slice(i + 1).find((x) => st(x) !== 'requested' && st(x) !== 'no_show');
    if (!after || HERE.includes(st(after)) || (mode === 'between' && after === next) || ms(after.startTime) <= now) return;
    const gs = Math.max(busyTo, now); const mins = Math.round((ms(after.startTime) - gs) / MIN);
    if (mins >= 30) rows.push({ id: `open_${v.id}`, time: timeOf(gs), title: `Open, ${span(mins)}`, sub: 'Free to book', state: 'open' });
  });
  marker(null);
  const dayNote = mode === 'quiet' ? 'Nothing booked' : mode === 'done' && !openEarlier.length ? `${done.length} of ${clients.length} done` : `${done.length} done, ${clients.filter((v) => st(v) !== 'complete').length} to go`;

  // Done for the day: what it came to, and who booked again.
  let wrap: SoloWrap | null = null;
  if (mode === 'done') {
    const ids = [...new Set(done.map((v) => String(v.clientId || '')).filter(Boolean))];
    const later = new Set(ahead.filter((v) => ms(v.startTime) > now && !GONE.includes(stageOf(v)) && stageOf(v) !== 'requested').map((v) => String(v.clientId || '')));
    wrap = { clients: done.length, services: o.money ? done.reduce((n, v) => n + (Number(v.total ?? v.price) || 0), 0) : null, rebooked: ids.filter((id) => later.has(id)).length, of: ids.length, open: openEarlier.length };
  }

  // Tomorrow in one line.
  const t = new Date(now); t.setDate(t.getDate() + 1); const tk = dayKey(t.getTime());
  const tm = ahead.filter((v) => dayKey(ms(v.startTime)) === tk && !GONE.includes(stageOf(v)) && stageOf(v) !== 'requested').sort((a, b) => ms(a.startTime) - ms(b.startTime));
  const tomorrow = tm.length ? `${counted(tm.length, 'client')}, the first at ${timeOf(ms(tm[0].startTime))}, and you’re done by ${timeOf(Math.max(...tm.map(endOf)))}.` : 'Nothing booked yet.';

  // What the visits done so far came to (services, as booked), for someone who may see money.
  const came = done.reduce((n, v) => n + (Number(v.total ?? v.price) || 0), 0);
  const money = !o.money || !done.length ? null : mode === 'done' && !openEarlier.length ? `Today: ${$(came)} in services from ${plural(done.length, 'visit')}.` : `Today so far: ${$(came)} in services from ${plural(done.length, 'visit')}.`;

  return { mode, line, now: nowCard, gap, next: nextCard, wrap, rows, dayNote, tomorrow, money };
}
