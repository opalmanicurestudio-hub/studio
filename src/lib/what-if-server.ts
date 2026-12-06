// src/lib/what-if-server.ts — WHAT IF on the server (lib/what-if has the sums and the words). The account owner's alone:
// kept under their own account (users/{uid}/whatIfs, written here only, never read by a screen directly), since home is
// in it. How things are now comes from the business's Pricing foundation, the owner's personal side and hours, and the
// floor's choices (taxes, booked hours, running costs). Today's pace is the last eight weeks: what came in (the books'
// net sales and other income, the business's only) and the hours the owner booked then.
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { booksSummary } from '@/lib/books-summary';
import { bookedShare, recomputeFloor } from '@/lib/hourly-floor-server';
import { syncFoundationBills } from '@/lib/bills-join';
import { BOOKED_WEEKS } from '@/lib/hourly-floor';
import { changesOf, cleanWhatIf, effectiveOf, hoursStartOf, mergeHours, mergeSide, numbersOf, nextTwelve, putAside, startOf, whatItTakes, yearAhead, MAX_WHAT_IFS, type Base, type WhatIf } from '@/lib/what-if';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Switches costs, home or the days open, from a date or just looking. A season isn't: it comes back in its months. */
const realizable = (w: any) => !!w && w.when?.kind !== 'season' && !!(w.business || w.home || w.hours);
const active = async (db: any, path: string) => (await db.collection(path).get()).docs.map((d: any) => d.data() || {}).find((p: any) => p.isActive) || null;
const shiftDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayOfLine = (v: any, zone: string) => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = v && typeof v.toDate === 'function' ? v.toDate().getTime() : v && typeof v.seconds === 'number' ? v.seconds * 1000 : Date.parse(String(v || ''));
  return isNaN(t) ? '' : ymdIn(new Date(t), zone);
};
const col = (db: any, uid: string) => db.collection(`users/${uid}/whatIfs`);

/** The floor's money side, as it is now: business costs, home, hours, taxes set aside and the running costs it counts,
 *  and the owner's own place on the team (by their sign-in). No pace: for what a month or a week has to bring in. */
export async function readMoneyBase(db: any, tenantId: string, uid: string) {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return null;
  const [business, home, schedule] = await Promise.all([active(db, `tenants/${tenantId}/businessProfiles`), active(db, `tenants/${tenantId}/lifestyleProfiles`),
    db.collection(`tenants/${tenantId}/scheduleProfiles`).where('isActive', '==', true).get().then((s: any) => s.docs.map((d: any) => d.data() || {})[0] || null)]);
  const inc = tenant.rateIncludes || {}; const add = tenant.rateAddOnsMonthly || {};
  const pct = Number(tenant.floorTaxPct);
  const mine = (await db.doc(`tenants/${tenantId}/staff/${uid}`).get()).exists ? uid : String((await db.collection(`tenants/${tenantId}/staff`).where('userId', '==', uid).limit(1).get()).docs[0]?.id || '');
  return { tenant, mine, business, home, schedule, taxShare: Number.isFinite(pct) && pct > 0 && pct <= 60 ? pct / 100 : 0,
    runningMonthly: inc.runningCosts === true ? Number(add.running) || 0 : 0, wearMonthly: inc.equipmentWear === true ? Number(add.wear) || 0 : 0 };
}

