// src/app/api/settings/arrival-map/route.ts — WHERE DIRECTIONS TAKE GUESTS, for Getting here (Settings › Locations; lib/
// arrival-profile). A manager, or whoever runs the settings, finds the location's address with the map service, then taps
// the spot guests should head for (the entrance, the lot to pull into) on an aerial picture; that tap is the pin saved. The service's own answer only
// moves the picture there: the saved pin is always the team's tap (or where they stood).
//   POST { tenantId, action: 'find', key }                    → { ok, at, found, sure } or { ok: false, error }
//   POST { tenantId, action: 'picture', lat, lng, zoom, pin? } → the picture (image), centered there, with the pin drawn
// The map key stays on the server (MAPBOX_TOKEN).
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { actorMay } from '@/lib/permissions';
import { ALL_LOCATIONS, DOOR_MAP, pinOk } from '@/lib/arrival-profile';
import { placeLine } from '@/lib/visit-place';

export const dynamic = 'force-dynamic';
const NO_KEY = 'The map isn’t set up yet, so the pin can only be set standing there (Use where I’m standing).';

async function getJson(url: string, ms = 6000): Promise<any> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' } as any); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(t); }
}

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '');
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(tenantId)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  if (!(w.actor.isOwner || w.actor.isManager || actorMay(w.actor, 'settings.manage'))) return NextResponse.json({ ok: false, error: 'Only a manager or the owner can change how guests find you.' }, { status: 403 });
  const token = String(process.env.MAPBOX_TOKEN || '').trim();
  if (!token) return NextResponse.json({ ok: false, error: NO_KEY }, { status: 503 });
  try {
    if (b.action === 'find') {
      const key = String(b.key || ''); const T = `tenants/${tenantId}`;
      let address: string | null = null;
      if (key === ALL_LOCATIONS) address = String(((await db.doc(T).get()).data() || {}).studioAddress || '').trim() || null;
      else if (/^[A-Za-z0-9_-]{1,80}$/.test(key)) { const l = (await db.doc(`${T}/locations/${key}`).get()).data(); address = l ? placeLine(l) : null; }
      if (!address) return NextResponse.json({ ok: false, error: 'Add the address first (Edit, then Address), then find it on the map.' });
      const j = await getJson(`https://api.mapbox.com/search/geocode/v6/forward?q=${encodeURIComponent(address.slice(0, 200))}&limit=1&types=address,street,place&access_token=${encodeURIComponent(token)}`);
      const f = j?.features?.[0]; const c = f?.geometry?.coordinates;
      const at = Array.isArray(c) ? { lat: Math.round(Number(c[1]) * 1e5) / 1e5, lng: Math.round(Number(c[0]) * 1e5) / 1e5 } : null;
      if (!pinOk(at)) return NextResponse.json({ ok: false, error: 'The map couldn’t find that address. Check it under Edit, or set the pin standing there.' });
      const conf = String(f?.properties?.match_code?.confidence || '');
      return NextResponse.json({ ok: true, at, found: String(f?.properties?.full_address || f?.properties?.name || address).slice(0, 200), sure: conf === 'exact' || conf === 'high' });
    }
    if (b.action === 'picture') {
      const at = { lat: Number(b.lat), lng: Number(b.lng) }; const zoom = Number(b.zoom);
      if (!pinOk(at) || !Number.isInteger(zoom) || zoom < DOOR_MAP.min || zoom > DOOR_MAP.max) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
      const pin = b.pin && pinOk({ lat: Number(b.pin.lat), lng: Number(b.pin.lng) }) ? { lat: Number(b.pin.lat), lng: Number(b.pin.lng) } : null;
      const pt = (p: { lat: number; lng: number }) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;
      const url = `https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/static/${pin ? `pin-l+16171a(${pt(pin)})/` : ''}${pt(at)},${zoom},0/${DOOR_MAP.w}x${DOOR_MAP.h}@2x?access_token=${encodeURIComponent(token)}`;
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
      try {
        const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' } as any);
        if (!r.ok) return new NextResponse(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
        return new NextResponse(await r.arrayBuffer(), { status: 200, headers: { 'Content-Type': r.headers.get('content-type') || 'image/png', 'Cache-Control': 'private, no-store' } });
      } finally { clearTimeout(t); }
    }
    return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  } catch (e: any) {
    console.error('[settings/arrival-map]', e?.message || e);
    return NextResponse.json({ ok: false, error: 'The map didn’t answer just now. Please try again.' }, { status: 502 });
  }
}
