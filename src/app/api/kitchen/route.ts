// src/app/api/kitchen/route.ts — THE KITCHEN SCREEN (app/kds/[tenantId]), through the server. A kitchen tablet has no
// team member signed in, so it could never read or move a ticket itself. Instead it's set up once by a manager signed in
// on it ('pair'), and from then on it carries its own key: it reads the tickets and moves them along here, and keeps
// working when the manager signs out. Nobody's PIN is needed to see the screen; a PIN only puts a name on what's done.
// A screen's key is kept only as its fingerprint, in kitchenScreens/{sha256(key)} at the top of the database, where no
// browser can read or write (the security rules allow nothing there): only this route makes, checks and stops them.
//   pair    { tenantId, name, kind? }              (a manager, signed in) → the screen's key, shown once and kept on it
//                                                    (kind: kitchen, floor, or drive-thru)
//   screens { tenantId }                           (a manager) → this business's screens, to stop one that's lost
//   revoke  { tenantId, id }                       (a manager) → that screen stops working
//   maker   { tenantId, maker: 'kitchen'|'desk' }   (a manager) → who makes the lounge's orders (lib/kitchen loungeMaker)
// A team member signed in on their own device can list, move and bump tickets too (no key: their sign-in instead), so
// the front desk and the dashboard hand a lounge order over with this same step, never one of their own.
//   tickets { tenantId, key, eventId? }            → the tickets waiting, being made and ready, from both places they
//                                                    live (lib/kitchen), the items they use, and today's for the numbers;
//                                                    each with the station that makes it, the business's stations, and
//                                                    the tables' courses not fired yet (lib/table-service), and in a
//                                                    drive-thru rush, what's being said at the speaker (lib/lane-entry)
//   safety { tenantId, key } → today's food safety readings and the batches still cooling (lib/food-safety-server);
//   safetyLog { tenantId, key, staffPass, kind, item, tempF, supplier?, deliveryKind?, note?, startedAt? } and coolCheck
//   { tenantId, key, staffPass, logId, tempF, done? } → a reading, with a PIN on a shared tablet (code 'pin')
//   closing { tenantId, key }, closingCheck { tenantId, key, itemId, done?, value?, note? } → tonight's closing checklist,
//                                                    the kitchen's and bar's items (lib/night-close)
//   pin     { tenantId, key, pin }                 → who's working, checked here (lib/pin, with its lockout): a pass for
//                                                    this screen for 12 hours, so what they move carries their name
//   act     { tenantId, key, col, id, step, staffPass? } → one ticket moved along, once (lib/kitchen canStep).
//                                                    Delivering a lounge order uses up what it's made of (as
//                                                    lib/lounge-delivery does: a recipe's parts, or the item itself only
//                                                    if ordering didn't already take it), counts a member perk, adds it
//                                                    to the visit, and books money collected for a kiosk order at the
//                                                    station; cancelling one whose item was taken at ordering puts it back.
//   bump    { tenantId, key, tickets: [{col,id}], step, staffPass? } → a whole course or dish moved along at once
//   forget  { tenantId, key }                      → this screen stops working (set it up again to use it)
//   floorNote { tenantId, key?, text|null }        → the kitchen tells the floor (lib/floor-word-server), or clears it
//   menu    { tenantId, key }                      → the menu, for "Sold out" (lib/menu-server)
//   soldout { tenantId, key, itemId, groupId?, optionId?, out, staffPass? } → an item, or one of its choices, sold out
//                                                    or back, in one tap, under the name of whoever's working
// Allergies (lib/allergens, lib/kitchen needsAllergyNote): a kitchen ticket with an allergy can't be marked ready or
// served, one at a time or in a bump, until the station says it's seen it. Always on.
//   allergyNoted { tenantId, key, col, id, seen, staffPass? } → "Allergy noted" on that ticket, with who and when; `seen`
//                                                    is what the screen showed (lib/allergens allergySig): if the ticket
//                                                    says something else by now, it's refused, to be looked at again
// Counts (lib/dish-counts): 'tickets' also returns tonight's counted dishes with what's left (one at zero is sold out
// on every menu as it's read).
//   count   { tenantId, key, itemId, value, staffPass? } → tonight's number for a dish (0 to 999), 'off' or 'menu'
// Holding (lib/holding): a batch cooked ahead and kept for the menu's set time. 'tickets' also returns what's held and
// what can be. Nothing past its time is ever taken from.
//   hold     { tenantId, key, itemId, quantity? }  → a batch started now (the menu's batch size unless given)
//   holdUse  { tenantId, key, binId, quantity }    → some taken from a batch by hand
//   holdToss { tenantId, key, binId }              → a batch thrown out (kept, for the day's waste)
//   fromHold { tenantId, key, col, id, binId }     → a ticket made from a held batch: taken from it and marked ready
import { bizLocationsOf, hereFor, hereOf, severalLocations, zonedHere } from '@/lib/here-server';
import { atHere } from '@/lib/business-locations';
import { NextRequest, NextResponse, after } from 'next/server';
import { randomBytes } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb } from '@/lib/firebase-admin';
import { requireRole } from '@/lib/route-guard';
import { KITCHEN_SIDE, jobDef } from '@/lib/jobs';
import { tellPassReady, tellPassReadyMany } from '@/lib/floor-buzz';
import { textWhenTicketsReady } from '@/lib/ready-text';
import { labelsWhenReady } from '@/lib/food-bags-server';
import { runsDone } from '@/lib/back-calls-server';
import { floorWordNow, forgetWord, setFloorNote } from '@/lib/floor-word-server';
const noteSent = new Map<string, number>();
import { jobOf } from '@/lib/briefing';
import { limitPublic } from '@/lib/rate-limit';
import { beginPinAttempt, endPinAttempt, findStaffByPin, validPin } from '@/lib/pin';
import { moveStock } from '@/lib/usage';
import { needsOf, recipeOf } from '@/lib/menu-stock';
import { buildEntry } from '@/lib/stock-ledger';
import { mergeParts, partTakes, readRecipeParts, takeParts, type PartTake } from '@/lib/recipe-stock-server';
import { storeFollowNested, storeMoveNested } from '@/lib/store-stock';
import { extrasOf, guestExtras, itemExtras, orderExtras } from '@/lib/plate-extras';
import { paceNow } from '@/lib/kitchen-pace-server';
import { ticketFrom, canStep, collectAtHandover, loungeMaker, needsAllergyNote, ACTIVE_STATUSES, type KitchenCol, type KitchenStep } from '@/lib/kitchen';
import { liveCounts, setTonightCount } from '@/lib/dish-counts-server';
import { allergySig, tableAllergies, ticketAllergyPatch } from '@/lib/allergens';
import { startOfDay, todayIn, tenantTimeZone } from '@/lib/tenant-time';
import { accessLockOf } from '@/lib/tenant-access';
import { offTeam, screenHash, screenOf, staffOf } from '@/lib/screen-keys';
import { toolLocked } from '@/lib/tool-lock';
import { AGE_CHOICES, ageCheckCovers, ageOfItem, type AgeCheck } from '@/lib/id-age';
import { readMenu, setSoldOut, isMenuItem } from '@/lib/menu-server';
import { binState, batchSizeOf } from '@/lib/holding';
import { holdMinutesOf, makeSecondsOf } from '@/lib/counter-orders';
import { lanesOf, windowPlaces } from '@/lib/drive-lanes';
import { earlyModeOf, showEarly } from '@/lib/lane-entry';
import { lineNow, type EarlyOrder } from '@/lib/lane-entry-server';
import { finishTogetherOn, stationsOf, stationOfItem } from '@/lib/table-service';
import { canRecall } from '@/lib/bump-bar';
import { DONE_STATUSES } from '@/lib/guest-memory';
// With two drive-thru lanes that merge: each drive-thru order's place in the line to the window, kept a few seconds.
const placesCache = new Map<string, { at: number; places: ReturnType<typeof windowPlaces> }>();

const ok = (b: any = {}) => NextResponse.json({ ok: true, ...b });
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });
const hash = screenHash;
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const COLS: KitchenCol[] = ['refreshmentRequests', 'kdsTickets'];
const STEPS: KitchenStep[] = ['claim', 'release', 'ready', 'carry', 'drop', 'deliver', 'cancel'];
const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

const PASS_MS = 12 * 3600000, MAX_PASSES = 40;
export const maxDuration = 60;   // a whole course or a run of lounge orders moved at once

/** A table's ticket checked against the table's allergies as they stand now (a tablet that hadn't yet heard of a new
 *  one may have made it): the change to make to it, or null. Read inside the caller's transaction, before it writes. */
async function tableAllergyCheck(tx: any, db: any, T: string, t: any): Promise<Record<string, any> | null> {
  if (t?.source !== 'tab' || !ID.test(String(t.visitId || ''))) return null;
  const v: any = (await tx.get(db.doc(`${T}/appointments/${t.visitId}`))).data(); if (!v) return null;
  const line = (Array.isArray(v.tab) ? v.tab : []).find((l: any) => l && (l.kdsId === t.id || (t.lineId && l.lineId === t.lineId)));
  if (!line) return null;
  return ticketAllergyPatch(t, tableAllergies(v), line.seat || null, Array.isArray(line.allergens) ? line.allergens : []);
}
const CHANGED = 'An allergy for this seat just changed. Read the ticket again, then tap Allergy noted.';

