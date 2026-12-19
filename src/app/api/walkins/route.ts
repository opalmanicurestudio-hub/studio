// src/app/api/walkins/route.ts
//
// v2 — THE WALK-IN QUEUE BACKEND.
//
// tenants/{id}/walkIns has existed for a long time and a lot has been built on
// top of it: the staff portal's turn board (queue view, floor view, Start
// Service, Pass, Skip, No-show, Cancel), the planner timeline, the per-provider
// "accepting walk-ins" switch, the fairness rotation that sorts providers by
// lastWalkInCompletedAt, and the inbox notification a provider gets when a
// walk-in lands on them.
//
// NOTHING EVER CREATED A ROW. Every reference to that collection in the app was
// a read or an .update() of a document that was assumed to already exist. So
// the whole queue was a room with no door. v1 of this file was the door.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT v2 ADDS, AND WHY
//
// Everything guest-facing in this app is keyed on a check-in TOKEN, not on an
// appointment id. The ticket printer builds its QR from `checkInToken`
// (lib/appointment-ticket → ticketCheckInUrl). /api/guest-lounge resolves a
// guest by token (resolveToken reads appointmentCheckIns/{token}). The consent
// gate on the check-in portal reads bookingCompletions/{token}. Real
// appointments are handed a token at booking time
// (api/appointments/book: nanoid(16) + generateShortCode()).
//
// Walk-ins, as v1 wrote them, had no token. So a walk-in could not print a
// ticket, could not reach the lounge, and could not be handed a consent form —
// not because those features are missing, but because there was no handle to
// hang them on. v2 mints the token and mirrors it exactly the way the booking
// route does, which turns all three on at once.
//
// v2 also closes three holes v1 left open:
//
//   1. NOTHING EVER FINISHED A WALK-IN. `busyIds` excludes anyone holding a
//      notified or in-service row, and no code path in the app ever moved a
//      row out of `in_service`. So after a provider started one walk-in they
//      were excluded from assignment permanently, and after N walk-ins every
//      provider was stuck and every guest fell through to the waitlist. v2
//      adds action:'complete' (the missing producer for
//      staff.lastWalkInCompletedAt, which the board's own turn order sorts on
//      but nothing ever wrote) AND self-heals rows that have been in service
//      for implausibly long, so one forgotten tap can't take a chair out of
//      circulation for the rest of the day.
//
//   2. CONSENT WAS CHECKED TOO LATE. A form the guest can't finish should cost
//      them a moment at the kiosk, not a chair. v2 computes what's outstanding
//      at JOIN time and refuses the spot until it's satisfied.
//
//   3. NOBODY COULD ASK FOR THEIR PERSON. A guest who drives across town for
//      Maya should be told plainly: Maya is ~40 minutes, next available is
//      ~10 — your call. And choosing to wait for Maya must not burn Maya's
//      rotation turn, or requesting her would quietly punish her.
//
// ─────────────────────────────────────────────────────────────────────────────
// GET  ?tenantId=…
//   -> public. What the kiosk needs before anyone taps anything: is the kiosk
//      turned on, is anyone actually accepting walk-ins right now, how long is
//      the line. No personal data — a guest can see the wait, not who's waiting.
//
// GET  ?tenantId=…&view=board
//   -> public. The lobby display board. First names only, no phone, no email,
//      no note, no internal notes. Anything on this payload is on a screen the
//      whole waiting room can read, so it is deliberately narrow.
//
// POST { tenantId, action: 'lookup', phone }
//   -> returning-guest recognition. First name + "same as last time" only.
//
// POST { tenantId, action: 'options', serviceId, phone? }
//   -> who could take this guest, what each one's wait looks like, and which
//      consent forms this particular guest still owes for this service.
//
// POST { tenantId, action: 'join', name, phone?, email?, serviceId, … }
//   -> puts a person standing in the lobby into the turn queue, mints their
//      token, and returns everything the kiosk needs to print their ticket.
//
// POST { tenantId, action: 'complete', walkInId }
//   -> the guest is finished. Frees the chair, advances the rotation.
//
// WHAT THIS ROUTE IS NOT: it does not book an appointment. A walk-in is not an
// appointment — it is a place in line. The provider taps Start Service on the
// board when they take the guest, and checkout happens from there. Booking a
// hard appointment for someone standing at the counter is what the very first
// version of the kiosk did, and it silently bypassed the entire queue.

import { verifyStaffActor } from '@/lib/staff-auth';
import { closedReplyFor } from '@/lib/tenant-open-server';
import { NextRequest, NextResponse } from 'next/server';
import { actorMay } from '@/lib/permissions';
import { getAdminDb } from '@/lib/firebase-admin';

// A renter's clients share this collection but are not the studio's: any
// studio-side match by phone/email must skip records carrying ownerRenterId,
// or a walk-in gets attached to a record the studio cannot even see.
const studioDoc = (snap: any) => (snap?.docs || []).find((d: any) => !(d.data() as any)?.ownerRenterId) || null;
import { generateShortCode } from '@/lib/short-code';
import { homeLocation } from '@/lib/business-locations';
import { sendNotification } from '@/lib/notify';
import { nanoid } from 'nanoid';
import { publicVisitCopy } from '@/lib/public-visit-copy';
import { searchFields } from '@/lib/client-search';
import { inPersonFromDb } from '@/lib/business-shape';
import { moduleEnabled } from '@/lib/modules';
import { closingMs, eligibleProviders, fmtCloseTime, remainingCapacity } from '@/lib/walkin-capacity';
import { ranksOf, type TurnStanding } from '@/lib/turns';
import { atWorkToday, callOverdue, callWaitOf, estimateWait, freeNowOf, holdRulesOf, isOpenWalkIn, isStaleWalkIn, isWorkingWalkIn, lineOrder, NEED_MINUTE_MIN, nextOrder, STEP_OUT_MIN } from '@/lib/walkin-line';
import { publicStation, stationFor } from '@/lib/where-to-go';
import { roomsOf, todayStations, turnLine } from '@/lib/turns-server';
import { tenantTimeZone as zoneOf } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { linkOrigin } from '@/lib/app-origin';
import { cleanAddOns, isAddOn, MAX_ADD_ONS, seatMinutes, seatWords } from '@/lib/walkin-party';
import { fillCustom, MESSAGE_KIND_BY_ID, resolveMessagePolicy } from '@/lib/message-policy';
import { MAX_TEXT, opensFirst, pendingCall, sameText } from '@/lib/send-first';

export const dynamic = 'force-dynamic';

const MAX_GROUP = 12;

/**
 * How many pending call-forwards one board poll is allowed to send.
 *
 * The lobby board polls every 12 seconds, so a cap here is not a limit on how
 * many guests can be called — it is a limit on how much work any single request
 * does. Five is more than a studio will ever flip at once, and it keeps a
 * pathological case (someone bulk-editing statuses in the Firebase console)
 * from turning one page load into a hundred outbound messages.
 */
const DISPATCH_PER_POLL = 5;

/** PATCH_TEST_VALIDITY_MONTHS in QuickBookForm. Same reason. */
const PATCH_TEST_VALIDITY_MONTHS = 6;

// A row "in service" for longer than 2x its booked time (at least 90 minutes) is treated as finished: long enough that a
// genuinely long service is never cut off, short enough that a chair isn't lost all day (lib/walkin-line isStaleWalkIn).

const str = (v: any, cap = 200): string => (typeof v === 'string' ? v.slice(0, cap) : '');
const digits = (v: any): string => str(v, 40).replace(/\D/g, '');

const isEmail = (v: any): boolean => {
  const s = str(v, 160).trim();
  return s.length > 3 && s.includes('@') && !s.includes(' ') && s.indexOf('@') < s.lastIndexOf('.');
};

/** First name only. Everything that goes on the lobby screen or into a
 *  phone-number lookup runs through this — a full surname on a wall-mounted
 *  display in a waiting room is a privacy problem nobody asked for. */
const firstName = (v: any): string => str(v, 80).trim().split(/\s+/)[0] || '';

/** Local YYYY-MM-DD, matching how the roster and the staff board store dates. */
const todayStr = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * Whole calendar months between two instants, matching date-fns
 * differenceInMonths (which truncates toward zero and accounts for the day of
 * the month). Implemented locally rather than importing date-fns so this route
 * keeps the same tiny import surface the rest of it has.
 */
function monthsSince(thenMs: number, nowMs: number): number {
  if (!thenMs || thenMs > nowMs) return 0;
  const a = new Date(thenMs);
  const b = new Date(nowMs);
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  // Not a full month yet if we haven't reached the same day-of-month.
  if (b.getDate() < a.getDate()) months -= 1;
  return Math.max(0, months);
}

/** The same sliding ten-minute window /api/waitlist and the lounge use. Kept
 *  local rather than shared so this route has no import that can break it. */
async function rateLimit(db: any, tenantId: string, key: string, max: number): Promise<boolean> {
  const ref = db.doc(`tenants/${tenantId}/private/${key}`);
  const cur = ((await ref.get()).data() as any) || {};
  const stamps: number[] = (cur.at || []).filter((t: number) => Date.now() - t < 10 * 60 * 1000);
  if (stamps.length >= max) return false;
  await ref.set({ at: [...stamps, Date.now()].slice(-400) }, { merge: true });
  return true;
}

/* ─── Telling the guest ───────────────────────────────────────────────────────
 *
 * Before this block, a walk-in guest received NOTHING. Not a text, not an
 * email, not at any point — the only notification the route produced was an
 * in-app bell for staff, and the lobby board was the only call-forward. A guest
 * who stepped outside for coffee simply lost their turn, and there was no way
 * for them to find out.
 *
 * Two messages, and only two, because a queue that messages you constantly is
 * worse than one that doesn't message you at all:
 *
 *   queued — "you're #3, roughly 25 minutes, here's your live place in line"
 *   ready  — "your chair is ready, please come to the front"
 *
 * Channel choice is deliberate, not a fallback chain by accident:
 *   • A phone number gets a text. A guest in a lobby is looking at their phone,
 *     not refreshing a mailbox.
 *   • SMS is not live yet (A2P 10DLC registration is still outstanding), so
 *     when the text cannot go out and we hold an email address, the email goes
 *     instead. This is the whole reason the studio is not silent TODAY. The day
 *     the A2P registration clears, texts start flowing with no code change.
 *   • The `queued` email is sent alongside a successful text on purpose: it is
 *     the copy that survives, carries the tracking link, and doubles as a
 *     receipt of what the studio told them. `ready` never doubles up — nobody
 *     needs a mailbox copy of "come to the front desk".
 *
 * Every attempt lands in tenants/{id}/messageLog through sendNotification, so
 * "did we actually tell her?" has one auditable answer instead of a shrug.
 */

/** The public address of this studio, for links a guest taps on their phone.
 *  Same resolution order /api/cron/reminders uses, plus the request's own
 *  origin — a kiosk POST arrives from the studio's real domain, which is the
 *  most reliable source of the three and the only one that works on a preview
 *  deployment. */
function publicOrigin(tenant: any, req?: NextRequest | null): string {
  // (lib/app-origin: the business's own address, else the app's, and the request's own only when nothing better is
  // known. Defensive about `headers` as well as `req`: a missing origin must degrade to a link-less message, never throw
  // and cost the guest their place in line.)
  const fromReq = (req && req.headers && typeof req.headers.get === 'function')
    ? str(req.headers.get('origin'), 200).trim()
    : '';
  return linkOrigin(tenant, /^https?:\/\//i.test(fromReq) ? fromReq : null);
}

/** Links in a message to SOMEONE ELSE (a guest called forward, a guest told the line is running behind): never from the
 *  request, whose Origin a caller can set to any site, so a poll or a link can't point another guest's message at a site
 *  of its choosing. */
const othersOrigin = (tenant: any): string => linkOrigin(tenant, null);

/** Wait language for a guest, never a countdown. Paper and text messages
 *  cannot tick down, and a guest holding "12 minutes" from twenty minutes ago
 *  is a guest at the desk asking why. */
function softWaitText(mins: any): string {
  const n = Number(mins);
  if (!Number.isFinite(n) || n <= 0) return 'We are able to see you now';
  if (n < 5) return 'Your wait should be just a few minutes';
  return `Your wait should be about ${Math.round(n / 5) * 5} minutes`;
}

type GuestMessage = { subject: string; text: string; tokens?: Record<string, string> };

/** Who a guest is told to see in person: "the front desk", or with none, the one person who sees clients ("Jessica"),
 *  or "us" (lib/business-shape). */
const seeWho = (db: any, tenantId: string, tenant?: any) => inPersonFromDb(db, tenantId, tenant);
/** "Please see the front desk." / "Please see Jessica." / "Please see us." */
const pleaseSee = (who: string, rest = '') => `Please see ${who}${rest}.`;

/** A walk-in message in its Settings, Messages wording (lib/message-policy, group Walk-ins), filled from `tokens`. The
 *  tokens go with the send too, so a business that wrote its own words gets them filled the same way (lib/notify). */
function fromSettings(kind: string, tokens: Record<string, string>, fallback: GuestMessage): GuestMessage {
  const def = MESSAGE_KIND_BY_ID[kind]; const r = def ? fillCustom(kind, { body: def.defaultBody, subject: def.defaultSubject }, tokens) : null;
  return r && r.ok ? { subject: r.subject || fallback.subject, text: r.body, tokens } : { ...fallback, tokens };
}

function queuedMessage(o: {
  studioName: string; guestName: string; serviceName: string;
  position: number; estWaitMin: number; providerName: string;
  link: string; needsFrontDesk: boolean; see?: string; holdMin?: number;
}): GuestMessage {
  const who = firstName(o.guestName) || 'there';
  const studio = o.studioName || 'the studio';
  const placeLine = o.position > 0 ? `You are number ${o.position} in line for ${o.serviceName || 'your service'}.` : `We have you down for ${o.serviceName || 'your service'}.`;
  let waitLine = '';
  if (o.needsFrontDesk) {
    // Nobody on the floor passes this service's skill or certification gate, so
    // a wait estimate here would be a number we cannot stand behind.
    // One person who sees every client has nobody to match: they just confirm the service.
    const see = o.see || 'the front desk';
    waitLine = see === 'the front desk' || see === 'us' ? `Please check in with ${see} so that we can match you with the right provider.` : `Please check in with ${see} so we can confirm this service.`;
  } else if (o.providerName) {
    waitLine = `${firstName(o.providerName)} is ready for you now.`;
  } else {
    waitLine = `${softWaitText(o.estWaitMin)}.`;
  }
  // Stepping out is on their link (lib/walkin-guest-server): their place is held, for as long as the business set.
  const stepOut = o.link && !o.providerName && !o.needsFrontDesk ? `If you’d like to step out, open your link and we’ll hold your place for ${o.holdMin || STEP_OUT_MIN} minutes.` : '';
  const bits = [`Hi ${who}, thank you for visiting ${studio}. You are now in line.`, placeLine, waitLine, 'We will message you as soon as it’s your turn. Thank you for your patience.', stepOut, o.link].filter(Boolean);
  return fromSettings('walkin_queued', { client_first: who, studio, place_line: placeLine, wait_line: waitLine, step_out_line: stepOut, link: o.link, service: o.serviceName || '', place: o.position > 0 ? String(o.position) : '' },
    { subject: `You are on the waitlist at ${studio}`, text: bits.join(' ') });
}

function readyMessage(o: {
  studioName: string; guestName: string; providerName: string; link: string; see?: string;
  station?: { name: string; findIt?: string } | null;
  /** Their second service at the same time, when this call is for that part ("pedicure"). */
  part?: string;
}): GuestMessage {
  const who = firstName(o.guestName) || 'there';
  const studio = o.studioName || 'the studio';
  const by = firstName(o.providerName);
  const forWhat = o.part ? `your ${o.part.charAt(0).toLowerCase()}${o.part.slice(1)}` : 'you';
  // With a station (lib/where-to-go, the same one the wall and their link show), where to go and how to find it.
  const place = str(o.station?.name, 60).trim();
  const find = str(o.station?.findIt, 120).trim();
  const readyLine = (place ? [
    by ? `${by} is ready for ${forWhat} at ${place}.` : `We’re ready for ${forWhat} at ${place}.`,
    ...(find ? [`${find.charAt(0).toUpperCase()}${find.slice(1)}${/[.!?]$/.test(find) ? '' : '.'}`] : []),
  ] : [
    by ? `${by} is ready for ${forWhat}.` : `We’re ready for ${forWhat}.`,
    !o.see || o.see === 'the front desk' ? 'Please come to the front desk at your earliest convenience.' : 'Please come in at your earliest convenience.',
  ]).join(' ');
  // By email, their answers are buttons on their link (lib/walkin-guest-server): on my way, or a few more minutes.
  const answerLine = o.link ? `You can tell us you’re on your way, or ask for ${NEED_MINUTE_MIN} more minutes, from your link.` : '';
  const bits = [`Hi ${who}, it’s your turn at ${studio}.`, readyLine, answerLine, o.link].filter(Boolean);
  return fromSettings('walkin_ready', { client_first: who, studio, ready_line: readyLine, answer_line: answerLine, staff: by || '', station: place, find_it: find, link: o.link },
    { subject: `It’s your turn at ${studio}`, text: bits.join(' ') });
}

/**
 * One guest, one message, both channels considered.
 *
 * Returns what actually happened rather than a boolean, because the caller
 * stamps the row from it and "we tried and the provider is not configured" must
 * not be recorded as "the guest was told".
 */
async function messageGuest(
  db: any,
  tenantId: string,
  o: {
    kind: 'queued' | 'ready';
    msg: GuestMessage;
    phone: string;
    email: string;
    clientId: string;
    clientName: string;
    walkInId: string;
    /** Sent as written, edited by the desk before sending (lib/send-first): the business's saved wording isn't laid over it. */
    wordingDone?: boolean;
    /** Text, email or both, as chosen when it opened (lib/reach); a text that doesn't go falls back to email. */
    use?: { email: boolean; text: boolean } | null;
  },
): Promise<{ sentSms: boolean; sentEmail: boolean; delivered: boolean }> {
  const kind = o.kind === 'ready' ? 'walkin_ready' : 'walkin_queued';
  const who = {
    kind,
    tokens: o.msg.tokens || {},   // (so the business's own wording, Settings, Messages, is filled the same way)
    // A walk-in has no appointment id of its own until a provider is assigned,
    // and the mirror's id is derived, so the row id is the honest handle.
    appointmentId: o.walkInId ? `apt-walkin-${o.walkInId}` : null,
    clientId: o.clientId || null,
    clientName: o.clientName || null,
    recipientType: 'client' as const,
    recipientId: o.clientId || null,
    recipientName: o.clientName || null,
  };

  let sentSms = false;
  if (o.phone && (!o.use || o.use.text)) {
    try {
      const r = await sendNotification(db, {
        tenantId, channel: 'sms', to: o.phone, text: o.msg.text, ...who, ...(o.wordingDone ? { wordingDone: true } : {}),
      } as any);
      sentSms = r.ok;
    } catch { sentSms = false; }
  }

  // Email when we have one AND either (a) this is the queued message, whose
  // written copy is worth keeping, or (b) the text did not go out, which today
  // is every single time.
  let sentEmail = false;
  const wantEmail = !!o.email && (o.use ? o.use.email || !sentSms : o.kind === 'queued' || !sentSms);
  if (wantEmail) {
    try {
      const r = await sendNotification(db, {
        tenantId, channel: 'email', to: o.email,
        subject: o.msg.subject, text: o.msg.text, ...who, ...(o.wordingDone ? { wordingDone: true } : {}),
      } as any);
      sentEmail = r.ok;
    } catch { sentEmail = false; }
  }

  return { sentSms, sentEmail, delivered: sentSms || sentEmail };
}

/**
 * Send the "your chair is ready" message for rows somebody flipped to
 * `notified` outside this route.
 *
 * This exists because of a hard constraint, not a preference. Every surface
 * that calls a guest forward — the staff board, the POS walk-in panel — writes
 * `status: 'notified'` straight to Firestore from the browser. There is no
 * server hook to hang a message on, and a Hobby-plan cron runs once a day,
 * which is useless for "your chair is ready".
 *
 * So the dispatcher rides along on the one request this app makes constantly
 * and reliably: the lobby board's 12-second poll. The board is on a screen in
 * the lobby all day, which makes it the most dependable heartbeat in the
 * system. A GET with a side effect is not lovely, but a guest who never learns
 * their chair is ready is worse.
 *
 * Safety: the claim is a transaction that re-reads the row and bails if
 * guestNotifiedAt is already set, so two boards polling at the same instant
 * cannot double-text anybody. The stamp is written BEFORE the send — a message
 * we might have sent twice is worse than one we might have missed once, and the
 * miss is visible in messageLog either way.
 */
async function dispatchCallForwards(
  db: any, tenantId: string, tenant: any, base: string, rows: any[],
): Promise<number> {
  const pending = rows.filter(
    (r: any) => String(r?.status || '') === 'notified'
      && !r?.guestNotifiedAt
      // (A second service at the same time has no contact of its own: its guest's place carries it.)
      && (str(r?.phone, 40) || str(r?.email, 160) || str(r?.sameGuestAs, 200))
      // A guest called forward hours ago should not be texted because a board
      // came back online. Only rows flipped recently are still news.
      && Date.now() - toMs(r?.notifiedAt || r?.updatedAt || r?.checkInTime) < 60 * 60 * 1000
      // The desk opened their message first (lib/send-first): it's theirs to send, for 2 minutes, then ours goes.
      && !pendingCall(r, Date.now()),
  ).slice(0, DISPATCH_PER_POLL);
  if (!pending.length) return 0;

  const studioName = str(tenant?.name || tenant?.businessName, 80);
  const see = await seeWho(db, tenantId, tenant);
  let sent = 0;
  const { rowStation } = await import('@/lib/walkin-guest-server');

  for (const row of pending) {
    const id = str(row?.id, 200);
    if (!id) continue;
    const ref = db.doc(`tenants/${tenantId}/walkIns/${id}`);
    const nowIso = new Date().toISOString();

    // Claim it, or discover somebody else already did.
    let claimed = false;
    try {
      claimed = await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return false;
        const cur = (snap.data() as any) || {};
        if (cur.guestNotifiedAt) return false;
        if (String(cur.status || '') !== 'notified') return false;
        tx.set(ref, { guestNotifiedAt: nowIso, updatedAt: nowIso }, { merge: true });
        return true;
      });
    } catch { claimed = false; }
    if (!claimed) continue;

    // (Their second service at the same time is told on its guest's contact, with the link they already have.)
    const via: any = !str(row?.phone, 40) && !str(row?.email, 160) ? await sameGuestContact(db, tenantId, row) : row;
    const token = str(via?.checkInToken, 40);
    const r = await messageGuest(db, tenantId, {
      kind: 'ready',
      msg: readyMessage({
        studioName,
        guestName: str(row?.customerName || row?.clientName, 80),
        providerName: str(row?.staffName, 80),
        link: base && token ? `${base}/check-in/${token}` : '',
        see,
        station: await rowStation(db, tenantId, tenant, row).catch(() => null),
        part: via !== row ? str(row?.serviceName, 60) : '',
      }),
      phone: str(via?.phone, 40),
      email: str(via?.email, 160),
      clientId: str(row?.clientId, 120),
      clientName: str(row?.customerName || row?.clientName, 80),
      walkInId: id,
    });
    if (r.delivered) sent++;
    else {
      // Nothing went out. Record that on the row so the staff board can show
      // "not reached" instead of implying the guest has been told.
      try { await ref.set({ guestNotifyFailedAt: new Date().toISOString() }, { merge: true }); } catch { /* logged already */ }
    }
  }
  return sent;
}

