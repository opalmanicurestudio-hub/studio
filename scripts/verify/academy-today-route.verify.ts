// scripts/verify/academy-today-route.verify.ts — api/academy/school 'today' (Today's Academy cards) and 'home' (the
// Academy home) work out the same counts once (schoolNeeds); 'today' adds a signature of what each holds and is kept
// five minutes on the server; instructors never get admissions, board forms or tuition.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/academy-today-route.verify.ts
import Module from 'module';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let actor: any = { uid: 'u1', name: 'Lee Kim', role: 'manager', isManager: true, isTenantOwner: false };
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/staff-auth' || /\/src\/lib\/staff-auth(\.ts)?$/.test(request)) return fake(request, { verifyStaffActor: async () => ({ ok: true, actor, tenant: {} }) });
  return load.call(this, request, ...rest);
};
const req = (body: any) => ({ json: async () => body, headers: { get: () => 'Bearer test' }, nextUrl: { origin: 'https://app.test' } }) as any;

(async () => {
  const T = 'tenants/t1'; const today = new Date().toISOString().slice(0, 10); const at = (h: number) => new Date(`${today}T${String(h).padStart(2, '0')}:00:00`).toISOString();
  await db.doc(T).set({ name: 'North Loft', academy: { mode: 'school' } });
  await db.doc(`${T}/staff/s1`).set({ name: 'Maya', isStudent: true });
  await db.doc(`${T}/appointments/a1`).set({ staffId: 's1', startTime: at(10), status: 'ready_for_checkout' });
  await db.doc(`${T}/appointments/a2`).set({ staffId: 's1', startTime: at(11), status: 'confirmed', clinicCheckoff: { signedOff: true } });
  await db.doc(`${T}/attendance/p1`).set({ status: 'flagged', studentId: 'x', clockInAt: at(8) });
  await db.doc(`${T}/attendance/p2`).set({ status: 'open', studentId: 'y', clockInAt: at(8) });
  await db.doc(`${T}/programEnrollments/e1`).set({ status: 'active', risk: { level: 'high' } });
  await db.doc(`${T}/admissions/ad1`).set({ stage: 'inquiry' });
  await db.doc(`${T}/tuitionPlans/tp1`).set({ status: 'past_due' });
  const { POST } = await import('../../src/app/api/academy/school/route');
  const call = async (body: any) => (await POST(req({ tenantId: 't1', ...body }))) as any;

  console.log('Today’s Academy counts');
  const t1 = (await call({ action: 'today' })).body;
  check('the counts Today shows, with a signature for each', t1.ok && t1.mode === 'school' && t1.school.checkoffsToday === 1 && t1.school.attendanceToFix === 1 && t1.school.atRisk === 1 && t1.school.newInquiries === 1 && t1.school.tuitionLate === 1 && !!t1.sig.checkoffsToday && !!t1.sig.tuitionLate && t1.sig.unread === '');
  const home = (await call({ action: 'home' })).body;
  check('the Academy home says the same', home.ok && home.school.checkoffsToday === 1 && home.school.attendanceToFix === 1 && home.school.onFloor === 1 && home.school.atRisk === 1 && home.school.newInquiries === 1 && home.school.isLead === true);
  await db.doc(`${T}/attendance/p3`).set({ status: 'pending', studentId: 'z', clockInAt: at(9) });
  const t2 = (await call({ action: 'today' })).body;
  check('kept five minutes on the server, so open devices don’t each read it all again', t2.school.attendanceToFix === 1 && t2.sig.attendanceToFix === t1.sig.attendanceToFix);
  const kept: any = (await db.doc(`${T}/private/academyToday`).get()).data();
  await db.doc(`${T}/private/academyToday`).set({ lead: { ...kept.lead, at: new Date(Date.now() - 6 * 60000).toISOString() } }, { merge: true });
  const t3 = (await call({ action: 'today' })).body;
  check('…then worked out again, with a new signature for what changed', t3.school.attendanceToFix === 2 && t3.sig.attendanceToFix !== t1.sig.attendanceToFix && t3.sig.checkoffsToday === t1.sig.checkoffsToday);

  console.log('Instructors');
  actor = { uid: 'u2', name: 'Ana', role: 'instructor', isManager: false, isTenantOwner: false };
  const i1 = (await call({ action: 'today' })).body;
  check('an instructor gets the floor’s counts, never admissions, board forms or tuition', i1.ok && i1.school.isLead === false && i1.school.checkoffsToday === 1 && !i1.school.newInquiries && i1.school.tuitionLate === null && i1.school.formsDue === null);
  actor = { uid: 'u3', name: 'Jo', role: 'staff', isManager: false, isTenantOwner: false };
  check('anyone else is turned away', (await call({ action: 'today' })).status === 403);

  console.log('Outside a licensed school');
  actor = { uid: 'u1', name: 'Lee Kim', role: 'manager', isManager: true, isTenantOwner: false };
  await db.doc(T).set({ academy: { mode: 'courses' } }, { merge: true });
  const c1 = (await call({ action: 'today' })).body;
  check('nothing to show, and nothing read', c1.ok && c1.school === null);

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
