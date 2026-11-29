// /api/message-test — SEND A TEST TO ME (design board N, part three; Settings, Messages). The wording being edited, with
// the example details filled in (lib/message-preview testOf), texted and emailed to the person trying it, so they see it
// on their own phone. Only to them: the phone and email on their own team profile (the owner's alert phone when theirs
// has none, and the email they sign in with). For the people whose role runs the settings; twenty a day per business.
//   { tenantId, kind, body, subject }  → { ok, said }
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb, getAdminAuth } from '@/lib/firebase-admin';
import { requireCan } from '@/lib/route-guard';
import { MESSAGE_KIND_BY_ID, validateOverride } from '@/lib/message-policy';
import { testOf } from '@/lib/message-preview';
import { todayIn, tenantTimeZone } from '@/lib/tenant-time';

export const dynamic = 'force-dynamic';
const A_DAY = 20;

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').trim(); const kind = String(b.kind || '');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tenantId) || !MESSAGE_KIND_BY_ID[kind]) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const g = await requireCan(req, tenantId, 'settings.manage'); if (g.deny) return g.deny;
  const body = String(b.body || '').slice(0, 2000), subject = String(b.subject || '').slice(0, 200);
  const v = validateOverride(kind, body); if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
  const db = getAdminDb(); const a: any = g.actor; const tenant: any = g.tenant || (await db.doc(`tenants/${tenantId}`).get()).data() || {};
  const test = testOf(kind, { body, subject }, String(tenant.name || tenant.businessName || '')); if (!test) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });

  // Where "me" is: their own team profile, then the owner's alert phone and the email they sign in with.
  const st: any = (await db.doc(`tenants/${tenantId}/staff/${a.uid}`).get().catch(() => null))?.data?.() || {};
  let phone = String(st.phone || st.mobile || '').trim(); let email = String(st.email || '').trim();
  if (!phone && a.isTenantOwner) { try { const { tenantPrivate } = await import('@/lib/tenant-private'); phone = String((await tenantPrivate(db, tenantId, tenant)).ownerPhone || '').trim(); } catch { /* email only */ } }
  if (!email.includes('@')) { try { email = String((await getAdminAuth().getUser(String(a.authUid || a.uid))).email || ''); } catch { email = ''; } }
  if (!phone && !email.includes('@')) return NextResponse.json({ ok: false, error: 'Add your phone or email to your profile in Team, then try again.' }, { status: 400 });

  // Twenty a day for the business (a test texts and emails, like any message).
  const day = todayIn(tenantTimeZone(tenant)); const ref = db.doc(`tenants/${tenantId}/private/messageTests`);
  const room = await db.runTransaction(async (tx: any) => { const d: any = (await tx.get(ref)).data() || {}; const n = d.day === day ? Number(d.n) || 0 : 0;
    if (n >= A_DAY) return false; tx.set(ref, { day, n: n + 1 }); return true; });
  if (!room) return NextResponse.json({ ok: false, error: 'That’s twenty tests today. Try again tomorrow.' }, { status: 429 });

  const { sendNotification } = await import('@/lib/notify');
  const who = { recipientType: 'staff' as const, recipientId: a.uid || null, recipientName: a.name || null, kind: 'message_test', essential: true, wordingDone: true };
  const def = MESSAGE_KIND_BY_ID[kind]; const went: string[] = [];
  if (phone && def.channels.includes('sms')) { const r: any = await sendNotification(db, { tenantId, channel: 'sms', to: phone, text: test.text, ...who } as any).catch(() => null); if (r?.ok) went.push('phone'); }
  if (email.includes('@') && def.channels.includes('email')) { const r: any = await sendNotification(db, { tenantId, channel: 'email', to: email, subject: test.subject, text: test.lines.join('\n\n'), ...who } as any).catch(() => null); if (r?.ok) went.push('email'); }
  if (!went.length) return NextResponse.json({ ok: false, error: 'The test couldn’t be sent. Check the phone and email on your profile in Team.' }, { status: 502 });
  return NextResponse.json({ ok: true, said: `Sent to your ${went.join(' and ')}.` });
}