/** How things are now, and today's pace. */
export async function readBase(db: any, tenantId: string, uid: string, now = new Date()): Promise<{ base: Base; today: string; tenant: any } | null> {
  const m = await readMoneyBase(db, tenantId, uid); if (!m) return null;
  const { tenant, mine, business, home, schedule } = m;
  const zone = tenantTimeZone(tenant); const today = ymdIn(now, zone); const from = shiftDay(today, -7 * BOOKED_WEEKS);
  const b = mine ? await bookedShare(db, tenantId, tenant, schedule, mine, now) : null;
  // What came in: the books' net sales and other income over the same eight weeks (the business's alone). With others on
  // the team taking bookings too, only what the owner's own visits brought in, so the pace is theirs, hour for hour.
  const others = mine ? (await db.collection(`tenants/${tenantId}/appointments`).where('startTime', '>=', `${from}T00:00:00`).get().catch(() => ({ docs: [] }))).docs
    .some((d: any) => { const a = d.data() || {}; return a.staffId && String(a.staffId) !== mine && !['cancelled', 'canceled', 'no-show', 'noshow', 'no_show', 'declined'].includes(String(a.status || '').toLowerCase()); }) : false;
  const lines = (await db.collection(`tenants/${tenantId}/transactions`).where('date', '>=', from).get().catch(() => ({ docs: [] }))).docs
    .map((d: any) => ({ id: d.id, ...(d.data() || {}) })).filter((x: any) => { const d = dayOfLine(x.date, zone); return d >= from && d < today; })
    .filter((x: any) => !others || String(x.staffId || '') === mine);
  const s = booksSummary(lines, { businessOnly: true, lookup: lines });
  const perMonth = (v: number) => (v * 52 / 12) / BOOKED_WEEKS;
  const came = (Number(s.netSales) || 0) + (Number(s.otherIncome) || 0);
  return { today, tenant, base: {
    business, home, schedule, taxShare: m.taxShare, runningMonthly: m.runningMonthly, wearMonthly: m.wearMonthly,
    bookedShare: b ? b.share : null, useBooked: tenant.floorBooked?.on === true && !!b,
    cameInMonthly: lines.length ? Math.round(perMonth(came) * 100) / 100 : null, bookedHoursMonthly: b ? Math.round(perMonth(b.bookedHours) * 100) / 100 : null,
  } };
}

