// scripts/verify/booking-feed.verify.ts — EVERY BOOKING AS IT COMES IN (board TM-06, RX-01 S5 second part): lib/booking-feed's
// lines, the turns day that carries them (lib/turns-server), what each visit now records (who took it, for anyone, the
// referrer's name) and the feed's filters. Run: npx tsx --tsconfig tsconfig.json scripts/verify/booking-feed.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 12, h + 6, m)).toISOString();   // Saturday, Dec 12, in Chicago
(async () => {
  const BF = await import('../../src/lib/booking-feed'); const T = await import('../../src/lib/turns'); const S = await import('../../src/lib/turns-server');
  const rules = { ...T.DEFAULT_TURN_RULES, on: true };
  const names = { linh: 'Linh Tran', thu: 'Thu Le', vy: 'Vy Ngo', tam: 'Tâm Vo', jo: 'Jo Park' };
  const lines = BF.bookingLinesOf({ zone: 'America/Chicago', today: '2026-12-12', rules, names, made: [
      { id: 'b1', clientName: 'Ana Ruiz', serviceName: 'Gel fill', staffId: 'linh', askedForStaffId: 'linh', startTime: at(14, 30), createdAt: at(12, 46), source: 'booking-page', channel: 'instagram', totalPrice: 50 },
      { id: 'b2', clientName: 'Rae Morgan', serviceName: 'Acrylic set', staffId: 'thu', forAnyone: true, startTime: at(15), createdAt: at(12, 31), source: 'booking-page', referralId: 'r1', referrerName: 'Mia Lee', isNewClient: true, price: 65 },
      { id: 'b3', clientName: 'Rosa Lee', serviceName: 'Gel manicure', staffId: 'vy', forAnyone: true, startTime: at(13), createdAt: at(11, 44), source: 'front-desk', channel: 'phone', bookedBy: { id: 'jo', name: 'Jo Park' }, heardFrom: 'online-search', price: 55 },
      { id: 'b4', clientName: 'Hana Kim', serviceName: 'Gel fill', staffId: 'thu', askedForStaffId: 'thu', startTime: '2027-01-09T16:00:00.000Z', createdAt: at(11, 5), source: 'front-desk', bookedBy: { name: 'Jo Park' } },
      { id: 'b5', clientName: 'Renter Client', serviceName: 'Lashes', staffId: 'ren', startTime: at(16), createdAt: at(10), isRenterBooking: true },
      { id: 'b7', clientName: 'Lena Cho', serviceName: 'Pedicure', staffId: 'vy', startTime: at(17), createdAt: at(9, 30), source: 'client-portal', replacesAppointmentId: 'old1' },
      { id: 'b6', clientName: 'Walk In', staffId: 'vy', startTime: at(12), createdAt: at(12), isWalkIn: true, source: 'walk-in' }],
    cancelled: [{ id: 'c1', clientName: 'Nina Diaz', serviceName: 'Gel manicure', staffId: 'tam', status: 'cancelled', startTime: at(14), cancelledAt: at(10, 52), cancellationAudit: { actorType: 'client' }, cancellationFeeCharged: 25 },
      { id: 'c2', clientName: 'Moved Along', status: 'cancelled', startTime: at(14), cancelledAt: at(10, 40), cancellationReason: 'rescheduled' }],
    joined: [{ id: 'w1', customerName: 'Mai Tran', serviceName: 'Gel pedicure', checkInTime: at(12, 58), source: 'kiosk' }] });
  const tx = lines.map((l) => l.text); const byId = (id: string) => lines.find((l) => l.id === id)!;
  console.log('The day’s bookings, in one sentence each');
  check('online from Instagram, asked for by name: no turn, by her rule', tx.includes('Ana R. booked a gel fill for 2:30 PM online, from your Instagram link. Asked for Linh, so no turn.') && byId('bb1').chips![0] === 'Instagram' && byId('bb1').cents === 5000, tx);
  check('a friend’s referral by the friend’s name, anyone and next by turns, a first visit', tx.includes('Rae M. booked an acrylic set for 3:00 PM, through Mia L.’s referral. Anyone: Thu, next by turns. First visit.') && byId('bb2').chips![0] === 'Referral');
  check('by phone, who took it, and how they heard', tx.includes('Rosa L. booked a gel manicure for 1:00 PM by phone. Anyone: Vy, next by turns. Taken by Jo. Heard about us online.') && byId('bb3').chips![0] === 'Phone call');
  check('a booking made today for another day says the day, and doesn’t open today’s turn', tx.some((t) => /^Hana K\. booked a gel fill for Sat, Jan 9 at 10:00 AM with the team\. Asked for Thu, so no turn\. Taken by Jo\.$/.test(t)) && !byId('bb4').cellId && byId('bb1').cellId === 'b1', tx);
  check('a visit moved to another time says so, not a new booking', tx.includes('Lena C. moved their pedicure to 5:00 PM. With Vy.') && byId('bb7').chips![0] === 'Moved', tx);
  check('a renter’s client and a walk-in’s visit aren’t bookings here (a walk-in joins the line instead)', !lines.some((l) => l.id === 'bb5' || l.id === 'bb6'));
  check('cancellations, online, and not a move to another time', tx.includes('Nina D. canceled their 2:00 PM gel manicure with Tâm online.') && !tx.some((t) => /fee/i.test(t)) && !lines.some((l) => l.id === 'xc2') && byId('xc1').kind === 'cancel');
  check('joining the line at the kiosk', tx.includes('Mai T. joined the line at the kiosk for a gel pedicure.') && byId('ww1').kind === 'walkin' && byId('ww1').chips![0] === 'Kiosk');
  check('no answers, no prices in the words', !tx.some((t) => /\$|answer/i.test(t)));

  console.log('On the turns day');
  const db = makeDb();
  await db.doc('tenants/t1').set({ userId: 'own', timezone: 'America/Chicago', turns: { on: true } });
  for (const [id, name] of Object.entries({ linh: 'Linh Tran', vy: 'Vy Ngo' })) await db.doc(`tenants/t1/staff/${id}`).set({ name, role: 'staff', availability: { week: { saturday: { enabled: true, start: '09:00', end: '18:00' } } } });
  await db.doc('tenants/t1/services/gel').set({ name: 'Gel manicure', price: 45 });
  await db.doc('tenants/t1/appointments/v1').set({ id: 'v1', staffId: 'vy', serviceId: 'gel', serviceName: 'Gel manicure', clientName: 'Rosa Lee', status: 'confirmed', forAnyone: true, startTime: at(13), createdAt: at(11, 44), source: 'front-desk', channel: 'phone', price: 45 });
  await db.doc('tenants/t1/appointments/v2').set({ id: 'v2', staffId: 'linh', serviceId: 'gel', serviceName: 'Gel manicure', clientName: 'Ana Ruiz', status: 'confirmed', startTime: '2026-12-19T16:00:00.000Z', createdAt: at(10), source: 'booking-page', price: 45 });
  await db.doc('tenants/t1/appointments/v3').set({ id: 'v3', staffId: 'linh', serviceId: 'gel', clientName: 'Later Today', status: 'confirmed', startTime: at(16), createdAt: at(12, 30), source: 'booking-page', price: 45 });
  const NOW = new Date(at(12, 20));
  const owner = { staffId: 'own', name: 'Rae Morgan', role: 'owner', isManager: true };
  const desk = { staffId: 'fd', name: 'Ana', role: 'front_desk', isManager: false, caps: ['bookings.all'] };
  const d1: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW); const d2: any = await S.readTurnDay(db, 't1', '2026-12-12', desk, NOW);
  const ln = (d: any, id: string) => (d.activity || []).find((l: any) => l.id === id);
  check('the day carries the bookings made today, for today or later, newest first among the rest', d1.ok && ln(d1, 'bv1')?.kind === 'booking' && ln(d1, 'bv2')?.text.includes('for Sat, Dec 19') && d1.activity.findIndex((l: any) => l.id === 'bv1') < d1.activity.findIndex((l: any) => l.id === 'bv2'), d1.activity);
  check('…but not one made after now (the clock the screen was given)', !ln(d1, 'bv3'));
  check('what a booking is worth shows only to those who see money', ln(d1, 'bv1')?.cents === 4500 && d2.ok && ln(d2, 'bv1') && ln(d2, 'bv1').cents === undefined, { owner: ln(d1, 'bv1'), desk: ln(d2, 'bv1') });
  check('each held booking’s cell says how it came in', d1.rows.find((r: any) => r.staffId === 'vy')?.cells.find((c: any) => c.id === 'v1')?.tag === 'Phone call');

  console.log('On the team’s phones');
  await db.doc('tenants/t1').set({ modules: { kiosk: true } }, { merge: true });
  await db.doc('tenants/t1/appointments/v4').set({ id: 'v4', staffId: 'vy', serviceId: 'gel', serviceName: 'Gel manicure', clientName: 'Hana Kim', status: 'completed', revenue: 45, startTime: at(10), createdAt: at(8), source: 'booking-page' });
  await db.doc('tenants/t1/staff/ren').set({ name: 'Renter Rosa', role: 'renter', isRenter: true });
  // (Walk-ins given at the desk, under the name the desk typed, which needn't match any client record.)
  await db.doc('tenants/t1/private/turns_2026-12-12').set({ day: '2026-12-12', events: [
    { id: 'g1', type: 'given', at: at(11, 50), staffId: 'vy', by: 'Jo Park', byId: 'jo', guest: 'Maria Lopez', service: 'Gel manicure' },
    { id: 'g2', type: 'given', at: at(11, 55), staffId: 'linh', by: 'Jo Park', byId: 'jo', guest: 'Sam Quinn', service: 'Gel manicure' }] }, { merge: true });
  await db.doc('tenants/t1/staff/emr').set({ name: 'Kim Vo', role: 'staff', employmentModel: 'renter' });
  const vy = { staffId: 'vy', name: 'Vy Ngo', role: 'staff', isManager: false, caps: [] as string[] };
  const fd: any = await S.readTurnFeed(db, 't1', vy, NOW); const fdesk: any = await S.readTurnFeed(db, 't1', desk, NOW);
  const fl = (d: any, id: string) => (d.activity || []).find((l: any) => l.id === id);
  const words = (d: any) => d.activity.map((l: any) => `${l.text} ${l.head || ''} ${l.sub || ''}`).join(' | ');
  check('anyone on the team sees the day as it happens, with who’s next and which lines are theirs', fd.ok && fd.on && fd.me === 'vy' && typeof fd.next === 'string' && fl(fd, 'bv1')?.staffId === 'vy' && fl(fd, 'g1')?.staffId === 'vy', fd);
  check('…someone who sees only their own clients gets only their own visits’ lines, and no Everyone', fd.everyone === false && !fl(fd, 'bv2') && !fl(fd, 'g2') && fd.activity.every((l: any) => l.staffId === 'vy' || !['turn', 'given', 'skip', 'booking', 'cancel', 'walkin'].includes(l.kind)), fd.activity.map((l: any) => l.id));
  check('…the desk and managers see everyone’s, and choose', fdesk.ok && fdesk.everyone === true && !!fl(fdesk, 'bv2') && !!fl(fdesk, 'g2'));
  check('…clients by first name and an initial, written that way in every line, even a walk-in’s name the desk typed', ![fd, fdesk].some((d) => /Rosa Lee|Ana Ruiz|Maria Lopez|Sam Quinn/.test(words(d))) && /Maria L\./.test(words(fd)) && /Sam Q\./.test(words(fdesk)) && /Rosa L\./.test(words(fd)), words(fdesk));
  check('…and no worth without money', [fd, fdesk].every((d) => d.activity.every((l: any) => l.cents === undefined)));
  check('…never for a renter, however the record marks them', !((await S.readTurnFeed(db, 't1', { staffId: 'ren', name: 'Renter Rosa', role: 'renter', isManager: false }, NOW)) as any).ok
    && !((await S.readTurnFeed(db, 't1', { staffId: 'emr', name: 'Kim Vo', role: 'staff', isManager: false }, NOW)) as any).ok);
  const card = src('src/components/staff-portal/TurnsFeedCard.tsx'); const portal = src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  check('the staff app: Turns, live on Today; the desk and managers choose theirs (Mine) or everyone’s', /\{turnsOn && !isRenter && <TurnsFeedCard tenantId=\{tenantId\} \/>\}/.test(portal) && /\{d\.everyone && <div[^>]*role="radiogroup"/.test(card) && /\[\['Mine', true\], \['Everyone', false\]\]/.test(card)
    && /\.filter\(\(l: any\) => !d\.everyone \|\| !mine \|\| l\.staffId === d\.me\)/.test(card) && /action: 'feed'/.test(card) && /action === 'feed' \? await readTurnFeed\(db, tenantId, v\)/.test(src('src/app/api/turns/route.ts')));

  console.log('What each visit records, and the feed');
  const book = src('src/app/api/appointments/book/route.ts'); const ref = src('src/lib/referrals-server.ts'); const sheet = src('src/components/turns/TurnSheet.tsx'); const srv = src('src/lib/turns-server.ts');
  check('for anyone, and who on the team took it (only from the team’s own booking)', /\.\.\.\(requestedStaffId === 'any' \? \{ forAnyone: true \} : \{\}\),/.test(book) && /\.\.\.\(staffSet && \(body as any\)\.__staffActor \? \{ bookedBy: \{ id: /.test(book));
  check('the friend’s name on the visit', /referrerName: String\(referrer\.name \|\| referrer\.firstName \|\| ''\)\.slice\(0, 60\) \|\| null/.test(ref));
  check('the desk’s rail never shows what a booking is worth', /\{d\.money && l\.cents && !bare \? <span/.test(sheet));
  check('a closed day keeps its activity, and bookings still come in', /activity: \(c \? keptWithBookings\(c\.activity, t\.activity\) : t\.activity\)/.test(srv));
  check('their first visit is kept on the visit when it’s known', /\.\.\.\(beenIn === false \? \{ isNewClient: true \} : \{\}\),/.test(book));
  check('the feed: Bookings, Walk-ins and Cancellations beside Turns; worth only with money', /\['bookings', 'Bookings', \(k\) => k === 'booking'\]/.test(sheet) && /\['walkins', 'Walk-ins', \(k\) => k === 'walkin'\]/.test(sheet) && /\['cancels', 'Cancellations', \(k\) => k === 'cancel'\]/.test(sheet)
    && /\{d\.money && l\.cents && !bare \? <span/.test(sheet) && /\(money \|\| !l\.cents \? l : \{ \.\.\.l, cents: undefined \}\)/.test(srv));
  check('the cell’s line says how it came in', /\{c\.addOn \? 'add-on' : c\.tag \|\| SOURCE\[c\.source\]\}/.test(sheet));
  const house = (x: string) => !/uppercase|font-black|\{\/\*| · | — |\bmin\b|✓|[Ss]alon|[Ss]tylist|[Bb]ooth|[Cc]hair|[Ss]tudio/.test(x.replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '').replace(/min-h-|min-w-|Math\.min/g, ''));
  check('house rules in the feed’s words, and on the phone', house(src('src/lib/booking-feed.ts')) && house(src('src/components/staff-portal/TurnsFeedCard.tsx')));
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})();
