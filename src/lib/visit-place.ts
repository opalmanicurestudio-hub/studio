// src/lib/visit-place.ts — WHERE A GUEST'S VISIT IS (lib/arrival-profile, the visit page's Getting here). Server side.
// The visit's own location, as its guest may see it through their visit link (api/visit-view), never on the business's
// public view: its name when the business has more than one, its address, and the pin their directions point to (the
// door set in Getting here, else the location's own pin, from Settings › Locations). The business's choice about sharing its address (Settings › Messages › Address:
// always, once confirmed, or shortly before) holds here too: until then, the name only.
import { resolveAddressForMessage, resolveAddressPolicy } from './message-policy';
import { ALL_LOCATIONS, entrancePin } from './arrival-profile';

export type VisitPlace = { id: string; name: string; many: boolean; address: string | null; at: { lat: number; lng: number } | null };

/** One line from a location's address parts (or the line kept with it). */
export function placeLine(d: any): string | null {
  const p = d?.addressParts; const has = (x: any) => String(x || '').trim();
  const parts = p && typeof p === 'object' ? [[p.street, p.street2].filter(has).join(', '), [p.city, [p.state, p.zip].filter(has).join(' ')].filter(has).join(', ')].filter(Boolean).join(', ') : '';
  return (parts || String(d?.address || '')).trim().slice(0, 200) || null;
}
const pinOf = (d: any) => { const lat = Number(d?.coordinates?.lat), lng = Number(d?.coordinates?.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0) ? { lat, lng } : null; };
const LIVE = ['confirmed', 'scheduled', 'checked_in', 'in_progress', 'in-progress', 'servicing'];

/** The visit's location (or the business's only one), or null when the business has none. */
// (The visit page asks every few seconds: a business's locations are read at most once a minute here.)
const kept = new Map<string, { at: number; docs: { id: string; data: any }[] }>();
async function locationsOf(db: any, tenantId: string, now: number) {
  const hit = kept.get(tenantId); if (hit && now - hit.at < 60000) return hit.docs;
  const snap = await db.collection(`tenants/${tenantId}/locations`).limit(60).get().catch(() => null);
  const docs = (snap?.docs || []).map((d: any) => ({ id: d.id, data: d.data() || {} }));
  if (snap) { kept.set(tenantId, { at: now, docs }); if (kept.size > 2000) kept.delete(kept.keys().next().value as string); }
  return docs;
}

/** The business's own address as this visit's guest may be told it (its address policy), or null. For a business with
 *  no locations and no pin for directions (visitPlace has nothing then). */
export function ownAddressFor(tenant: any, a: any, now = Date.now()): string | null {
  const full = String(tenant?.studioAddress || '').trim().slice(0, 200) || null; if (!full) return null;
  const start = Date.parse(String(a?.startTime || ''));
  return resolveAddressForMessage(resolveAddressPolicy(tenant), { fullAddress: full, confirmed: LIVE.includes(String(a?.status || 'confirmed')), eventStartIso: Number.isFinite(start) ? new Date(start).toISOString() : null, now: new Date(now) }).revealed ? full : null;
}

export async function visitPlace(db: any, tenantId: string, tenant: any, a: any, now = Date.now()): Promise<VisitPlace | null> {
  const docs = (await locationsOf(db, tenantId, now)).filter((x: any) => x.data.isActive !== false || x.id === a?.locationId);
  const mine = docs.find((x: any) => x.id === a?.locationId) || (docs.length === 1 ? docs[0] : null);
  const start = Date.parse(String(a?.startTime || ''));
  const shown = (full: string | null) => resolveAddressForMessage(resolveAddressPolicy(tenant), { fullAddress: full || 'x', confirmed: LIVE.includes(String(a?.status || 'confirmed')), eventStartIso: Number.isFinite(start) ? new Date(start).toISOString() : null, now: new Date(now) }).revealed;
  if (!mine) {
    // (No locations at all: the business's own address, and the door set for it, when there is one.)
    const door = docs.length ? null : entrancePin(tenant, null, true); if (!door) return null;
    const full = String(tenant?.studioAddress || '').trim().slice(0, 200) || null; const ok = shown(full);
    return { id: ALL_LOCATIONS, name: String(tenant?.name || tenant?.businessName || 'Us').slice(0, 80), many: false, address: ok ? full : null, at: ok ? door : null };
  }
  const full = placeLine(mine.data); const ok = shown(full);
  return { id: mine.id, name: String(mine.data.name || 'Location').slice(0, 80), many: docs.length > 1, address: ok ? full : null, at: ok ? entrancePin(tenant, mine.id, docs.length === 1) || pinOf(mine.data) : null };
}
