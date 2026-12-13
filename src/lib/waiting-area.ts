// src/lib/waiting-area.ts — THE WAITING AREA (board QA-01, "The waiting area is full → Ask them to wait outside"). Pure,
// client and server safe. The business says how many its waiting area seats (Settings, Guest comforts); with nothing set,
// nothing here is suggested. Who's in it now comes from today's visits and the walk-in line:
//   • booked clients checked in and not started, each client once, and never one who's already in service on another
//     visit (a walk-in's visit is counted from the line instead)
//   • walk-ins in line who are here: waiting, called or up at the desk, not stepped out, and a second service at the same
//     time is the same guest, not one more
// Anyone asked to wait outside isn't counted while they're out: a booked client until "Ready for you" goes after the ask,
// their provider answers that they're coming (lib/arrival-nudge) or their visit starts; a walk-in until they're called
// (noted on their place in line as waitOutside.inAt, so going back to waiting after it doesn't send them out again). When more are here than it seats, the guests with the longest
// to go (at least 15 minutes) are the ones to ask, one for each person over, and nobody is asked twice.
import { stageOf } from '@/lib/visit';
import { expectedStart } from '@/lib/quick-message';
import { awayOf, isOpenWalkIn, lineOrder, msOf } from '@/lib/walkin-line';
import { sameGuestOf } from '@/lib/walkin-party';

const MIN = 60000;
export const SEATS_MAX = 200;
/** Only someone with at least this long to go is asked to wait outside. */
export const OUTSIDE_FROM_MIN = 15;
/** A walk-in given no wait when they joined: about this long for each guest ahead of them. */
export const PER_GUEST_MIN = 10;
/** A walk-in still open from longer ago than this isn't counted (a row nobody closed). */
const LINE_HOURS = 14;

/** How many the waiting area seats (Settings, Guest comforts), or null when the business hasn't said. */
export function seatsOf(tenant: any): number | null {
  const n = Math.floor(Number(tenant?.waitingArea?.seats));
  return Number.isFinite(n) && n >= 1 && n <= SEATS_MAX ? n : null;
}

/** A walk-in's own visit (apt-walkin-…): counted from the line, never as a booked client. */
export const isWalkInVisit = (a: any): boolean => a?.isWalkIn === true || !!a?.walkInId || String(a?.id || '').startsWith('apt-walkin-');

/** Asked to wait outside and not yet told it's their turn: a booked client until "Ready for you" goes after the ask, their
 *  provider answers the arrival nudge after it, or their visit starts; a walk-in while still waiting and never called since. */
export function outsideNow(x: any, kind: 'visit' | 'walkin'): boolean {
  const at = msOf(x?.waitOutside?.at); if (!at) return false;
  if (kind === 'walkin') return String(x?.status || 'waiting') === 'waiting' && !msOf(x?.waitOutside?.inAt);
  return ['arrived', 'waiting'].includes(stageOf(x)) && !(msOf(x?.quickSent?.ready_for_you?.at) > at) && !(msOf(x?.arrivalReply?.at) > at);
}

export type WaitingGuest = {
  kind: 'visit' | 'walkin';
  /** The visit or the walk-in's place in line. */
  id: string;
  /** The visit to open for them (a walk-in's own visit). */
  visitId: string;
  name: string; staffId: string | null;
  /** About how many minutes until their turn (0 or less: it's now). */
  toGo: number;
  /** They can be sent a message with their link. */
  reachable: boolean;
  /** Asked to wait outside before (never asked again). */
  asked: boolean;
};

/** Who's in the waiting area now, and who's waiting outside. `visits` are today's (anyone's), `walkIns` the open line. */
export function waitingArea(visits: any[], walkIns: any[], now: number): { here: WaitingGuest[]; outside: WaitingGuest[] } {
  const here: WaitingGuest[] = []; const outside: WaitingGuest[] = [];
  // (One client with two visits checked in is one person; one already in service on another visit is in the chair.)
  const inChair = new Set((visits || []).filter((a: any) => a?.clientId && stageOf(a) === 'in_service').map((a: any) => String(a.clientId)));
  const seen = new Set<string>();
  const booked = (visits || []).filter((a: any) => a?.id && !isWalkInVisit(a) && ['arrived', 'waiting'].includes(stageOf(a)))
    .sort((x: any, y: any) => (expectedStart(x) - expectedStart(y)) || String(x.id).localeCompare(String(y.id)));
  for (const a of booked) {
    const cid = a.clientId ? String(a.clientId) : '';
    if (cid && (inChair.has(cid) || seen.has(cid))) continue; if (cid) seen.add(cid);
    const due = expectedStart(a);
    const g: WaitingGuest = { kind: 'visit', id: String(a.id), visitId: String(a.id), name: String(a.clientName || '').trim() || 'A client', staffId: a.staffId ? String(a.staffId) : null,
      toGo: due ? Math.round((due - now) / MIN) : 0, reachable: !!a.checkInToken && !!(a.clientPhone || a.clientEmail || a.clientId), asked: !!msOf(a.waitOutside?.at) };
    (outsideNow(a, 'visit') ? outside : here).push(g);
  }
  // The line in the one order every screen reads (lib/walkin-line), today's only, each guest once.
  const line = lineOrder((walkIns || []).filter((r: any) => r?.id && isOpenWalkIn(r.status) && !sameGuestOf(r) && now - msOf(r.checkInTime) < LINE_HOURS * 3600e3));
  line.forEach((r: any, i: number) => {
    const st = String(r.status || 'waiting');
    if (st === 'held' || awayOf(r, now)) return;   // (called with no answer, or stepped out: not inside)
    const quoted = Number(r.quotedWaitMin); const quotedAt = msOf(r.quotedAt);
    const toGo = st !== 'waiting' ? 0 : r.quotedWaitMin != null && Number.isFinite(quoted) && quotedAt ? Math.round((quotedAt + quoted * MIN - now) / MIN) : i * PER_GUEST_MIN;
    const g: WaitingGuest = { kind: 'walkin', id: String(r.id), visitId: `apt-walkin-${r.id}`, name: String(r.customerName || r.clientName || '').trim() || 'A guest',
      staffId: r.staffId ? String(r.staffId) : null, toGo, reachable: !!r.checkInToken && !!(r.phone || r.email), asked: !!msOf(r.waitOutside?.at) };
    (outsideNow(r, 'walkin') ? outside : here).push(g);
  });
  return { here, outside };
}

/** When more are here than it seats: how many over, and who to ask (the longest to go first, at least 15 minutes, never
 *  asked before, reachable, and not someone `skip` leaves out). */
export function outsideAsks(area: { here: WaitingGuest[] }, seats: number, skip?: (g: WaitingGuest) => boolean): { over: number; ask: WaitingGuest[] } {
  const over = area.here.length - seats; if (over <= 0) return { over: 0, ask: [] };
  const ask = area.here.filter((g) => !g.asked && g.reachable && g.toGo >= OUTSIDE_FROM_MIN && !skip?.(g))
    .sort((a, b) => (b.toGo - a.toGo) || a.id.localeCompare(b.id)).slice(0, over);
  return { over, ask };
}