/**
 * A row still occupies a place in line: waiting, called, here, or called with no answer (held). One list in
 * lib/walkin-line, read by the kiosk, the desk, the wall and the staff app, so a position quoted here matches every
 * board.
 */
const isOpenRow = isOpenWalkIn;

/**
 * A row is with a client right now. Every screen now writes 'servicing'; 'in_service' (what the staff app used to
 * write) is still read, so rows already stored under it never drop out of the line, the in-service count or the wait.
 */
const isWorking = isWorkingWalkIn;

const toMs = (v: any): number => {
  if (!v) return 0;
  if (typeof v?.toDate === 'function') { const d = v.toDate(); return d instanceof Date && !isNaN(d.getTime()) ? d.getTime() : 0; }
  if (typeof v?.seconds === 'number') return v.seconds * 1000;
  const d = new Date(v);
  return d instanceof Date && !isNaN(d.getTime()) ? d.getTime() : 0;
}

/**
 * Has this in-service row plainly been abandoned?
 *
 * Nothing in the app finishes a walk-in ROW. The Terminal's walk-in panel does
 * have a Finished button, but it closes the mirror APPOINTMENT
 * (apt-walkin-{id} -> ready_for_checkout) and never writes back to walkIns —
 * so in-service is still a one-way door for the row itself, and every provider
 * standing behind one is excluded from assignment by busyIds. One forgotten tap on a Tuesday morning used to mean that provider
 * never received another kiosk walk-in, ever. Rather than trust that the new
 * complete action is always called, treat an implausibly long service as over.
 * The row is left alone in Firestore unless a POST is in flight (see
 * healStale) — reads just stop counting it.
 */
function isStale(row: any, nowMs: number): boolean {
  return isStaleWalkIn(row, nowMs);   // (lib/walkin-line: the same rule on the guest's link)
}

/**
 * Write the stale rows back as completed so the board stops showing a service
 * that ended hours ago, and stamp the rotation field so the provider re-enters
 * the turn order. Best-effort: a guest joining the line must never fail
 * because a cleanup write failed.
 */
async function healStale(db: any, tenantId: string, stale: any[], nowIso: string): Promise<void> {
  if (!stale.length) return;
  try {
    const batch = db.batch();
    const stamped = new Set<string>();
    for (const row of stale.slice(0, 25)) {
      batch.set(db.doc(`tenants/${tenantId}/walkIns/${row.id}`), {
        status: 'completed',
        completedAt: nowIso,
        updatedAt: nowIso,
        autoCompleted: true,
        autoCompletedReason: 'No completion recorded — closed automatically so the chair returns to the floor.',
      }, { merge: true });
      // THE VISIT (T3): it moves to Ready to pay with a note, so the desk settles or clears it — never lost, never "paid".
      const vRef = db.doc(`tenants/${tenantId}/appointments/apt-walkin-${row.id}`); const v: any = (await vRef.get()).data();
      if (v && ['servicing', 'in_service', 'confirmed', 'waiting', 'checked_in'].includes(String(v.status || ''))) batch.set(vRef, { status: 'ready_for_checkout', stage: 'ready_to_pay', serviceEndedAt: nowIso, serviceEndAuto: true,
        timeline: [...(Array.isArray(v.timeline) ? v.timeline : []), { at: nowIso, kind: 'stage', stage: 'ready_to_pay', text: 'Service ran long with no finish recorded — moved to Ready to pay', by: 'Queue', via: 'walk-in' }].slice(-60) }, { merge: true });

      // A requested walk-in never cost the provider their turn, so finishing
      // one must not advance it either (see the join handler's rotation note).
      const sid = String(row?.staffId || '');
      if (sid && row?.isRequested !== true && !stamped.has(sid)) {
        stamped.add(sid);
        batch.set(db.doc(`tenants/${tenantId}/staff/${sid}`), { lastWalkInCompletedAt: nowIso }, { merge: true });
      }
    }
    await batch.commit();
  } catch {
    // Intentionally silent. This is housekeeping, not the guest's business.
  }
}

/**
 * Who can be handed a walk-in right now.
 *
 * Deliberately the same four gates the rest of the app already applies, in the
 * same direction, so the kiosk never offers a chair the board would refuse:
 *
 *   1. acceptingWalkIns !== false — the provider's own switch in their portal.
 *      Tri-state on purpose: nobody has to opt in for this to work on day one.
 *   2. Active.
 *   3. Qualified for the service — requiredSkills / certifiedStaffIds, matching
 *      qualifiedFor() and isCertified() in lib/availability.
 *   4. At work today (lib/walkin-line atWorkToday): clocked in when the team
 *      uses the time clock; else on today's roster, but ONLY if a roster was
 *      published for today (an unpublished roster means "we didn't bother
 *      today", not "nobody is working"); else the whole active team.
 *
 * NOTE ON RENTERS — deliberately NOT excluded.
 * An earlier draft of this file skipped anyone with isRenter/role === 'renter'
 * on the theory that a renter's chair is their own business. That was wrong for
 * two reasons. First, the staff board's own turn order (StaffPortalPage,
 * "Turn order: techs accepting walk-ins") does NOT exclude renters — so the
 * kiosk would have refused chairs the board was actively showing as Up Next,
 * which is exactly the kind of disagreement that makes the feature feel broken.
 * Second, if a provider's record is mis-typed as 'renter', that exclusion turns
 * into a silent, total outage: every guest is told "we're full" forever, with
 * nothing in the UI to explain why. The provider's own accepting switch is the
 * consent mechanism here — a renter who doesn't want house walk-ins turns it
 * off, and both the board and this route respect that immediately.
 */
// (Who can take walk-ins for a service: lib/walkin-capacity eligibleProviders, one rule with rejoining.)

// (estimateWait: lib/walkin-line, so the guest's own link quotes the same number.)

/**
 * How long before THIS provider specifically could start.
 *
 * Their own queue, plus whatever is left of what they're doing now. Rounded to
 * 5 and phrased by the caller as "about 40 minutes" — never a countdown. A
 * countdown on a salon floor is a promise you can't keep, and the first time it
 * hits 0:00 with nobody free, the guest is standing at the desk asking why.
 */
function providerWait(providerId: string, rows: any[], nowMs: number, fallbackMins: number): number {
  const mine = rows.filter((r: any) => String(r?.staffId || '') === providerId);
  const queued = mine.filter((r: any) => isOpenRow(r.status));
  const load = queued.reduce((sum: number, w: any) => sum + (Number(w.estimatedDuration) || fallbackMins || 30), 0);

  let remaining = 0;
  const active = mine.find((r: any) => isWorking(r.status) && !isStale(r, nowMs));
  if (active) {
    const started = Math.max(toMs(active.serviceStartTime), toMs(active.notifiedAt), toMs(active.checkInTime));
    const booked = Number(active.estimatedDuration) || fallbackMins || 30;
    const elapsed = started ? Math.max(0, (nowMs - started) / 60000) : 0;
    remaining = Math.max(5, booked - elapsed);
  }

  const mins = load + remaining;
  if (mins <= 0) return 0;
  return Math.max(5, Math.round(mins / 5) * 5);
}

/** Who to tell for a second service at the same time: its guest's own place (their contact and their link). */
async function sameGuestContact(db: any, tenantId: string, row: any): Promise<any> {
  const lead = str(row?.sameGuestAs, 200); if (!lead || !/^[A-Za-z0-9_-]+$/.test(lead)) return row;
  const d: any = (await db.doc(`tenants/${tenantId}/walkIns/${lead}`).get().catch(() => null))?.data?.();
  return d ? { ...d, id: lead } : row;
}

/** A guest's add-ons for a service (lib/walkin-party cleanAddOns): read by id, kept to the ones that go with it. */
async function addOnsAt(db: any, tenantId: string, service: any, ids: unknown): Promise<any[]> {
  const want = (Array.isArray(ids) ? ids : []).map((x) => str(x, 120)).filter((x) => /^[A-Za-z0-9_-]{1,120}$/.test(x)).slice(0, MAX_ADD_ONS);
  if (!want.length) return [];
  const docs = await Promise.all(want.map((id) => db.doc(`tenants/${tenantId}/services/${id}`).get().catch(() => null)));
  return cleanAddOns(want, service, docs.filter((d: any) => d?.exists).map((d: any) => ({ id: d.id, ...((d.data() as any) || {}) })));
}

/** Shared by every handler so the number the guest is quoted before they commit
 *  is computed the same way as the number they are given afterwards. */
async function readFloor(db: any, tenantId: string, service: any) {
  const nowMs = Date.now();
  const [staffSnap, shiftSnap, queueSnap, tenantSnap] = await Promise.all([
    db.collection(`tenants/${tenantId}/staff`).get(),
    db.collection(`tenants/${tenantId}/shifts`).get(),
    // 48-hour window — requires a Firestore composite index on (checkInTime).
    // The query is wrapped in a try-catch at the allRows assignment below so
    // the board never goes blank just because the index hasn't been created
    // yet. Once the index exists (Firebase console → one-click link on the
    // first 500 error), the full collection scan stops running.
    (async () => { try {
      return await db.collection(`tenants/${tenantId}/walkIns`)
        .where('checkInTime', '>=', new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString())
        .get();
    } catch { return db.collection(`tenants/${tenantId}/walkIns`).get(); } })(),
    db.doc(`tenants/${tenantId}`).get(),
  ]);
  const staff = staffSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }));
  const shifts = shiftSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }));
  // Who's at work today, decided once for the kiosk and the wall (lib/walkin-line), on the business's day and clock.
  const tn: any = (tenantSnap.data() as any) || {}; const tz = zoneOf(tn);
  const atWork = atWorkToday(staff, shifts, { day: ymdIn(new Date(nowMs), tz), tz, now: nowMs, autoOutHours: Number(tn.autoClockOutHours) || 12 });
  const allRows = queueSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }));

  // Abandoned services are dropped from every derived list BEFORE anything is
  // computed, so the wait estimate, the busy set and the board all agree.
  const stale = allRows.filter((r: any) => isStale(r, nowMs));
  const staleIds = new Set(stale.map((r: any) => String(r.id)));
  const rows = allRows.filter((r: any) => !staleIds.has(String(r.id)));

  const providers = eligibleProviders(staff, atWork, service);
  // The one line (lib/walkin-line): held first, then arrival, a party together. Every position quoted comes from here.
  const queue = lineOrder(rows.filter((r: any) => isOpenRow(r.status)));
  const working = rows.filter((r: any) => isWorking(r.status));
  return { staff, shifts, rows, stale, providers, queue, working, nowMs, atWork };
}

/** Look a returning guest up by phone, then email. Matches on the RAW phone
 *  string first (the house convention — api/appointments/book does the same
 *  with `phoneRaw`) and then re-checks by digits in memory, which catches the
 *  same number stored in a different format. */
async function findClient(db: any, tenantId: string, phone: string, email: string) {
  const col = db.collection(`tenants/${tenantId}/clients`);
  if (phone) {
    const exactHit = studioDoc(await col.where('phone', '==', phone).limit(5).get());
    if (exactHit) return { id: exactHit.id, data: (exactHit.data() as any) || {} };
  }
  if (isEmail(email)) {
    const emailHit = studioDoc(await col.where('email', '==', email).limit(5).get());
    if (emailHit) return { id: emailHit.id, data: (emailHit.data() as any) || {} };
  }
  return null;
}

/**
 * What this guest still owes before they can sit down, for this service.
 *
 * Two stores of truth exist for a signature and they are read by different
 * screens, so both count here or the guest gets asked twice:
 *   • clients/{id}.signedForms[formId].signedAt   (read by QuickBookForm)
 *   • clients/{id}/signedConsents/{formId}.signedAt (read by AppointmentDetailsSheet)
 *
 * Titles come from tenants/{t}/consentForms/{id}.title, which is world-readable
 * in firestore.rules — but the client record is NOT, which is the whole reason
 * this has to happen server-side instead of on the kiosk.
 */
async function readRequirements(db: any, tenantId: string, service: any, clientId: string, clientData: any) {
  const nowMs = Date.now();
  // Which forms are still needed: one rule for the kiosk and for changing the visit from their link (lib/walkin-forms-server).
  const { outstandingForms } = await import('@/lib/walkin-forms-server');
  const { requiredIds, outstandingIds, defs } = await outstandingForms(db, tenantId, service, clientId, clientData, nowMs);

  // Titles for the forms we're about to put in front of the guest. Missing
  // definitions are still returned — with the id as the label — because a
  // required form with a broken definition must not silently disappear.
  const forms: { id: string; title: string; requiresGuardianSignature: boolean; fields: any[] }[] = outstandingIds.map((fid) => {
    const d: any = defs.get(fid) || {};
    return {
      id: fid,
      title: str(d.title || d.name, 160) || fid,
      requiresGuardianSignature: d.requiresGuardianSignature === true,
      fields: Array.isArray(d.fields) ? d.fields.slice(0, 40) : [],
    };
  });

  // Patch test. Advisory rather than a hard block — see the join handler.
  const patchTestRequired = service?.requiresPatchTest === true;
  const lastPatch = toMs(clientData?.lastPatchTest);
  const patchTestOnFile = !!lastPatch && monthsSince(lastPatch, nowMs) < PATCH_TEST_VALIDITY_MONTHS;

  // Documents the service asks for (photo ID and the like). These are NOT
  // collected at the kiosk — they go onto the guest's completion record so they
  // can do it from their phone while they wait, which is a much better use of
  // twenty minutes in a lobby than staring at a wall.
  const { filesStillNeeded } = await import('@/lib/forms');
  const fileRequirements = filesStillNeeded(service, clientData).slice(0, 10);

  return { requiredIds, outstandingIds, forms, patchTestRequired, patchTestOnFile, fileRequirements };
}

// ─── GET — the kiosk's status, and the lobby board ───────────────────────────