/** Everything the What if screens show: now, each what if beside it, what it takes, the year ahead and seasons. */
export async function readWhatIfs(db: any, tenantId: string, uid: string, now = new Date()) {
  const r = await readBase(db, tenantId, uid, now); if (!r) return { ok: false as const, error: 'That business isn’t here.' };
  const { base, today } = r;
  // (Each as it would be today: its changes over how things are now, lib/what-if effectiveOf.)
  const list: WhatIf[] = (await col(db, uid).where('tenantId', '==', tenantId).get()).docs.map((d: any) => effectiveOf(base, { id: d.id, ...(d.data() || {}) } as WhatIf))
    .sort((a: any, b: any) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const months = nextTwelve(today); const seasons = list.filter((w) => w.when?.kind === 'season');
  const plans = list.map((w) => ({ id: w.id, name: w.name, when: w.when, realOn: w.realOn || null, business: w.business, home: w.home, hours: w.hours, bookedShare: w.bookedShare,
    numbers: numbersOf(base, w), changes: changesOf(base, w), takes: whatItTakes(base, w), year: yearAhead(base, months, w, seasons), putAside: putAside(base, w, today),
    // (One that switches costs, home or the days open, from a date or just looking, can be made real; a season can't.)
    realizable: realizable(w) }));
  return { ok: true as const, today, months, now: { numbers: numbersOf(base), year: yearAhead(base, months, null, seasons) },
    base: { business: base.business, home: base.home, schedule: base.schedule, bookedShare: base.bookedShare, useBooked: base.useBooked, taxShare: base.taxShare,
      runningMonthly: base.runningMonthly, wearMonthly: base.wearMonthly, cameInMonthly: base.cameInMonthly, bookedHoursMonthly: base.bookedHoursMonthly },
    plans };
}

/** The active profile of a kind, and the active hours. */
const activeDoc = async (db: any, path: string) => (await db.collection(path).get()).docs.find((d: any) => d.data()?.isActive) || null;
const activeHours = async (db: any, tenantId: string) => (await db.collection(`tenants/${tenantId}/scheduleProfiles`).where('isActive', '==', true).get()).docs[0] || null;
/** Where a plan started, each side it changes: what the screen began from (sent with it), or how things are now. */
async function startFor(db: any, tenantId: string, w: any, sent: any) {
  const need = { business: !!w.business, home: !!w.home, hours: !!w.hours };
  const [bd, hd, sd] = await Promise.all([need.business && !sent?.business ? activeDoc(db, `tenants/${tenantId}/businessProfiles`) : null,
    need.home && !sent?.home ? activeDoc(db, `tenants/${tenantId}/lifestyleProfiles`) : null, need.hours && !sent?.hours ? activeHours(db, tenantId) : null]);
  return { business: need.business ? startOf(sent?.business || bd?.data() || null) : null, home: need.home ? startOf(sent?.home || hd?.data() || null) : null,
    hours: need.hours ? hoursStartOf(sent?.hours || sd?.data() || null) : null };
}

export async function saveWhatIf(db: any, tenantId: string, uid: string, input: any, now = new Date()): Promise<Out<{ id: string }>> {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  const today = ymdIn(now, tenantTimeZone(tenant));
  const c = cleanWhatIf(input, today); if (!c.ok) return c;
  const id = ID.test(String(input?.id || '')) ? String(input.id) : '';
  const nowIso = now.toISOString();
  const start = await startFor(db, tenantId, c.w, input?.start);
  if (id) {
    const ref = col(db, uid).doc(id);
    const r = await db.runTransaction(async (tx: any) => {
      const snap = await tx.get(ref); const cur: any = snap.exists ? snap.data() : null;
      if (!cur || cur.tenantId !== tenantId) return 'gone';
      if (applying(cur, now)) return 'busy';
      // (Still set to be made real only while it can be: changed into a season, or to only how full she'd be, it isn't.)
      tx.set(ref, { ...c.w, start, realOn: realizable(c.w) ? cur.realOn || null : null, tenantId, createdAt: cur.createdAt || nowIso, updatedAt: nowIso });
      return 'ok';
    });
    if (r === 'gone') return { ok: false, error: 'That what if isn’t here anymore.' };
    if (r === 'busy') return { ok: false, error: 'That one is switching over right now. Look again in a minute.' };
    await markDue(db, tenantId, uid);
    return { ok: true, id };
  }
  const count = (await col(db, uid).where('tenantId', '==', tenantId).get()).size;
  if (count >= MAX_WHAT_IFS) return { ok: false, error: `Keep it to ${MAX_WHAT_IFS} what ifs. Take one out first.` };
  const ref = col(db, uid).doc();
  await ref.set({ ...c.w, start, tenantId, createdAt: nowIso, updatedAt: nowIso });
  return { ok: true, id: ref.id };
}

export async function removeWhatIf(db: any, tenantId: string, uid: string, id: unknown, now = new Date()): Promise<Out> {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'Which what if?' };
  const ref = col(db, uid).doc(String(id));
  const r = await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref); const cur: any = snap.exists ? snap.data() : null;
    if (!cur || cur.tenantId !== tenantId) return 'gone';
    if (applying(cur, now)) return 'busy';
    tx.delete(ref); return 'ok';
  });
  if (r === 'gone') return { ok: false, error: 'That what if isn’t here anymore.' };
  if (r === 'busy') return { ok: false, error: 'That one is switching over right now. Look again in a minute.' };
  await markDue(db, tenantId, uid);
  return { ok: true };
}

// ── Making one real (canvas PL-20 "Make it real") ──────────────────────────────────────────────────────────────────
// On the day chosen: what the what if changes switches, item by item (lib/what-if mergeSide, mergeHours), so anything
// else, and anything added since, stays as it is. Bills and the household bills follow (lib/bills-join), and the floor
// moves (lib/hourly-floor-server). How things were is kept as a what if, to switch back to. Until that day nothing
// changes, and it can be taken back. A season isn't made real: it comes back in its months. (How full they'd be stays a
// what if: the floor goes by the owner's own calendar, never by a guess.) Each hour, the businesses with one due (by the
// day in their own time zone) are switched (whatIfDue: server only, one per business, the earliest day set), and each
// night every business is checked too.

