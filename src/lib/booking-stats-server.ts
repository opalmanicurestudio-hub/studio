// src/lib/booking-stats-server.ts — WHERE BOOKINGS COME FROM, the server half (lib/booking-stats has the rules; board
// TM-06, RX-01 S5). Reads a period's visits and the call-backs saved in it for Reports, and today's bookings so far for
// the Today page (/api/reports/sources, for those who can see the business's numbers).
import { bookingStatsOf, todaySoFar } from '@/lib/booking-stats';
import { bookingLinesOf } from '@/lib/booking-feed';
import { rulesOf } from '@/lib/turns';
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { zonedInstant } from '@/lib/event-schedule';

const T = (t: string) => `tenants/${t}`;
const rows = (s: any) => (s?.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const safe = async (p: Promise<any>) => { try { return rows(await p); } catch (e) { console.error('[booking-stats]', e); return []; } };

async function basics(db: any, t: string) {
  const [tenant, staff, services] = await Promise.all([db.doc(T(t)).get().then((s: any) => s.data() || {}), safe(db.collection(`${T(t)}/staff`).get()), safe(db.collection(`${T(t)}/services`).get())]);
  return { tenant, names: Object.fromEntries(staff.map((s: any) => [String(s.id), String(s.name || 'Team member')])) as Record<string, string>,
    prices: Object.fromEntries(services.map((s: any) => [String(s.id), Number(s.price) || 0])) as Record<string, number> };
}

export async function bookingSources(db: any, t: string, fromIso: string, toIso: string, money = true) {
  const from = Date.parse(fromIso), to = Date.parse(toIso);
  if (!from || !to || to <= from || to - from > 400 * 864e5) return { ok: false as const, error: 'Pick a period of up to a year.' };
  const f = new Date(from).toISOString(), e = new Date(to).toISOString();
  const [{ tenant, names, prices }, visits, callbacks] = await Promise.all([basics(db, t),
    safe(db.collection(`${T(t)}/appointments`).where('startTime', '>=', f).where('startTime', '<', e).get()),
    safe(db.collection(`${T(t)}/callBackDrafts`).where('createdAt', '>=', f).where('createdAt', '<', e).get())]);
  // First visits: a client with no finished visit before this one (whatever their record says), read for the period's clients.
  const ids = [...new Set<string>(visits.filter((a: any) => a.clientId && !a.isRenterBooking).map((a: any) => String(a.clientId)))];
  const theirs: any[] = []; for (let i = 0; i < ids.length; i += 30) theirs.push(...(await safe(db.collection(`${T(t)}/appointments`).where('clientId', 'in', ids.slice(i, i + 30)).get())));
  // (An earlier visit that happened or is still on counts; one cancelled, let go or missed doesn't.)
  const NOT = ['cancelled', 'canceled', 'declined', 'provider_declined', 'rejected', 'expired', 'released', 'no_show', 'no-show', 'noshow']; const firstIds = new Set<string>();
  for (const a of visits) { if (!a.clientId) continue; const start = String(a.startTime || '');
    if (!theirs.some((b: any) => String(b.clientId) === String(a.clientId) && b.id !== a.id && !b.isRenterBooking && !NOT.includes(String(b.status || '')) && (String(b.startTime || '') < start || (String(b.startTime || '') === start && String(b.id) < String(a.id))))) firstIds.add(String(a.id)); }   // (two at the same time: the first counts)
  // Who sent each referral, for visits booked before the name was kept on the visit.
  const refIds = [...new Set<string>(visits.filter((a: any) => a.referralId && !a.referrerName).map((a: any) => String(a.referralId)))].slice(0, 200);
  const referrers: Record<string, string> = {};
  for (const id of refIds) { const r: any = (await db.doc(`${T(t)}/referrals/${id.replace(/[^A-Za-z0-9_-]/g, '') || 'none'}`).get().catch(() => null))?.data(); if (r?.referrerName) referrers[id] = String(r.referrerName); }
  const st = bookingStatsOf({ visits, callbacks, names, prices, zone: tenantTimeZone(tenant), firstIds, referrers });
  // (Without money: the counts, never what they were worth.)
  const out = money ? st : { ...st, ways: st.ways.map((w) => ({ ...w, cents: 0 })), friends: st.friends.map((f) => ({ ...f, cents: 0 })) };
  return { ok: true as const, from: f, to: e, money, ...out };
}

/** Today so far: bookings made today (for any day), people who walked in, and the latest booking in words. Reads only the
 *  team members and services today's bookings name (it's asked again every minute while the Today page is open). */
export async function bookingsToday(db: any, t: string, now = new Date()) {
  const tenant: any = ((await db.doc(T(t)).get()).data() as any) || {}; const zone = tenantTimeZone(tenant); const today = ymdIn(now, zone);
  const [y, m, d] = today.split('-').map(Number); const start = zonedInstant(y, m, d, 0, 0, zone); if (!start) return { ok: false as const, error: 'Which day?' };
  const f = start.toISOString(), e = now.toISOString();
  const [made, walkIns] = await Promise.all([safe(db.collection(`${T(t)}/appointments`).where('createdAt', '>=', f).where('createdAt', '<=', e).get()),
    safe(db.collection(`${T(t)}/walkIns`).where('checkInTime', '>=', f).where('checkInTime', '<=', e).get())]);
  const pick = async (col: string, list: string[]) => Object.fromEntries((await Promise.all([...new Set(list)].slice(0, 60).map((id) => db.doc(`${T(t)}/${col}/${id.replace(/[^A-Za-z0-9_-]/g, '') || 'none'}`).get().catch(() => null))))
    .filter((s: any) => s?.exists).map((s: any) => [s.id, s.data() || {}]));
  const staff = await pick('staff', made.map((a: any) => String(a.staffId || '')).filter(Boolean)); const svcs = await pick('services', made.map((a: any) => String(a.serviceId || '')).filter(Boolean));
  const names: Record<string, string> = Object.fromEntries(Object.entries(staff).map(([id, s]: any) => [id, String(s.name || 'Team member')]));
  const prices: Record<string, number> = Object.fromEntries(Object.entries(svcs).map(([id, s]: any) => [id, Number(s.price) || 0]));
  const lines = bookingLinesOf({ made, cancelled: [], joined: [], names, zone, today, rules: rulesOf(tenant.turns) }).sort((a, b) => b.at.localeCompare(a.at));
  return { ok: true as const, ...todaySoFar(made, walkIns, prices), latest: lines[0] ? { text: lines[0].text, at: lines[0].at } : null };
}