export async function GET(req: NextRequest) {
  try {
    const tenantId = str(req.nextUrl.searchParams.get('tenantId'), 120);
    const view = str(req.nextUrl.searchParams.get('view'), 20);
    if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing studio.' }, { status: 400 });

    const db = getAdminDb();
    const tenantSnap = await db.doc(`tenants/${tenantId}`).get();
    if (!tenantSnap.exists) return NextResponse.json({ ok: false, error: 'Studio not found.' }, { status: 404 });
    const tenant = (tenantSnap.data() as any) || {};

    // Off unless the owner turned it on. This is the switch Jessica asked for:
    // a kiosk that is live the moment you buy an iPad, whether or not you are
    // ready to take walk-ins, is worse than no kiosk.
    const enabled = tenant?.walkInKiosk?.enabled === true;

    // No service in hand yet, so eligibility is measured against an empty
    // service — skills and certification gates don't apply until a guest has
    // picked something. The count is "who is on the floor for walk-ins at all".
    const { staff, shifts, rows, stale, providers, queue, working, nowMs, atWork } = await readFloor(db, tenantId, null);   // `stale` was missing → the lobby board crashed
    const studioName = str(tenant.name || tenant.businessName, 80);
    const estWaitMin = estimateWait(queue, working.length, providers.length, 30);

    // ── The lobby display board ──────────────────────────────────────────────
    // Everything on this payload is going onto a screen the entire waiting room
    // can read. First names only. No phone, no email, no note, and absolutely
    // no internalNotes — that field never leaves the staff side of the app.
    if (view === 'board') {
      // Clear stale in-service rows so the lobby board doesn't keep showing
      // yesterday's services. This is the only path that runs while the
      // board is open but nobody is actively joining the queue.
      await healStale(db, tenantId, stale, new Date(nowMs).toISOString());

      const minsUntilClose = closingMs(tenant, nowMs) ? (((closingMs(tenant, nowMs) as number) - nowMs) / 60000) : Infinity;

      // ── Auto-demote: notified → held on timeout ───────────────────────────
      try {
        const skipMins = callWaitOf(tenant);   // (lib/walkin-line: after calling them, how long before the desk is asked)
        // (A guest who answered from their link, "on my way" or "I need 5 more minutes", is given that time first.)
        const lateNotified = rows.filter((r: any) => !!r?.notifiedAt && callOverdue(r, skipMins, nowMs));
        if (lateNotified.length) {
          const hBatch = db.batch();
          for (const r of lateNotified.slice(0,20))
            hBatch.set(db.doc(`tenants/${tenantId}/walkIns/${r.id}`),
              { status: 'held', heldAt: new Date(nowMs).toISOString(), updatedAt: new Date(nowMs).toISOString() }, { merge: true });
          await hBatch.commit();
        }
      } catch { /* best-effort */ }

      // Expire held waitlist slots that were never claimed.
      //
      // notifyWaitlistClient sets holdExpiresAt N minutes from now. If the
      // client doesn't confirm, their row sits as 'notified' forever, the
      // slot is effectively locked, and the guest behind them waits
      // indefinitely. The board polls every 5s, making this the right place
      // to sweep — it runs continuously without anyone having to join the
      // queue. Belt-and-suspenders with the POS client-side sweep.
      try {
        const nowIso2 = new Date(nowMs).toISOString();
        const expiredHolds = rows.filter((r: any) =>
          String(r?.status || '') === 'notified' &&
          r?.holdExpiresAt &&
          String(r.holdExpiresAt) < nowIso2,
        );
        if (expiredHolds.length) {
          const expBatch = db.batch();
          for (const r of expiredHolds.slice(0, 20)) {
            expBatch.set(db.doc(`tenants/${tenantId}/walkIns/${r.id}`), {
              status: 'waiting',
              holdExpiresAt: null,
              notifiedAt: null,
              notifiedTimestamp: null,
              updatedAt: nowIso2,
            }, { merge: true });
          }
          await expBatch.commit();
        }
      } catch { /* expiry is best-effort; board must render regardless */ }
      // Who's on the floor: at work today, the same test the kiosk, the desk and the staff app use (lib/walkin-line,
      // worked out once in readFloor).
      const busyStaff = new Set(working.map((r: any) => String(r.staffId || '')).filter(Boolean));

      // Resolve the provider's name from the staff list rather than trusting
      // the row's own staffName. The staff board's Start Service writes only
      // { status, serviceStartTime } — it never stamps staffId or staffName —
      // so a guest who was picked up off the unassigned pile has a row with no
      // provider name on it at all. Reading the roster instead means the wall
      // screen says "with Maya" no matter which code path seated them.
      const staffNameById = new Map<string, string>(
        (staff || []).map((s: any) => [String(s.id), str(s.name, 80)]),
      );
      const providerOf = (row: any): string =>
        firstName(row?.staffName) || firstName(staffNameById.get(String(row?.staffId || '')) || '');

      // Provider photos for the wall screen. A staff headshot is NOT guest data
      // — it is the same picture already on the public booking page — so it is
      // safe on a screen the whole room can see. Guests still get first names
      // only and no photo, which does not change here.
      const avatarById = new Map<string, string>(
        (staff || []).map((s: any) => [String(s.id), str(s.avatarUrl, 400)]),
      );
      const avatarOf = (row: any): string => avatarById.get(String(row?.staffId || '')) || '';

      // Send any outstanding "your chair is ready" messages. Awaited rather
      // than fired and forgotten because a serverless function is frozen the
      // instant it returns a response — a dangling promise here would be
      // killed mid-flight and the guest would never be told. It costs this
      // request a moment; the board is a wall screen refreshing every twelve
      // seconds and nobody is watching a spinner.
      let dispatched = 0;
      try { dispatched = await dispatchCallForwards(db, tenantId, tenant, othersOrigin(tenant), rows); }
      catch { /* the board must render even if a provider is down */ }
      // The moments in between (lib/walkin-moments-server): an offer that ran out moves on, a guest whose provider left the
      // floor goes back in line in place, and anyone now well past the wait they were told hears so once. On the floor this
      // poll already read, so a beat with nothing to do costs nothing more.
      try { const { sweepMoments } = await import('@/lib/walkin-moments-server'); await sweepMoments(db, tenantId, tenant, { base: othersOrigin(tenant), floor: { staff, rows, atWork }, nowMs }); }
      catch { /* the board must render whatever happens here */ }

      // ── "Free now" has to actually mean free now ───────────────────────────
      //
      // acceptingCount came straight from providers.length, and eligibleProviders
      // only rejects `isActive === false` — an opt-out on what is an ACCOUNT flag.
      // So the wall screen counted every rostered provider as free whether or not
      // they had clocked in, whether or not they were on a break, and whether or
      // not they were mid-service. On a screen the whole waiting room reads, that
      // was the boldest claim on the board and the least true one.
      //
      // Both spellings are rejected here on purpose. The POS terminal filters on
      // `s.active` and this route filters on `s.isActive`; the two names almost
      // certainly mean different things (account enabled vs clocked in), but a
      // provider who is FALSE under either one does not belong in a count of who
      // is free, so testing both is correct no matter which is which. It can only
      // ever remove someone the old count wrongly included.
      // (lib/walkin-line freeNowOf: the same test the guest's own link divides by.)
      const freeNow = freeNowOf(providers || [], working);

      // ── A party occupies one row, not four ────────────────────────────────
      //
      // The board pages at six and rotates. A party of four ate four of those six
      // slots, which could push a solo guest onto a page she never happened to
      // look up during. Only the party's first row is emitted, carrying its size,
      // and `position` stays the lead's real place in line so the wall agrees with
      // the number the kiosk quoted them.
      const groupCounts = new Map<string, number>();
      queue.forEach((w: any) => {
        const g = String(w?.groupId || '');
        if (g) groupCounts.set(g, (groupCounts.get(g) || 0) + 1);
      });
      const seenGroups = new Set<string>();

      // notified rows render in the call-forward banner, not as waiting rows.
      // Including them in both caused a guest to appear twice on the board.
      const boardQueue: any[] = [];
      for (let i = 0; i < queue.length && boardQueue.length < 20; i++) {
        const w: any = queue[i];
        if (String(w?.status || '') === 'notified') continue;
        const g = String(w?.groupId || '');
        if (g) {
          if (seenGroups.has(g)) continue;
          seenGroups.add(g);
        }
        boardQueue.push({
          position: i + 1,
          firstName: firstName(w.customerName || w.clientName) || 'Guest',
          partySize: g ? (groupCounts.get(g) || 1) : 1,
          serviceName: str(w.serviceName, 60),
          providerFirstName: providerOf(w),
          providerAvatar: avatarOf(w),
          requested: w.isRequested === true,
          // `checkInStatus` too: handleUpdateStatus writes 'arrived' to THAT
          // field, never to `status`, so the old `status === 'arrived'` test was
          // dead code and an arrived guest never got the green treatment.
          notified: String(w.status) === 'notified'
            || String(w.status) === 'arrived'
            || String(w.checkInStatus || '') === 'arrived',
          held: String(w.status) === 'held',
          waitedMin: Math.max(0, Math.round((nowMs - toMs(w.checkInTime)) / 60000)),
          // THIS guest's wait, not the room's. The board-level estWaitMin passes
          // the whole queue as `ahead`, which makes it the wait for somebody who
          // has not arrived yet — a number that is wrong for every single person
          // standing in the room, and most wrong for the one at the front.
          estWaitMin: estimateWait(queue.slice(0, i), working.length, freeNow.length || providers.length, 30),
        });
      }

      return NextResponse.json({
        ok: true,
        enabled,
        studioName,
        queueLength: queue.length,
        inServiceCount: working.length,
        estWaitMin,
        // acceptingCount is left as it was so a board still running the previous
        // build does not go blank between the two deploys. freeNowCount is the
        // honest one and is what the screen should read.
        acceptingCount: providers.length,
        freeNowCount: freeNow.length,
        rosteredCount: (providers || []).length,
        generatedAt: new Date(nowMs).toISOString(),
        closingTime: fmtCloseTime(tenant, nowMs) || null,
        minutesUntilClose: isFinite(minsUntilClose) ? Math.round(minsUntilClose) : null,
        softCloseMinutes: Number(tenant?.softCloseMinutes)||60,
        hardCloseMinutes: Number(tenant?.hardCloseMinutes)||30,
        // How many guests this poll actually reached. The board does not draw
        // it; it is here so the owner can watch the messages fire from the
        // network tab when she asks "is it really texting them?".
        messagesSent: dispatched,
        // For the lobby screen (a public TV, no sign-in): the rows it draws from, cleaned — guests' first names
        // only, never a phone, email or note. (It used to read the database directly, which only worked signed in.)
        raw: await (async () => {
          const since = new Date(nowMs - 48 * 3600000).toISOString();
          // Where each guest goes (lib/where-to-go, WK-07): the visit's station if the desk set one, else their provider's
          // for today from roll call, else the provider's usual one. Only the room's label and how to find it.
          const rooms = await roomsOf(db, tenantId, tenant);
          const todayAt = await todayStations(db, tenantId, ymdIn(new Date(nowMs), zoneOf(tenant)));
          const usualOf = new Map<string, string>((staff || []).map((m: any) => [String(m.id), String(m.usualStationId || '')]));
          const whereFor = (sid: string, visit: any = null) => publicStation(stationFor({ visit, todayId: todayAt[sid], usualId: usualOf.get(sid) }, rooms));
          const rs = (await db.collection(`tenants/${tenantId}/walkIns`).where('checkInTime', '>=', since).get().catch(() => ({ docs: [] as any[] }))).docs.slice(0, 300);
          const fn = (n: any) => firstName(n) || 'Guest';
          return {
            rows: rs.map((d: any) => { const r: any = d.data() || {}; return { id: d.id, status: r.status || null, clientName: fn(r.customerName || r.clientName), customerName: fn(r.customerName || r.clientName),
              staffId: r.staffId || null, assignedStaffId: r.assignedStaffId || null, staffName: firstName(r.staffName) || null, serviceId: r.serviceId || null, serviceIds: Array.isArray(r.serviceIds) ? r.serviceIds : [],
              serviceName: str(r.serviceName, 60), groupId: r.groupId || null, groupIndex: Number.isFinite(Number(r.groupIndex)) ? Number(r.groupIndex) : null, checkInTime: r.checkInTime || null, serviceStartTime: r.serviceStartTime || null, checkInStatus: r.checkInStatus || null,
              notifiedAt: r.notifiedAt || null, isRequested: r.isRequested === true, estimatedDuration: r.estimatedDuration || null,
              // (Where a hold moved them, so the wall's line order matches the desk's; and a second service, the same guest.)
              lineAt: r.lineAt || null, sameGuestAs: r.sameGuestAs || null,
              station: (r.staffId || r.assignedStaffId) ? whereFor(String(r.staffId || r.assignedStaffId), r) : null }; }),
            staff: (staff || []).map((m: any) => ({ id: m.id, name: str(m.name, 80), avatarUrl: m.avatarUrl || m.photoUrl || null, status: m.status || null, isActive: m.isActive, active: m.active, acceptingWalkIns: m.acceptingWalkIns, station: whereFor(String(m.id)), atWork: atWork.has(String(m.id)), onBreak: m.onBreak === true })),
            services: ((await db.collection(`tenants/${tenantId}/services`).get().catch(() => ({ docs: [] as any[] }))).docs as any[]).map((d: any) => ({ id: d.id, name: str((d.data() || {}).name, 80), duration: (d.data() || {}).duration || null })),
            tenant: { id: tenantId, name: studioName, walkInKiosk: { enabled }, queueSkipTimeMinutes: tenant?.queueSkipTimeMinutes || null, logoUrl: tenant?.logoUrl || null },
          };
        })(),
        queue: boardQueue,
        inService: working.slice(0, 20).map((w: any) => {
          let resolvedStaffId = String(w?.staffId || '');
          if (!resolvedStaffId && w?.serviceStartTime) {
            const match = (staff || []).find((st: any) =>
              String(st?.status || '') === 'busy' &&
              Math.abs(toMs(st?.lastWalkInStartedAt || st?.lastServiceStartAt) - toMs(w.serviceStartTime)) < 120000,
            );
            if (match) resolvedStaffId = String((match as any).id || '');
          }
          const provName = firstName(w?.staffName)
            || firstName(staffNameById.get(resolvedStaffId) || '') || '';
          const started = Math.max(toMs(w?.serviceStartTime), toMs(w?.notifiedAt), toMs(w?.checkInTime));
          return {
            firstName: firstName(w.customerName || w.clientName) || 'Guest',
            serviceName: str(w.serviceName, 60),
            providerFirstName: provName,
            providerAvatar: resolvedStaffId ? (avatarById.get(resolvedStaffId) || '') : '',
            startedMinutesAgo: started ? Math.max(0, Math.round((nowMs - started) / 60000)) : null,
          };
        }),
        floor: (staff || [])
          .filter((s: any) => s.isActive !== false && atWork.has(String(s.id)))
          .map((s: any) => ({
            firstName: firstName(s.name) || 'Team',
            avatarUrl: str(s.avatarUrl, 400),
            accepting: s.acceptingWalkIns !== false,
            busy: busyStaff.has(String(s.id)) || String(s.status || '') === 'busy',
          }))
          .slice(0, 24),
      });
    }

    void rows;

    return NextResponse.json({
      ok: true,
      enabled,
      open: enabled && providers.length > 0,
      acceptingCount: providers.length,
      queueLength: queue.length,
      inServiceCount: working.length,
      estWaitMin,
      studioName,
    });
  } catch {
    return NextResponse.json({ ok: false, error: 'Something went wrong.' }, { status: 500 });
  }
}

// ─── POST ────────────────────────────────────────────────────────────────────

// When a booked guest can check in at the kiosk: up to 45 minutes early, up to 30 minutes late. Used by both lookups.
const EARLY_CHECKIN_MIN = 45;
const LATE_CHECKIN_MIN = 30;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({} as any));
    const tenantId = str(body?.tenantId, 120);
    const action = str(body?.action, 20) || 'join';

    if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing studio.' }, { status: 400 });
    // 'checkin' (a booked client at the kiosk) and 'booth-arrived' have handlers below but were missing here, so both
    // always failed with "Unknown action" — the kiosk couldn't check in anyone with an appointment.
    if (!['join', 'lookup', 'options', 'complete', 'notify', 'checkin', 'booth-arrived', 'code', 'event', 'rejoin', 'call_preview', 'call_send', 'call_skip'].includes(action)) {
      return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
    }
    // A paused or closed business takes no one new into the line (lib/tenant-access).
    if (action === 'join' || action === 'rejoin') { const closed = await closedReplyFor(getAdminDb(), tenantId); if (closed) return closed; }

    const db = getAdminDb();
    const tenantSnap = await db.doc(`tenants/${tenantId}`).get();
    if (!tenantSnap.exists) return NextResponse.json({ ok: false, error: 'Studio not found.' }, { status: 404 });
    const tenant = (tenantSnap.data() as any) || {};

    if (action === 'complete') return await handleComplete(db, tenantId, body);
    // Staff calling a guest forward, same side of the line as `complete`: it
    // acts on a row that already exists, so turning the kiosk off must not
    // strand the people already in the queue.
    if (action === 'notify') return await handleNotify(db, tenantId, tenant, body, othersOrigin(tenant));

    // Everything a guest can do at the kiosk is gated on the owner's switch.
    // `complete` is above this line because it's the staff board closing out a
    // row that already exists — turning the kiosk off must not trap the guests
    // who are already in the chair.
    const deskAuth: any = body?.source === 'desk' ? await verifyStaffActor(req, tenantId).catch(() => null) : null;   // "Add a walk-in" (and "Rejoin") at the desk
    const deskStaff = deskAuth?.ok === true;
    if (action === 'rejoin' && body?.source === 'desk' && !deskStaff) return NextResponse.json({ ok: false, error: 'Please sign in again to do that.' }, { status: 401 });
    // Calling a walk-in up, opened first at the desk (board MS-01, lib/send-first): staff only, whatever the kiosk switch.
    if (action === 'call_preview' || action === 'call_send' || action === 'call_skip') {
      if (!deskStaff) return NextResponse.json({ ok: false, error: 'Please sign in again to do that.' }, { status: 401 });
      return await handleCall(db, tenantId, tenant, body, othersOrigin(tenant), deskAuth.actor);
    }
    if (!deskStaff && !(await rateLimit(db, tenantId, 'walkInRate', 120))) {
      return NextResponse.json({ ok: false, error: 'Too many requests. Please try again shortly.' }, { status: 429 });
    }
    if (tenant?.walkInKiosk?.enabled !== true && !deskStaff) {
      return NextResponse.json({ ok: false, closed: true, error: 'Walk-ins aren’t being taken right now.' }, { status: 200 });
    }
    // What each kiosk step belongs to, while that tool isn't part of the plan (lib/tool-lock): joining the line is Front
    // desk & walk-ins (the desk's own "Add a walk-in" isn't), a renter's day check-in is Booth & suite rental, and an event
    // arrival is Classes & events. Checking in for a booking stays with the owner's switch above.
    {
      const off = ((action === 'join' || action === 'rejoin') && !deskStaff && !moduleEnabled(tenant, 'kiosk')) || (action === 'booth-arrived' && !moduleEnabled(tenant, 'booth_rental'))
        || (action === 'event' && !moduleEnabled(tenant, 'classes_events'));
      if (off) return NextResponse.json({ ok: false, closed: true, error: action === 'join' || action === 'rejoin' ? 'Walk-ins aren’t being taken right now.' : 'This isn’t available right now.' }, { status: 200 });
    }
    // Coming back to today's line (WK-06, lib/walkin-rejoin-server): at the kiosk by their number, or put back by the desk.
    if (action === 'rejoin') return await handleRejoin(db, tenantId, tenant, body, deskStaff ? deskAuth.actor : null);

    if (action === 'lookup') return await handleLookup(db, tenantId, body, tenant);
    if (action === 'checkin') return await handleCheckIn(db, tenantId, { ...body, __origin: req.nextUrl.origin });
    if (action === 'code') return await handleCode(db, tenantId, body);
    if (action === 'event') return await handleEventArrival(db, tenantId, body);
    if (action === 'booth-arrived') return await handleBoothArrived(db, tenantId, body);
    if (action === 'options') return await handleOptions(db, tenantId, body, tenant);
    return await handleJoin(db, tenantId, tenant, { ...body, __deskStaff: deskStaff === true }, publicOrigin(tenant, req));   // set here, never taken from the browser
  } catch {
    return NextResponse.json({ ok: false, error: 'Something went wrong.' }, { status: 500 });
  }
}

// ─── Is this number a booth renter with a booking today? ─────────────────────
//
// A day or hourly booth renter is very often NOT a client. /api/portal/renter
// resolves them by "contact footprint": it scans tenants/{id}/renters, then
// falls back to boothReservations, because a guest who booked a chair once with
// just a name and a phone number has no renter document at all. That is exactly
// why handleLookup could not simply be extended in place — it returned
// found:false the moment findClient missed, and walked a renter standing at the
// front desk into the new-walk-in flow.
//
// Reservations store startDate/endDate as local YYYY-MM-DD strings, so "today"
// is a plain string comparison and there is no timezone arithmetic to get
// wrong. Matching is on the last ten digits of the phone, because a chair
// booking and a client record are written by different flows and one of them
// may carry a +1.
//
// WHAT THIS RETURNS, AND WHAT IT WILL NOT:
//   · A first name, the booth name, and today's slot. Enough for the kiosk to
//     say "Booth 3, 10 to 6 — start your day?"
//   · NO money. Not amountCents, not balanceDueCents, not credits, not
//     invoices, not overage. This function answers to a bare phone number
//     with no verification whatsoever; a renter's financial position is the
//     portal's business and the portal makes them prove control of the
//     contact first.
//   · NO portal token, for the same reason handleLookup will not hand out a
//     checkInToken: it is a capability, not an identifier.

async function findBoothToday(db: any, tenantId: string, phone: string) {
  const want = digits(phone);
  if (want.length < 7) return null;
  const tail = want.slice(-10);
  const day = todayStr();

  let docs: any[] = [];
  try {
    const snap = await db.collection(`tenants/${tenantId}/boothReservations`)
      .where('endDate', '>=', day).get();
    docs = snap.docs || [];
  } catch {
    // A missing index or a tenant with no booth program is not an error here —
    // it just means there is no renter path for this number.
    return null;
  }

  const ACTIVE = ['confirmed', 'checked_in'];
  const mine = docs
    .map((d: any) => ({ id: d.id, ...((d.data() as any) || {}) }))
    .filter((r: any) => {
      const p = digits(r.phone);
      if (!p || p.slice(-10) !== tail) return false;
      if (!ACTIVE.includes(String(r.status || ''))) return false;
      return String(r.startDate || '') <= day && String(r.endDate || '') >= day;
    })
    .sort((a: any, b: any) => String(a.startTime || '').localeCompare(String(b.startTime || '')));

  const r = mine[0];
  if (!r) return null;

  return {
    firstName: firstName(r.name),
    reservation: {
      reservationId: String(r.id),
      boothName: str(r.boothName, 80) || 'Space',
      bookingType: str(r.bookingType, 20) || 'daily',
      startDate: str(r.startDate, 12),
      endDate: str(r.endDate, 12),
      startTime: str(r.startTime, 12) || null,
      endTime: str(r.endTime, 12) || null,
      slotLabel: str(r.slotLabel, 60) || null,
      checkedIn: String(r.status || '') === 'checked_in',
    },
  };
}

// ─── lookup — "Welcome back, Ann" ────────────────────────────────────────────
//
// This is a phone-number oracle and it is treated like one. It answers only to
// a full number, it is rate limited harder than the rest of the route, and it
// returns a FIRST NAME and a last-visit summary and nothing else — no surname,
// no email, no address, no lifetime value, no notes of any kind. Somebody
// standing at an unattended iPad guessing numbers learns almost nothing, and
// the one thing they could learn (a first name) is what the guest would have
// typed in themselves ten seconds later anyway.

/** Calling a walk-in up from the desk, opened first (board MS-01, lib/send-first). call_preview: their "Your turn"
 *  message as it would go, filled from the business's own wording when it wrote one, with the facts it's there to give.
 *  call_send: sent as the desk left it, to that guest only (the saved wording is never changed), once. call_skip: called
 *  up without a message. Both record on their visit what happened and who did it. Staff only (checked by the caller). */
async function handleCall(db: any, tenantId: string, tenant: any, body: any, base: string, actor: any) {
  const action = str(body?.action, 20); const walkInId = str(body?.walkInId, 200);
  // "Your turn" is a timing message: opening it to change, or sending changed words, is the owner's choice for each role
  // (lib/permissions). The saved wording, the same the two-minute send uses, always goes, so a called guest is told.
  if ((action === 'call_preview' || (action === 'call_send' && body?.saved !== true)) && !actorMay(actor, 'messages.timing')) return NextResponse.json({ ok: false, error: 'Your role doesn’t allow sending this message. Please ask the owner.' }, { status: 403 });
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(walkInId)) return NextResponse.json({ ok: false, error: 'That isn’t a place in today’s line.' }, { status: 400 });
  const ref = db.doc(`tenants/${tenantId}/walkIns/${walkInId}`);
  const row0: any = (await ref.get()).data(); if (!row0) return NextResponse.json({ ok: false, error: 'That isn’t a place in today’s line.' }, { status: 404 });
  const row: any = { ...row0, id: walkInId };
  const staffId = str(body?.staffId, 120) || str(row.staffId, 120);
  const staffDoc: any = /^[A-Za-z0-9_-]{1,120}$/.test(staffId) ? ((await db.doc(`tenants/${tenantId}/staff/${staffId}`).get().catch(() => null))?.data?.() || null) : null;
  const providerName = str(staffDoc?.name || row.staffName, 80);
  const via: any = !str(row.phone, 40) && !str(row.email, 160) ? await sameGuestContact(db, tenantId, row) : row;
  const token = str(via?.checkInToken, 40); const link = base && token ? `${base}/check-in/${token}` : '';
  const { rowStation } = await import('@/lib/walkin-guest-server');
  const station = await rowStation(db, tenantId, tenant, { ...row, staffId }).catch(() => null);
  const guest = str(row.customerName || row.clientName, 80);
  const email = str(via?.email, 160); const phone = str(via?.phone, 40);
  const channel: 'email' | 'sms' | null = email ? 'email' : phone ? 'sms' : null;
  let msg = readyMessage({ studioName: str(tenant?.name || tenant?.businessName, 80), guestName: guest, providerName, link, see: await seeWho(db, tenantId, tenant), station, part: via !== row ? str(row.serviceName, 60) : '' });
  // (The business's own wording, when it wrote one, filled the way sending would: Settings, Messages.)
  const pol = resolveMessagePolicy(tenant, 'walkin_ready', channel === 'sms' ? 'sms' : 'email');
  if (pol.custom && pol.body) { const f = fillCustom('walkin_ready', { body: pol.body, subject: pol.subject }, msg.tokens || {}); if (f.ok) msg = { ...msg, text: f.body, subject: f.subject || msg.subject }; }
  const first = firstName(providerName);
  const facts = [link ? { key: 'link', label: 'Their link', value: link } : null, first ? { key: 'staff', label: `Who’s ready, ${first}`, value: first } : null,
    station?.name ? { key: 'station', label: `Where, ${station.name}`, value: station.name } : null].filter(Boolean);
  const { reachFor } = await import('@/lib/reach-server');
  const guestClient: any = str(row.clientId, 120) && /^[A-Za-z0-9_-]{1,120}$/.test(str(row.clientId, 120)) ? ((await db.doc(`tenants/${tenantId}/clients/${str(row.clientId, 120)}`).get().catch(() => null))?.data?.() || {}) : {};
  const reach = await reachFor(db, tenantId, tenant, guestClient, email, phone, 'one');
  // (Asked to wait outside, lib/waiting-area: this message is how they'll know it's their turn, and the desk is told so.)
  const calledFromOutside = !!row.waitOutside?.at && (!row.waitOutside?.inAt || Date.parse(String(row.waitOutside.inAt)) >= Date.parse(String(row.notifiedAt || row.notifiedTimestamp || '')));
  if (action === 'call_preview') return NextResponse.json({ ok: true, text: msg.text, subject: msg.subject, channel, to: guest, facts, outside: calledFromOutside, ...reach });
  // (Text, email or both, as chosen when it opened: never more than this guest can get.)
  let use: { email: boolean; text: boolean } | null = null;
  if (action === 'call_send' && body?.channels !== undefined) { const { chosenVia } = await import('@/lib/reach'); const c = chosenVia(body.channels, reach.can);
    if (c.error) return NextResponse.json({ ok: false, error: c.error }, { status: 400 }); use = c.use; }

  // (saved: the saved wording as it is, which the desk sends for a call nobody answered in time. Whether the text was
  // changed is worked out here, never taken from the browser.)
  const text = action === 'call_send' ? (body?.saved === true ? msg.text : str(body?.text, MAX_TEXT).trim()) : '';
  const edited = action === 'call_send' && !sameText(text, msg.text);
  if (action === 'call_send' && !channel) return NextResponse.json({ ok: false, error: 'We have no email or number for them.' }, { status: 409 });
  if (action === 'call_send' && !text) return NextResponse.json({ ok: false, error: 'There’s nothing to send.' }, { status: 400 });
  if (edited && !opensFirst(tenant, actor?.isManager === true)) return NextResponse.json({ ok: false, error: 'Only managers can change a message before sending.' }, { status: 403 });
  // (A saved-wording send is the desk's timer for a call nobody answered in time: it went on its own, so it says so.)
  // (byHand: someone tapped Call up where messages don't open first, so the saved wording went by their hand, and says so.)
  const auto = action === 'call_send' && body?.saved === true && body?.byHand !== true;
  const nowIso = new Date().toISOString(); const by = auto ? 'Walk-ins' : str(actor?.name, 60) || 'Front desk';
  const claimed = await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(ref)).data();
    if (!cur || cur.guestNotifiedAt || String(cur.status || '') !== 'notified') return false;
    tx.set(ref, { guestNotifiedAt: nowIso, guestMessagePending: null, guestMessageBy: by, ...(action === 'call_skip' ? { guestNotifySkippedAt: nowIso } : { guestMessageEdited: edited }),
      ...(cur.waitOutside?.at && !cur.waitOutside?.inAt ? { waitOutside: { ...cur.waitOutside, inAt: nowIso } } : {}), updatedAt: nowIso }, { merge: true });   // (waiting outside: called in now)
    return true;
  }).catch(() => false);
  if (!claimed) return NextResponse.json({ ok: false, error: 'They’ve already been told.' }, { status: 409 });
  let delivered = false; let byText = false;
  if (action === 'call_send') {
    const r = await messageGuest(db, tenantId, { kind: 'ready', msg: { subject: msg.subject, text, tokens: msg.tokens }, phone, email, clientId: str(row.clientId, 120), clientName: guest, walkInId, wordingDone: true, use });
    delivered = r.delivered; byText = r.sentSms;
    if (!delivered) await ref.set({ guestNotifyFailedAt: nowIso }, { merge: true }).catch(() => {});
  }
  // On their visit's history (the last 60 entries, as everywhere): what went out (exactly), how, by whom, and whether
  // it was changed first.
  const vRef = db.doc(`tenants/${tenantId}/appointments/apt-walkin-${walkInId}`);
  const said = action === 'call_skip' ? 'Called up without a message' : `Your turn, ${delivered ? `by ${byText ? 'text' : 'email'}` : 'not delivered'}${edited ? ', edited before sending' : ''}${auto ? ', sent on its own' : ''}`;
  const entry = { at: nowIso, kind: 'message', text: said, by, via: 'desk', ...(action === 'call_send' ? { sent: text } : {}) };
  await db.runTransaction(async (tx: any) => {
    const v: any = (await tx.get(vRef)).data(); if (!v) return;
    tx.set(vRef, { timeline: [...(Array.isArray(v.timeline) ? v.timeline : []), entry].slice(-60), updatedAt: nowIso }, { merge: true });
  }).catch(() => {});
  return NextResponse.json({ ok: true, delivered });
}