const isDay = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(`${v}T12:00:00Z`));
const copy = (v: any) => JSON.parse(JSON.stringify(v ?? null));
const LOCK_MS = 10 * 60_000;
const applying = (w: any, now: Date) => { const at = Date.parse(String(w?.applyingAt || '')); return !!at && now.getTime() - at < LOCK_MS; };
const shortName = (v: string, n: number) => (v.length <= n ? v : `${v.slice(0, n + 1).replace(/\s+\S*$/, '')}`.trim() || v.slice(0, n));
/** "Before {name}", whole words, kept short enough to read. */
const beforeName = (name: unknown) => shortName(`Before ${String(name || 'the change').trim()}`, 60);

const dueRef = (db: any, tenantId: string) => db.doc(`whatIfDue/${tenantId}`);
/** The earliest day one is set for at this business, kept where the hourly run looks (or cleared). A switch whose Bills
 *  and floor haven't caught up yet (syncDue) stays marked until they have. Written only when it changes. */
export async function markDue(db: any, tenantId: string, uid: string): Promise<void> {
  const days = (await col(db, uid).where('tenantId', '==', tenantId).get()).docs.map((d: any) => d.data() || {}).filter((w: any) => isDay(w.realOn) && realizable(w)).map((w: any) => String(w.realOn)).sort();
  const ref = dueRef(db, tenantId); const cur: any = (await ref.get()).data() || null;
  const next: any = { ...(days.length ? { on: days[0] } : {}), ...(cur?.syncDue ? { syncDue: cur.syncDue } : {}) };
  if (!next.on && !next.syncDue) { if (cur) await ref.delete().catch(() => null); return; }
  if (cur && cur.on === next.on && cur.syncDue === next.syncDue) return;
  await ref.set({ ...next, uid, updatedAt: new Date().toISOString() });
}
/** After a switch: Bills and the household bills follow, and the floor moves. Then it's no longer waiting (stamp). */
async function finishSwitch(db: any, tenantId: string, now: Date, stamp: string): Promise<void> {
  await syncFoundationBills(db, tenantId, { now }).catch((e: any) => console.error('[what-if] bills', tenantId, e?.message));
  await recomputeFloor(db, tenantId, now).catch(() => null);
  const ref = dueRef(db, tenantId); const cur: any = (await ref.get()).data() || null;
  if (!cur || cur.syncDue !== stamp) return;
  const { syncDue, ...rest } = cur;
  if (rest.on) await ref.set(rest); else await ref.delete().catch(() => null);
}

export async function makeReal(db: any, tenantId: string, uid: string, id: unknown, on: unknown, now = new Date()): Promise<Out<{ realOn: string; applied: boolean; switched?: string[] }>> {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'Which what if?' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  const today = ymdIn(now, tenantTimeZone(tenant));
  const day = String(on || '');
  if (!isDay(day)) return { ok: false, error: 'Pick the day it starts.' };
  if (day < today) return { ok: false, error: 'Pick a day from today on.' };
  const ref = col(db, uid).doc(String(id));
  const r = await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref); const w: any = snap.exists ? snap.data() : null;
    if (!w || w.tenantId !== tenantId) return 'gone';
    if (applying(w, now)) return 'busy';
    if (w.when?.kind === 'season') return 'season';
    if (!w.business && !w.home && !w.hours) return 'guess';
    tx.update(ref, { realOn: day, updatedAt: now.toISOString() }); return 'ok';
  });
  if (r === 'gone') return { ok: false, error: 'That what if isn’t here anymore.' };
  if (r === 'busy') return { ok: true, realOn: day, applied: true };
  if (r === 'season') return { ok: false, error: 'A season comes back in its months each year, so it isn’t made real on a day.' };
  if (r === 'guess') return { ok: false, error: 'This one only changes how full you’d be, which follows your own calendar. Nothing to make real.' };
  if (day === today) {
    const a = await applyWhatIf(db, tenantId, uid, String(id), now);
    await markDue(db, tenantId, uid);
    // (Switched by the hourly run a moment before: it's done all the same.)
    if (!a.ok) return a.busy ? { ok: true, realOn: day, applied: true } : { ok: false, error: a.error };
    return { ok: true, realOn: day, applied: true, switched: a.switched };
  }
  await markDue(db, tenantId, uid);
  return { ok: true, realOn: day, applied: false };
}

