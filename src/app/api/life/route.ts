// src/app/api/life/route.ts — FAMILY CALENDARS (canvas PL-09), for the person signed in with their own account.
//   { tenantId, action: 'calendar.preview', url }                 what a link has, keeping nothing
//   { tenantId, action: 'calendar.add', name, personId, kind, hold, treat?, driveThere, driveBack, url }   treat: hold | soft | mine
//   { tenantId, action: 'calendar.update', calendarId, name?, personId?, kind?, hold?, driveThere?, driveBack? }
//   { tenantId, action: 'calendar.remove', calendarId }
//   { tenantId, action: 'calendar.refresh', calendarId? }       one calendar, or all of yours
//   { tenantId, action: 'person.save', id?, name, tone }
//   { tenantId, action: 'person.remove', id }
//   { tenantId, action: 'reminders.save', morningAt?, eveningAt?, leaveBefore?, changes? }
//   { tenantId, action: 'devices.list', token? }  |  'device.on', token, label  |  'device.off', id
//   { tenantId, action: 'spend.add', amount, category, personId, note?, date?, planId?, business? }  |  'spend.update', id, …  |  'spend.remove', id
//   { tenantId, action: 'budgets.save', categories?, alerts? }
//   { tenantId, action: 'bill.pay', id, due, method? }           one of your personal bills (lib/life-bills), for the due day you saw
//   { tenantId, action: 'household.save', bills }                your household bills, changed (lib/household-bills; the owner's own)
// The staff portal's shared sign-in can't keep family plans: they're kept under the person's own account.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb, getAdminAuth } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { limitByKey } from '@/lib/rate-limit';
import { addSpend, updateSpend, removeSpend, saveBudgets } from '@/lib/life-spend';
import { payLifeBill } from '@/lib/bills-join';
import { saveHouseholdBills } from '@/lib/household-bills';
import { previewCalendar, addCalendar, updateCalendar, removeCalendar, refreshCalendar, refreshMine, savePerson, removePerson, saveReminders, deviceOn, deviceOff, listDevices } from '@/lib/life-server';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb();
  const who = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
  if (who.actor.portal) return NextResponse.json({ ok: false, error: 'Family calendars need your own sign-in, not the shared team sign-in.' }, { status: 403 });
  let uid = '';
  try { uid = (await getAdminAuth().verifyIdToken(String(req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim())).uid; } catch { return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 }); }
  const action = String(b.action || '');
  // Reading a pasted link is the one thing here that reaches outside: a few an hour is plenty for a person.
  if (action === 'calendar.preview' || action === 'calendar.add' || action === 'calendar.refresh') {
    const limited = await limitByKey('life_read', uid, action === 'calendar.refresh' ? 60 : 30, 'That’s a lot of calendar reads. Try again in a little while.');
    if (limited) return limited;
  }
  const id = (v: unknown) => { const s = String(v || ''); return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : ''; };
  const r = action === 'calendar.preview' ? await previewCalendar(db, tenantId, who.actor, String(b.url || '').slice(0, 2000))
    : action === 'calendar.add' ? await addCalendar(db, uid, tenantId, who.actor, { name: b.name, personId: b.personId, kind: b.kind, hold: b.hold !== false, ...(b.treat !== undefined ? { treat: String(b.treat) } : {}), driveThere: b.driveThere, driveBack: b.driveBack, bring: b.bring, url: String(b.url || '').slice(0, 2000) })
    : action === 'calendar.update' ? await updateCalendar(db, uid, who.actor, id(b.calendarId), { ...(b.name !== undefined ? { name: b.name } : {}), ...(b.personId !== undefined ? { personId: b.personId } : {}), ...(b.kind !== undefined ? { kind: b.kind } : {}), ...(b.hold !== undefined ? { hold: b.hold === true } : {}), ...(b.treat !== undefined ? { treat: String(b.treat) } : {}), ...(b.driveThere !== undefined ? { driveThere: b.driveThere } : {}), ...(b.driveBack !== undefined ? { driveBack: b.driveBack } : {}), ...(b.bring !== undefined ? { bring: b.bring } : {}) })
    : action === 'calendar.remove' ? await removeCalendar(db, uid, id(b.calendarId))
    : action === 'calendar.refresh' ? (b.calendarId && !id(b.calendarId) ? { ok: false as const, error: 'That calendar isn’t here anymore.' } : await refreshAll(db, uid, id(b.calendarId)))
    : action === 'person.save' ? await savePerson(db, uid, { id: b.id ? id(b.id) : undefined, name: b.name, tone: b.tone })
    : action === 'person.remove' ? await removePerson(db, uid, who.actor, id(b.id))
    : action === 'spend.add' ? await addSpend(db, spendInput(b), { uid, tenantId, actor: who.actor })
    : action === 'spend.update' ? await updateSpend(db, id(b.id), spendInput(b), { uid, tenantId, actor: who.actor })
    : action === 'spend.remove' ? await removeSpend(db, uid, id(b.id))
    : action === 'budgets.save' ? await saveBudgets(db, uid, { ...(b.categories !== undefined ? { categories: b.categories } : {}), ...(b.alerts !== undefined ? { alerts: b.alerts } : {}) }, { tenantId, isOwner: who.actor.isOwner })
    : action === 'bill.pay' ? await payLifeBill(db, uid, id(b.id), { due: b.due, method: b.method })
    : action === 'household.save' ? await saveHouseholdBills(db, uid, tenantId, b.bills)
    : action === 'devices.list' ? await listDevices(db, uid, b.token)
    : action === 'device.on' ? await deviceOn(db, uid, tenantId, { token: b.token, label: b.label })
    : action === 'device.off' ? await deviceOff(db, uid, String(b.id || '').slice(0, 64))
    : action === 'reminders.save' ? await saveReminders(db, uid, { ...(b.morningAt !== undefined ? { morningAt: b.morningAt } : {}), ...(b.eveningAt !== undefined ? { eveningAt: b.eveningAt } : {}), ...(b.leaveBefore !== undefined ? { leaveBefore: b.leaveBefore } : {}), ...(b.changes !== undefined ? { changes: b.changes } : {}) })
    : { ok: false as const, error: 'Unknown action.' };
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}

async function refreshAll(db: any, uid: string, calendarId: string) {
  return calendarId ? refreshCalendar(db, uid, calendarId) : refreshMine(db, uid, { budgetMs: 40000 });
}

/** What was typed for an entry, only the fields given (an edit changes just those). */
function spendInput(b: any) {
  const o: Record<string, unknown> = {};
  for (const k of ['amount', 'category', 'personId', 'note', 'date', 'planId']) if (b[k] !== undefined) o[k] = typeof b[k] === 'string' ? b[k].slice(0, 200) : b[k];
  if (b.business === true) o.business = true;
  return o;
}