/** Rejoin today's line (WK-06). The desk (signed in, checked by the caller) puts a guest back; at the kiosk the guest's
 *  number is matched to the client again and must own the place (the pair is the credential, as for a booking's
 *  check-in below), and only then is the service named; their ticket gets its short code, never their link's token. Their old place or the end, by the business's
 *  rules (lib/walkin-rejoin). */
async function handleRejoin(db: any, tenantId: string, tenant: any, body: any, deskActor: any) {
  const walkInId = str(body?.walkInId, 200);
  const R = await import('@/lib/walkin-rejoin-server');
  if (deskActor) {
    const x = await R.rejoinWalkIn(db, tenantId, tenant, walkInId, { from: 'desk', actor: { id: str(deskActor.uid, 128) || null, name: str(deskActor.name, 80) || 'Front desk', role: str(deskActor.role, 40) || 'staff' } });
    return x.ok ? NextResponse.json({ ok: true, position: x.place, estWaitMin: x.waitMin, oldPlace: x.old }) : NextResponse.json({ ok: false, error: x.error }, { status: x.status });
  }
  const phone = str(body?.phone, 40).trim();
  if (digits(phone).length < 7 || !walkInId) return NextResponse.json({ ok: false, error: 'Please enter your number again.' }, { status: 400 });
  if (!(await rateLimit(db, tenantId, 'walkInLookupRate', 60))) return NextResponse.json({ ok: false, error: 'Too many tries. Please try again shortly.' }, { status: 429 });
  const found = await findClient(db, tenantId, phone, '');
  if (!found) return NextResponse.json({ ok: false, error: 'That isn’t a place in today’s line.' }, { status: 404 });
  const x = await R.rejoinWalkIn(db, tenantId, tenant, walkInId, { from: 'kiosk', clientId: String(found.id) });
  if (!x.ok) return NextResponse.json({ ok: false, error: x.error }, { status: x.status });
  const row: any = (await db.doc(`tenants/${tenantId}/walkIns/${walkInId}`).get()).data() || {};
  const asked = row.waitingForRequested === true || row.waitForPreferred === true ? str(row.requestedStaffName || row.staffName, 80) : '';
  // (Their ticket's short code for a new ticket, never their link's token: a number alone isn't proof. They already have the link.)
  return NextResponse.json({ ok: true, position: x.place, estWaitMin: x.waitMin, oldPlace: x.old, shortCode: str(row.shortCode, 20),
    serviceName: str(row.serviceName, 80), staffName: asked ? firstName(asked) : '', clientName: firstName(row.customerName || row.clientName) });
}

async function handleLookup(db: any, tenantId: string, body: any, tenant: any) {
  const phone = str(body?.phone, 40).trim();
  const wantDigits = digits(phone);
  if (wantDigits.length < 7) {
    return NextResponse.json({ ok: true, found: false }, { status: 200 });
  }
  if (!(await rateLimit(db, tenantId, 'walkInLookupRate', 60))) {
    return NextResponse.json({ ok: false, error: 'Too many lookups. Please try again shortly.' }, { status: 429 });
  }

  // The kiosk asks one question — what is your number — and this function has
  // to be able to answer it four ways: you are already in line, you have a
  // booking today, you have a booth today, or you are new. That means checking
  // the directories INDEPENDENTLY. The old version returned found:false the
  // instant findClient missed, which is why a booth renter and an
  // appointment-holder both fell through into the new-walk-in flow.
  const [found, booth] = await Promise.all([
    findClient(db, tenantId, phone, ''),
    findBoothToday(db, tenantId, phone),
  ]);

  if (!found && !booth) return NextResponse.json({ ok: true, found: false });

  const clientId = found ? found.id : '';
  const client = found ? found.data : null;

  // Are they already standing in this line? Telling them so is much better
  // than letting them join twice and then quietly deduping them.
  const { rows, stale, queue, working, providers, staff, atWork } = await readFloor(db, tenantId, null);   // `stale` was missing → the lookup crashed
  // Heal on lookup — not just on join and board poll.
  await healStale(db, tenantId, stale, new Date().toISOString());
  // `clientId ?` guards a real false positive: with no client match clientId is
  // '', and a walk-in row with no clientId of its own would satisfy '' === ''
  // and be reported back as "you are already in line" to a stranger.
  const mine = clientId ? rows.find((r: any) =>
    String(r.clientId || '') === clientId && (isOpenRow(r.status) || isWorking(r.status))) : null;

  // Their usual. Appointments are the richer record (they carry the provider),
  // so they win; client.lastServiceId is the fallback for a guest whose history
  // predates that field.
  // ── Are they here for a booking they already have? ───────────────────────
  //
  // The kiosk has been appointment-blind: its welcome screen reads "No
  // appointment? No problem" and its only other button sends an
  // already-booked guest off to book a SECOND one. Someone arriving at 1:55
  // for a 2:00 had no path through the kiosk at all and had to wait for the
  // front desk, which is the exact thing the kiosk exists to prevent.
  //
  // WHAT THIS DELIBERATELY DOES NOT RETURN, and why:
  //
  //   · No provider name and no service name. This function is an
  //     unauthenticated phone-number oracle — see the note above it. It is
  //     willing to disclose a first name, because the guest would have typed
  //     that in ten seconds later anyway. "Ann is booked with Maya for a full
  //     set at 2pm" is a different order of disclosure and nobody standing at
  //     an unattended iPad needs it. The kiosk shows the TIME, the guest taps
  //     to check in, and the detail arrives after.
  //
  //   · Never the checkInToken. That token is a capability, not an
  //     identifier: it unlocks the check-in portal, the guest lounge and the
  //     consent gate, all of which resolve a guest by token alone. Handing it
  //     out in exchange for a phone number would turn this oracle into a
  //     privilege escalation. The kiosk performs check-in by posting the
  //     appointmentId back with the phone number, and the server re-verifies
  //     the pair.
  // (shared with the confirmation-code lookup below — one rule for both)
  const localDayOf = (v: any): string => {
    const ms = toMs(v);
    if (!ms) return '';
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };

  let appointmentToday: any = null;
  let usual: any = null;
  try {
    const apts = await db.collection(`tenants/${tenantId}/appointments`).where('clientId', '==', clientId).get();
    const past = apts.docs
      .map((d: any) => ({ id: d.id, ...(d.data() as any) }))
      .filter((a: any) => !['cancelled', 'canceled', 'no_show'].includes(String(a.status || '').toLowerCase()))
      .sort((a: any, b: any) => toMs(b.startTime) - toMs(a.startTime));

    const pastWalkIns = rows
      .filter((r: any) => String(r.clientId || '') === clientId && String(r.status) === 'completed')
      .sort((a: any, b: any) => toMs(b.checkInTime) - toMs(a.checkInTime));

    const lastApt = past[0] || null;
    const lastWalk = pastWalkIns[0] || null;
    const aptMs = lastApt ? toMs(lastApt.startTime) : 0;
    const walkMs = lastWalk ? toMs(lastWalk.checkInTime) : 0;
    const winner = aptMs >= walkMs ? lastApt : lastWalk;
    const winnerMs = Math.max(aptMs, walkMs);

    if (winner) {
      usual = {
        serviceId: str(winner.serviceId, 120) || str((winner.serviceIds || [])[0], 120),
        staffId: str(winner.staffId, 120),
        lastVisit: winnerMs ? new Date(winnerMs).toISOString() : null,
      };
    } else if (client?.lastServiceId) {
      usual = { serviceId: str(client.lastServiceId, 120), staffId: '', lastVisit: null };
    }

    // Built from the SAME fetch as `usual`, so this costs no extra read.
    // Walk-in mirror rows (apt-walkin-*) are excluded — a guest already in
    // the queue is reported through alreadyInLine, not as a booking.
    const dayKey = todayStr();
    const nowMs = Date.now();
    const todays = apts.docs
      .map((d: any) => ({ id: d.id, ...(d.data() as any) }))
      .filter((a: any) => !a.isWalkIn
        && localDayOf(a.startTime) === dayKey
        && ['confirmed', 'deposit_pending'].includes(String(a.status || '').toLowerCase()))
      .sort((a: any, b: any) => toMs(a.startTime) - toMs(b.startTime));

    // The one they are most plausibly standing here for: the earliest that
    // has not already finished. A guest with a 10am and a 3pm who walks in at
    // 2:50 should be offered the 3pm, not the one they already sat through.
    const candidate = todays.find((a: any) => toMs(a.endTime || a.startTime) >= nowMs - 15 * 60 * 1000)
      || todays[0] || null;

    if (candidate) {
      const startMs = toMs(candidate.startTime);
      const minutesUntil = startMs ? Math.round((startMs - nowMs) / 60000) : 0;
      const checkInStatus = String(candidate.checkInStatus || 'pending');
      appointmentToday = {
        partyOthers: await partyOthers(db, tenantId, candidate),
        appointmentId: String(candidate.id),
        startTime: startMs ? new Date(startMs).toISOString() : null,
        minutesUntil,
        alreadyArrived: ['arrived', 'checked_in', 'checkedIn'].includes(checkInStatus),
        // Too early to check in is a real answer, and a kinder one than a
        // dead end: the kiosk can say "you're early, back at 1:15".
        checkInOpen: minutesUntil <= EARLY_CHECKIN_MIN && minutesUntil >= -LATE_CHECKIN_MIN,
        earlyByMin: minutesUntil > EARLY_CHECKIN_MIN ? minutesUntil - EARLY_CHECKIN_MIN : 0,
        lateByMin: minutesUntil < 0 ? Math.abs(minutesUntil) : 0,
      };
    }
  } catch {
    if (client?.lastServiceId) usual = { serviceId: str(client.lastServiceId, 120), staffId: '', lastVisit: null };
  }

  // Resolve names, and — importantly — drop the suggestion entirely if the
  // service is gone or no longer offered to walk-ins. Offering a one-tap
  // rebook that fails on the next screen is worse than offering nothing.
  if (usual?.serviceId) {
    const svcSnap = await db.doc(`tenants/${tenantId}/services/${usual.serviceId}`).get();
    const svc: any = svcSnap.exists ? (svcSnap.data() as any) || {} : null;
    if (!svc || svc.isActive === false || svc.walkInEnabled === false) {
      usual = null;
    } else {
      usual.serviceName = str(svc.name, 80);
      usual.durationMin = Number(svc.duration) > 0 ? Number(svc.duration) : 30;
      if (usual.staffId) {
        const stillHere = (providers || []).find((p: any) => String(p.id) === usual.staffId);
        const staffSnap = await db.doc(`tenants/${tenantId}/staff/${usual.staffId}`).get();
        const sd: any = staffSnap.exists ? (staffSnap.data() as any) || {} : null;
        usual.staffFirstName = firstName(sd?.name);
        usual.staffName = str(sd?.name, 80);
        usual.staffAvailableToday = !!stillHere;
      }
    }
  }

  // Left the line earlier today (WK-06): "Welcome back", with where they'd be if they rejoin. Never the service or who
  // with, for the same reason a booking's aren't named above: this answers to a number alone.
  let leftToday: any = null;
  if (!mine && clientId) { const R = await import('@/lib/walkin-rejoin-server');
    if (!R.rejoinClosedFor(tenant, 'kiosk')) leftToday = await R.leftTodayFor(db, tenantId, { staff, rows, atWork }, clientId, tenant, Date.now()); }

  return NextResponse.json({
    ok: true,
    found: true,
    clientId: clientId || null,
    leftToday,
    firstName: firstName(client?.name) || booth?.firstName || '',
    usual,
    appointmentToday,
    boothToday: booth ? booth.reservation : null,
    // Which screens the kiosk should offer, in the order it should offer them.
    // Computed here rather than on the kiosk so one place decides and every
    // surface agrees — the same reason the queue now has one comparator.
    paths: [
      ...(mine ? ['in-line'] : []),
      ...(appointmentToday ? ['check-in'] : []),
      ...(booth ? ['booth'] : []),
      ...(found ? ['walk-in'] : []),
    ],
    alreadyInLine: mine ? {
      walkInId: String(mine.id),
      status: str(mine.status, 20),
      position: queue.findIndex((q: any) => String(q.id) === String(mine.id)) + 1,
      checkInToken: str(mine.checkInToken, 40),
      shortCode: str(mine.shortCode, 20),
      estWaitMin: estimateWait(
        queue.filter((q: any) => toMs(q.checkInTime) < toMs(mine.checkInTime)),
        working.length, providers.length, 30),
    } : null,
  });
}

// ─── checkin — the guest who already has a booking ───────────────────────────
//
// handleLookup told the kiosk an appointmentId. This does NOT trust it coming
// back. The phone number is resolved to a client again and the appointment's
// own clientId must match it — otherwise anyone who learned an appointment id
// could check in a stranger, or worse, walk the id space. The pair is the
// credential; neither half is one on its own.
//
// This is also the point where it becomes safe to name the provider and the
// service. Up to here the guest had proved nothing, so handleLookup returned a
// bare time. Having now demonstrated possession of the number AND matched the
// booking, they can be told who they are seeing.

/** Mark one visit arrived (timeline + synced copies) and handle what's still needed: unsigned forms are sent as a link to
 *  the client's own phone or email — or, for a guest with neither, to the person checking them in (`fallback`) — and a
 *  balance or unpaid deposit only sets `seeDesk`. Never returns contact details or amounts. */
async function arriveOne(db: any, tenantId: string, ref: any, a: any, origin: string, fallback: { phone: string; email: string; smsOk: boolean; name?: string } | null, screenKey: string | null = null) {
  const nowIso = new Date().toISOString();
  const already = ['arrived', 'checked_in', 'checkedIn'].includes(String(a.checkInStatus || ''));
  if (!already) {
    const tl: any[] = Array.isArray(a.timeline) ? a.timeline : [];
    const entry = { at: nowIso, kind: 'stage', stage: 'arrived', text: fallback ? 'Arrived — checked in with their party (kiosk)' : 'Arrived — checked in (kiosk)', by: a.clientName || 'Client', via: 'kiosk' };
    await ref.set({ checkInStatus: 'arrived', arrivedAt: nowIso, updatedAt: nowIso, timeline: [...tl, entry].slice(-60) }, { merge: true });
    try { const { syncVisitCopies } = await import('@/lib/visit-sync'); const tn: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
      await syncVisitCopies(db, tenantId, { ...a, checkInStatus: 'arrived', timeline: [...tl, entry] }, tn); } catch { /* best-effort */ }
  }
  // Their provider is nudged once, at once, and can answer (lib/arrival-nudge-server); sent alongside the forms work
  // below, and finished before the kiosk is answered.
  const nudging = already ? Promise.resolve() : import('@/lib/arrival-nudge-server').then(({ nudgeProvider }) => nudgeProvider(db, tenantId, String(ref.id), { via: 'kiosk' })).then(() => undefined, () => undefined);
  let formsDue = 0, formsSent = false, seeDesk = false, formsOnScreen = false;
  try {
    const cid = String(a.clientId || ''); const c: any = cid ? ((await db.doc(`tenants/${tenantId}/clients/${cid}`).get()).data() || {}) : {};
    // The one rule for "still on file" (lib/forms): signed for this visit, or signed before in the same wording and
    // within the business's time limit. The signedConsents copy covers what the client record's map doesn't have (and
    // a copy someone took back, revokedAt, never counts).
    const ids = [a.serviceId, ...(Array.isArray(a.addOnIds) ? a.addOnIds : [])].filter(Boolean);
    const svcs = (await Promise.all(ids.map((sid: string) => db.doc(`tenants/${tenantId}/services/${sid}`).get().catch(() => null)))).map((d: any) => (d?.exists ? d.data() : null)).filter(Boolean);
    const { formsAskedFor, formStateOf, onFileEntry, formRulesOf, signedOnVisit, waivedOnVisit, formOnFileEnough, firstVisitOf, scheduleOf } = await import('@/lib/forms');
    const asked = formsAskedFor(a, svcs);
    const tn: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {}; const rules = formRulesOf(tn);
    const here = signedOnVisit(a); const waived = waivedOnVisit(a);   // a form the team waived for this visit isn't asked for
    const defsHere = new Map<string, any>(await Promise.all(asked.map(async (fid: string) => { const d = await db.doc(`tenants/${tenantId}/consentForms/${fid}`).get().catch(() => null); return [fid, d?.exists ? { id: fid, ...(d.data() || {}) } : null] as [string, any]; })));
    // A first-visit form: whether this is their first visit, as the visit says, or worked out now (a regular is never asked).
    let firstVisit = firstVisitOf(a, c);
    if (firstVisit === undefined && cid && [...defsHere.values()].some((d) => d && scheduleOf(d, rules).ask === 'first_visit')) {
      try { const { isFirstVisit } = await import('@/lib/forms-server'); firstVisit = await isFirstVisit(db, tenantId, cid, { id: a.id, startTime: a.startTime }); } catch { firstVisit = undefined; }
    }
    let due = 0;
    for (const fid of asked) {
      if (here.has(fid) || waived.has(fid)) continue;
      const form = defsHere.get(fid) || null;
      let entry = onFileEntry(c, fid);
      if (cid) { const sc: any = (await db.doc(`tenants/${tenantId}/clients/${cid}/signedConsents/${fid}`).get().catch(() => null))?.data?.() || null;
        if (sc?.revokedAt) entry = null; else if (!entry && sc?.signedAt) entry = { signedAt: sc.signedAt, version: sc.version || null, guardian: !!(sc.guardianName || sc.guardianOnPaper) }; }
      if (!formOnFileEnough(formStateOf(form, entry, rules, new Date(), { firstVisit }))) due++;
    }
    formsDue = due;
    // Checked in at the counter screen with their own visit's code, and their provider chose to have their forms open
    // there (lib/counter-forms): open on this screen now. The link still goes to their phone, so they can finish there
    // if they'd rather, or later.
    if (formsDue > 0 && screenKey) { try { const { counterAtCheckIn } = await import('@/lib/counter-forms-server'); formsOnScreen = await counterAtCheckIn(db, tenantId, screenKey, String(a.id || ref.id)); } catch { formsOnScreen = false; } }
    if (formsDue > 0 && a.checkInToken) {
      const link = `${origin}/check-in/${a.checkInToken}`;
      let toPhone = String(c.phone || a.clientPhone || ''), toEmail = String(c.email || a.clientEmail || ''); let smsOk = c.smsConsent !== false && c.smsOptOut !== true; let forWhom = '';
      if (!toPhone && !toEmail && fallback) { toPhone = fallback.phone; toEmail = fallback.email; smsOk = fallback.smsOk; forWhom = firstName(a.clientName) || 'your guest'; }
      const what = `${formsDue === 1 ? 'form' : `${formsDue} forms`}`;
      // (Our wording from Settings, Messages, "Forms at check-in"; the business's own when they wrote one, filled from the same tokens.)
      const fTokens = { client_first: (forWhom ? fallback?.name : firstName(c.name || a.clientName)) || 'there', whose: forWhom ? `${forWhom}’s` : 'your', forms: forWhom ? `their ${what}` : `your ${what}`, link, studio: String(tn.name || tn.businessName || '').slice(0, 80) || 'the studio' };
      const def = MESSAGE_KIND_BY_ID.checkin_link; const ours = def ? fillCustom('checkin_link', { body: def.defaultBody, subject: def.defaultSubject }, fTokens) : null;
      const text = ours && ours.ok ? ours.body : forWhom ? `Before ${forWhom}’s visit today, please complete their ${what} using this link: ${link}` : `Before your visit today, please complete your ${what} using this link: ${link}`;
      const channel: 'sms' | 'email' | null = toPhone && smsOk ? 'sms' : toEmail ? 'email' : null;
      if (channel) { const r: any = await sendNotification(db, { tenantId, channel, to: channel === 'sms' ? toPhone : toEmail, text,
        ...(channel === 'email' ? { subject: ours && ours.ok && ours.subject ? ours.subject : forWhom ? `${forWhom}’s form for today` : 'Your form for today', html: (await import('@/lib/email-template')).brandedEmailHtml({ studioName: String(tn.name || tn.businessName || ''), eyebrow: 'Before your visit', title: ours && ours.ok && ours.subject ? ours.subject : forWhom ? `${forWhom}’s form for today` : 'Your form for today',
          bodyLines: [text.replace(`: ${link}`, '.').replace(/:\s*$/, '.')], cta: { label: 'Open the form', url: link } }) } : {}),
        kind: 'checkin_link', tokens: fTokens, clientId: cid || null, clientName: c.name || a.clientName || null, appointmentId: a.id || null } as any).catch(() => null);
        formsSent = !!r && !['failed', 'skipped_no_provider', 'skipped_by_policy'].includes(String(r.status)); }
    }
    seeDesk = String(a.status || '').toLowerCase() === 'deposit_pending' || Number(a.balanceDueCents) > 0 || Number(c.outstandingBalance) > 0;
  } catch { /* the check-in stands */ }
  await nudging;
  return { already, formsDue, formsSent, seeDesk, formsOnScreen };
}