export async function takeBack(db: any, tenantId: string, uid: string, id: unknown, now = new Date()): Promise<Out> {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'Which what if?' };
  const ref = col(db, uid).doc(String(id));
  const r = await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref); const w: any = snap.exists ? snap.data() : null;
    if (!w || w.tenantId !== tenantId) return 'gone';
    if (applying(w, now)) return 'busy';
    if (!w.realOn) return 'unset';
    tx.update(ref, { realOn: null, updatedAt: now.toISOString() }); return 'ok';
  });
  if (r === 'gone') return { ok: false, error: 'That what if isn’t here anymore. If it switched over, its “Before” what if is how things were.' };
  if (r === 'busy') return { ok: false, error: 'That one is switching over right now, so it can’t be taken back. Its “Before” what if is how things were.' };
  if (r === 'unset') return { ok: false, error: 'That one isn’t set to be made real.' };
  await markDue(db, tenantId, uid);
  return { ok: true };
}

/** Switch to a what if now: only what it changes, with how things were kept as a what if, all in one write. */
async function applyWhatIf(db: any, tenantId: string, uid: string, id: string, now: Date): Promise<({ ok: true; switched: string[] }) | { ok: false; error: string; busy?: boolean }> {
  const nowIso = now.toISOString();
  // (One run at a time: a tap today and the hourly or nightly run never both switch it, nor keep two "Before"s.)
  const wRef = col(db, uid).doc(id);
  const claimed = await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(wRef); const cur = snap.exists ? snap.data() : null;
    if (!cur || cur.tenantId !== tenantId || !cur.realOn || !realizable(cur)) return 'gone';
    if (applying(cur, now)) return 'busy';
    tx.update(wRef, { applyingAt: nowIso }); return 'ok';
  });
  if (claimed !== 'ok') return { ok: false, busy: true, error: 'That one is already switching, or isn’t set to anymore.' };
  const [bd, hd, sd] = await Promise.all([activeDoc(db, `tenants/${tenantId}/businessProfiles`), activeDoc(db, `tenants/${tenantId}/lifestyleProfiles`), activeHours(db, tenantId)]);
  const was = col(db, uid).doc();
  let switched: string[] = [];
  const done = await db.runTransaction(async (tx: any) => {
    const [ws, bs, hs, ss] = [await tx.get(wRef), bd ? await tx.get(bd.ref) : null, hd ? await tx.get(hd.ref) : null, sd ? await tx.get(sd.ref) : null];
    const w: any = ws.exists ? ws.data() : null;
    if (!w || w.applyingAt !== nowIso) return false;
    // (The costs, home or hours in use changed to another set at that moment: the next run switches the one in use.)
    if ([bs, hs, ss].some((x) => x?.exists && x.data()?.isActive !== true)) return false;
    const st = w.start || {};
    const bNow = bs?.exists ? bs.data() : null; const hNow = hs?.exists ? hs.data() : null; const sNow = ss?.exists ? ss.data() : null;
    // (One kept before starts were remembered: its change is what differs from how things are now.)
    const bNew = w.business ? mergeSide(bNow, st.business || startOf(bNow), w.business) : null;
    const hNew = w.home ? mergeSide(hNow, st.home || startOf(hNow), w.home) : null;
    const sNew = w.hours ? mergeHours(sNow, st.hours || hoursStartOf(sNow), w.hours) : null;
    // How things were, kept to switch back to (only what this one changes): starting from how things are after.
    tx.set(was, { name: beforeName(w.name), tenantId,
      business: bNew ? { categories: copy(bNow?.categories || []) } : null, home: hNew ? { categories: copy(hNow?.categories || []) } : null,
      hours: sNew ? hoursStartOf(sNow) : null, bookedShare: null, when: { kind: 'looking' }, realOn: null,
      start: { business: bNew ? startOf(bNew) : null, home: hNew ? startOf(hNew) : null, hours: sNew ? hoursStartOf(sNew) : null }, createdAt: nowIso, updatedAt: nowIso });
    if (bNew) { const ref = bs?.exists ? bd.ref : db.collection(`tenants/${tenantId}/businessProfiles`).doc(); tx.set(ref, { ...(bs?.exists ? {} : { id: ref.id, name: 'Business costs', isActive: true }), categories: bNew.categories, updatedAt: nowIso }, { merge: true }); }
    if (hNew) { const ref = hs?.exists ? hd.ref : db.collection(`tenants/${tenantId}/lifestyleProfiles`).doc(); tx.set(ref, { ...(hs?.exists ? {} : { id: ref.id, name: 'Home', isActive: true }), categories: hNew.categories, updatedAt: nowIso }, { merge: true }); }
    if (sNew) { const ref = ss?.exists ? sd.ref : db.collection(`tenants/${tenantId}/scheduleProfiles`).doc(); tx.set(ref, { ...(ss?.exists ? {} : { id: ref.id, name: 'Hours', isActive: true }), week: sNew.week, timeOff: sNew.timeOff, updatedAt: nowIso }, { merge: true }); }
    // (Made real, it's how things are now: it leaves the list. "Before" stays to compare with. Bills and the floor are
    // waiting to follow until finishSwitch says they have: cut off before then, the next run finishes them.)
    tx.delete(wRef);
    tx.set(dueRef(db, tenantId), { syncDue: nowIso, uid }, { merge: true });
    switched = [...(bNew ? ['business'] : []), ...(hNew ? ['home'] : []), ...(sNew ? ['hours'] : [])];
    return true;
  });
  if (!done) return { ok: false, busy: true, error: 'That one is already switching, or isn’t set to anymore.' };
  await finishSwitch(db, tenantId, now, nowIso);
  return { ok: true, switched };
}

