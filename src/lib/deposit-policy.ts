// ─────────────────────────────────────────────────────────────────────────────
// deposit-policy.ts — the rules engine for deposit outcomes
//
// Pure TypeScript. ZERO runtime imports (no Firebase, no date-fns), so it is
// safe to call from client pages (Web SDK) AND server routes (Admin SDK), the
// same way ledger.ts is.
//
// Given a tenant's policy + the timing of a cancellation (or a no-show), it
// decides ONE outcome:
//   • 'refund'   → money returns to the client (Stripe refund + ledger reversal)
//   • 'rollover' → credit stays on the client and auto-applies to their NEXT visit
//   • 'forfeit'  → studio keeps the deposit; income already recognized stays
//
// The whole point: the owner sets the rule once, and every cancellation resolves
// itself consistently — no case-by-case decisions, no inconsistency between
// clients. The UI still offers a one-tap override for the rare exception, and a
// reason string is returned for the audit trail.
// ─────────────────────────────────────────────────────────────────────────────

export type DepositOutcome = 'refund' | 'rollover' | 'forfeit';

// What initiated the close-out of the appointment.
export type CancelTrigger = 'client_cancel' | 'no_show' | 'studio_cancel';

/* ── Rebooking ───────────────────────────────────────────────────────────────
 * Rebooking at the counter is not the same act as booking online. The person
 * is standing in front of you, has just paid, and their card is often already
 * on file — so a shop may want the deposit taken there and then while it is
 * easy, or may want the friction gone entirely for someone they trust.
 * Until now neither was possible: a rebook simply inherited the service's
 * ordinary deposit rule, whatever that was.
 *
 *   'same'   — behave exactly as any other booking (the default; nothing
 *              changes for a shop that never touches this setting)
 *   'always' — collect on every rebook, even where the service asks for
 *              nothing, using rebookDepositFallbackPercent of the price
 *   'never'  — no deposit on a counter rebook
 *
 * One thing 'never' cannot do is silence Guardian. If a client's own no-show
 * history has triggered the shield, the deposit still stands — otherwise the
 * protection evaporates for exactly the people it exists for, and it does so
 * invisibly. */
/* ── Guardian ────────────────────────────────────────────────────────────────
 * Two numbers decided how hard the shield hits, and both were written into the
 * code rather than the shop's settings: half the price, and "more than two"
 * strikes. The threshold was spelled out separately in ELEVEN places — the
 * booking dialog, the public sheet, four voice routes, the client badge and
 * the server booking path — so nobody could move it, and anyone who tried
 * would have had to find all eleven.
 *
 * One definition now, and both numbers belong to the tenant. */
export interface GuardianPolicy {
  /** Percent of the price held when the shield fires on a no-deposit service. */
  percent: number;
  /** Strikes (no-shows + cancellations) ABOVE which a client counts as risky. */
  riskThreshold: number;
}

export const DEFAULT_GUARDIAN: GuardianPolicy = { percent: 50, riskThreshold: 2 };

export function resolveGuardian(tenant: any): GuardianPolicy {
  const g = (tenant && tenant.guardianPolicy) || {};
  const pct = Number(g.percent);
  const thr = Number(g.riskThreshold);
  return {
    percent: Number.isFinite(pct) && pct > 0 && pct <= 100 ? pct : DEFAULT_GUARDIAN.percent,
    riskThreshold: Number.isFinite(thr) && thr >= 0 && thr <= 20 ? thr : DEFAULT_GUARDIAN.riskThreshold,
  };
}

/** The single answer to "does this client's record count against them?" */
export function isPoorHistory(client: any, tenant?: any): boolean {
  if (!client) return false;
  const { riskThreshold } = resolveGuardian(tenant);
  const strikes = (Number(client.noShowCount) || 0) + (Number(client.cancellationCount) || 0);
  return strikes > riskThreshold;
}

export type RebookDepositMode = 'same' | 'always' | 'never';

export interface RebookDepositRule {
  mode: RebookDepositMode;
  /** Used by 'always' when the service itself asks for nothing. */
  fallbackPercent: number;
}

export const DEFAULT_REBOOK_DEPOSIT: RebookDepositRule = { mode: 'same', fallbackPercent: 25 };

export function resolveRebookDeposit(tenant: any): RebookDepositRule {
  const r = (tenant && tenant.rebookDeposit) || {};
  const mode: RebookDepositMode = ['same', 'always', 'never'].includes(r.mode) ? r.mode : 'same';
  const pct = Number(r.fallbackPercent);
  return {
    mode,
    fallbackPercent: Number.isFinite(pct) && pct > 0 && pct <= 100 ? pct : DEFAULT_REBOOK_DEPOSIT.fallbackPercent,
  };
}

