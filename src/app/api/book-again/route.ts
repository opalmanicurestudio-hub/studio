// src/app/api/book-again/route.ts — THE BOOKING PAGE READS ITS BOOK AGAIN LINK (board RX-02, R3; lib/book-again-server).
//   GET ?tenantId=&again= → { ok, serviceId, addOnIds, staffId, providerAsked, date, time, live, client, answers, answersFor,
//     expiresAt } — what the page opens on, and whether their old time is still open (the same engine as booking).
//   Refused: { ok: false, code: 'used' | 'ended' | 'unknown', message } — the page then opens as usual, and says why.
//   POST { tenantId, visit } → { ok, url } — the visit link of a booking let go (its key is the visit's own): a Book again
//     link made there and then, for someone who left while paying and comes back to it. Only for a booking let go and not
//     booked again since.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { limitPublic } from '@/lib/rate-limit';
import { readAgain } from '@/lib/book-again-server';

export const dynamic = 'force-dynamic';
const j = (b: any, status = 200) => NextResponse.json(b, { status, headers: { 'Cache-Control': 'no-store' } });
const WHY: Record<string, string> = {
  used: 'You’ve already booked again with this link. Your confirmation has the details.',
  ended: 'This link to book again has ended, after 7 days. Choose a time below.',
  unknown: 'This link to book again isn’t valid. Choose a time below.',
  kept: 'This appointment was kept after all, so there’s nothing to book again. Your confirmation has the details.',
  paid_late: 'Your payment came in after the time was let go. We’ll be in touch about it.',
};

export async function GET(req: NextRequest) {
  const tenantId = String(req.nextUrl.searchParams.get('tenantId') || '').slice(0, 80), token = String(req.nextUrl.searchParams.get('again') || '').slice(0, 80);
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tenantId) || !token) return j({ ok: false, code: 'unknown', message: WHY.unknown }, 400);
  { const limited = await limitPublic(req, 'book-again', tenantId, { perHour: 30, perDay: 200 }); if (limited) return limited; }
  const db = getAdminDb();
  const r = await readAgain(db, tenantId, token);
  if (!r.ok) return j({ ok: false, code: r.code, message: WHY[r.code] }, r.code === 'unknown' ? 404 : 410);
  const p = r.prefill;
  // Their old time, if it hasn't passed and nobody has taken it since: the same open times as booking.
  let live = false;
  if (p.startTime && Date.parse(p.startTime) > Date.now() + 60 * 60000 && p.date && p.time && p.serviceId) {
    try {
      const { engineFor, openTimesOn } = await import('@/lib/rebook');
      const e = await engineFor(db, tenantId);
      if (e) live = openTimesOn(e, { date: p.date, serviceId: p.serviceId, staffId: p.staffId || null, addOnIds: p.addOnIds }).some((s) => s.time === p.time);
    } catch (err) { console.error('[book-again] open times', err); }
  }
  return j({ ok: true, serviceId: p.serviceId, addOnIds: p.addOnIds, staffId: p.staffId, providerAsked: p.providerAsked, date: p.date, time: p.time, live,
    client: p.client, answers: p.answers, answersFor: p.answersFor, expiresAt: r.expiresAt });
}

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b?.tenantId || '').slice(0, 80), visit = String(b?.visit || '').slice(0, 120);
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tenantId) || !/^[A-Za-z0-9_-]{8,120}$/.test(visit)) return j({ ok: false, error: 'This link isn’t complete.' }, 400);
  { const limited = await limitPublic(req, 'book-again-visit', tenantId, { perHour: 10, perDay: 60 }); if (limited) return limited; }
  const db = getAdminDb();
  const snap = await db.collection(`tenants/${tenantId}/appointments`).where('checkInToken', '==', visit).limit(1).get().catch(() => null);
  const d: any = snap?.docs?.[0]; const a: any = d ? { id: d.id, ...(d.data() || {}) } : null;
  const { wasLetGo, standing } = await import('@/lib/book-again');
  // (Booked again already, but that booking was itself let go or cancelled: it can be booked again.)
  const later: any = a?.bookedAgainAs ? ((await db.doc(`tenants/${tenantId}/appointments/${String(a.bookedAgainAs)}`).get()).data() || null) : undefined;
  if (!a || !wasLetGo(a, later)) return j({ ok: false, error: a?.bookedAgainAs ? 'You’ve booked again already. Your confirmation has the details.'
    : a?.depositStatus === 'paid' && !standing(a) ? WHY.paid_late : 'This booking can’t be booked again from here. Choose a time on the booking page.' }, 409);
  const { makeAgainToken } = await import('@/lib/book-again-server');
  const token = await makeAgainToken(db, tenantId, a);
  return token ? j({ ok: true, url: `/book/${tenantId}?again=${token}` }) : j({ ok: false, error: 'That didn’t work. Choose a time on the booking page.' }, 500);
}
