// src/lib/guide-server.ts — THE ROUTE FOR TURN-BY-TURN DIRECTIONS ON THE VISIT PAGE (lib/guide; the navigation and
// arrival brief, part 3). The guest's phone sends where it is when directions start, and again when it has left the
// route; the answer is the route by road to where directions take guests (the business's pin, lib/arrival-profile),
// with every turn. Only for an upcoming visit on its day, and not once it's over.
// Nothing about where they are is kept: not on the visit, not in a private record, not in a log. The business sees
// nothing from directions; what it sees comes only from sharing their trip (lib/trip-server), which is its own choice.
// A visit gets a route at most every 6 seconds and 40 an hour (the only thing kept: when routes were asked for). Each
// turn's close-up picture is signed with the route (turnPicKey), so the picture route draws only those, until the
// visit's day is over, and no more than 150 an hour.
import { businessPlace, hasRouteKey, roadRoute, turnPicKey } from '@/lib/trip-server';
import { okPoint, tripOverFor } from '@/lib/trip';
import { aroundTurn, encodeLine, trackOf, type GuidePic, type GuideRoute } from '@/lib/guide';

const T = (t: string) => `tenants/${t}`;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
export const GUIDE_LIMITS = { gapMs: 6000, perHour: 40, beforeH: 12, afterMin: 90, picsPerHour: 150, pics: 40 };

/** The visit's day: from 12 hours before it until an hour and a half after it starts. */
export function guideOpen(appt: any, now: number): boolean {
  const start = ms(appt?.startTime);
  return !tripOverFor(appt) && Number.isFinite(start) && now >= start - GUIDE_LIMITS.beforeH * 3600000 && now <= start + GUIDE_LIMITS.afterMin * 60000;
}

export type GuideAnswer = { ok: true; route: GuideRoute } | { ok: false; error: string; status: number; why?: 'hourly' };

export async function guideRoute(db: any, tenantId: string, tenant: any, apptId: string, appt: any, from: { lat: number; lng: number }, o: { now?: number; fetcher?: typeof fetch } = {}): Promise<GuideAnswer> {
  const now = o.now ?? Date.now();
  if (tripOverFor(appt)) return { ok: false, error: 'This visit is over, so directions are off.', status: 409 };
  const start = ms(appt?.startTime);
  if (!guideOpen(appt, now)) return { ok: false, error: 'Directions open on the day of your visit.', status: 409 };
  const point = { lat: Number(from?.lat), lng: Number(from?.lng) };
  if (!okPoint(point)) return { ok: false, error: 'Your location didn’t come through. Please try again.', status: 400 };
  if (!hasRouteKey()) return { ok: false, error: 'Directions aren’t available right now. Open them in your maps app instead.', status: 503 };
  // (Held by the address setting: directions open when the address does, lib/address-privacy.)
  const { placeHeld } = await import('@/lib/visit-place'); const held = await placeHeld(db, tenantId, tenant, appt, now);
  if (held) return { ok: false, error: `Directions open ${held.when}.`, status: 409 };
  const place = await businessPlace(db, tenantId, tenant, appt);
  if (!place) return { ok: false, error: 'Directions aren’t set up for this business yet. Open them in your maps app instead.', status: 409 };
  // How often, claimed in one step (two phones, or a phone asking twice, can't go past it).
  const rRef = db.doc(`${T(tenantId)}/private/guide_${apptId}`);
  const ok = await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(rRef))?.data?.() || {};
    const at: number[] = (Array.isArray(cur.at) ? cur.at : []).filter((x: any) => Number.isFinite(Number(x)) && now - Number(x) < 3600000).map(Number);
    if (at.length && now - Math.max(...at) < GUIDE_LIMITS.gapMs) return 'soon';
    if (at.length >= GUIDE_LIMITS.perHour) return 'many';
    tx.set(rRef, { kind: 'guide', at: [...at, now].slice(-GUIDE_LIMITS.perHour), endsAt: new Date(start + GUIDE_LIMITS.afterMin * 60000).toISOString() }, { merge: true });
    return 'ok';
  });
  if (ok === 'soon') return { ok: false, error: 'One moment, then try again.', status: 429 };
  if (ok === 'many') return { ok: false, error: 'Directions have been asked for a lot in the last hour. Open them in your maps app instead.', status: 429, why: 'hourly' };
  const r = await roadRoute(point, place.at, { fetcher: o.fetcher, steps: true });
  if (!r || !r.steps?.length || !r.geometry) return { ok: false, error: 'No route came back right now. Open directions in your maps app instead.', status: 502 };
  // Each turn's close-up, signed for exactly that picture, good until the visit's day is over (three hours at most).
  const tk = trackOf({ line: r.geometry, steps: r.steps }); const e = Math.floor(Math.min(now + 3 * 3600000, start + GUIDE_LIMITS.afterMin * 60000) / 1000);
  const pics: GuidePic[] = [];
  for (let i = 1; i < r.steps.length && pics.length < GUIDE_LIMITS.pics; i++) {
    const st = r.steps[i]; const c = `${st.at.lat.toFixed(5)},${st.at.lng.toFixed(5)}`; const b = st.bearing ?? 0;
    const path0 = encodeLine(aroundTurn(tk, tk.starts[i])); const path = path0.length <= 1600 ? path0 : '';
    pics.push({ i, c, b, path, e, k: turnPicKey(tenantId, apptId, c, b, path, e) });
  }
  return { ok: true, route: { line: r.geometry, steps: r.steps, durationS: r.durationS, distanceM: r.distanceM, trafficS: r.trafficS ?? null, at: new Date(now).toISOString(), dest: { name: place.name, address: place.address }, pics } };
}

/** A close-up picture may be drawn: one more of at most 150 an hour for the visit, claimed in one step. */
export async function claimTurnPic(db: any, tenantId: string, apptId: string, now = Date.now()): Promise<boolean> {
  const rRef = db.doc(`${T(tenantId)}/private/guide_${apptId}`);
  return db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(rRef))?.data?.() || {};
    const pics: number[] = (Array.isArray(cur.pics) ? cur.pics : []).map(Number).filter((x: number) => Number.isFinite(x) && now - x < 3600000);
    if (pics.length >= GUIDE_LIMITS.picsPerHour) return false;
    tx.set(rRef, { kind: 'guide', pics: [...pics, now].slice(-GUIDE_LIMITS.picsPerHour), ...(cur.endsAt ? {} : { endsAt: new Date(now + 3 * 3600000).toISOString() }) }, { merge: true });
    return true;
  });
}
