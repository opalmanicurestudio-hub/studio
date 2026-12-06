// src/lib/what-if-server.ts — WHAT IF on the server (lib/what-if has the sums and the words). The account owner's alone:
// kept under their own account (users/{uid}/whatIfs, written here only, never read by a screen directly), since home is
// in it. How things are now comes from the business's Pricing foundation, the owner's personal side and hours, and the
// floor's choices (taxes, booked hours, running costs). Today's pace is the last eight weeks: what came in (the books'
// net sales and other income, the business's only) and the hours the owner booked then.
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { booksSummary } from '@/lib/books-summary';
import { bookedShare } from '@/lib/hourly-floor-server';
import { BOOKED_WEEKS } from '@/lib/hourly-floor';
import { changesOf, cleanWhatIf, numbersOf, nextTwelve, putAside, whatItTakes, yearAhead, MAX_WHAT_IFS, type Base, type WhatIf } from '@/lib/what-if';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const active = async (db: any, path: string) => (await db.collection(path).get()).docs.map((d: any) => d.data() || {}).find((p: any) => p.isActive) || null;
const shiftDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayOfLine = (v: any, zone: string) => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = v && typeof v.toDate === 'function' ? v.toDate().getTime() : v && typeof v.seconds === 'number' ? v.seconds * 1000 : Date.parse(String(v || ''));
  return isNaN(t) ? '' : ymdIn(new Date(t), zone);
};
const col = (db: any, uid: string) => db.collection(`users/${uid}/whatIfs`);

/** How things are now, and today's pace. */
export async function readBase(db: any, tenantId: string, uid: string, now = new Date()): Promise<{ base: Base; today: string; tenant: any } | null> {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return null;
  const zone = tenantTimeZone(tenant); const today = ymdIn(now, zone); const from = shiftDay(today, -7 * BOOKED_WEEKS);
  const [business, home, schedule] = await Promise.all([active(db, `tenants/${tenantId}/businessProfiles`), active(db, `tenants/${tenantId}/lifestyleProfiles`),
    db.collection(`tenants/${tenantId}/scheduleProfiles`).where('isActive', '==', true).get().then((s: any) => s.docs.map((d: any) => d.data() || {})[0] || null)]);
  const inc = tenant.rateIncludes || {}; const add = tenant.rateAddOnsMonthly || {};
  const pct = Number(tenant.floorTaxPct);
  // (The owner's own calendar: their place on the team, by their sign-in.)
  const mine = (await db.doc(`tenants/${tenantId}/staff/${uid}`).get()).exists ? uid : String((await db.collection(`tenants/${tenantId}/staff`).where('userId', '==', uid).limit(1).get()).docs[0]?.id || '');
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
    business, home, schedule, taxShare: Number.isFinite(pct) && pct > 0 && pct <= 60 ? pct / 100 : 0,
    runningMonthly: inc.runningCosts === true ? Number(add.running) || 0 : 0, wearMonthly: inc.equipmentWear === true ? Number(add.wear) || 0 : 0,
    bookedShare: b ? b.share : null, useBooked: tenant.floorBooked?.on === true && !!b,
    cameInMonthly: lines.length ? Math.round(perMonth(came) * 100) / 100 : null, bookedHoursMonthly: b ? Math.round(perMonth(b.bookedHours) * 100) / 100 : null,
  } };
}

/** Everything the What if screens show: now, each what if beside it, what it takes, the year ahead and seasons. */
export async function readWhatIfs(db: any, tenantId: string, uid: string, now = new Date()) {
  const r = await readBase(db, tenantId, uid, now); if (!r) return { ok: false as const, error: 'That business isn’t here.' };
  const { base, today } = r;
  const list: WhatIf[] = (await col(db, uid).where('tenantId', '==', tenantId).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
    .sort((a: any, b: any) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const months = nextTwelve(today); const seasons = list.filter((w) => w.when?.kind === 'season');
  const plans = list.map((w) => ({ id: w.id, name: w.name, when: w.when, realOn: w.realOn || null, business: w.business, home: w.home, hours: w.hours, bookedShare: w.bookedShare,
    numbers: numbersOf(base, w), changes: changesOf(base, w), takes: whatItTakes(base, w), year: yearAhead(base, months, w, seasons), putAside: putAside(base, w, today) }));
  return { ok: true as const, today, months, now: { numbers: numbersOf(base), year: yearAhead(base, months, null, seasons) },
    base: { business: base.business, home: base.home, schedule: base.schedule, bookedShare: base.bookedShare, useBooked: base.useBooked, taxShare: base.taxShare,
      runningMonthly: base.runningMonthly, wearMonthly: base.wearMonthly, cameInMonthly: base.cameInMonthly, bookedHoursMonthly: base.bookedHoursMonthly },
    plans };
}

export async function saveWhatIf(db: any, tenantId: string, uid: string, input: any, now = new Date()): Promise<Out<{ id: string }>> {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  const today = ymdIn(now, tenantTimeZone(tenant));
  const c = cleanWhatIf(input, today); if (!c.ok) return c;
  const id = ID.test(String(input?.id || '')) ? String(input.id) : '';
  const nowIso = now.toISOString();
  if (id) {
    const ref = col(db, uid).doc(id); const cur: any = (await ref.get()).data();
    if (!cur || cur.tenantId !== tenantId) return { ok: false, error: 'That what if isn’t here anymore.' };
    await ref.set({ ...c.w, realOn: cur.realOn || null, tenantId, createdAt: cur.createdAt || nowIso, updatedAt: nowIso });
    return { ok: true, id };
  }
  const count = (await col(db, uid).where('tenantId', '==', tenantId).get()).size;
  if (count >= MAX_WHAT_IFS) return { ok: false, error: `Keep it to ${MAX_WHAT_IFS} what ifs. Take one out first.` };
  const ref = col(db, uid).doc();
  await ref.set({ ...c.w, tenantId, createdAt: nowIso, updatedAt: nowIso });
  return { ok: true, id: ref.id };
}

export async function removeWhatIf(db: any, tenantId: string, uid: string, id: unknown): Promise<Out> {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'Which what if?' };
  const ref = col(db, uid).doc(String(id)); const cur: any = (await ref.get()).data();
  if (!cur || cur.tenantId !== tenantId) return { ok: false, error: 'That what if isn’t here anymore.' };
  await ref.delete();
  return { ok: true };
}
