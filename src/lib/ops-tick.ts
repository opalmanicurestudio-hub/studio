// src/lib/ops-tick.ts — THE HOUSEKEEPING STEP for stations, kits and linens (server only). For one business it:
//   1. reminds the right person about a station that still needs resetting (owner first, then managers),
//   2. closes out finished visits: a kit nobody scanned back goes to "needs cleaning"; the visit's linens go clean → dirty,
//   3. keeps the kit capacity on the business record up to date (booking reads it to avoid promising a kit that isn't there).
// It runs from the scheduled job AND from any open front desk (/api/desk/tick), so nothing depends on the schedule alone.
// Safe to run often and from several places: every step is once-per-visit or compares before it writes.
import { stageOf } from '@/lib/visit';
import { automationOn, noteAutomation } from '@/lib/automation-switches';
import { attendantIds } from '@/lib/attendant';
import { onTeam } from '@/lib/team-member';

export async function opsTick(db: any, tenantId: string, tenant: any, now = Date.now()): Promise<{ turnoverNudges: number; kitsReleased: number; linenVisits: number }> {
  const T = `tenants/${tenantId}`; const nowIso = new Date(now).toISOString(); const out = { turnoverNudges: 0, kitsReleased: 0, linenVisits: 0 };
  const rows = (snap: any) => snap.docs.map((d: any) => ({ id: d.id, ref: d.ref, ...(d.data() || {}) }));
  const [resources, kitsAll, linens] = await Promise.all([db.collection(`${T}/resources`).limit(200).get().then(rows), db.collection(`${T}/kits`).limit(400).get().then(rows), db.collection(`${T}/linens`).limit(100).get().then(rows)]);
  // Timers that move things on: contact times reached (a kit's cleanse completes itself) and steriliser cycles finished.
  try { await finishTimers(db, tenantId, now); } catch (e) { console.error('[ops-tick] timers', tenantId, e); }
  // Visits running behind: who and what they push back, and who to tell.
  try { const { delayTick } = await import('@/lib/delay-tick'); await delayTick(db, tenantId, tenant, now); } catch (e) { console.error('[ops-tick] delays', tenantId, e); }
  try { const { clockReminders } = await import('@/lib/clock-reminders'); await clockReminders(db, tenantId, tenant, now); } catch (e) { console.error('[ops-tick] clock reminders', tenantId, e); }
  // Suggestions the business chose to send on their own (lib/suggestion-tick): "Where are you?" and "Your visit is at risk".
  try { const { suggestionTick } = await import('@/lib/suggestion-tick'); await suggestionTick(db, tenantId, tenant, now); } catch (e) { console.error('[ops-tick] suggestions', tenantId, e); }
  if (!resources.length && !kitsAll.length && !linens.length) return out;   // this business uses none of it
  const appts: any[] = rows(await db.collection(`${T}/appointments`).where('startTime', '>=', new Date(now - 18 * 3600000).toISOString()).where('startTime', '<=', new Date(now + 6 * 3600000).toISOString()).get());
  const stage = (a: any) => (['cancelled', 'no_show', 'declined'].includes(String(a.status)) ? 'cancelled' : stageOf(a));
  let servicesCache: any[] | null = null; const services = async () => (servicesCache ||= rows(await db.collection(`${T}/services`).get()));

  // 1) Turnover reminders
  if (resources.length && automationOn(tenant, 'turnover-notices')) { try {
    const { serviceEndedAt, stationReadiness } = await import('@/lib/readiness');
    if (appts.some((a: any) => Array.isArray(a.requiredResourceIds) && a.requiredResourceIds.length && serviceEndedAt(a) > now - 4 * 3600000)) {
      const [staff, protocols] = await Promise.all(['staff', 'protocols'].map((c) => db.collection(`${T}/${c}`).get().then(rows)));
      const { turnoverNotices } = await import('@/lib/turnover-notices');
      for (const n of turnoverNotices(stationReadiness(resources, appts, await services(), now, staff, protocols), resources, now, tenant?.timezone || tenant?.timeZone)) {
        const managers = staff.filter((m: any) => ['owner', 'admin', 'manager'].includes(String(m.role)) && onTeam(m)).map((m: any) => m.id);
        // Where the business has named housekeeping people, the first reminder goes to them rather than the provider.
        const att = attendantIds(tenant).filter((id) => staff.some((m: any) => m.id === id && m.active !== false && !m.onBreak));   // not someone on a break
        const to: string[] = n.level === 1 ? (att.length ? att : n.ownerId ? [n.ownerId] : []) : Array.from(new Set([...managers, ...(n.ownerId ? [n.ownerId] : [])]));
        const b = db.batch(); b.update(db.doc(`${T}/resources/${n.resourceId}`), { 'readiness.notice': { visitId: n.visitId, level: n.level, at: nowIso } });
        for (const uid of to) { const ref = db.collection(`${T}/notifications`).doc(); b.set(ref, { id: ref.id, userId: uid, type: n.level === 1 ? 'turnover_due' : 'turnover_escalation', priority: n.level === 1 ? 'high' : 'urgent', link: n.level === 1 ? '/staff-portal/' + tenantId : '/pos', resourceId: n.resourceId, appointmentId: n.visitId, message: n.message, createdAt: nowIso, read: false }); }
        await b.commit(); if (to.length) { out.turnoverNudges++; await noteAutomation(db, tenantId, 'turnover-notices'); try { await (await import('@/lib/push')).pushNow(db, tenantId); } catch { /* the minute push job sends it */ } }
      } }
  } catch (e) { console.error('[ops-tick] turnover', tenantId, e); } }

  // 2-) Set out at the station and the visit has started → tied to the client by itself
  try { await autoTie(db, tenantId, appts, kitsAll, linens, nowIso); } catch (e) { console.error('[ops-tick] set out', tenantId, e); }
  // 2a) Kits left "in use" after their visit
  if (kitsAll.length) { try {
    const { kitsLeftOut, KIT_LABEL } = await import('@/lib/kits'); const { logAuditAdmin } = await import('@/lib/audit');
    for (const k of kitsLeftOut(kitsAll as any, (id) => { const a = appts.find((x: any) => x.id === id); return a ? stage(a) : null; }, now)) {
      await db.doc(`${T}/kits/${k.id}`).update({ status: 'dirty', by: 'System', at: nowIso, visitId: null, clientName: null, stationName: null, history: [...((k as any).history || []), { at: nowIso, by: 'System', from: 'in_use', to: 'dirty', note: 'Visit finished' }].slice(-40) });
      await logAuditAdmin(db, tenantId, { action: 'kit.dirty', targetType: 'kit', targetId: k.id, actor: { type: 'system', name: 'visit close-out' }, before: { status: 'in_use' }, after: { status: 'dirty' }, summary: `${k.name} ${k.code}: ${KIT_LABEL.in_use} → ${KIT_LABEL.dirty} — visit finished${k.clientName ? ` (${k.clientName})` : ''}` });
      out.kitsReleased++; }
    await syncKits(db, tenantId, tenant, kitsAll, now);
    await kitTimers(db, tenantId, kitsAll, now);
    // 2c) Shortages ahead: a visit in the next hour whose kit or linen bundle won't be ready in time — told once per visit and type.
    try { const { planSetAside } = await import('@/lib/setaside');
      const [types, bundles, rentals] = await Promise.all([db.collection(`${T}/kitTypes`).get().then(rows), db.collection(`${T}/linenBundles`).limit(400).get().then(rows), db.collection(`${T}/boothReservations`).where('startDate', '>=', new Date(now - 36 * 3600000).toISOString().slice(0, 10)).limit(200).get().then(rows).catch(() => [])]);
      const plan = planSetAside({ visits: appts, services: await services(), kits: kitsAll as any, kitTypes: types as any, bundles: bundles as any, linens: linens as any, resources, reservations: rentals as any, now, horizonHours: 1.5 });
      const soon = plan.shortages.filter((x) => x.startMs - now <= 60 * 60000 && !(appts.find((a: any) => a.id === x.visitId)?.shortTold || {})[x.type.replace(/[.\s/]+/g, '_')]);
      if (soon.length) { const staffRows = rows(await db.collection(`${T}/staff`).get());
        const att = attendantIds(tenant).filter((id) => staffRows.some((m: any) => m.id === id && m.active !== false && !m.onBreak));
        const mgr = staffRows.filter((m: any) => ['owner', 'admin', 'manager'].includes(String(m.role)) && onTeam(m)).map((m: any) => m.id);
        const b = db.batch();
        for (const x of soon) { const to = Array.from(new Set([...(att.length ? att : mgr), ...(x.staffId ? [x.staffId] : [])]));
          for (const uid of to) notify(db, b, T, uid, { type: 'kit_short', priority: 'urgent', at: nowIso, message: `Action needed: The following will not be ready in time: ${x.text}.` });
          b.set(db.doc(`${T}/appointments/${x.visitId}`), { shortTold: { [x.type.replace(/[.\s/]+/g, '_')]: nowIso } }, { merge: true }); }
        await b.commit(); try { await (await import('@/lib/push')).pushNow(db, tenantId); } catch { /* minute push job */ } }
    } catch (e) { console.error('[ops-tick] shortages', tenantId, e); }
  } catch (e) { console.error('[ops-tick] kits', tenantId, e); } }
  else if (tenant?.kitCapacity && Object.keys(tenant.kitCapacity).length) { try { await db.doc(T).set({ kitCapacity: {} }, { mergeFields: ['kitCapacity'] }); } catch { /* next run */ } }

  // 2b) Linens used by finished visits (types counted by bundle scans are left alone)
  const auto = linens;   // tagged-bundle types too: a finished visit's linens come off the floor first, so nothing is counted twice
  if (auto.length) { try {
    const { linensForVisit, moveLinen, sameLinen } = await import('@/lib/linens');
    const done = appts.filter((a: any) => !a.linensCounted && ['ready_to_pay', 'complete'].includes(stage(a)));
    if (done.length) { const svc = await services(); const b = db.batch(); const touched = new Set<string>(); let any = false;
      for (const a of done) { const needs = linensForVisit(a, svc, resources).filter((n) => auto.some((l: any) => sameLinen(l.name, n.name))); if (!needs.length) continue;
        for (const n of needs) { const l: any = auto.find((x: any) => sameLinen(x.name, n.name)); const back = moveLinen(l, 'return', n.qty); l.inUse = back.inUse; l.dirty = back.dirty; if (back.moved < n.qty) { const r = moveLinen(l, 'use', n.qty - back.moved); l.clean = r.clean; l.dirty = r.dirty; } touched.add(l.id); }
        b.set(a.ref, { linensCounted: true }, { merge: true }); any = true; out.linenVisits++; }
      for (const l of auto) if (touched.has(l.id)) b.update(db.doc(`${T}/linens/${l.id}`), { clean: l.clean, dirty: l.dirty, inUse: Math.max(0, Number(l.inUse) || 0), by: 'System', at: nowIso });
      if (any) await b.commit(); }
    // Rentals of a room / station: once checked out, the linens that room needs for every booking move to dirty, once.
    if (resources.some((r: any) => Array.isArray(r.needs) && r.needs.some((n: any) => n?.kind === 'linen'))) {
      const { resourceNeeds } = await import('@/lib/linens');
      const rs = rows(await db.collection(`${T}/boothReservations`).where('startDate', '>=', new Date(now - 36 * 3600000).toISOString().slice(0, 10)).limit(200).get()).filter((r: any) => String(r.status) === 'completed' && !r.linensCounted);
      if (rs.length) { const b = db.batch(); const touched = new Set<string>(); let any = false;
        for (const r of rs) { const m = /^space_(.+)_\d+$/.exec(String(r.boothId || '')); const needs = m ? resourceNeeds({ requiredResourceIds: [m[1]] }, resources, 'linen') : [];
          for (const n of needs) { const l: any = auto.find((x: any) => sameLinen(x.name, n.name)); if (!l) continue; const back = moveLinen(l, 'return', n.qty); l.inUse = back.inUse; l.dirty = back.dirty; if (back.moved < n.qty) { const u = moveLinen(l, 'use', n.qty - back.moved); l.clean = u.clean; l.dirty = u.dirty; } touched.add(l.id); }
          b.set(db.doc(`${T}/boothReservations/${r.id}`), { linensCounted: true }, { merge: true }); any = true; }
        for (const l of auto) if (touched.has(l.id)) b.update(db.doc(`${T}/linens/${l.id}`), { clean: l.clean, dirty: l.dirty, inUse: Math.max(0, Number(l.inUse) || 0), by: 'System', at: nowIso });
        if (any) await b.commit(); } }
    // What booking may promise for each linen (owned and turnaround), kept on the business record like kit capacity.
    { const { linenCapacityOf } = await import('@/lib/linens'); const cap = linenCapacityOf(linens as any);
      if (JSON.stringify(cap) !== JSON.stringify(tenant?.linenCapacity || {})) await db.doc(T).set({ linenCapacity: cap }, { mergeFields: ['linenCapacity'] }); }
    await washTimers(db, tenantId, linens, now);
  } catch (e) { console.error('[ops-tick] linens', tenantId, e); } }
  return out;
}