/** How many others in this visit's group are booked today and not yet cancelled (a number only). */
async function partyOthers(db: any, tenantId: string, a: any): Promise<number> {
  if (!a?.groupId) return 0;
  try { const t = Date.parse(String(a.startTime || '')) || Date.now();
    return (await db.collection(`tenants/${tenantId}/appointments`).where('groupId', '==', String(a.groupId)).limit(20).get()).docs
      .filter((d: any) => { const x: any = d.data() || {}; return d.id !== a.id && ['confirmed', 'deposit_pending'].includes(String(x.status || '').toLowerCase()) && Math.abs((Date.parse(String(x.startTime || '')) || 0) - t) < 12 * 3600000; }).length;
  } catch { return 0; }
}
async function handleCheckIn(db: any, tenantId: string, body: any) {
  const phone = str(body?.phone, 40).trim();
  const code = str(body?.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const token = str(body?.token, 64).replace(/[^A-Za-z0-9_-]/g, '');
  const appointmentId = str(body?.appointmentId, 120).trim();
  if ((!phone && !code && token.length < 12) || !appointmentId) {
    return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 200 });
  }
  if (!(await rateLimit(db, tenantId, 'walkInLookupRate', 60))) {
    return NextResponse.json({ ok: false, error: 'Too many attempts. Please try again shortly.' }, { status: 429 });
  }

  // Proof it's theirs: the phone number on the client, or this booking's own confirmation code.
  const found = phone ? await findClient(db, tenantId, phone, '') : null;
  if (phone && !found) {
    return NextResponse.json({ ok: false, error: pleaseSee(await seeWho(db, tenantId)) }, { status: 200 });
  }

  const ref = db.doc(`tenants/${tenantId}/appointments/${appointmentId}`);
  const snap = await ref.get();
  if (!snap.exists) {
    return NextResponse.json({ ok: false, error: pleaseSee(await seeWho(db, tenantId)) }, { status: 200 });
  }
  const a: any = (snap.data() as any) || {};

  // THE guard. Everything else here is politeness.
  if (phone ? String(a.clientId || '') !== String(found!.id)
    : token.length >= 12 ? String(a.checkInToken || '') !== token
    : (!code || String(a.shortCode || '').toUpperCase() !== code)) {
    return NextResponse.json({ ok: false, error: pleaseSee(await seeWho(db, tenantId)) }, { status: 200 });
  }
  if (!['confirmed', 'deposit_pending'].includes(String(a.status || '').toLowerCase())) {
    return NextResponse.json({ ok: false, error: pleaseSee(await seeWho(db, tenantId), ' about this booking') }, { status: 200 });
  }

  const origin = String(body?.__origin || '').replace(/\/$/, '');
  // (Forms open on the screen only when they proved it's theirs with the visit's own code, its scanned QR or its booking
  // code: a phone number alone proves little, so then the link goes to their phone as before.)
  const screenKey = !phone && typeof body?.deviceKey === 'string' && body.deviceKey.length <= 240 ? body.deviceKey : null;
  const me = await arriveOne(db, tenantId, ref, { ...a, id: appointmentId }, origin, null, screenKey);
  const { already, formsDue, formsSent, seeDesk, formsOnScreen } = me;

  // A GROUP: check in everyone else in the party too, when asked. Each guest's forms go to their own phone or email; a
  // guest with no contact details (a child, a name-only guest) has theirs sent to the person checking in.
  const party: any[] = [];
  if (body?.party === true && a.groupId) {
    try {
      const c0: any = a.clientId ? ((await db.doc(`tenants/${tenantId}/clients/${a.clientId}`).get()).data() || {}) : {};
      const fallback = { phone: String(c0.phone || a.clientPhone || ''), email: String(c0.email || a.clientEmail || ''), smsOk: c0.smsConsent !== false && c0.smsOptOut !== true, name: firstName(c0.name || a.clientName) };
      const day = toMs(a.startTime);
      const mates = (await db.collection(`tenants/${tenantId}/appointments`).where('groupId', '==', String(a.groupId)).limit(20).get()).docs
        .map((d: any) => ({ ref: d.ref, id: d.id, ...(d.data() || {}) }))
        .filter((x: any) => x.id !== appointmentId && ['confirmed', 'deposit_pending'].includes(String(x.status || '').toLowerCase()) && Math.abs(toMs(x.startTime) - day) < 12 * 3600000);
      for (const m of mates) { const r = await arriveOne(db, tenantId, m.ref, m, origin, fallback); party.push({ firstName: firstName(m.clientName), ...r }); }
    } catch { /* the main check-in stands */ }
  }

  let staffFirstName = '';
  let serviceName = '';
  try {
    if (a.staffId) {
      const sSnap = await db.doc(`tenants/${tenantId}/staff/${a.staffId}`).get();
      staffFirstName = firstName((sSnap.data() as any)?.name);
    }
    const svcId = str(a.serviceId, 120) || str((a.serviceIds || [])[0], 120);
    if (svcId) {
      const vSnap = await db.doc(`tenants/${tenantId}/services/${svcId}`).get();
      serviceName = str((vSnap.data() as any)?.name, 80);
    }
  } catch { /* names are decoration — the check-in already landed */ }

  return NextResponse.json({
    ok: true,
    formsDue, formsSent, seeDesk, party, ...(formsOnScreen ? { formsOnScreen: true } : {}),
    checkedIn: true,
    alreadyArrived: already,
    firstName: firstName(found?.data?.name || a.clientName),
    startTime: a.startTime ? new Date(toMs(a.startTime)).toISOString() : null,
    staffFirstName,
    serviceName,
  });
}

// ─── booth-arrived — the renter who booked a chair ───────────────────────────
//
// This announces the renter to the front desk. It deliberately does NOT start
// their session.
//
// A booth check-in starts a billable clock and can trigger settlement, overage
// and credit. /api/portal/renter gates that behind proof of contact control (a
// 6-digit code) for exactly that reason, and this endpoint answers to a bare
// phone number with no proof of anything. Starting a paid clock from here would
// be the one place in this whole system where an unverified tap costs somebody
// money, so it does not. The renter gets a clear "you're checked in with the
// desk" and a human closes the loop.
//
// The proper fix is a device credential — a kioskToken provisioned once on the
// front-of-house tablet, which /api/portal/renter accepts in place of a session
// for check-in and check-out only. Physical presence at the studio's own iPad IS
// the second factor. That is a change to the renter route, not this one.

async function handleBoothArrived(db: any, tenantId: string, body: any) {
  const phone = str(body?.phone, 40).trim();
  const reservationId = str(body?.reservationId, 120).trim();
  if (!phone || !reservationId) {
    return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 200 });
  }
  if (!(await rateLimit(db, tenantId, 'walkInLookupRate', 60))) {
    return NextResponse.json({ ok: false, error: 'Too many attempts. Please try again shortly.' }, { status: 429 });
  }

  // Resolved from the phone number again, not from the id the kiosk sent back.
  const booth = await findBoothToday(db, tenantId, phone);
  if (!booth || booth.reservation.reservationId !== reservationId) {
    return NextResponse.json({ ok: false, error: pleaseSee(await seeWho(db, tenantId)) }, { status: 200 });
  }

  const r = booth.reservation;
  const slot = r.slotLabel || [r.startTime, r.endTime].filter(Boolean).join('-') || 'today';
  try {
    const ref = db.collection(`tenants/${tenantId}/notifications`).doc();
    await ref.set({
      id: ref.id,
      userId: null, // owners/admins inbox, same as the renter-code relay
      read: false,
      createdAt: new Date().toISOString(),
      type: 'renter_arrived',
      link: 'inbox',
      message: `${booth.firstName || 'A renter'} has arrived at the kiosk for ${r.boothName} (${slot}). Please start their session when you are ready.`,
    });
  } catch {
    return NextResponse.json({ ok: false, error: pleaseSee(await seeWho(db, tenantId)) }, { status: 200 });
  }

  return NextResponse.json({ ok: true, announced: true, firstName: booth.firstName, reservation: r });
}

// ─── options — "wait for Maya, or take the next person free?" ────────────────

/** Why this service can't be joined as a walk-in right now, or '' when it can (lib/service-window). */
async function walkInWindow(service: any, tenant: any, minutes: number): Promise<string> {
  const { readOffered, offeredAtWall } = await import('@/lib/service-window');
  const { tenantTimeZone, wallDate } = await import('@/lib/tenant-time');
  const o = readOffered(service);
  if (!o) return '';
  const r = offeredAtWall(o, wallDate(new Date(), tenantTimeZone(tenant)), minutes);
  return r.ok ? '' : `${String(service.name || 'That service')} isn’t offered right now. ${r.why} Pick another service, or come back then.`;
}

async function handleOptions(db: any, tenantId: string, body: any, tenant: any) {
  const serviceId = str(body?.serviceId, 120);
  const phone = str(body?.phone, 40).trim();
  const email = str(body?.email, 160).trim();
  if (!serviceId) return NextResponse.json({ ok: false, error: 'Please pick a service.' }, { status: 400 });

  const svcSnap = await db.doc(`tenants/${tenantId}/services/${serviceId}`).get();
  if (!svcSnap.exists) return NextResponse.json({ ok: false, error: 'That service is no longer offered.' }, { status: 404 });
  const service = { id: svcSnap.id, ...((svcSnap.data() as any) || {}) };
  if (service.isActive === false || service.walkInEnabled === false) {
    return NextResponse.json({ ok: false, error: 'That service is not available for walk-ins.' }, { status: 409 });
  }
  const svcMins = Number(service.duration) > 0 ? Number(service.duration) : 30;
  // When the service is offered (lib/service-window): a walk-in starts now, so now has to be inside its window.
  const notNow = await walkInWindow(service, tenant, svcMins);
  if (notNow) return NextResponse.json({ ok: false, error: notNow }, { status: 409 });

  const { staff, rows, providers, queue, working, nowMs } = await readFloor(db, tenantId, service);

  const busyIds = busySet(rows, nowMs);
  const nextFree = rotate(providers, rows, busyIds, await todayTurns(db, tenantId, tenant))[0] || null;

  const found = (phone || email) ? await findClient(db, tenantId, phone, email) : null;
  const reqs = await readRequirements(db, tenantId, service, found?.id || '', found?.data || null);

  // ── The same two-way split `join` makes, made one step EARLIER ──────────────
  //
  // This is why kiosk walk-ins were still landing on the waitlist. `join` was
  // fixed to tell "genuinely nobody on the floor" apart from "a skills /
  // certification / roster gate excluded everybody", and to QUEUE the second kind
  // of guest as needsFrontDesk. But the kiosk asks `options` first, and `options`
  // only ever reported `providers` — so an empty list here sent the guest to the
  // waitlist before `join` ever got the chance to do the right thing.
  //
  // `floorCount` is how many people are on the floor for walk-ins at all,
  // regardless of whether they clear this service's gates. `needsFrontDesk` means
  // exactly what it means in `join`: the studio is open and staffed, this guest
  // belongs in the queue, and a human at the desk picks who takes them.
  const floorForWalkIns = (staff || []).filter(
    (s: any) => s && s.isActive !== false && s.acceptingWalkIns !== false,
  );
  const floorCount = floorForWalkIns.length;
  const needsFrontDesk = providers.length === 0 && floorCount > 0;

  return NextResponse.json({
    ok: true,
    // `open` stays "can we seat this guest for this service", so nothing already
    // reading it changes meaning. The kiosk decides what to do using
    // canQueue / needsFrontDesk below.
    open: providers.length > 0,
    // Can this guest join the walk-in queue at all? True whenever anybody is on
    // the floor for walk-ins — the ONLY honest reason to fall back to a waitlist
    // is that nobody is.
    canQueue: providers.length > 0 || floorCount > 0,
    needsFrontDesk,
    floorCount,
    queueLength: queue.length,
    serviceName: str(service.name, 80),
    durationMin: svcMins,
    // "Next available" — the option that always exists when anyone is on the
    // floor, and the one the kiosk should present first because it is fastest.
    nextAvailable: {
      // When a gate excluded every provider but people ARE on the floor, the wait
      // is still a real number — estimate it against the floor rather than
      // returning a flat 0, which would read as "no wait at all" next to a screen
      // that also says the desk has to match you.
      estWaitMin: nextFree ? 0 : estimateWait(queue, working.length, providers.length > 0 ? providers.length : floorCount, svcMins),
      providerFirstName: nextFree ? firstName(nextFree.name) : '',
      readyNow: !!nextFree,
    },
    // Every provider who COULD do this service, with their own honest wait, so
    // "wait for Maya (about 40 minutes)" is a real number and not a guess.
    providers: providers.map((p: any) => ({
      id: String(p.id),
      name: str(p.name, 80),
      firstName: firstName(p.name),
      avatarUrl: str(p.avatarUrl, 400),
      title: str(p.title || p.jobTitle, 60),
      readyNow: !busyIds.has(String(p.id)),
      estWaitMin: busyIds.has(String(p.id)) ? providerWait(String(p.id), rows, nowMs, svcMins) : 0,
    })).sort((a: any, b: any) => a.estWaitMin - b.estWaitMin || a.firstName.localeCompare(b.firstName)),
    // What this guest still owes before they can sit down.
    consent: {
      formIds: reqs.outstandingIds,
      forms: reqs.forms,
      patchTestRequired: reqs.patchTestRequired,
      patchTestOnFile: reqs.patchTestOnFile,
    },
    recognized: !!found,
    firstName: found ? firstName(found.data?.name) : '',
  });
}

/** Anyone whose turn is being spent right now. Stale rows are already gone by
 *  the time these `rows` reach here (readFloor drops them), but the nowMs guard
 *  is kept so this is safe to call on an unfiltered list too. */
function busySet(rows: any[], nowMs: number): Set<string> {
  return new Set(
    rows.filter((r: any) => (isWorking(r.status) && !isStale(r, nowMs)) || String(r.status) === 'notified')
      .map((r: any) => String(r.staffId || '')).filter(Boolean),
  );
}

/**
 * Turn rotation — longest since their last walk-in goes first.
 *
 * The staff board sorts turn order on staff.lastWalkInCompletedAt — and until
 * v2 nothing in the app had ever WRITTEN that field. Start Service sets the
 * provider's status to busy and stamps lastWalkInStartedAt; no code path
 * stamped ...CompletedAt. So the sort key was undefined for every provider,
 * every comparison was 0, and "fairness rotation" quietly degenerated into
 * "whoever Firestore happens to return first" — the same person all day.
 *
 * v2's complete action now writes that field, but a studio that has been
 * running for months has no history in it, so the fallback stays: when the
 * field is absent, use when each provider was last GIVEN a walk-in, which is
 * derivable from the queue rows this route already has in hand. Whoever has
 * gone longest without one goes next, and a provider who has never had one (0)
 * sorts to the front. Whichever of the two timestamps is later wins, since
 * that's the more recent truth.
 *
 * REQUESTED WALK-INS ARE EXCLUDED from the fallback. If a guest specifically
 * asks for Maya, that visit is not the house handing Maya a turn — it's a
 * client Maya brought in. Counting it would mean every guest who asks for her
 * by name pushes her further down the rotation, which punishes the provider
 * people actually ask for. The complete action skips the stamp for the same
 * reason.
 */
type TodayTurns = { standing: TurnStanding; working: string[] } | null;
function rotate(providers: any[], rows: any[], busyIds: Set<string>, turns: TodayTurns = null): any[] {
  // The one rule (lib/walkin-line), the same the desk and the staff app sort by: by turns when they're on (the same
  // ranks those screens read, and only people working now, as the desk offers), else longest since their last
  // walk-in, then the id.
  const ranks = turns ? ranksOf(turns.standing, turns.working) : null;
  const on = turns ? new Set(turns.working) : null;
  return providers.filter((p: any) => !busyIds.has(String(p.id)) && (!on || on.has(String(p.id)))).sort(nextOrder({ ranks, rows }));
}

/** Today's turns where the business is (the standing and who's working), or null when turns are off (lib/turns-server). */
const todayTurns = async (db: any, tenantId: string, tenant: any): Promise<TodayTurns> => {
  const l = await turnLine(db, tenantId, tenant, ymdIn(new Date(), zoneOf(tenant))); return l ? { standing: l.standing, working: l.working } : null;
};

// ── Capacity helpers ─────────────────────────────────────────────────────────
// The close time and room left in the line: lib/walkin-capacity (closingMs, remainingCapacity, fmtCloseTime).

// ─── join — taking a place in line ─────────────────────────────────────────────