export interface DepositPolicy {
  // Cancellations made at least this many hours before the start time are treated
  // as "early" (good faith). Inside the window counts as "late".
  refundWindowHours: number;
  // Outcome when the client cancels EARLY (>= refundWindowHours before start).
  onEarlyCancel: DepositOutcome;
  // Outcome when the client cancels LATE (< refundWindowHours before start).
  onLateCancel: DepositOutcome;
  // Outcome when the client simply does not show.
  onNoShow: DepositOutcome;
  // Outcome when the STUDIO cancels (almost always a refund — not the client's fault).
  onStudioCancel: DepositOutcome;
  // How long a rolled-over credit stays usable. null = never expires.
  rolloverExpiryDays: number | null;
}

// Sensible defaults: keep the money in the business when possible, only refund
// when the studio is at fault, and let good-faith early cancels roll forward.
export const DEFAULT_DEPOSIT_POLICY: DepositPolicy = {
  refundWindowHours: 48,
  onEarlyCancel:     'rollover',
  onLateCancel:      'forfeit',
  onNoShow:          'forfeit',
  onStudioCancel:    'refund',
  rolloverExpiryDays: 90,
};

// Merge a tenant's saved policy over the defaults so missing fields are always
// filled. Works before any settings UI exists — the defaults simply apply.
export function resolveDepositPolicy(tenant: any): DepositPolicy {
  const p = (tenant && tenant.depositPolicy) || {};
  return {
    refundWindowHours:  numOr(p.refundWindowHours, DEFAULT_DEPOSIT_POLICY.refundWindowHours),
    onEarlyCancel:      outcomeOr(p.onEarlyCancel, DEFAULT_DEPOSIT_POLICY.onEarlyCancel),
    onLateCancel:       outcomeOr(p.onLateCancel,  DEFAULT_DEPOSIT_POLICY.onLateCancel),
    onNoShow:           outcomeOr(p.onNoShow,      DEFAULT_DEPOSIT_POLICY.onNoShow),
    onStudioCancel:     outcomeOr(p.onStudioCancel,DEFAULT_DEPOSIT_POLICY.onStudioCancel),
    rolloverExpiryDays: p.rolloverExpiryDays === null
      ? null
      : numOr(p.rolloverExpiryDays, DEFAULT_DEPOSIT_POLICY.rolloverExpiryDays ?? 90),
  };
}

export interface ResolveInput {
  trigger: CancelTrigger;
  // Hours from "now" until the appointment start. Negative = already past.
  hoursUntilStart: number;
  policy: DepositPolicy;
}

export interface ResolvedOutcome {
  outcome: DepositOutcome;
  withinWindow: boolean;   // true when a client cancel landed inside the late window
  reason: string;          // human-readable, stored on the audit record + shown in UI
  movesCash: boolean;      // true only for 'refund' — the one outcome needing confirmation
}

// The core decision. Pure and deterministic.
export function resolveDepositOutcome(input: ResolveInput): ResolvedOutcome {
  const { trigger, hoursUntilStart, policy } = input;

  if (trigger === 'studio_cancel') {
    return finalize(policy.onStudioCancel, false, 'Studio-initiated cancellation');
  }
  if (trigger === 'no_show') {
    return finalize(policy.onNoShow, false, 'Client did not show');
  }

  // client_cancel — compare against the window
  const withinWindow = hoursUntilStart < policy.refundWindowHours;
  if (withinWindow) {
    const when = hoursUntilStart < 0
      ? 'Cancelled after the appointment time'
      : `Cancelled within ${policy.refundWindowHours}h of start`;
    return finalize(policy.onLateCancel, true, when);
  }
  return finalize(policy.onEarlyCancel, false, `Cancelled ${policy.refundWindowHours}h+ before start`);
}

// Compute hours from now until an appointment start (accepts ISO string, Date,
// or Firestore-like {seconds}). Negative when the start is in the past.
export function hoursUntilStart(startTime: any, now: Date = new Date()): number {
  const start = toDate(startTime);
  return (start.getTime() - now.getTime()) / 3_600_000;
}

// When a rolled-over credit should stop being usable. null = never.
export function rolloverExpiryISO(policy: DepositPolicy, from: Date = new Date()): string | null {
  if (policy.rolloverExpiryDays == null) return null;
  const d = new Date(from.getTime());
  d.setDate(d.getDate() + policy.rolloverExpiryDays);
  return d.toISOString();
}

// True when a credit's expiry has passed (so checkout should ignore it).
export function isCreditExpired(expiresAt: any, now: Date = new Date()): boolean {
  if (!expiresAt) return false;
  return toDate(expiresAt).getTime() < now.getTime();
}

