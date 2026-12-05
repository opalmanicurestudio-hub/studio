// src/app/api/push/register/route.ts — SAVE THIS PHONE so the right person's notifications reach it.
// Works for the staff portal and for the owner in the main app (their owner team profile — made if missing).
// Saved by the server, so database rules can never silently block it.
// A phone belongs to one person at a time: registering it takes it off anyone else on the team (a shared front-desk
// tablet), and { remove: true } — sent when someone signs out — takes it off them. Phones are kept in lib/push-tokens,
// where only the server can read them (never on the team record, which the whole team reads).
// Family reminders reach only phones the person chose for them in Family (lifeDevices, server only, api/life): a phone
// registered through the team's shared portal sign-in is taken off that list here, and signing out takes it off too.
import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getAdminAuth, getAdminDb } from '@/lib/firebase-admin';
import { staffIdForLogin } from '@/lib/owner-staff';
import { moveOldTokens, setToken, clearToken } from '@/lib/push-tokens';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '').slice(0, 80); const token = String(b.token || '').slice(0, 4096);
  if (!tenantId || !token) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  let uid = ''; try { uid = (await getAdminAuth().verifyIdToken(bearer)).uid; } catch { return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 }); }
  const db = getAdminDb(); const staffId = await staffIdForLogin(db, tenantId, uid);
  if (!staffId) return NextResponse.json({ ok: false, error: 'We couldn’t find your team profile.' }, { status: 403 });
  const ref = db.doc(`tenants/${tenantId}/staff/${staffId}`);
  const deviceRef = db.doc(`lifeDevices/${createHash('sha256').update(token).digest('hex').slice(0, 40)}`);
  const personal = !uid.startsWith('portal:');
  await moveOldTokens(db, tenantId, staffId);
  if (b.remove === true) {
    await clearToken(db, tenantId, staffId, token);
    const d: any = (await deviceRef.get()).data(); if (d && d.uid === uid) await deviceRef.delete();
    return NextResponse.json({ ok: true, staffId });
  }
  if (!personal) await deviceRef.delete().catch(() => null);
  await setToken(db, tenantId, staffId, token);
  await ref.set({ pushRegisteredAt: new Date().toISOString() }, { merge: true });
  const s: any = (await ref.get()).data() || {};
  return NextResponse.json({ ok: true, staffId, staffName: s.name || s.firstName || null });
}
