// src/app/api/desk/arrivals/route.ts — TODAY'S ARRIVALS FOR THE FRONT DESK (lib/arrivals-server decides what the person
// asking may see, and only that is sent).
//   POST { tenantId, keep? }        → the list, the map's layout (when any guest is on it), and the map service's state;
//                                      keep: the view the screen already has ({ center, zoom }), kept while it still suits
//   POST { tenantId, picture: true } → the map picture itself (drawn by the map service from the server)
//   POST { tenantId, picture: true, id } → just that guest and the business (the visit's own page)
//   POST { tenantId, action: 'counter', id, screen? } → their forms on the counter screen (lib/counter-forms-server);
//        { action: 'counter_off', id } → off it again
//   POST { tenantId, action: 'help', id } → "I'll go help them": a guest asked for help finding the way in
//                                      (lib/arrival-steps-server ackHelp; their page says who's coming)
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { arrivalsFor, arrivalsPictureUrl } from '@/lib/arrivals-server';
import { actorMay } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '');
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(tenantId)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  // (Only a plain view is read from keep; lib/trip keptView decides whether it still suits.)
  const k = b.keep; const keep = k && typeof k === 'object' && typeof k.zoom === 'number' && typeof k.center?.lat === 'number' && typeof k.center?.lng === 'number'
    ? { center: { lat: k.center.lat, lng: k.center.lng }, zoom: k.zoom } : null;
  try {
    if (b.action === 'help') {
      const id = typeof b.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(b.id) ? b.id : '';
      if (!id) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
      const { ackHelp } = await import('@/lib/arrival-steps-server');
      const r = await ackHelp(db, tenantId, w.actor as any, id, { seesAll: w.actor.isOwner || actorMay(w.actor, 'bookings.all') });
      return NextResponse.json(r.ok ? r : { ok: false, error: r.error }, { status: r.ok ? 200 : r.status });
    }
    // Their forms on the counter screen, or off it (lib/counter-forms-server: which screen, when there's more than one).
    if (b.action === 'counter' || b.action === 'counter_off') {
      const id = typeof b.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(b.id) ? b.id : '';
      if (!id) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
      const C = await import('@/lib/counter-forms-server');
      const screen = typeof b.screen === 'string' && /^[a-f0-9]{6,40}$/.test(b.screen) ? b.screen : null;
      const r: any = b.action === 'counter' ? await C.sendToCounter(db, tenantId, w.actor, id, screen) : await C.takeOffCounter(db, tenantId, w.actor, id);
      return NextResponse.json(r, { status: r.ok ? 200 : r.status });
    }
    if (b.picture === true) {
      const only = typeof b.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(b.id) ? b.id : undefined;
      // (At the moment the list was worked out, up to two minutes ago, and with the same view kept, so the picture's view
      // matches where the screen places its guests.)
      const asked = Date.parse(String(b.at || '')); const nowMs = Date.now();
      const when = Number.isFinite(asked) && asked <= nowMs + 5000 && asked >= nowMs - 120000 ? asked : nowMs;
      const url = await arrivalsPictureUrl(db, tenantId, w.actor, when, only, nowMs, only ? null : keep);
      if (!url) return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 8000);
      try {
        const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' } as any);
        if (!r.ok) { console.warn('[desk/arrivals] map refused', r.status); return new NextResponse(null, { status: 502, headers: { 'Cache-Control': 'no-store' } }); }
        return new NextResponse(await r.arrayBuffer(), { status: 200, headers: { 'Content-Type': r.headers.get('content-type') || 'image/png', 'Cache-Control': 'private, no-store' } });
      } finally { clearTimeout(timer); }
    }
    // A guest's spot stays on the server: the screen gets where to put the marker on the picture (x, y), not the place.
    const ans = await arrivalsFor(db, tenantId, w.actor, { keep });
    return NextResponse.json({ ...ans, rows: ans.rows.map(({ point, ...r }) => r) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    console.error('[desk/arrivals]', e?.message || e);
    return NextResponse.json({ ok: false, error: 'Arrivals couldn’t be loaded just now.' }, { status: 500 });
  }
}