/** Where a ticket is made, with more than one location: its own location, or its table's or visit's. Read inside the
 *  caller's transaction, before it writes. What it uses comes off that location's own number too (lib/store-stock). */
async function ticketPlace(tx: any, db: any, T: string, r: any): Promise<string | null> {
  if (ID.test(String(r?.locationId || ''))) return String(r.locationId);
  const v0 = String(r?.visitId || r?.appointmentId || ''); if (!ID.test(v0)) return null;
  const v: any = (await tx.get(db.doc(`${T}/appointments/${v0}`))).data();
  return v && ID.test(String(v.locationId || '')) ? String(v.locationId) : null;
}

/** An ID check sent with a step (lib/id-age): 18 or 21 and over, scanned or by eye. Nothing else about the ID. */
const idCheckOf = (v: any): AgeCheck | null => (v && (AGE_CHOICES as readonly number[]).includes(Number(v.min)) && (v.how === 'scan' || v.how === 'eye') ? { min: Number(v.min), how: v.how } : null);

/** One ticket moved along, in one step and once. */
async function act(db: any, tenantId: string, screen: { name: string }, col: KitchenCol, id: string, step: KitchenStep, staff: { id: string | null; name: string } | null, idCheck: AgeCheck | null = null) {
  const T = `tenants/${tenantId}`;
  const ref = db.doc(`${T}/${col}/${id}`);
  const now = new Date().toISOString();
  const by = staff?.name ? { staffId: staff.id || null, name: staff.name, via: screen.name } : { staffId: null, name: screen.name, via: screen.name };
  const actorId = by.staffId || 'kitchen';
  // (Where a ticket is made only matters with more than one location: the table isn't read otherwise.)
  const several = await severalLocations(db, tenantId);
  return db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { error: 'That ticket is gone.', status: 404 };
    const r: any = snap.data() || {};
    if (!canStep(r.status, step)) return { already: true, status: r.status };
    // A table's ticket made before its tablet heard of a new allergy: brought up to date now, and asked about again (when
    // it's started, too, so nobody begins it without seeing the allergy).
    if (col === 'kdsTickets' && (step === 'claim' || step === 'ready' || step === 'deliver')) {
      const p = await tableAllergyCheck(tx, db, T, { ...r, id });
      if (p) { tx.set(ref, p, { merge: true }); return { error: CHANGED, status: 409, allergy: true }; }
    }
    // An allergy the station hasn't said it's seen: not ready, and not served, until it has (a plate already at the pass
    // when an allergy was added is looked at again too).
    if ((step === 'ready' || step === 'deliver') && needsAllergyNote(ticketFrom({ ...r, id }, col)))
      return { error: `${String(r.menuItemName || r.itemName || 'This dish')} has an allergy on it. Tap Allergy noted first.`, status: 409, allergy: true };
    // A drive-thru or counter order is paid for as a whole: it's voided on its own screen (lib/counter-server), which
    // gives back what wasn't made, never by cancelling one ticket here.
    if (step === 'cancel' && col === 'kdsTickets' && r.channel) return { error: `That’s part of ${String(r.channel) === 'drive-thru' ? 'a drive-thru' : 'a counter'} order. Void it on the ${String(r.channel) === 'drive-thru' ? 'drive-thru' : 'counter'} screen instead.`, status: 409 };
    // One person carries it: a second "I'll take it" (two people tapping at once) changes nothing.
    const carried = !!(r.carriedBy || r.bringingOutBy);   // the desk's older "Bringing it" counts as someone carrying it
    if ((step === 'carry' && carried) || (step === 'drop' && !carried)) return { already: true, status: r.status };
    const lounge = col === 'refreshmentRequests';
    const qty = Math.max(1, Math.round(num(r.quantity) || 1));
    const itemId = String(r.itemId || r.menuItemId || '');
    // Reads first (a transaction reads everything before it writes): the item and what it's made of, for a lounge
    // order's stock.
    let item: any = null; let tookItem = false; const parts: { ref: any; data: any; qty: number }[] = [];
    if (lounge && itemId && ID.test(itemId) && (step === 'deliver' || (step === 'cancel' && r.stockMoved === true && !r.stockReturned))) {
      const iRef = db.doc(`${T}/inventory/${itemId}`);
      item = (await tx.get(iRef)).data() || null;
      if (item && step === 'deliver') {
        // A recipe (a latte) uses up its parts now: an item made from a recipe is counted by its parts (lib/menu-stock),
        // as the guest chose it (lib/choice-recipe) and with what trimming and cooking lose (lib/recipe-stock-server).
        // A plain item is taken now only if ordering didn't already.
        if (recipeOf(item, itemId).length) parts.push(...await readRecipeParts(tx, db, T, itemId, qty, item, r.choices));
        else if (r.stockMoved !== true) { parts.push({ ref: iRef, data: item, qty }); tookItem = true; }
      }
    }
    // Sold only to adults (lib/id-age): the guest's ID is checked as it's handed over, scanned or by eye, and that it was
    // is kept on the order (never the ID). It isn't handed over until it is.
    const ageNeed = lounge && step === 'deliver' ? Math.max(ageOfItem(r), ageOfItem(item)) : 0;
    if (ageNeed && !ageCheckCovers(r.idChecked, ageNeed) && !ageCheckCovers(idCheck, ageNeed)) {
      const what = String(r.itemName || item?.name || 'This').slice(0, 80);
      return { error: `Check their ID first: ${what} is only for guests ${ageNeed} or over.`, status: 409, idNeeded: ageNeed, item: what };
    }
    // A table's, the desk's or an event's dish made from a recipe uses up its ingredients once it's made: when it's
    // marked ready, or served without being marked ready first (lib/recipe-stock-server). A counter or drive-thru order
    // took them when it was sent; a lounge order takes them as it's delivered, below.
    // (A part made at another station, lib/two-stations, takes nothing: the dish's own ticket takes the whole recipe.)
    const makes = col === 'kdsTickets' && !r.channel && !r.partOf && r.partsUsed !== true && (step === 'ready' || step === 'deliver');
    // One stopped here after it was started: what went into it is waste.
    const stopsStarted = col === 'kdsTickets' && !r.channel && !r.partOf && r.partsUsed !== true && step === 'cancel' && r.status === 'in_progress';
    // What's made is what the guest chose (oat milk, an extra shot: lib/choice-recipe), as the ticket kept it, with what
    // goes out with it at a table, set once (sugar with a coffee: lib/plate-extras). Not when it's thrown away.
    const extras = makes ? extrasOf((await tx.get(db.doc(T))).data() || {}) : [];
    const made = makes || stopsStarted ? await readRecipeParts(tx, db, T, itemId, qty, undefined, r.choices, extras.length ? (x: any) => itemExtras(extras, x, 'here') : undefined) : [];
    // The table's own, once a visit, with its first dish up: bread and butter for each guest, napkins for the table.
    let tableTake: PartTake[] = []; let visitRef: any = null;
    if (makes && ID.test(String(r.visitId || '')) && extras.some((e) => e.per === 'guest' || (e.per === 'order' && e.when !== 'togo'))) {
      const vRef = db.doc(`${T}/appointments/${String(r.visitId)}`); const v: any = (await tx.get(vRef)).data();
      if (v?.isTable === true && !v.extrasTakenAt) {
        const lines = [...guestExtras(extras, Math.max(1, Math.floor(num(v.partySize)) || 1)), ...orderExtras(extras, 'here')];
        const ids = Array.from(new Set(lines.map((l) => l.id))).filter((x) => ID.test(x)); const refs = ids.map((x) => db.doc(`${T}/inventory/${x}`));
        const snaps = await Promise.all(refs.map((x: any) => tx.get(x))); const got = new Map<string, any>(); ids.forEach((x, k) => { const d = snaps[k].data(); if (d) got.set(x, d); });
        tableTake = partTakes(new Map(), needsOf(lines, got), got, refs, ids, 1); visitRef = vRef;
      }
    }
    const place = several && (makes || stopsStarted || (lounge && step === 'deliver')) ? await ticketPlace(tx, db, T, r) : null;
    const patch: any = step === 'claim' ? { status: 'in_progress', claimedBy: by, claimedAt: now }
      : step === 'release' ? { status: 'pending', claimedBy: null, claimedAt: null }
      : step === 'ready' ? { status: 'ready', readyAt: now, ...(r.claimedBy ? {} : { claimedBy: by }) }
      // "I'll take it": still ready, now with someone carrying it (a lounge guest sees it's on its way). "Let someone
      // else" frees it again.
      : step === 'carry' ? { carriedBy: by.name, carriedAt: now, ...(lounge ? { bringingOutAt: now, bringingOutBy: by.name } : {}) }
      : step === 'drop' ? { carriedBy: null, carriedAt: null, ...(lounge ? { bringingOutAt: null, bringingOutBy: null } : {}) }
      : step === 'deliver' ? { status: 'delivered', deliveredAt: now, deliveredBy: by, ...(ageNeed && idCheck && !ageCheckCovers(r.idChecked, ageNeed) ? { idChecked: { min: idCheck.min, how: idCheck.how, by: by.name, at: now } } : {}) }
      : { status: 'cancelled', cancelledAt: now, cancelledBy: by };
    if (stopsStarted) {
      takeParts(tx, db, T, made, { type: 'spoiled', reason: `Stopped after it was started: ${String(r.menuItemName || r.itemName || 'item')} ×${qty}${r.tableNumber ? ` for ${String(r.tableNumber).slice(0, 40)}` : ''}`, actorId, actorName: by.name, ref: { kind: 'order', id }, at: place });
      patch.partsUsed = true;
    }
    if (makes) {
      if (visitRef) tx.set(visitRef, { extrasTakenAt: now }, { merge: true });
      takeParts(tx, db, T, mergeParts([...made, ...tableTake]), { type: 'used', reason: `Made: ${String(r.menuItemName || r.itemName || 'item')} ×${qty}${r.tableNumber ? ` for ${String(r.tableNumber).slice(0, 40)}` : r.guestName ? ` for ${String(r.guestName).slice(0, 40)}` : ''}`, actorId, actorName: by.name, ref: { kind: 'order', id }, at: place });
      patch.partsUsed = true;
    }
    if (lounge && step === 'deliver' && parts.length) {
      // The same stock step as checkout (lib/usage moveStock): a product with no uses or size set is left alone.
      for (const p of parts) {
        const m = moveStock(p.data, p.qty); if (m.notCounted) continue;
        tx.set(p.ref, { ...m.patch, ...(place ? storeFollowNested(p.data, place, m.patch.totalStock) : {}) }, { merge: true });
        tx.set(db.collection(`${T}/stockCorrections`).doc(), buildEntry({ productId: p.ref.id, type: 'used', delta: -p.qty, unit: String(p.data.unit || 'units'),
          reason: `Kitchen: ${String(r.itemName || 'item')} ×${qty} for ${String(r.clientName || 'a guest')}`, actorId, actorName: by.name, ref: { kind: 'order', id }, ...(place ? { storeId: place } : {}) }));
      }
      patch.partsUsed = true; if (tookItem) patch.stockMoved = true;
    }
    if (lounge && step === 'cancel' && r.stockMoved === true && !r.stockReturned && item) {
      // (Back on the location's own number, no more than came off it there when it was ordered: api/guest-lounge.)
      const st: any = r.storeTaken && typeof r.storeTaken === 'object' ? r.storeTaken : null;
      tx.set(db.doc(`${T}/inventory/${itemId}`), { totalStock: FieldValue.increment(qty), ...(st?.at ? storeMoveNested(item, String(st.at), { stock: Math.min(qty, Math.max(0, Math.floor(num(st.qty)))) }) : {}) }, { merge: true });
      tx.set(db.collection(`${T}/stockCorrections`).doc(), buildEntry({ productId: itemId, type: 'returned', delta: qty, reason: `Kitchen cancelled: ${String(r.itemName || 'item')} for ${String(r.clientName || 'a guest')}`, actorId, actorName: by.name, ref: { kind: 'order', id } }));
      patch.stockReturned = true;
    }
    if (lounge && step === 'deliver') {
      if (r.isRedemption === true && r.clientId && r.clientId !== 'guest-walkin' && ID.test(String(r.clientId)) && itemId) {
        tx.set(db.doc(`${T}/clients/${r.clientId}`), { subscription: { perkUsage: { [itemId]: FieldValue.increment(qty) }, perkLastUsed: now } }, { merge: true });
      }
      if (r.appointmentId && r.appointmentId !== 'guest-walkin' && ID.test(String(r.appointmentId))) {
        tx.set(db.doc(`${T}/appointments/${r.appointmentId}`), { checkoutState: { refreshments: FieldValue.arrayUnion({ id: itemId || id, name: `${String(r.itemName || 'Item')}${r.choicesText ? ` (${String(r.choicesText).slice(0, 120)})` : ''}`, price: num(r.priceAtRequest), deliveredAt: now, quantity: qty, isAccountedFor: true }) } }, { merge: true });
      } else if (collectAtHandover(r) > 0) {
        // A kiosk order to be paid at the station (lib/kitchen collectAtHandover: nothing was taken when it was ordered)
        // is collected as it's handed over, the same as the desk's delivery books it (lib/lounge-delivery): once, named
        // after the order.
        tx.set(db.doc(`${T}/transactions/kiosk_${id}`), { id: `kiosk_${id}`, date: now, description: `Lounge Guest Sale: ${String(r.itemName || 'Item')}${r.choicesText ? `, ${String(r.choicesText).slice(0, 120)}` : ''} (x${qty})`, clientOrVendor: String(r.clientName || 'Guest'),
          type: 'income', context: 'Business', category: 'Hospitality Revenue', amount: collectAtHandover(r), paymentMethod: 'Guest Kiosk Entry', hasReceipt: false, tenantId, conciergeRequestId: id, recordedBy: by.name });
      }
    }
    tx.set(ref, patch, { merge: true });
    return { ok: true, status: patch.status };
  });
}

