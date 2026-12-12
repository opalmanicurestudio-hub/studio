// src/lib/walkin-change-server.ts — CHANGING THE VISIT WHILE WAITING (WK-06, round W2i). From their own link, until
// they're called, a walk-in changes their service, add-ons and who they'd like, and sees their place and wait before
// anything changes. Their place in line stays theirs (the line is by arrival, lib/walkin-line); what changes is how
// long it takes, who can take them, and so their wait. The row, their visit (so checkout prices the new service) and
// both copies of their link change together. Only services offered to walk-ins, and only people at work who do that
// service. A new service that needs a form they haven't signed isn't changed from here yet: they're asked to ask us.
// The business can turn this off (Settings, Check-in kiosk, Coming back). Walk-ins are never charged for changing.
import { FieldValue } from 'firebase-admin/firestore';
import { logAuditAdmin } from '@/lib/audit';
import { couldTake, readFloor, type Floor } from '@/lib/walkin-moments-server';
import { holdingForOf, isOpenWalkIn, isWorkingWalkIn, lineOrder, waitsOf } from '@/lib/walkin-line';
import { addOnsFor, cleanAddOns, isAddOn, MAX_ADD_ONS, sameGuestOf, seatMinutes, seatPrice, seatWords } from '@/lib/walkin-party';
import { rejoinRulesOf } from '@/lib/walkin-rejoin';
import { rejoinClosedFor } from '@/lib/walkin-rejoin-server';
import { outstandingForms } from '@/lib/walkin-forms-server';

