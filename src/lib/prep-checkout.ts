// src/lib/prep-checkout.ts — BEFORE THE VISIT, ROUND 3: what was agreed, at checkout (client and server safe).
//   add-ons with a count — "Repair × 2" is charged twice (the booking keeps each id once in addOnIds; the count lives in
//             prepAddOns). The provider can lower the count at checkout when less was needed (checkoutState.prepUsed),
//             and the price drops on its own.
//   the "up to" price — a change the client agreed to (before the visit, or in person on the day) is a ceiling: the work
//             on the ticket (service, add-ons, extra time, extra product) can't go over it without the client agreeing
//             again in person (checkoutState.overAgreed). Less is fine.
//   the on-the-day fee — the business's own fee for a change found on the day (checkoutState.adjustments.dayChangeFee).

const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export interface PrepLine { id: string; qty: number; priceEach: number }

/** The add-ons agreed before the visit or on the day, each with its count. */
export function prepAddOnsOf(a: any): PrepLine[] {
  const raw = Array.isArray(a?.prepAddOns) ? a.prepAddOns : [];
  const out = new Map<string, PrepLine>();
  for (const x of raw) { const id = String(x?.id || ''); if (!id) continue; const qty = Math.max(0, Math.min(20, Math.round(num(x.qty) || 1))); const prev = out.get(id); out.set(id, { id, qty: (prev?.qty || 0) + qty, priceEach: num(x.priceEach) || prev?.priceEach || 0 }); }
  return [...out.values()];
}

/** How many of an agreed add-on are being charged — the agreed count, or fewer if the provider lowered it at checkout. */
export function usedQty(a: any, line: PrepLine): number {
  const u = a?.checkoutState?.prepUsed?.[line.id];
  return u === undefined || u === null ? line.qty : Math.max(0, Math.min(line.qty, Math.round(num(u))));
}

/** Every add-on id to charge, repeated by its count. Use this wherever a visit's add-ons are priced. */
export function addOnIdsOf(a: any): string[] {
  const ids: string[] = Array.isArray(a?.addOnIds) ? a.addOnIds.map(String) : [];
  const prep = prepAddOnsOf(a); if (!prep.length) return ids;
  const prepIds = new Set(prep.map((x) => x.id));
  const before: string[] = Array.isArray(a?.addOnIdsBeforePrep) ? a.addOnIdsBeforePrep.map(String) : [];
  const out: string[] = [];
  for (const id of ids) if (!prepIds.has(id)) out.push(id);                       // booked before (or added since), not part of the change
  for (const line of prep) {
    if (!ids.includes(line.id)) continue;                                         // taken off the booking since — nothing to charge
    if (before.includes(line.id)) out.push(line.id);                              // they'd booked one already; the change adds more
    for (let i = 0; i < usedQty(a, line); i++) out.push(line.id);
  }
  return out;
}

/** The visit's price as it stands, for working out a change to it: once a change has been agreed, the agreed "up to"
 *  price (it already covers everything on the visit); otherwise the service plus every add-on on the visit, counted as
 *  checkout counts them (their own, and what their answers added), at the provider's tier price. Without it, a change's
 *  "up to" price left out the add-ons already booked. */
export function visitPriceOf(a: any, services: any[], tierId?: string | null): number {
  if (a?.priceIsCeiling === true && Number.isFinite(Number(a?.price))) return Number(a.price);
  const base = a?.price !== undefined && a?.price !== null && Number.isFinite(Number(a.price)) ? Number(a.price) : priceIn((services || []).find((s: any) => s?.id === a?.serviceId), tierId);
  return Math.round((base + addOnsBookedOf(a, services, tierId).total) * 100) / 100;
}

/** A service's price for the visit's provider: their pricing tier's price when the service has one (as checkout
 *  prices it), else the listed price. */
export function priceIn(s: any, tierId?: string | null): number {
  const t = tierId && Array.isArray(s?.serviceTiers) ? s.serviceTiers.find((x: any) => x?.tierId === tierId) : null;
  return num(t ? t.price : s?.price);
}

/** The add-ons already on the visit, as checkout counts them (their own, and what their answers or an agreed change
 *  added, by count): their total, and their names for the client ("Nail art", "Repair (2)"). */
export function addOnsBookedOf(a: any, services: any[], tierId?: string | null): { total: number; names: string[] } {
  const ids = addOnIdsOf(a); const count = new Map<string, number>(); for (const id of ids) count.set(id, (count.get(id) || 0) + 1);
  const find = (id: string) => (services || []).find((s: any) => s?.id === id);
  const total = Math.round(ids.reduce((n, id) => n + priceIn(find(id), tierId), 0) * 100) / 100;
  return { total, names: [...count.entries()].map(([id, n]) => `${String(find(id)?.name || 'An add-on')}${n > 1 ? ` (${n})` : ''}`) };
}

/** What the booking deposit was worked out on: the price saved with the visit when it was booked (the desk's own price,
 *  a phone booking's tier price); for older visits, the service's listed price plus the extra time they agreed to pay
 *  for, as the online booking does. A deposit top-up works from a change on this basis, never from the whole visit. */
export function depositBaseOf(a: any, services: any[]): number {
  if (a?.depositBase !== undefined && a?.depositBase !== null && Number.isFinite(Number(a.depositBase))) return Math.round(Number(a.depositBase) * 100) / 100;
  return Math.round((num((services || []).find((s: any) => s?.id === a?.serviceId)?.price) + num(a?.extraTimeConsent?.cents) / 100) * 100) / 100;
}

/** The agreed "up to" price, or null when there isn't one. */
export function ceilingOf(a: any): number | null {
  if (a?.priceIsCeiling !== true) return null; const p = Number(a?.price); return Number.isFinite(p) && p >= 0 ? p : null;
}

/** The work on the ticket for one visit (what the ceiling covers): service, add-ons, extra time, extra product. */
export function workOf(v: { mainPrice?: number; addOns?: Array<{ price?: number }>; timeOverage?: number; materialOverage?: number }): number {
  return Math.round((num(v.mainPrice) + (v.addOns || []).reduce((s, x) => s + num(x.price), 0) + num(v.timeOverage) + num(v.materialOverage)) * 100) / 100;
}

/** Over the agreed price, and nobody has recorded that the client agreed to more? */
export function overCeiling(a: any, work: number): { over: boolean; ceiling: number | null; by: number } {
  const c = ceilingOf(a); if (c === null) return { over: false, ceiling: null, by: 0 };
  const by = Math.round((work - c) * 100) / 100;
  return { over: by > 0.009 && !a?.checkoutState?.overAgreed, ceiling: c, by: Math.max(0, by) };
}

/** The on-the-day fee on this visit (dollars). */
export const dayFeeOf = (a: any) => num(a?.checkoutState?.adjustments?.dayChangeFee);
