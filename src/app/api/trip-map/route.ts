// src/app/api/trip-map/route.ts — THE MAP PICTURE ON A GUEST'S VISIT LINK (lib/trip-server; the visit link brief, parts
// 4 and 5). Drawn by the map service from the server, so its key never reaches a browser.
//   Their route: GET ?t=&a=&e=&k=  — the route by road from where they last were to the business, with both pins. The
//     key (e, k) is given only to the phone sharing the trip, belongs to that sharing session, and runs out after 20 minutes.
//   Marking a spot: GET ?t=&a=&ck=&pick=1&z=  — the business's surroundings at zoom z (9 to 15), so a tap on it is a spot
//     (lib/trip pointAt). Opened with their visit link's own code (ck); it shows only the business's pin.
// No picture (404) when there's no map service, no route or no pin for the business: the card shows none then.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { businessPlace, tripMapKeyOk } from '@/lib/trip-server';
import { PICK } from '@/lib/trip';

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
  let url = ''; let cacheKey = '';
  if (q.get('pick') === '1') {
    const ck = String(q.get('ck') || ''); const z = Math.round(Number(q.get('z') || PICK.zoom));
    if (!ID.test(ck) || !(z >= PICK.min && z <= PICK.max)) return none(400);
    const a: any = (await db.doc(`tenants/${tenantId}/appointments/${apptId}`).get()).data() || null;
    if (!a || a.checkInToken !== ck) return none(403);
    const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
    const place = await businessPlace(db, tenantId, tenant, a);
    if (!place) return none();
    cacheKey = `pick|${tenantId}|${pt(place.at)}|${z}`;
    url = `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/pin-l+16171a(${pt(place.at)})/${pt(place.at)},${z},0/${PICK.w}x${PICK.h}@2x?access_token=${encodeURIComponent(token)}`;
  } else {
    const tr: any = (await db.doc(`tenants/${tenantId}/private/trip_${apptId}`).get()).data() || null;
    // (The key belongs to the phone's sharing session, so it stops working once that session ends.)
    if (!tr || tr.ended || !tripMapKeyOk(tenantId, apptId, tr.share, q.get('e'), q.get('k'))) return none(403);
    if (!tr.point || !tr.home) return none();
    // The route (blue), where they were last (blue pin), the business (dark pin).
    const path = tr.geometry ? `path-5+2563eb-0.85(${encodeURIComponent(String(tr.geometry))}),` : '';
    const marks = `${path}pin-s+2563eb(${pt(tr.point)}),pin-l+16171a(${pt(tr.home)})`;
    cacheKey = `route|${apptId}|${tr.at}`;
    url = `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/${marks}/auto/600x360@2x?padding=48&access_token=${encodeURIComponent(token)}`;
  }
  const pic = (type: string, buf: ArrayBuffer) => new NextResponse(buf, { status: 200, headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=60' } });
  const hit = kept.get(cacheKey); if (hit && Date.now() - hit.at < KEEP_MS) return pic(hit.type, hit.buf);
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' } as any);
    if (!r.ok) { console.warn('[trip-map] map refused', r.status); return none(502); }
    const buf = await r.arrayBuffer(); const type = r.headers.get('content-type') || 'image/png';
    for (const [k, v] of kept) if (Date.now() - v.at >= KEEP_MS) kept.delete(k);
    while (kept.size >= 30) kept.delete(kept.keys().next().value as string);
    kept.set(cacheKey, { at: Date.now(), type, buf });
    return pic(type, buf);
  } catch { return none(504); } finally { clearTimeout(timer); }
}
