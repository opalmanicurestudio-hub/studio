// src/app/api/forms/first-visit/route.ts — MARKING WHO HAS BEEN BEFORE, ONCE (board BQ-01). When a form is first set to
// "First visit only" (the form's page), every client with a finished visit is marked as having been before
// (clients/{c}.beenBefore, lib/forms firstVisitOf), so no screen asks a regular for that form: the planner, the desk,
// the kiosk and the reminders all read the mark. Being a returning client never changes back, so the mark is only ever
// added. For someone who manages services; safe to run again (a client already marked is left as they are).
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';

export const maxDuration = 60;

const BEEN = ['completed', 'ready_for_checkout', 'paid', 'checked_out'];
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const tenantId = String(body?.tenantId || '').slice(0, 120);
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(tenantId)) return bad('That business isn’t right.');
  const auth = await verifyStaffActor(req, tenantId); if (!auth.ok) return bad(auth.error, auth.status);
  const a = auth.actor;
  if (a.screen || a.isRenter || !(a.isManager || a.isTenantOwner || (a.caps || []).includes('services.manage'))) return bad('Only someone who manages services can do that.', 403);
  const db = getAdminDb(); const T = `tenants/${tenantId}`;
  try {
    // Who has a finished visit: only the client on each, a page at a time. Each page's clients are marked and the place
    // kept (beenBeforeCursor) before the next, so a run that's cut short keeps what it did and the next carries on.
    // The business is marked done (beenBeforeMarkedAt) once every page has been read.
    const tRef = db.doc(T); const tDoc: any = (await tRef.get()).data() || {};
    let last: string | null = typeof tDoc.beenBeforeCursor === 'string' ? tDoc.beenBeforeCursor : null; let done = false;
    let marked = 0; const handled = new Set<string>();   // (a regular on many pages is read once a run)
    const until = Date.now() + 30_000;
    while (Date.now() < until) {
      let q: any = db.collection(`${T}/appointments`).where('status', 'in', BEEN).orderBy('__name__').limit(500);
      if (last) q = q.startAfter(last);
      const snap = await (typeof q.select === 'function' ? q.select('clientId') : q).get();
      const ids = [...new Set<string>(snap.docs.map((d: any) => String((d.data() || {}).clientId || '')).filter((c: string) => c && !c.includes('/') && !handled.has(c)))];
      ids.forEach((c) => handled.add(c));
      // Marked in groups; a client record that's gone is left gone (never made again with only the mark on it).
      for (let i = 0; i < ids.length; i += 200) {
        const docs = await db.getAll(...ids.slice(i, i + 200).map((c) => db.doc(`${T}/clients/${c}`)));
        const b = db.batch(); let n = 0;
        for (const d of docs) if (d.exists && (d.data() || {}).beenBefore !== true) { b.update(d.ref, { beenBefore: true }); n++; }
        if (n) { await b.commit(); marked += n; }
      }
      if (snap.docs.length < 500) { done = true; break; }
      last = snap.docs[snap.docs.length - 1].id;
      await tRef.set({ beenBeforeCursor: last }, { merge: true });
    }
    await tRef.set(done ? { beenBeforeMarkedAt: new Date().toISOString(), beenBeforeCursor: null } : { beenBeforeCursor: last }, { merge: true });
    return NextResponse.json({ ok: true, marked, clients: handled.size, ...(done ? {} : { partial: true }) });
  } catch (e: any) {
    console.error('[forms/first-visit]', tenantId, e?.message);
    return bad('That didn’t finish just now. It will be tried again the next time the form is saved.', 503);
  }
}
