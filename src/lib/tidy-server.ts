// src/lib/tidy-server.ts — TIDY MY DAY, the server half of lib/tidy-engine (design canvas TD1).
//   tidyPlans   — a provider's day: the gap, and the ways to close it with no new holes (checked with the real booking
//                 engine — shifts, rooms, buffers — for every move)
//   clearPlans  — light days (one or two visits) whose visits fit exactly into gaps on nearby working days
//   askTidy     — texts only the people in the chosen plan; their target times are HELD (staffBlocks, reason
//                 'tidy_hold', lapsing at the deadline) so neither online booking nor the waitlist takes them
//   tidyAnswer  — the client's yes / keep-my-time; nobody moves until EVERYONE in the plan says yes, then every move
//                 happens in one transaction (checked again first). One no, or no answer in time → nobody moves, the
//                 yeses hear "no change needed", and the provider is told.
//   gapDecision — the business's choice for a new gap (Settings → Tidy my day): offer it to the waitlist, tidy first,
//                 or ask the provider (the default). While the provider decides, the waitlist waits — up to 30 minutes.
//   earlierFor / askEarlier — COME EARLIER (board QA-01): one client, offered an earlier time today that's open with
//                 their own provider, from the visit. The same ask underneath: their new time is held, they move only on
//                 their yes, and the time they leave goes to the waitlist (or their provider simply finishes earlier).
// Asks are server-only (tenants/{t}/tidyAsks). Nothing a client sees names another client. Every message is the
// business's own wording when it wrote one (Settings, Messages: "Come in earlier?", "Move to another time?", "Their new
// time is confirmed", "No change needed after all"); ours otherwise. Follow-ups go the way the ask went: text, email or both.
import { createHash, randomBytes } from 'crypto';
import { planDay, clearDay, touchOf, planKey, askText, doneText, noChangeText, cantMove, EARLIER_MIN, TIDY_DEFAULTS, type Visit, type Block, type Plan, type Move, type Slot, type TidySettings } from '@/lib/tidy-engine';
import { resolveMessage } from '@/lib/message-policy';
import { begun, hereNow, NEW_TIME, NEW_TIME_PAGE } from '@/lib/quick-message';

const T = (t: string) => `tenants/${t}`;
const MIN = 60000, H = 3600e3, DAY = 864e5;
const iso = (n: number) => new Date(n).toISOString();
const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) || 0 : v?.toDate ? v.toDate().getTime() : Number(v) || 0);
const rows = (s: any) => s.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const DEAD = ['cancelled', 'canceled', 'no_show', 'noshow', 'declined', 'expired', 'rejected'];
const HERE = ['arrived', 'checked_in', 'in_progress', 'in_service', 'in-service', 'completed'];
const HOLDS = ['tidy_hold', 'waitlist_hold'];
const first = (n: any) => String(n || '').trim().split(/\s+/)[0] || 'there';
const firstOr = (n: any) => String(n || '').trim().split(/\s+/)[0] || '';   // a provider with no name is left out of the text
/** The day and time as a text says it, worked out when it's sent: "today at 1:00 PM", "tomorrow at 1:00 PM". */
const dayAt = (n: number, tz: string, now: number) => (dayWord(n, tz, now) === 'today' ? `today at ${clock(n, tz)}` : when(n, tz, now));

export type Mail = { to: string; subject: string; lines: string[]; kind: string; tokens: Record<string, string>; apptId?: string | null; clientId?: string | null; name?: string | null };
export type Deps = {
  send?: (db: any, t: string, to: string, body: string, fb?: any, meta?: any) => Promise<{ ok: boolean }>;
  /** An email to a client, in words already filled in (the business's own, or ours). */
  mail?: (db: any, t: string, m: Mail) => Promise<{ ok: boolean }>;
  engine?: (db: any, t: string) => Promise<any>;
  openTimes?: (e: any, o: { date: string; serviceId: string; staffId?: string | null }) => { startIso: string }[];
};
async function deps(d: Deps = {}) {
  const send = d.send || (async (...a: any[]) => { const { sendTenantSms } = await import('@/lib/sms'); return (sendTenantSms as any)(...a); });
  const mail = d.mail || (async (db: any, t: string, m: Mail) => {
    const [{ sendNotification }, { brandedEmailHtml }] = await Promise.all([import('@/lib/notify'), import('@/lib/email-template')]);
    const tenant: any = (await db.doc(T(t)).get()).data() || {}; const studio = String(tenant.name || tenant.businessName || 'Your business');
    const html = brandedEmailHtml({ studioName: studio, title: m.subject, bodyLines: m.lines, footerNote: `Sent by ${studio}.` } as any);
    return sendNotification(db, { tenantId: t, channel: 'email', to: m.to, subject: m.subject, html, text: m.lines.join('\n'), kind: m.kind, wordingDone: true, appointmentId: m.apptId || null, clientId: m.clientId || null, clientName: m.name || null,
      recipientType: m.clientId ? 'client' : 'other', recipientId: m.clientId || null, recipientName: m.name || null } as any);
  });
  const engine = d.engine || (async (db: any, t: string) => { const { engineFor } = await import('@/lib/rebook'); return engineFor(db, t); });
  const openTimes = d.openTimes || (await import('@/lib/rebook')).openTimesOn as any;
  return { send, mail, engine, openTimes };
}
/** The business's own wording for one of these messages, each channel in its own (Settings, Messages); ours otherwise. */
export function wordsFor(tenant: any, kind: string, tokens: Record<string, string>, ours: string) {
  const s = resolveMessage(tenant || {}, kind, tokens, 'sms'), e = resolveMessage(tenant || {}, kind, tokens, 'email');
  return { text: s.custom ? s.body.replace(/\s*\n+\s*/g, ' ').trim() : ours, lines: e.custom ? e.body.split(/\n+/).map((l) => l.trim()).filter(Boolean) : [ours], subject: e.subject };
}
/** Who a message names as the provider: their first name, or the business when they have none. */
const staffWord = (ask: any, tenant: any) => firstOr(ask.staffName) || String(tenant?.name || tenant?.businessName || 'We');
/** The details for these messages' own wording (Settings, Messages). */
const tokensOf = (m: any, ask: any, tenant: any, x: Record<string, string>) => ({ client_first: first(m.name), service: String(m.service || '').toLowerCase() || 'appointment', staff: staffWord(ask, tenant), studio: String(tenant?.name || tenant?.businessName || ''), ...x });
/** A follow-up to someone who was asked, the way the ask went: by text, email or both (an ask from before email was
 *  offered went by text). A text that doesn't go is followed by an email when they have one. The text follows the
 *  business's own wording itself (lib/sms); the email's is filled in here. */
async function tellClient(db: any, t: string, tenant: any, m: any, kind: 'tidy_done' | 'tidy_nochange', ours: string, tokens: Record<string, string>, D: any) {
  const via: string[] = Array.isArray(m.via) ? m.via : ['text']; let texted = false;
  if (via.includes('text') && m.phone) { const r = await D.send(db, t, m.phone, ours, undefined, { kind, recipientType: 'client', recipientId: m.clientId || undefined, recipientName: m.name || undefined, appointmentId: m.apptId || undefined, tokens }).catch(() => null); texted = !!r?.ok; }
  if (m.email && (via.includes('email') || !texted)) { const w = wordsFor(tenant, kind, tokens, ours); await D.mail(db, t, { to: m.email, subject: w.subject, lines: w.lines, kind, tokens, apptId: m.apptId || null, clientId: m.clientId || null, name: m.name || null }).catch(() => null); }
}
async function zoneOf(tenant: any) { const { tenantTimeZone } = await import('@/lib/tenant-time'); return tenantTimeZone(tenant); }
async function dateOf(n: number, tz: string) { const { wallParts } = await import('@/lib/tenant-time'); const p = wallParts(new Date(n), tz); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; }
async function dayStart(date: string, tz: string) { const { wallToUtc } = await import('@/lib/tenant-time'); return wallToUtc(date, 0, 0, tz).getTime(); }
const addDay = (date: string, n: number) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const clock = (n: number, tz: string) => new Date(n).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).replace(' ', ' ');
const dayWord = (n: number, tz: string, now: number) => { const d = new Date(n).toLocaleDateString('en-US', { timeZone: tz }); if (d === new Date(now).toLocaleDateString('en-US', { timeZone: tz })) return 'today';
  if (d === new Date(now + DAY).toLocaleDateString('en-US', { timeZone: tz })) return 'tomorrow'; return new Date(n).toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'short', day: 'numeric' }); };