// ─── Deposit AMOUNT calculation ───────────────────────────────────────────────
// Single source of truth for "how big is the deposit" — mirrors the booking
// sheet's logic so the phone-booking link and the online flow never disagree.
// Returns integer CENTS. `depositsLive` gates the whole feature off when false.
export interface DepositAmountInput {
  /** Needed for true-breakeven pricing (the chair-hour floor). Optional so
   *  every existing caller keeps working unchanged. */
  tenant?: any;
  staff?: any;
  service: any;          // expects depositType / depositSubType / depositAmount / price / cost
  price: number;         // resolved service price (tier/staff applied), in dollars
  depositsLive: boolean; // tenant.depositsLive === true
  poorHistory?: boolean; // client has a weak no-show/cancel record (guardian surcharge)
  guardianActive?: boolean;
  /** True when this booking is a rebook taken at the counter. */
  isRebook?: boolean;
  /** The shop's rebook rule — resolveRebookDeposit(tenant). */
  rebook?: RebookDepositRule;
}

export function computeDepositCents(input: DepositAmountInput): number {
  const { service, price, depositsLive } = input;
  if (!depositsLive || !service) return 0;
  const guardianActive = input.guardianActive !== false;
  const poorHistory = !!input.poorHistory;

  /* Rebooking overrides, applied before the service's own rule. Guardian is
   * deliberately checked FIRST so 'never' cannot switch off the shield. */
  const guardianForcing = guardianActive && poorHistory;
  if (input.isRebook && !guardianForcing) {
    const rebook = input.rebook || DEFAULT_REBOOK_DEPOSIT;
    if (rebook.mode === 'never') return 0;
    if (rebook.mode === 'always') {
      const fromService = serviceDepositCents(service, price);
      if (fromService > 0) return fromService;
      return Math.round((price || 0) * (rebook.fallbackPercent / 100) * 100);
    }
  }

  const type = service.depositType;
  if (type === 'none' && (!poorHistory || !guardianActive)) return 0;
  if (guardianActive && poorHistory && type === 'none') {
    const pct = resolveGuardian(input.tenant).percent;
    return Math.round(Math.ceil(price * (pct / 100)) * 100);
  }
  if (type === 'full')      return Math.round((price || 0) * 100);
  /* Product cost only. The FULL breakeven — TMHR time + materials + burdened
   * labour — already exists per service as the "matrix basis" used by the
   * cancellation engine, and is tier-aware in a way this call site is not.
   * A second implementation here would drift from it. */
  if (type === 'breakeven') return Math.round((service.cost || 0) * 100);

  if (type === 'deposit') {
    if (service.depositSubType === 'percentage') return Math.round(price * ((service.depositAmount || 0) / 100) * 100);
    return Math.round((service.depositAmount || 0) * 100);
  }
  return 0;
}

/** What the SERVICE alone asks for, ignoring history and rebooking. */
function serviceDepositCents(service: any, price: number): number {
  const type = service?.depositType;
  if (type === 'full') return Math.round((price || 0) * 100);
  if (type === 'breakeven') return Math.round((service.cost || 0) * 100);
  if (type === 'deposit') {
    if (service.depositSubType === 'percentage') return Math.round(price * ((service.depositAmount || 0) / 100) * 100);
    return Math.round((service.depositAmount || 0) * 100);
  }
  return 0;
}

// ─── internals ───────────────────────────────────────────────────────────────
function finalize(outcome: DepositOutcome, withinWindow: boolean, reason: string): ResolvedOutcome {
  return { outcome, withinWindow, reason, movesCash: outcome === 'refund' };
}

function outcomeOr(v: any, fallback: DepositOutcome): DepositOutcome {
  return v === 'refund' || v === 'rollover' || v === 'forfeit' ? v : fallback;
}