const managerIds = async (db: any, T: string): Promise<string[]> => (await db.collection(`${T}/staff`).where('role', 'in', ['owner', 'admin', 'manager']).get()).docs.filter((d: any) => onTeam(d.data())).map((d: any) => d.id);
const notify = (db: any, b: any, T: string, userId: string, n: { type: string; priority?: string; message: string; at: string }) => { const ref = db.collection(`${T}/notifications`).doc(); b.set(ref, { id: ref.id, userId, type: n.type, priority: n.priority || 'high', link: '/pos', message: n.message, createdAt: n.at, read: false }); };

/** Keeps what depends on the kits in step with them, writing only what changed:
 *   • tenant.kitCapacity — booking reads it (how many kits of each type can be used, and their cleaning time);
 *   • each contents item's stock allocation — the products inside the kits are held as "in kits" in Inventory, so they
 *     aren't counted as spare or sold; (kits of the type × how many in each);
 *   • a one-a-day alert to managers when a kit type has none usable (booking for services needing it pauses near-term).
 * Called by the housekeeping step, and straight away when a kit is added, pulled out, put back or retired. */
export async function syncKits(db: any, tenantId: string, tenant: any, kitsAll?: any[], now = Date.now()): Promise<void> {
  const T = `tenants/${tenantId}`; const { kitCapacityOf, kitKey, sameKitType } = await import('@/lib/kits');
  const kits: any[] = kitsAll || (await db.collection(`${T}/kits`).limit(400).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const types: any[] = (await db.collection(`${T}/kitTypes`).limit(100).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const cap = kitCapacityOf(kits as any, types as any);
  if (JSON.stringify(cap) !== JSON.stringify(tenant?.kitCapacity || {})) await db.doc(T).set({ kitCapacity: cap }, { mergeFields: ['kitCapacity'] });
  // Stock held inside kits.
  const want: Record<string, Record<string, { type: 'kit'; id: string; name: string; qty: number }>> = {};   // itemId → allocation key → allocation
  for (const t of types) { const n = kits.filter((k) => k.status !== 'retired' && sameKitType(k.name, t.name)).length; if (!n) continue;
    for (const it of t.items || []) { if (!it?.inventoryItemId) continue; const key = `kit:${kitKey(t.name)}`; (want[it.inventoryItemId] ||= {})[key] = { type: 'kit', id: kitKey(t.name), name: `${t.name} (in kits)`, qty: n * Math.max(1, Number(it.qty) || 1) }; } }
  const mark = db.doc(`${T}/private/kitStock`); const prev: string[] = (await mark.get()).data()?.itemIds || []; const ids = Array.from(new Set([...prev, ...Object.keys(want)])).slice(0, 300);
  if (ids.length) { const snaps = await db.getAll(...ids.map((id) => db.doc(`${T}/inventory/${id}`))); const b = db.batch(); let any = false;
    for (const snap of snaps) { if (!snap.exists) continue; const cur: Record<string, any> = snap.data()?.allocations || {}; const next: Record<string, any> = {};
      for (const [k, v] of Object.entries(cur)) if (!k.startsWith('kit:')) next[k] = v;
      for (const [k, v] of Object.entries(want[snap.id] || {})) next[k] = v;
      if (JSON.stringify(next) !== JSON.stringify(cur)) { b.update(snap.ref, { allocations: next }); any = true; } }
    if (any) await b.commit();
    if (JSON.stringify(Object.keys(want).sort()) !== JSON.stringify([...prev].sort())) await mark.set({ itemIds: Object.keys(want) }, { merge: true }); }
  // No usable kit of a type → tell the managers (once a day per type).
  const today = new Date(now).toISOString().slice(0, 10); const told: Record<string, string> = (await db.doc(`${T}/private/opsTick`).get()).data()?.kitZero || {};
  const zero = Object.entries(cap).filter(([key, c]) => c.usable === 0 && told[key] !== today);
  if (zero.length) { const mgrs = await managerIds(db, T); const b = db.batch(); const at = new Date(now).toISOString();
    for (const [key, c] of zero) { told[key] = today; for (const uid of mgrs) notify(db, b, T, uid, { type: 'kit_none_usable', priority: 'urgent', at, message: `Please note: Every ${c.name} is currently out of service. New bookings that require one are paused for today and tomorrow until one is returned to service.` }); }
    b.set(db.doc(`${T}/private/opsTick`), { kitZero: told }, { merge: true }); await b.commit(); }
}
/** A kit's cleaning time is up → tell whoever started cleaning it (else the managers). Once per cleaning. */
async function kitTimers(db: any, tenantId: string, kits: any[], now: number): Promise<void> {
  const T = `tenants/${tenantId}`; const cleaning = kits.filter((k) => k.status === 'cleaning' && k.at && k.timerToldFor !== k.at); if (!cleaning.length) return;
  const { typeOf, secondsLeft } = await import('@/lib/kits'); const types: any[] = (await db.collection(`${T}/kitTypes`).limit(100).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const due = cleaning.filter((k) => { const m = Number(typeOf(types as any, k.name)?.cleanMinutes) || 0; return m > 0 && secondsLeft(k.at, m, now) <= 0; }); if (!due.length) return;
  let mgrs: string[] | null = null; const b = db.batch(); const at = new Date(now).toISOString();
  for (const k of due) { const to = k.byId ? [k.byId] : (mgrs ||= await managerIds(db, T)); for (const uid of to) notify(db, b, T, uid, { type: 'kit_timer', at, message: `Action needed: ${k.name} ${k.code} has completed its cleaning time. Please check its contents and mark it ready.` }); b.update(db.doc(`${T}/kits/${k.id}`), { timerToldFor: k.at }); }
  await b.commit();
}
/** A wash load's time is up → tell whoever started it (else the managers). Once per load. */
/** Set out at the station, and the visit has started: the kit / bundle is tied to that client by itself (no scan at the chair). */
async function autoTie(db: any, tenantId: string, appts: any[], kitsAll: any[], linens: any[], nowIso: string): Promise<void> {
  const T = `tenants/${tenantId}`; const live = new Map(appts.filter((a: any) => String(a.status) === 'servicing' || (a.actualStartTime && !['completed', 'cancelled', 'no_show'].includes(String(a.status)))).map((a: any) => [a.id, a]));
  if (!live.size) return;
  const { logAuditAdmin } = await import('@/lib/audit');
  for (const k of kitsAll.filter((x: any) => x.status === 'ready' && x.setFor && live.has(x.setFor))) { const a: any = live.get(k.setFor);
    await db.doc(`${T}/kits/${k.id}`).update({ status: 'in_use', by: 'System', at: nowIso, visitId: a.id, clientName: a.clientName || null, staffId: a.staffId || null, stationName: k.setOutStation || null, setFor: null, setForName: null, setOutAt: null, setOutStation: null, usesSinceCheck: (Number(k.usesSinceCheck) || 0) + 1,
      history: [...(k.history || []), { at: nowIso, by: 'System', from: 'ready', to: 'in_use', note: 'Set out — visit started' }].slice(-40) });
    await db.doc(`${T}/appointments/${a.id}`).set({ kits: [...(Array.isArray(a.kits) ? a.kits : []), { id: k.id, name: k.name, code: k.code, at: nowIso, by: 'System' }] }, { merge: true });
    k.status = 'in_use'; k.visitId = a.id;
    await logAuditAdmin(db, tenantId, { action: 'kit.in_use', targetType: 'kit', targetId: k.id, actor: { type: 'system', name: 'set out' }, before: { status: 'ready' }, after: { status: 'in_use', visitId: a.id }, summary: `${k.name} ${k.code}: set out → in use for ${a.clientName || 'the client'} (visit started)` }).catch(() => {}); }
  const bSnap = await db.collection(`${T}/linenBundles`).where('status', '==', 'clean').limit(300).get();
  for (const d of bSnap.docs) { const b: any = { id: d.id, ...(d.data() || {}) }; if (!b.setFor || !live.has(b.setFor)) continue; const a: any = live.get(b.setFor);
    const l: any = linens.find((x: any) => x.id === b.linenId); if (!l) continue;
    const take = Math.min(Number(b.qty) || 0, Number(l.clean) || 0); l.clean = (Number(l.clean) || 0) - take; l.inUse = (Number(l.inUse) || 0) + take;
    await db.doc(`${T}/linens/${l.id}`).update({ clean: l.clean, inUse: l.inUse, by: 'System', at: nowIso });
    await d.ref.update({ status: 'in_use', at: nowIso, by: 'System', visitId: a.id, clientName: a.clientName || null, holderId: a.staffId || null, setFor: null, setForName: null, setOutAt: null, setOutStation: null });
    await db.doc(`${T}/appointments/${a.id}`).set({ bundles: [...(Array.isArray(a.bundles) ? a.bundles : []), { id: b.id, code: b.code, name: b.name, qty: b.qty, at: nowIso, by: 'System' }] }, { merge: true });
    await logAuditAdmin(db, tenantId, { action: 'bundle.in_use', targetType: 'linenBundle', targetId: b.id, actor: { type: 'system', name: 'set out' }, summary: `${b.name} bundle ${b.code} (${b.qty}): set out → out on the floor for ${a.clientName || 'the client'} (visit started)` }).catch(() => {}); }
}

async function washTimers(db: any, tenantId: string, linens: any[], now: number): Promise<void> {
  const T = `tenants/${tenantId}`; const { secondsLeft } = await import('@/lib/kits');
  const many = (n: any) => { const x = String(n || '').toLowerCase(); return /s$/.test(x) ? x : `${x}s`; };
  const wash = linens.filter((l) => Number(l.washing) > 0 && l.washStartedAt && Number(l.washMinutes) > 0 && l.washToldFor !== l.washStartedAt && secondsLeft(l.washStartedAt, Number(l.washMinutes), now) <= 0);
  const dry = linens.filter((l) => Number(l.drying) > 0 && l.dryStartedAt && Number(l.dryMinutes) > 0 && l.dryToldFor !== l.dryStartedAt && secondsLeft(l.dryStartedAt, Number(l.dryMinutes), now) <= 0);
  if (!wash.length && !dry.length) return;
  let mgrs: string[] | null = null; const b = db.batch(); const at = new Date(now).toISOString();
  for (const l of wash) { const to = l.washById ? [l.washById] : (mgrs ||= await managerIds(db, T));
    for (const uid of to) notify(db, b, T, uid, { type: 'linen_timer', at, message: Number(l.dryMinutes) > 0 ? `The ${String(l.name).toLowerCase()} wash is complete. ${l.washing} are ready for the dryer.` : `The ${String(l.name).toLowerCase()} wash is complete. ${l.washing} ${many(l.name)} are ready to fold.` });
    b.update(db.doc(`${T}/linens/${l.id}`), { washToldFor: l.washStartedAt }); }
  for (const l of dry) { const to = l.dryById ? [l.dryById] : (mgrs ||= await managerIds(db, T));
    for (const uid of to) notify(db, b, T, uid, { type: 'linen_timer', at, message: `The ${String(l.name).toLowerCase()} are dry. ${l.drying} are ready to fold and put away.` });
    b.update(db.doc(`${T}/linens/${l.id}`), { dryToldFor: l.dryStartedAt }); }
  await b.commit();
}

/** Contact times reached and steriliser cycles finished. A kit's cleanse timer marks the kit cleansed and closes itself;
 *  any other contact timer is left for the person to clear. Whoever started it is told once (else the managers). */
async function finishTimers(db: any, tenantId: string, now: number): Promise<void> {
  const T = `tenants/${tenantId}`; const at = new Date(now).toISOString();
  const [timers, cycles] = await Promise.all([db.collection(`${T}/contactTimers`).where('doneAt', '==', null).limit(200).get(), db.collection(`${T}/sterilisationCycles`).where('status', '==', 'running').limit(50).get()]);
  const dueT = timers.docs.map((d: any) => ({ id: d.id, ref: d.ref, ...(d.data() || {}) })).filter((t: any) => !t.toldAt && (Date.parse(t.startedAt) || 0) + (Number(t.minutes) || 0) * 60000 <= now && now - (Date.parse(t.startedAt) || 0) < 24 * 3600000);
  const dueC = cycles.docs.map((d: any) => ({ id: d.id, ref: d.ref, ...(d.data() || {}) })).filter((c: any) => !c.toldDoneAt && (Date.parse(c.startedAt) || 0) + (Number(c.minutes) || 0) * 60000 <= now);
  if (!dueT.length && !dueC.length) return;
  let mgrs: string[] | null = null; const b = db.batch(); const { logAuditAdmin } = await import('@/lib/audit');
  for (const t of dueT) { const to = t.byId ? [t.byId] : (mgrs ||= await managerIds(db, T));
    if (t.kitId) { const kRef = db.doc(`${T}/kits/${t.kitId}`); const k = await kRef.get(); const kd: any = k.exists ? k.data() : null;
      if (kd && kd.status === 'cleaning' && kd.cleanse?.timerId === t.id && !kd.cleansedAt) b.update(kRef, { cleansedAt: at });
      b.update(t.ref, { toldAt: at, doneAt: at, reached: true, doneBy: 'System' });
      for (const uid of to) notify(db, b, T, uid, { type: 'kit_cleansed', at, message: `${t.what || 'A kit'} has completed its cleanse (${t.name}, ${t.minutes} minutes) and is ready for the sterilizer or its check.` });
      await logAuditAdmin(db, tenantId, { action: 'kit.cleansed', targetType: 'kit', targetId: t.kitId, actor: { type: 'system', name: 'contact timer' }, summary: `${t.what || 'Kit'}: cleanse complete — ${t.name}, ${t.minutes} min contact reached` }); }
    else { b.update(t.ref, { toldAt: at }); for (const uid of to) notify(db, b, T, uid, { type: 'contact_reached', at, message: `Contact time has been reached: ${t.what ? `${t.what}, ` : ''}${t.name} (${t.minutes} minutes).` }); } }
  for (const c of dueC) { const to = c.startedById ? [c.startedById] : (mgrs ||= await managerIds(db, T)); b.update(c.ref, { toldDoneAt: at });
    for (const uid of to) notify(db, b, T, uid, { type: 'cycle_done', at, message: `Action needed: ${c.device} cycle ${c.number || ''} has finished. Please check the indicator and record Pass or Fail.` }); }
  await b.commit();
  try { await (await import('@/lib/push')).pushNow(db, tenantId); } catch { /* the minute push job sends it */ }
}
