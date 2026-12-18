// src/lib/today-timeoff.ts — A DAY OFF ASKED FOR, ON TODAY (design board O: "Jo asked for Friday off"). Pure. A manager
// sees each day off still waiting on a decision in Needs you, and approves it there. Approving it also sends any
// clients booked with that person that day their choices (a new time with them, the same time with someone else who's
// free, or cancel with no fee), the way a provider's callout does (api/appointments/disruption): nobody is moved until
// they choose. Denying, or a note to them first, stays on the requests page.
import type { TodayItem } from '@/lib/today-items';

const firstOf = (n: any) => String(n || '').trim().split(/\s+/)[0] || 'Someone';
const dayWords = (d: string) => { const t = Date.parse(`${String(d).slice(0, 10)}T12:00:00Z`); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : String(d); };

/** Days off waiting on a manager, soonest first; one already past isn't asked about. */
export function dayOffItems(requests: any[], names: Record<string, string>, today: string): TodayItem[] {
  // (Time off over several days is decided on the Requests page, where what it changes is shown day by day.)
  return (requests || []).filter((r) => r && r.type === 'day_off' && !r.endDate && r.status === 'pending' && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) && String(r.date) >= today)
    .sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(0, 5).map((r) => {
      const who = firstOf(names[String(r.staffId)]); const when = dayWords(r.date); const why = String(r.reason || '').trim();
      return { id: `dayoff_${r.id}`, stream: 'team' as const, share: true, soon: r.date === today,
        title: `${who} asked for ${when} off`, sub: `${why ? `“${why.slice(0, 120)}” ` : ''}Anyone booked with ${who} that day is asked to choose before anything moves.`,
        action: { kind: 'confirm' as const, label: 'Approve', yes: 'Approve it', done: `Approved ${who}’s day off`,
          says: `Approve ${who}’s day off on ${when}? Anyone booked with ${who} that day gets a text with their choices: a new time with ${who}, the same time with someone else who’s free, or cancel with no fee. Nobody moves until they choose.`,
          op: { type: 'dayoff-approve' as const, requestId: String(r.id), staffId: String(r.staffId), date: String(r.date) } } };
    });
}

/** A day off approved from Today whose clients' choices never finished sending (the screen lost its connection, or the
 *  send stopped partway): the request says so (`clientsSend`, api/appointments/disruption) and, after a few minutes,
 *  it comes back to Needs you to send again. Anyone already sent their choices isn't texted twice. */
export const SEND_STUCK_MS = 3 * 60000;
export function dayOffSendItems(requests: any[], names: Record<string, string>, today: string, now: number): TodayItem[] {
  return (requests || []).filter((r) => r && r.type === 'day_off' && r.status === 'approved' && ['due', 'sending'].includes(String(r.clientsSend?.state || ''))
      && now - (Date.parse(String(r.clientsSend?.at || '')) || now) >= SEND_STUCK_MS && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) && String(r.date) >= today)
    .sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(0, 5).map((r) => {
      const who = firstOf(names[String(r.staffId)]); const when = dayWords(r.date);
      return { id: `dayoffsend_${r.id}`, stream: 'team' as const, share: true, soon: true,
        title: `${who}’s clients for ${when} haven’t all had their choices`, sub: `${who}’s day off is approved, but sending the clients booked that day their choices didn’t finish.`,
        action: { kind: 'confirm' as const, label: 'Send them', yes: 'Send their choices', done: `Sent ${who}’s clients their choices`,
          says: `Send the clients booked with ${who} on ${when} their choices? Anyone who already has them isn’t texted again.`,
          op: { type: 'dayoff-send' as const, requestId: String(r.id), staffId: String(r.staffId), date: String(r.date) } } };
    });
}
