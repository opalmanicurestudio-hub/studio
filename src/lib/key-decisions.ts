// src/lib/key-decisions.ts — YOUR KEY DECISIONS (settings audit, round S1; board "Settings, made simple"). The few
// choices that really differ between businesses, out of the hundreds in Settings: each read back in plain words, with
// the answer recommended for how the business works (on its own, a small team, a larger team) and why.
//
// Nothing changes on its own. "Use the recommended" writes only that one decision's own settings, through the same
// writer as Settings, Booking policies (lib/policy-write), and only when the owner taps it. "Looks right" only records
// that they've checked it (tenant.settingsReview). Never a price, never a paid tool, nothing marketing, and nothing that
// makes the app send messages to clients: those decisions link to where they're set instead. Pure.
import { resolvePolicy } from '@/lib/booking-policies';
import { cardForOf } from '@/lib/deposit-policy';
import { cleanRelease } from '@/lib/booking-release';
import { recommendPolicies, visitShape, type PolicyStats } from '@/lib/policy-recommend';
import { lateChoicesModeOf } from '@/lib/late-choices';
import { clientScreenSettingsOf } from '@/lib/client-screen';
import { posTaxOf } from '@/lib/pos-tax';
import { resolveQuietHours } from '@/lib/message-policy';
import { automationOn } from '@/lib/automation-switches';
import { aftercareSettingsOf } from '@/lib/aftercare';
import { settingsOf as redoSettingsOf, PRESETS, presetKey } from '@/lib/making-it-right';
import { rulesOf } from '@/lib/turns';
import { takesBookings } from '@/lib/business-shape';
import { moduleEnabled } from '@/lib/modules';

export type SetupSize = 'solo' | 'small' | 'large';
export const SIZES: { id: SetupSize; title: string; sub: string }[] = [
  { id: 'solo', title: 'Just me', sub: 'Team settings stay out of the way.' },
  { id: 'small', title: 'A small team', sub: '2 to 5 people. Roles, turns and pay rules appear.' },
  { id: 'large', title: 'A larger team', sub: '6 or more. Approvals and limits by role.' },
];

export type DecisionHome = 'booking' | 'change' | 'money' | 'messages' | 'visits' | 'team';
export const HOME_TITLE: Record<DecisionHome, string> = {
  booking: 'Booking', change: 'When plans change', money: 'Money', messages: 'Messages', visits: 'Visits', team: 'Team',
};

export type KeyDecision = {
  id: string; home: DecisionHome; q: string;
  /** What's set now, in plain words. */
  now: string;
  /** The recommended answer, in plain words, and why. */
  recommended: string; why: string;
  /** True when what's set already does what the recommendation is for. */
  matches: boolean;
  /** What "Use the recommended" writes (business fields), or null when it's set somewhere else (href). */
  patch: Record<string, any> | null;
  /** Where the whole setting lives. */
  href: string;
};

export type Review = { size: SetupSize | null; checked: Record<string, string> };

/** What the owner has checked so far, and the size they chose (null: worked out from the team). */
export function reviewOf(t: any): Review {
  const r = t?.settingsReview || {};
  const size = SIZES.some((s) => s.id === r.size) ? (r.size as SetupSize) : null;
  const checked: Record<string, string> = {};
  if (r.checked && typeof r.checked === 'object') for (const [k, v] of Object.entries(r.checked)) if (typeof v === 'string' && v) checked[k] = v;
  return { size, checked };
}

/** The people who see clients (not renters, not a front desk), for "on your own" against a team. */
export function providerCount(staff: any[] | null | undefined): number {
  return (staff || []).filter((m: any) => m && !m.archived && m.isActive !== false && m.role !== 'renter' && !m.isRenter && m.role !== 'front_desk').length;
}

/** The size the owner chose, or the one their team suggests. */
export function sizeOf(t: any, staff: any[] | null | undefined): SetupSize {
  const chosen = reviewOf(t).size; if (chosen) return chosen;
  const n = providerCount(staff);
  return n <= 1 ? 'solo' : n <= 5 ? 'small' : 'large';
}