/** What ifs whose day has come, made real (the owner's, for this business, by the day in its own time zone). */
export async function applyDue(db: any, tenantId: string, now = new Date()): Promise<{ applied: number }> {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); const uid = String(tenant?.userId || '');
  if (!uid) return { applied: 0 };
  const today = ymdIn(now, tenantTimeZone(tenant)); let applied = 0;
  // (A switch cut off before its Bills and floor caught up, a few minutes ago or more: finished now.)
  const mark: any = (await dueRef(db, tenantId).get()).data() || null;
  if (mark?.syncDue && now.getTime() - Date.parse(String(mark.syncDue)) > 5 * 60_000) await finishSwitch(db, tenantId, now, String(mark.syncDue));
  const due = (await col(db, uid).where('tenantId', '==', tenantId).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })).filter((w: any) => isDay(w.realOn) && w.realOn <= today && realizable(w))
    .sort((a: any, b: any) => String(a.realOn).localeCompare(String(b.realOn)) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  for (const w of due) { const r = await applyWhatIf(db, tenantId, uid, w.id, now); if (r.ok) applied++; }
  await markDue(db, tenantId, uid);
  return { applied };
}

/** Each hour: the businesses with one set for a day that may have come somewhere (a day ahead of UTC covers every zone).
 *  Only while there's time before the run must end (until, a clock time): each needs about 10 seconds, and the rest wait
 *  for the next hour, still set. */
export async function applyDueAll(db: any, now = new Date(), until = Date.now() + 20_000): Promise<{ applied: number; left: number }> {
  const ahead = new Date(now.getTime() + 15 * 3600_000).toISOString().slice(0, 10);
  // (And any switch cut off a few minutes ago or more before its Bills and floor caught up, even with nothing else set.)
  const late = new Date(now.getTime() - 5 * 60_000).toISOString();
  const [a, b] = await Promise.all([db.collection('whatIfDue').where('on', '<=', ahead).get(), db.collection('whatIfDue').where('syncDue', '<=', late).get()]);
  const marks = [...new Map([...a.docs, ...b.docs].map((d: any) => [d.id, d])).values()];
  let applied = 0; let left = 0;
  for (const d of marks as any[]) {
    if (until - Date.now() < 10_000) { left++; continue; }
    applied += (await applyDue(db, d.id, now).catch((e: any) => { console.error('[what-if] due', d.id, e?.message); return { applied: 0 }; })).applied;
  }
  return { applied, left };
}
