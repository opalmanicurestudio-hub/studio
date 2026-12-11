// scripts/verify/booking-stats.verify.ts — WHERE BOOKINGS COME FROM, AT A GLANCE (board TM-06, RX-01 S5 third part):
// lib/booking-stats and its server half, the Reports card, and Today so far on the Today page.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/booking-stats.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');
const at = (d: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, 7 + d, h + 6, m)).toISOString();   // Mon Dec 7 + d, in Chicago
(async () => {
  const BS = await import('../../src/lib/booking-stats'); const BSS = await import('../../src/lib/booking-stats-server');
  const V = (id: string, x: any) => ({ id, serviceId: 'gel', status: 'confirmed', startTime: at(2, 14), createdAt: at(0, 10), staffId: 'linh', ...x });
  const visits = [
    V('a', { source: 'booking-page', channel: 'instagram', isNewClient: true, totalPrice: 50 }),
    V('b', { source: 'booking-page', channel: 'instagram', askedForStaffId: 'linh', startTime: at(0, 15), createdAt: at(0, 9), price: 45 }),
    V('c', { source: 'front-desk', channel: 'phone', heardFrom: 'online-search', staffId: 'vy', startTime: at(1, 13), createdAt: at(0, 11), price: 55 }),
    V('d', { source: 'ai_receptionist', staffId: 'kim', heardFrom: 'online-search', price: 40 }),
    V('e', { isWalkIn: true, source: 'walk-in', staffId: 'vy', status: 'completed', revenue: 30, createdAt: at(1, 12), startTime: at(1, 12) }),
    V('f', { source: 'booking-page', referralId: 'r1', referrerName: 'Mia Lee', isNewClient: true, staffId: 'thu', price: 65 }),
    V('g', { source: 'booking-page', referralId: 'r2', referrerName: 'Mia Lee', staffId: 'thu', price: 65 }),
    V('h', { source: 'booking-page', status: 'cancelled', price: 99 }),
    V('i', { isRenterBooking: true, price: 80 }),
  ];
  const callbacks = [{ id: 'cb1', status: 'pending' }, { id: 'cb2', status: 'resolved', outcome: 'booked' }, { id: 'cb3', autoSaved: true, status: 'resolved', outcome: 'other' }];
  const st = BS.bookingStatsOf({ visits, callbacks, names: { linh: 'Linh Tran', vy: 'Vy Ngo', kim: 'Kim Vo', thu: 'Thu Le' }, prices: { gel: 45 }, zone: 'America/Chicago' });
  console.log('At a glance');
  check('visits booked or walked in, first visits, booked for the same day, how far ahead, asked for by name (cancelled and renters’ left out)',
    st.glance.visits === 7 && st.glance.firstVisits === 2 && st.glance.booked === 6 && st.glance.sameDay === 1 && st.glance.askedFor === 1 && st.glance.aheadDays !== null && st.glance.aheadDays > 1.5 && st.glance.aheadDays < 2.5, st.glance);
  check('each way in, most first (then by worth), with what they’re worth', st.ways[0].tag === 'Referral' && st.ways[0].n === 2 && st.ways[1].tag === 'Instagram' && st.ways[1].cents === 9500 && st.ways.find((w) => w.tag === 'Walk-in')?.cents === 3000
    && st.ways.find((w) => w.tag === 'Phone assistant')?.n === 1 && st.ways.find((w) => w.tag === 'Phone call')?.n === 1, st.ways);
  check('each provider’s visits by how they came in: online, asked for, desk and phone, walk-in', JSON.stringify(st.providers.find((p) => p.staffId === 'linh')) === JSON.stringify({ staffId: 'linh', name: 'Linh', online: 1, asked: 1, deskPhone: 0, walkIn: 0 })
    && st.providers.find((p) => p.staffId === 'vy')?.deskPhone === 1 && st.providers.find((p) => p.staffId === 'vy')?.walkIn === 1 && st.providers.find((p) => p.staffId === 'kim')?.deskPhone === 1, st.providers);
  check('who sends friends, by first name and an initial', st.friends.length === 1 && st.friends[0].name === 'Mia L.' && st.friends[0].n === 2 && st.friends[0].cents === 13000);
  check('phone calls: booked by phone (the assistant too), saved as call-backs, booked later, and how they heard', st.calls.booked === 2 && st.calls.byAssistant === 1 && st.calls.saved === 2 && st.calls.bookedLater === 1 && st.calls.heard?.label === 'Online search' && st.calls.heard?.n === 2, st.calls);

  console.log('On the server');
  const db = makeDb(); const P = 'tenants/t1';
  await db.doc(P).set({ name: 'Juniper Nails', timezone: 'America/Chicago', turns: { on: true } });
  await db.doc(`${P}/staff/vy`).set({ name: 'Vy Ngo' }); await db.doc(`${P}/services/gel`).set({ name: 'Gel manicure', price: 45 });
  for (const v of visits) await db.doc(`${P}/appointments/${v.id}`).set({ ...v, clientName: 'Rosa Lee', serviceName: 'Gel manicure' });
  for (const c of callbacks) await db.doc(`${P}/callBackDrafts/${c.id}`).set({ ...c, createdAt: at(1, 10) });
  const s1: any = await BSS.bookingSources(db, 't1', at(0, -6), at(7, -6));
  check('a period’s visits and the call-backs saved in it', s1.ok && s1.glance.visits === 7 && s1.calls.saved === 2 && !((await BSS.bookingSources(db, 't1', at(1, 0), at(0, 0))) as any).ok, s1.glance);
  // First visits from the visits themselves: Kim's first ever, Rosa's second (her first was last month), Bea's second this week.
  const dbF = makeDb(); const F = 'tenants/t2'; await dbF.doc(F).set({ timezone: 'America/Chicago' });
  for (const [id, cid, st, d] of [['k1', 'kim', 'confirmed', 2], ['k2', 'kim', 'confirmed', 2], ['r0', 'rosa', 'completed', -30], ['r1', 'rosa', 'confirmed', 2], ['b1', 'bea', 'confirmed', 1], ['b2', 'bea', 'confirmed', 3], ['n0', 'nia', 'cancelled', -10], ['n1', 'nia', 'confirmed', 2]] as const)
    await dbF.doc(`${F}/appointments/${id}`).set({ id, clientId: cid, status: st, startTime: at(d, 10), createdAt: at(-40, 10), serviceId: 'gel', ...(id === 'b1' ? { referralId: 'rx' } : {}) });
  await dbF.doc(`${F}/referrals/rx`).set({ referrerName: 'Hana Kim' });
  const sf: any = await BSS.bookingSources(dbF, 't2', at(0, -6), at(7, -6));
  check('first visits are worked out from each client’s own visits (a cancelled earlier one doesn’t count; two at the same time count once), and a friend’s name from the referral record', sf.glance.firstVisits === 3 && sf.friends[0]?.name === 'Hana K.', { g: sf.glance, f: sf.friends });
  const sNo: any = await BSS.bookingSources(db, 't1', at(0, -6), at(7, -6), false);
  check('without money: the same counts, nothing about worth', sNo.ok && sNo.glance.visits === 7 && sNo.ways.every((w: any) => w.cents === 0) && sNo.friends.every((f: any) => f.cents === 0) && sNo.money === false);
  await db.doc(`${P}/walkIns/w1`).set({ customerName: 'Mai Tran', checkInTime: at(1, 11) });
  const td: any = await BSS.bookingsToday(db, 't1', new Date(at(1, 16)));
  check('today so far, before anything was booked today: none, a walk-in, and no latest line', td.ok && td.bookings === 0 && td.walkIns === 1 && td.latest === null, td);
  await db.doc(`${P}/appointments/t1`).set({ id: 't1', serviceId: 'gel', serviceName: 'Gel manicure', clientName: 'Ana Ruiz', status: 'confirmed', staffId: 'vy', forAnyone: true, startTime: at(3, 10), createdAt: at(1, 15, 30), source: 'booking-page', channel: 'instagram', price: 45 });
  await db.doc(`${P}/appointments/t2`).set({ id: 't2', serviceId: 'gel', clientName: 'Rosa Lee', status: 'confirmed', staffId: 'vy', startTime: at(1, 17), createdAt: at(1, 9), source: 'front-desk', channel: 'phone', price: 55 });
  const td2: any = await BSS.bookingsToday(db, 't1', new Date(at(1, 16)));
  check('…counted from today’s start in the business’s time zone, up to now', td2.ok && td2.bookings === 2 && td2.cents === 10000 && td2.online === 1 && td2.phone === 1 && td2.walkIns === 1 && /^Ana R\. booked a gel manicure for Thu, Dec 10 at 10:00 AM online, from your Instagram link\./.test(td2.latest?.text || ''), td2);

  console.log('Reports, Today and the route');
  const route = src('src/app/api/reports/sources/route.ts'); const rep = src('src/app/(app)/reports/page.tsx'); const dash = src('src/app/(app)/dashboard/page.tsx');
  const card = src('src/components/reports/BookingSources.tsx'); const today = src('src/components/today/BookingsToday.tsx');
  check('the counts for anyone on the team (never renters); worth and Today so far only with money', /const money = w\.actor\.isOwner \|\| \(w\.actor\.caps \|\| \[\]\)\.includes\('money\.view'\) \|\| canSeeFinancials\(tenant, w\.actor\.role\);/.test(route)
    && /me\.isRenter === true \|\| me\.employmentModel === 'renter' \|\| w\.actor\.role === 'renter'/.test(route) && /if \(b\.today === true && !money\) return j\(/.test(route) && /bookingSources\(db, tenantId, String\(b\.from \|\| ''\), String\(b\.to \|\| ''\), money\)/.test(route));
  check('Reports: at a glance, ways in or by provider, who sends friends, phone calls', /<BookingSources tenantId=\{selectedTenant\?\.id \|\| ''\} from=\{effectiveFrom\} to=\{effectiveTo\} showWorth=\{seesMoney\} \/>/.test(rep)
    && /\[\['ways', 'Ways in'\], \['providers', 'By provider'\]\]/.test(card) && /'Online', 'Asked for', 'Desk and phone', 'Walk-in'/.test(card) && /Who sends friends/.test(card) && /Call-backs booked later/.test(card));
  check('Today: Bookings today, a part of its own for those who see the numbers, that can be moved or hidden', /\.\.\.\(showMoney && tid \? \['bookings'\] as PartId\[\] : \[\]\)/.test(dash) && /bookings: showMoney && tid \? <BookingsToday key="bookings"/.test(dash)
    && (await import('../../src/lib/today-arrange')).PARTS.some((p: any) => p.id === 'bookings' && p.group === 'side' && p.name === 'Bookings today'));
  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b|✓|hsl\(var\(--card\)\)|hsl\(var\(--muted\)\)|[Ss]alon|[Ss]tylist|[Bb]ooth|[Cc]hair|[Ss]tudio/.test(x.replace(/^\s*\/\/.*$/gm, '').replace(/min-h-|min-w-|Math\.min/g, ''));
  check('house rules on the new screens', house(card) && house(today) && house(src('src/lib/booking-stats.ts')));
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})();