async function handleJoin(db: any, tenantId: string, tenant: any, body: any, base: string) {
  const name = str(body?.name, 80).trim();
  const phone = str(body?.phone, 40).trim();
  const email = str(body?.email, 160).trim();
  const serviceId = str(body?.serviceId, 120);
  const note = str(body?.note, 300).trim();
  // What the guest TAPPED on the party stepper. It is not the same thing as
  // how many people we end up with rows for — see the party block below.
  const groupSaid = Math.min(MAX_GROUP, Math.max(1, Math.round(Number(body?.groupSize) || 1)));
  const preferredStaffId = str(body?.preferredStaffId, 120);
  const waitForPreferred = body?.waitForPreferred === true;
  const acknowledgePatchTest = body?.acknowledgePatchTest === true;

  if (!name) return NextResponse.json({ ok: false, error: 'Please tell us your name.' }, { status: 400 });
  if (!serviceId) return NextResponse.json({ ok: false, error: 'Please pick a service.' }, { status: 400 });
  // Without a number there is no way to call them back from the lobby, and
  // no way to text them if they step out for coffee.
  if (!phone && !isEmail(email)) {
    return NextResponse.json({ ok: false, error: 'Please leave a phone number so we can call you when it is your turn.' }, { status: 400 });
  }

  const svcSnap = await db.doc(`tenants/${tenantId}/services/${serviceId}`).get();
  if (!svcSnap.exists) return NextResponse.json({ ok: false, error: 'That service is no longer offered.' }, { status: 404 });
  const service = { id: svcSnap.id, ...((svcSnap.data() as any) || {}) };
  if (service.isActive === false || service.walkInEnabled === false) {
    return NextResponse.json({ ok: false, error: 'That service is not available for walk-ins.' }, { status: 409 });
  }
  let svcMins = Number(service.duration) > 0 ? Number(service.duration) : 30;
  // When the service is offered (lib/service-window): a walk-in starts now, so now has to be inside its window.
  const notNow = await walkInWindow(service, tenant, svcMins);
  if (notNow) return NextResponse.json({ ok: false, error: notNow }, { status: 409 });
  // Their add-ons (lib/walkin-party): the ones that go with the service, as booking offers them, with their time.
  const leadAddOns = await addOnsAt(db, tenantId, service, body?.addOnIds);
  svcMins = seatMinutes(service, leadAddOns);

  // `staff` is destructured here (it was not before) because the zero-provider
  // branch below has to tell "the studio has nobody for walk-ins" apart from
  // "a skills or roster gate excluded everybody", and only the raw roster can
  // answer that.
  const { staff, rows, stale, providers, queue, working, nowMs, atWork } = await readFloor(db, tenantId, service);
  const nowIso = new Date(nowMs).toISOString();

  // Housekeeping before anything else so a chair abandoned this morning is
  // available to the person standing here now.
  await healStale(db, tenantId, stale, nowIso);

  // ── Zero eligible providers: the bug that sent walk-ins to the waitlist ──
  //
  // eligibleProviders() applies FOUR filters, and any one of them can quietly
  // return an empty list:
  //     isActive === false
  //     acceptingWalkIns === false
  //     the service's requiredSkills vs the tech's skillSet
  //     the service's certifiedStaffIds
  //     a published shift roster for today (rosters exist -> must be on one)
  //
  // The last three are DATA-COMPLETENESS gates, not "the studio is closed"
  // gates. A service saved with a required skill nobody's profile lists, or
  // one rostered shift that accidentally excludes everybody else, made this
  // return "Nobody is taking walk-ins" — and the kiosk's only remaining offer
  // was the waitlist. So a guest standing in the lobby of an open studio with
  // three techs on the floor got "we'll call you sometime". That is the
  // opposite of a walk-in queue.
  //
  // So: separate the two situations.
  //   • Genuinely nobody on the floor for walk-ins -> the waitlist IS the
  //     honest answer, and the kiosk offers it.
  //   • Somebody is here, but a skills / certification / roster gate excluded
  //     them all -> the guest JOINS THE QUEUE, unassigned, flagged
  //     needsFrontDesk. A person decides. A silent filter does not get to turn
  //     a paying customer away.
  const floorForWalkIns = (staff || []).filter(
    (s: any) => s && s.isActive !== false && s.acceptingWalkIns !== false,
  );
  if (providers.length === 0 && floorForWalkIns.length === 0) {
    return NextResponse.json({
      ok: false, full: true,
      error: 'Nobody is taking walk-ins at the moment.',
      queueLength: queue.length,
    }, { status: 200 });
  }
  // Somebody IS on the floor — a gate, not the studio, produced the zero.
  const needsFrontDesk = providers.length === 0;

  // ── Capacity gate ────────────────────────────────────────────────────────
  const avgMinForCap = Number(service?.duration) > 0 ? Number(service.duration) : 30;
  const capNow = remainingCapacity(tenant, queue, working, providers, avgMinForCap, nowMs);
  const minsLeftJ = closingMs(tenant, nowMs) ? (((closingMs(tenant, nowMs) as number) - nowMs) / 60000) : Infinity;
  const hardMin = Number(tenant?.hardCloseMinutes) > 0 ? Number(tenant.hardCloseMinutes) : 30;
  const softMin = Number(tenant?.softCloseMinutes) > 0 ? Number(tenant.softCloseMinutes) : 60;
  const closeLabel = fmtCloseTime(tenant, nowMs);
  if (isFinite(minsLeftJ) && minsLeftJ <= hardMin) {
    return NextResponse.json({ ok: false, closed: true, capacityReason: 'hard_close',
      error: closeLabel ? `We’re not accepting new walk-ins — we close at ${closeLabel} and need the time for guests already in chairs.` : `We’re wrapping up for the day.`,
      nextDayBookingPrompt: true });
  }
  if (isFinite(capNow) && capNow <= 0) {
    return NextResponse.json({ ok: false, closed: false, capacityReason: 'full',
      error: closeLabel ? `We’re at capacity for today — the queue is full until ${closeLabel}.` : `The queue is full right now.`,
      waitlistPrompt: true });
  }
  const capacityWarning = (isFinite(minsLeftJ) && minsLeftJ <= softMin && capNow <= 2)
    ? (closeLabel ? `We close at ${closeLabel} — it’s tight but we can take you.` : `We’re near capacity for the day.`) : null;

  // Two taps on a kiosk, or the same person coming back ten minutes later to
  // check, must not become two people in line. Matched on phone digits, then
  // email — the same pair /api/waitlist dedupes on.
  const wantPhone = digits(phone);
  const wantEmail = email.toLowerCase();
  const dupe = rows
    .filter((r: any) => isOpenRow(r.status) || isWorking(r.status))
    .find((r: any) => {
      if (wantPhone && digits(r.phone || r.clientPhone) === wantPhone) return true;
      if (wantEmail && str(r.email || r.clientEmail, 160).trim().toLowerCase() === wantEmail) return true;
      return false;
    });
  if (dupe) {
    const at = queue.findIndex((q: any) => String(q.id) === String(dupe.id));
    const ahead = at >= 0 ? queue.slice(0, at) : queue.filter((q: any) => toMs(q.checkInTime) < toMs(dupe.checkInTime));
    return NextResponse.json({
      ok: true, alreadyInLine: true,
      walkInId: String(dupe.id),
      position: ahead.length + 1,
      staffName: str(dupe.staffName, 80),
      estWaitMin: estimateWait(ahead, working.length, providers.length, svcMins),
      queueLength: queue.length,
      // Returned so a guest who taps twice can still print (or reprint) their
      // ticket and open their waiting screen rather than hitting a dead end.
      checkInToken: str(dupe.checkInToken, 40),
      shortCode: str(dupe.shortCode, 20),
      serviceName: str(dupe.serviceName, 80),
    });
  }

  // ── Requirements, checked BEFORE a spot is granted ────────────────────────
  // Consent used to be collected after the guest was already assigned, which
  // meant somebody who couldn't finish a waiver was holding a chair while they
  // worked it out. Checking here costs them a moment at the kiosk instead.
  const existing = await findClient(db, tenantId, phone, email);
  const reqs = await readRequirements(db, tenantId, service, existing?.id || '', existing?.data || null);

  const submitted: any[] = Array.isArray(body?.signedForms) ? body.signedForms.slice(0, 20) : [];
  const submittedIds = new Set(
    submitted.map((f: any) => str(f?.formId, 120)).filter(Boolean),
  );
  const stillOutstanding = reqs.outstandingIds.filter(fid => !submittedIds.has(fid));

  if (stillOutstanding.length) {
    return NextResponse.json({
      ok: false,
      consentRequired: true,
      error: 'Please finish the consent form for this service.',
      forms: reqs.forms.filter(f => stillOutstanding.includes(f.id)),
    }, { status: 200 });
  }

  // Patch test. Deliberately NOT a hard wall. A patch test has to happen a day
  // or two BEFORE the service, so a guest arriving without one genuinely can't
  // have this done today — but the studio may well have one on paper, or on a
  // previous system, and a kiosk that flatly refuses would send a real customer
  // out the door over a record-keeping gap. So: tell them, let a human wave it
  // through, and mark the row loudly so the provider sees it before they start.
  if (reqs.patchTestRequired && !reqs.patchTestOnFile && !acknowledgePatchTest) {
    return NextResponse.json({
      ok: false,
      patchTestRequired: true,
      error: `This service needs a patch test at least 24 hours beforehand. Please check with ${await seeWho(db, tenantId, tenant)}.`,
      validityMonths: PATCH_TEST_VALIDITY_MONTHS,
    }, { status: 200 });
  }
  const patchTestWarning = reqs.patchTestRequired && !reqs.patchTestOnFile;

  // ── The rest of the party ────────────────────────────────────────────────
  //
  // Until now `groupSize` was decorative. A party of four became ONE row: one
  // provider, one ticket, one name. The board showed "Group · 4" and three of
  // those four people existed nowhere in the system — no client record, no
  // consent trail, no ticket of their own, and nobody's calendar showed them,
  // so online booking went on offering the chairs they were about to sit in.
  //
  // From here every guest is their own row, sharing a `groupId` so the floor
  // can still see them as one party. `body.guests` carries the EXTRA guests
  // only — the person holding the tablet is seat 1 and is described by the
  // fields above.
  //
  // A guest is dropped rather than duplicated when they already have a place in
  // line, or when they repeat somebody else in the same party. A blank name is a
  // slot the guest tapped past on the stepper, not a person.
  const rawGuests: any[] = Array.isArray(body?.guests) ? body.guests.slice(0, MAX_GROUP - 1) : [];
  const takenKeys = new Set<string>();
  if (wantPhone) takenKeys.add(`p:${wantPhone}`);
  if (wantEmail) takenKeys.add(`e:${wantEmail}`);
  takenKeys.add(`n:${name.toLowerCase()}`);
  const openRows = rows.filter((r: any) => isOpenRow(r.status) || isWorking(r.status));

  const party: {
    name: string; phone: string; email: string;
    service: any; svcMins: number; ownService: boolean; reqs: any;
    addOns: any[]; preferredStaffId: string; waitForPreferred: boolean; sameGuest: boolean;
  }[] = [];

  for (const g of rawGuests) {
    if (party.length >= MAX_GROUP - 1) break;
    // Two services at the same time for the person holding the tablet (WK-04): a second place in line for them, with
    // its own service and provider. One at most, and never mistaken for someone already in the party.
    const sameGuest = g?.sameGuest === true && !party.some((x) => x.sameGuest);
    const gName = sameGuest ? name : str(g?.name, 80).trim();
    if (!gName) continue;
    if (sameGuest) {
      const sSvcId = str(g?.serviceId, 120);
      const sSnap = sSvcId && sSvcId !== service.id ? await db.doc(`tenants/${tenantId}/services/${sSvcId}`).get().catch(() => null) : null;
      const sData: any = sSnap?.exists ? { id: sSnap.id, ...((sSnap.data() as any) || {}) } : null;
      if (!sData || sData.isActive === false || sData.walkInEnabled === false || isAddOn(sData)) continue;
      const sAddOns = await addOnsAt(db, tenantId, sData, g?.addOnIds);
      party.push({ name, phone: '', email: '', service: sData, svcMins: seatMinutes(sData, sAddOns), ownService: true,
        reqs: await readRequirements(db, tenantId, sData, existing?.id || '', existing?.data || null), addOns: sAddOns,
        preferredStaffId: str(g?.preferredStaffId, 120), waitForPreferred: g?.waitForPreferred === true, sameGuest: true });
      continue;
    }
    const gPhone = str(g?.phone, 40).trim();
    const gEmailRaw = str(g?.email, 160).trim();
    const gEmail = isEmail(gEmailRaw) ? gEmailRaw : '';
    const gDigits = digits(gPhone);
    const gMail = gEmail.toLowerCase();

    // Contact details identify a person; a bare first name does not. Two
    // sisters both called in as "Ana" are two chairs, so the name key is only
    // used to dedupe when there is nothing better to go on.
    const keys = (gDigits || gMail)
      ? [...(gDigits ? [`p:${gDigits}`] : []), ...(gMail ? [`e:${gMail}`] : [])]
      : [`n:${gName.toLowerCase()}`];
    if (keys.some(k => takenKeys.has(k))) continue;
    const alreadyHere = openRows.find((r: any) => {
      if (gDigits && digits(r.phone || r.clientPhone) === gDigits) return true;
      if (gMail && str(r.email || r.clientEmail, 160).trim().toLowerCase() === gMail) return true;
      return false;
    });
    if (alreadyHere) continue;
    keys.forEach(k => takenKeys.add(k));

    // A guest may want something different from whoever is holding the tablet.
    // Only the LEAD's service was measured against every tech's skills,
    // certifications and today's roster, so a different service means that seat
    // joins unassigned and flagged for the front desk. A person matches them
    // instead of the rotation guessing.
    const gSvcId = str(g?.serviceId, 120);
    let gService = service;
    let ownService = false;
    if (gSvcId && gSvcId !== service.id) {
      try {
        const gSnap = await db.doc(`tenants/${tenantId}/services/${gSvcId}`).get();
        const gData: any = gSnap.exists ? { id: gSnap.id, ...((gSnap.data() as any) || {}) } : null;
        if (gData && gData.isActive !== false && gData.walkInEnabled !== false) {
          gService = gData;
          ownService = true;
        }
      } catch {
        // An unreadable service is not a reason to turn somebody away. They
        // join on the party's service and the front desk sorts it out.
      }
    }

    // Consent, on their own terms. The signature taken at the kiosk covers the
    // LEAD and nobody else — a waiver signed by someone else's finger is not a
    // waiver. So each guest's outstanding forms go onto their OWN check-in link,
    // which the portal already knows how to present, and they sign from their
    // own phone while they wait. Deferred, not skipped: the row carries
    // consentPending so the provider sees it before they start.
    const gExisting = await findClient(db, tenantId, gPhone, gEmail);
    const gReqs = await readRequirements(db, tenantId, gService, gExisting?.id || '', gExisting?.data || null);

    const gAddOns = await addOnsAt(db, tenantId, gService, g?.addOnIds);
    party.push({
      name: gName,
      phone: gPhone,
      email: gEmail,
      service: gService,
      svcMins: seatMinutes(gService, gAddOns),
      ownService,
      reqs: gReqs,
      // Their own add-ons and their own choice of provider (or anyone), as the person holding the tablet has.
      addOns: gAddOns,
      preferredStaffId: str(g?.preferredStaffId, 120),
      waitForPreferred: g?.waitForPreferred === true,
      sameGuest: false,
    });
  }

  // (A second service at the same time is the same person, so it doesn't make the party bigger.)
  const partySize = 1 + party.filter((g) => !g.sameGuest).length;
  // What every row records. The stepper number wins when it is LARGER than the
  // names we were given — "party of 4" with two names typed in still says 4 on
  // the board, because the other two are standing right there — and it is never
  // allowed to be smaller than the rows we actually created.
  const groupSize = Math.min(MAX_GROUP, Math.max(groupSaid, partySize));
  // Null for a single guest, so nothing that reads it has to special-case a
  // party of one.
  const groupId = party.length ? `grp-${nanoid(10)}` : null;

  // ── Who takes them ───────────────────────────────────────────────────────
  const busyIds = busySet(rows, nowMs);
  const turnsToday = await todayTurns(db, tenantId, tenant);
  const free = rotate(providers, rows, busyIds, turnsToday);

  // A requested provider who has since gone off shift, switched their own
  // accepting toggle off, or turned out not to be certified for this service
  // is not a provider we can honour. Say so rather than silently reassigning.
  const requested = preferredStaffId
    ? (providers.find((p: any) => String(p.id) === preferredStaffId) || null)
    : null;
  const preferredUnavailable = !!preferredStaffId && !requested;

  let assigned: any = null;
  let isRequested = false;
  let waitingForRequested = false;

  if (requested) {
    isRequested = true;
    if (!busyIds.has(String(requested.id))) {
      // They asked for Maya and Maya is free. Easy.
      assigned = requested;
    } else if (waitForPreferred) {
      // They asked for Maya, Maya is busy, and they said they'd wait. The row
      // carries Maya's id while sitting in `waiting` — that puts it in her
      // "my queue" on the board and shows "→ Maya" to everyone else, so the
      // front desk can see who this guest is holding out for. Whoever actually
      // taps Start Service is who gets stamped, so this is a signal, not a lock.
      waitingForRequested = true;
      assigned = null;
    } else {
      // They asked for Maya, Maya is busy, and they chose not to wait.
      isRequested = false;
      assigned = free[0] || null;
    }
  } else {
    // If everyone qualified is mid-service, the guest still joins the line —
    // unassigned, status `waiting`. The board shows them; the next provider to
    // finish picks them up. Handing a name to someone who is elbow-deep in a
    // colour service would just make the board lie.
    assigned = free[0] || null;
  }

  const holder = assigned || (waitingForRequested ? requested : null);
  const position = queue.length + 1;
  // When a gate produced zero providers, estimateWait's divisor would be 0 and
  // it returns 0 — which reads to the guest as "no wait at all" at the exact
  // moment nobody is even assigned to her. Divide by who is actually on the
  // floor instead, so the number is a real estimate rather than a lie.
  const waitDivisor = providers.length > 0 ? providers.length : floorForWalkIns.length;
  const estWaitMin = assigned
    ? 0
    : waitingForRequested
      ? providerWait(String(requested.id), rows, nowMs, svcMins)
      : estimateWait(queue, working.length, waitDivisor, svcMins);

  // ── The token ────────────────────────────────────────────────────────────
  // Same shape and same generators as api/appointments/book, because the same
  // three consumers read it: the ticket printer's QR, /api/guest-lounge's
  // resolveToken, and the check-in portal.
  const token = nanoid(16);
  const shortCode = generateShortCode();

  const walkInRef = db.collection(`tenants/${tenantId}/walkIns`).doc();

  const signedForms = submitted
    .filter((f: any) => reqs.requiredIds.includes(str(f?.formId, 120)))
    .map((f: any) => ({
      formId: str(f?.formId, 120),
      formTitle: str(f?.formTitle, 160),
      formData: (f?.formData && typeof f.formData === 'object') ? f.formData : {},
      signedAt: nowIso,
      ...(str(f?.guardianName, 80) ? {
        guardianName: str(f?.guardianName, 80),
        guardianRelationship: str(f?.guardianRelationship, 80),
        guardianSignedAt: nowIso,
      } : {}),
    }));

  // ── One seat per guest ───────────────────────────────────────────────────
  //
  // Distribution rides on the SAME rotation the lead used. `free` is already
  // sorted longest-since-their-last-walk-in, so handing each guest the next
  // provider off the front of that list IS the even spread she asked for — not
  // four people stacked onto one tech while the others stand idle. One guest per
  // provider. When the party is bigger than the free floor the remainder join
  // unassigned, in order, and the next tech to finish picks them up.
  const takenStaff = new Set<string>();
  if (holder) takenStaff.add(String(holder.id));
  const pool = free.filter((p: any) => !takenStaff.has(String(p.id)));

  type Seat = {
    index: number; isLead: boolean;
    name: string; phone: string; email: string;
    service: any; svcMins: number;
    holder: any; assigned: boolean;
    isRequested: boolean; waitingForRequested: boolean; needsFrontDesk: boolean;
    position: number; estWaitMin: number;
    token: string; shortCode: string; ref: any;
    signedForms: any[]; patchTestWarning: boolean; reqs: any; consentPending: boolean;
    addOns: any[]; requested: any | null; sameGuest: boolean;
  };

  const seats: Seat[] = [{
    index: 1, isLead: true,
    name, phone, email,
    service, svcMins,
    holder, assigned: !!assigned,
    isRequested, waitingForRequested, needsFrontDesk,
    position, estWaitMin,
    token, shortCode, ref: walkInRef,
    signedForms, patchTestWarning, reqs, consentPending: false,
    addOns: leadAddOns, requested: requested || null, sameGuest: false,
  }];

  // The wait quoted to the people behind the lead has to include the party
  // itself. Without this, guest four is told the same number as guest one and
  // three of them were quoted something that was never true.
  //
  // A seat that DID get a provider counts too, just differently. That guest is
  // not standing in the line ahead of anybody, but she has taken a chair, and
  // the chair is the thing the people behind her are actually waiting for.
  // Counting only the unassigned seats is how guest two of a party of three,
  // with one tech on the floor, was quoted "we can take you now" at the exact
  // moment that tech sat down with guest one.
  const pseudoAhead: any[] = [];
  let pseudoWorking = 0;
  if (assigned) pseudoWorking += 1;
  else pseudoAhead.push({ estimatedDuration: svcMins });

  party.forEach((g, i) => {
    // Who takes this guest (WK-02): their own choice of provider when they made one, else the next free person in the
    // rotation, from the people who can do THEIR service (lib/walkin-line eligibility) when it differs from the lead's.
    // Only a service nobody here can do goes to the front desk to match.
    const gQualified = g.ownService ? eligibleProviders(staff, atWork, g.service) : providers;
    const gFree = (g.ownService ? rotate(gQualified, rows, busyIds, turnsToday) : pool).filter((p: any) => !takenStaff.has(String(p.id)));
    const gNeedsDesk = needsFrontDesk || (g.ownService && !gQualified.length);
    const want = g.preferredStaffId ? gQualified.find((p: any) => String(p.id) === g.preferredStaffId) || null : null;
    let seatHolder: any = null; let gRequested = false; let gWaiting = false;
    if (!gNeedsDesk) {
      if (want && !busyIds.has(String(want.id)) && !takenStaff.has(String(want.id))) { seatHolder = want; gRequested = true; }
      else if (want && g.waitForPreferred) { gRequested = true; gWaiting = true; }
      else seatHolder = gFree[0] || null;
    }
    if (seatHolder) { takenStaff.add(String(seatHolder.id)); const at = pool.findIndex((p: any) => String(p.id) === String(seatHolder.id)); if (at >= 0) pool.splice(at, 1); }
    const seatWait = seatHolder
      ? 0
      : gWaiting && want ? providerWait(String(want.id), rows, nowMs, g.svcMins)   // (waiting for the person they asked for: that person's wait)
      : estimateWait([...queue, ...pseudoAhead], working.length + pseudoWorking, waitDivisor, g.svcMins);
    if (seatHolder) pseudoWorking += 1;
    else pseudoAhead.push({ estimatedDuration: g.svcMins });
    seats.push({
      index: i + 2, isLead: false,
      name: g.name, phone: g.phone, email: g.email,
      service: g.service, svcMins: g.svcMins,
      holder: seatHolder || (gWaiting ? want : null), assigned: !!seatHolder,
      isRequested: gRequested, waitingForRequested: gWaiting,
      // Only a service nobody on the floor can do needs the desk to match. Running out of free people is NOT this:
      // that guest simply waits, exactly as an unassigned lead does.
      needsFrontDesk: gNeedsDesk,
      addOns: g.addOns, requested: want, sameGuest: g.sameGuest,
      position: queue.length + 1 + (i + 1),
      estWaitMin: seatWait,
      token: nanoid(16),
      shortCode: generateShortCode(),
      ref: db.collection(`tenants/${tenantId}/walkIns`).doc(),
      signedForms: [],
      patchTestWarning: g.reqs.patchTestRequired && !g.reqs.patchTestOnFile,
      reqs: g.reqs,
      consentPending: g.reqs.outstandingIds.length > 0,
    });
  });

  // Client dedupe + every queue row in ONE transaction, so two guests tapping
  // at the same instant can't mint two profiles for the same phone number, and
  // a party either lands whole or not at all.
  //
  // ALL READS FIRST, THEN ALL WRITES. That is Firestore's rule for a
  // transaction, not a style choice, and it is the reason this is shaped as two
  // passes over `seats` instead of one loop that reads and writes per guest.
  const clientIds: string[] = await db.runTransaction(async (tx: any) => {
    // ── Pass one: reads, and nothing else ────────────────────────────────
    const found: { id: string; name: string }[] = [];
    for (const seat of seats) {
      let fid = '';
      let fname = '';
      if (seat.phone) {
        const hit = studioDoc(await tx.get(db.collection(`tenants/${tenantId}/clients`).where('phone', '==', seat.phone).limit(5)));
        if (hit) { fid = hit.id; fname = str((hit.data() as any)?.name, 80); }
      }
      if (!fid && isEmail(seat.email)) {
        const hit = studioDoc(await tx.get(db.collection(`tenants/${tenantId}/clients`).where('email', '==', seat.email).limit(5)));
        if (hit) { fid = hit.id; fname = str((hit.data() as any)?.name, 80); }
      }
      found.push({ id: fid, name: fname });
    }

    // ── Pass two: writes ─────────────────────────────────────────────────
    const ids: string[] = [];
    for (let si = 0; si < seats.length; si++) {
      const seat = seats[si];
      // (Their second service at the same time is the same person: the lead's record, never a new one.)
      const twin = seat.sameGuest && !!ids[0];
      let foundId = twin ? ids[0] : found[si].id;
      const foundName = twin ? '' : found[si].name;

      if (twin) {
        // Nothing to create or update: the lead's record was just written above.
      } else if (!foundId) {
        const cRef = db.collection(`tenants/${tenantId}/clients`).doc();
        foundId = cRef.id;
        // `clients` is one of the few collections with `allow create: if true`,
        // so this shape matches what the booking route writes for a first-time
        // guest — same fields, so the client list doesn't grow two dialects.
        tx.set(cRef, {
          id: foundId,
          name: seat.name,
          email: seat.email || null,
          phone: seat.phone || null,
          status: 'active',
          lifetimeValue: 0,
          lastAppointment: nowIso,
          lastServiceId: seat.service.id,
          createdVia: 'walkin-kiosk',
          ...searchFields({ name: seat.name, email: seat.email, phone: seat.phone }),
          // A guest added by first name only, with no phone and no email. This
          // is deliberately NOT merged onto an existing record with the same
          // name: welding two different people's history — their notes, their
          // allergies, their spend — together to save one duplicate row is a
          // trade nobody would agree to if you asked them out loud. Two visible
          // stubs the front desk can merge on purpose is the better failure.
          ...(!seat.isLead && !seat.phone && !seat.email
            ? { isPartyGuestStub: true, needsContactInfo: true }
            : {}),
        });
      } else {
        // Keep the "same as last time" suggestion current for their next visit.
        // Merge, so nothing else on a long-standing client record is disturbed.
        tx.set(db.doc(`tenants/${tenantId}/clients/${foundId}`), {
          lastAppointment: nowIso,
          lastServiceId: seat.service.id,
          ...(seat.holder ? { lastStaffId: String(seat.holder.id) } : {}),
        }, { merge: true });
      }
      ids.push(foundId);

      const displayName = foundName || seat.name;
      const seatEnd = new Date(nowMs + seat.svcMins * 60 * 1000).toISOString();
      // Every seat is created in the same instant and the board sorts the queue
      // on checkInTime, so identical stamps would let a party reshuffle itself
      // on every render. One millisecond per seat is invisible to a person and
      // holds the party in the order the names were typed. The lead keeps the
      // exact shared timestamp.
      const seatIso = si === 0 ? nowIso : new Date(nowMs + si).toISOString();

    // ── The queue row ────────────────────────────────────────────────────
    // Every field here is one the existing readers already look for. The
    // board reads customerName OR clientName (both written, because
    // different surfaces reach for different ones), checkInTime for queue
    // order and wait minutes, groupSize for the "Group · 3" chip,
    // estimatedDuration for the floor's average, serviceIds for the
    // notification line, and startTime for the planner timeline.
    const row: any = {
      id: seat.ref.id,
      tenantId,
      // v4 — EVERY row is created `waiting`. Full stop.
      //
      // This used to read `seat.assigned ? 'notified' : 'waiting'`, so any
      // guest who arrived while a qualified provider happened to be free
      // was born already called. On a quiet morning that is EVERY guest,
      // which is why nothing ever appeared in the Waiting lane and the
      // board looked broken. It also overloaded `notified` with two
      // different events: `the system pre-matched a provider at join` and
      // `a human at the desk called this guest forward`. Those are not the
      // same thing and the floor cannot act on a status that means both.
      //
      // `notified` now has exactly one meaning: somebody called this guest.
      // The pre-match is not lost — it is carried on staffId and readyNow,
      // so the board can show `Maya - ready now` on a row sitting in
      // Waiting, and one tap moves her forward.
      status: 'waiting',
      // Which location they walked into: the kiosk's door or the desk's chosen location, else their provider's only one.
      locationId: str(body?.locationId, 80) || (seat.holder ? homeLocation(seat.holder) : null) || null,
      staffId: seat.holder ? String(seat.holder.id) : null,
      staffName: seat.holder ? str(seat.holder.name, 80) : null,
      notifiedAt: null,

      // v4 — TRUE means a qualified provider was free at the moment this
      // guest joined, so the desk can seat her immediately instead of
      // waiting for a turn to come round. It is a hint for the board, never
      // a status.
      readyNow: !!seat.assigned,
      // The wait they were told, and when (lib/walkin-line behindBy): 15 minutes past it, they're told once, with their
      // choices on their link. None for a guest the front desk has to match, who wasn't given a number.
      quotedWaitMin: seat.needsFrontDesk ? null : Math.max(0, Math.round(Number(seat.estWaitMin) || 0)),
      quotedAt: seat.needsFrontDesk ? null : seatIso,

      clientId: foundId,
      clientName: displayName,
      customerName: displayName,
      phone: seat.phone || null,
      email: seat.email || null,

      serviceId: seat.service.id,
      // The service and its add-ons (lib/walkin-party): every screen that times or names a walk-in reads serviceIds.
      serviceIds: [seat.service.id, ...seat.addOns.map((a: any) => String(a.id))],
      addOnIds: seat.addOns.map((a: any) => String(a.id)),
      serviceName: str(seat.service.name, 80),
      estimatedDuration: seat.svcMins,
      // Their second service at the same time (WK-04): this place belongs to the guest in that row.
      sameGuestAs: seat.sameGuest ? walkInRef.id : null,
      groupSize,

      // v3 — the party. The POS terminal's walk-in panel already READS
      // groupId; this is the first thing in the application that writes it.
      groupId,
      groupIndex: seat.index,
      groupLeadId: groupId ? walkInRef.id : null,
      isGroupLead: seat.isLead,

      // v2 — the handle everything guest-facing hangs on. Per SEAT, which is
      // what gives every guest in a party their own ticket, their own QR and
      // their own waiting screen.
      checkInToken: seat.token,
      shortCode: seat.shortCode,

      // v2 — a requested provider is recorded separately from the assigned
      // one, because the two mean different things to the rotation.
      isRequested: seat.isRequested,
      requestedStaffId: seat.isRequested && seat.requested ? String(seat.requested.id) : null,
      requestedStaffName: seat.isRequested && seat.requested ? str(seat.requested.name, 80) : null,
      waitingForRequested: seat.waitingForRequested,

      signedForms: seat.signedForms,
      patchTestWarning: seat.patchTestWarning,
      // v3 — this guest's waiver is waiting on their own phone, unsigned. The
      // provider has to see that before they start, not after.
      consentPending: seat.consentPending,

      // TRUE means: this guest is in the queue but no tech currently passes the
      // service's skill / certification / roster gate. She is NOT turned away —
      // the front desk decides. The staff board should show this loudly, because
      // nobody will be auto-assigned to her by the rotation.
      needsFrontDesk: seat.needsFrontDesk,

      checkInTime: seatIso,
      startTime: seatIso,
      serviceStartTime: null,
      completedAt: null,
      appointmentId: null,
      isEscalated: false,
      location: 'lobby',
      note: seat.isLead ? note : '',
      source: 'walkin-kiosk',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    tx.set(seat.ref, row);

    // ── The planner appointment ──────────────────────────────────────────
    // THIS IS WHAT STOPS A DOUBLE BOOKING.
    //
    // /api/appointments/book checks for conflicts by reading
    // tenants/{t}/appointments in the booking window and handing them to the
    // availability engine. It does NOT read walkIns and never has. So before
    // this write existed, a guest the kiosk seated with Maya was invisible to
    // online booking: the website went on offering Maya's 2:00, somebody took
    // it, and Maya was booked twice for the same half hour — once by a screen
    // in the lobby and once by a stranger on the internet. Nothing warned
    // anybody until 2:00.
    //
    // The id convention `apt-walkin-{walkInId}` is not arbitrary. Code all
    // over this app branches on id.startsWith('apt-walkin-') to tell a mirror
    // from a real booking, and /pos writes the SAME id when the front desk
    // assigns somebody by hand — so writing it here means the two paths
    // converge on one document instead of racing to create two.
    //
    // Only written when a provider is actually assigned. An unassigned guest
    // in `waiting` is holding nobody's calendar, and inventing an appointment
    // for her would block a tech who has not agreed to take her yet.
    // v4 — `seat.assigned`, NOT `seat.holder`. `holder` is also truthy for a
    // guest who asked for Maya, found Maya busy, and chose to wait: that
    // guest was minting a `confirmed` appointment on Maya's calendar
    // starting now, for a service nobody had agreed to start. It blocked
    // Maya against the conflict check, it drew a phantom block on the
    // planner timeline, and when the guest changed her mind and the walkIn
    // row was cancelled, this appointment was left behind — which is the
    // row that lingers on the planner with nothing to remove it.
    //
    // Scanning is unaffected: the appointmentCheckIns projection below is
    // written for EVERY seat regardless, so a printed ticket resolves from
    // the moment it leaves the printer.
    // THE VISIT TICKET (T3): every walk-in is a visit from the moment they arrive — not only once a provider is free.
    // Assigned now → the visit carries the provider (and blocks their time, as before). Queued → no provider yet, so
    // it blocks nobody's calendar; it's Waiting, with who they asked for noted. The walk-in row stays as the queue entry.
    {
      const via = String((body as any)?.source || 'kiosk').replace(/[_-]+/g, ' ');
      const tl: any[] = [{ at: nowIso, kind: 'stage', stage: 'arrived', text: `Arrived — walk-in (${via})`, by: displayName, via: 'walk-in' }];
      if (!seat.assigned) tl.push({ at: nowIso, kind: 'stage', stage: 'waiting', text: seat.waitingForRequested && seat.holder ? `Waiting for ${str(seat.holder.name, 80).split(' ')[0]}` : 'Waiting for a provider', by: 'Queue', via: 'walk-in' });
      tx.set(db.doc(`tenants/${tenantId}/appointments/apt-walkin-${seat.ref.id}`), {
        id: `apt-walkin-${seat.ref.id}`,
        tenantId,
        walkInId: seat.ref.id,
        isWalkIn: true,
        noBookedTime: true,
        source: 'walk-in',
        status: seat.assigned ? 'confirmed' : 'waiting',
        stage: seat.assigned ? 'arrived' : 'waiting',
        timeline: tl,
        checkInStatus: 'arrived',
        checkedInAt: nowIso,

        clientId: foundId,
        clientName: displayName,
        clientPhone: seat.phone || null,
        clientEmail: seat.email || null,

        serviceId: seat.service.id,
        serviceIds: [seat.service.id],
        // Their add-ons ride on the visit as a booking's do, so checkout prices them (lib/walkin-party).
        addOnIds: seat.addOns.map((a: any) => String(a.id)),
        ...(seat.sameGuest ? { sameGuestAs: walkInRef.id } : {}),
        // serviceName is written here on purpose. /pos's own mirror omits it,
        // which is why an unresolvable service showed up at the till as a
        // blank line instead of a name you could read.
        serviceName: str(seat.service.name, 80),
        staffId: seat.assigned && seat.holder ? String(seat.holder.id) : null,
        staffName: seat.assigned && seat.holder ? str(seat.holder.name, 80) : null,
        requestedStaffId: !seat.assigned && seat.waitingForRequested && seat.holder ? String(seat.holder.id) : null,
        // Turns (lib/turns): who they asked for by name, seated with them now or waiting for them. Whoever ends up with
        // the guest uses no turn only if it's that person.
        askedForStaffId: seat.isRequested && seat.holder ? String(seat.holder.id) : null,

        startTime: nowIso,
        endTime: seatEnd,
        estimatedDuration: seat.svcMins,
        groupSize,
        groupId,
        groupIndex: seat.index,

        checkInToken: seat.token,
        shortCode: seat.shortCode,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    // ── The check-in mirror ──────────────────────────────────────────────
    // Deliberately a PROJECTION, not a copy of the row above. The check-in
    // portal treats appointmentCheckIns/{token} as the appointment: it reads
    // `status` and `checkInStatus` to decide what screen to show, and its
    // guest lounge only opens when checkInStatus === 'arrived' or
    // status === 'servicing'. A walk-in is by definition standing in the
    // building, so 'arrived' is the honest value and it's what turns the
    // concierge on for them the moment they join.
    //
    // completionLinkFirstViewedAt is pre-stamped on purpose: the portal has a
    // mount effect that writes that field to
    // tenants/{t}/appointments/{appointmentData.id} the first time the link is
    // opened, and for a walk-in there IS no appointment with that id — a merge
    // write would conjure a phantom appointment into the planner. Setting it
    // here makes that effect early-return instead.
    const mirror: any = {
      id: seat.ref.id,
      tenantId,
      walkInId: seat.ref.id,
      appointmentId: null,
      isWalkIn: true,
      source: 'walkin-kiosk',

      checkInToken: seat.token,
      shortCode: seat.shortCode,

      clientId: foundId,
      clientName: displayName,
      clientPhone: seat.phone || null,
      clientEmail: seat.email || null,

      serviceId: seat.service.id,
      serviceIds: [seat.service.id],
      serviceName: str(seat.service.name, 80),
      staffId: seat.holder ? String(seat.holder.id) : null,
      staffName: seat.holder ? str(seat.holder.name, 80) : null,

      startTime: nowIso,
      endTime: seatEnd,
      estimatedDuration: seat.svcMins,
      groupSize,
      groupId,
      groupIndex: seat.index,

      status: 'confirmed',
      checkInStatus: 'arrived',
      checkedInAt: nowIso,
      completionLinkFirstViewedAt: nowIso,

      createdAt: nowIso,
      updatedAt: nowIso,
    };
    tx.set(db.doc(`tenants/${tenantId}/appointmentCheckIns/${seat.token}`), publicVisitCopy(mirror));   // no phone / email on a token-readable copy
    // resolveToken in /api/guest-lounge reads the top-level copy FIRST, and the
    // check-in portal reads it directly. Written until the legacy rule closes,
    // exactly as api/appointments/book does.
    tx.set(db.doc(`appointmentCheckIns/${seat.token}`), publicVisitCopy(mirror));

    // ── The completion record ────────────────────────────────────────────
    // Consent is already satisfied by the time we get here, so this exists for
    // two other reasons: the documents the service asks for (photo ID and the
    // like), which the guest can now finish from their phone while they wait
    // rather than at the counter; and to give the lounge and checkout the same
    // context an appointment would have. skipCardStep is true — a walk-in pays
    // at the chair, there is no deposit to authorise — which is precisely what
    // makes the portal's isCompletionPending false when nothing is owed, so
    // this never puts a gate screen in front of a guest with nothing to do.
    //
    // requiredConsentFormIds is EMPTY for the lead because the lead signed at
    // the kiosk before they were given a place. For anybody else in the party
    // it carries whatever they still owe, which is what turns their check-in
    // link into "please sign this" on their own phone.
    tx.set(db.doc(`tenants/${tenantId}/bookingCompletions/${seat.token}`), {
      token: seat.token,
      tenantId,
      appointmentId: null,
      walkInId: seat.ref.id,
      clientId: foundId,
      clientName: displayName,
      clientEmail: seat.email ? seat.email.toLowerCase() : null,
      serviceId: seat.service.id,
      serviceName: str(seat.service.name, 80),
      depositAmountCents: 0,
      requiredConsentFormIds: seat.isLead ? [] : seat.reqs.outstandingIds,
      skipCardStep: true,
      cardAlreadyOnFile: false,
      fileRequirements: seat.reqs.fileRequirements,
      appointmentStartTime: nowIso,
      source: 'walkin-kiosk',
      createdAt: nowIso,
    });
    }

    return ids;
  });
  // Seat one is the person who was standing at the kiosk. Every response field
  // that existed before a party was possible still describes them.
  const clientId: string = clientIds[0];

  // ── Persist the signatures somewhere permanent ────────────────────────────
  // Both stores, because two different screens read two different ones:
  // clients/{id}.signedForms is what QuickBookForm's "already on file" check
  // reads, clients/{id}/signedConsents is what AppointmentDetailsSheet reads.
  // The guest-facing check-in portal already tries to write both and its client
  // writes fail silently (clients is staff-only) — here they actually land,
  // which is the difference between "sign once" and "sign every single visit".
  if (signedForms.length) {
    try {
      const batch = db.batch();
      // On file for every screen, with the version of the wording they signed (lib/forms-server). (This used to write
      // dotted keys with set(), which Firestore stores as literal field names, so the kiosk's signatures never
      // counted as on file.)
      // On file for good only when the record is surely theirs: the join made it, or the desk added them. A guest the
      // kiosk matched to an existing record by phone or email signs for today only (lib/forms-server).
      const { recordSignedForms } = await import('@/lib/forms-server');
      if (!existing || body.__deskStaff === true) await recordSignedForms(db, tenantId, { clientId, appointmentId: null, source: 'walkin-kiosk', at: nowIso, batch, extra: { walkInId: walkInRef.id },
        forms: signedForms.map((f: any) => ({ formId: f.formId, formTitle: f.formTitle, formData: f.formData, guardian: f.guardianName ? { name: f.guardianName, relationship: f.guardianRelationship } : null })) });
      // The same audit record the self-service portal writes, so a signature
      // taken at the kiosk shows up in exactly the same place as one taken on
      // a phone. `create: if true` on this collection, so it is the one channel
      // that has always worked for an unauthenticated guest.
      batch.set(db.collection(`tenants/${tenantId}/completionSubmissions`).doc(), {
        token,
        tenantId,
        appointmentId: null,
        walkInId: walkInRef.id,
        clientId,
        clientName: name,
        clientEmail: email ? email.toLowerCase() : null,
        signedForms,
        fileSubmissions: [],
        policyAcceptance: {
          acceptedAt: nowIso,
          cardAuthorization: false,
          policyVersion: tenant?.depositPolicy?.version || 'v1',
          depositAmountCents: 0,
        },
        submittedAt: nowIso,
        cardAlreadyOnFile: false,
        source: 'walkin-kiosk',
      });
      await batch.commit();
    } catch {
      // The signature is on the walk-in row and in the queue either way. A
      // failure to file it permanently must not cost the guest their place.
    }
  }

  // ── Tell somebody a person is standing in the lobby ──────────────────────
  // Addressed to real user ids: the staff portal's bell reads
  // where('userId','==',me), so an unaddressed notification is invisible to
  // everyone. The assigned provider gets one; managers get one either way, so
  // an unassigned guest isn't left standing there because every provider
  // happened to be mid-service.
  const seatedCount = seats.filter(s => s.assigned).length;
  try {
    const recipients = new Set<string>();
    // Every provider who was handed one of these guests, not just the lead's.
    // A party spread across four techs where only one of them is told is a
    // party where three people sit there while their tech waits for a name.
    seats.forEach(s => { if (s.holder) recipients.add(String(s.holder.id)); });
    const mgrs = await db.collection(`tenants/${tenantId}/staff`).where('role', 'in', ['owner', 'admin', 'manager']).get();
    mgrs.docs.forEach((d: any) => recipients.add(d.id));
    // The owner's own uid off the tenant document, always.
    //
    // The query above is the ONLY thing that was feeding this, and it depends on
    // somebody's staff record carrying role 'owner' or 'admin'. If no staff doc
    // does — a real possibility on a studio set up by importing techs, or where
    // the owner never made herself a staff member — then an UNASSIGNED guest
    // produced an empty recipient set and NOBODY was told anyone had walked in.
    // The guest sits in the lobby and the only place she exists is a screen
    // nobody happens to be looking at.
    const ownerUid = str(tenant?.userId || tenant?.ownerId, 120);
    if (ownerUid) recipients.add(ownerUid);

    if (recipients.size) {
      const batch = db.batch();
      const flag = (patchTestWarning ? ' Please note: no patch test is on file. Please confirm before starting.' : '')
        // Nobody passes this service's skill/certification/roster gate, so the
        // rotation will never pick this guest up on its own. If this line does
        // not appear, she waits forever while the board looks normal.
        + (needsFrontDesk ? ' Action needed: no provider currently qualifies for this service. Please assign one manually.' : '');
      // A party is described as a party. "Walk-in: Dana joined the queue" four
      // times over reads like four unrelated people, and the front desk plans
      // for four chairs together very differently from four strangers.
      const partyTail = party.length ? ` Party of ${partySize}.` : '';
      recipients.forEach((uid: string) => {
        const nRef = db.collection(`tenants/${tenantId}/notifications`).doc();
        // Which of these guests, if any, was handed to the person reading this.
        const mySeat = seats.find(s => s.holder && uid === String(s.holder.id)) || null;
        const mine = !!mySeat;
        const askedFor = isRequested || waitingForRequested;
        const partySummary = `A party of ${partySize} has walked in: ${name} and ${party.length} more, for ${
          service.name || 'a service'}. ${seatedCount} seated, ${partySize - seatedCount} waiting.${flag}`;
        batch.set(nRef, {
          id: nRef.id,
          userId: uid,
          type: 'walk_in_assigned',
          read: false,
          createdAt: nowIso,
          link: 'today',
          message: mine
            ? (mySeat!.isLead
              ? (waitingForRequested
                ? `${name} has asked for you and is happy to wait for ${service.name || 'their service'}, about ${estWaitMin} minutes.${partyTail}${flag}`
                : `Walk-in ${askedFor ? 'requested you' : 'assigned to you'}: ${name}, ${service.name || 'service'}, ready for you now.${partyTail}${flag}`)
              : `Walk-in assigned to you: ${mySeat!.name}, ${mySeat!.service?.name || 'service'}, ready for you now. Guest ${
                mySeat!.index} of ${partySize} in ${name}'s party.${mySeat!.consentPending ? ' Please note: the consent form has not been signed yet.' : ''}${
                mySeat!.patchTestWarning ? ' Please note: no patch test is on file. Please confirm before starting.' : ''}`)
            : (party.length
              ? partySummary
              : `Walk-in: ${name} has joined the line for ${service.name || 'a service'}${holder ? `, ${askedFor ? 'and asked for' : 'and has been sent to'} ${holder.name || 'a provider'}.` : '. No provider is available yet.'}${flag}`),
        });
      });
      await batch.commit();
      await (await import('@/lib/push')).pushNow(db, tenantId);   // buzz now, not in a minute
    }
  } catch {
    // A notification that fails to send must never undo a guest's place in
    // line. They are in the queue; the board will show them regardless.
  }

  // ── Tell the GUESTS ──────────────────────────────────────────────────────
  //
  // Before this, a walk-in guest received nothing. Not a text, not an email,
  // not on joining and not when their chair came free — the only place their
  // place in line existed was a screen on the wall. So a guest who stepped out
  // for a coffee had no way of knowing anything, and the studio had no record
  // of ever having told them.
  //
  // Two messages and no more, because a queue that texts you four times is a
  // queue people mute. On joining: where you are in line, roughly how long, and
  // a link to your own live status. When it's your turn: come in.
  //
  // A guest whose seat already has a provider is being called forward right
  // now, so they get the "ready" message and their row is stamped
  // guestNotifiedAt — which is what stops the lobby board's dispatcher from
  // saying the same thing again a few seconds later.
  const studioName = str(tenant?.name || tenant?.businessName, 80);
  const see = await seeWho(db, tenantId, tenant);
  const guestSends: { seat: Seat; delivered: boolean; sentSms: boolean; sentEmail: boolean }[] = [];
  for (let si = 0; si < seats.length; si++) {
    const seat = seats[si];
    // A guest added to a party by first name alone has nowhere to be reached.
    // That is a front-desk conversation, not a failure.
    if (!seat.phone && !seat.email) {
      guestSends.push({ seat, delivered: false, sentSms: false, sentEmail: false });
      continue;
    }
    const link = base ? `${base}/check-in/${seat.token}` : '';
    const msg = seat.assigned
      ? readyMessage({
        studioName,
        guestName: seat.name,
        providerName: seat.holder ? str(seat.holder.name, 80) : '',
        link,
        see,
      })
      : queuedMessage({
        studioName,
        guestName: seat.name,
        serviceName: str(seat.service.name, 80),
        position: seat.position,
        estWaitMin: seat.estWaitMin,
        providerName: '',
        link,
        needsFrontDesk: seat.needsFrontDesk,
        see,
        holdMin: holdRulesOf(tenant).holdMin,   // (the business's hold, Settings, Check-in kiosk)
      });
    let r = { sentSms: false, sentEmail: false, delivered: false };
    try {
      r = await messageGuest(db, tenantId, {
        kind: seat.assigned ? 'ready' : 'queued',
        msg,
        phone: seat.phone,
        email: seat.email,
        clientId: clientIds[si] || '',
        clientName: seat.name,
        walkInId: seat.ref.id,
      });
    } catch {
      // A provider outage must never cost a guest their place in line.
    }
    guestSends.push({ seat, ...r });
  }

  // Stamp what happened, so the staff board can say "texted" or "not reached"
  // instead of leaving a provider to guess whether the guest knows.
  try {
    const stampable = guestSends.filter(g => g.seat.assigned || g.delivered);
    if (stampable.length) {
      const batch = db.batch();
      for (const g of stampable) {
        batch.set(g.seat.ref, {
          // Assigned seats are claimed either way — a send that failed must not
          // leave the row looking un-notified, or the board's dispatcher will
          // try the same dead number on every poll for the next hour.
          ...(g.seat.assigned ? { guestNotifiedAt: nowIso } : {}),
          ...(g.delivered ? { guestQueuedMessageAt: nowIso } : { guestNotifyFailedAt: nowIso }),
          updatedAt: nowIso,
        }, { merge: true });
      }
      await batch.commit();
    }
  } catch {
    // Bookkeeping. The guest was messaged (or wasn't) regardless, and
    // messageLog already holds the auditable copy.
  }

  const lead = guestSends[0];

  return NextResponse.json({
    ok: true,
    walkInId: walkInRef.id,
    clientId,
    position,
    queueLength: position,
    staffName: holder ? str(holder.name, 80) : '',
    staffFirstName: holder ? firstName(holder.name) : '',
    assigned: !!assigned,
    isRequested,
    waitingForRequested,
    preferredUnavailable,
    patchTestWarning,
    // What the guest was actually told, so the kiosk can print "we texted you"
    // rather than promising something that never left the building.
    messageSent: !!lead?.delivered,
    messageChannel: lead?.sentSms ? 'sms' : lead?.sentEmail ? 'email' : 'none',
    // Surfaced so the kiosk can say "you're in line — please see the front desk
    // so we can match you with the right tech" instead of pretending a provider
    // is coming. She is in the QUEUE either way, which is the whole point.
    needsFrontDesk,
    estWaitMin,
    serviceName: str(service.name, 80),
    durationMin: svcMins,
    // Everything the kiosk needs to print the ticket and build the QR without
    // a second round trip. ticketScanValue prefers shortCode; ticketCheckInUrl
    // builds {origin}/check-in/{checkInToken}.
    checkInToken: token,
    shortCode,
    clientName: name,

    // ── The party ────────────────────────────────────────────────────────
    // groupId is null for a single guest and `guests` is a one-entry list, so
    // the kiosk can loop over `guests` unconditionally and print one ticket per
    // person without branching. Every field the ticket printer needs is here,
    // so printing a party of four costs no extra round trips.
    groupId,
    groupSize,
    partySize,
    capacityWarning: capacityWarning || null,
    guests: seats.map(s => ({
      walkInId: s.ref.id,
      clientId: clientIds[seats.indexOf(s)] || '',
      name: s.name,
      isLead: s.isLead,
      guestNumber: s.index,
      position: s.position,
      staffName: s.holder ? str(s.holder.name, 80) : '',
      staffFirstName: s.holder ? firstName(s.holder.name) : '',
      assigned: s.assigned,
      needsFrontDesk: s.needsFrontDesk,
      consentPending: s.consentPending,
      patchTestWarning: s.patchTestWarning,
      estWaitMin: s.estWaitMin,
      serviceName: str(s.service.name, 80),
      // (Their add-ons in words, who they asked for and whether they're waiting for them, and a second service at once.)
      serviceWords: seatWords(s.service, s.addOns),
      addOnIds: s.addOns.map((a: any) => String(a.id)),
      waitingFor: s.waitingForRequested && s.holder ? firstName(s.holder.name) : '',
      sameGuest: s.sameGuest,
      durationMin: s.svcMins,
      checkInToken: s.token,
      shortCode: s.shortCode,
      messageSent: !!guestSends.find(g => g.seat === s)?.delivered,
    })),
    // Guests the kiosk asked for who are NOT in the list above, and why. Said
    // out loud rather than silently dropped — a name that vanishes with no
    // explanation is how somebody ends up standing in a lobby nobody expects
    // them in.
    guestsSkipped: Math.max(0, (Array.isArray(body?.guests)
      ? body.guests.filter((g: any) => str(g?.name, 80).trim()).length
      : 0) - party.filter((g) => !g.sameGuest).length),
  });
}

// ─── complete — the missing producer ─────────────────────────────────────────
//
// Nothing in this application ever finished a walk-in ROW. The Terminal's
// walk-in panel does offer Finished, but that path (onFinishService ->
// TechnicianReviewDialog -> onSendToFrontDesk) writes only to the mirror
// appointment, and checkout likewise stamps 'completed' on the appointment
// alone. The walkIns document is never touched by either. So in-service stayed
// a one-way door for the row: it sat there forever, the provider stayed in
// busyIds forever, and staff.lastWalkInCompletedAt — the field the staff
// board's own turn order sorts on — was never written by anything, anywhere.
//
// The consequence compounded. Each provider who started a walk-in was removed
// from assignment permanently, so after as many walk-ins as there were
// providers, every single one was excluded and every subsequent guest was told
// the floor was full. This action is the other half of Start Service.
//
// Staff-triggered, and like every other staff-triggered route in this codebase
// it has no auth check — the rate limit is the mitigation. It refuses to touch
// a row that belongs to an appointment, matching the board's own discipline of
// guarding on walkIn.appointmentId before writing anything.

async function handleComplete(db: any, tenantId: string, body: any) {
  const walkInId = str(body?.walkInId, 200);
  if (!walkInId) return NextResponse.json({ ok: false, error: 'Missing walk-in.' }, { status: 400 });
  if (!(await rateLimit(db, tenantId, 'walkInCompleteRate', 240))) {
    return NextResponse.json({ ok: false, error: 'Too many requests. Please try again shortly.' }, { status: 429 });
  }

  const ref = db.doc(`tenants/${tenantId}/walkIns/${walkInId}`);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ ok: false, error: 'That walk-in could not be found.' }, { status: 404 });
  const row = (snap.data() as any) || {};

  // A row carrying an appointmentId is a booked appointment that happened to be
  // surfaced on the walk-in board. The board itself guards on walkIn.appointmentId
  // before writing anything, and the appointment flow owns that row's status —
  // closing it from here would put two writers on one record.
  if (row.appointmentId) {
    return NextResponse.json({
      ok: false,
      error: 'That booking is an appointment — close it from the appointment instead.',
    }, { status: 409 });
  }

  const nowIso = new Date().toISOString();
  const already = ['completed', 'cancelled', 'canceled', 'no_show'].includes(String(row.status || '').toLowerCase());
  if (already) {
    return NextResponse.json({ ok: true, alreadyClosed: true, status: str(row.status, 20) });
  }

  const batch = db.batch();
  batch.set(ref, {
    status: 'completed',
    completedAt: nowIso,
    updatedAt: nowIso,
    ...(row.serviceStartTime ? {} : { serviceStartTime: nowIso }),
  }, { merge: true });

  // Mirror the close so a guest whose phone is still open on the waiting
  // screen stops being told they're in service.
  // THE VISIT (T3): finishing on the staff board sends it to the front desk to pay — it isn't "complete" until paid.
  const vRef = db.doc(`tenants/${tenantId}/appointments/apt-walkin-${ref.id}`); const v: any = (await vRef.get()).data();
  const visitOpen = !!v && !['completed', 'cancelled', 'canceled', 'no_show'].includes(String(v.status || ''));
  if (visitOpen) batch.set(vRef, { status: 'ready_for_checkout', stage: 'ready_to_pay', serviceEndedAt: nowIso, ...(!v.staffId && (str(row.staffId, 120) || str(body?.staffId, 120)) ? { staffId: str(row.staffId, 120) || str(body?.staffId, 120) } : {}),
    timeline: [...(Array.isArray(v.timeline) ? v.timeline : []), { at: nowIso, kind: 'stage', stage: 'ready_to_pay', text: 'Finished — sent to the front desk (staff board)', by: 'Staff board', via: 'walk-in' }].slice(-60) }, { merge: true });
  if (row.checkInToken) {
    const closed = visitOpen ? { status: 'ready_for_checkout', checkInStatus: 'arrived', stage: 'ready_to_pay', updatedAt: nowIso } : { status: 'completed', checkInStatus: 'completed', updatedAt: nowIso };
    batch.set(db.doc(`tenants/${tenantId}/appointmentCheckIns/${row.checkInToken}`), closed, { merge: true });
    batch.set(db.doc(`appointmentCheckIns/${row.checkInToken}`), closed, { merge: true });
  }

  // The row's own staffId first, then whoever the caller says did the work.
  // This second source matters: the staff board's Start Service sets the
  // provider's status to 'busy' but never writes staffId onto the row, so a
  // guest picked up off the unassigned pile finishes with no provider recorded
  // anywhere — and that provider would stay flagged busy for the rest of the
  // day with nothing to clear it.
  const staffId = str(row.staffId, 120) || str(body?.staffId, 120);
  if (staffId) {
    // A requested walk-in does not advance the rotation — see rotate(). It
    // still frees the chair, so status comes back off `busy` either way.
    const update: any = { updatedAt: nowIso };
    if (row.isRequested !== true) update.lastWalkInCompletedAt = nowIso;
    // Only clear a `busy` flag we can reasonably attribute to this service.
    // Overwriting 'on_break' or 'off' would put a provider back on the floor
    // who isn't standing on it.
    const sSnap = await db.doc(`tenants/${tenantId}/staff/${staffId}`).get();
    const sData: any = sSnap.exists ? (sSnap.data() as any) || {} : {};
    if (String(sData.status || '') === 'busy') update.status = 'available';
    batch.set(db.doc(`tenants/${tenantId}/staff/${staffId}`), update, { merge: true });
  }

  await batch.commit();

  return NextResponse.json({
    ok: true,
    walkInId,
    completedAt: nowIso,
    rotationAdvanced: !!staffId && row.isRequested !== true,
  });
}

// ─── notify — calling one guest forward, on purpose ──────────────────────────
//
// The board's 12-second poll already sends this message for any row somebody
// flips to `notified` in Firestore. This action is the front door for the same
// thing: a button can call it and get a straight answer about whether the guest
// was actually reached, instead of flipping a status and hoping a wall screen
// happens to be on.
//
// It is also the ONLY way to deliberately re-send. A guest who says they never
// got the text gets `resend: true` and one more message, which is a great deal
// better than the front desk toggling a status back and forth to trick the
// dispatcher into firing again.

async function handleNotify(db: any, tenantId: string, tenant: any, body: any, base: string) {
  const walkInId = str(body?.walkInId, 200);
  const resend = body?.resend === true;
  if (!walkInId) return NextResponse.json({ ok: false, error: 'Missing walk-in.' }, { status: 400 });
  if (!(await rateLimit(db, tenantId, 'walkInNotifyRate', 240))) {
    return NextResponse.json({ ok: false, error: 'Too many requests. Please try again shortly.' }, { status: 429 });
  }

  const ref = db.doc(`tenants/${tenantId}/walkIns/${walkInId}`);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ ok: false, error: 'That walk-in could not be found.' }, { status: 404 });
  const row = (snap.data() as any) || {};

  if (['completed', 'cancelled', 'canceled', 'no_show'].includes(String(row.status || '').toLowerCase())) {
    return NextResponse.json({ ok: false, error: 'That guest is no longer in the queue.' }, { status: 409 });
  }

  // (Their second service at the same time is told on its guest's contact, with the link they already have.)
  const via: any = !str(row.phone || row.clientPhone, 40) && !str(row.email || row.clientEmail, 160) && row.sameGuestAs ? await sameGuestContact(db, tenantId, row) : row;
  const phone = str(via.phone || via.clientPhone, 40);
  const email = str(via.email || via.clientEmail, 160);
  if (!phone && !email) {
    // Nothing to send to. Say so plainly rather than reporting a send that
    // never had a destination — the front desk needs to walk over and tell them.
    return NextResponse.json({
      ok: false, noContact: true,
      error: 'We have no phone or email for this guest — please call them forward in person.',
    }, { status: 200 });
  }

  const nowIso = new Date().toISOString();

  // Claim, exactly as the poll-driven dispatcher does, so a button press and a
  // board poll landing in the same second cannot both send.
  let claimed = false;
  try {
    claimed = await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      if (!s.exists) return false;
      const cur = (s.data() as any) || {};
      if (cur.guestNotifiedAt && !resend) return false;
      tx.set(ref, {
        status: 'notified',
        notifiedAt: cur.notifiedAt || nowIso,
        guestNotifiedAt: nowIso,
        // (Waiting outside, lib/waiting-area: called in now, so going back to waiting later doesn't send them out again.)
        ...(cur.waitOutside?.at && !cur.waitOutside?.inAt ? { waitOutside: { ...cur.waitOutside, inAt: nowIso } } : {}),
        updatedAt: nowIso,
        ...(resend ? { guestNotifyResentAt: nowIso } : {}),
      }, { merge: true });
      return true;
    });
  } catch { claimed = false; }

  if (!claimed) {
    return NextResponse.json({
      ok: true, alreadyNotified: true,
      notifiedAt: str(row.guestNotifiedAt, 40),
      message: 'This guest has already been called forward.',
    });
  }

  const token = str(via.checkInToken || row.checkInToken, 40);
  const r = await messageGuest(db, tenantId, {
    kind: 'ready',
    msg: readyMessage({
      studioName: str(tenant?.name || tenant?.businessName, 80),
      guestName: str(row.customerName || row.clientName, 80),
      providerName: str(row.staffName, 80) || str(body?.staffName, 80),
      link: base && token ? `${base}/check-in/${token}` : '',
      see: await seeWho(db, tenantId, tenant),
      station: await import('@/lib/walkin-guest-server').then((W) => W.rowStation(db, tenantId, tenant, row)).catch(() => null),
      part: via !== row ? str(row.serviceName, 60) : '',
    }),
    phone,
    email,
    clientId: str(row.clientId, 120),
    clientName: str(row.customerName || row.clientName, 80),
    walkInId,
  });

  if (!r.delivered) {
    try { await ref.set({ guestNotifyFailedAt: new Date().toISOString() }, { merge: true }); } catch { /* logged */ }
  }

  return NextResponse.json({
    ok: true,
    walkInId,
    notifiedAt: nowIso,
    sentSms: r.sentSms,
    sentEmail: r.sentEmail,
    delivered: r.delivered,
    // FALSE means the message did not leave the building. The button should say
    // "go tell them in person" rather than a green tick.
    message: r.delivered
      ? (r.sentSms ? 'The guest has been sent a text message.' : 'The guest has been sent an email.')
      : 'Marked as called, but we were unable to reach the guest. Please let them know in person.',
  });
}


