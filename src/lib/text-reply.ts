// src/lib/text-reply.ts — REPLIES THAT DO THE WORK (board QA-01, "Replies that do the work"): a client's text back about
// today's visit changes it the way the same tap on their visit link would, then tells them it's done, in the business's
// own words (Settings, Messages). Called by lib/text-assist for a known client's text, after its safety checks.
//   • "on my way" (a reply to "Where are you?", say), or a time to get here that's still on time: marked on their way,
//     and their provider is told (api/checkins, as their link's "I'm on my way").
//   • running late by a number of minutes it says plainly ("10 minutes late", "be there in 15"): marked running late by
//     that much (api/checkins, as their link's "Running late"). Within the grace time, they're told they'll be seen; past
//     it, the business's rules take over (their choices go to them, or the desk decides and they're told that).
//   • "yes", "that works" or "keep my time" while a provider-running-late message waits for their answer: their time is
//     kept (api/appt, as their link's "Keep my time"), with any thank-you credit the business gives.
// Never for a visit already started or over, not today, or past its grace time (the desk decides then); once they're here,
// "on my way" changes nothing; said again, nothing changes and nothing more is sent. A bare number ("20 minutes") or
// anything unclear is left to lib/text-assist (their link, or a person). Nothing is canceled or moved.
import { intentByWords, minutesInText } from '@/lib/text-intent';
import { expectedStart, hereNow, begun } from '@/lib/quick-message';
import { resolveMessage } from '@/lib/message-policy';
import { dayKey, tenantTimeZone } from '@/lib/tenant-time';

const H = 3600e3, MIN = 60000;
const ms = (v: any) => { const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; };
const firstOf = (n: any) => String(n || '').trim().split(/\s+/)[0] || 'there';
const LIVE = ['confirmed', 'pending_payment', 'deposit_pending', 'checked_in', 'waiting', 'late', 'rescheduled', 'on_hold'];
/** "Yes" to a provider running late means keeping their time, while that message waits for an answer. */
const KEEP = /^((yes|y|yep|yeah|yup|ok|okay|k|sure)[,! ]*)?(that works( for me)?|works for me|that[’']s (fine|ok|okay)|fine|sounds good|no problem|np|keep( it| my time| my appointment)?|i[’']ll wait|i can wait|happy to wait)?$/;

export type ReplyDeps = {
  /** The app's own routes (api/checkins, api/appt), as the visit link calls them. */
  post?: (path: string, body: any) => Promise<{ ok: boolean; data: any }>;
  send?: (msg: any) => Promise<any>;
};
/** done: the visit was changed (the Inbox needn't wait on a person); replied: they were told, in `text`. */
export type ReplyDone = { intent: 'on_my_way' | 'late' | 'keep'; done: boolean; replied: boolean; text: string | null; appointmentId: string; why?: string; /** The work was done but the reply didn't send. */ failed?: boolean };

/** Today's visit this text is about: the soonest of theirs today, not started or over, and still inside its grace time
 *  (Booking policies; half an hour where there's none). One past it, nobody marked as missed, is a decision for the desk,
 *  never a text's. Counted from the start they were told, when that's later. */
function todaysVisit(appts: any[], tz: string | null, now: number, graceMinutes: number): any | null {
  const today = dayKey(new Date(now), tz); const hold = (graceMinutes > 0 ? graceMinutes : 30) * MIN;
  return appts.filter((a: any) => LIVE.includes(String(a.status || 'confirmed')) && !begun(a) && a.isWalkIn !== true && !a.walkInId && ms(a.startTime) && dayKey(new Date(ms(a.startTime)), tz) === today
    && (hereNow(a) || (expectedStart(a) || ms(a.startTime)) + hold >= now))
    .sort((a: any, b: any) => ms(a.startTime) - ms(b.startTime))[0] || null;
}