const ID = /^[A-Za-z0-9_-]{1,200}$/;
const MAX_SERVICES = 40;
const firstOf = (v: unknown) => String(v ?? '').trim().split(/\s+/)[0]?.slice(0, 40) || '';
const photoOf = (s: any): string | null => { const u = String(s?.avatarUrl || s?.photoUrl || ''); return /^https:\/\//.test(u) ? u.slice(0, 600) : null; };
const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export type ChangeDraft = { serviceId: string; addOnIds: string[]; staffId: string | null };
type Guest = { tenantId: string; walkInId: string; ref: any; row: any; visitRef: any; tenant: any };
type No = { ok: false; error: string; status: number };
const no = (error: string, status = 409): No => ({ ok: false, error, status });

/** May they change their visit from their link now? Only while waiting (not called, not with someone), on their own
 *  place (a second service changes with the desk), and while the business allows it. */
function closedFor(g: Guest, row: any): string | null {
  if (rejoinClosedFor(g.tenant, 'link')) return 'Changes can’t be made from here right now. Please ask us.';
  if (!rejoinRulesOf(g.tenant).changeFromLink) return 'To change your visit, please ask us.';
  if (sameGuestOf(row)) return 'To change this part of your visit, please ask us.';
  if (String(row?.status || 'waiting') !== 'waiting') return isWorkingWalkIn(row?.status) ? 'You’re already with someone, so this can’t change now.' : 'It’s your turn now, so please ask us about any change.';
  return null;
}

/** A draft, cleaned: a live walk-in service, its add-ons (lib/walkin-party), and someone at work who does it, or anyone. */
export function cleanDraft(input: any): ChangeDraft | null {
  const serviceId = String(input?.serviceId || ''); if (!ID.test(serviceId)) return null;
  const addOnIds = (Array.isArray(input?.addOnIds) ? input.addOnIds : []).map(String).filter((x: string) => ID.test(x)).slice(0, MAX_ADD_ONS);
  const staffId = input?.staffId ? String(input.staffId) : null;
  return { serviceId, addOnIds, staffId: staffId && ID.test(staffId) ? staffId : null };
}

const offered = (s: any) => !!s && s.isActive !== false && s.walkInEnabled !== false && !isAddOn(s);

/** What they can choose from: services offered to walk-ins (with their add-ons), the people at work who do each, and
 *  what they have now. First names and photos only. */
export async function changeOptions(db: any, g: Guest, nowMs = Date.now()) {
  const row: any = { ...((await g.ref.get()).data() || {}), id: g.walkInId };
  const closed = closedFor(g, row); if (closed) return no(closed);
  const all = (await db.collection(`tenants/${g.tenantId}/services`).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const floor = await readFloor(db, g.tenantId, g.tenant, nowMs);
  const list = all.filter(offered).sort((a: any, b: any) => String(a.name || '').localeCompare(String(b.name || ''))).slice(0, MAX_SERVICES);
  const people = new Map<string, any>();
  const services = [];
  for (const s of list) {
    const takers = await couldTake(db, g.tenantId, g.tenant, floor, { serviceId: s.id }, nowMs);
    for (const p of takers) people.set(String(p.id), { id: String(p.id), first: firstOf(p.name) || 'Someone', photo: photoOf(p) });
    services.push({ id: String(s.id), name: String(s.name || 'Service').slice(0, 80), minutes: num(s.duration) > 0 ? num(s.duration) : 30, price: num(s.price),
      addOns: addOnsFor(s, all).map((a: any) => ({ id: String(a.id), name: String(a.name || '').slice(0, 60), minutes: Math.max(0, num(a.duration)), price: Math.max(0, num(a.price)) })),
      people: takers.map((p: any) => String(p.id)) });
  }
  const ids = (Array.isArray(row.addOnIds) ? row.addOnIds : []).map(String);
  return { ok: true as const, services, people: [...people.values()], current: { serviceId: String(row.serviceId || ''), addOnIds: ids, staffId: holdingForOf(row) || null } };
}

/** The change, checked against the business as it is now: the service, its add-ons and the person, with what it means. */
async function weigh(db: any, g: Guest, row: any, draft: ChangeDraft, floor: Floor, nowMs: number) {
  const svcSnap = await db.doc(`tenants/${g.tenantId}/services/${draft.serviceId}`).get().catch(() => null);
  const service: any = svcSnap?.exists ? { id: draft.serviceId, ...(svcSnap.data() || {}) } : null;
  if (!offered(service)) return no('That service isn’t offered to walk-ins right now.');
  const addDocs = await Promise.all(draft.addOnIds.map((id) => db.doc(`tenants/${g.tenantId}/services/${id}`).get().catch(() => null)));
  const addOns = cleanAddOns(draft.addOnIds, service, addDocs.filter((d: any) => d?.exists).map((d: any) => ({ id: d.id, ...(d.data() || {}) })));
  const takers = await couldTake(db, g.tenantId, g.tenant, floor, { serviceId: service.id }, nowMs);
  const who: any = draft.staffId ? takers.find((p: any) => String(p.id) === draft.staffId) || null : null;
  if (draft.staffId && !who) return no('That person isn’t taking that service today. Please choose someone else, or whoever’s free first.');
  // Whoever they're given now keeps them if they do the new service too, unless they've asked for someone else.
  const holder = String(row.staffId || ''); const asked = holdingForOf(row);
  const keep = !draft.staffId && holder && !asked && takers.some((p: any) => String(p.id) === holder) ? holder : '';
  const minutes = seatMinutes(service, addOns);
  const me = { ...row, id: g.walkInId, serviceId: service.id, estimatedDuration: minutes };
  const open = floor.rows.filter((r: any) => isOpenWalkIn(r.status)).map((r: any) => (String(r.id) === g.walkInId ? me : r));
  const queue = lineOrder(open); const i = queue.findIndex((r: any) => String(r.id) === g.walkInId);
  const working = floor.rows.filter((r: any) => isWorkingWalkIn(r.status));
  const providers = floor.staff.filter((s: any) => s.isActive !== false && s.acceptingWalkIns !== false && floor.atWork.has(String(s.id)));
  const waitMin = i >= 0 ? waitsOf(queue, working, providers, floor.rows.map((r: any) => (String(r.id) === g.walkInId ? me : r))).get(g.walkInId) ?? null : null;
  const withId = draft.staffId || keep; const person: any = withId ? floor.staff.find((s: any) => String(s.id) === withId) : null;
  return { ok: true as const, service, addOns, who, keep, minutes, waitMin, place: i >= 0 ? i + 1 : null,
    with: person ? { first: firstOf(person.name) || 'Your provider', photo: photoOf(person) } : null };
}

/** "With this change you'd be number 3, about 30 minutes, with Vy": what saving would mean, before anything changes. */
export async function changePreview(db: any, g: Guest, input: any, nowMs = Date.now()) {
  const draft = cleanDraft(input); if (!draft) return no('Please choose a service.', 400);
  const row: any = { ...((await g.ref.get()).data() || {}), id: g.walkInId };
  const closed = closedFor(g, row); if (closed) return no(closed);
  const floor = await readFloor(db, g.tenantId, g.tenant, nowMs);
  const w = await weigh(db, g, row, draft, floor, nowMs); if (!w.ok) return w;
  const forms = await outstandingForms(db, g.tenantId, w.service, String(row.clientId || ''), row.clientId ? ((await db.doc(`tenants/${g.tenantId}/clients/${row.clientId}`).get().catch(() => null))?.data?.() || null) : null, nowMs).catch(() => ({ outstandingIds: [] as string[] }));
  // (Compared as it would be saved: add-ons that don't go with the service are left off.)
  const same = draft.serviceId === String(row.serviceId || '') && w.addOns.map((a: any) => String(a.id)).sort().join() === (Array.isArray(row.addOnIds) ? row.addOnIds.map(String) : []).sort().join()
    && (draft.staffId || '') === (holdingForOf(row) || '');
  return { ok: true as const, same, place: w.place, waitMin: w.waitMin, minutes: w.minutes, price: seatPrice(w.service, w.addOns), words: seatWords(w.service, w.addOns).slice(0, 160),
    with: w.with, needsForm: forms.outstandingIds.length > 0 };
}

/** Save the change: the row, their visit and both copies of their link, read again and written together. */
export async function changeWalkIn(db: any, g: Guest, input: any, nowMs = Date.now()): Promise<{ ok: true } | No> {
  const draft = cleanDraft(input); if (!draft) return no('Please choose a service.', 400);
  const row0: any = { ...((await g.ref.get()).data() || {}), id: g.walkInId };
  if (String(row0.checkInToken || '') !== String(g.row.checkInToken || '')) return no('This link isn’t valid.', 404);
  const closed = closedFor(g, row0); if (closed) return no(closed);
  const floor = await readFloor(db, g.tenantId, g.tenant, nowMs);
  const w = await weigh(db, g, row0, draft, floor, nowMs); if (!w.ok) return w;
  const client: any = row0.clientId ? ((await db.doc(`tenants/${g.tenantId}/clients/${row0.clientId}`).get().catch(() => null))?.data?.() || null) : null;
  const forms = await outstandingForms(db, g.tenantId, w.service, String(row0.clientId || ''), client, nowMs).catch(() => ({ outstandingIds: [] as string[] }));
  if (forms.outstandingIds.length) return no('That service needs a form we don’t have from you yet, so it can’t be changed from here. Please ask us, and we’ll help.');
  const iso = new Date(nowMs).toISOString(); const svc = w.service; const name = String(svc.name || 'Service').slice(0, 80);
  const staffName = (id: string) => String(floor.staff.find((s: any) => String(s.id) === id)?.name || '').slice(0, 80) || null;
  const was = { serviceName: String(row0.serviceName || '').slice(0, 80) || null, addOnIds: Array.isArray(row0.addOnIds) ? row0.addOnIds.map(String) : [], staffId: holdingForOf(row0) || null };
  const ok = await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(g.ref)).data(); const visit: any = (await tx.get(g.visitRef)).data();
    // (Still waiting, on the same link, and not changed by another screen since it was read.)
    if (!cur || String(cur.checkInToken || '') !== String(row0.checkInToken || '') || String(cur.status || 'waiting') !== 'waiting' || String(cur.updatedAt || '') !== String(row0.updatedAt || '')) return false;
    const skipped = Array.isArray(cur.skippedBy) ? cur.skippedBy.map(String) : [];
    const who = w.who ? String(w.who.id) : '';
    const patch: any = {
      serviceId: svc.id, serviceIds: [svc.id, ...w.addOns.map((a: any) => String(a.id))], addOnIds: w.addOns.map((a: any) => String(a.id)), serviceName: name, estimatedDuration: w.minutes,
      ...(who ? { requestedStaffId: who, requestedStaffName: staffName(who), preferredStaffId: who, waitForPreferred: true, waitingForRequested: true, isRequested: true, staffId: who, staffName: staffName(who), assignedStaffId: null, skippedBy: skipped.filter((x: string) => x !== who) }
        : { requestedStaffId: null, requestedStaffName: null, preferredStaffId: null, waitForPreferred: false, waitingForRequested: false, isRequested: false,
            staffId: w.keep || null, staffName: w.keep ? staffName(w.keep) : null, assignedStaffId: w.keep ? cur.assignedStaffId || null : null }),
      // (Kept with the same person who has them on offer: the offer and its minute stay, so it still moves on if not taken.)
      ...(w.keep && String(cur.offerTo || '') === w.keep ? {} : { offerTo: null, offerUntil: null }), readyNow: false,
      // (A new service is a new quote: running behind is measured from now.)
      quotedWaitMin: w.waitMin, quotedAt: iso, behindToldAt: null, behindSeenAt: null,
      patchTestWarning: svc.requiresPatchTest === true ? (cur.patchTestWarning === true || !client?.lastPatchTest) : false,
      changedAt: iso, changedFrom: was, changeCount: FieldValue.increment(1), updatedAt: iso,
    };
    tx.set(g.ref, patch, { merge: true });
    if (visit) {
      const start = Date.parse(visit.startTime || '') || nowMs; const assigned = !!w.keep && String(visit.status || '') === 'confirmed';
      tx.set(g.visitRef, { serviceId: svc.id, serviceIds: patch.serviceIds, addOnIds: patch.addOnIds, serviceName: name, estimatedDuration: w.minutes, endTime: new Date(start + w.minutes * 60000).toISOString(),
        requestedStaffId: who || null, askedForStaffId: who || null, ...(assigned ? {} : { staffId: null, staffName: null, status: 'waiting', stage: 'waiting' }), updatedAt: iso,
        timeline: FieldValue.arrayUnion({ at: iso, kind: 'note', text: `Changed to ${seatWords(svc, w.addOns)}${who ? `, with ${firstOf(staffName(who))}` : ''}, from their link`, by: firstOf(cur.customerName || cur.clientName) || 'Guest', via: 'walk-in' }) }, { merge: true });
    }
    const token = String(cur.checkInToken || '');
    if (token) { const copy = { serviceId: svc.id, serviceIds: [svc.id], serviceName: name, estimatedDuration: w.minutes, staffId: who || w.keep || null, staffName: who ? staffName(who) : w.keep ? staffName(w.keep) : null, updatedAt: iso };
      tx.set(db.doc(`appointmentCheckIns/${token}`), copy, { merge: true }); tx.set(db.doc(`tenants/${g.tenantId}/appointmentCheckIns/${token}`), copy, { merge: true }); }
    return true;
  }).catch(() => false);
  if (!ok) return no('That changed a moment ago. Please look again and try once more.');
  const guest = String(row0.customerName || row0.clientName || 'A walk-in').slice(0, 80);
  await logAuditAdmin(db, g.tenantId, { action: 'walkin.changed', targetType: 'walkIn', targetId: g.walkInId,
    summary: `${guest} changed their visit from their link: ${was.serviceName || 'their service'} to ${seatWords(svc, w.addOns)}${w.who ? `, with ${firstOf(w.who.name)}` : ''}`,
    actor: { type: 'user', name: guest, role: 'client', via: 'check-in link' } } as any).catch(() => {});
  return { ok: true };
}