function numOr(v: any, fallback: number): number {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function toDate(val: any): Date {
  if (!val) return new Date(0);
  if (val instanceof Date) return val;
  if (typeof val === 'object' && typeof val.seconds === 'number') return new Date(val.seconds * 1000);
  const d = new Date(val);
  return isNaN(d.getTime()) ? new Date(0) : d;
}

// ═════════════════════════════════════════════════════════════════════════════
// BOOKING MODE — Round U
//
// The shop-wide answer to "what happens when someone books online?", and the
// single place the answer is computed. Four modes, one status vocabulary:
//
//   instant           booked and confirmed on the spot (today's behavior).
//                     A deposit may still be collected if the service asks.
//   deposit_required  the slot is HELD, not confirmed, until the deposit is
//                     actually paid. Abandon it and the hold expires.
//   card_on_file      confirmed immediately, nothing charged. The card is
//                     vaulted so a no-show or late cancel can be charged
//                     under the policy already in this file.
//   approval          nothing is confirmed until the shop says yes. Money is
//                     NEVER taken at request time — see chargeTiming below.
//
// Three layers, resolved here so the booking sheet, the API route, and the
// calendar can never disagree about what is owed or what state to write:
//     shop default  →  per-service override  →  per-client override
// A layer only speaks when it has an opinion; silence inherits.
//
// Pure and dependency-free like everything above it.

export type BookingMode = 'instant' | 'deposit_required' | 'card_on_file' | 'approval';
/** By kind of client (RX-01 S3c, lib/booking-rules): whether someone who's been in before pays the deposit ('same', as
 *  today, or 'none'), and whether extra caution pays the whole price when booking. Today's behaviour until changed.
 *  groupAlwaysPays (board RX-02 R2, her answer): a group of this many people or more always pays the deposit, whoever
 *  books, a returning client or someone on the no-deposit list included. 4 unless changed; 0 is off.
 *  groupDepositPercent (her answer, Dec 11): when that group books a service with no deposit of its own, nothing is
 *  made up: the organizer leaves a card instead. A business that wants more can ask each person for this percent of
 *  their price. 0 (off) unless the business sets it. */
export type ReturningDeposit = 'same' | 'none';
export type BookingRules = { returningDeposit: ReturningDeposit; cautionPaysInFull: boolean; groupAlwaysPays: number; groupDepositPercent: number };
export const DEFAULT_BOOKING_RULES: BookingRules = { returningDeposit: 'same', cautionPaysInFull: false, groupAlwaysPays: 4, groupDepositPercent: 0 };
export const GROUP_SIZE_MIN = 2, GROUP_SIZE_MAX = 20;
export function bookingRulesOf(tenant: any): BookingRules {
  const r = (tenant && tenant.bookingRules) || {};
  const g = Number(r.groupAlwaysPays); const pct = Math.round(Number(r.groupDepositPercent));
  return { returningDeposit: r.returningDeposit === 'none' ? 'none' : 'same', cautionPaysInFull: r.cautionPaysInFull === true,
    groupAlwaysPays: r.groupAlwaysPays === 0 ? 0 : Number.isFinite(g) && g > 0 ? Math.min(GROUP_SIZE_MAX, Math.max(GROUP_SIZE_MIN, Math.round(g))) : DEFAULT_BOOKING_RULES.groupAlwaysPays,
    groupDepositPercent: Number.isFinite(pct) && pct > 0 ? Math.min(100, pct) : 0 };
}
/** A card on file for incidentals (RX-01 S3a): asked of everyone, of new clients only, or off (Settings › Booking).
 *  Asked even when a deposit is paid (paying one saves the card); a renter's clients use the renter's own payments. */
export type CardFor = 'everyone' | 'new' | 'off';
export function cardForOf(tenant: any): CardFor {
  const b = (tenant && tenant.bookingMode) || {};
  if (b.cardFor === 'everyone' || b.cardFor === 'new' || b.cardFor === 'off') return b.cardFor;
  return b.requireCardOnFile === true ? 'everyone' : 'off';
}
/** How long an online booking's time is held while they pay (Settings › Booking policies, Hold time; RX-01 S3a). */
export const DEFAULT_HOLD_MINUTES = 10;
export function holdMinutesOf(tenant: any): number {
  const m = Number(tenant?.bookingMode?.holdMinutes); return Number.isFinite(m) && m > 0 ? m : DEFAULT_HOLD_MINUTES;
}

/** When money may be taken. The approval trap this closes: charging at
 *  REQUEST time means refunding every decline, which is both work and a bad
 *  look. So approval mode always defers the charge to the moment of
 *  acceptance — the client is told exactly that. */
export type ChargeTiming = 'at_booking' | 'on_approval' | 'on_penalty' | 'never';

export interface BookingModeConfig {
  mode: BookingMode;
  /** Card on file is ORTHOGONAL to the mode, because in practice it is a
   *  house rule that rides alongside whatever else is true: "book instantly,
   *  but we keep a card", "request an appointment, and we keep a card". The
   *  'card_on_file' MODE is just the case where the card is the ONLY
   *  requirement; this flag is what makes it composable with the rest. */
  requireCardOnFile: boolean;
  /** Who's asked for that card: everyone, new clients only, or off (requireCardOnFile is 'everyone'). */
  cardFor: CardFor;
  /** Minutes an unpaid/unanswered hold survives before the slot is released. */
  holdMinutes: number;
  /** Hours an unanswered REQUEST survives before it auto-declines. 0 = never. */
  approvalExpiryHours: number;
  /** Approval mode only: auto-accept requests from clients with a clean
   *  history and at least this many completed visits. 0 = never auto-accept. */
  autoApproveAfterVisits: number;
}

export const DEFAULT_BOOKING_MODE: BookingModeConfig = {
  mode: 'instant',
  requireCardOnFile: false,
  cardFor: 'off',
  holdMinutes: DEFAULT_HOLD_MINUTES,   // availability.ts and the booking route read the same (holdMinutesOf)
  approvalExpiryHours: 24,
  autoApproveAfterVisits: 0,
};

export function resolveBookingMode(tenant: any): BookingModeConfig {
  const b = (tenant && tenant.bookingMode) || {};
  const mode: BookingMode = ['instant', 'deposit_required', 'card_on_file', 'approval'].includes(b.mode)
    ? b.mode
    : DEFAULT_BOOKING_MODE.mode;
  return {
    mode,
    // The dedicated mode implies the requirement; the flag can also stand alone.
    requireCardOnFile: cardForOf(tenant) === 'everyone' || mode === 'card_on_file',
    cardFor: mode === 'card_on_file' ? 'everyone' : cardForOf(tenant),
    holdMinutes: holdMinutesOf(tenant),
    approvalExpiryHours: numOr(b.approvalExpiryHours, DEFAULT_BOOKING_MODE.approvalExpiryHours),
    autoApproveAfterVisits: numOr(b.autoApproveAfterVisits, DEFAULT_BOOKING_MODE.autoApproveAfterVisits),
  };
}

export interface BookingPlanInput {
  tenant: any;
  service: any;
  price: number;
  /** The matched client record, when the booker is recognized. */
  client?: any;
  /** Staff booking on someone's behalf skip approval — they ARE the approval. */
  byStaff?: boolean;
  /** For "a card from new clients only" and "no deposit for returning clients" (RX-01 S3a, S3c): false for someone
   *  who's been in before; unknown counts as new (the booking route checks their visits when either rule applies). */
  isNewClient?: boolean | null;
  /** How many people are booked together (board RX-02 R2): at the business's group size or more, everyone pays their
   *  deposit, a returning client or someone on the no-deposit list included. Only ever asks for more, so it needs no trust. */
  groupSize?: number | null;
  /** Their place in that group: the organizer leaves the card a big group gives when there's no deposit, never a guest.
   *  Only ever takes back what groupSize added, so it needs no trust either. */
  groupRole?: 'organizer' | 'guest' | null;
}

export interface BookingPlan {
  mode: BookingMode;
  /** What the appointment document should be created as. */
  status: 'confirmed' | 'pending_payment' | 'requested';
  depositCents: number;
  chargeTiming: ChargeTiming;
  /** True when the client must complete a payment step to keep the slot. */
  paymentBlocksConfirmation: boolean;
  /** True when a card must be vaulted (no charge now). */
  requiresCardOnFile: boolean;
  /** The card is asked for only because they may be new (cardFor 'new', not yet known to have been in). */
  cardOnlyIfNew?: boolean;
  holdMinutes: number;
  approvalExpiryHours: number;
  /** Plain-language line shown to the CLIENT at the point of decision. */
  clientNotice: string;
  /** Why this plan came out the way it did — for the audit trail and for
   *  the owner staring at an appointment wondering what happened. */
  reason: string;
  /** Video and phone visits: the whole price is paid when booking (not a deposit). */
  fullPayment?: boolean;
  /** The card is asked for because a big group booked a service with no deposit (the organizer's): never "new clients only". */
  groupCard?: boolean;
}

/**
 * THE one resolver. Every surface that needs to know "what happens when this
 * person books this service right now" calls exactly this.
 */
/** Hours a client has to pay after an accepted request's card declines (Settings → Booking). */
export function graceHoursOf(tenant: any): number {
  const v = Number((tenant?.bookingMode || {}).paymentGraceHours);
  return Number.isFinite(v) && v >= 0 ? v : 24;
}

/** Video and phone visits are paid in full when booked (Booking policies; on by default, needs online payments). */
export function remotePaidInFull(tenant: any, service: any, byStaff?: boolean): boolean {
  const w = service?.where;
  return (w === 'online' || w === 'phone') && !byStaff && !service?.collectsOwnPayment && !!tenant?.depositsLive && tenant?.bookingPolicies?.remotePayInFull !== false;
}

/** Extra caution pays the whole price when booking (RX-01 S3c, Settings › Booking): the business chose it, online payments
 *  and Guardian are on, and this client's history (or a manager) asks for caution. Never a renter's service. */
function cautionPaysInFull(input: BookingPlanInput): boolean {
  const { tenant, service, price, client } = input;
  if (service?.collectsOwnPayment || !bookingRulesOf(tenant).cautionPaysInFull || !tenant?.depositsLive || tenant?.guardianProtocolEnabled === false || !(Number(price) > 0)) return false;
  if (client?.noDeposit?.on === true && client?.requireDeposit !== true) return false;   // (on your list: they pay nothing)
  return client?.requireDeposit === true || isPoorHistory(client, tenant);
}

export function resolveBookingPlan(input: BookingPlanInput): BookingPlan {
  const plan0 = resolveBookingPlanInner(input);
  const cfg0 = resolveBookingMode(input.tenant);
  const onlyNew = plan0.requiresCardOnFile && !plan0.groupCard && !input.service?.collectsOwnPayment && cfg0.cardFor === 'new' && !cfg0.requireCardOnFile && input.service?.requireCardOnFile !== true && plan0.mode !== 'card_on_file';
  const plan = onlyNew ? { ...plan0, cardOnlyIfNew: true } : plan0;
  if (!(remotePaidInFull(input.tenant, input.service, input.byStaff) || cautionPaysInFull(input)) || !(plan.depositCents > 0)) return plan;
  // Say "payment", not "deposit" — it's the whole price, and nothing is due later.
  return { ...plan, fullPayment: true, clientNotice: plan.clientNotice.replace(/\bdeposit\b/g, 'payment') };
}

function resolveBookingPlanInner(input: BookingPlanInput): BookingPlan {
  const { tenant, service, price, client, byStaff } = input;

  // ── Layer 0: independent providers collect their own money ────────────────
  // A booth renter's service is THEIR sale, not the studio's. The studio's
  // Stripe must never touch it — no deposit, no card vault, no payment step —
  // so this short-circuits ahead of every other layer, including the guardian.
  // The slot is still really held; only the money moves elsewhere.
  if (service?.collectsOwnPayment) {
    // Their own Stripe is live AND they've set a deposit on this service →
    // collect it ON THEIR ACCOUNT. Any other state (not connected, still in
    // review, no deposit set) falls through to pay-in-person below, which is
    // why a half-onboarded provider can never produce a broken checkout.
    const renterDeposit = Math.round(Number(service?.renterDepositAmount) * 100) || 0;
    if (service?.renterChargesEnabled && renterDeposit > 0) {
      return {
        mode: 'deposit_required',
        status: 'pending_payment',
        depositCents: renterDeposit,
        chargeTiming: 'at_booking',
        paymentBlocksConfirmation: true,
        requiresCardOnFile: false,
        holdMinutes: 15,
        approvalExpiryHours: 0,
        clientNotice: `A $${(renterDeposit / 100).toFixed(2)} deposit holds this appointment. You'll pay the rest to ${service?.providerName || 'your provider'} at your visit.`,
        reason: 'Independent provider — deposit collected on their own account',
      };
    }
    return {
      mode: 'instant',
      status: 'confirmed',
      depositCents: 0,
      chargeTiming: 'never',
      paymentBlocksConfirmation: false,
      requiresCardOnFile: false,
      holdMinutes: 0,
      approvalExpiryHours: 0,
      clientNotice: `You'll pay ${service?.providerName || 'your provider'} directly at your visit.`,
      reason: 'Independent provider — collects payment directly',
    };
  }

  const cfg = resolveBookingMode(tenant);

  // A manager can ask for a deposit from one client (e.g. after a conduct report) — treated like a poor booking history.
  const flagged = client?.requireDeposit === true;
  // (The business's own "strikes allowed", Settings › Booking: more than that is a poor history. Two unless changed.)
  const poorHistory = flagged || isPoorHistory(client, tenant);
  const guardianActive = tenant?.guardianProtocolEnabled !== false;

  let depositCents = computeDepositCents({
    service, price, tenant,
    depositsLive: !!tenant?.depositsLive,
    poorHistory, guardianActive,
  });
  const fullRemote = remotePaidInFull(tenant, service, byStaff) && Number(price) > 0;

  // ── Layer 2/3: overrides that can only ever RELAX or TIGHTEN explicitly ──
  // A service may force its own mode (a $400 full set can demand a deposit in
  // an otherwise instant shop). A client may be trusted past the shop rule —
  // but never past the guardian, which exists precisely for the clients whose
  // history says otherwise.
  let mode = cfg.mode;
  let reason = `Shop default: ${cfg.mode.replace(/_/g, ' ')}`;
  // Video / phone: the whole price, paid to confirm (a request stays a request — charged in full on acceptance).
  if (fullRemote) {
    depositCents = Math.round(Number(price) * 100);
    mode = cfg.mode === 'approval' ? 'approval' : 'deposit_required';
    reason = `${service?.where === 'phone' ? 'Phone' : 'Video'} appointment — paid in full when booked`;
  }

  // By kind of client (RX-01 S3c, lib/booking-rules). Someone who's been in before books without the deposit when the
  // business chose that: never someone whose history (or a manager) asks for one, never a video or phone visit paid in
  // full, and never past a service set to take a deposit itself or paid in full when booked. Not known to have been in
  // counts as new.
  const rules = bookingRulesOf(tenant);
  // A group at the business's size or more always pays (board RX-02 R2): no free pass by kind of client or the list.
  const bigGroup = rules.groupAlwaysPays > 0 && (Number(input.groupSize) || 0) >= rules.groupAlwaysPays;
  let returningFree = false;
  if (rules.returningDeposit === 'none' && input.isNewClient === false && !poorHistory && !fullRemote && !bigGroup && service?.bookingMode !== 'deposit_required' && service?.depositType !== 'full' && depositCents > 0) {
    depositCents = 0; returningFree = true; reason = 'Returning client: no deposit, by your rules';
  }
  // Your no-deposit list (board RX-02, lib/no-deposit): a manager said this client never pays one. Even with a poor
  // history (they stay on the list; Needs you asks), but never a video or phone visit paid in full, a service paid in
  // full when booked, or past a manager's "ask this client for a deposit". They don't wait for approval either.
  const onList = client?.noDeposit?.on === true && !flagged;
  const listFree = onList && !bigGroup;   // (in a big group they pay, though they still never wait for a yes)
  if (listFree && !fullRemote && service?.depositType !== 'full') { depositCents = 0; returningFree = true; reason = 'On your no-deposit list'; }
  if (bigGroup && depositCents > 0 && (onList || (rules.returningDeposit === 'none' && input.isNewClient === false && !poorHistory))) reason = `A group of ${rules.groupAlwaysPays} or more pays the deposit`;
  // A big group booking a service with no deposit of its own (her answer, Dec 11): the business's group percent when it
  // set one, never a deposit the business didn't choose. Otherwise the organizer leaves a card, below.
  if (bigGroup && depositCents === 0 && rules.groupDepositPercent > 0 && tenant?.depositsLive && !fullRemote && Number(price) > 0) {
    depositCents = Math.round(Number(price) * rules.groupDepositPercent); reason = `A group of ${rules.groupAlwaysPays} or more pays ${rules.groupDepositPercent}% when the service has no deposit`;
  }
  // Extra caution pays the whole price when booking, by the business's choice (a request is charged on acceptance).
  const cautionFull = !fullRemote && cautionPaysInFull(input);
  if (cautionFull) { depositCents = Math.round(Number(price) * 100); mode = cfg.mode === 'approval' ? 'approval' : 'deposit_required'; reason = 'Extra caution: paid in full when booked'; }

  const svcMode = service?.bookingMode;
  if (['instant', 'deposit_required', 'card_on_file', 'approval'].includes(svcMode)) {
    mode = svcMode;
    reason = `${service?.name || 'This service'} overrides the shop rule (${String(svcMode).replace(/_/g, ' ')})`;
  }

  // (On the list they never wait for a yes. Something still to pay, a video visit or a service paid in full, is paid to
  // confirm, as anyone's is.)
  if (onList && (mode === 'approval' || (mode === 'deposit_required' && depositCents === 0))) { mode = 'instant'; reason = 'On your no-deposit list'; }
  if (client?.bookingTrust === 'trusted' && !flagged && !(guardianActive && poorHistory)) {
    if (mode === 'approval' || mode === 'deposit_required') {
      mode = 'instant';
      reason = 'Trusted client — books instantly';
    }
  }
  if (guardianActive && poorHistory && mode === 'instant' && depositCents > 0 && !listFree) {
    mode = 'deposit_required';
    reason = 'Booking history requires the deposit up front';
  }
  if (flagged && (mode === 'instant' || mode === 'card_on_file')) {
    mode = depositCents > 0 ? 'deposit_required' : 'approval';
    reason = depositCents > 0 ? 'A manager asked for a deposit from this client' : 'A manager asked to approve this client’s bookings';
  }

  // Staff booking for a client is itself the approval, and the studio does not
  // make itself wait on its own permission.
  if (byStaff && mode === 'approval') {
    mode = depositCents > 0 ? 'instant' : 'instant';
    reason = 'Booked by the studio — no request needed';
  }

  // Paid in full for video / phone wins over any relaxing above (a trusted client, a service's own "instant").
  if (fullRemote && mode !== 'approval') { mode = 'deposit_required'; reason = `${service?.where === 'phone' ? 'Phone' : 'Video'} appointment — paid in full when booked`; }
  // So does extra caution paid in full, over a service's own "instant" or "leave a card".
  if (cautionFull && mode !== 'approval') { mode = 'deposit_required'; reason = 'Extra caution: paid in full when booked'; }
  const money = `$${(depositCents / 100).toFixed(2)}`;

  /* A service may demand a card even when the shop does not (a $400 full set
   * in a walk-in-friendly shop), and a trusted client is never let out of it
   * — the card is the shop's protection, not a punishment to be waived. */
  const cardAlways = cfg.requireCardOnFile || service?.requireCardOnFile === true || mode === 'card_on_file';
  const cardNew = !cardAlways && cfg.cardFor === 'new' && input.isNewClient !== false && !onList;   // (on your list: someone you know)
  // A big group with nothing to pay (her answer, Dec 11): the organizer leaves a card, used only as the business's
  // cancellation and no-show policy says, which the organizer agrees to for everyone in the group. Online payments on.
  const groupCard = bigGroup && depositCents === 0 && input.groupRole !== 'guest' && !!tenant?.depositsLive;
  const cardRequired = cardAlways || cardNew || groupCard;
  const cardLine = groupCard && !cardAlways && !cardNew
    ? ' A card is saved on file for your group; nothing is charged today. It’s only used as our cancellation and no-show policy says, for anyone in your group.'
    : ' A card is saved on file to hold the appointment; nothing extra is charged today.';
  if (groupCard && !cardAlways && !cardNew) reason = `${reason}; a group of ${rules.groupAlwaysPays} or more leaves a card`;
  const g = groupCard ? { groupCard: true } : {};

  switch (mode) {
    case 'approval':
      return { ...g,
        mode, status: 'requested', depositCents,
        chargeTiming: depositCents > 0 ? 'on_approval' : 'never',
        paymentBlocksConfirmation: false,
        requiresCardOnFile: cardRequired,
        holdMinutes: cfg.holdMinutes,
        approvalExpiryHours: cfg.approvalExpiryHours,
        clientNotice: depositCents > 0
          ? (cardRequired
            // Card on file: accepting CHARGES it automatically; a decline gets the
            // business's grace window (Settings → Booking) before the time is released.
            ? `This time is requested, not booked yet. Your card is saved securely and nothing is charged now. If it is accepted, the ${money} deposit is charged to it automatically and you're booked. If that card declines, you'll get a link to pay within ${graceHoursOf(tenant)} hours — otherwise the time is released.`
            : `This time is requested, not booked yet. Nothing is charged now — if it is accepted you will be asked for the ${money} deposit to lock it in.`)
          : ('This time is requested, not booked yet. You will hear back shortly.' + (cardRequired ? cardLine : '')),
        reason,
      };

    case 'deposit_required':
      return { ...g,
        mode,
        status: depositCents > 0 ? 'pending_payment' : 'confirmed',
        depositCents,
        chargeTiming: depositCents > 0 ? 'at_booking' : 'never',
        paymentBlocksConfirmation: depositCents > 0,
        requiresCardOnFile: cardRequired,
        holdMinutes: cfg.holdMinutes,
        approvalExpiryHours: 0,
        clientNotice: (depositCents > 0
          ? `Your slot is held for ${cfg.holdMinutes} minutes. It is confirmed the moment the ${money} deposit goes through.`
          : 'Your time is confirmed.')
          + (cardRequired ? cardLine : ''),
        reason: depositCents > 0 || returningFree ? reason : `${reason} — no deposit is set for this service`,
      };

    case 'card_on_file':
      return {
        mode, status: 'confirmed', depositCents: 0,
        chargeTiming: 'on_penalty',
        paymentBlocksConfirmation: false,
        requiresCardOnFile: true,
        holdMinutes: cfg.holdMinutes,
        approvalExpiryHours: 0,
        clientNotice: 'Your card is saved to hold the appointment — nothing is charged today. It is only used if the visit is missed or cancelled late.',
        reason,
      };

    case 'instant':
    default:
      return { ...g,
        mode: 'instant',
        status: depositCents > 0 ? 'pending_payment' : 'confirmed',
        depositCents,
        chargeTiming: depositCents > 0 ? 'at_booking' : 'never',
        paymentBlocksConfirmation: depositCents > 0,
        requiresCardOnFile: cardRequired,
        holdMinutes: cfg.holdMinutes,
        approvalExpiryHours: 0,
        clientNotice: (depositCents > 0
          ? `A ${money} deposit confirms this time. It goes toward your total.`
          : 'Your time is confirmed.')
          + (cardRequired ? cardLine : ''),
        reason,
      };
  }
}

/** Should this request skip the queue? Kept separate from the plan because it
 *  needs the client's completed-visit count, which only the server has. */
export function shouldAutoApprove(tenant: any, client: any): boolean {
  const cfg = resolveBookingMode(tenant);
  if (cfg.mode !== 'approval' || cfg.autoApproveAfterVisits <= 0) return false;
  const visits = numOr(client?.completedVisits ?? client?.visitCount, 0);
  const bad = numOr(client?.noShowCount, 0) + numOr(client?.cancellationCount, 0);
  return visits >= cfg.autoApproveAfterVisits && bad === 0;
}
