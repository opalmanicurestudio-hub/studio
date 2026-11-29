// src/lib/maintenance-routing.ts — REPORT A PROBLEM, AND WHO HEARS ABOUT IT (design board O: "Maintenance on Today").
// Pure. Anyone on the team reports a problem from Today: what's wrong, what kind, where, how soon, a photo. Each kind
// goes to the person the business chose for it (tenants/{t}.maintenanceRouting { plumbing: workerId, … }, set on the
// Maintenance page), who is texted on their own; a kind with no one set comes to a manager. Today then shows each open
// problem as it goes: who has it, what happened on its own, and when it comes back to you if nobody answers.
import { TICKET_CATEGORIES, type TicketCategory, type TicketPriority } from '@/lib/maintenance';
import type { TodayItem } from '@/lib/today-items';

/** The kinds a problem can be (supplies requests are the tech's own, from their portal). */
export const ROUTE_KINDS = TICKET_CATEGORIES.filter((c) => c.value !== 'request');
export const kindLabel = (k: string) => (TICKET_CATEGORIES.find((c) => c.value === k)?.label || 'Other').toLowerCase();

export type Soon = 'wait' | 'today' | 'stops';
export const SOON: { id: Soon; label: string; priority: TicketPriority }[] = [
  { id: 'wait', label: 'It can wait', priority: 'normal' },
  { id: 'today', label: 'Today', priority: 'high' },
  { id: 'stops', label: 'It stops work', priority: 'urgent' },
];
export const priorityOf = (s: unknown): TicketPriority => SOON.find((x) => x.id === s)?.priority || 'normal';

/** The person chosen for a kind (a worker id), or null. */
export function routeOf(tenant: any, kind: string): string | null {
  const v = tenant?.maintenanceRouting?.[kind]; return typeof v === 'string' && v ? v : null;
}
/** A routing map as kept: known kinds only, each a worker that exists (or left out). */
export function cleanRouting(v: any, workerIds: string[]): Partial<Record<TicketCategory, string>> {
  const out: Partial<Record<TicketCategory, string>> = {};
  if (v && typeof v === 'object') for (const k of ROUTE_KINDS) { const w = v[k.value]; if (typeof w === 'string' && workerIds.includes(w)) out[k.value] = w; }
  return out;
}

const ms = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
/** Whoever it was sent to has answered: a note or a change of their own on it since it was sent to them. */
export const answered = (t: any) => !!t?.routedAt && (t.updates || []).some((u: any) => u?.byType === 'tech' && ms(u.at) >= ms(t.routedAt));
/** No longer waiting on them: they answered, it's under way, or a manager gave it to someone else. */
export const waitOver = (t: any) => answered(t) || t?.status === 'in_progress' || (!!t?.routedTo && t.assigneeId !== t.routedTo);

export type TicketView = { id: string; title: string; flag: string; tone: 'warn' | 'blue' | 'muted' | 'good'; by: string; lines: { t: string; text: string }[]; waiting: string | null; photo: boolean };

/** One open problem as Today shows it: its state in a word or two, who reported it, the last of what happened on it,
 *  and, while the person it was sent to hasn't answered, when it comes back to a manager. */
export function ticketView(t: any, o: { now: number; timeZone: string; me?: string | null; manager: boolean }): TicketView {
  const time = (v: any) => new Date(ms(v)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: o.timeZone });
  const day = (v: any) => new Date(ms(v)).toLocaleDateString('en-US', { timeZone: o.timeZone }) === new Date(o.now).toLocaleDateString('en-US', { timeZone: o.timeZone }) ? time(v) : new Date(ms(v)).toLocaleDateString('en-US', { weekday: 'short', timeZone: o.timeZone });
  const mine = !!o.me && t?.reporter?.staffId === o.me;
  const who = String(t?.reporter?.name || 'Someone').split(/\s+/)[0];
  const by = `${mine ? 'You' : who} reported it ${day(t.createdAt)}${(t.photoUrls || []).length ? ', with a photo' : ''}.${t.boothName ? ` ${t.boothName}.` : ''}`;
  const flag = t.status === 'in_progress' ? `With ${String(t.assigneeName || 'someone').split(/\s+/)[0]}`
    : t.assigneeName ? `Sent to ${String(t.assigneeName).split(/\s+/)[0]}` : 'No one yet';
  const tone: TicketView['tone'] = t.status === 'in_progress' ? 'blue' : !t.assigneeName ? 'warn' : t.priority === 'urgent' ? 'warn' : 'muted';
  const lines = (t.updates || []).slice(1).slice(-3).map((u: any) => ({ t: day(u.at), text: String(u.note || '').trim() })).filter((x: any) => x.text);
  let waiting: string | null = null;
  if (t.routedAt && !waitOver(t) && t.answerBy && ms(t.answerBy) > o.now) {
    waiting = `If ${String(t.assigneeName || 'they').split(/\s+/)[0]} hasn’t answered by ${time(t.answerBy)}, it comes to ${o.manager ? 'your' : 'a manager’s'} Needs you.`;
  }
  return { id: String(t.id), title: String(t.title || 'A problem'), flag, tone, by, lines, waiting, photo: !!(t.photoUrls || []).length };
}

/** Which open problems a person sees on Today: every one for a manager; anyone else, the ones they reported. */
export function ticketsFor(tickets: any[], me: string | null, manager: boolean): any[] {
  return (tickets || []).filter((t) => (t.status === 'open' || t.status === 'in_progress') && (manager || (!!me && t?.reporter?.staffId === me)))
    .sort((a, b) => (a.priority === 'urgent' ? 0 : 1) - (b.priority === 'urgent' ? 0 : 1) || ms(b.createdAt) - ms(a.createdAt));
}

/** What comes to a manager's Needs you: a problem the person it went to hasn't answered by the time the business
 *  promised (its response clock), and a new one no one is set up for. Each opens the Maintenance page. */
export function repairItems(tickets: any[], now: number, timeZone: string): TodayItem[] {
  const time = (v: any) => new Date(ms(v)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
  const open = (tickets || []).filter((t) => t && !t.pending && (t.status === 'open' || t.status === 'in_progress'));
  const out: TodayItem[] = [];
  for (const t of open) {
    const first = String(t.assigneeName || 'They').split(/\s+/)[0];
    if (t.routedAt && !waitOver(t) && t.answerBy && ms(t.answerBy) <= now) {
      out.push({ id: `fix_wait_${t.id}`, stream: 'team', share: true, soon: t.priority === 'urgent' || t.priority === 'high', at: ms(t.answerBy),
        title: `${first} hasn’t answered about “${String(t.title || 'a problem').replace(/[.!?]+$/, '')}”`,
        sub: `Sent to ${first} at ${time(t.routedAt)}. Call ${first === 'They' ? 'them' : first}, or choose someone else on the Maintenance page.`,
        action: { kind: 'link', label: 'Open Maintenance', href: '/maintenance' } });
    } else if (!t.assigneeId && !t.assigneeName && t.source === 'today' && now - ms(t.createdAt) < 3 * 86400000) {
      out.push({ id: `fix_none_${t.id}`, stream: 'team', share: true, soon: t.priority === 'urgent', at: ms(t.createdAt),
        title: `No one has “${String(t.title || 'a problem').replace(/[.!?]+$/, '')}” yet`,
        sub: `${String(t.reporter?.name || 'Someone').split(/\s+/)[0]} reported it at ${time(t.createdAt)}. No one is set up for ${kindLabel(t.category)}, so it came to you.`,
        action: { kind: 'link', label: `Choose who handles ${kindLabel(t.category)}`, href: '/maintenance' } });
    }
  }
  return out;
}
