// src/lib/visit-place.ts — WHERE A GUEST'S VISIT IS (lib/arrival-profile, the visit page's Getting here). Server side.
// The visit's own location, as its guest may see it through their visit link (api/visit-view), never on the business's
// public view: its name when the business has more than one, its address, and the pin their directions point to (the
// door set in Getting here, else the location's own pin, from Settings › Locations). The business's choice about sharing its address (Settings › Messages › Address:
// always, once confirmed, or shortly before) holds here too: until then, the name only.
import { ALL_LOCATIONS, entrancePin } from './arrival-profile';
import { CONFIRMED, placeShown, policyFor } from './address-privacy';
import { resolveAddressForMessage } from './message-policy';

export type VisitPlace = { id: string; name: string; many: boolean; address: string | null; at: { lat: number; lng: number } | null;
  /** Held by the address setting (the location's own, else the business's, lib/address-privacy): when it will be shared,
   *  the area to say instead, and the moment it opens when there's one. Nothing about the place goes to the guest then. */
  held?: { when: string; area: string | null; opensAt: string | null } | null };

/** One line from a location's address parts (or the line kept with it). */
export function placeLine(d: any): string | null {
  const p = d?.addressParts; const has = (x: any) => String(x || '').trim();
  const parts = p && typeof p === 'object' ? [[p.street, p.street2].filter(has).join(', '), [p.city, [p.state, p.zip].filter(has).join(' ')].filter(has).join(', ')].filter(Boolean).join(', ') : '';
  return (parts || String(d?.address || '')).trim().slice(0, 200) || null;
}
const pinOf = (d: any) => { const lat = Number(d?.coordinates?.lat), lng = Number(d?.coordinates?.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0) ? { lat, lng } : null; };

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
  return placeShown(policyFor(tenant, null), a, now).shown ? full : null;
}

export async function visitPlace(db: any, tenantId: string, tenant: any, a: any, now = Date.now()): Promise<VisitPlace | null> {
  const docs = (await locationsOf(db, tenantId, now)).filter((x: any) => x.data.isActive !== false || x.id === a?.locationId);
  const mine = docs.find((x: any) => x.id === a?.locationId) || (docs.length === 1 ? docs[0] : null);
  // (The location's own setting wins: a team member who works from home, say.)
  const ps = placeShown(policyFor(tenant, mine?.data || null), a, now);
  const shown = (_full: string | null) => ps.shown;
  const held = ps.shown ? null : { when: ps.when, area: ps.area, opensAt: ps.opensAt };
  if (!mine) {
    // (No locations at all: the business's own address, and the door set for it, when there is one.)
    const door = docs.length ? null : entrancePin(tenant, null, true);
    const full = String(tenant?.studioAddress || '').trim().slice(0, 200) || null;
    // (Its address alone is a place too: a business that keeps it private shows it to a guest only from here.)
    if (!door && !full) return null;
    const ok = shown(full);
    return { id: ALL_LOCATIONS, name: String(tenant?.name || tenant?.businessName || 'Us').slice(0, 80), many: false, address: ok ? full : null, at: ok ? door : null, held };
  }
  const full = placeLine(mine.data); const ok = shown(full);
  return { id: mine.id, name: String(mine.data.name || 'Location').slice(0, 80), many: docs.length > 1, address: ok ? full : null, at: ok ? entrancePin(tenant, mine.id, docs.length === 1) || pinOf(mine.data) : null, held };
}

/** Held from this visit's guest now (lib/address-privacy): what the guest-facing map, directions, trip sharing and the
 *  way in check first. With no place on file, the business's own setting still holds (a pin alone is a place). */
export async function placeHeld(db: any, tenantId: string, tenant: any, a: any, now = Date.now()): Promise<{ when: string; area: string | null; opensAt: string | null } | null> {
  const vp = await visitPlace(db, tenantId, tenant, a, now).catch(() => null);
  if (vp) return vp.held || null;
  const ps = placeShown(policyFor(tenant, null), a, now);
  return ps.shown ? null : { when: ps.when, area: ps.area, opensAt: ps.opensAt };
}

/** The business's own address as one line (its address in Settings, else the one found for its map). */
export function businessAddressLine(t: any): string {
  const a = t?.address;
  const line = a && typeof a === 'object'
    ? [a.street || a.line1, a.line2, a.city, a.state, a.zip || a.postalCode].filter(Boolean).join(', ') || String(a.formatted || '')
    : String(a || '');
  return (line.trim() || String(t?.studioAddress || '').trim()).slice(0, 200);
}

/** What [address] says in a message (lib/notify fills it, never the sender). About a visit: its own location's address,
 *  under that location's own setting when it has one (a team member who works from home), else the business's; whether
 *  the visit is confirmed and when it starts come from the visit itself unless the sender says. Not about a visit: the
 *  business's address under its setting. Held back, it's the area and when the full address is sent. */
export async function addressForMessage(db: any, tenantId: string, tenant: any, o: { appointmentId?: string | null; confirmed?: boolean; startIso?: string | null; now?: number } = {}): Promise<{ text: string; reason: string }> {
  const now = o.now ?? Date.now();
  const id = String(o.appointmentId || '');
  const a: any = /^[A-Za-z0-9_-]{1,120}$/.test(id) ? ((await db.doc(`tenants/${tenantId}/appointments/${id}`).get().catch(() => null))?.data?.() || null) : null;
  let full = businessAddressLine(tenant); let policy = policyFor(tenant, null);
  if (a) {
    const docs = (await locationsOf(db, tenantId, now)).filter((x: any) => x.data.isActive !== false || x.id === a.locationId);
    const mine = docs.find((x: any) => x.id === a.locationId) || (docs.length === 1 ? docs[0] : null);
    if (mine) { full = placeLine(mine.data) || full; policy = policyFor(tenant, mine.data); }
  }
  const confirmed = typeof o.confirmed === 'boolean' ? o.confirmed : !!a && CONFIRMED.includes(String(a.status || 'confirmed'));
  const start = o.startIso || (a?.startTime ? String(a.startTime) : null);
  const d = resolveAddressForMessage(policy, { fullAddress: full, confirmed, eventStartIso: start, now: new Date(now) });
  return { text: d.text, reason: d.reason };
}
