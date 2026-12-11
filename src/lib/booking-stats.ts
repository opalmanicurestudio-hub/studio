// src/lib/booking-stats.ts — WHERE BOOKINGS COME FROM, AT A GLANCE (board TM-06 "Where bookings come from" and "Friends,
// calls and turns", RX-01 S5). From what each visit already keeps (lib/came-in): how many visits came in, how many were
// first visits, booked for the same day, how far ahead people book and how many asked for someone by name; each way in
// with its visits and what they're worth; each provider's visits by how they came in; who sends friends; what phone
// calls turn into (calls booked at the desk, call-backs saved and booked later, and how those callers heard of you); and
// today so far for the Today page. Every number comes from what's saved on each visit: bookings, not how many people
// looked. Pure: lib/booking-stats-server reads the period.
import { cameInOf, cameTagOf } from '@/lib/came-in';

// (A no-show was still booked, so it counts here as a booking; the five kinds of revenue leave it out, as money that
//  never came.)
const GONE = ['cancelled', 'canceled', 'declined', 'provider_declined', 'rejected', 'expired', 'released'];
const DONE = ['completed', 'checked_out', 'paid'];
const DAY = 864e5;
const short = (n: any) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || 'A client'; };
const dayIn = (iso: string, zone: string) => { const d = new Date(iso); if (isNaN(d.getTime())) return '';
  try { return d.toLocaleDateString('en-CA', { timeZone: zone }); } catch { return d.toISOString().slice(0, 10); } };
const HEARD: Record<string, string> = { 'client-referral': 'A friend', partner: 'A partner', team: 'Someone on the team', 'social-media': 'Social media', 'online-search': 'Online search', 'walk-in': 'Walked by', other: 'Something else' };

export const worthCents = (a: any, prices: Record<string, number> = {}) =>
  Math.round((Number(DONE.includes(String(a?.status || '')) ? (a.revenue ?? a.totalPrice ?? a.price) : (a.totalPrice ?? a.price)) || Number(prices[String(a?.serviceId || '')]) || 0) * 100);
/** Each provider's visits by how they came in (TM-06 "Each provider's turns"). */
export type Mix = { online: number; asked: number; deskPhone: number; walkIn: number };
export function mixKeyOf(a: any): keyof Mix {
  const c = cameInOf(a);
  if (c.group === 'walk-in') return 'walkIn';
  if (a?.askedForStaffId) return 'asked';
  if (c.group === 'phone' || c.group === 'desk') return 'deskPhone';
  return 'online';
}

export function bookingStatsOf(x: { visits: any[]; callbacks?: any[]; names?: Record<string, string>; prices?: Record<string, number>; zone: string;
  /** The visits that were a client's first (no finished visit before it), worked out by the server; else isNewClient. */ firstIds?: Set<string>;
  /** Who sent each referral, by referral id, for visits booked before the name was kept on the visit. */ referrers?: Record<string, string> }) {
  const live = x.visits.filter((a) => !a.isRenterBooking && !GONE.includes(String(a.status || '')));
  const worth = (a: any) => worthCents(a, x.prices || {});
  const booked = live.filter((a) => !cameInOf(a).group.startsWith('walk'));
  const withMade = booked.filter((a) => Date.parse(String(a.createdAt || '')) && Date.parse(String(a.startTime || '')));
  const sameDay = withMade.filter((a) => dayIn(String(a.createdAt), x.zone) === dayIn(String(a.startTime), x.zone)).length;
  const ahead = withMade.map((a) => Math.max(0, Date.parse(String(a.startTime)) - Date.parse(String(a.createdAt))) / DAY);
  const glance = { visits: live.length, firstVisits: live.filter((a) => (x.firstIds ? x.firstIds.has(String(a.id)) : a.isNewClient === true)).length, sameDay, booked: booked.length,
    aheadDays: ahead.length ? Math.round((ahead.reduce((s, n) => s + n, 0) / ahead.length) * 10) / 10 : null, askedFor: live.filter((a) => !!a.askedForStaffId).length };
  // Each way in.
  const ways = new Map<string, { tag: string; n: number; cents: number }>();
  for (const a of live) { const t = cameTagOf(a); const w = ways.get(t) || { tag: t, n: 0, cents: 0 }; w.n++; w.cents += worth(a); ways.set(t, w); }
  // Each provider's mix.
  const mix = new Map<string, Mix & { staffId: string; name: string }>();
  for (const a of live) { if (!a.staffId) continue; const id = String(a.staffId);
    const m = mix.get(id) || { staffId: id, name: String(x.names?.[id] || 'Team member').split(' ')[0], online: 0, asked: 0, deskPhone: 0, walkIn: 0 }; m[mixKeyOf(a)]++; mix.set(id, m); }
  // Who sends friends: the friend each referred booking names.
  const friends = new Map<string, { name: string; n: number; cents: number }>();
  for (const a of live) { const who = a.referralId ? a.referrerName || x.referrers?.[String(a.referralId)] : null; if (!who) continue; const k = String(who).trim().toLowerCase();
    const f = friends.get(k) || { name: short(who), n: 0, cents: 0 }; f.n++; f.cents += worth(a); friends.set(k, f); }
  // Phone calls: booked by phone (the team or the assistant), call-backs saved during calls, and those booked later.
  const phone = live.filter((a) => cameInOf(a).group === 'phone');
  const cbs = (x.callbacks || []).filter((c) => !(c.autoSaved && c.status === 'resolved' && c.outcome !== 'booked'));
  const heard = new Map<string, number>(); for (const a of phone) { const h = HEARD[String(a.heardFrom || '')]; if (h) heard.set(h, (heard.get(h) || 0) + 1); }
  const topHeard = [...heard.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  return {
    glance, ways: [...ways.values()].sort((a, b) => b.n - a.n || b.cents - a.cents),
    providers: [...mix.values()].sort((a, b) => a.name.localeCompare(b.name)),
    friends: [...friends.values()].sort((a, b) => b.n - a.n || b.cents - a.cents).slice(0, 8),
    calls: { booked: phone.length, byAssistant: phone.filter((a) => cameInOf(a).key === 'assistant').length, saved: cbs.length, bookedLater: cbs.filter((c) => c.outcome === 'booked').length,
      heard: topHeard ? { label: topHeard[0], n: topHeard[1] } : null },
  };
}

/** Today so far, for the Today page: bookings made today, what they're worth, and the ways in that matter most. */
export function todaySoFar(made: any[], walkIns: any[], prices: Record<string, number> = {}) {
  const live = made.filter((a) => !a.isRenterBooking && !a.isWalkIn && !GONE.includes(String(a.status || '')));
  const by = (f: (a: any) => boolean) => live.filter(f).length;
  return { bookings: live.length, cents: live.reduce((s, a) => s + worthCents(a, prices), 0),
    online: by((a) => ['online', 'campaign', 'portal'].includes(cameInOf(a).key)), phone: by((a) => cameInOf(a).group === 'phone'),
    sent: by((a) => cameInOf(a).group === 'referrals'), walkIns: walkIns.length };
}