/** Ends a host stand tablet's sign-in for good: its account is switched off (so a sign-in handed over but not used yet
 *  can't be used later) and any session it has is ended. Handed over but never used, it has no account yet: it's made,
 *  switched off. Whether that worked. */
async function endSignIn(uid: string): Promise<boolean> {
  const a = getAdminAuth(); const code = (e: any) => String(e?.code || e?.errorInfo?.code || '');
  const stop = async () => { await a.updateUser(uid, { disabled: true }); await a.revokeRefreshTokens(uid); };
  try { await stop(); return true; } catch (e) {
    if (code(e) !== 'auth/user-not-found') return false;
    try { await a.createUser({ uid, disabled: true }); return true; }
    catch (e2) { if (code(e2) !== 'auth/uid-already-exists') return false; try { await stop(); return true; } catch { return false; } }
  }
}

export async function POST(req: NextRequest) {
  try {
    const b: any = await req.json().catch(() => ({}));
    const tenantId = String(b.tenantId || '');
    if (!ID.test(tenantId)) return bad('Which business?');
    const action = String(b.action || '');
    const db = getAdminDb();

    if (action === 'pair') {
      const g: any = await requireRole(req, tenantId, 'manager'); if (g.deny) return g.deny;
      { const locked = toolLocked((await db.doc(`tenants/${tenantId}`).get()).data() || {}, ['hospitality', 'classes_events']); if (locked) return locked; }
      const key = randomBytes(32).toString('hex');
      // A floor board's tablet (app/floor) and a drive-thru lane's (app/drive-thru) are set up the same way; a team
      // tablet opens any of them.
      // The drive-thru's outdoor order board gets a key of its own kind, good for nothing but showing the order at the
      // speaker (api/counter 'board'): a screen guests can reach never holds a key that can take a payment.
      // The host stand's tablet (app/host-stand) gets a key that only signs it in as the host stand ('hostToken').
      // A kiosk (app/drive-thru/[tenantId]/kiosk) gets a key that only takes its own guests' orders and payments on its
      // own card reader (api/kiosk), and does nothing anywhere else.
      // The wall screen in the back (app/drive-thru/[tenantId]/wall) gets a key that only shows it (api/wall), with today's
      // sales on it only when the manager turns them on.
      const kind = b.kind === 'floor' ? 'floor' : b.kind === 'drive-thru' ? 'drive-thru' : b.kind === 'drive-thru-board' ? 'drive-thru-board' : b.kind === 'host' ? 'host' : b.kind === 'kiosk' ? 'kiosk' : b.kind === 'wall' ? 'wall' : 'kitchen';
      const name = String(b.name || '').trim().slice(0, 40) || (kind === 'floor' ? 'Floor' : kind === 'drive-thru' ? 'Drive-thru' : kind === 'drive-thru-board' ? 'Order board' : kind === 'host' ? 'Host stand' : kind === 'kiosk' ? 'Kiosk' : kind === 'wall' ? 'Wall screen' : 'Kitchen');
      // With more than one location (lib/here-server): the one it's set up for, so it shows only that location's orders.
      const placeAt = await hereOf(db, tenantId, b.locationId);
      if (!placeAt && await severalLocations(db, tenantId)) return bad('Pick where this tablet is.');
      // (The guest screen at the counter, app/drive-thru/[tenantId]/guest: a showing key that also shows the counter's
      // order and takes the tip the guest picks there, and nothing more. api/counter 'guest'.)
      const guestScreen = kind === 'drive-thru-board' && b.guest === true;
      await db.doc(`kitchenScreens/${hash(key)}`).set({ tenantId, name, kind, ...(guestScreen ? { guest: true } : {}), ...(kind === 'wall' ? { sales: b.sales === true } : {}), createdAt: new Date().toISOString(), createdBy: g.actor?.name || g.actor?.uid || 'manager', lastSeenAt: new Date().toISOString(), ...(placeAt ? { locationId: placeAt } : {}) });
      // The first kitchen screen takes over the lounge's orders, unless the business already chose the desk. A floor
      // tablet doesn't: nobody would be making them.
      const tRef = db.doc(`tenants/${tenantId}`); const t0: any = (await tRef.get()).data() || {};
      if (kind === 'kitchen' && !t0.kitchenSettings?.loungeOrdersMadeBy) await tRef.set({ kitchenSettings: { loungeOrdersMadeBy: 'kitchen' } }, { merge: true });
      return ok({ key, name, maker: t0.kitchenSettings?.loungeOrdersMadeBy || (kind === 'kitchen' ? 'kitchen' : 'desk') });
    }
    if (action === 'screens' || action === 'revoke' || action === 'maker' || action === 'screenPlace' || action === 'screenSales') {
      const g: any = await requireRole(req, tenantId, 'manager'); if (g.deny) return g.deny;
      if (action === 'screenSales') {
        // Today's sales on a wall screen, or off it (a manager's; off is how it starts).
        const id = String(b.id || ''); if (!/^[0-9a-f]{64}$/.test(id)) return bad('Which screen?');
        const ref = db.doc(`kitchenScreens/${id}`); const sc: any = (await ref.get()).data();
        if (!sc || sc.tenantId !== tenantId || sc.revokedAt) return bad('That screen isn’t here.', 404);
        if (sc.kind !== 'wall') return bad('Only the wall screen shows sales.');
        await ref.set({ sales: b.on === true }, { merge: true });
        return ok({ id, sales: b.on === true });
      }
      if (action === 'screenPlace') {
        // Which location a screen is at (lib/here-server), changed by a manager: it shows only that location's from now on.
        const id = String(b.id || ''); if (!/^[0-9a-f]{64}$/.test(id)) return bad('Which screen?');
        const ref = db.doc(`kitchenScreens/${id}`); const sc: any = (await ref.get()).data();
        if (!sc || sc.tenantId !== tenantId || sc.revokedAt) return bad('That screen isn’t here.', 404);
        const at = b.locationId ? await hereOf(db, tenantId, b.locationId) : null;
        if (b.locationId && !at) return bad('Pick one of your locations.');
        await ref.set({ locationId: at || null }, { merge: true });
        return ok({ id, locationId: at || null });
      }
      if (action === 'maker') {
        const to = b.maker === 'kitchen' ? 'kitchen' : b.maker === 'desk' ? 'desk' : null; if (!to) return bad('The kitchen or the desk?');
        // Not while an order is being made: it would drop off the one screen without landing on the other.
        const making = await db.collection(`tenants/${tenantId}/refreshmentRequests`).where('status', '==', 'in_progress').limit(5).get();
        const was: any = (await db.doc(`tenants/${tenantId}`).get()).data();
        if (!making.empty && loungeMaker(was) !== to) return bad(`${making.size === 5 ? 'Some' : making.size} lounge ${making.size === 1 ? 'order is' : 'orders are'} being made right now. Switch once ${making.size === 1 ? 'it’s' : 'they’re'} done.`, 409);
        await db.doc(`tenants/${tenantId}`).set({ kitchenSettings: { loungeOrdersMadeBy: to } }, { merge: true });
        return ok({ maker: to });
      }
      if (action === 'revoke') {
        const id = String(b.id || ''); if (!/^[0-9a-f]{64}$/.test(id)) return bad('Which screen?');
        const ref = db.doc(`kitchenScreens/${id}`); const s: any = (await ref.get()).data();
        if (!s || s.tenantId !== tenantId) return bad('That screen isn’t here.', 404);
        await ref.set({ revokedAt: new Date().toISOString(), revokedBy: g.actor?.name || g.actor?.uid || 'manager' }, { merge: true });
        // A host stand tablet is signed in as itself: that sign-in ends too (or the manager hears it didn't). Its sign-in is
        // always this one, so it's ended even if it was being made at this moment.
        if (s.kind === 'host') {
          const ended = await endSignIn(`portal:${tenantId}:screen_${id}`);
          if (!ended) return ok({ warning: 'The host stand tablet is stopped, but its sign-in couldn’t be ended just now. It can still show the floor for up to an hour. Stop it again in a moment.' });
        }
        return ok();
      }
      const snap = await db.collection('kitchenScreens').where('tenantId', '==', tenantId).limit(50).get();
      const screens = snap.docs.map((d: any) => { const x: any = d.data() || {}; return { id: d.id, name: String(x.name || 'Kitchen'), kind: String(x.kind || 'kitchen'), createdAt: x.createdAt || null, createdBy: x.createdBy || null, lastSeenAt: x.lastSeenAt || null, locationId: x.locationId || null, ...(x.kind === 'wall' ? { sales: x.sales === true } : {}) }; })
        .filter((_: any, i: number) => !(snap.docs[i].data() || {}).revokedAt).sort((a: any, b2: any) => String(b2.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));
      // (With more than one location, which each is at: lib/here-server.)
      const locs = await bizLocationsOf(db, tenantId);
      return ok({ screens, maker: loungeMaker((await db.doc(`tenants/${tenantId}`).get()).data()), locations: locs.length > 1 ? locs.map((l) => ({ id: l.id, name: l.name })) : [] });
    }

    // THE HOST STAND'S TABLET (app/host-stand): its key signs it in as the host stand, a team sign-in of its own
    // (lib/staff-auth: front desk steps under the tablet's name), so the host stand's pages work on it with nobody's
    // account left signed in. Stopping the screen stops the sign-in.
    if (action === 'hostToken') {
      const slow = await limitPublic(req, 'host_token', tenantId, { perHour: 60, perDay: 600 }); if (slow) return slow;
      const k = String(b.key || ''); if (k.length < 32 || k.length > 200) return bad('This tablet isn’t set up. A manager can set it up here.', 401);
      const h = hash(k); const ref = db.doc(`kitchenScreens/${h}`); const sc: any = (await ref.get()).data();
      if (!sc || sc.revokedAt || sc.tenantId !== tenantId || sc.kind !== 'host') return bad('This tablet isn’t set up, or was stopped. A manager can set it up again here.', 401);
      const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
      if (accessLockOf(tenant).locked) return NextResponse.json({ ok: false, closed: true, error: 'The host stand is closed for now. The business owner can tell you more.' }, { status: 403 });
      { const locked = toolLocked(tenant, ['hospitality']); if (locked) return locked; }
      const uid = `portal:${tenantId}:screen_${h}`;
      let token = '';
      try { token = await getAdminAuth().createCustomToken(uid, { portal: true, tenantId, staffId: `screen_${h}`, role: 'front_desk', screen: true, isRenter: false }); }
      catch { return bad('This tablet couldn’t be signed in just now. Try again in a moment.', 500); }
      await ref.set({ lastSeenAt: new Date().toISOString(), authUid: uid }, { merge: true });
      // Stopped while this sign-in was being made: end it now (stopping found no sign-in to end yet).
      if ((await ref.get()).data()?.revokedAt) { await endSignIn(uid); return bad('This tablet was stopped. A manager can set it up again here.', 401); }
      return ok({ token, name: String(sc.name || 'Host stand') });
    }

    let screen: any = await screenOf(db, tenantId, b.key);
    // A team member signed in on their own device (the front desk, the dashboard, the host stand) takes the same steps,
    // under their own name. Setting up, stopping and PINs stay with a screen.
    // On their own phone, a cook or a bartender works the kitchen screen as themselves too (lib/jobs: their job opens it):
    // its counts and closing checks, and saying an allergy was seen. Those two stay with the kitchen side (their job, or
    // with no job set, a title that says cook or bartender) or a manager; the kitchen's and bar's closing checks too.
    let teamMember: { id: string; name: string } | null = null; let kitchenSide = false; let teamJob = '';
    if (!screen && !b.key && ['tickets', 'act', 'bump', 'recall', 'menu', 'soldout', 'hold', 'holdUse', 'holdToss', 'fromHold', 'allergyNoted', 'count', 'closing', 'closingCheck', 'floorNote', 'safety', 'safetyLog', 'coolCheck'].includes(action)) {
      const g: any = await requireRole(req, tenantId, 'staff'); if (g.deny) return g.deny;
      // The business's own team only: a renter runs their own business here and never moves the shop's stock or money;
      // someone switched off isn't on the team any more.
      if (g.actor?.isRenter) return bad('This is for the business’s own team.', 403);
      const me: any = ID.test(String(g.actor?.uid || '')) ? (await db.doc(`tenants/${tenantId}/staff/${g.actor.uid}`).get()).data() : null;
      if (me && (me.isActive === false || me.status === 'archived' || me.archived === true)) return bad('This is for the business’s own team.', 403);
      teamMember = { id: String(g.actor?.uid || ''), name: String(g.actor?.name || 'A team member').slice(0, 60) };
      teamJob = jobDef(me?.job)?.id || '';
      kitchenSide = !!g.actor?.isTenantOwner || !!g.actor?.isManager || KITCHEN_SIDE.includes(teamJob as any) || (!teamJob && ['kitchen', 'bar'].includes(jobOf(me)));
      if ((action === 'allergyNoted' || action === 'count' || action === 'floorNote') && !kitchenSide) return bad(action === 'count' ? 'Tonight’s counts are set by the kitchen. Ask a cook or a manager.' : action === 'floorNote' ? 'Telling the floor is for the kitchen: a cook, expo or a manager.' : 'Allergy noted is for the kitchen: a cook or expo taps it. Ask them, or a manager.', 403);
      screen = { ref: null, name: teamMember.name, passes: {} };
    }
    if (!screen) {
      // Guessing keys gets nowhere, but it isn't free to answer: a few dozen wrong tries an hour from one place.
      const slow = await limitPublic(req, 'kitchen_key', tenantId, { perHour: 60, perDay: 2000 }); if (slow) return slow;
      return bad('This screen isn’t set up, or was stopped. A manager can set it up again here.', 401);
    }

    if (action === 'forget') {
      await screen.ref.set({ revokedAt: new Date().toISOString() }, { merge: true });
      // A host stand tablet stopping itself ends its own sign-in too.
      if (screen.kind === 'host' && !(await endSignIn(`portal:${tenantId}:screen_${screen.ref.id}`))) {
        return ok({ warning: 'This tablet is stopped, but its sign-in couldn’t be ended just now. A manager can stop it again from the kitchen screen’s setup to be sure.' });
      }
      return ok();
    }
    // A drive-thru screen's key is for the lane (api/counter): here it can only check a PIN (the lane's "Who's working?").
    // The order board's can do nothing here at all.
    // (Only the kitchen's own kinds work here: a kitchen screen or a floor tablet; a drive-thru lane only for a PIN. Any
    // other kind, including one added later, is refused. A team member signed in has no screen kind.)
    if (screen.ref && !(screen.kind === 'kitchen' || screen.kind === 'floor' || (screen.kind === 'drive-thru' && action === 'pin'))) return bad('This screen isn’t set up for the kitchen. A manager can set it up here.', 401);

    // A paused or closed business has its kitchen screen closed too (as the page itself is, app/kds layout).
    const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
    if (accessLockOf(tenant).locked) return NextResponse.json({ ok: false, closed: true, error: 'The kitchen screen is closed for now. The business owner can tell you more.' }, { status: 403 });
    // …and while neither tool it comes with (Lounge & hospitality, Classes & events) is part of the plan (lib/tool-lock).
    // Handing over or canceling what's already been ordered still works (the desk's "Delivered" is this same step), so an
    // order taken before the plan changed is never stuck.
    const settling = (action === 'act' || action === 'bump') && ['deliver', 'carry', 'drop', 'cancel', 'release'].includes(String(b.step || ''));
    if (!settling) { const locked = toolLocked(tenant, ['hospitality', 'classes_events']); if (locked) return locked; }

    if (action === 'tickets') {
      const T = `tenants/${tenantId}`;
      // With more than one location: this screen's (or, signed in on a device, the one picked) only (lib/here-server), its
      // day on its own clock when it keeps one.
      const here = await hereFor(db, tenantId, { screen, asked: b.locationId, memberId: teamMember?.id || null });
      const hereTenant = await zonedHere(db, tenantId, tenant, here);
      const tz = tenantTimeZone(hereTenant);
      const since = startOfDay(todayIn(tz), tz).toISOString();
      const [la, ka, lt, kt] = await Promise.all([
        db.collection(`${T}/refreshmentRequests`).where('status', 'in', [...ACTIVE_STATUSES]).limit(1500).get(),
        db.collection(`${T}/kdsTickets`).where('status', 'in', [...ACTIVE_STATUSES]).limit(1500).get(),
        db.collection(`${T}/refreshmentRequests`).where('requestedAt', '>=', since).orderBy('requestedAt').limit(1500).get().catch(() => ({ docs: [] as any[] })),
        db.collection(`${T}/kdsTickets`).where('createdAt', '>=', since).orderBy('createdAt').limit(1500).get().catch(() => ({ docs: [] as any[] })),
      ]);
      const eventId = b.eventId && ID.test(String(b.eventId)) ? String(b.eventId) : null;
      // Lounge orders show here only when the kitchen makes them (lib/kitchen loungeMaker); otherwise the desk does.
      const lounge = loungeMaker(tenant) === 'kitchen' ? la.docs.map((d: any) => ticketFrom({ ...d.data(), id: d.id }, 'refreshmentRequests')) : [];
      let tickets = [...lounge, ...ka.docs.map((d: any) => ticketFrom({ ...d.data(), id: d.id }, 'kdsTickets'))];
      if (eventId) tickets = tickets.filter((t) => t.eventId === eventId);
      if (here) tickets = tickets.filter((t: any) => atHere(t, here));
      // With two ordering lanes that merge (lib/drive-lanes), each drive-thru order's place in the line to the window and
      // its lane, so the kitchen bags in the order cars reach the window. (Only then, and only with a drive-thru ticket up.)
      if (lanesOf(tenant) === 2 && tickets.some((t) => t.channel === 'drive-thru' && t.status !== 'delivered' && t.status !== 'cancelled')) {
        // (Read once every few seconds for the business, however many kitchen screens ask.)
        // (Each location's own window line, with more than one.)
        const pk = `${tenantId}|${here || ''}`; let pc = placesCache.get(pk);
        if (!pc || Date.now() - pc.at > 2500) {
          const carSnap = await db.collection(`${T}/driveThruCars`).where('stage', 'in', ['pay', 'pickup']).limit(300).get().catch(() => ({ docs: [] as any[] }));
          pc = { at: Date.now(), places: windowPlaces(carSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })).filter((c: any) => atHere(c, here)), true) };
          placesCache.set(pk, pc); if (placesCache.size > 500) placesCache.delete(placesCache.keys().next().value as string);
        }
        const places = pc.places;
        for (const t of tickets) { const p = t.channel === 'drive-thru' && t.orderId ? places.get(t.orderId) : null; if (p) { t.windowPlace = p.place; t.lane = p.lane; } }
      }
      // A table's held courses, not fired yet (lib/table-service): shown as coming, never started. A day old at most.
      const cutoff = new Date(Date.now() - 16 * 3600000).toISOString();
      const unfiredAll = eventId ? [] : (await db.collection(`${T}/kdsTickets`).where('status', '==', 'unfired').limit(400).get().catch(() => ({ docs: [] as any[] }))).docs
        .map((d: any) => ticketFrom({ ...d.data(), id: d.id }, 'kdsTickets'));
      // One left behind (a table that left without firing it) is taken off for good, so the held list never fills up.
      const stale = unfiredAll.filter((t: any) => String(t.at) < cutoff).slice(0, 50);
      if (stale.length) await Promise.all(stale.map((t: any) => db.doc(`${T}/kdsTickets/${t.id}`).set({ status: 'cancelled', cancelledAt: new Date().toISOString(), cancelReason: 'never fired' }, { merge: true }).catch(() => {})));
      const unfired = unfiredAll.filter((t: any) => String(t.at) >= cutoff && atHere(t, here));
      // What's being said at a drive-thru speaker before it's sent (lib/lane-entry): in a rush, or always, as the business
      // sets it. Only shown: no ticket, nothing from stock. (Not for a business with no drive-thru.)
      const earlyMode = earlyModeOf(tenant);
      const early: (EarlyOrder & { lines: (EarlyOrder['lines'][number] & { madeAt?: string })[] })[] = [];
      if (!eventId && earlyMode !== 'off' && (tenant.driveThru || tickets.some((t) => t.channel === 'drive-thru'))) {
        // (This screen's location's lanes, with more than one: its own rush.)
        const line = await lineNow(db, tenantId, tenant, { withOrders: true, at: here }).catch(() => null);
        if (line && showEarly(earlyMode, line.rush)) early.push(...line.ordering.filter((x: any) => atHere(x, here)).map((x) => ({ ...x, lines: x.lines.map((l) => ({ ...l })) })));
      }
      // The items they use: a picture and what each is made of (for the label), nothing about cost.
      const ids = Array.from(new Set([...tickets, ...unfired, ...early.flatMap((e) => e.lines)].map((t) => String(t.itemId || '')).filter((x) => ID.test(x)))).slice(0, 150);
      const docs = ids.length ? await db.getAll(...ids.map((i) => db.doc(`${T}/inventory/${i}`))) : [];
      // Which station makes each (lib/table-service): its own, else worked out from the item, so every screen agrees.
      const stations = stationsOf(tenant);
      const raw = new Map<string, any>(docs.map((d: any) => [d.id, d.data() || {}]));
      for (const t of [...tickets, ...unfired]) if (!t.madeAt || !stations.includes(t.madeAt)) t.madeAt = stationOfItem(raw.get(String(t.itemId || '')) || {}, stations);
      for (const e of early) for (const l of e.lines) l.madeAt = stationOfItem(raw.get(l.itemId) || {}, stations);
      const items: Record<string, any> = {};
      for (const d of docs) { const x: any = d.data(); if (!x) continue; items[d.id] = { id: d.id, name: String(x.name || ''), imageUrl: x.imageUrl || null, unit: x.unit || null, formula: (Array.isArray(x.formula) ? x.formula : []).map((f: any) => (f?.measure && num(f.amount) > 0
        // As the cook measures it (2 tbsp, 6 oz), when the recipe was written that way (lib/kitchen-units).
        ? { id: f.id, name: String(f.name || ''), quantityUsed: num(f.amount), unit: String(f.measure) } : { id: f.id, name: String(f.name || ''), quantityUsed: num(f.quantityUsed), unit: String(f.unit || '') })) }; }
      const today = [...lt.docs, ...kt.docs.filter((d: any) => d.data()?.status !== 'unpaid' && atHere(d.data(), here))].map((d: any) => { const x: any = d.data() || {}; return { status: String(x.status || ''), at: String(x.requestedAt || x.createdAt || ''), deliveredAt: x.deliveredAt || null, item: String(x.itemName || x.menuItemName || '') }; });
      // What's held right now, what the menu says can be, and today's waste from it.
      const [heldSnap, holdItems, tossedSnap] = await Promise.all([
        db.collection(`${T}/holdingBins`).where('status', '==', 'held').limit(200).get(),
        db.collection(`${T}/inventory`).where('type', '==', 'refreshment').limit(400).get(),
        db.collection(`${T}/holdingBins`).where('tossedAt', '>=', since).limit(400).get().catch(() => ({ docs: [] as any[] })),
      ]);
      const holds = heldSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })).sort((a: any, c: any) => String(a.startedAt).localeCompare(String(c.startedAt)));
      const holdable = holdItems.docs.map((d: any) => ({ id: d.id, x: d.data() || {} })).filter((r: any) => isMenuItem(r.x) && holdMinutesOf(r.x) > 0)
        .map((r: any) => ({ id: r.id, name: String(r.x.name || 'Item').slice(0, 80), holdMinutes: holdMinutesOf(r.x), batchSize: batchSizeOf(r.x), makeSeconds: makeSecondsOf(r.x) })).sort((a: any, c: any) => a.name.localeCompare(c.name));
      // Cook ahead (lib/cook-ahead): what to have ready, and by when, from a usual day like today and what's held now.
      // A guess the screen says is one; a read that doesn't go through just leaves it off.
      const cook = holdable.length ? await (await import('@/lib/cook-ahead-server')).cookAheadSoon(db, T, tenant, holdable, holds as any, Date.now(), (p) => after(p)).catch(() => []) : [];
      const tossedToday = tossedSnap.docs.reduce((n: number, d: any) => n + num((d.data() || {}).tossedQty), 0);
      // Tonight's counts (lib/dish-counts), from the menu just read: one at zero is sold out on every menu now.
      // (This screen's location's own, with more than one: sold out there only at zero.)
      const counts = (await liveCounts(db, tenantId, hereTenant, holdItems.docs.map((d: any) => ({ id: d.id, x: d.data() || {} })).filter((r: any) => isMenuItem(r.x)), { at: here }).catch(() => ({ rows: [] as any[] }))).rows;
      const place = here ? (await bizLocationsOf(db, tenantId)).find((l) => l.id === here)?.name || null : null;
      // The printers that print tickets, and whether each is answering (lib/printing-server): the screen says when one isn't.
      const PS = await import('@/lib/printing-server');
      const printers = PS.printerSummary(await PS.printersCached(db, T).catch(() => []), Date.now(), tz).filter((p) => p.tickets).map((p) => ({ name: p.name, stations: p.stations, ok: p.ok, words: p.words }));
      // How far behind the kitchen is (lib/kitchen-pace): the host stand and ordering ahead are counting it.
      const pace = await paceNow(db, T, tenant);
      return ok({ counts, place, finishTogether: finishTogetherOn(tenant), screen: screen.name, business: { name: String(tenant.name || tenant.businessName || 'Kitchen'), timeZone: tz }, tickets, unfired, early, stations, items, today, holds, holdable, tossedToday, cook, printers,
        pace: pace.level === 'calm' ? null : { behindMin: pace.behindMin, level: pace.level },
        // What the kitchen told the floor, still up (lib/floor-word), so the screen can change or clear it.
        floorNote: (await floorWordNow(db, tenantId, hereTenant, { at: here, house: tenant }).catch(() => ({ note: null }))).note, now: new Date().toISOString() });
    }

    if (action === 'pin') {
      const pin = String(b.pin || '');
      if (!validPin(pin)) return bad('Enter a 4-digit PIN.');
      const ticket = await beginPinAttempt(db, tenantId);
      if (ticket === null) return bad('Too many wrong PINs. Wait 15 minutes, or ask a manager.', 423);
      const hit = await findStaffByPin(db, tenantId, pin);
      await endPinAttempt(db, tenantId, ticket, !!hit);
      if (!hit) return bad('That PIN isn’t right.', 403);
      const pass = randomBytes(24).toString('hex'); const nowMs = Date.now();
      // This pass added on its own (two people signing in at once each keep theirs), and passes that have run out removed.
      const patch: any = { [`passes.${hash(pass)}`]: { id: hit.id, name: hit.name, exp: nowMs + PASS_MS } };
      // …and, past a few dozen still good, the oldest of those too (the screen's record stays small).
      const live = Object.entries(screen.passes as Record<string, { id: string; name: string; exp: number }>).filter(([h, x]) => Number(x?.exp) > nowMs && /^[0-9a-f]{64}$/.test(h)).sort((a, b2) => Number(a[1].exp) - Number(b2[1].exp));
      const drop = [...Object.entries(screen.passes as Record<string, { id: string; name: string; exp: number }>).filter(([h, x]) => !(Number(x?.exp) > nowMs) && /^[0-9a-f]{64}$/.test(h)), ...live.slice(0, Math.max(0, live.length - (MAX_PASSES - 1)))];
      for (const [h] of drop) patch[`passes.${h}`] = FieldValue.delete();
      await screen.ref.update(patch);
      return ok({ staff: { id: hit.id, name: hit.name }, pass });
    }

    // Who's working comes only from a pass this route gave (a PIN checked here), never from a name the screen sends; and
    // only while they're still on the team.
    let staff = teamMember || staffOf(screen, b.staffPass);
    if (staff && !teamMember) { const st: any = ID.test(staff.id) ? (await db.doc(`tenants/${tenantId}/staff/${staff.id}`).get()).data() : null; if (offTeam(st)) staff = null; }
    const staffOk = b.staffPass && !teamMember ? !!staff : undefined;   // a pass that no longer counts: the screen stops showing that name

    // With more than one location: the menu as this screen's location sees it, and its sold out here or everywhere
    // (lib/menu-choices outWhere; design board "Sold out here or everywhere").
    const soldHere = action === 'menu' || action === 'soldout' ? await hereFor(db, tenantId, { screen, asked: b.locationId, memberId: teamMember?.id || null }) : null;
    const soldHereName = soldHere ? (await bizLocationsOf(db, tenantId)).find((l) => l.id === soldHere)?.name || null : null;
    if (action === 'menu') return ok({ menu: await readMenu(db, tenantId, soldHere), here: soldHere ? { id: soldHere, name: soldHereName } : null, staffOk });
    // Food safety (lib/food-safety): today's readings and the batches still cooling, each with its next mark; a reading
    // taken here carries a person's name (a PIN on a shared tablet), like the dish machine's.
    if (action === 'safety' || action === 'safetyLog' || action === 'coolCheck') {
      const FS = await import('@/lib/food-safety-server');
      if (action === 'safety') return ok({ ...(await FS.todaySafety(db, tenantId, tenant)), staffOk });
      if (teamMember && !kitchenSide) return bad('Food safety readings are the kitchen’s. Ask a cook or a manager.', 403);
      if (!staff) return NextResponse.json({ ok: false, code: 'pin', error: 'Enter your PIN first, so the log shows who took the reading.', staffOk }, { status: 409 });
      try {
        const who = { name: staff.name, staffId: staff.id || null };
        const log = action === 'safetyLog' ? await FS.recordLog(db, tenantId, tenant, b, who) : await FS.coolCheck(db, tenantId, tenant, String(b.logId || ''), b.tempF, b.done, who);
        return ok({ log, staffOk });
      } catch (e: any) { if (e instanceof FS.SafetyStop) return bad(e.msg, e.status); throw e; }
    }
    // Closing the night (lib/night-close): the kitchen's and the bar's items on tonight's checklist, ticked or read here.
    if (action === 'closing' || action === 'closingCheck') {
      const { closeSettingsOf } = await import('@/lib/night-close'); const { closeId, tonight, recordCheck } = await import('@/lib/night-close-server');
      // (With more than one location: this screen's location's own checklist, on its own clock.)
      const closeAt = await hereFor(db, tenantId, { screen, asked: b.locationId, memberId: teamMember?.id || null });
      const closeTenant = await zonedHere(db, tenantId, tenant, closeAt);
      const T = `tenants/${tenantId}`; const day = tonight(closeTenant);
      if (action === 'closingCheck') {
        // On their own phone, each checks their own part: the kitchen side all of the back's, the dish pit its own, the
        // barback the bar's, anyone else what's for anyone.
        const areas: ('kitchen' | 'bar' | 'dish' | 'anyone')[] = !teamMember || kitchenSide ? ['kitchen', 'bar', 'dish', 'anyone'] : teamJob === 'dishwasher' ? ['dish', 'anyone'] : teamJob === 'barback' ? ['bar', 'anyone'] : ['anyone'];
        const item = closeSettingsOf(tenant).items.find((i) => i.id === String(b.itemId || ''));
        if (teamMember && item && item.area !== 'front' && !areas.includes(item.area as any)) return bad(`That one is checked by the ${item.area === 'dish' ? 'dish pit' : item.area === 'bar' ? 'bar' : 'kitchen'}.`, 403);
        const r = await recordCheck(db, T, closeTenant, day, String(b.itemId || ''), { done: b.done, value: b.value, note: b.note }, staff?.name || screen.name, areas, closeAt);
        return r.ok ? ok({ mark: r.mark }) : bad(r.error, r.status || 400);
      }
      const cur: any = (await db.doc(`${T}/nightCloses/${closeId(day, closeAt)}`).get()).data() || {};
      return ok({ day, closed: cur.status === 'closed', items: closeSettingsOf(tenant).items.filter((i) => i.area !== 'front'), checks: cur.checks || {} });
    }
    if (action === 'soldout') {
      const r: any = await setSoldOut(db, tenantId, { itemId: b.itemId, groupId: b.groupId, optionId: b.optionId, out: b.out, where: b.where }, staff?.name || screen.name, soldHere);
      if (r.ok) forgetWord(tenantId);
      return r.ok ? ok({ item: r.item, staffOk }) : bad(r.error, r.status);
    }

    if (action === 'hold' || action === 'holdUse' || action === 'holdToss' || action === 'fromHold') {
      const T = `tenants/${tenantId}`; const nowIso = new Date().toISOString(); const nowMs = Date.now();
      const who = staff?.name || screen.name;
      if (action === 'hold') {
        const itemId = String(b.itemId || ''); if (!ID.test(itemId)) return bad('Which item?');
        const x: any = (await db.doc(`${T}/inventory/${itemId}`).get()).data();
        if (!isMenuItem(x) || holdMinutesOf(x) <= 0) return bad('That item isn’t held. Set a holding time for it on the Menu page.', 404);
        const qty = b.quantity === undefined || b.quantity === null ? batchSizeOf(x) : Math.floor(num(b.quantity));
        if (!(qty >= 1 && qty <= 200)) return bad('How many? Between 1 and 200.');
        const ref = db.collection(`${T}/holdingBins`).doc();
        const bin = { id: ref.id, itemId, name: String(x.name || 'Item').slice(0, 80), quantity: qty, made: qty, startedAt: nowIso, expiresAt: new Date(nowMs + holdMinutesOf(x) * 60000).toISOString(), startedBy: who, status: 'held' };
        await ref.set(bin);
        return ok({ bin, staffOk });
      }
      if (action === 'fromHold') {
        const col = String(b.col || '') as KitchenCol; const id = String(b.id || ''); const binId = String(b.binId || '');
        if (!COLS.includes(col) || !ID.test(id) || !ID.test(binId)) return bad('Which ticket, and which batch?');
        const tRef = db.doc(`${T}/${col}/${id}`); const bRef = db.doc(`${T}/holdingBins/${binId}`);
        const severalHere = await severalLocations(db, tenantId);
        const r: any = await db.runTransaction(async (tx: any) => {
          const t: any = (await tx.get(tRef)).data(); const bin: any = (await tx.get(bRef)).data();
          if (!t) return { error: 'That ticket is gone.', status: 404 };
          if (!canStep(String(t.status), 'ready')) return { already: true };
          if (needsAllergyNote(ticketFrom({ ...t, id }, col))) return { error: 'This one has an allergy on it. Tap Allergy noted first.', status: 409 };
          const check = col === 'kdsTickets' ? await tableAllergyCheck(tx, db, T, { ...t, id }) : null;
          if (check) { tx.set(tRef, check, { merge: true }); return { error: CHANGED, status: 409 }; }
          if (!bin || bin.status !== 'held') return { error: 'That batch is gone. Make it fresh.', status: 409 };
          if (binState(bin, nowMs).state === 'expired') return { error: 'That batch is past its holding time. Throw it out and make it fresh.', status: 409 };
          const qty = Math.max(1, Math.round(num(t.quantity) || 1));
          if (String(t.itemId || t.menuItemId || '') !== bin.itemId) return { error: 'That batch is for something else.', status: 400 };
          if (num(bin.quantity) < qty) return { error: `Only ${num(bin.quantity)} left in that batch.`, status: 409 };
          // A table's, the desk's or an event's dish from the batch uses up its portion now, as one made fresh would (a
          // counter order took its own when it was sent; a lounge order takes its own as it's delivered).
          const takes = col === 'kdsTickets' && !t.channel && t.partsUsed !== true;
          const made = takes ? await readRecipeParts(tx, db, T, bin.itemId, qty) : [];
          const place = takes && severalHere ? await ticketPlace(tx, db, T, t) : null;
          const left = num(bin.quantity) - qty;
          tx.set(bRef, { quantity: left, ...(left === 0 ? { status: 'used', usedUpAt: nowIso } : {}) }, { merge: true });
          tx.set(tRef, { status: 'ready', readyAt: nowIso, fromHold: binId, ...(takes ? { partsUsed: true } : {}), ...(t.claimedBy ? {} : { claimedBy: { staffId: staff?.id || null, name: who, via: screen.name } }) }, { merge: true });
          if (takes) takeParts(tx, db, T, made, { type: 'used', reason: `Made: ${String(t.menuItemName || bin.name || 'item').slice(0, 60)} ×${qty}, from a held batch`, actorId: staff?.id || 'kitchen', actorName: who, ref: { kind: 'order', id }, at: place });
          return { ok: true, left };
        });
        if (r.error) return NextResponse.json({ ok: false, error: r.error, staffOk }, { status: r.status || 400 });
        if (!r.already && col === 'kdsTickets') { await tellPassReady(db, tenantId, id); await textWhenTicketsReady(db, tenantId, [id]); await labelsWhenReady(db, tenantId, [id]); }
        return ok({ already: !!r.already, left: r.left ?? null, staffOk });
      }
      const binId = String(b.binId || ''); if (!ID.test(binId)) return bad('Which batch?');
      const bRef = db.doc(`${T}/holdingBins/${binId}`);
      // (A batch thrown out comes off the kitchen's own location, with more than one: lib/store-stock.)
      const binAt = action === 'holdToss' ? await hereFor(db, tenantId, { screen, asked: b.locationId, memberId: teamMember?.id || null }) : null;
      const r: any = await db.runTransaction(async (tx: any) => {
        const bin: any = (await tx.get(bRef)).data();
        if (!bin || bin.status !== 'held') return { already: true };
        if (action === 'holdToss') {
          // What's thrown out was made: its portions' ingredients come off as waste (lib/recipe-stock-server), and the
          // batch is kept for the day's waste (lib/food-cost).
          const tossed = await readRecipeParts(tx, db, T, String(bin.itemId || ''), num(bin.quantity));
          tx.set(bRef, { status: 'tossed', tossedAt: nowIso, tossedQty: num(bin.quantity), tossedBy: who, quantity: 0 }, { merge: true });
          takeParts(tx, db, T, tossed, { type: 'spoiled', reason: `Thrown out: ${num(bin.quantity)} of ${String(bin.name || 'a batch').slice(0, 60)}, past its holding time`, actorId: staff?.id || 'kitchen', actorName: who, ref: { kind: 'order', id: binId }, at: binAt });
          return { ok: true, left: 0 };
        }
        const qty = Math.floor(num(b.quantity));
        if (!(qty >= 1 && qty <= 200)) return { error: 'How many? Between 1 and 200.', status: 400 };
        if (binState(bin, nowMs).state === 'expired') return { error: 'That batch is past its holding time. Throw it out.', status: 409 };
        if (num(bin.quantity) < qty) return { error: `Only ${num(bin.quantity)} left in that batch.`, status: 409 };
        const left = num(bin.quantity) - qty;
        tx.set(bRef, { quantity: left, ...(left === 0 ? { status: 'used', usedUpAt: nowIso } : {}) }, { merge: true });
        return { ok: true, left };
      });
      if (r.error) return NextResponse.json({ ok: false, error: r.error, staffOk }, { status: r.status || 400 });
      return ok({ already: !!r.already, left: r.left ?? null, staffOk });
    }

    // "Allergy noted": the station has seen the allergy on this ticket and will make it safe. Kept with who and when; a
    // ticket whose allergy changes after that asks again (lib/allergens ticketAllergyPatch).
    if (action === 'allergyNoted') {
      const col = String(b.col || '') as KitchenCol; const id = String(b.id || '');
      if (col !== 'kdsTickets' || !ID.test(id)) return bad('That isn’t a kitchen ticket.');
      if (typeof b.seen !== 'string') return bad('Refresh the screen, then tap Allergy noted again.');
      const tRef = db.doc(`tenants/${tenantId}/kdsTickets/${id}`); const who = staff?.name || screen.name; const at = new Date().toISOString();
      const r: any = await db.runTransaction(async (tx: any) => {
        const t: any = (await tx.get(tRef)).data();
        if (!t) return { error: 'That ticket is gone.', status: 404 };
        if (!['unfired', 'pending', 'in_progress', 'ready'].includes(String(t.status || ''))) return { already: true };
        if (t.allergyNotedAt) return { already: true, by: t.allergyNotedBy || null };
        const check = await tableAllergyCheck(tx, db, `tenants/${tenantId}`, { ...t, id });
        if (check) { tx.set(tRef, check, { merge: true }); return { error: CHANGED, status: 409, changed: true }; }
        // The allergy changed since the screen showed it (a server added one): look again before saying it's seen.
        if (allergySig(t) !== b.seen) return { error: 'The allergy on this ticket just changed. Read it again, then tap Allergy noted.', status: 409, changed: true };
        tx.set(tRef, { allergyNotedAt: at, allergyNotedBy: who }, { merge: true });
        return { ok: true, by: who };
      });
      if (r.error) return NextResponse.json({ ok: false, error: r.error, staffOk }, { status: r.status || 400 });
      return ok({ already: !!r.already, by: r.by || null, at, staffOk });
    }

    // Tonight's number for a dish (lib/dish-counts): the kitchen knows how many it made.
    if (action === 'count') {
      // (This screen's location's own number, with more than one, on its own clock.)
      const countAt = await hereFor(db, tenantId, { screen, asked: b.locationId, memberId: teamMember?.id || null });
      const countTenant = await zonedHere(db, tenantId, tenant, countAt);
      const r = await setTonightCount(db, tenantId, countTenant, b.itemId, b.value, staff?.name || screen.name, countAt);
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error, staffOk }, { status: r.status });
      const c = await liveCounts(db, tenantId, countTenant, undefined, { fresh: true, at: countAt }).catch(() => ({ rows: [] as any[] }));
      forgetWord(tenantId);
      return ok({ counts: c.rows, staffOk });
    }

    // The kitchen tells the floor (lib/floor-word-server): every phone on the floor tonight buzzes once. `text: null` clears it.
    if (action === 'floorNote') {
      // A new message buzzes the whole floor: one every 20 seconds a business at most.
      if (b.text !== null && Date.now() - (noteSent.get(tenantId) || 0) < 20000) return NextResponse.json({ ok: false, error: 'The floor just heard from the kitchen. Wait a few seconds before sending another.', staffOk }, { status: 429 });
      const r = await setFloorNote(db, tenantId, tenant, b.text === null ? null : b.text, staff?.name || screen.name);
      if (r.ok && b.text !== null) { noteSent.set(tenantId, Date.now()); if (noteSent.size > 2000) noteSent.clear(); }
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error, staffOk }, { status: 400 });
      return ok({ note: r.note, told: r.told, staffOk });
    }

    if (action === 'act') {
      const col = String(b.col || '') as KitchenCol; const id = String(b.id || ''); const step = String(b.step || '') as KitchenStep;
      if (!COLS.includes(col) || !ID.test(id) || !STEPS.includes(step)) return bad('That isn’t a ticket.');
      const r: any = await act(db, tenantId, screen, col, id, step, staff, idCheckOf(b.idCheck));
      // `allergy`: held for "Allergy noted", so a screen without that button (the floor, the desk) can say who to ask.
      // `idNeeded`: held for an ID check (the age it needs), which the screen asks for and sends with the step again.
      if (r.error) return NextResponse.json({ ok: false, error: r.error, ...(r.allergy ? { allergy: true } : {}), ...(r.idNeeded ? { idNeeded: r.idNeeded, item: r.item } : {}), staffOk }, { status: r.status || 400 });
      if (step === 'ready' && col === 'kdsTickets' && !r.already) await tellPassReady(db, tenantId, id);
      // An order all ready now: the text its guest asked for (lib/ready-text); all picked up first, their number goes.
      if ((step === 'ready' || step === 'deliver') && col === 'kdsTickets' && !r.already) await textWhenTicketsReady(db, tenantId, [id]);
      // An order all made now: its bag labels print, once, on the bag-label printer (lib/food-bags-server).
      if (step === 'ready' && col === 'kdsTickets' && !r.already) await labelsWhenReady(db, tenantId, [id]);
      if (step === 'deliver' && col === 'kdsTickets' && !r.already) await runsDone(db, `tenants/${tenantId}`, [id], staff?.name || screen.name);
      return ok({ ...r, staffOk });
    }

    if (action === 'bump') {
      const step = String(b.step || '') as KitchenStep;
      if (!['ready', 'deliver'].includes(step)) return bad('Ready or served only.');
      const list = (Array.isArray(b.tickets) ? b.tickets : []).slice(0, 120).filter((t: any) => COLS.includes(t?.col) && ID.test(String(t?.id || '')));
      let moved = 0, failed = 0, allergy = 0, idNeeded = 0;
      // A ticket that's gone isn't a failure; one waiting on "Allergy noted", or on an ID check (each is handed over on its
      // own, with the check), is counted on its own, so the screen says so.
      const tally = (r: any) => { if (r?.allergy) allergy++; else if (r?.idNeeded) idNeeded++; else if (!r || (r.error && r.status !== 404)) failed++; else if (r.ok && !r.already) moved++; };
      const run = (t: any) => act(db, tenantId, screen, t.col, String(t.id), step, staff).catch(() => null);
      // Event and table tickets a few at a time, so a big course is quick. Lounge orders one by one: they share the
      // shelf, and several at once on the same item would only wait on each other (or give up).
      const kitchen = list.filter((t: any) => t.col === 'kdsTickets'), lounge = list.filter((t: any) => t.col === 'refreshmentRequests');
      const readied: string[] = [];   // (one buzz a table's course: lib/floor-buzz tellPassReadyMany)
      // (The kitchen tickets this moved, so the screen can bring them back: lib/bump-bar Recall.)
      const movedIds: string[] = [];
      for (let i = 0; i < kitchen.length; i += 8) (await Promise.all(kitchen.slice(i, i + 8).map(async (t: any) => { const r = await run(t); if (r?.ok && !r.already) { movedIds.push(String(t.id)); if (step === 'ready') readied.push(String(t.id)); } return r; }))).forEach(tally);
      for (const t of lounge) tally(await run(t));
      // A table's course all ready at the pass: its server hears (lib/floor-buzz), once.
      await tellPassReadyMany(db, tenantId, readied);
      // Orders all ready now: the texts their guests asked for, once each (lib/ready-text).
      if (kitchen.length) await textWhenTicketsReady(db, tenantId, step === 'ready' ? readied : kitchen.map((t: any) => String(t.id)));
      // …and their bag labels, once each (lib/food-bags-server).
      if (step === 'ready' && readied.length) await labelsWhenReady(db, tenantId, readied);
      // Plates sent out: a run called for them is done (lib/back-calls-server).
      if (step === 'deliver' && kitchen.length) await runsDone(db, `tenants/${tenantId}`, kitchen.map((t: any) => String(t.id)), staff?.name || screen.name);
      return ok({ moved, failed, allergy, idNeeded, of: list.length, movedIds, staffOk });
    }

    // Recall (lib/bump-bar; design board "A bump bar at each station"): what this screen just moved, brought back. One marked
    // ready goes back to being made, one marked out back to ready, within 10 minutes, and never once its order was handed
    // over or its table's check closed. Kitchen tickets only (a lounge order's stock and money move as it's delivered).
    // `from`: the step the screen took. A ticket moved on since by someone else is left as it is (lib/bump-bar canRecall).
    // What it already used stays used (it's made once), and a ready text already sent isn't sent again (lib/ready-text).
    // Readied again, its server hears again that it's up: that one is real. A runner's run already done stays done.
    if (action === 'recall') {
      const from = b.from === 'deliver' ? 'deliver' : b.from === 'ready' ? 'ready' : null;
      if (!from) return bad('Bring back what? Refresh the screen and try again.');
      const list = (Array.isArray(b.tickets) ? b.tickets : []).slice(0, 60).filter((t: any) => t?.col === 'kdsTickets' && ID.test(String(t?.id || '')));
      if (!list.length) return bad('Nothing to bring back.');
      const T = `tenants/${tenantId}`; const who = staff?.name || screen.name;
      const by = { staffId: staff?.id || null, name: who, via: screen.name };
      let back = 0, late = 0, handed = 0, gone = 0;
      const one = (id: string) => db.runTransaction(async (tx: any) => {
        const ref = db.doc(`${T}/kdsTickets/${id}`); const t: any = (await tx.get(ref)).data();
        if (!t) return 'gone';
        const can = canRecall(t, from, Date.now());
        if ('no' in can) return can.no === 'late' ? 'late' : 'gone';
        if (can.to === 'ready') {
          // Out already: not once it's been handed over (the order done) or its table's check closed.
          if (ID.test(String(t.orderId || ''))) { const o: any = (await tx.get(db.doc(`${T}/counterOrders/${t.orderId}`))).data(); if (!o || o.status !== 'sent') return 'handed'; }
          const v0 = String(t.visitId || '');
          if (ID.test(v0)) { const v: any = (await tx.get(db.doc(`${T}/appointments/${v0}`))).data(); if (!v || DONE_STATUSES.includes(String(v.status || ''))) return 'handed'; }
          tx.set(ref, { status: 'ready', deliveredAt: null, deliveredBy: null, recalledAt: new Date().toISOString(), recalledBy: by }, { merge: true });
        // (Back on the stove: nobody's carrying it out.)
        } else tx.set(ref, { status: 'in_progress', readyAt: null, carriedBy: null, carriedAt: null, recalledAt: new Date().toISOString(), recalledBy: by, ...(t.claimedBy ? {} : { claimedBy: by }) }, { merge: true });
        return 'back';
      }).catch((e: any) => { console.error('[kitchen] recall', e?.message); return 'failed'; });
      let failed = 0;
      for (let i = 0; i < list.length; i += 8) for (const r of await Promise.all(list.slice(i, i + 8).map((t: any) => one(String(t.id))))) {
        if (r === 'back') back++; else if (r === 'late') late++; else if (r === 'handed') handed++; else if (r === 'gone') gone++; else failed++;
      }
      return ok({ back, late, handed, gone, failed, of: list.length, staffOk });
    }

    return bad('Unknown action.');
  } catch (err) {
    console.error('[kitchen] failed', err);
    return bad('That didn’t go through. Try again.', 500);
  }
}