/** Do the work a text asks for on today's visit, and tell them. Null when it isn't one of these (lib/text-assist goes on). */
export async function textReplyWork(db: any, t: string, tenant: any, client: any, m: { clientId: string; clientName?: string | null; from: string; body: string }, now = Date.now(), d: ReplyDeps = {}): Promise<ReplyDone | null> {
  const T = `tenants/${t}`; const tz = tenantTimeZone(tenant);
  const body = String(m.body || '').trim().toLowerCase().replace(/[.!]+$/, '').replace(/\s+/g, ' ');
  const words = intentByWords(m.body); const mins = minutesInText(m.body);
  const keepWords = /[a-z]/.test(body) && KEEP.test(body);   // (never an empty match: "..." or "!" isn't a yes)
  const pdWaits = (a: any) => !!a?.providerDelay && !a.providerDelay.reply && now - ms(a.providerDelay.at) < 3 * H;
  if (words.intent !== 'on_my_way' && !mins && !keepWords) return null;
  const { resolvePolicy } = await import('@/lib/booking-policies');
  const appts = ((await db.collection(`${T}/appointments`).where('clientId', '==', m.clientId).limit(100).get()).docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) }));
  const a = todaysVisit(appts, tz, now, Number(resolvePolicy(tenant).late.graceMinutes.value) || 0); if (!a || !a.checkInToken) return null;
  if (a.isRenterBooking === true || a.renterProviderId) return null;   // (a renter's clients hear from the renter)
  const { internalPost, internalOrigin } = await import('@/lib/message-policy');
  const post = d.post || (async (path: string, b: any) => { const r = await internalPost(internalOrigin(tenant, null), path, b, { retries: 0 }); return { ok: r.ok && r.data?.ok !== false, data: r.data || {} }; });
  const first = firstOf(client?.name || m.clientName || a.clientName);
  const clock = (v: number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined });
  const send = d.send || (async (msg: any) => { const { sendNotification } = await import('@/lib/notify'); return sendNotification(db, msg); });
  // Told what was done, in the business's words; switched off, nothing goes back (failed is different: a person answers).
  const reply = async (kind: string, tokens: Record<string, string>): Promise<{ text: string | null; failed: boolean }> => {
    const r = resolveMessage(tenant, kind, { client_first: first, studio: String(tenant?.name || tenant?.businessName || 'us'), ...tokens }, 'sms');
    if (!r.send || !r.body) return { text: null, failed: false };
    const text = r.body.replace(/\s+/g, ' ').trim();
    const s: any = await send({ tenantId: t, channel: 'sms', to: m.from, text, kind, wordingDone: true, noHold: true, clientId: m.clientId, clientName: client?.name || m.clientName || null,
      recipientType: 'client', recipientId: m.clientId, recipientName: client?.name || null, appointmentId: a.id, sentBy: { id: 'auto', name: 'Automatic reply' } }).catch(() => null);
    return s?.ok || s?.status === 'sent' ? { text, failed: false } : { text: null, failed: true };
  };
  const done = (intent: ReplyDone['intent'], x: { text: string | null; failed: boolean }): ReplyDone => ({ intent, done: true, replied: !!x.text, text: x.text, appointmentId: a.id, ...(x.failed ? { failed: true, why: 'the reply didn’t send: a person answers' } : {}) });
  const notDone = (intent: ReplyDone['intent'], why: string): ReplyDone => ({ intent, done: false, replied: false, text: null, appointmentId: a.id, why });

  // Keeping their time while a provider-running-late message waits for their answer. (A "yes" is their confirmation too,
  // so one meant for a reminder still confirms the visit.)
  if (pdWaits(a) && !hereNow(a) && keepWords) {
    const r = await post('/api/appt', { tenantId: t, apptId: a.id, k: a.checkInToken, action: 'provider_delay_reply', choice: 'keep' });
    if (!r.ok) return notDone('keep', 'their time couldn’t be kept from here: a person answers');
    if (!a.clientConfirmedAt) await db.doc(`${T}/appointments/${a.id}`).set({ clientConfirmedAt: new Date(now).toISOString(), clientConfirmedVia: 'text' }, { merge: true }).catch(() => {});
    return done('keep', await reply('text_kept', { new_time: clock(ms(a.providerDelay.newStartAt) || expectedStart(a)) }));
  }
  if (hereNow(a)) return null;   // (already here: "on my way" or a time changes nothing; a person sees it)
  const booked = ms(a.startTime); const told = expectedStart(a) || booked;
  // How late, from their booked time (as their link counts it, so the time noted is when they'll really arrive): said
  // plainly, or worked out from when they'll get here. Arriving by the start they were told is on time, so "on my way";
  // after a later start they were told, how late is a person's call (their link asks).
  let late = 0;
  if (mins?.from === 'late') late = mins.minutes;
  else if (mins) { const at = now + mins.minutes * MIN; if (at > told) { if (told > booked) return null; late = Math.round((at - booked) / MIN); } }
  late = Math.min(120, late);
  if (mins && late > 0) {
    // Already noted as about this late: nothing changes, and nothing more is sent.
    if (String(a.checkInStatus || '') === 'running_late' && Math.abs((Number(a.lateTimeMinutes) || 0) - late) < 5) return { intent: 'late', done: true, replied: false, text: null, appointmentId: a.id, why: 'already noted' };
    const r = await post('/api/checkins', { tenantId: t, token: a.checkInToken, appointmentId: a.id, checkInStatus: 'running_late', lateTimeMinutes: late, source: 'text' });
    if (!r.ok) return notDone('late', 'it couldn’t be noted from here: a person answers');
    // Their choices already went to them (Booking policies): that message is the answer.
    if (r.data?.choicesSent) return { intent: 'late', done: true, replied: false, text: null, appointmentId: a.id, why: 'their choices were sent' };
    return done('late', r.data?.withinGrace !== false ? await reply('text_late_ok', { eta: clock(booked + late * MIN) }) : await reply('text_late_over', {}));
  }
  if (words.intent === 'on_my_way' || (mins && late === 0)) {
    if (words.intent === 'on_my_way' && !words.sure && /\b(late|behind|traffic|delayed)\b/.test(body)) return null;   // (late, but how late isn't said: their link asks)
    if (String(a.checkInStatus || '') === 'on_my_way') return { intent: 'on_my_way', done: true, replied: false, text: null, appointmentId: a.id, why: 'already noted' };
    const r = await post('/api/checkins', { tenantId: t, token: a.checkInToken, appointmentId: a.id, checkInStatus: 'on_my_way', source: 'text' });
    if (!r.ok) return notDone('on_my_way', 'it couldn’t be noted from here: a person answers');
    const staff = firstOf(a.staffName || ((await db.doc(`${T}/staff/${a.staffId}`).get().catch(() => null))?.data?.() || {}).name);
    return done('on_my_way', await reply('text_way', { staff: staff === 'there' ? 'Your provider' : staff }));
  }
  return null;
}
