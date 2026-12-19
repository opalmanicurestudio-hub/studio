// src/app/api/trip-map/route.ts — THE MAP PICTURE ON A GUEST'S VISIT LINK (lib/trip-server; the visit link brief, parts
// 4 and 5). Drawn by the map service from the server, so its key never reaches a browser.
//   Their route: GET ?t=&a=&e=&k=  — the route by road from where they last were to the business, with both pins. The
//     key (e, k) is given only to the phone sharing the trip, belongs to that sharing session, and runs out after 20 minutes.
//   Marking a spot: GET ?t=&a=&ck=&pick=1&z=  — the business's surroundings at zoom z (9 to 15), so a tap on it is a spot
//     (lib/trip pointAt). Opened with their visit link's own code (ck); it shows only the business's pin.
//   A turn, up close (turn-by-turn directions, components/visit/Guide): GET ?t=&a=&guide=1&c=lat,lng&b=&path=&e=&k=  —
//     the piece of their route around the turn, heading up. Signed by the server with the route (lib/guide-server), so
//     only turns of routes it gave out are drawn; only on the visit's day; at most 150 an hour for a visit.
// No picture (404) when there's no map service, no route or no pin for the business: the card shows none then.
// None either (403) while the business's address setting holds the place from this guest (lib/address-privacy).
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { businessPlace, tripMapKeyOk, turnPicKeyOk } from '@/lib/trip-server';
import { PICK } from '@/lib/trip';
import { claimTurnPic, guideOpen } from '@/lib/guide-server';
import { placeHeld } from '@/lib/visit-place';
import { createHash } from 'crypto';

export const dynamic = 'force-dynamic';
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const kept = new Map<string, { at: number; type: string; buf: ArrayBuffer }>();
const KEEP_MS = 60 * 1000;
const none = (status = 404) => new NextResponse(null, { status, headers: { 'Cache-Control': 'no-store' } });
const pt = (p: { lat: number; lng: number }) => `${Number(p.lng).toFixed(5)},${Number(p.lat).toFixed(5)}`;

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams; const tenantId = String(q.get('t') || ''), apptId = String(q.get('a') || '');
  const token = String(process.env.MAPBOX_TOKEN || '').trim();
  if (!token || !ID.test(tenantId) || !ID.test(apptId)) return none();
  const db = getAdminDb();
  let url = ''; let cacheKey = ''; let keepMs = KEEP_MS;
  if (q.get('guide') === '1') {
    // Only a turn of a route the server gave out (signed with it, lib/guide-server), on the visit's day, at most 150 an hour.
    const c = String(q.get('c') || ''); const b = Math.round(Number(q.get('b') || 0)); const path = String(q.get('path') || '');
    const [lat, lng] = c.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !(b >= 0 && b < 360) || path.length > 1600) return none(400);
    if (!turnPicKeyOk(tenantId, apptId, c, b, path, q.get('e'), q.get('k'))) return none(403);
    const a: any = (await db.doc(`tenants/${tenantId}/appointments/${apptId}`).get()).data() || null;
    if (!a || !guideOpen(a, Date.now())) return none(410);
    const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
    if (await placeHeld(db, tenantId, tenant, a)) return none(403);
    const place = await businessPlace(db, tenantId, tenant, a);
    if (!place) return none();
    cacheKey = `guide|${apptId}|${c}|${b}|${createHash('sha1').update(path).digest('hex').slice(0, 16)}`;
    keepMs = 10 * 60 * 1000;
    const hit0 = kept.get(cacheKey); if (!(hit0 && Date.now() - hit0.at < keepMs) && !(await claimTurnPic(db, tenantId, apptId))) return none(429);
    const line = path ? `path-9+2563eb-0.9(${encodeURIComponent(path)}),` : '';
    url = `https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/${line}pin-l+16171a(${pt(place.at)})/${pt({ lat, lng })},16,${b},0/600x320@2x?access_token=${encodeURIComponent(token)}`;
  } else if (q.get('pick') === '1') {
    const ck = String(q.get('ck') || ''); const z = Math.round(Number(q.get('z') || PICK.zoom));
    if (!ID.test(ck) || !(z >= PICK.min && z <= PICK.max)) return none(400);
    const a: any = (await db.doc(`tenants/${tenantId}/appointments/${apptId}`).get()).data() || null;
    if (!a || a.checkInToken !== ck) return none(403);
    const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
    if (await placeHeld(db, tenantId, tenant, a)) return none(403);
    const place = await businessPlace(db, tenantId, tenant, a);
    if (!place) return none();
    cacheKey = `pick|${tenantId}|${pt(place.at)}|${z}`;
    url = `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/pin-l+16171a(${pt(place.at)})/${pt(place.at)},${z},0/${PICK.w}x${PICK.h}@2x?access_token=${encodeURIComponent(token)}`;
  } else {
    const tr: any = (await db.doc(`tenants/${tenantId}/private/trip_${apptId}`).get()).data() || null;
    // (The key belongs to the phone's sharing session, so it stops working once that session ends.)
    if (!tr || tr.ended || !tripMapKeyOk(tenantId, apptId, tr.share, q.get('e'), q.get('k'))) return none(403);
    if (!tr.point || !tr.home) return none();
    const a: any = (await db.doc(`tenants/${tenantId}/appointments/${apptId}`).get()).data() || null;
    const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
    if (!a || await placeHeld(db, tenantId, tenant, a)) return none(403);
    // The route (blue), where they were last (blue pin), the business (dark pin).
    const path = tr.geometry ? `path-5+2563eb-0.85(${encodeURIComponent(String(tr.geometry))}),` : '';
    const marks = `${path}pin-s+2563eb(${pt(tr.point)}),pin-l+16171a(${pt(tr.home)})`;
    cacheKey = `route|${apptId}|${tr.at}`;
    url = `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/${marks}/auto/600x360@2x?padding=48&access_token=${encodeURIComponent(token)}`;
  }
  const pic = (type: string, buf: ArrayBuffer) => new NextResponse(buf, { status: 200, headers: { 'Content-Type': type, 'Cache-Control': `private, max-age=${Math.round(keepMs / 1000)}` } });
  const hit = kept.get(cacheKey); if (hit && Date.now() - hit.at < keepMs) return pic(hit.type, hit.buf);
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' } as any);
    if (!r.ok) { console.warn('[trip-map] map refused', r.status); return none(502); }
    const buf = await r.arrayBuffer(); const type = r.headers.get('content-type') || 'image/png';
    for (const [k, v] of kept) if (Date.now() - v.at >= (k.startsWith('guide|') ? 10 * 60 * 1000 : KEEP_MS)) kept.delete(k);
    while (kept.size >= 30) kept.delete(kept.keys().next().value as string);
    kept.set(cacheKey, { at: Date.now(), type, buf });
    return pic(type, buf);
  } catch { return none(504); } finally { clearTimeout(timer); }
}