const when = (n: number, tz: string, now: number) => { const w = dayWord(n, tz, now); return w === 'today' ? clock(n, tz) : `${w} at ${clock(n, tz)}`; };

export type TidyConfig = TidySettings & { gapMode: 'ask' | 'waitlist' | 'tidy'; autoAsk: boolean };
/** The business's settings, with any per-provider choice of what happens to a gap. */
export function settingsOf(tenant: any, staffId?: string | null): TidyConfig {
  const s = tenant?.tidy || {}; const mine = (staffId && s.byStaff?.[staffId]) || {};
  const num = (v: any, d: number, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
  return { maxEarlierMin: num(s.maxEarlierMin, TIDY_DEFAULTS.maxEarlierMin, 15, 480), minNoticeMin: num(s.minNoticeMin, TIDY_DEFAULTS.minNoticeMin, 30, 600), maxAsks: num(s.maxAsks, TIDY_DEFAULTS.maxAsks, 1, 6), lightMax: num(s.lightMax, TIDY_DEFAULTS.lightMax, 1, 3),
    gapMode: (['ask', 'waitlist', 'tidy'].includes(mine.gapMode) ? mine.gapMode : ['ask', 'waitlist', 'tidy'].includes(s.gapMode) ? s.gapMode : 'ask'), autoAsk: false };
}

// ── A provider's day ─────────────────────────────────────────────────────────────────
async function staffAppts(db: any, t: string, staffId: string) { return rows(await db.collection(`${T(t)}/appointments`).where('staffId', '==', staffId).get()).filter((a: any) => !DEAD.includes(String(a.status || ''))); }
async function saidNo(db: any, t: string, date: string) {
  const out = new Set<string>(); for (const a of rows(await db.collection(`${T(t)}/tidyAsks`).where('date', '==', date).get())) for (const m of a.moves || []) if (m.answer === 'no') out.add(m.apptId); return out;
}
function visitOf(a: any, no: Set<string>): Visit {
  const s = ms(a.startTime), e = ms(a.endTime) || s + (Number(a.duration) || 60) * MIN;
  const fixed = HERE.includes(String(a.status || '')) ? 'already here' : a.partyId || a.groupId || a.groupBookingId ? 'part of a group booking' : a.isWalkIn ? 'a walk-in'
    : no.has(a.id) ? 'said no today' : !(a.clientPhone || a.phone) && !a.clientId ? 'no number to ask' : a.isRenterBooking ? 'a renter’s client' : null;
  return { id: a.id, start: s, end: e, name: a.clientName || '', clientId: a.clientId || null, serviceId: a.serviceId || null, padBefore: Number(a.padBefore) || 0, padAfter: Number(a.padAfter) || 0, fixed, keen: a.soonerOn === true };
}
/** The booking engine with these visits taken out (they're moving) and holds ignored — "could this visit go here?" */
function fitsFor(e: any, D: any, date: string, staffId: string) {
  const cache = new Map<string, Set<number>>();
  return (v: Visit, to: number, moving: Set<string>) => {
    if (!e || !v.serviceId) return true;
    const k = `${[...moving].sort().join(',')}|${v.serviceId}`;
    if (!cache.has(k)) {
      const sub = e.data?.ap?.docs ? { ...e, data: { ...e.data, ap: { ...e.data.ap, docs: e.data.ap.docs.filter((d: any) => !moving.has(d.id)) }, sb: e.data.sb ? { ...e.data.sb, docs: e.data.sb.docs.filter((d: any) => !HOLDS.includes((d.data?.() || {}).reason)) } : e.data.sb } } : e;
      cache.set(k, new Set((D.openTimes(sub, { date, serviceId: v.serviceId, staffId }) || []).map((s: any) => ms(s.startIso))));
    }
    return cache.get(k)!.has(to);
  };
}

export async function tidyPlans(db: any, t: string, staffId: string, date: string | null, now = Date.now(), d: Deps = {}) {
  const D = await deps(d); const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant); const S = settingsOf(tenant, staffId);
  const day = date || (await dateOf(now, tz)); const d0 = await dayStart(day, tz), d1 = await dayStart(addDay(day, 1), tz);
  const no = await saidNo(db, t, day);
  const appts = (await staffAppts(db, t, staffId)).filter((a: any) => ms(a.startTime) >= d0 && ms(a.startTime) < d1).sort((a: any, b: any) => ms(a.startTime) - ms(b.startTime));
  const visits = appts.map((a: any) => visitOf(a, no));
  const blocks: Block[] = rows(await db.collection(`${T(t)}/staffBlocks`).where('staffId', '==', staffId).get())
    .filter((b: any) => !HOLDS.includes(b.reason) && !(b.until && ms(b.until) <= now) && ms(b.startTime) >= d0 && ms(b.startTime) < d1)
    .map((b: any) => ({ start: ms(b.startTime), end: ms(b.startTime) + (Number(b.duration) || 30) * MIN, kind: 'break' as const }));
  const e = await D.engine(db, t);
  const r = planDay({ visits, blocks, now, settings: S, fits: fitsFor(e, D, day, staffId) });
  const live = rows(await db.collection(`${T(t)}/tidyAsks`).where('staffId', '==', staffId).get()).filter((a: any) => a.status === 'asking');
  const label = (p: Plan) => ({ ...p, finishLabel: clock(p.finishTo, tz), fromLabel: clock(p.finishFrom, tz),
    moves: p.moves.map((m) => { const v = visits.find((x: Visit) => x.id === m.id)!; const a = appts.find((x: any) => x.id === m.id); return { ...m, name: first(v.name), service: String(a?.serviceName || ''), fromLabel: clock(m.from, tz), toLabel: clock(m.to, tz), keen: !!v.keen }; }) });
  return { ok: true, date: day, tz, settings: S, gap: r.gap ? { ...r.gap, label: `${clock(r.gap.start, tz)}–${clock(r.gap.end, tz)}`, minutes: Math.round((r.gap.end - r.gap.start) / MIN) } : null, plans: r.plans.map(label), why: r.why,
    day: visits.map((v: Visit) => ({ id: v.id, name: first(v.name), start: v.start, end: v.end, label: clock(v.start, tz), service: String(appts.find((a: any) => a.id === v.id)?.serviceName || ''), fixed: v.fixed })),
    asking: live.filter((a: any) => a.date === day).map(askSummary(tz, now)) };
}