// THE CONFIRMATION CODE — for a guest whose booking was made with someone else's number (a parent, a group organiser) or
// who'd rather use the code from their confirmation. Finds TODAY's booking with that code; the code then proves the
// check-in (the same answer shape as a phone lookup: a first name and the time, never a provider or anything private).
async function handleCode(db: any, tenantId: string, body: any) {
  const code = str(body?.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
  // The ticket's QR holds the visit's secret check-in link; its token finds (and proves) the booking just like the code.
  const token = str(body?.token, 64).replace(/[^A-Za-z0-9_-]/g, '');
  if (token.length < 12 && code.length < 4) return NextResponse.json({ ok: false, error: 'Please check the code and try again.' }, { status: 200 });
  if (!(await rateLimit(db, tenantId, 'walkInLookupRate', 60))) return NextResponse.json({ ok: false, error: 'Too many attempts. Please try again shortly.' }, { status: 429 });
  const nowMs = Date.now(); const toMs = (v: any) => { const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; };
  const hits = (await db.collection(`tenants/${tenantId}/appointments`).where(token.length >= 12 ? 'checkInToken' : 'shortCode', '==', token.length >= 12 ? token : code).limit(5).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
    .filter((a: any) => ['confirmed', 'deposit_pending'].includes(String(a.status || '').toLowerCase()) && Math.abs(toMs(a.startTime) - nowMs) < 16 * 3600000);
  const a: any = hits[0]; if (!a) return NextResponse.json({ ok: false, error: `We couldn’t find a booking for today with that code. ${pleaseSee(await seeWho(db, tenantId))}` }, { status: 200 });
  const startMs = toMs(a.startTime); const minutesUntil = startMs ? Math.round((startMs - nowMs) / 60000) : 0; const st = String(a.checkInStatus || 'pending');
  return NextResponse.json({ ok: true, firstName: firstName(a.clientName), proof: token.length >= 12 ? 'token' : 'code', appointmentToday: { partyOthers: await partyOthers(db, tenantId, a),
    appointmentId: String(a.id), startTime: startMs ? new Date(startMs).toISOString() : null, minutesUntil,
    alreadyArrived: ['arrived', 'checked_in', 'checkedIn'].includes(st),
    checkInOpen: minutesUntil <= EARLY_CHECKIN_MIN && minutesUntil >= -LATE_CHECKIN_MIN,
    earlyByMin: minutesUntil > EARLY_CHECKIN_MIN ? minutesUntil - EARLY_CHECKIN_MIN : 0, lateByMin: minutesUntil < 0 ? Math.abs(minutesUntil) : 0 } });
}


// A CLASS, WORKSHOP OR EVENT — the guest gives their phone number; we look for TODAY's events (in the business's own time
// zone) where they're on the guest list (matched by phone, or by the client that number belongs to) and check them in.
// The kiosk never lists today's events — a private party's name can identify a client — and learns only the first name,
// the event's title and its time. More than one match today → the guest picks by title; otherwise the front desk helps.
async function handleEventArrival(db: any, tenantId: string, body: any) {
  const phone = str(body?.phone, 40).trim(); const digits = phone.replace(/\D/g, '').slice(-10);
  const pickEventId = str(body?.eventId, 120).trim();
  if (digits.length < 7) return NextResponse.json({ ok: false, error: 'Please enter your mobile number.' }, { status: 200 });
  if (!(await rateLimit(db, tenantId, 'walkInLookupRate', 60))) return NextResponse.json({ ok: false, error: 'Too many attempts. Please try again shortly.' }, { status: 429 });
  const tenant: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
  const { tenantTimeZone } = await import('@/lib/tenant-time');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tenantTimeZone(tenant) });
  const events = (await db.collection(`tenants/${tenantId}/studioEvents`).where('date', '==', today).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
    .filter((e: any) => !['cancelled', 'canceled', 'draft'].includes(String(e.status || '').toLowerCase()));
  if (!events.length) return NextResponse.json({ ok: false, code: 'none', error: `We couldn’t find a class or event for you today. ${pleaseSee(await seeWho(db, tenantId))}` }, { status: 200 });
  const found = await findClient(db, tenantId, phone, '').catch(() => null) || await findClient(db, tenantId, digits, '').catch(() => null);
  const matches: { e: any; g: any }[] = [];
  for (const e of events) {
    const guests = (await db.collection(`tenants/${tenantId}/eventGuests`).where('eventId', '==', e.id).get()).docs.map((d: any) => ({ _ref: d.ref, ...(d.data() || {}) }));
    const g = guests.find((x: any) => (found && x.clientId && String(x.clientId) === String(found.id)) || (String(x.phone || '').replace(/\D/g, '').slice(-10) === digits));
    if (g) matches.push({ e, g });
  }
  const pick = pickEventId ? matches.filter((m) => m.e.id === pickEventId) : matches;
  if (!pick.length) return NextResponse.json({ ok: false, code: 'none', error: `We couldn’t find you on today’s guest list. ${pleaseSee(await seeWho(db, tenantId))}` }, { status: 200 });
  if (pick.length > 1) return NextResponse.json({ ok: false, code: 'choose', choices: pick.map((m) => ({ eventId: m.e.id, title: str(m.e.title || m.e.name || 'Event', 80), time: str(m.e.time, 10) })) }, { status: 200 });
  const { e, g } = pick[0]; const already = g.checkedIn === true;
  if (!already) await g._ref.set({ checkedIn: true, checkedInAt: new Date().toISOString(), checkedInVia: 'kiosk' }, { merge: true });
  return NextResponse.json({ ok: true, firstName: firstName(g.name || found?.data?.name), title: str(e.title || e.name || 'your event', 80), time: str(e.time, 10), alreadyArrived: already });
}
