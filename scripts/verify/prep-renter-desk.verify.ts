// scripts/verify/prep-renter-desk.verify.ts — a renter's visit is the renter's to decide (api/prep-decide): the
// business's desk and managers are refused on it, whatever the action, and the renter still decides their own.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/prep-renter-desk.verify.ts
import Module from 'module';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let actor: any = null;
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/request-actor' || /\/src\/lib\/request-actor(\.ts)?$/.test(request)) return fake(request, { requestActor: async () => ({ ok: true, actor }) });
  return load.call(this, request, ...rest);
};
const req = (body: any) => ({ json: async () => body, headers: { get: () => 'Bearer test' }, nextUrl: { origin: 'https://app.test' } }) as any;

(async () => {
  const T = 'tenants/t1';
  await db.doc(T).set({ name: 'North Loft' });
  await db.doc(`${T}/staff/jo`).set({ name: 'Jo Park', role: 'staff' });
  await db.doc(`${T}/staff/r1`).set({ name: 'Rae Lin', role: 'renter' });
  await db.doc(`${T}/appointments/studio1`).set({ staffId: 'jo', clientName: 'Mia Chen', startTime: '2026-12-02T15:00:00.000Z', status: 'confirmed' });
  await db.doc(`${T}/appointments/rent1`).set({ staffId: 'r1', clientName: 'Eve Lang', startTime: '2026-12-02T15:00:00.000Z', status: 'confirmed' });
  await db.doc(`${T}/appointments/rent2`).set({ staffId: 'r1', isRenterBooking: true, clientName: 'Ama Boateng', startTime: '2026-12-02T16:00:00.000Z', status: 'confirmed' });
  const { POST } = await import('../../src/app/api/prep-decide/route');
  const call = async (who: any, appointmentId: string, action: string) => { actor = who; return (await POST(req({ tenantId: 't1', appointmentId, action }))) as any; };
  const manager = { staffId: 'm1', name: 'Lee Kim', role: 'manager', isManager: true, isOwner: false, caps: ['bookings.manage', 'bookings.all'] };
  const owner = { staffId: 'own', name: 'The owner', role: 'owner', isManager: true, isOwner: true, caps: [] };
  const renter = { staffId: 'r1', name: 'Rae Lin', role: 'renter', isManager: false, isOwner: false, caps: [] };

  console.log('A renter’s visit');
  let refused = true;
  for (const action of ['approve', 'keep', 'desk', 'move', 'cancel', 'desk_link', 'providers', 'move_provider', 'day_options', 'day_change']) {
    const r = await call(manager, 'rent1', action); if (r.status !== 403 || !/renter decides it/.test(r.body.error)) refused = false;
  }
  check('the business’s desk is refused on a renter’s visit, whatever the action', refused);
  check('so is the owner, and on a booking made through the renter’s own page', (await call(owner, 'rent1', 'cancel')).status === 403 && (await call(manager, 'rent2', 'move')).status === 403);
  const own = await call(renter, 'rent1', 'nothing');
  check('the renter still decides their own (it passes to the action)', own.status === 409 && own.body.error === 'Unknown action.');

  console.log('The business’s own visits');
  const mgr = await call(manager, 'studio1', 'nothing');
  check('the desk still decides the business’s own visits', mgr.status === 409 && mgr.body.error === 'Unknown action.');
  const other = await call(renter, 'studio1', 'cancel');
  check('a renter can’t decide the business’s visits', other.status === 403);

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