/** Light days in the next two weeks whose visits each fit exactly into a gap on a nearby working day. */
export async function clearPlans(db: any, t: string, staffId: string, now = Date.now(), d: Deps = {}) {
  const D = await deps(d); const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant); const S = settingsOf(tenant, staffId);
  const e = await D.engine(db, t);
  const appts = (await staffAppts(db, t, staffId)).filter((a: any) => ms(a.startTime) > now + 24 * H && ms(a.startTime) < now + 15 * DAY);
  const byDate = new Map<string, any[]>(); for (const a of appts) { const k = await dateOf(ms(a.startTime), tz); byDate.set(k, [...(byDate.get(k) || []), a]); }
  const out: any[] = [];
  for (const [date, list] of [...byDate.entries()].sort()) {
    if (list.length > S.lightMax) continue;
    const no = await saidNo(db, t, date); const visits = list.map((a: any) => visitOf(a, no)); if (visits.some((v: Visit) => v.fixed)) continue;
    const slots = new Map<string, Slot[]>();
    for (const v of visits) {
      const opts: Slot[] = [];
      for (const [d2, other] of byDate.entries()) {
        if (d2 === date || other.length <= S.lightMax || Math.abs(Date.parse(`${d2}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) > 7 * DAY) continue;
        const dayVisits = other.map((a: any) => visitOf(a, new Set()));
        const sub = e?.data?.ap?.docs ? { ...e, data: { ...e.data, ap: { ...e.data.ap, docs: e.data.ap.docs.filter((x: any) => x.id !== v.id) } } } : e;
        for (const s of (v.serviceId ? D.openTimes(sub, { date: d2, serviceId: v.serviceId, staffId }) : []) as any[]) {
          const st = ms(s.startIso) - (v.padBefore || 0) * MIN, en = st + (v.end - v.start) + ((v.padBefore || 0) + (v.padAfter || 0)) * MIN; if (st < now + 24 * H) continue;
          const f = touchOf(st, en, dayVisits); if (f.touch) opts.push({ id: v.id, date: d2, start: st, end: en, ...f });
        }
      }
      slots.set(v.id, opts);
    }
    const moves = clearDay(visits, slots); if (!moves) continue;
    out.push({ kind: 'clear', date, dayLabel: new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' }), key: planKey(moves),
      moves: moves.map((m) => { const a = list.find((x: any) => x.id === m.id); const sl = slots.get(m.id)!.find((s) => s.start + ((Number(a.padBefore) || 0) * MIN) === m.to);
        return { ...m, name: first(a.clientName), service: String(a.serviceName || ''), fromLabel: when(m.from, tz, now), toLabel: when(m.to, tz, now), exact: !!sl?.exact }; }) });
  }
  return { ok: true, tz, days: out };
}

// ── Asking ───────────────────────────────────────────────────────────────────────────
const askSummary = (_tz: string, _now: number) => (a: any) => ({ id: a.id, tz: _tz, kind: a.kind, date: a.date, status: a.status, why: a.why || null, deadline: a.deadline, finishLabel: a.finishLabel || null,
  moves: (a.moves || []).map((m: any, i: number) => ({ name: m.name, fromLabel: m.fromLabel, toLabel: m.toLabel, answer: m.answer, moved: !!m.movedAt, asking: a.status === 'asking' && (a.oneAtATime ? a.cur === i : !m.answer) })), oneAtATime: !!a.oneAtATime, movedCount: (a.moves || []).filter((m: any) => m.movedAt || (a.status === 'done' && !a.oneAtATime)).length, when: a.createdAt, dayFreed: a.kind === 'clear' ? a.dayLabel : null, blocked: !!a.dayBlocked, staffName: first(a.staffName), staffId: a.staffId });

/** The provider taps "Ask": the plan is worked out again here (never trusted from the browser), then only its people are texted. */
export async function askTidy(db: any, t: string, actor: { staffId: string; name: string }, o: { staffId: string; date?: string | null; key: string; kind?: 'day' | 'clear' }, now = Date.now(), d: Deps = {}) {
  const D = await deps(d); const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant);
  let plan: any = null, date = o.date || '';
  if (o.kind === 'clear') { const c = await clearPlans(db, t, o.staffId, now, d); plan = c.days.find((x: any) => x.key === o.key); date = plan?.date || ''; }
  else { const p = await tidyPlans(db, t, o.staffId, o.date || null, now, d); plan = p.plans.find((x: any) => x.key === o.key); date = p.date; }
  if (!plan) return { ok: false, error: 'This plan is no longer possible because the day has changed. Here are the options that work now.' };
  const live = rows(await db.collection(`${T(t)}/tidyAsks`).where('staffId', '==', o.staffId).get()).find((a: any) => a.status === 'asking' && a.date === date);
  if (live) return { ok: false, error: 'You are already asking clients about this day. Please wait for their answers, or cancel that request first.' };
  const { linkOrigin } = await import('@/lib/app-origin'); if (!linkOrigin(tenant, '')) return { ok: false, error: 'Please set your app’s web address first (Settings → Business), so the text can include a link.' };
  const staff = (await db.doc(`${T(t)}/staff/${o.staffId}`).get()).data() || {};
  const ref = db.collection(`${T(t)}/tidyAsks`).doc(); const moves: any[] = [];
  // In the plan's order: the first fills the gap, and each one after fills the time the one before left. Every move fits
  // on its own once the ones before it are made, so each yes can be final.
  for (const [i, m] of plan.moves.entries()) {
    const a: any = (await db.doc(`${T(t)}/appointments/${m.id}`).get()).data() || {}; const cl: any = a.clientId ? ((await db.doc(`${T(t)}/clients/${a.clientId}`).get()).data() || {}) : {};
    moves.push({ apptId: m.id, from: iso(m.from), to: iso(m.to), name: a.clientName || '', phone: String(a.clientPhone || cl.phone || cl.phoneNumber || ''), clientId: a.clientId || null, service: String(a.serviceName || ''), serviceId: a.serviceId || null,
      fromLabel: o.kind === 'clear' ? when(m.from, tz, now) : clock(m.from, tz), toLabel: o.kind === 'clear' ? when(m.to, tz, now) : clock(m.to, tz), token: `${ref.id}.${i}.${randomBytes(9).toString('base64url')}`, answer: null, askedAt: null, movedAt: null,
      dur: Math.round((ms(a.endTime) - ms(a.startTime)) / MIN) || 60, padBefore: Number(a.padBefore) || 0, padAfter: Number(a.padAfter) || 0, noText: !!(cl.smsOptOut || cl.smsConsent === false) });
  }
  { const { budgetLeft } = await import('@/lib/text-budget'); for (const m of moves) if (m.phone && (await budgetLeft(db, t, m.phone, 'tidy_ask', now)) <= 0) return { ok: false, error: `${first(m.name)} has already received texts from us today. Please call them, or choose another plan.` }; }
  if (moves.some((m) => !m.phone || m.noText)) return { ok: false, error: `${first(moves.find((m) => !m.phone || m.noText)!.name)} cannot be texted (there is no mobile number on file, or they have opted out of texts). Please call them, or choose another plan.` };
  const ask: any = { id: ref.id, kind: o.kind === 'clear' ? 'clear' : 'day', staffId: o.staffId, staffName: staff.name || '', date, dayLabel: plan.dayLabel || null, moves, status: 'asking', cur: 0, deadline: null, createdAt: iso(now), askedBy: actor.name, finishLabel: plan.finishLabel || null, oneAtATime: true };
  if (!(await claimDay(db, t, ask))) return { ok: false, error: 'You are already asking clients about this day. Please wait for their answers, or cancel that request first.' };
  // A gap the waitlist was waiting on: it's being tidied now.
  for (const op of rows(await db.collection(`${T(t)}/openings`).where('status', '==', 'open').get()).filter((x: any) => x.staffId === o.staffId && moves.some((m) => ms(m.to) < ms(x.end) && ms(m.to) + m.dur * MIN > ms(x.start))))
    await db.doc(`${T(t)}/openings/${op.id}`).set({ decided: 'tidy', tidyAskId: ref.id }, { merge: true });
  const first0 = await askStep(db, t, ask, 0, now, D, tenant);
  if (!first0.ok) { await stop(db, t, ref.id, 'failed', `${first(moves[0].name)} couldn’t be texted`, now, d); return { ok: false, error: first0.error === 'closed' ? 'This request was closed before it could be sent. Please try again.' : first0.error }; }
  return { ok: true, askId: ref.id, deadline: first0.deadline };
}
// ── Come earlier (board QA-01) ───────────────────────────────────────────────────────
const FIXED_WORDS: Record<string, (n: string) => string> = {
  'already here': () => 'They’re already here.',
  'part of a group booking': () => 'This visit is part of a group, so it can’t move on its own.',
  'a walk-in': () => 'A walk-in isn’t booked for a time.',
  'said no today': (n) => `${n} said no to an earlier time today.`,
  'a renter’s client': () => 'This visit is with a renter, so it isn’t offered from here.',
};
const minutesWords = (n: number) => (n % 60 === 0 ? `${n / 60} hour${n === 60 ? '' : 's'}` : `${n} minutes`);
/** The earlier times today one visit not yet here can be offered: open with its own provider for its own service (the
 *  booking engine's say: shifts, rooms, buffers; a time held for someone else isn't open), at least 15 minutes earlier,
 *  within the business's Tidy my day rules (how much earlier, and enough notice to get here). Earliest first, at most four. */
export async function earlierFor(db: any, t: string, apptId: string, now = Date.now(), d: Deps = {}) {
  const D = await deps(d); const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant);
  const snap = await db.doc(`${T(t)}/appointments/${apptId}`).get(); const a: any = snap.exists ? { id: snap.id, ...(snap.data() || {}) } : null;
  if (!a || DEAD.includes(String(a.status || ''))) return { ok: false as const, error: 'That visit couldn’t be found, or it was canceled.' };
  const start = ms(a.startTime); const day = await dateOf(now, tz); const name = first(a.clientName);
  if (!start || (await dateOf(start, tz)) !== day) return { ok: false as const, error: 'This is only for today’s visits.' };
  if (start <= now) return { ok: false as const, error: 'Their time has already come.' };
  // (Checked here as on the screen: here in any way, started, or a renter's client whatever contact details they have.)
  if (hereNow(a) || HERE.includes(String(a.status || ''))) return { ok: false as const, error: 'They’re already here.' };
  if (begun(a)) return { ok: false as const, error: 'Their visit has already started.' };
  if (a.isRenterBooking) return { ok: false as const, error: FIXED_WORDS['a renter’s client'](name) };
  if (a.isWalkIn === true || a.walkInId) return { ok: false as const, error: FIXED_WORDS['a walk-in'](name) };
  const v = visitOf(a, await saidNo(db, t, day));
  if (v.fixed && v.fixed !== 'no number to ask') return { ok: false as const, error: (FIXED_WORDS[v.fixed] || (() => 'This visit can’t be moved from here.'))(name) };
  if (!a.staffId || !a.serviceId) return { ok: false as const, error: 'This visit has no provider or service on it, so open times can’t be checked.' };
  // One ask at a time on a provider's day (Tidy my day's, or this), so two people are never offered the same time.
  const live = rows(await db.collection(`${T(t)}/tidyAsks`).where('staffId', '==', a.staffId).get()).find((x: any) => x.status === 'asking' && x.date === day);
  if (live) return { ok: false as const, error: (live.moves || []).some((x: any) => x.apptId === a.id) ? `${name} has already been asked. Their answer is due by ${clock(ms(live.deadline), tz)}.`
    : `${firstOr(a.staffName) || 'This provider'} is already waiting on another client’s answer about today. Please try again once it’s answered.` };
  const S = settingsOf(tenant, a.staffId);
  const e = await D.engine(db, t);
  const sub = e?.data?.ap?.docs ? { ...e, data: { ...e.data, ap: { ...e.data.ap, docs: e.data.ap.docs.filter((x: any) => x.id !== a.id) } } } : e;
  const open = [...new Set<number>((D.openTimes(sub, { date: day, serviceId: a.serviceId, staffId: a.staffId }) || []).map((x: any) => ms(x.startIso)))];
  const earlier = open.filter((to) => to > now && to <= start - EARLIER_MIN * MIN);
  const times = earlier.filter((to) => !cantMove({ ...v, fixed: null }, to, now, S)).sort((x, y) => x - y).slice(0, 4);
  const fromLabel = clock(start, tz);
  if (!times.length) {
    const soon = earlier.some((to) => to - now < S.minNoticeMin * MIN);
    return { ok: false as const, none: true, error: `No earlier time is open for ${name} today.`, why: soon ? `Times less than ${minutesWords(S.minNoticeMin)} away aren’t offered, so there’s time to get here (Settings, Automations).` : null };
  }
  return { ok: true as const, tz, day, appt: a, name, fromLabel, times: times.map((at) => ({ at, label: clock(at, tz) })), keen: !!v.keen };
}
/** Ask them: the times are worked out again here (never trusted from the browser), their new time is held until they
 *  answer, and the first message goes as `say` sends it (by text, email or both). Never twice at once for one visit. */
export async function askEarlier(db: any, t: string, actor: { staffId: string; name: string }, o: { apptId: string; at: number; via: ('text' | 'email')[]; phone: string; email: string; say: Say }, now = Date.now(), d: Deps = {}) {
  const D = await deps(d); const r = await earlierFor(db, t, o.apptId, now, d); if (!r.ok) return r;
  if (!r.times.some((x) => x.at === o.at)) return { ok: false as const, error: 'That time is no longer open. Please choose another.' };
  const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = r.tz; const a = r.appt;
  const { linkOrigin } = await import('@/lib/app-origin'); if (!linkOrigin(tenant, '')) return { ok: false as const, error: 'Please set your app’s web address first (Settings → Business), so the message can include a link.' };
  if (o.via.includes('text') && o.phone) { const { budgetLeft } = await import('@/lib/text-budget'); if ((await budgetLeft(db, t, o.phone, 'tidy_ask', now)) <= 0) return { ok: false as const, error: `${r.name} has already received texts from us today. ${o.email ? 'Choose Email instead, or call them.' : 'Please call them.'}` }; }
  const staff = (await db.doc(`${T(t)}/staff/${a.staffId}`).get()).data() || {};
  const id = `e_${createHash('sha256').update(`${a.id}|${ms(a.startTime)}`).digest('base64url').slice(0, 22)}`; const ref = db.doc(`${T(t)}/tidyAsks/${id}`);
  const m = { apptId: a.id, from: iso(ms(a.startTime)), to: iso(o.at), name: a.clientName || '', phone: o.phone, email: o.email, via: o.via, clientId: a.clientId || null, service: String(a.serviceName || ''), serviceId: a.serviceId || null,
    fromLabel: r.fromLabel, toLabel: clock(o.at, tz), token: `${id}.0.${randomBytes(9).toString('base64url')}`, answer: null, askedAt: null, movedAt: null,
    dur: Math.round((ms(a.endTime) - ms(a.startTime)) / MIN) || 60, padBefore: Number(a.padBefore) || 0, padAfter: Number(a.padAfter) || 0 };
  const ask: any = { id, kind: 'earlier', staffId: a.staffId, staffName: staff.name || a.staffName || '', date: r.day, dayLabel: null, moves: [m], status: 'asking', cur: 0, deadline: null, createdAt: iso(now), askedBy: actor.name, askedById: actor.staffId, finishLabel: null, oneAtATime: true };
  if (!(await claimDay(db, t, ask))) return { ok: false as const, error: (((await ref.get()).data() || {}) as any).status === 'asking' ? `${r.name} has already been asked.` : `${firstOr(ask.staffName) || 'This provider'} is already waiting on another client’s answer about today. Please try again once it’s answered.` };
  // A gap the waitlist was waiting on: it's being offered to them now.
  for (const op of rows(await db.collection(`${T(t)}/openings`).where('status', '==', 'open').get()).filter((x: any) => x.staffId === a.staffId && ms(m.to) < ms(x.end) && ms(m.to) + m.dur * MIN > ms(x.start)))
    await db.doc(`${T(t)}/openings/${op.id}`).set({ decided: 'tidy', tidyAskId: id }, { merge: true });
  const st = await askStep(db, t, ask, 0, now, D, tenant, o.say);
  if (!st.ok) { await stop(db, t, id, 'failed', `${r.name} couldn’t be reached`, now, d, { quiet: true }); return { ok: false as const, error: st.error === 'closed' ? 'This request was closed before it could be sent. Please try again.' : st.error || 'It couldn’t be sent.' }; }
  // On the visit too, once they've been asked, so it isn't suggested again today (lib/suggestions).
  await db.doc(`${T(t)}/appointments/${a.id}`).set({ earlierAsk: { askId: id, at: iso(now) } }, { merge: true }).catch(() => {});
  return { ok: true as const, askId: id, deadline: st.deadline || null, how: st.how || '', name: r.name, toLabel: m.toLabel, fromLabel: r.fromLabel };
}

/** One ask at a time on a provider's day, claimed in one step with the ask itself, so two people asking at the same moment
 *  (about two clients, or Come earlier and Tidy my day) can't both start and offer the same time. The claim stands only
 *  while its ask is still asking, so nothing has to clear it. Server-only (tenants/{t}/private). */
async function claimDay(db: any, t: string, ask: any): Promise<boolean> {
  const lock = db.doc(`${T(t)}/private/tidyDay_${ask.staffId}_${ask.date}`); const ref = db.doc(`${T(t)}/tidyAsks/${ask.id}`);
  return db.runTransaction(async (tx: any) => {
    const l: any = (await tx.get(lock)).data() || {};
    const held: any = l.askId ? (await tx.get(db.doc(`${T(t)}/tidyAsks/${l.askId}`))).data() : null;
    const mine: any = (await tx.get(ref)).data();
    if (mine?.status === 'asking' || (held?.status === 'asking' && l.askId !== ask.id)) return false;
    tx.set(lock, { askId: ask.id, at: ask.createdAt }); tx.set(ref, ask); return true;
  });
}
/** Long enough to answer; short enough that whoever moves still has time to get here. */
export const deadlineFor = (kind: string, to: number, now: number) => (kind === 'clear' ? Math.max(now + 2 * H, Math.min(now + 24 * H, to - 12 * H)) : Math.max(now + 10 * MIN, Math.min(now + 30 * MIN, to - 45 * MIN)));
/** The first message of an ask, sent by whoever built it (Come earlier: as it was left, by text, email or both). */
export type Say = (o: { link: string; by: string }) => Promise<{ ok: boolean; texted?: boolean; how?: string; error?: string }>;
/** Ask one person: hold her new time until she answers, then text her (or send what `say` sends). */
async function askStep(db: any, t: string, ask: any, i: number, now: number, D: any, tenant?: any, say?: Say): Promise<{ ok: boolean; deadline?: string; error?: string; how?: string }> {
  tenant = tenant || (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant); const m = ask.moves[i];
  const { budgetLeft, spendBudget } = await import('@/lib/text-budget');
  const byText = (Array.isArray(m.via) ? m.via.includes('text') : true) && !!m.phone;   // (an email alone isn't one of the day's texts)
  if (byText && (await budgetLeft(db, t, m.phone, 'tidy_ask', now)) <= 0) return { ok: false, error: `${first(m.name)} has already received texts from us today.` };
  const { linkOrigin } = await import('@/lib/app-origin'); const base = linkOrigin(tenant, '');
  const deadline = deadlineFor(ask.kind, ms(m.to), now); const ref = db.doc(`${T(t)}/tidyAsks/${ask.id}`);
  // Only while the ask is still open (a cancel or the overnight check may have closed it a moment ago).
  const claimed = await db.runTransaction(async (tx: any) => { const a: any = (await tx.get(ref)).data() || {}; if (a.status !== 'asking' || (i > 0 && !a.moves?.[i - 1]?.movedAt) || a.moves?.[i]?.askedAt) return null;
    const moves = a.moves.map((x: any, j: number) => (j === i ? { ...x, askedAt: iso(now) } : x));
    tx.update(ref, { cur: i, deadline: iso(deadline), moves });
    tx.set(db.doc(`${T(t)}/staffBlocks/tidy_${ask.id}_${i}`), { staffId: ask.staffId, startTime: iso(ms(m.to) - m.padBefore * MIN), duration: m.dur + m.padBefore + m.padAfter, reason: 'tidy_hold', label: 'Held while a client is asked to move', until: iso(deadline), tidyAskId: ask.id, createdAt: iso(now) });
    return moves; });
  if (!claimed) return { ok: false, error: 'closed' };
  ask.moves = claimed; ask.cur = i; ask.deadline = iso(deadline);
  const link = `${base}/m/${encodeURIComponent(t)}/${m.token}`; const by = dayWord(deadline, tz, now) === 'today' ? clock(deadline, tz) : when(deadline, tz, now);
  if (say) {
    const r = await say({ link, by }); if (!r.ok) return { ok: false, error: r.error || 'It couldn’t be sent.' };
    if (r.texted) await spendBudget(db, t, m.phone, 'tidy_ask', now).catch(() => {});
    return { ok: true, deadline: iso(deadline), how: r.how };
  }
  if (byText) await spendBudget(db, t, m.phone, 'tidy_ask', now).catch(() => {});
  const same = ask.kind !== 'clear' && dayWord(ms(m.to), tz, now) === 'today' && dayWord(ms(m.from), tz, now) === 'today';   // "come at 1:00 PM instead of 4:30 PM" today; the day named otherwise
  const to = same ? clock(ms(m.to), tz) : dayAt(ms(m.to), tz, now), from = same ? clock(ms(m.from), tz) : dayAt(ms(m.from), tz, now);
  await D.send(db, t, m.phone, askText({ first: first(m.name), provider: firstOr(ask.staffName), to, from, service: String(m.service || '').toLowerCase(), link, sameDay: same, by }), undefined,
    { kind: same ? 'tidy_ask' : 'tidy_ask_day', recipientType: 'client', recipientId: m.clientId || undefined, recipientName: m.name || undefined, appointmentId: m.apptId || undefined, tokens: tokensOf(m, ask, tenant, { new_time: to, old_time: from, by, link }) });
  return { ok: true, deadline: iso(deadline) };
}

async function byToken(db: any, t: string, token: string) {
  const [id, i] = String(token || '').split('.'); if (!/^[\w-]{1,60}$/.test(id || '')) return null;
  const s = await db.doc(`${T(t)}/tidyAsks/${id}`).get(); if (!s.exists) return null; const ask: any = { id: s.id, ...(s.data() || {}) };
  const m = (ask.moves || [])[Number(i)]; return m && m.token === token ? { ask, m, i: Number(i) } : null;
}
export async function tidyView(db: any, t: string, token: string, now = Date.now()) {
  const x = await byToken(db, t, token); if (!x) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
  const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant); const { ask, m, i } = x;
  const asked = ask.oneAtATime ? ask.cur === i && !!m.askedAt : true;
  const state = m.movedAt || (ask.status === 'done' && !ask.oneAtATime && m.answer === 'yes') ? 'moved' : ask.status !== 'asking' || !asked ? (m.answer === 'no' ? 'kept' : 'nochange') : m.answer || (ms(ask.deadline) <= now ? 'nochange' : 'open');
  const same = ask.kind !== 'clear' && dayWord(ms(m.to), tz, now) === 'today';
  return { ok: true, state, business: String(tenant.name || ''), provider: firstOr(ask.staffName), service: m.service, to: same ? m.toLabel : dayAt(ms(m.to), tz, now), from: same ? m.fromLabel : dayAt(ms(m.from), tz, now), day: dayWord(ms(m.to), tz, now), sameDay: same, minutes: m.dur };
}
/** Yes / keep my time. One person at a time: a yes is final straight away, then the next person is asked; a no (or no
 *  answer) stops it there, and nobody who already moved is ever told "never mind". */
export async function tidyAnswer(db: any, t: string, token: string, yes: boolean, now = Date.now(), d: Deps = {}) {
  const x = await byToken(db, t, token); if (!x) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
  const ref = db.doc(`${T(t)}/tidyAsks/${x.ask.id}`);
  // A tap that isn't the live question (a repeat, another tab, too late): answer with what actually happened to her.
  const own = (ask: any) => { const m = ask?.moves?.[x.i] || {}; return m.movedAt ? 'moved' : m.answer === 'no' ? 'kept' : 'nochange'; };
  if (x.ask.oneAtATime) {
    const r: any = await db.runTransaction(async (tx: any) => {
      const ask: any = { id: x.ask.id, ...((await tx.get(ref)).data() || {}) };
      if (ask.status !== 'asking' || ms(ask.deadline) <= now || ask.cur !== x.i || ask.moves[x.i]?.answer) return { closed: true, ask };
      const m = ask.moves[x.i];
      if (!yes) { const moves = ask.moves.map((mm: any, i: number) => (i === x.i ? { ...mm, answer: 'no', answeredAt: iso(now) } : mm)); tx.update(ref, { moves }); return { ask: { ...ask, moves }, no: true }; }
      // Yes: check the move still fits, and make it, in this same step.
      const ap = await tx.get(db.doc(`${T(t)}/appointments/${m.apptId}`)); const a: any = ap.exists ? ap.data() : null;
      const near = await tx.get(db.collection(`${T(t)}/appointments`).where('startTime', '>=', iso(ms(m.to) - DAY)).where('startTime', '<=', iso(ms(m.to) + DAY)));
      const s0 = ms(m.to) - m.padBefore * MIN, e0 = ms(m.to) + (m.dur + m.padAfter) * MIN;
      const clash = near.docs.some((doc: any) => { if (doc.id === m.apptId) return false; const o: any = doc.data() || {}; if (o.staffId !== ask.staffId || DEAD.includes(String(o.status || ''))) return false;
        const oS = ms(o.startTime) - (Number(o.padBefore) || 0) * MIN, oE = (ms(o.endTime) || ms(o.startTime) + 3600e3) + (Number(o.padAfter) || 0) * MIN; return s0 < oE && e0 > oS; });
      const moves = ask.moves.map((mm: any, i: number) => (i === x.i ? { ...mm, answer: 'yes', answeredAt: iso(now), ...(a && !clash && !DEAD.includes(String(a.status || '')) && ms(a.startTime) === ms(m.from) ? { movedAt: iso(now) } : {}) } : mm));
      if (!moves[x.i].movedAt) { tx.update(ref, { moves }); return { ask: { ...ask, moves }, failed: true }; }
      const dur = ms(a.endTime) - ms(a.startTime) || m.dur * MIN;
      const move = { startTime: m.to, endTime: iso(ms(m.to) + dur), previousStartTime: a.startTime, rescheduledAt: iso(now), rescheduledBy: 'tidy_my_day', reminderSentAt: null, tidyAskId: ask.id };
      tx.set(db.doc(`${T(t)}/appointments/${m.apptId}`), { ...move, ...NEW_TIME }, { merge: true });   // (a new time: an old late start and its quick messages are done with)
      if (a.checkInToken) { tx.set(db.doc(`${T(t)}/appointmentCheckIns/${a.checkInToken}`), { ...move, ...NEW_TIME_PAGE }, { merge: true }); tx.set(db.doc(`appointmentCheckIns/${a.checkInToken}`), { ...move, ...NEW_TIME_PAGE }, { merge: true }); }
      const last = x.i === ask.moves.length - 1;
      // The last yes finishes it here; otherwise keep it open a few minutes while the next person is asked (askStep sets her deadline).
      tx.update(ref, last ? { moves, status: 'done', closedAt: iso(now) } : { moves, deadline: iso(now + 3 * MIN) });
      return { ask: { ...ask, moves, ...(last ? { status: 'done' } : {}) }, moved: true, last };
    });
    if (r.closed) return { ok: true, state: own(r.ask) };
    if (r.no) { await stop(db, t, r.ask.id, 'declined', `${first(x.m.name)} would prefer to keep their current time`, now, d); return { ok: true, state: 'kept' }; }
    if (r.failed) { await stop(db, t, r.ask.id, 'failed', 'the schedule changed while they were answering', now, d); return { ok: true, state: 'nochange' }; }
    const ask = r.ask; const D = await deps(d); const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant);
    await db.doc(`${T(t)}/staffBlocks/tidy_${ask.id}_${x.i}`).delete().catch(() => {});
    { const to = dayAt(ms(x.m.to), tz, now); await tellClient(db, t, tenant, x.m, 'tidy_done', doneText({ first: first(x.m.name), to, service: String(x.m.service || '').toLowerCase(), provider: firstOr(ask.staffName) }), tokensOf(x.m, ask, tenant, { new_time: to }), D); }
    const S = settingsOf(tenant, ask.staffId); const next = x.i + 1;
    if (r.last) { await done(db, t, ask, now, d, true); return { ok: true, state: 'moved' }; }
    const nm = ask.moves[next];
    if (ms(nm.to) - now < S.minNoticeMin * MIN) { await stop(db, t, ask.id, 'stopped', `there wasn’t enough time left to ask ${first(nm.name)}`, now, d); return { ok: true, state: 'moved' }; }
    const st = await askStep(db, t, ask, next, now, D, tenant);
    if (!st.ok && st.error !== 'closed') await stop(db, t, ask.id, 'stopped', `${first(nm.name)} couldn’t be texted again today`, now, d);
    return { ok: true, state: 'moved' };
  }
  // Asked before this changed (everyone texted at once): the old way, everyone moves together.
  const r = await db.runTransaction(async (tx: any) => { const ask: any = { id: x.ask.id, ...((await tx.get(ref)).data() || {}) };
    if (ask.status !== 'asking' || ms(ask.deadline) <= now) return { closed: true, ask };
    const moves = ask.moves.map((m: any, i: number) => (i === x.i ? { ...m, answer: yes ? 'yes' : 'no', answeredAt: iso(now) } : m)); tx.update(ref, { moves }); return { ask: { ...ask, moves } }; });
  if ((r as any).closed) return { ok: true, state: (r as any).ask?.status === 'done' && yes ? 'moved' : own((r as any).ask) };
  const ask = (r as any).ask;
  if (!yes) { await stop(db, t, ask.id, 'declined', `${first(x.m.name)} would prefer to keep their current time`, now, d); return { ok: true, state: 'kept' }; }
  if (ask.moves.every((m: any) => m.answer === 'yes')) { const c = await moveThese(db, t, ask, ask.moves.map((_: any, i: number) => i), now, d); if (!c) { await stop(db, t, ask.id, 'failed', 'the schedule changed while clients were responding', now, d); return { ok: true, state: 'nochange' }; } await done(db, t, ask, now, d); return { ok: true, state: 'moved' }; }
  return { ok: true, state: 'yes' };
}

async function release(db: any, t: string, ask: any) { for (let i = 0; i < (ask.moves || []).length; i++) await db.doc(`${T(t)}/staffBlocks/tidy_${ask.id}_${i}`).delete().catch(() => {}); }
async function tellProvider(db: any, t: string, staffId: string, message: string, now: number) {
  const r = db.collection(`${T(t)}/notifications`).doc(); await r.set({ id: r.id, userId: staffId, type: 'tidy', link: '/tidy', read: false, createdAt: iso(now), message });
}
/** Move these appointments to their new times, checked again first. Each one moved is thanked and confirmed. */
async function moveThese(db: any, t: string, ask: any, idx: number[], now: number, d: Deps): Promise<boolean> {
  const D = await deps(d); const list = idx.map((i) => ask.moves[i]);
  const ids = new Set(list.map((m: any) => m.apptId));
  const ok = await db.runTransaction(async (tx: any) => {
    if (((await tx.get(db.doc(`${T(t)}/tidyAsks/${ask.id}`))).data() || {}).status !== 'asking') return false;   // closed meanwhile
    const cur: any[] = []; for (const m of list) { const s = await tx.get(db.doc(`${T(t)}/appointments/${m.apptId}`)); cur.push(s.exists ? s.data() : null); }
    if (cur.some((a, i) => !a || DEAD.includes(String(a.status || '')) || ms(a.startTime) !== ms(list[i].from))) return false;    // something changed meanwhile
    const lo = Math.min(...list.map((m: any) => ms(m.to))) - DAY, hi = Math.max(...list.map((m: any) => ms(m.to))) + DAY;
    const near = await tx.get(db.collection(`${T(t)}/appointments`).where('startTime', '>=', iso(lo)).where('startTime', '<=', iso(hi)));
    for (const m of list) { const s = ms(m.to) - m.padBefore * MIN, e = ms(m.to) + (m.dur + m.padAfter) * MIN;
      for (const doc of near.docs) { if (ids.has(doc.id)) continue; const o: any = doc.data() || {}; if (o.staffId !== ask.staffId || DEAD.includes(String(o.status || ''))) continue;
        const oS = ms(o.startTime) - (Number(o.padBefore) || 0) * MIN, oE = (ms(o.endTime) || ms(o.startTime) + 3600e3) + (Number(o.padAfter) || 0) * MIN; if (s < oE && e > oS) return false; } }
    list.forEach((m: any, i: number) => { const a = cur[i]; const dur = ms(a.endTime) - ms(a.startTime) || m.dur * MIN;
      const move = { startTime: m.to, endTime: iso(ms(m.to) + dur), previousStartTime: a.startTime, rescheduledAt: iso(now), rescheduledBy: 'tidy_my_day', reminderSentAt: null, tidyAskId: ask.id };
      tx.set(db.doc(`${T(t)}/appointments/${m.apptId}`), { ...move, ...NEW_TIME }, { merge: true });
      if (a.checkInToken) { tx.set(db.doc(`${T(t)}/appointmentCheckIns/${a.checkInToken}`), { ...move, ...NEW_TIME_PAGE }, { merge: true }); tx.set(db.doc(`appointmentCheckIns/${a.checkInToken}`), { ...move, ...NEW_TIME_PAGE }, { merge: true }); } });
    tx.set(db.doc(`${T(t)}/tidyAsks/${ask.id}`), { moves: ask.moves.map((m: any, j: number) => (idx.includes(j) ? { ...m, movedAt: iso(now) } : m)) }, { merge: true });
    return true;
  });
  if (!ok) return false;
  for (const i of idx) await db.doc(`${T(t)}/staffBlocks/tidy_${ask.id}_${i}`).delete().catch(() => {});
  const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant);
  for (const m of list) { const to = dayAt(ms(m.to), tz, now); await tellClient(db, t, tenant, m, 'tidy_done', doneText({ first: first(m.name), to, service: String(m.service || '').toLowerCase(), provider: firstOr(ask.staffName) }), tokensOf(m, ask, tenant, { new_time: to }), D); }
  return true;
}
/** Everyone asked said yes: the gap is closed and the provider hears once. */
async function done(db: any, t: string, ask: any, now: number, _d: Deps, closed = false) {
  const ref = db.doc(`${T(t)}/tidyAsks/${ask.id}`);
  const ok = closed || await db.runTransaction(async (tx: any) => { const a: any = (await tx.get(ref)).data() || {}; if (a.status !== 'asking') return false; tx.update(ref, { status: 'done', closedAt: iso(now) }); return true; });
  if (!ok) return; await release(db, t, ask);
  for (const op of rows(await db.collection(`${T(t)}/openings`).where('status', '==', 'open').get()).filter((o: any) => o.tidyAskId === ask.id))
    await db.doc(`${T(t)}/openings/${op.id}`).set({ status: 'closed', closedAt: iso(now), closedWhy: 'tidied — clients moved up' }, { merge: true });
  if (ask.kind === 'earlier') {   // Come earlier: they said yes, and the time they left goes to the waitlist, or the day ends sooner
    const m = ask.moves[0]; const tz = await zoneOf((await db.doc(T(t)).get()).data() || {});
    await tellProvider(db, t, ask.staffId, `${first(m.name)} agreed to come in at ${m.toLabel} instead of ${m.fromLabel}.${await leftBehind(db, t, ask, 0, tz, now, true)}`, now); return;
  }
  await tellProvider(db, t, ask.staffId, ask.kind === 'clear' ? `${ask.dayLabel} is now clear, as every client agreed to move. Would you like to block the day so that no new bookings are made?` : `Your day has been tidied, as every client agreed to move.${ask.finishLabel ? ` You now finish at ${ask.finishLabel}.` : ''}`, now);
}
/** It stops here. Whoever already moved keeps the new time (each move stood on its own), so no client is told
 *  "never mind". With nobody moved, the gap goes back to the provider to decide; with some moved, the time the last
 *  of them left becomes an opening for the waitlist, unless it's the end of the day (then she simply finishes earlier). */
async function stop(db: any, t: string, askId: string, status: string, why: string | ((a: any) => string), now: number, d: Deps, o: { onlyIfLate?: boolean; quiet?: boolean } = {}) {
  const D = await deps(d); const ref = db.doc(`${T(t)}/tidyAsks/${askId}`);
  const ask: any = await db.runTransaction(async (tx: any) => { const a: any = { id: askId, ...((await tx.get(ref)).data() || {}) };
    if (a.status !== 'asking' || (o.onlyIfLate && ms(a.deadline) > now)) return null;
    const w = typeof why === 'function' ? why(a) : why; tx.update(ref, { status, why: w, closedAt: iso(now) }); return { ...a, status, why: w }; });
  if (!ask) return false;
  why = ask.why as string; await release(db, t, ask);
  const moved = (ask.moves || []).filter((m: any) => m.movedAt);
  const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant);
  if (!ask.oneAtATime) for (const m of ask.moves.filter((m: any) => m.answer === 'yes' && !m.movedAt)) { const from = dayAt(ms(m.from), tz, now); await tellClient(db, t, tenant, m, 'tidy_nochange', noChangeText({ first: first(m.name), from, service: String(m.service || '').toLowerCase(), provider: firstOr(ask.staffName) }), tokensOf(m, ask, tenant, { old_time: from }), D); }
  const mine = rows(await db.collection(`${T(t)}/openings`).where('status', '==', 'open').get()).filter((o: any) => o.tidyAskId === ask.id);
  if (!moved.length) {
    for (const op of mine) await db.doc(`${T(t)}/openings/${op.id}`).set({ decided: null, tidyAskId: null, awaitUntil: iso(now + 15 * MIN) }, { merge: true });
    if (o.quiet) return true;   // (whoever was asking is told on their own screen)
    if (ask.kind === 'earlier') { const m = ask.moves[0]; await tellProvider(db, t, ask.staffId, `${first(m.name)} was offered ${m.toLabel} instead of ${m.fromLabel}. Nothing changed, because ${why}${status === 'failed' ? '.' : `, so ${m.toLabel} is open again.`}`, now); return true; }
    await tellProvider(db, t, ask.staffId, `We were not able to tidy ${ask.kind === 'clear' ? ask.dayLabel : 'your day'} because ${why}. No appointments were moved.${ask.kind === 'clear' ? '' : ' Would you like to leave the gap free, or offer it to the waitlist?'}`, now);
    return true;
  }
  for (const op of mine) await db.doc(`${T(t)}/openings/${op.id}`).set({ status: 'closed', closedAt: iso(now), closedWhy: 'tidied — clients moved up' }, { merge: true });
  const names = moved.map((m: any) => first(m.name)); const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  if (ask.kind === 'clear') { await tellProvider(db, t, ask.staffId, `${ask.dayLabel} could not be fully cleared because ${why}. ${list} moved to another day, as they agreed.`, now); return true; }
  const left = await leftBehind(db, t, ask, ask.moves.indexOf(moved[moved.length - 1]), tz, now, false);
  await tellProvider(db, t, ask.staffId, `Your day is partly tidied: ${list} moved up, as they agreed. We stopped there because ${why}.${left}`, now);
  return true;
}
/** What's really free once someone has moved up: the part of their old time their new time doesn't cover (they may have
 *  moved up less than their length). With a visit after it, it's offered to the waitlist; at the end of the day, their
 *  provider simply finishes earlier (said when `finish`). The words that say which, or nothing. */
async function leftBehind(db: any, t: string, ask: any, li: number, tz: string, now: number, finish: boolean): Promise<string> {
  const last = ask.moves[li]; if (!last) return '';
  const e = ms(last.from) + last.dur * MIN, s = Math.max(ms(last.from), ms(last.to) + last.dur * MIN);
  const dayEnd = await dayStart(addDay(await dateOf(ms(last.from), tz), 1), tz); const d0 = await dayStart(await dateOf(ms(last.from), tz), tz);
  const day = (await staffAppts(db, t, ask.staffId)).filter((a: any) => ms(a.startTime) >= d0 && ms(a.startTime) < dayEnd);
  const after = day.some((a: any) => ms(a.startTime) >= e - 10 * MIN);
  if (after && e - s >= 15 * MIN && s > now) {
    const { makeOpening } = await import('@/lib/waitlist-server');
    await makeOpening(db, t, { id: `op_tidy_${ask.id}_${li}`, staffId: ask.staffId, staffName: ask.staffName || '', start: iso(s), end: iso(e), serviceId: last.serviceId || null, serviceName: last.service || '', source: 'moveup', sourceAppointmentId: last.apptId, chainDepth: 1 }, now);
    return ` ${clock(s, tz)} to ${clock(e, tz)} is now free, and it has been offered to your waitlist.`;
  }
  if (!finish || after) return '';
  const end = Math.max(...day.map((a: any) => ms(a.endTime) || ms(a.startTime) + 60 * MIN));
  return Number.isFinite(end) && end < e ? ` You now finish at ${clock(end, tz)}.` : '';
}

/** From the cron: whoever is being asked didn't answer in time. */
export async function expireTidy(db: any, t: string, now = Date.now(), d: Deps = {}) {
  let n = 0; for (const a of rows(await db.collection(`${T(t)}/tidyAsks`).where('status', '==', 'asking').get())) if (ms(a.deadline) <= now) {
    // Read again as it closes: a yes a moment ago may have moved on to the next person, with a new deadline.
    if (await stop(db, t, a.id, 'expired', (f: any) => { const who = f.oneAtATime ? f.moves?.[f.cur || 0] : null; const nx = who?.movedAt ? f.moves?.[(f.cur || 0) + 1] : null;
      return nx ? `there wasn’t time to ask ${first(nx.name)}` : who ? `${first(who.name)} did not answer in time` : 'not every client responded in time'; }, now, d, { onlyIfLate: true })) n++; }
  return n;
}
export async function cancelTidy(db: any, t: string, askId: string, staffId: string | null, now = Date.now(), d: Deps = {}) {
  const s = await db.doc(`${T(t)}/tidyAsks/${askId}`).get(); const a: any = s.exists ? { id: s.id, ...s.data() } : null;
  if (!a || (staffId && a.staffId !== staffId)) return { ok: false, error: 'This request is no longer available.' }; if (a.status !== 'asking') return { ok: true };
  await stop(db, t, a.id, 'cancelled', 'the request was canceled', now, d); return { ok: true };
}
/** After a light day is cleared: block it so nobody books it. */
export async function blockDay(db: any, t: string, askId: string, staffId: string | null, now = Date.now()) {
  const s = await db.doc(`${T(t)}/tidyAsks/${askId}`).get(); const a: any = s.exists ? s.data() : null;
  if (!a || a.kind !== 'clear' || a.status !== 'done' || (staffId && a.staffId !== staffId)) return { ok: false, error: 'There is nothing to block.' };
  const tz = await zoneOf((await db.doc(T(t)).get()).data() || {}); const s0 = await dayStart(a.date, tz); const s1 = await dayStart(addDay(a.date, 1), tz);
  await db.doc(`${T(t)}/staffBlocks/dayoff_${askId}`).set({ staffId: a.staffId, startTime: iso(s0), duration: Math.round((s1 - s0) / MIN), reason: 'day_off', label: 'Day off (cleared with Tidy my day)', createdAt: iso(now) });
  await db.doc(`${T(t)}/tidyAsks/${askId}`).set({ dayBlocked: true }, { merge: true }); return { ok: true };
}
export async function recentAsks(db: any, t: string, staffId: string | null, now = Date.now()) {
  const tz = await zoneOf((await db.doc(T(t)).get()).data() || {});
  const list = rows(staffId ? await db.collection(`${T(t)}/tidyAsks`).where('staffId', '==', staffId).get() : await db.collection(`${T(t)}/tidyAsks`).get());
  return list.filter((a: any) => a.status === 'asking' || now - ms(a.closedAt || a.createdAt) < 2 * DAY).sort((a: any, b: any) => ms(b.createdAt) - ms(a.createdAt)).slice(0, 20).map(askSummary(tz, now));
}

// ── A new gap: whose call is it? ─────────────────────────────────────────────────────
/** For each new opening (from the waitlist sweep): with "ask me" (the default) or "tidy first" and a plan that works,
 * the provider is told and the waitlist waits — up to 30 minutes, and never past the point where nobody could be asked. */
export async function gapDecision(db: any, t: string, op: any, tenant: any, now = Date.now(), d: Deps = {}) {
  const ref = db.doc(`${T(t)}/openings/${op.id}`); const S = settingsOf(tenant, op.staffId);
  if (S.gapMode === 'waitlist' || op.source === 'moveup' || op.source === 'fell_through') { await ref.set({ gapChecked: iso(now) }, { merge: true }); return false; }
  const tz = await zoneOf(tenant); const p: any = await tidyPlans(db, t, op.staffId, await dateOf(ms(op.start), tz), now, d).catch(() => ({ plans: [] }));
  const until = Math.min(now + 30 * MIN, ms(op.start) - S.minNoticeMin * MIN);
  if ((S.gapMode === 'tidy' && !p.plans.length) || until <= now + 5 * MIN) { await ref.set({ gapChecked: iso(now) }, { merge: true }); return false; }
  await ref.set({ gapChecked: iso(now), awaitUntil: iso(until), tidyPlans: p.plans.length, tidyFinish: p.plans[0]?.finishLabel || null }, { merge: true });
  const w = when(ms(op.start), tz, now);
  await tellProvider(db, t, op.staffId, p.plans.length
    ? `Action needed: A cancellation has opened a gap in your schedule (${w}). You can tidy your day and finish at ${p.plans[0].finishLabel} by asking ${p.plans[0].moves.length === 1 ? p.plans[0].moves[0].name : `${p.plans[0].moves.length} clients`} to move, or offer the time to the waitlist. If you do not choose by ${clock(until, tz)}, it will be offered to the waitlist.`
    : `Action needed: A cancellation has opened a gap in your schedule (${w}). No client can move up to close it without leaving another gap. Would you like to offer it to the waitlist, or leave it free? If you do not choose by ${clock(until, tz)}, it will be offered to the waitlist.`, now);
  return true;
}
/** The provider's call on a gap: the waitlist now, or leave it free. */
export async function decideGap(db: any, t: string, openingId: string, choice: 'waitlist' | 'leave', staffId: string | null, now = Date.now()) {
  const s = await db.doc(`${T(t)}/openings/${openingId}`).get(); const op: any = s.exists ? s.data() : null;
  if (!op || op.status !== 'open' || (staffId && op.staffId !== staffId)) return { ok: false, error: 'This gap has already been resolved.' };
  await db.doc(`${T(t)}/openings/${openingId}`).set(choice === 'leave' ? { status: 'closed', closedAt: iso(now), closedWhy: 'left free by the provider' } : { decided: 'waitlist', awaitUntil: null }, { merge: true });
  return { ok: true };
}
/** Gaps waiting on this provider's call. */
export async function awaiting(db: any, t: string, staffId: string | null, now = Date.now()) {
  const tz = await zoneOf((await db.doc(T(t)).get()).data() || {});
  return rows(await db.collection(`${T(t)}/openings`).where('status', '==', 'open').get()).filter((o: any) => (!staffId || o.staffId === staffId) && o.awaitUntil && ms(o.awaitUntil) > now && !o.decided && ms(o.start) > now)
    .map((o: any) => ({ id: o.id, staffId: o.staffId, staffName: first(o.staffName), when: when(ms(o.start), tz, now), date: o.start, minutes: o.minutes, until: clock(ms(o.awaitUntil), tz), plans: o.tidyPlans || 0, finish: o.tidyFinish || null }));
}
