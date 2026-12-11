// src/app/api/reports/sources/route.ts — WHERE BOOKINGS COME FROM (lib/booking-stats-server; board TM-06, RX-01 S5).
//   { from, to }   → Reports: the period at a glance, each way in, each provider's mix, who sends friends, phone calls
//   { today: true } → the Today page: today's bookings so far, where from, and the latest
// The counts for anyone on the team who opens Reports (never renters); what they were worth, and Today so far, only for
// those who can see the business's numbers (Money figures, money.view).
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { canSeeFinancials } from '@/lib/privacy';
import { bookingSources, bookingsToday } from '@/lib/booking-stats-server';

export const dynamic = 'force-dynamic';
const j = (b: any, status = 200) => NextResponse.json(b, { status });

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '').slice(0, 120); if (!tenantId) return j({ ok: false, error: 'Missing details.' }, 400);
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId); if (!w.ok) return j({ ok: false, error: w.error }, w.status);
  const tenant = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
  const money = w.actor.isOwner || (w.actor.caps || []).includes('money.view') || canSeeFinancials(tenant, w.actor.role);
  // Renters never see the business's bookings; the counts are for anyone else who opens Reports, what they were worth only
  // for those who see money; Today so far is only for those who see money.
  const me: any = w.actor.isOwner ? null : ((await db.doc(`tenants/${tenantId}/staff/${w.actor.staffId}`).get()).data() || {});
  if (me && (me.isRenter === true || me.employmentModel === 'renter' || w.actor.role === 'renter')) return j({ ok: false, error: 'This is the business’s own.' }, 403);
  if (b.today === true && !money) return j({ ok: false, error: 'Your role doesn’t include the business’s numbers.' }, 403);
  try { return j(b.today === true ? await bookingsToday(db, tenantId) : await bookingSources(db, tenantId, String(b.from || ''), String(b.to || ''), money)); }
  catch (e: any) { console.error('[reports/sources]', e); return j({ ok: false, error: 'That didn’t load. Please try again.' }, 500); }
}
