// src/app/api/wall/route.ts — THE WALL SCREEN (design board I; lib/wall-screen, lib/wall-screen-server): a TV in the back
// for the team. Set up once by a manager (api/kitchen 'pair', kind 'wall'), with a key that shows this and nothing else,
// so it needs no sign-in; or opened by someone on the team signed in on their own device (never with sales then).
// Read-only: nothing here changes an order.
//   view { tenantId, key?, locationId? } → { wall } (null where there's no counter or drive-thru), or { closed } for a
//        business that's paused, or without its quick-service tool
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { screenOf, teamInstead } from '@/lib/screen-keys';
import { limitPublic } from '@/lib/rate-limit';
import { accessLockOf } from '@/lib/tenant-access';
import { anyToolOn } from '@/lib/tool-lock';
import { hereFor, zonedHere } from '@/lib/here-server';
import { tenantTimeZone } from '@/lib/tenant-time';
import { wallNow } from '@/lib/wall-screen-server';

export const dynamic = 'force-dynamic';
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: NextRequest) {
  try {
    const b: any = await req.json().catch(() => ({}));
    const tenantId = String(b.tenantId || ''); if (!ID.test(tenantId)) return bad('Which business?');
    if (String(b.action || 'view') !== 'view') return bad('Unknown action.');
    const db = getAdminDb();
    let screen: any = b.key ? await screenOf(db, tenantId, b.key) : null;
    // (Only a wall screen's key: no other screen's key shows this, and this key shows nothing else.)
    if (screen && screen.kind !== 'wall') screen = null;
    let memberId: string | null = null;
    if (!screen && !b.key) {
      const t: any = await teamInstead(req, db, tenantId);
      if (t.deny) return t.deny;
      if (t.renter) return bad('This is for the business’s own team.', 403);
      memberId = t.member.id;
    } else if (!screen) {
      const slow = await limitPublic(req, 'kitchen_key', tenantId, { perHour: 60, perDay: 2000 }); if (slow) return slow;
      return bad('This screen isn’t set up, or was stopped. A manager can set it up again here.', 401);
    }
    let tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
    if (accessLockOf(tenant).locked || !anyToolOn(tenant, ['hospitality'])) return NextResponse.json({ ok: false, closed: true, error: 'The wall screen is off for now. The business owner can tell you more.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    const here = await hereFor(db, tenantId, { screen, asked: b.locationId, memberId });
    tenant = await zonedHere(db, tenantId, tenant, here);
    const wall = await wallNow(db, tenantId, tenant, here, tenantTimeZone(tenant), { sales: !!screen && screen.sales === true });
    return NextResponse.json({ ok: true, wall, screen: screen ? String(screen.name || 'Wall screen') : null }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    console.error('[wall]', e?.message);
    return bad('The wall screen didn’t load. Trying again.', 500);
  }
}