const MODE_WORDS: Record<string, string> = {
  instant: 'They just book', deposit_required: 'They pay a deposit to hold the time', card_on_file: 'They leave a card', approval: 'You say yes or no first',
};
const CARD_WORDS: Record<string, string> = { everyone: 'Every client leaves a card', new: 'New clients leave a card', off: 'No card asked for' };
const hourWords = (h: number) => (h === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`);
const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const minutesWords = (m: number) => (m <= 0 ? 'no minimum notice' : m % 60 === 0 ? (m === 60 ? '1 hour’s notice' : `${m / 60} hours’ notice`) : `${m} minutes’ notice`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "takes" or "take", to agree with how many. */
const verb = (n: number, base: string) => (n === 1 ? `${base}s` : base);

/** The business's own bookable menu (not archived, not a renter's own services). */
function menuOf(services: any[] | null | undefined): any[] {
  return (services || []).filter((s: any) => s && s.isActive !== false && !s.archived && !s.ownerRenterId);
}

export type DecisionContext = { services: any[]; staff: any[]; stats: PolicyStats; size: SetupSize };

/** Every key decision for this business, in the order they're reviewed. Booking, change and visit ones only when the
 *  business takes bookings; team ones only for a team, and turns only when walk-ins are on. */
export function keyDecisions(t: any, ctx: DecisionContext): KeyDecision[] {
  const tn = t || {}; const menu = menuOf(ctx.services); const P = resolvePolicy(tn); const books = takesBookings(tn);
  const all = buildDecisions(tn, ctx, menu, P);
  return all.filter((d) => (books || !BOOKING_ONLY.has(d.id)) && (d.id !== 'turns' || moduleEnabled(tn, 'kiosk')));
}

/** Decisions that only mean something when clients book a time. */
const BOOKING_ONLY = new Set(['arrive', 'deposits', 'card', 'calendar', 'window', 'late_fees', 'reschedule', 'waiver', 'late', 'reminders', 'forms', 'aftercare', 'redo']);

/** Whether "Use the recommended" changes the rules for bookings (so the saved message can say so). */
export const forBookings = (d: KeyDecision): boolean => d.home === 'booking' || d.home === 'change';

function buildDecisions(tn: any, ctx: DecisionContext, menu: any[], P: ReturnType<typeof resolvePolicy>): KeyDecision[] {
  const recs = recommendPolicies(tn, ctx.services || [], ctx.stats, { solo: ctx.size === 'solo' });
  const rec = (id: string) => recs.find((r) => r.id === id) || null;
  const withDeposit = menu.filter((s: any) => resolvePolicy(tn, s).deposit.required.value);
  const out: KeyDecision[] = [];

  // ── Booking ──
  const mode = Object.keys(MODE_WORDS).includes(tn.bookingMode?.mode) ? tn.bookingMode.mode : 'instant';
  const arrive = withDeposit.length ? 'deposit_required' : 'card_on_file';
  out.push({ id: 'arrive', home: 'booking', q: 'How online bookings arrive', now: MODE_WORDS[mode], recommended: MODE_WORDS[arrive],
    why: withDeposit.length ? `${plural(withDeposit.length, 'service')} ${verb(withDeposit.length, 'take')} a deposit, so a time is only held once it’s paid.`
      : 'None of your services takes a deposit yet, so a saved card protects your time without slowing booking down.',
    matches: mode === arrive, patch: { 'bookingMode.mode': arrive }, href: '/settings/booking#rules' });

  const shape = visitShape(ctx.services || []);
  out.push({ id: 'deposits', home: 'booking', q: 'Which services take a deposit',
    now: withDeposit.length ? `${withDeposit.length} of ${plural(menu.length, 'service')} ${verb(withDeposit.length, 'take')} one` : 'No service takes one',
    recommended: shape.longest >= 120 ? 'A deposit on visits of 2 hours or more' : 'A deposit on your most booked services',
    why: 'A deposit means a late change is never a total loss. Each service sets its own, so the amount fits the visit.',
    matches: withDeposit.length > 0, patch: null, href: '/services' });

  const card = cardForOf(tn);
  out.push({ id: 'card', home: 'booking', q: 'A card on file', now: CARD_WORDS[card], recommended: CARD_WORDS.everyone,
    why: 'A saved card covers a late cancellation, a missed visit or an extra on the day. Nothing is charged except what your policy says.',
    matches: card === 'everyone' || mode === 'card_on_file', patch: { 'bookingMode.cardFor': 'everyone', 'bookingMode.requireCardOnFile': true }, href: '/settings/booking#rules' });

  const rel = cleanRelease(tn.bookingRelease); const notice = Number(P.access.minNoticeMinutes.value) || 0;
  const relNow = rel.mode === 'rolling' ? `Up to ${rel.horizonDays} days ahead${(rel.memberHorizonDays || 0) > (rel.horizonDays || 0) ? `, members ${rel.memberHorizonDays}` : ''}`
    : rel.mode === 'monthly' ? `Next month opens on the ${nth(rel.releaseDay || 25)} at ${hourWords(rel.releaseHour ?? 9)}${(rel.memberReleaseDay || 0) < (rel.releaseDay || 0) ? `, members on the ${nth(rel.memberReleaseDay || 20)}` : ''}`
    : 'No limit on how far ahead';
  out.push({ id: 'calendar', home: 'booking', q: 'When the calendar opens', now: `${relNow}, ${minutesWords(notice)}`,
    recommended: rel.mode === 'off' ? 'A rolling window of 90 days' : 'Keep your window',
    why: 'A set window keeps the calendar from filling with times you can’t plan for yet. A monthly release, or an earlier one for members, works just as well.',
    matches: rel.mode !== 'off', patch: rel.mode === 'off' ? { 'bookingRelease.mode': 'rolling', 'bookingRelease.horizonDays': 90, 'bookingRelease.memberHorizonDays': 90 } : null,
    href: '/settings/policies' });

  // ── When plans change ──
  // (An unset window means the usual 24 hours, so what's in effect is read from the policy, not the field.)
  const w = rec('window'); const effWindow = Number(P.cancel.windowHours.value) || 0;
  if (w) { const want = Number(w.patch?.cancellationWindowHours) || 24; const ok = effWindow >= want;
    out.push({ id: 'window', home: 'change', q: 'How much notice to cancel', now: plural(effWindow, 'hour'), recommended: w.suggest, why: w.why, matches: ok, patch: ok ? null : w.patch, href: '/settings/policies' }); }

  const fee = rec('fee_mode'); const ns = rec('no_show');
  if (fee && ns) {
    const both = { ...(fee.done ? {} : fee.patch || {}), ...(ns.done ? {} : ns.patch || {}) };
    out.push({ id: 'late_fees', home: 'change', q: 'A late cancellation, and a missed visit', now: `${fee.now}; ${ns.now.toLowerCase()} for a missed visit`,
      recommended: `${fee.suggest}; ${ns.suggest.toLowerCase()} for a missed visit`, why: fee.done ? ns.why : fee.why,
      matches: fee.done && ns.done, patch: Object.keys(both).length ? both : null, href: '/settings/policies' });
  }

  const limit = Number(P.change.limit.value) || 0; const cutoff = Number(P.change.cutoffHours.value) || 0; const blocks = P.change.overLimit.value === 'block';
  const resPatch = { ...(limit > 0 ? {} : { 'bookingPolicies.rescheduleLimit': 2 }), ...(blocks ? { 'bookingPolicies.overLimit': 'approval' } : {}) };
  out.push({ id: 'reschedule', home: 'change', q: 'When a client reschedules',
    now: `${limit ? `${plural(limit, 'change')}, then ${blocks ? 'no more online' : 'they ask you'}` : 'Unlimited changes'}${cutoff ? `, none inside ${plural(cutoff, 'hour')}` : ''}`,
    recommended: 'Two changes, then they ask you',
    why: 'Each change frees a time that’s hard to fill on short notice. A limit keeps one client from holding your calendar hostage.',
    matches: limit > 0 && !blocks, patch: Object.keys(resPatch).length ? resPatch : null, href: '/settings/policies' });

  const wv = rec('waiver');
  if (wv) out.push({ id: 'waiver', home: 'change', q: 'Courtesy waivers, for the occasional slip', now: wv.now, recommended: wv.suggest, why: wv.why, matches: wv.done, patch: wv.done ? null : wv.patch, href: '/settings/policies' });

  const grace = Number(P.late.graceMinutes.value) || 0; const lc = lateChoicesModeOf(tn);
  out.push({ id: 'late', home: 'change', q: 'A client running late',
    now: `${grace} minutes of grace, then ${lc === 'send' ? 'their choices are sent on their own' : lc === 'prepare' ? 'their choices wait for you to send' : 'you decide each time'}`,
    recommended: `${grace} minutes of grace, then their choices are sent on their own`,
    why: 'They see what still fits and choose, so a late arrival never pulls you away from the client you’re with.',
    matches: lc === 'send', patch: null, href: '/settings/policies' });

  // ── Money ──
  const cs = clientScreenSettingsOf(tn);
  out.push({ id: 'tips', home: 'money', q: 'Tips at checkout', now: `${cs.tipPresets.join(', ')} percent`, recommended: '18, 20 and 25 percent',
    why: 'Three clear choices and a custom amount. Clients pick in a tap, on your screen or their phone.', matches: true, patch: null, href: '/settings?tab=payments' });

  const tax = posTaxOf(tn);
  out.push({ id: 'tax', home: 'money', q: 'Sales tax',
    now: tax.unset ? 'Not set up yet' : `${tax.servicesPct}% on services, ${tax.productsPct}% on products`,
    recommended: 'Your state’s rates', why: 'Set once, and every sale, at checkout and in the shop, uses the same rates.',
    matches: !tax.unset, patch: null, href: '/settings?tab=payments' });

  // ── Messages ──
  const q = resolveQuietHours(tn);
  out.push({ id: 'quiet', home: 'messages', q: 'Quiet hours',
    now: q.enabled ? `No texts from ${hourWords(q.startHour)} to ${hourWords(q.endHour)}` : 'Texts can go out at any hour',
    recommended: 'No texts from 9 pm to 8 am', why: 'A text at 3 am isn’t a service. Anything due overnight waits until morning.',
    matches: q.enabled, patch: q.enabled ? null : { 'messageQuietHours.enabled': true, 'messageQuietHours.startHour': 21, 'messageQuietHours.endHour': 8 }, href: '/settings/messages' });

  const rem = automationOn(tn, 'appt-reminders'); const confirm = automationOn(tn, 'confirm-ask');
  out.push({ id: 'reminders', home: 'messages', q: 'Reminders before a visit',
    now: rem ? (confirm ? 'On, asking the client to confirm' : 'On') : 'Off', recommended: 'On, asking the client to confirm',
    why: 'A reminder with a one-tap confirm catches most missed visits before they happen.', matches: rem && confirm, patch: null, href: '/settings/automations' });

  // ── Visits ──
  const withForms = menu.filter((s: any) => Array.isArray(s.requiredFormIds) && s.requiredFormIds.length > 0);
  out.push({ id: 'forms', home: 'visits', q: 'Forms for each service',
    now: withForms.length ? `${withForms.length} of ${plural(menu.length, 'service')} ${verb(withForms.length, 'ask')} for forms` : 'No service asks for a form',
    recommended: 'The forms each service needs, kept on file', why: 'Signed once and kept on file, so clients aren’t asked again every visit.',
    matches: withForms.length > 0, patch: null, href: '/settings/forms' });

  const ac = aftercareSettingsOf(tn);
  out.push({ id: 'aftercare', home: 'visits', q: 'Aftercare', now: ac.on ? `Sent ${ac.when === 'next_day' ? 'the day after' : 'at checkout'}` : 'Off',
    recommended: 'On, with a book-again link', why: 'Clients get their care steps and an easy way to come back, without you writing it each time.',
    matches: ac.on, patch: null, href: '/settings/aftercare' });

  const redo = redoSettingsOf(tn); const usual = PRESETS[presetKey(tn)]?.window || 7;
  out.push({ id: 'redo', home: 'visits', q: 'Redo window', now: redo.redoWindowDays > 0 ? `${plural(redo.redoWindowDays, 'day')} after a visit` : 'No redo window',
    recommended: `${plural(usual, 'day')}, the original provider first`, why: 'Long enough for a real problem to show, short enough that it’s about the service, not wear.',
    matches: redo.redoWindowDays > 0, patch: redo.redoWindowDays > 0 ? null : { 'makingItRight.redoWindowDays': usual }, href: '/settings/making-it-right' });

  // ── Team (a team only) ──
  if (ctx.size !== 'solo') {
    const sp = tn.staffPrivacy || {}; const contact = sp.clientContact || 'all_staff';
    out.push({ id: 'contact', home: 'team', q: 'Who sees client phone numbers and emails',
      now: contact === 'all_staff' ? 'Everyone on the team' : contact === 'admins_only' ? 'Owners and admins' : 'Some roles',
      recommended: ctx.size === 'large' ? 'Owners and admins' : 'Everyone on the team',
      why: ctx.size === 'large' ? 'With a bigger team, fewer people holding client details means fewer ways for them to leak. Staff still message clients through the business.'
        : 'In a small team everyone needs to reach their own clients. Staff can still message through the business instead.',
      matches: ctx.size === 'large' ? contact !== 'all_staff' : true, patch: null, href: '/settings?tab=hours' });
    const tr = rulesOf(tn.turns);
    out.push({ id: 'turns', home: 'team', q: 'How turns are counted',
      now: !tr.on ? 'Turns are off' : `${tr.method === 'each' ? 'One each' : tr.method === 'dollar' ? 'By the dollar' : 'By the ticket'}; asked-for clients count ${tr.asked === 1 ? 'in full' : tr.asked === 0.5 ? 'half' : 'nothing'}`,
      recommended: 'By the ticket; asked-for clients count half', why: 'Bigger tickets count for more, so walk-ins are shared fairly, and a client who asks for someone still counts a little.',
      matches: !tr.on || (tr.method === 'ticket' && tr.asked === 0.5), patch: null, href: '/turns?rules=1' });
  }
  return out;
}

/** How many decisions are checked: looked at and confirmed, or already doing what's recommended. */
export function progressOf(list: KeyDecision[], review: Review): { checked: number; total: number; left: KeyDecision[] } {
  const left = list.filter((d) => !review.checked[d.id] && !d.matches);
  return { checked: list.length - left.length, total: list.length, left };
}

/** What "Looks right" writes: the date it was checked. */
export function checkWrite(id: string, nowIso: string): Record<string, any> {
  return { [`settingsReview.checked.${id}`]: nowIso };
}
