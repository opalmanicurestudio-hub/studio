import { isFrozenHost } from '@/lib/app-origin';
// ─── message-policy.ts ────────────────────────────────────────────────────────
// Which messages go out, and what they say.
//
// Every client-facing send already carries a `kind`. This file turns that
// string into a policy: is this kind switched on for this shop, on this
// channel, and has the owner written their own words for it?
//
// Two hard rules, both about not letting a settings toggle create a lie:
//
//   1. SOME MESSAGES CANNOT BE SWITCHED OFF. If a shop takes someone's money,
//      holds their card, declines their request, or cancels their visit, the
//      person is told — full stop. Silence there is not a preference, it is a
//      shop hiding from its own customer. Those kinds are marked
//      `canDisable: false` and the resolver refuses to disable them no matter
//      what the database says.
//
//   2. A CUSTOM MESSAGE STILL HAS TO CARRY ITS FACTS. Copy overrides are
//      rendered through a token map, and any kind with `requiredTokens` must
//      include them — you can rewrite "your deposit was charged" in your own
//      voice, but you cannot ship a version that omits the amount. Validation
//      happens at edit time (so the owner sees it) AND at send time (so a
//      malformed old override falls back to the built-in copy rather than
//      sending something wrong).
//
// Pure, dependency-free, and safe to import from both a client settings page
// and a server send path.

export type MessageChannel = 'email' | 'sms';

export interface MessageKindDef {
  id: string;
  group: 'Booking' | 'Money' | 'Reminders' | 'Walk-ins' | 'After the visit' | 'Your team' | 'Retail' | 'Renters' | 'Account';
  label: string;
  /** What actually triggers it, in the owner's language. */
  when: string;
  channels: MessageChannel[];
  /** False = a person has a right to this message; the toggle is not offered. */
  canDisable: boolean;
  /** Tokens the copy may use. First is shown as the example. */
  tokens: string[];
  /** Tokens a custom version MUST keep, or it is rejected. */
  requiredTokens: string[];
  /** Why it cannot be disabled — shown in the UI instead of a dead switch. */
  mandatoryNote?: string;

  /* ── Default copy ──────────────────────────────────────────────────────
   * The shipped wording, kept HERE rather than inside the route that sends
   * it. Two consequences that matter: the settings screen can show the owner
   * exactly what goes out today and let them edit that text directly instead
   * of writing from a blank box, and changing the house voice is a change to
   * one file rather than a hunt through a dozen send paths.
   *
   * The voice is professional, and human (docs/message-voice.md): warm,
   * courteous and complete, written the way a kind, polished person talks.
   * One genuine line first, then the facts, then what happens next. */
  defaultSubject: string;
  defaultBody: string;

  /* ── Timing ────────────────────────────────────────────────────────────
   * 'immediate'  fires on the action itself. Nothing to schedule.
   * 'before_event' fires a configurable interval BEFORE a known moment
   *   (the appointment, the expiry date, the rent date).
   * 'after_event' fires an interval AFTER something happened. */
  timing: 'immediate' | 'before_event' | 'after_event';
  /** Default offset in hours for scheduled kinds. Ignored when immediate. */
  defaultOffsetHours?: number;
  /** What the offset is measured from, in the owner's words. */
  offsetAnchor?: string;
  /** Set when this kind's timing is owned by ANOTHER screen. Two controls for
   *  one schedule is how settings start disagreeing with reality, so the
   *  Messages screen shows this sentence and no input. */
  timingOwnedElsewhere?: string;
}

/** The catalog. Adding a kind here is what makes it configurable — a `kind`
 *  string that is not in this list simply sends as written, which keeps
 *  internal/system mail out of the owner's settings screen. */
export const MESSAGE_KINDS: MessageKindDef[] = [
  {
    id: 'booking_confirmation', group: 'Booking', label: 'Booking confirmed',
    when: 'A booking is confirmed online or by staff.',
    channels: ['email', 'sms'], canDisable: true,
    // ({{credit_line}} is their credit, "You have $40.00 of service credit. At checkout it comes off what’s left to pay by
    // itself.", or nothing when they have none: lib/visit-credit.)
    tokens: ['{{client_first}}', '{{service}}', '{{staff}}', '{{when}}', '{{studio}}', '{{link}}', '{{code}}', '{{credit_line}}', '{{address}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'Your {{service}} on {{when}} is confirmed',
    defaultBody: 'Hi {{client_first}},\n\nThank you for booking with us. Your {{service}} with {{staff}} is confirmed for {{when}}, and we\'re looking forward to seeing you.\n\n{{credit_line}}\n\nYour confirmation code is {{code}}. You can manage your appointment or check in here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'booking_hold', group: 'Booking', label: 'Slot held, deposit needed',
    when: 'A booking is waiting on a deposit before it is confirmed.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They are holding a time that is not theirs yet — they have to be told what is needed.',
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Please complete your booking for {{service}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for choosing us. We\'re holding {{when}} for your {{service}}.\n\nYour booking will be confirmed as soon as the {{amount}} deposit is paid. You can pay securely here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'booking_request', group: 'Booking', label: 'Request received',
    when: 'Approval mode: a client asks for a time.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{amount}}', '{{studio}}', '{{link}}'],
    requiredTokens: [],
    defaultSubject: 'We\'ve received your request for {{service}} on {{when}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for your request for {{service}} on {{when}}. We\'ll be in touch shortly to confirm it or suggest another time.\n\nPlease note that this time isn\'t booked yet, and nothing has been charged.',
    timing: 'immediate',
  },
  {
    id: 'request_accepted', group: 'Booking', label: 'Request accepted',
    when: 'You accept a booking request.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They asked for a time and are waiting on the answer.',
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{amount}}', '{{link}}', '{{studio}}', '{{address}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'Your {{service}} on {{when}} is confirmed',
    defaultBody: 'Hi {{client_first}},\n\nGood news! Your appointment request for {{when}} is confirmed, and we\'re looking forward to seeing you.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    /* An ACCEPTED request whose card declined and whose payment deadline
     * (Settings → Booking: "You accept but their card does not go through")
     * passed. The time is released; the client had it in their calendar. */
    id: 'payment_not_received', group: 'Booking', label: 'Time released — payment not received',
    when: 'You accepted a request, the card on file declined, and the deposit wasn’t paid by your deadline — so the time is released.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They were expecting this appointment. Releasing it without telling them means they arrive to no booking.',
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'Your {{service}} appointment time has been released',
    defaultBody: 'Hi {{client_first}},\n\nWe didn\'t receive the deposit for your {{service}} on {{when}}, so we\'ve had to release your appointment time. We\'re sorry about that. Nothing has been charged.\n\nWhat happens next: there\'s nothing you need to do. We\'d love to see you another time, and you can book a new appointment here: {{link}}\n\nIf you have any questions, please get in touch. We\'re happy to help.',
    timing: 'immediate',
  },
  {
    /* The client cancelled from their link, then tapped "Undo" within 15 minutes. */
    id: 'cancellation_undone', group: 'Booking', label: 'Cancellation undone',
    when: 'A client cancels from their link and taps “Undo” within 15 minutes, while the time is still free.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They were just told it was canceled. This confirms it is back on.',
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{studio}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'Your {{service}} on {{when}} is still booked',
    defaultBody: 'Hi {{client_first}},\n\nWe\'ve undone your cancellation, so your {{service}} on {{when}} is still booked. We\'re looking forward to seeing you.',
    timing: 'immediate',
  },
  {
    id: 'appointment_cancelled', group: 'Booking', label: 'Appointment canceled',
    when: 'A visit is canceled — by the client from their link, or by your team. Says what happened to any fee and deposit, in your policy wording.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They need to know their time is gone — and what, if anything, it cost them.',
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{outcome}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{outcome}}'],
    defaultSubject: 'Your appointment at {{studio}} has been canceled',
    defaultBody: 'Hi {{client_first}},\n\nYour appointment on {{when}} has been canceled. Thank you for letting us know.\n\n{{outcome}}\n\nWhat happens next: there\'s nothing else you need to do. Whenever you\'re ready, you can book a new time here: {{link}}\n\nIf you have any questions, please get in touch. We\'re happy to help.',
    timing: 'immediate',
  },
  {
    id: 'cancellation', group: 'Booking', label: 'We missed you (no-show)',
    when: 'A provider confirms a no-show from their notification.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{fee}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'We missed you at {{studio}}',
    defaultBody: 'Hi {{client_first}},\n\nWe missed you at your appointment on {{when}}, and we hope everything is all right.\n\n{{fee}}\n\nWhat happens next: there\'s nothing you need to do right now. Whenever you\'re ready, we\'d be glad to see you again.\n\nIf you have any questions, please get in touch. We\'re happy to help.',
    timing: 'immediate',
  },
  {
    id: 'appointment_cancelled_closure', group: 'Booking', label: 'Canceled — the studio is closed',
    when: 'A flood, fire, power loss or forced closure means the studio cannot open, and bookings on those days are canceled from the interruption record.',
    channels: ['email', 'sms'], canDisable: false,
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{reason}}', '{{refund_line}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{when}}', '{{refund_line}}', '{{link}}'],
    defaultSubject: 'Your appointment on {{when}} is canceled because {{studio}} is closed',
    defaultBody: 'Hi {{client_first}},\n\nWe\'re sorry to let you know that we\'re unexpectedly closed ({{reason}}), so we\'ve had to cancel your {{service}} on {{when}}. We know this is disappointing, and we apologize.\n\n{{refund_line}}\n\nWhat happens next: there\'s nothing you need to do. We\'d love to see you as soon as we reopen, and you can choose a new time here: {{link}}\n\nIf you have any questions, please get in touch. We\'re happy to help.',
    timing: 'immediate',
  },
  {
    /* The only cancel in the app that a MANAGER starts. Until this kind
     * existed, resolveIssue() wrote status: 'cancelled' and sent nothing at
     * all — somebody kept that time free and then turned up to a shop that
     * was not expecting them. canDisable is false for the same reason the
     * decline notice is. */
    id: 'appointment_cancelled_no_cover', group: 'Booking', label: 'Canceled — nobody could cover it',
    when: 'A provider cannot take a booking and no one else is able to cover it, so the studio cancels.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'This person has your time in their calendar. Not telling them is the one unforgivable version of this feature.',
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{reason}}', '{{refund_line}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'An update about your appointment on {{when}}',
    defaultBody: 'Hi {{client_first}},\n\nWe\'re sorry to let you know that we\'ve had to cancel your {{service}} on {{when}}, as we\'re no longer able to take it. We know this is frustrating, and we apologize.\n\n{{refund_line}}\n\nWhat happens next: there\'s nothing you need to do. We\'d be glad to see you another time, and you can choose a new time here: {{link}}, or get in touch and we\'ll help you find one.',
    timing: 'immediate',
  },
  {
    id: 'request_declined', group: 'Booking', label: 'Request declined',
    when: 'You decline a booking request, or it expires unanswered.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'Somebody is keeping that time free for you. Not telling them is the one unforgivable version of this feature.',
    tokens: ['{{client_first}}', '{{when}}', '{{reason}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Your appointment request for {{when}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for your request. Unfortunately, we aren\'t able to take {{when}}, and we\'re sorry about that.\n\n{{reason}}\n\nWhat happens next: nothing has been charged, and there\'s nothing you need to do. We\'d still love to see you, and you can choose another time here: {{link}}',
    timing: 'immediate',
  },
  {
    /* A decline can mean two very different things, and sending "here are
     * other times" to someone you are declining as a CLIENT is worse than
     * saying nothing — it reads as a brush-off and invites a booking you will
     * decline again. So the studio picks which one it is, and the wording
     * follows. */
    id: 'request_declined_final', group: 'Booking', label: 'Declined — not taking this booking',
    when: 'You decline and do NOT want the client to try another time (not taking new clients, not a service you offer, not a fit).',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They are holding time open for an answer. Saying nothing is worse than saying no.',
    tokens: ['{{client_first}}', '{{when}}', '{{reason}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Your booking request',
    defaultBody: 'Hi {{client_first}},\n\nThank you for thinking of us. Unfortunately, we aren\'t able to accept this booking.\n\n{{reason}}\n\nNothing has been charged. We truly appreciate your interest.',
    timing: 'immediate',
  },
  {
    /* The only STAFF-facing kind in the catalog. Approval mode is only a good
     * experience for the client when the answer is fast, and "fast" cannot
     * depend on the owner happening to open the app. This fires the moment a
     * request lands. Disableable, because a busy shop may prefer the daily
     * digest — but on by default, because the alternative is a client waiting
     * on silence. */
    id: 'staff_new_request', group: 'Booking', label: 'Alert me: new booking request',
    when: 'A client sends a booking request in approval mode. Sent to you, not the client.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'New booking request: {{service}} on {{when}}',
    defaultBody: 'Action needed: {{client_first}} has requested {{service}} on {{when}}.\n\nPlease accept or decline the request here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'forms_reminder', group: 'Reminders', label: 'Forms still to finish',
    when: 'The evening before a client’s forms are due, only if something is still left.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{service}}', '{{staff}}', '{{what}}', '{{when}}', '{{due}}', '{{then}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    timingOwnedElsewhere: 'It goes out at 6 PM the evening before the forms are due (a day before the visit). Turn it on or off under Automations \u2192 Remind clients to finish their forms.',
    defaultSubject: 'Before your visit {{when}}',
    defaultBody: 'Hi {{client_first}}, before your {{service}} with {{staff}} on {{when}}, we still need the following: {{what}}. Please complete everything by {{due}}. {{then}} You can do it here: {{link}}',
    timing: 'before_event',
    defaultOffsetHours: 24,
    offsetAnchor: 'when the forms are due',
  },
  {
    // Two days before a visit, and the morning of it, only when something is still left (lib/come-prepared).
    id: 'visit_prepare', group: 'Reminders', label: 'Getting ready for their visit',
    when: 'Two days before a visit, and the morning of it, only if something is still left: forms, a deposit, a card, a photo, questions, or confirming they’re coming.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{asks}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    timingOwnedElsewhere: 'It goes two days before the visit and the morning of it, only when something is still left, and not when they were asked a few hours before. Turn it on or off under Automations \u2192 Ask for what\u2019s still needed before a visit.',
    defaultSubject: 'Getting ready for your visit with {{studio}}',
    defaultBody: 'Hi {{client_first}}, to be all set for your visit with {{studio}} on {{when}}, could you please {{asks}}? It takes a minute: {{link}}',
    timing: 'before_event',
    defaultOffsetHours: 48,
    offsetAnchor: 'the visit',
  },
  {
    id: 'forms_done', group: 'Reminders', label: 'Forms done, thank you',
    when: 'A client who was reminded finishes everything their visit needs.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{service}}', '{{staff}}', '{{when}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Thank you for completing your forms',
    defaultBody: 'Hi {{client_first}}, thank you for completing your forms. Everything is ready for your {{service}} with {{staff}} on {{when}}. We\'re looking forward to seeing you.',
    timing: 'immediate',
  },
  {
    id: 'appointment_reminder', group: 'Reminders', label: 'Appointment reminder',
    when: 'Ahead of the visit, on your reminder schedule.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{staff}}', '{{link}}', '{{studio}}', '{{address}}'],
    requiredTokens: ['{{when}}'],
    timingOwnedElsewhere: 'Reminder timing (how many days ahead, and the hour it goes out) is set under Automations \u2192 Reminders, so the schedule stays in one place.',
    defaultSubject: 'Reminder: your {{service}} on {{when}}',
    defaultBody: 'Hi {{client_first}},\n\nWe\'re looking forward to seeing you for your {{service}} with {{staff}} on {{when}}.\n\nIf anything changes, you can manage your appointment here: {{link}}',
    timing: 'before_event',
    defaultOffsetHours: 24,
    offsetAnchor: 'the appointment start time',
  },
  {
    id: 'deposit_charged', group: 'Money', label: 'Deposit charged',
    when: 'A deposit is taken from a card on file.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'You moved money. A charge nobody was told about is how chargebacks start.',
    tokens: ['{{client_first}}', '{{amount}}', '{{when}}', '{{service}}', '{{paid_at}}', '{{reference}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Deposit received: {{amount}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you. We\'ve charged your {{amount}} deposit for your {{service}} on {{when}} to your card on file.\n\nIt will go toward your total on the day of your appointment.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'deposit_failed', group: 'Money', label: 'Card declined',
    when: 'A card on file is declined.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They think they are paid up. Only this message tells them otherwise.',
    tokens: ['{{client_first}}', '{{amount}}', '{{when}}', '{{link}}', '{{studio}}', '{{card_issue}}', '{{hold_until}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Payment needed to confirm your appointment: {{amount}}',
    defaultBody: 'Hi {{client_first}},\n\nWe weren\'t able to process the {{amount}} deposit on the card we have on file.\n\n{{card_issue}}\n\nWe\'re still holding your appointment time until {{hold_until}}. To confirm it, please complete your payment here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'fee_charged', group: 'Money', label: 'Cancellation or no-show fee charged',
    when: 'A late-cancel, no-show, or reschedule fee is charged to a card on file.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'You moved money. A charge nobody was told about is how chargebacks start.',
    tokens: ['{{client_first}}', '{{amount}}', '{{when}}', '{{service}}', '{{fee_reason}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'A {{amount}} fee has been charged to your card on file',
    defaultBody: 'Hi {{client_first}},\n\nWe wanted to let you know that, under our booking policy, a {{fee_reason}} of {{amount}} has been charged to your card on file for your {{service}} on {{when}}.\n\nIf you have any questions, please reply to this message and we\'ll be happy to help.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    // (lib/released-credit-server: only when the business gives credits for released time. {{when}} is "Saturday,
    // December 13 at 3:00 PM"; {{ends_part}} is " It can be used until June 13, 2027." or nothing.)
    id: 'released_credit', group: 'Money', label: 'Service credit for rebooked time',
    when: 'Time a client gave back late is booked by someone else and paid, so part of what they paid comes back as a service credit.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{amount}}', '{{when}}', '{{ends_part}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'A {{amount}} service credit from {{studio}}',
    defaultBody: 'Hi {{client_first}},\n\nThe time you gave back on {{when}} has been booked, so {{amount}} of what you paid for it is now on your account as a service credit. It comes off the services at your next visit.{{ends_part}} If a payment it came from is later refunded or canceled, it’s adjusted to match, and anything you’ve already used stays yours.\n\n{{studio}}',
    timing: 'immediate',
  },
  {
    // (lib/released-credit-server tellLoweredCredits: an hour after a refund or a void left it lower than she was told,
    // so a mistake fixed straight away never sends it, and only when "Service credit for rebooked time" is on. {{amount}}
    // is what's left of it to use; {{reason}} is "a payment it came from was refunded" or "a payment it came from was
    // voided".)
    id: 'released_credit_lowered', group: 'Money', label: 'Service credit for rebooked time changed',
    when: 'A refund or a void lowers a service credit for rebooked time that the client was already told about.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{amount}}', '{{when}}', '{{reason}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Your service credit from {{studio}} has changed',
    defaultBody: 'Hi {{client_first}},\n\nThe service credit for the time you gave back on {{when}} has changed: you now have {{amount}} of it to use, because {{reason}}. Anything you’ve already used stays yours.\n\n{{studio}}',
    timing: 'immediate',
  },
  {
    id: 'balance_outstanding', group: 'Money', label: 'Balance owing',
    when: 'A fee could not be collected and is recorded as owing, or a balance is still unpaid.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{amount}}', '{{fee_reason}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Balance due on your account: {{amount}}',
    defaultBody: 'Hi {{client_first}},\n\nWe wanted to let you know that there\'s a balance of {{amount}} on your account for {{fee_reason}}.\n\nYou can settle it securely here, or at your next visit, whichever is easier for you: {{link}}',
    timing: 'after_event',
    defaultOffsetHours: 48,
    offsetAnchor: 'the balance being recorded',
  },
  {
    id: 'appointment_rescheduled', group: 'Booking', label: 'Appointment moved',
    when: 'An appointment is moved to a new time.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They will otherwise arrive at the old time.',
    tokens: ['{{client_first}}', '{{service}}', '{{when}}', '{{old_when}}', '{{amount}}', '{{link}}', '{{studio}}', '{{address}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'Your {{service}} is now {{when}}',
    defaultBody: 'Hi {{client_first}},\n\nYour {{service}} is now on {{when}}. Your previous time was {{old_when}}.\n\nWhat happens next: there\'s nothing else you need to do, and we look forward to seeing you then. If you need to make another change, you can do it here: {{link}}\n\nIf you have any questions, please get in touch. We\'re happy to help.',
    timing: 'immediate',
  },
  {
    // Told from Today or the Front desk ("Tell Mia"), or by the delay check on its own (lib/delay-tick). The desk can
    // change the words in the moment, and keep them for next time (design board N, part three).
    id: 'visit_running_late', group: 'Booking', label: 'Running behind',
    when: 'A client is told their visit will start late, from Today or the Front desk, or on its own when you let it.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They would otherwise wait without knowing why.',
    tokens: ['{{client_first}}', '{{late}}', '{{old_time}}', '{{new_time}}', '{{staff}}', '{{with_staff}}', '{{choice_line}}', '{{studio}}'],
    requiredTokens: ['{{new_time}}'],
    defaultSubject: 'An update on your appointment time from {{studio}}',
    defaultBody: 'Hi {{client_first}}, we\'re running about {{late}} behind today, and we\'re sorry for the wait. Your {{old_time}} appointment {{with_staff}} is now expected to start at about {{new_time}}, so there\'s no need to rush. Thank you for your patience. {{choice_line}}',
    timing: 'immediate',
  },
  {
    id: 'provider_late', group: 'Booking', label: 'Provider running late',
    when: 'A provider says they’re running behind, from the planner, a visit or the front desk, or a service runs over. Each client after them who moves is told, and can keep their time, reschedule or cancel at no charge.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They would otherwise wait without knowing why, and the new time may not work for them.',
    tokens: ['{{client_first}}', '{{staff}}', '{{late}}', '{{new_time}}', '{{wait_credit}}', '{{studio}}'],
    requiredTokens: ['{{new_time}}'],
    defaultSubject: '{{studio}}: an update on your appointment today',
    defaultBody: 'Hi {{client_first}}, {{staff}} is running about {{late}} behind schedule today, so your appointment is now expected to start at about {{new_time}}. We\'re sorry for the wait, and thank you for your patience. What happens next: to keep your appointment, there\'s nothing you need to do. If the new time doesn\'t work for you, you\'re welcome to reschedule or cancel at no charge using your visit link. {{wait_credit}}',
    timing: 'immediate',
  },
  {
    // The provider (or the desk) can't keep the later time a client said yes to (lib/new-time-server): they choose a
    // new time on their visit link, with no fee, since we asked.
    id: 'new_time_not_kept', group: 'Booking', label: 'New time can’t be kept',
    when: 'A client said yes to a later time while their provider was running behind, and your team couldn’t keep it after all.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They would otherwise come at a time that’s no longer held for them.',
    tokens: ['{{client_first}}', '{{new_time}}', '{{staff}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: '{{studio}}: choosing a new time',
    defaultBody: 'Hi {{client_first}}, we’re sorry: we can’t keep {{new_time}} for you after all. Please choose a new time on your visit link, with no fee, or cancel at no charge: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'visit_request', group: 'Booking', label: 'What’s still needed',
    when: 'Someone on your team sends a client what’s still needed before their visit, like forms, photos, a card or a deposit, from the visit.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when someone on your team sends it.',
    tokens: ['{{client_first}}', '{{asks}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Before your visit with {{studio}}',
    defaultBody: 'Hi {{client_first}}, before your visit with {{studio}} on {{when}}, could you please {{asks}}? It takes a minute: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'visit_link', group: 'Booking', label: 'Their visit link',
    when: 'A client is sent the link to their visit, after a phone booking or an accepted request, when nothing else is needed.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'Their visit link is how they check in, say they’re running late or make a change.',
    tokens: ['{{client_first}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Your visit with {{studio}}',
    defaultBody: 'Hi {{client_first}}, here is the link for your visit with {{studio}} on {{when}}. You can check in, let us know if you’re running late, or make a change: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'cancel_fee_link', group: 'Money', label: 'Canceled, with a fee to settle',
    when: 'A visit is canceled and a fee applies under your booking policy, from a phone call: the link has the details and how to settle it.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They’re owed the details of a fee before they pay it.',
    tokens: ['{{client_first}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'About your appointment with {{studio}}',
    defaultBody: 'Hi {{client_first}}, your appointment with {{studio}} has been canceled and a fee applies under our booking policy. The details, and how to settle it, are here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'where_are_you', group: 'Booking', label: 'Where are you?',
    when: 'Someone on your team checks on a client who isn’t here yet for today’s visit, from the visit. It opens 15 minutes before their time.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when someone on your team sends it.',
    tokens: ['{{client_first}}', '{{time}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Are you on your way to {{studio}}?',
    defaultBody: 'Hi {{client_first}}, we’re ready for your {{time}} appointment at {{studio}} and wanted to check you’re on your way. If you’re running late or can’t make it, you can let us know here: {{link}}',
    timing: 'immediate',
  },
  {
    // From Arrivals (lib/quick-message): how to find the business on the day.
    id: 'way_in', group: 'Booking', label: 'The way in',
    when: 'Someone on your team sends a client how to find you on the day of their visit: where to park, the entrance and the suite, with their visit link for the photos and video. From Arrivals.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when someone on your team sends it.',
    tokens: ['{{client_first}}', '{{where}}', '{{parking}}', '{{entrance}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'How to find {{studio}}',
    defaultBody: 'Hi {{client_first}}, here’s how to find us: {{where}}. {{parking}} {{entrance}} More on your visit page: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'ready_for_you', group: 'Booking', label: 'Ready for you',
    when: 'A client has checked in and is waiting, nearby or outside, and their provider is ready. Someone on your team sends it from the visit.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when someone on your team sends it.',
    tokens: ['{{client_first}}', '{{staff}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: '{{staff}} is ready for you',
    defaultBody: 'Hi {{client_first}}, {{staff}} is ready for you now. Please come on in, and thank you for waiting. {{studio}}',
    timing: 'immediate',
  },
  {
    id: 'at_risk', group: 'Booking', label: 'Your visit is at risk',
    when: 'A client isn’t here yet and the grace time in your booking policy is nearly over. Someone on your team sends it from the visit, or from the suggestion on Today.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when someone on your team sends it.',
    tokens: ['{{client_first}}', '{{time}}', '{{until}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{link}}', '{{until}}'],
    defaultSubject: 'We’re holding your {{time}} appointment',
    defaultBody: 'Hi {{client_first}}, we haven’t seen you yet for your {{time}} appointment at {{studio}}, and we can hold it until {{until}}. If you can’t make it by then, please let us know here and we’ll help you find another time: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'wait_outside', group: 'Booking', label: 'Our waiting area is full',
    when: 'Your waiting area is full and someone on your team asks a client who has a while to go to wait outside or nearby, from the visit or from the suggestion on Today. They keep their place and are told when it’s their turn.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when someone on your team sends it.',
    tokens: ['{{client_first}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Our waiting area is full right now',
    defaultBody: 'Hi {{client_first}}, our waiting area at {{studio}} is full right now. You’re welcome to wait outside or nearby, and we’ll let you know as soon as it’s your turn. You keep your place, and you can follow along here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'full_visit', group: 'Booking', label: 'We can fit your full visit',
    when: 'A client is running late past your grace time, and their full visit would run into their provider’s own cleanup, break or end of day. Their provider chooses to fit them in anyway and sends it from the visit. The client taps to keep their full visit.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when their provider sends it.',
    tokens: ['{{client_first}}', '{{staff}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: '{{staff}} can fit your full visit',
    defaultBody: 'Hi {{client_first}}, good news: {{staff}} can fit your full visit today after all. If you’d like to keep it, please tap here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'text_way', group: 'Booking', label: 'They’re on their way',
    when: 'A client texts that they’re on their way to today’s visit. It’s noted on their visit, as if they tapped “I’m on my way” on their link, their provider is told, and this goes back.',
    channels: ['sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{staff}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Thanks for letting us know',
    defaultBody: 'Hi {{client_first}}, thank you for letting us know. {{staff}} knows you’re on your way, and we’ll see you soon.',
    timing: 'immediate',
  },
  {
    id: 'text_kept', group: 'Booking', label: 'Their time is kept',
    when: 'A provider is running late and a client texts back that the new time works. It’s kept, as if they tapped “Keep my time” on their link, with any thank-you credit you give, and this goes back.',
    channels: ['sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{new_time}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Your time is kept',
    defaultBody: 'Hi {{client_first}}, thank you. Your time is kept, and we’ll see you at about {{new_time}}.',
    timing: 'immediate',
  },
  {
    id: 'tidy_ask', group: 'Booking', label: 'Come in earlier?',
    when: 'A time opens earlier today and someone on your team offers it to a client, from the visit (Come earlier) or with Tidy my day. Their new time is held until they answer, and nothing moves unless they say yes.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when someone on your team asks.',
    tokens: ['{{client_first}}', '{{new_time}}', '{{old_time}}', '{{service}}', '{{staff}}', '{{by}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}', '{{new_time}}'],
    defaultSubject: 'An earlier time with {{studio}}',
    defaultBody: 'Hi {{client_first}}, {{staff}} has an earlier opening today. Would you like to come in at {{new_time}} instead of {{old_time}}? Your {{service}} and its price will stay the same. If not, there’s nothing you need to do, and your appointment stays as it is. If so, please let us know by {{by}} here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'tidy_ask_day', group: 'Booking', label: 'Move to another time?',
    when: 'Tidy my day asks a client whether they’d move their visit to a time on another day, to close a gap or clear a light day. Their new time is held until they answer, and nothing moves unless they say yes.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It goes only when someone on your team asks.',
    tokens: ['{{client_first}}', '{{new_time}}', '{{old_time}}', '{{service}}', '{{staff}}', '{{by}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}', '{{new_time}}'],
    defaultSubject: 'Could you move your visit with {{studio}}?',
    defaultBody: 'Hi {{client_first}}, would it suit you to move your {{service}} with {{staff}} from {{old_time}} to {{new_time}}? Everything else will stay the same. If not, there’s nothing you need to do, and your appointment stays as it is. If so, please let us know by {{by}} here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'tidy_done', group: 'Booking', label: 'Their new time is confirmed',
    when: 'A client says yes to coming in earlier, or to another time, and their visit moves.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They said yes, so they’re owed their new time.',
    tokens: ['{{client_first}}', '{{new_time}}', '{{service}}', '{{staff}}', '{{studio}}'],
    requiredTokens: ['{{new_time}}'],
    defaultSubject: 'Your new time with {{studio}}',
    defaultBody: 'Hi {{client_first}}, thank you so much for being flexible. Your {{service}} with {{staff}} is now confirmed for {{new_time}}. We’re looking forward to seeing you.',
    timing: 'immediate',
  },
  {
    id: 'tidy_nochange', group: 'Booking', label: 'No change needed after all',
    when: 'A client said yes to moving, but the move wasn’t needed after all, so their visit stays as it was.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They said yes, so they’re told their visit stays as it was.',
    tokens: ['{{client_first}}', '{{old_time}}', '{{service}}', '{{staff}}', '{{studio}}'],
    requiredTokens: ['{{old_time}}'],
    defaultSubject: 'Your visit with {{studio}} stays as it is',
    defaultBody: 'Hi {{client_first}}, thank you for agreeing to move. As it turns out, we won’t need to change your appointment after all, so your {{service}} with {{staff}} will stay at its original time, {{old_time}}. We’re sorry for any confusion.',
    timing: 'immediate',
  },
  {
    id: 'rent_charge_upcoming', group: 'Renters', label: 'Rent charge coming up',
    when: 'Ahead of an automatic rent charge, on the cadence for that renter.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{amount}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Upcoming rent charge of {{amount}} on {{when}}',
    defaultBody: 'Hi {{renter_first}},\n\nThis is a reminder that your rent of {{amount}} will be charged to your card on file on {{when}}.\n\n{{link}}',
    timing: 'before_event',
    defaultOffsetHours: 72,
    offsetAnchor: 'the charge date',
  },
  {
    id: 'rent_receipt', group: 'Renters', label: 'Rent receipt',
    when: 'A rent payment is received — autopay, online, or at the front desk.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{amount}}', '{{when}}', '{{details}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Rent received: {{amount}}',
    defaultBody: 'Hi {{renter_first}},\n\nWe received your rent payment of {{amount}} on {{when}}. {{details}} Thank you.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'renter_refund', group: 'Renters', label: 'Refund to card',
    when: 'Money goes back to a renter’s card: a refund you make from their account, one made in Stripe, or a payment their bill didn’t need.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'Money is going back to their card. They need to know how much, to which card, and why.',
    tokens: ['{{renter_first}}', '{{amount}}', '{{card}}', '{{what}}', '{{reason}}', '{{details}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Refund: {{amount}} back to your card',
    defaultBody: 'Hi {{renter_first}},\n\nWe have refunded {{amount}} to {{card}} for {{what}}. {{reason}} {{details}} It usually shows on your statement within 5 to 10 business days, depending on your bank.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'renter_charge', group: 'Renters', label: 'Agreed charge',
    when: 'An agreed charge from your policy (a lost key, extra cleaning) is taken from a renter’s card on file.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'You took money from their card. A charge nobody was told about is how chargebacks start.',
    tokens: ['{{renter_first}}', '{{amount}}', '{{what}}', '{{card}}', '{{reason}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}', '{{what}}'],
    defaultSubject: 'Receipt: {{amount}} for {{what}}',
    defaultBody: 'Hi {{renter_first}},\n\nWe have charged {{amount}} to {{card}} for {{what}}, as set out in your rental agreement. {{reason}} If you have a question about it, reply to this message.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'deposit_notice', group: 'Renters', label: 'Security deposit',
    when: 'A renter’s security deposit is received, partly kept, returned, or applied to what they owe.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It’s their money you’re holding. A written account of what happened to it, with every deduction and its reason, is what settles a deposit dispute.',
    tokens: ['{{renter_first}}', '{{what}}', '{{headline}}', '{{details}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{headline}}'],
    defaultSubject: 'Your security deposit: {{what}}',
    defaultBody: 'Hi {{renter_first}},\n\n{{headline}} {{details}}\n\nYou can see your deposit and every line of your account in your portal: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'renter_charge_added', group: 'Renters', label: 'Charge added',
    when: 'You add a charge to a renter’s account by hand (a lost key, extra supplies), to pay with their rent.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They owe it. A charge nobody was told about turns into a dispute later.',
    tokens: ['{{renter_first}}', '{{amount}}', '{{what}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}', '{{what}}'],
    defaultSubject: 'A charge was added to your account: {{amount}}',
    defaultBody: 'Hi {{renter_first}},\n\nWe added a charge of {{amount}} to your account for {{what}}, due {{when}}. You can pay it with your rent. If you have a question about it, reply to this message.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'rent_pay_link', group: 'Renters', label: 'Pay link',
    when: 'You email a renter what they owe, with a link to pay it, from the Rent page.',
    channels: ['email'], canDisable: false,
    tokens: ['{{renter_first}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}', '{{amount}}'],
    defaultSubject: '{{amount}} to pay to {{studio}}',
    defaultBody: 'Hi {{renter_first}},\n\nThis is what\u2019s open on your account with {{studio}}: {{amount}}. You can see each bill and pay by card in your portal.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'renter_credit', group: 'Renters', label: 'Waived or credited',
    when: 'You waive a late fee, a rent bill or a charge, or give a renter credit (like banked days off).',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{headline}}', '{{details}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{headline}}'],
    defaultSubject: 'Good news about your account',
    defaultBody: 'Hi {{renter_first}},\n\n{{headline}} {{details}}\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'tuition_receipt', group: 'Money', label: 'Tuition receipt',
    when: 'A tuition payment is taken at the front desk.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{student_first}}', '{{amount}}', '{{when}}', '{{details}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Tuition payment received: {{amount}}',
    defaultBody: 'Hi {{student_first}},\n\nWe received your tuition payment of {{amount}} on {{when}}. {{details}} Thank you.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'find_booking', group: 'Booking', label: 'Find my booking',
    when: 'A client asks for their booking links on your booking page (only sent to the phone or email they typed).',
    channels: ['email', 'sms'], canDisable: false,
    tokens: ['{{client_first}}', '{{visits}}', '{{studio}}'],
    requiredTokens: ['{{visits}}'],
    defaultSubject: 'Your visits with {{studio}}',
    defaultBody: 'Hi {{client_first}},\n\nHere are your upcoming visits. Each link lets you see, change or cancel it:\n\n{{visits}}',
    timing: 'immediate',
  },
  {
    // (Was fixed wording in the kiosk's check-in; customizable since round W2i.)
    id: 'checkin_link', group: 'Booking', label: 'Forms at check-in',
    when: 'A booked client checks in at the kiosk with forms still to sign: the link to finish them while they wait.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They need it to sign their forms before the visit.',
    tokens: ['{{client_first}}', '{{whose}}', '{{forms}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Before {{whose}} visit: {{forms}} to finish',
    // ({{whose}} is "your", or "Ana’s" when it goes to the person checking a guest in; {{forms}} is "your form" or "their 2 forms".)
    defaultBody: 'Hi {{client_first}}, before {{whose}} visit today, please complete {{forms}} using this link: {{link}}',
    timing: 'immediate',
  },
  {
    // (Was fixed wording in the waitlist's sender; customizable since round M1b. Sent by hand, so it opens first.)
    id: 'waitlist_opening', group: 'Booking', label: 'A spot opened up',
    when: 'Someone on your waitlist is told a spot opened, when your team chooses to tell them.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It only goes when someone on your team chooses to send it.',
    tokens: ['{{client_first}}', '{{service_part}}', '{{studio}}', '{{when_part}}', '{{hold_line}}'],
    requiredTokens: [],
    defaultSubject: 'A spot just opened up at {{studio}}',
    // ({{service_part}} is " for your Gel manicure" or nothing; {{when_part}} is " on Sat, Dec 13 at 1:00 pm" or nothing;
    // {{hold_line}} is "It’s held for you for 15 minutes." or nothing.)
    defaultBody: 'Hi {{client_first}}, a spot just opened up{{service_part}} at {{studio}}{{when_part}}. {{hold_line}} Reply or give us a call and we’ll get you in.',
    timing: 'immediate',
  },
  {
    id: 'online_purchase', group: 'Money', label: 'Bought online',
    when: 'A client buys a membership or package on your booking page.',
    channels: ['email', 'sms'], canDisable: false,
    tokens: ['{{client_first}}', '{{item}}', '{{amount}}', '{{details}}', '{{studio}}'],
    requiredTokens: ['{{item}}', '{{amount}}', '{{details}}'],
    defaultSubject: 'You’re all set: {{item}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for buying {{item}} ({{amount}}). {{details}}\n\n{{studio}}',
    timing: 'immediate',
  },
  {
    id: 'account_payment_reversed', group: 'Money', label: 'Payment reversed',
    when: 'A rent or tuition payment taken at the front desk is voided.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'Money they thought was paid isn’t any more — they need to know.',
    tokens: ['{{first}}', '{{amount}}', '{{what}}', '{{when}}', '{{details}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'A payment of {{amount}} has been reversed',
    defaultBody: 'Hi {{first}},\n\nPlease note that the {{amount}} {{what}} payment from {{when}} has been reversed and no longer counts toward your account. {{details}} We apologize for any confusion.\n\nIf you have any questions, please reply to this message.',
    timing: 'immediate',
  },
  {
    id: 'pay_link', group: 'Money', label: 'Payment link',
    when: 'The front desk sends someone a link to pay what they owe.',
    channels: ['email', 'sms'], canDisable: false,
    tokens: ['{{first}}', '{{amount}}', '{{what}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Your secure payment link from {{studio}}',
    defaultBody: 'Hi {{first}},\n\nHere is your secure link to pay {{amount}} for {{what}}: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'autopay_invite', group: 'Money', label: 'Set up autopay',
    when: 'The front desk sends someone the link to turn on autopay.',
    channels: ['email', 'sms'], canDisable: false,
    tokens: ['{{first}}', '{{what}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Set up autopay with {{studio}}',
    defaultBody: 'Hi {{first}},\n\nHere is your link to save a card and set up autopay for your {{what}}. Payments will be charged automatically on each due date, and you can turn autopay off at any time: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'rent_failed', group: 'Renters', label: 'Rent payment failed',
    when: 'A rent charge is declined.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They believe their rent is paid. Only this message tells them otherwise, and it protects their standing with you.',
    tokens: ['{{renter_first}}', '{{amount}}', '{{card_issue}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}', '{{link}}'],
    defaultSubject: 'Your rent payment of {{amount}} did not go through',
    defaultBody: 'Hi {{renter_first}},\n\nWe were not able to process your rent payment of {{amount}}.\n\n{{card_issue}}\n\nPlease complete the payment here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'rent_overdue', group: 'Renters', label: 'Rent overdue',
    when: 'Rent remains unpaid after a failed charge.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{amount}}', '{{days_late}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Rent overdue: {{amount}}',
    defaultBody: 'Hi {{renter_first}},\n\nYour rent of {{amount}} is now {{days_late}} days overdue.\n\nPlease settle it at your earliest convenience here: {{link}}',
    timing: 'after_event',
    defaultOffsetHours: 48,
    offsetAnchor: 'the failed charge',
  },
  {
    id: 'renter_message', group: 'Renters', label: 'Message from the business',
    when: 'You write to a renter from their card, reply to a concern, or send an update on an interruption.',
    channels: ['email', 'sms'], canDisable: false,
    tokens: ['{{renter_first}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'A message from {{studio}}',
    defaultBody: 'Hi {{renter_first}},\n\nYou have a new message from {{studio}}. Please read and reply in your portal so that we both keep a record of the conversation.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'renter_broadcast', group: 'Renters', label: 'Note to every renter',
    when: 'You send one message to the whole floor, or the renters you picked.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'A note to all renters from {{studio}}',
    defaultBody: 'Hi {{renter_first}},\n\n{{studio}} has shared a note with every renter. You can read it here:\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'grievance_received', group: 'Renters', label: 'Concern — receipt',
    when: 'A renter raises a concern from their portal. The receipt carries their reference number.',
    channels: ['email'], canDisable: false,
    tokens: ['{{renter_first}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'We have received your concern',
    defaultBody: 'Hi {{renter_first}},\n\nThank you for letting us know. Your concern has been recorded. Please keep your reference number and quote it if you follow up. You can check its status at any time in your portal.',
    timing: 'immediate',
  },
  {
    id: 'leave_approved', group: 'Renters', label: 'Leave — approved',
    when: 'You approve a renter\u2019s request for time away.',
    channels: ['email', 'sms'], canDisable: false,
    tokens: ['{{renter_first}}', '{{when}}', '{{treatment}}', '{{studio}}'],
    requiredTokens: ['{{when}}', '{{treatment}}'],
    defaultSubject: 'Your time away is approved: {{when}}',
    defaultBody: 'Hi {{renter_first}},\n\nYour request for time away from {{when}} has been approved.\n\nRent while you are away: {{treatment}}\n\nYour space will be ready for you when you return.',
    timing: 'immediate',
  },
  {
    id: 'leave_declined', group: 'Renters', label: 'Leave — declined',
    when: 'You decline a request for time away.',
    channels: ['email', 'sms'], canDisable: false,
    tokens: ['{{renter_first}}', '{{when}}', '{{studio}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'About your request for time away',
    defaultBody: 'Hi {{renter_first}},\n\nUnfortunately, we are not able to approve your request for time away from {{when}} as submitted.\n\nPlease reply in your portal, and we will work with you to find an arrangement that suits you.',
    timing: 'immediate',
  },
  {
    id: 'leave_ended', group: 'Renters', label: 'Leave — welcome back',
    when: 'A leave reaches its return date and closes, putting rent back to normal.',
    channels: ['email'], canDisable: true,
    tokens: ['{{renter_first}}', '{{when}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Welcome back: your rent has returned to normal',
    defaultBody: 'Hi {{renter_first}},\n\nWelcome back. Your time away ended {{when}}, and your rent returns to its usual amount from now on.',
    timing: 'immediate',
  },
  {
    id: 'rent_dunning', group: 'Renters', label: 'Rent — escalating notice',
    when: 'Rent is still unpaid at each escalation day you set under Collections on the Rent page.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{amount}}', '{{days_late}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}', '{{link}}'],
    defaultSubject: 'Rent {{days_late}} days overdue: {{amount}}',
    defaultBody: 'Hi {{renter_first}},\n\nYour rent of {{amount}}, due {{when}}, is now {{days_late}} days overdue.\n\nPlease settle it at your earliest convenience. If you would like to arrange something different, please reply to this message. We are always happy to talk it through.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'renter_barred_notice', group: 'Renters', label: 'Booking paused (barred)',
    when: 'A renter is barred from booking over an unpaid balance — by you, or by your collections policy.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Booking paused: outstanding balance with {{studio}}',
    defaultBody: 'Hi {{renter_first}},\n\nPlease note that booking with us is paused until your outstanding balance has been settled.\n\nBooking will reopen as soon as the balance is paid. If there is anything you would like to discuss, please reply to this message.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'rent_invoiced', group: 'Renters', label: 'Rent invoice raised',
    when: 'An invoice is raised on a due day — a heads-up before autopay drafts or a reminder to pay by hand.',
    channels: ['email'], canDisable: true,
    tokens: ['{{renter_first}}', '{{amount}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Rent due today: {{amount}}',
    defaultBody: 'Hi {{renter_first}},\n\nYour rent of {{amount}} is due today ({{when}}).\n\nIf you are enrolled in autopay, there is nothing you need to do. Otherwise, you can pay here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'post_visit_followup', group: 'After the visit', label: 'Thank you after a visit',
    when: 'The day after a visit (one per client, thanking everyone who looked after them).',
    channels: ['sms', 'email'], canDisable: true,
    tokens: ['{{client_first}}', '{{team}}', '{{book_link}}', '{{review_link}}', '{{aftercare_link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Thank you for visiting {{studio}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for your visit yesterday. {{team}} really enjoyed having you.\nWhenever you\'re ready, you can book your next visit here: {{book_link}}\nIf you have a moment, we\'d be so grateful for a review: {{review_link}}',
    timing: 'immediate',
  },
  {
    id: 'staff_agenda', group: 'Your team', label: 'Morning agenda for each team member',
    when: 'Each morning, to each team member with appointments that day.',
    channels: ['sms'], canDisable: true,
    tokens: ['{{staff_first}}', '{{count}}', '{{appointments}}', '{{first_time}}', '{{note}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Your schedule for today',
    defaultBody: 'Good morning, {{staff_first}}. Today you have {{appointments}}, the first at {{first_time}}.{{note}}',
    timing: 'immediate',
  },
  {
    id: 'owner_brief', group: 'Your team', label: 'Morning brief for the owner',
    when: 'Each morning, to the owner’s phone.',
    channels: ['sms'], canDisable: true,
    tokens: ['{{appointments}}', '{{first_time}}', '{{open_maintenance}}', '{{overdue_maintenance}}', '{{revenue_yesterday}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Morning brief',
    defaultBody: 'Good morning. Today: {{appointments}}, the first at {{first_time}}. Open maintenance items: {{open_maintenance}}. Revenue yesterday: {{revenue_yesterday}}.',
    timing: 'immediate',
  },
  {
    id: 'station_booking_confirmed', group: 'Renters', label: 'Station booking confirmed',
    when: 'An hourly or daily station booking is made.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{when}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'Your station is booked for {{when}}',
    defaultBody: 'Hi {{renter_first}},\n\nYour station booking for {{when}} is confirmed. A charge of {{amount}} will apply.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'lease_renewal', group: 'Renters', label: 'Lease renewal approaching',
    when: 'Ahead of a lease end date.',
    channels: ['email'], canDisable: true,
    tokens: ['{{renter_first}}', '{{when}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'Your lease ends on {{when}}',
    defaultBody: 'Hi {{renter_first}},\n\nThis is a reminder that your lease ends on {{when}}.\n\nPlease let us know whether you would like to renew: {{link}}',
    timing: 'before_event',
    defaultOffsetHours: 720,
    offsetAnchor: 'the lease end date',
  },
  {
    id: 'refund_issued', group: 'Money', label: 'Refund sent',
    when: 'Money goes back to a client.',
    channels: ['email'], canDisable: false,
    mandatoryNote: 'Refund timing questions are the most common support message there is. This one prevents them.',
    tokens: ['{{client_first}}', '{{amount}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Your refund of {{amount}} has been issued',
    defaultBody: 'Hi {{client_first}},\n\nWe\'ve issued a refund of {{amount}} to your original payment method.\n\nMost banks post refunds within 5 to 10 business days, so it may take a little while to appear. {{link}}',
    timing: 'immediate',
  },
  {
    id: 'visit_pay', group: 'Money', label: 'Your total is ready',
    when: 'Checkout sends the total to the client’s own phone, so they can add a tip and pay from their visit link.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'The client is waiting to pay: without it they can’t open the payment on their phone.',
    tokens: ['{{client_first}}', '{{amount}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Your total from {{studio}}',
    defaultBody: 'Hi {{client_first}}, your total from {{studio}} is ready. You can add a tip and pay here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'receipt', group: 'Money', label: 'Receipt',
    when: 'A sale is completed and the client asks for it by email.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{amount}}', '{{when}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Your receipt for {{amount}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for your purchase. Your receipt for {{amount}} on {{when}} is below.',
    timing: 'immediate',
  },
  {
    id: 'order_shipped', group: 'Retail', label: 'Order on its way',
    when: 'A carrier scans a shop order.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{order_number}}', '{{carrier}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Your order {{order_number}} is on its way',
    defaultBody: 'Hi {{client_first}},\n\nGood news! Your order {{order_number}} has been collected by {{carrier}} and is on its way.\n\nYou can track it here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'order_delayed', group: 'Retail', label: 'Delivery running late',
    when: 'The carrier moves its own delivery estimate. (A parcel that stops scanning shows under Needs you, where the team chooses what to tell the customer.)',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{order_number}}', '{{carrier}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Delivery update for order {{order_number}}',
    defaultBody: 'Hi {{client_first}},\n\n{{carrier}} has revised the delivery estimate for your order {{order_number}} to {{when}}. The parcel is still in transit, and we apologize for the delay.\n\nYou can track it here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'booth_application_ack', group: 'Renters', label: 'Inquiry received',
    when: 'Someone applies, asks a question or joins the waitlist from your booking page.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{studio}}', '{{space}}'],
    requiredTokens: [],
    defaultSubject: 'Thank you for your inquiry',
    defaultBody: 'Hi {{client_first}},\n\nThank you for getting in touch about {{space}}.\n\nA member of our team will read your inquiry personally and follow up with next steps, usually within one to two days.',
    timing: 'immediate',
  },
  {
    id: 'booth_application_owner', group: 'Renters', label: 'Alert me: new inquiry',
    when: 'Any inquiry, application, tour request or waitlist signup reaches your pipeline.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{space}}', '{{link}}'],
    requiredTokens: [],
    defaultSubject: 'New inquiry from {{client_first}}',
    defaultBody: '{{client_first}} has sent an inquiry about {{space}} through your booking page.\n\nYou can view it in the pipeline: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'tour_invite', group: 'Renters', label: 'Tour times offered',
    when: 'You send a prospect times to come and see a space.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{space}}', '{{when}}', '{{link}}', '{{studio}}', '{{address}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Choose a time to visit {{space}}',
    defaultBody: 'Hi {{client_first}},\n\nWe would be delighted to show you around {{space}}.\n\nWe have the following times available: {{when}}.\n\nPlease choose one, or suggest times that suit you better: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'tour_invite_answered', group: 'Renters', label: 'Alert me: they answered',
    when: 'A prospect picks one of your tour times, or asks for different ones.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{when}}', '{{link}}'],
    requiredTokens: [],
    defaultSubject: 'Tour invitation answered by {{client_first}}',
    defaultBody: '{{client_first}} has responded to your tour invitation ({{when}}).\n\nYou can view it in the pipeline: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'tour_confirmation', group: 'Renters', label: 'Tour booked',
    when: 'A tour is booked from your booking page or the tour link.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{when}}', '{{studio}}', '{{address}}'],
    requiredTokens: ['{{when}}'],
    defaultSubject: 'Your tour is booked for {{when}}',
    defaultBody: 'Hi {{client_first}},\n\nYour tour is confirmed for {{when}}. We look forward to meeting you.\n\nThere is nothing you need to bring or prepare. If the time no longer works for you, please reply to this message and we will find another.\n\n{{address}}',
    timing: 'immediate',
  },
  {
    id: 'renter_signin_code', group: 'Renters', label: 'Renter sign-in code',
    when: 'A renter asks for a code to open their portal.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They asked for it and cannot get into their own portal without it.',
    tokens: ['{{code}}', '{{studio}}', '{{link}}'],
    requiredTokens: ['{{code}}'],
    defaultSubject: 'Your sign-in code',
    defaultBody: 'Your sign-in code is {{code}}. It will expire in 10 minutes.',
    timing: 'immediate',
  },
  {
    id: 'renter_credential_expiring', group: 'Renters', label: 'License or insurance expiring',
    when: 'A renter\u2019s license or insurance is approaching its expiry date.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'Working on an expired license or lapsed insurance is a legal problem for them and for you. They get the warning.',
    tokens: ['{{renter_first}}', '{{document}}', '{{expiry}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{expiry}}'],
    defaultSubject: 'Your {{document}} expires on {{expiry}}',
    defaultBody: 'Hi {{renter_first}},\n\nThis is a reminder that the {{document}} we have on file for you expires on {{expiry}}.\n\nPlease upload your renewed document before that date: {{link}}',
    timing: 'before_event',
    defaultOffsetHours: 720,
    offsetAnchor: 'the expiry date',
  },
  {
    id: 'renter_paperwork_missing', group: 'Renters', label: 'License or insurance missing',
    when: 'You require a license or insurance on file and a renter hasn\u2019t added one (at most once a month).',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'You require it to rent here, so they\u2019re told what\u2019s missing.',
    tokens: ['{{renter_first}}', '{{document}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{document}}'],
    defaultSubject: 'We need a copy of your {{document}} on file',
    defaultBody: 'Hi {{renter_first}},\n\nWe need a copy of your {{document}} on file to rent here. Please add it in your portal with the expiration date and a photo: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'renter_rent_due', group: 'Renters', label: 'Rent reminder',
    when: 'A renter\u2019s rent is coming due or is late.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{amount}}', '{{when}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{amount}}'],
    defaultSubject: 'Rent due: {{amount}}',
    defaultBody: 'Hi {{renter_first}},\n\nThis is a reminder that your rent of {{amount}} is due {{when}}.\n\n{{link}}',
    timing: 'before_event',
    defaultOffsetHours: 72,
    offsetAnchor: 'the rent due date',
  },
  {
    id: 'renter_ticket_update', group: 'Renters', label: 'Maintenance ticket update',
    when: 'A renter\u2019s maintenance request changes status or gets a reply, or work is scheduled at their space.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{renter_first}}', '{{ticket}}', '{{status}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Maintenance update: {{ticket}}',
    defaultBody: 'Hi {{renter_first}},\n\nYour maintenance request {{ticket}} is now {{status}}.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'renter_day_swap', group: 'Renters', label: 'Day swap',
    when: 'A renter is asked to swap a day with another renter, or a swap they asked for is answered.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'A day swap',
    defaultBody: 'There\u2019s news about a day swap. Open your portal to see it.',
    timing: 'immediate',
  },
  {
    id: 'support_reply', group: 'Retail', label: 'Reply to a customer message',
    when: 'You answer a customer\u2019s support message.',
    channels: ['email'], canDisable: false,
    mandatoryNote: 'They wrote to you and are waiting. A reply nobody receives is not a reply.',
    tokens: ['{{client_first}}', '{{order_number}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Re: your message about order {{order_number}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for your message about order {{order_number}}. Our reply is below.\n\nYou can view the full conversation here: {{link}}',
    timing: 'immediate',
  },
  {
    id: 'support_ack', group: 'Retail', label: 'Message received',
    when: 'A customer sends a support message.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{order_number}}', '{{case_ref}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'We have received your message about order {{order_number}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for contacting us about order {{order_number}} (case {{case_ref}}). We have received your message and will reply as soon as we can.\n\nYour message is already in our queue, so there is no need to send it again. {{link}}',
    timing: 'immediate',
  },
  {
    id: 'return_update', group: 'Retail', label: 'Return progress',
    when: 'A return is received, resolved, or a label is issued.',
    channels: ['email'], canDisable: false,
    mandatoryNote: 'They posted something back and are owed an answer about it.',
    tokens: ['{{client_first}}', '{{order_number}}', '{{amount}}', '{{link}}', '{{studio}}'],
    requiredTokens: [],
    defaultSubject: 'Update on your return for order {{order_number}}',
    defaultBody: 'Hi {{client_first}},\n\nThere is an update on the return for your order {{order_number}}.\n\n{{link}}',
    timing: 'immediate',
  },
  {
    id: 'claim_decision', group: 'Retail', label: 'Claim decision',
    when: 'You decline a damage, missing, or wrong-item report (an approval has its own email).',
    channels: ['email'], canDisable: false,
    mandatoryNote: 'They reported a problem. The decision is the whole point of reporting it.',
    // Sent when a report is declined (an approval has its own email): your wording has to keep the reason.
    tokens: ['{{client_first}}', '{{order_number}}', '{{reason}}', '{{link}}', '{{studio}}'],
    requiredTokens: ['{{reason}}', '{{link}}'],
    defaultSubject: 'Our decision on your report for order {{order_number}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for your patience. We have reviewed your report on order {{order_number}}, and we are not able to approve it: {{reason}}\n\nIf you think we got it wrong, you can ask us to look again once, from your order page. {{link}}',
    timing: 'immediate',
  },
  {
    id: 'claim_received', group: 'Retail', label: 'Report received',
    when: 'A customer reports something damaged, missing, wrong or never arrived, and it waits for you to decide.',
    channels: ['email'], canDisable: true,
    tokens: ['{{client_first}}', '{{order_number}}', '{{item}}', '{{link}}', '{{studio}}'],
    // The way back to their order page (where the decision and any question will be) has to stay.
    requiredTokens: ['{{link}}'],
    defaultSubject: 'We have your report about order {{order_number}}',
    defaultBody: 'Hi {{client_first}},\n\nThank you for letting us know about {{item}}. We will look at your report with the packing record and tell you what we decide on your order page and by email.\n\nThere is no need to send it again. {{link}}',
    timing: 'immediate',
  },
  {
    id: 'account_link', group: 'Account', label: 'Sign-in link',
    when: 'A client asks to see their orders.',
    channels: ['email'], canDisable: false,
    mandatoryNote: 'They asked for it and cannot get in without it.',
    tokens: ['{{link}}', '{{studio}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'Your sign-in link',
    defaultBody: 'Here is your link to view your orders. It will remain valid for 30 days.\n\n{{link}}',
    timing: 'immediate',
  },

  // ── Walk-ins (WK-05): every message a walk-in gets, in order of a visit. A text once texting is on for the business, an
  // email until then; each ends with their link, where the choices it mentions are buttons. Times, places and the hold
  // come from Settings, Check-in kiosk (Stepping out), so a message never says something the line doesn't.
  {
    id: 'walkin_queued', group: 'Walk-ins', label: 'In line',
    when: 'A walk-in joins the line, at the kiosk, the desk or from their phone.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'It carries their link to their place in line.',
    tokens: ['{{client_first}}', '{{studio}}', '{{place_line}}', '{{wait_line}}', '{{step_out_line}}', '{{link}}', '{{service}}', '{{place}}'],
    requiredTokens: ['{{link}}'],
    defaultSubject: 'You are on the waitlist at {{studio}}',
    defaultBody: 'Hi {{client_first}}, thank you for visiting {{studio}}. You are now in line. {{place_line}} {{wait_line}} We will message you as soon as it’s your turn. Thank you for your patience. {{step_out_line}} {{link}}',
    timing: 'immediate',
  },
  {
    id: 'walkin_stepped_out', group: 'Walk-ins', label: 'Stepped out',
    when: 'A walk-in steps out from their link, and their place is held.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{studio}}', '{{hold_until}}', '{{next_line}}', '{{hold_line}}', '{{link}}'],
    requiredTokens: ['{{hold_until}}'],
    defaultSubject: 'Your place is held at {{studio}}',
    // ({{next_line}} is ", and we’ll message you when you’re next" only while that message is on.)
    defaultBody: 'Hi {{client_first}}, thank you. Your place is held until {{hold_until}}{{next_line}}. {{hold_line}} {{link}}',
    timing: 'immediate',
  },
  {
    id: 'walkin_hold_reminder', group: 'Walk-ins', label: 'Hold ending soon',
    when: 'Five minutes before a stepped-out guest’s hold ends.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{studio}}', '{{hold_until}}', '{{more_line}}', '{{link}}'],
    requiredTokens: ['{{hold_until}}'],
    defaultSubject: 'Your place at {{studio}} is held until {{hold_until}}',
    defaultBody: 'Hi {{client_first}}, we’re holding your place for about 5 more minutes, until {{hold_until}}. {{more_line}} {{link}}',
    timing: 'before_event', offsetAnchor: 'their hold ends',
    timingOwnedElsewhere: 'Sent 5 minutes before a hold ends, when “Remind them before the hold ends” is on in Settings, Check-in kiosk.',
  },
  {
    id: 'walkin_next_away', group: 'Walk-ins', label: 'You’re next, while stepped out',
    when: 'A guest who stepped out is next in line.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{studio}}', '{{ready_line}}', '{{link}}'],
    requiredTokens: [],
    defaultSubject: 'You’re next at {{studio}}',
    defaultBody: 'Hi {{client_first}}, you’re next at {{studio}}. {{ready_line}}, so please head back when you can. {{link}}',
    timing: 'immediate',
  },
  {
    id: 'walkin_ready', group: 'Walk-ins', label: 'Your turn',
    when: 'A walk-in is called forward, from the desk, the staff app or the team board.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They need to know it’s their turn.',
    tokens: ['{{client_first}}', '{{studio}}', '{{ready_line}}', '{{answer_line}}', '{{staff}}', '{{station}}', '{{find_it}}', '{{link}}'],
    requiredTokens: [],
    defaultSubject: 'It’s your turn at {{studio}}',
    defaultBody: 'Hi {{client_first}}, it’s your turn at {{studio}}. {{ready_line}} {{answer_line}} {{link}}',
    timing: 'immediate',
  },
  {
    id: 'walkin_behind', group: 'Walk-ins', label: 'Running behind, for walk-ins',
    when: 'A walk-in’s wait grows 15 minutes past what they were told.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{studio}}', '{{late}}', '{{place_line}}', '{{choices_line}}', '{{link}}'],
    requiredTokens: ['{{late}}'],
    defaultSubject: 'We’re running behind at {{studio}}',
    defaultBody: 'Hi {{client_first}}, we’re running about {{late}} behind at {{studio}}, and we’re sorry for the wait. {{place_line}} {{choices_line}} {{link}}',
    timing: 'immediate',
  },
  {
    id: 'walkin_new_provider', group: 'Walk-ins', label: 'Someone else will take them',
    when: 'The person a walk-in was given steps away (a break, or leaving the floor), and someone else takes them.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{studio}}', '{{old_staff}}', '{{new_staff}}', '{{place_line}}', '{{link}}'],
    requiredTokens: ['{{new_staff}}'],
    defaultSubject: 'An update on your place at {{studio}}',
    defaultBody: 'Hi {{client_first}}, {{old_staff}} had to step away, so we’ve asked {{new_staff}} to take care of you instead. You keep your place. {{place_line}} {{link}}',
    timing: 'immediate',
  },
  {
    id: 'walkin_hold_ended', group: 'Walk-ins', label: 'Hold ended',
    when: 'A stepped-out guest isn’t back when their hold ends, and moves in the line by your rules.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'Their place in line changed.',
    tokens: ['{{client_first}}', '{{studio}}', '{{hold_until}}', '{{moved_line}}', '{{keep_line}}', '{{link}}'],
    requiredTokens: ['{{hold_until}}', '{{moved_line}}'],
    defaultSubject: 'An update on your place at {{studio}}',
    defaultBody: 'Hi {{client_first}}, we held your place until {{hold_until}}, {{moved_line}} {{keep_line}} {{link}}',
    timing: 'immediate',
  },
  {
    id: 'walkin_line_ended', group: 'Walk-ins', label: 'Off today’s line',
    when: 'A stepped-out guest isn’t back in time and comes off the line, by your rules.',
    channels: ['email', 'sms'], canDisable: false,
    mandatoryNote: 'They’re no longer in line.',
    tokens: ['{{client_first}}', '{{studio}}', '{{see}}', '{{rejoin_line}}'],
    requiredTokens: [],
    defaultSubject: 'An update from {{studio}}',
    // ({{rejoin_line}}: rejoining from their link, while that's on in Settings, Check-in kiosk, Coming back.)
    defaultBody: 'Hi {{client_first}}, we kept your place as long as we could, so you’re no longer on today’s line at {{studio}}. You’re always welcome back; just let {{see}} know when you arrive. {{rejoin_line}}',
    timing: 'immediate',
  },
  {
    id: 'walkin_left', group: 'Walk-ins', label: 'Left the line',
    when: 'A walk-in leaves the line from their link.',
    channels: ['email', 'sms'], canDisable: true,
    tokens: ['{{client_first}}', '{{studio}}', '{{rejoin_line}}'],
    requiredTokens: [],
    defaultSubject: 'You’re off the line at {{studio}}',
    // ({{rejoin_line}}: the 2-minute undo, and rejoining later today from their link while that's on.)
    defaultBody: 'Hi {{client_first}}, thank you for letting us know. You’re off the line at {{studio}}, and we hope to see you again soon. {{rejoin_line}}',
    timing: 'immediate',
  },
];

export const MESSAGE_KIND_BY_ID: Record<string, MessageKindDef> =
  MESSAGE_KINDS.reduce((acc, k) => { acc[k.id] = k; return acc; }, {} as Record<string, MessageKindDef>);

export interface MessagePolicy {
  /** Send at all, on this channel? */
  enabled: boolean;
  /** Owner's subject line, or '' to use the built-in. */
  subject: string;
  /** Owner's body copy, or '' to use the built-in. */
  body: string;
  /** True when the owner supplied usable custom copy. */
  custom: boolean;
  /** Set when an override existed but was rejected — the send falls back to
   *  the built-in copy and this explains why, for logs and the settings UI. */
  overrideRejected?: string;
}

/**
 * The resolver. Unknown kinds are ALWAYS enabled with no override — a message
 * that predates this system keeps working exactly as it did.
 */
export function resolveMessagePolicy(
  tenant: any,
  kind: string,
  channel: MessageChannel = 'email',
): MessagePolicy {
  const def = MESSAGE_KIND_BY_ID[kind];
  const cfg = ((tenant && tenant.messagePolicy) || {})[kind] || {};

  if (!def) return { enabled: true, subject: '', body: '', custom: false };

  // Rule 1: a mandatory message cannot be switched off, whatever is stored.
  const storedOff = channel === 'sms' ? cfg.smsEnabled === false : cfg.emailEnabled === false;
  const enabled = def.canDisable ? !storedOff : true;

  const rawSubject = String(cfg.subject || '').trim();
  const rawBody = String(channel === 'sms' ? (cfg.smsBody || '') : (cfg.body || '')).trim();

  if (!rawBody) return { enabled, subject: rawSubject, body: '', custom: false };

  // Rule 2: custom copy must still carry the facts it exists to deliver.
  const missing = def.requiredTokens.filter((t) => !rawBody.includes(t));
  if (missing.length > 0) {
    return {
      enabled, subject: rawSubject, body: '', custom: false,
      overrideRejected: `Custom copy is missing ${missing.join(', ')} — the built-in wording was used instead.`,
    };
  }
  return { enabled, subject: rawSubject, body: rawBody, custom: true };
}

/** Merge tokens into copy. Unknown tokens render EMPTY rather than leaking
 *  `{{whatever}}` to a client — a stray token is the owner's typo, and the
 *  client should never see the machinery. */
export function renderMessage(template: string, tokens: Record<string, string | number | null | undefined>): string {
  return String(template || '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_m, name) => {
    const v = tokens[String(name).toLowerCase()];
    return v === null || v === undefined ? '' : String(v);
  }).replace(/[ \t]{2,}/g, ' ').trim();
}

/** The business's own wording with this message's details filled in (design board N, part two: every message sends
 *  what Settings shows). When the wording uses a detail this message didn't bring (or leaves one it can't do without
 *  empty), nothing is filled in and `missing` names them: the message goes out in our wording instead, never with a
 *  hole where the time or the amount should be. lib/notify and lib/sms use it for every message they send. */
export function fillCustom(
  kind: string, wording: { body: string; subject?: string | null },
  tokens: Record<string, string | number | null | undefined>,
): { ok: true; body: string; subject: string } | { ok: false; missing: string[] } {
  const def = MESSAGE_KIND_BY_ID[kind];
  const body = String(wording.body || ''), subject = String(wording.subject || '');
  const used = new Set<string>(); const re = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi; let m: RegExpExecArray | null;
  for (const t of [body, subject]) { re.lastIndex = 0; while ((m = re.exec(t))) used.add(String(m[1]).toLowerCase()); }
  const missing: string[] = [];
  for (const name of used) {
    const v = tokens[name];
    const needed = !!def && def.requiredTokens.includes(`{{${name}}}`);
    if (v === undefined || v === null || (needed && !String(v).trim())) missing.push(`{{${name}}}`);
  }
  if (missing.length) return { ok: false, missing };
  return { ok: true, body: tidyBody(renderMessage(body, tokens)), subject: subject ? renderMessage(subject, tokens) : '' };
}

/** Edit-time validation for the settings screen. */
export function validateOverride(kind: string, body: string): { ok: boolean; error?: string } {
  const def = MESSAGE_KIND_BY_ID[kind];
  if (!def) return { ok: true };
  const text = String(body || '').trim();
  if (!text) return { ok: true }; // empty = use the built-in
  const missing = def.requiredTokens.filter((t) => !text.includes(t));
  if (missing.length > 0) {
    return { ok: false, error: `Keep ${missing.join(' and ')} in the message — without it the client is missing the point of the message.` };
  }
  const unknown = (text.match(/\{\{\s*[a-z0-9_]+\s*\}\}/gi) || [])
    .map((t) => t.replace(/\s/g, ''))
    .filter((t) => !def.tokens.map((x) => x.replace(/\s/g, '')).includes(t));
  if (unknown.length > 0) {
    return { ok: false, error: `${unknown[0]} is not available for this message — it would come out blank.` };
  }
  return { ok: true };
}


// ═════════════════════════════════════════════════════════════════════════════
// THE GATE FOR DIRECT SENDERS
//
// sendNotification enforces policy for everything that goes through it. But a
// good half of the app's mail is composed by the sender itself — retail order
// mail with its shop-branded shell, renter portal mail, receipts — and routing
// those through a generic helper would flatten the very branding that makes
// them look like the business.
//
// So instead of moving them, this gate goes TO them: three lines at the top of
// any direct sender, and that sender is policy-governed without giving up its
// own HTML.
//
//     const gate = await gateMessage(db, tenantId, 'return_update');
//     if (!gate.send) return { ok: false, reason: gate.reason };
//     ... existing branded send, unchanged ...
//
// Mandatory kinds can never come back `send: false`, so wiring the gate into a
// sender can never accidentally silence a message a person has a right to.

export interface MessageGate {
  send: boolean;
  reason: string;
  /** Owner's custom copy, already merged, when they wrote their own. Senders
   *  that can use a plain body may; senders with rich layouts may ignore it
   *  and simply respect `send`. */
  body: string;
  subject: string;
}

export async function gateMessage(
  db: any,
  tenantId: string,
  kind: string,
  opts?: { channel?: MessageChannel; tokens?: Record<string, string | number | null | undefined>; tenant?: any },
): Promise<MessageGate> {
  const channel = opts?.channel || 'email';
  let tenant = opts?.tenant;
  if (!tenant) {
    try {
      const snap = await db.collection('tenants').doc(tenantId).get();
      tenant = snap.exists ? snap.data() : {};
    } catch {
      // Fail OPEN: a policy lookup that breaks must never swallow a message.
      return { send: true, reason: 'policy unavailable', body: '', subject: '' };
    }
  }
  const p = resolveMessagePolicy(tenant, kind, channel);
  if (!p.enabled) return { send: false, reason: `${kind} is switched off in message settings`, body: '', subject: '' };
  const tokens = opts?.tokens || {};
  return {
    send: true,
    reason: p.overrideRejected || 'ok',
    body: p.custom && p.body ? renderMessage(p.body, tokens) : '',
    subject: p.subject ? renderMessage(p.subject, tokens) : '',
  };
}


// ═════════════════════════════════════════════════════════════════════════════
// COPY + TIMING RESOLUTION
//
// One call answers "should this send, when, and in exactly what words" — and
// it ALWAYS returns copy. The catalog default is real, editable text rather
// than a hidden string inside a route, so there is no wording in the product
// the owner cannot see and change.

export interface MessageTimingConfig {
  /** 'immediate' kinds ignore this. */
  offsetHours: number;
  /** Which side of the anchor. Fixed per kind; surfaced for the UI's wording. */
  timing: 'immediate' | 'before_event' | 'after_event';
  anchor: string;
}

export function resolveMessageTiming(tenant: any, kind: string): MessageTimingConfig {
  const def = MESSAGE_KIND_BY_ID[kind];
  const cfg = ((tenant && tenant.messagePolicy) || {})[kind] || {};
  if (!def) return { offsetHours: 0, timing: 'immediate', anchor: '' };
  const stored = Number(cfg.offsetHours);
  return {
    offsetHours: Number.isFinite(stored) && stored >= 0 ? stored : (def.defaultOffsetHours || 0),
    timing: def.timing,
    anchor: def.offsetAnchor || '',
  };
}

/** Shop-wide quiet hours. A text at 3am is not a service, and this is the one
 *  setting that protects every kind at once rather than per-message. */
export interface QuietHours { enabled: boolean; startHour: number; endHour: number }

export function resolveQuietHours(tenant: any): QuietHours {
  const q = (tenant && tenant.messageQuietHours) || {};
  const h = (v: any, d: number) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 23 ? n : d;
  };
  return { enabled: q.enabled === true, startHour: h(q.startHour, 21), endHour: h(q.endHour, 8) };
}

/** Is `date` inside quiet hours? Handles the overnight wrap (21:00 → 08:00). */
export function inQuietHours(qh: QuietHours, date: Date, timeZone?: string | null): boolean {
  if (!qh.enabled) return false;
  // The business's clock, not the server's (servers run on UTC — 9 pm in New York is 1 am there).
  let h = date.getHours();
  if (timeZone) { try { h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(date)); } catch { /* keep the clock's hour */ } }
  return qh.startHour > qh.endHour
    ? (h >= qh.startHour || h < qh.endHour)   // wraps midnight
    : (h >= qh.startHour && h < qh.endHour);
}

/* ═══ ADDRESS RELEASE ══════════════════════════════════════════════════════
 * A street address is not the same class of information as a time. Somebody
 * who has merely enquired should not necessarily learn where you are, and a
 * home studio has a real reason to hold it back until a visit is actually
 * happening. Yet nothing can hold back what it cannot render, so the address
 * is available as a TOKEN and this resolver decides what that token becomes.
 *
 *   always       — render it (the behaviour everything had before this)
 *   on_confirm   — only once the booking or tour is confirmed
 *   before_event — only inside N hours of the start time, and confirmed
 *
 * When it is held back the token is not blank — a blank line reads like a
 * bug and prompts a phone call. It becomes the area plus a plain sentence
 * saying when the full address arrives. */
export type AddressRelease = 'always' | 'on_confirm' | 'before_event';

export interface AddressPolicy {
  mode: AddressRelease;
  /** Hours before the start, for 'before_event'. */
  offsetHours: number;
  /** What to say instead — a neighbourhood, district or town. */
  areaLabel: string;
}

export function resolveAddressPolicy(tenant: any): AddressPolicy {
  const a = (tenant && tenant.addressPolicy) || {};
  const mode: AddressRelease = ['always', 'on_confirm', 'before_event'].includes(a.mode) ? a.mode : 'always';
  const n = Number(a.offsetHours);
  const areaFallback = String(tenant?.address?.city || tenant?.address?.town || '').trim();
  return {
    mode,
    offsetHours: Number.isFinite(n) && n > 0 && n <= 720 ? n : 24,
    areaLabel: String(a.areaLabel || areaFallback || '').trim(),
  };
}

export interface AddressContext {
  /** The full address, as it would be printed. */
  fullAddress: string;
  /** Is the thing this message is about actually confirmed? */
  confirmed?: boolean;
  /** ISO start time of the visit, when there is one. */
  eventStartIso?: string | null;
  /** Injectable for tests. */
  now?: Date;
}

export interface AddressDecision {
  /** What the {{address}} token becomes. */
  text: string;
  revealed: boolean;
  /** Why, in the owner's words — logged, never sent. */
  reason: string;
}

export function resolveAddressForMessage(policy: AddressPolicy, ctx: AddressContext): AddressDecision {
  const full = String(ctx.fullAddress || '').trim();
  if (!full) return { text: '', revealed: false, reason: 'no address on file' };
  if (policy.mode === 'always') return { text: full, revealed: true, reason: 'always shared' };

  const held = (why: string): AddressDecision => ({
    text: policy.areaLabel
      ? `${policy.areaLabel}. We'll send you the full address ${why}.`
      : `We'll send you the full address ${why}.`,
    revealed: false,
    reason: `held back: ${why}`,
  });

  if (!ctx.confirmed) return held('once your visit is confirmed');
  if (policy.mode === 'on_confirm') return { text: full, revealed: true, reason: 'confirmed' };

  // before_event: confirmed AND inside the window.
  const start = ctx.eventStartIso ? new Date(ctx.eventStartIso) : null;
  if (!start || isNaN(start.getTime())) {
    // No known start time and the owner asked for a countdown — confirmation
    // is the most we can honestly go on.
    return { text: full, revealed: true, reason: 'confirmed, no start time to count from' };
  }
  const now = ctx.now || new Date();
  const hoursAway = (start.getTime() - now.getTime()) / 3600000;
  if (hoursAway <= policy.offsetHours) {
    return { text: full, revealed: true, reason: `inside ${policy.offsetHours}h of the visit` };
  }
  return held(`${policy.offsetHours} hours before your visit`);
}

export interface ResolvedMessage {
  send: boolean;
  reason: string;
  subject: string;
  body: string;
  /** True when the owner wrote this wording; false = the shipped default. */
  custom: boolean;
  timing: MessageTimingConfig;
  /** The owner's wording needed these details, which this message didn't have, so ours went out (fillCustom). */
  ownWordingSkipped?: string[];
}

/**
 * The full resolution. `body` is never empty for a known kind — custom copy
 * when it is valid, the catalog default otherwise.
 */
export function resolveMessage(
  tenant: any,
  kind: string,
  tokens: Record<string, string | number | null | undefined> = {},
  channel: MessageChannel = 'email',
): ResolvedMessage {
  const def = MESSAGE_KIND_BY_ID[kind];
  const policy = resolveMessagePolicy(tenant, kind, channel);
  const timing = resolveMessageTiming(tenant, kind);

  if (!def) {
    return { send: policy.enabled, reason: 'unknown kind', subject: '', body: '', custom: false, timing };
  }
  // The owner's wording, filled in, only when every detail it uses is here (fillCustom); otherwise ours, said in full.
  const own = policy.custom && policy.body ? fillCustom(kind, { body: policy.body, subject: policy.subject }, tokens) : null;
  if (own && own.ok) {
    return { send: policy.enabled, reason: 'ok', subject: own.subject || renderMessage(def.defaultSubject, tokens), body: own.body, custom: true, timing };
  }
  // (A subject of their own with our words: kept when its details are here too.)
  const ownSubject = !own && policy.subject ? fillCustom(kind, { body: '', subject: policy.subject }, tokens) : null;
  return {
    send: policy.enabled,
    reason: policy.overrideRejected || (own && !own.ok ? `Your wording needs ${own.missing.join(', ')}, which this message doesn’t have, so ours went out.` : 'ok'),
    subject: ownSubject && ownSubject.ok && ownSubject.subject ? ownSubject.subject : renderMessage(def.defaultSubject, tokens),
    body: renderMessage(def.defaultBody, tokens),
    custom: false,
    timing,
    ...(own && !own.ok ? { ownWordingSkipped: own.missing } : {}),
  };
}

/** Cleans a rendered body for display: collapses the blank lines left behind
 *  when an optional token (a decline reason, a staff name) renders empty. */
export function tidyBody(body: string): string {
  return String(body || '')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}


// ═════════════════════════════════════════════════════════════════════════════
// CARD FAILURES — saying what happened without diagnosing someone's bank
//
// Stripe tells us WHY a card failed. That fact is useful to the client only
// when it changes what they should DO, so the map below converts a decline
// code into an action, not an explanation. "Your bank declined it" helps
// nobody; "this card has expired — add another" is a next step.
//
// retryable marks failures where the SAME card might work later (a temporary
// hold, a daily limit). An expired or reported card will never work again, so
// retrying is just a second failure with the client's hope attached.

export interface CardFailure {
  code: string;
  /** One sentence, actionable, no speculation about their finances. */
  guidance: string;
  retryable: boolean;
  /** True when the card itself must be replaced, not just paid around. */
  needsNewCard: boolean;
}

const CARD_FAILURES: Record<string, Omit<CardFailure, 'code'>> = {
  expired_card:        { guidance: 'That card has expired. Please pay with a current card.', retryable: false, needsNewCard: true },
  incorrect_cvc:       { guidance: 'The security code didn\'t match. Please re-enter your card details.', retryable: false, needsNewCard: true },
  incorrect_number:    { guidance: 'The card number wasn\'t accepted. Please re-enter your card details.', retryable: false, needsNewCard: true },
  card_declined:       { guidance: 'The card was declined. Please pay with another card.', retryable: false, needsNewCard: true },
  insufficient_funds:  { guidance: 'The card was declined for insufficient funds. You can pay with another card, or we can try this one again later.', retryable: true, needsNewCard: false },
  withdrawal_count_limit_exceeded: { guidance: 'The card has reached a limit set by your bank. You can pay with another card, or we can try this one again later.', retryable: true, needsNewCard: false },
  processing_error:    { guidance: 'We weren\'t able to process the payment just now. We\'ll try again shortly.', retryable: true, needsNewCard: false },
  authentication_required: { guidance: 'Your bank requires you to approve this payment. Please complete it using the payment link.', retryable: false, needsNewCard: false },
  lost_card:           { guidance: 'That card cannot be used. Please pay with another card.', retryable: false, needsNewCard: true },
  stolen_card:         { guidance: 'That card cannot be used. Please pay with another card.', retryable: false, needsNewCard: true },
  no_card_on_file:     { guidance: 'We don\'t have a card on file to charge.', retryable: false, needsNewCard: true },
  network:             { guidance: 'We weren\'t able to reach our payment processor. We\'ll try again shortly.', retryable: true, needsNewCard: false },
};

export function classifyCardFailure(code?: string | null, declineCode?: string | null): CardFailure {
  const c = String(declineCode || code || '').toLowerCase().trim();
  const hit = CARD_FAILURES[c];
  if (hit) return { code: c, ...hit };
  return {
    code: c || 'charge_failed',
    guidance: 'The payment didn\'t go through. Please pay with another card.',
    retryable: false,
    needsNewCard: true,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// HOW LONG AN UNPAID-BUT-ACCEPTED APPOINTMENT KEEPS ITS TIME
//
// The 30-minute checkout hold is right for someone sitting at the payment
// screen. It is wrong for a card that failed during an approval the client
// was not present for — they may be at work, or asleep, and losing the slot
// while they had no idea anything went wrong is not a policy, it is an
// accident. So an accepted booking gets its own, longer, configurable grace.

export function resolvePaymentGraceHours(tenant: any): number {
  const v = Number((tenant && tenant.bookingMode || {}).paymentGraceHours);
  return Number.isFinite(v) && v >= 0 ? v : 24;
}

/** The moment an unpaid accepted booking stops holding its slot. Never later
 *  than the appointment itself — holding a slot past its own start time is
 *  nonsense. Returns null when the shop grants unlimited grace. */
export function paymentDueAt(
  acceptedAtIso: string,
  graceHours: number,
  appointmentStartIso?: string | null,
): string | null {
  if (graceHours <= 0) return null;
  const base = Date.parse(acceptedAtIso);
  if (!Number.isFinite(base)) return null;
  let due = base + graceHours * 3600000;
  const start = appointmentStartIso ? Date.parse(appointmentStartIso) : NaN;
  if (Number.isFinite(start) && start < due) due = start;
  return new Date(due).toISOString();
}


// ═════════════════════════════════════════════════════════════════════════════
// INTERNAL CALL ORIGIN
//
// Server code that calls another of our own routes needs a base URL, and the
// obvious choice — the incoming request's origin — is wrong in two situations
// that both happen in production: a cron run has no incoming request at all,
// and a preview/proxy origin can differ from where the app actually serves.
// A deposit that silently fell back to "send them a pay link" because the
// origin was off is the kind of failure nobody reports and everybody feels.
//
// Order of trust: what the tenant declares > the platform's production URL >
// the request we happen to be handling.

export function internalOrigin(tenant?: any, requestOrigin?: string | null): string {
  const candidates = [
    tenant?.publicOrigin,
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
    process.env.NEXT_PUBLIC_APP_URL,
    requestOrigin,
  ];
  for (const c of candidates) {
    const v = String(c || '').trim().replace(/\/+$/, '');
    // Never a frozen deployment address when the real one is known.
    if (/^https?:\/\/.+/.test(v) && !isFrozenHost(v)) return v;
  }
  return String(requestOrigin || '').trim().replace(/\/+$/, '');
}

/** POST to one of our own routes with a bounded wait and one retry on a
 *  transport failure. A cold serverless start can exceed a default fetch's
 *  patience; a single retry costs a second and saves the charge. */
/** Server-to-server proof header — only when calling one of ClarityFlow's own hosts. */
export function internalHeaders(target: string): Record<string, string> {
  return process.env.CRON_SECRET && isOwnHost(target) ? { 'x-cf-internal': process.env.CRON_SECRET } : {};
}

/** Is this one of ClarityFlow's own addresses (safe to receive the server secret)? */
export function isOwnHost(origin: string): boolean {
  let host = ''; try { host = new URL(origin).host.toLowerCase(); } catch { return false; }
  const own = [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL,
    (() => { try { return process.env.NEXT_PUBLIC_APP_URL ? new URL(process.env.NEXT_PUBLIC_APP_URL).host : ''; } catch { return ''; } })()]
    .map((h) => String(h || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean);
  return own.includes(host) || host === 'app.clarityflow.com' || /^localhost(:\d+)?$/.test(host) || /^127\.0\.0\.1(:\d+)?$/.test(host);
}

export async function internalPost(
  origin: string,
  path: string,
  body: any,
  opts?: { timeoutMs?: number; retries?: number },
): Promise<{ ok: boolean; status: number; data: any; transportError?: string }> {
  const timeoutMs = opts?.timeoutMs ?? 15000;
  const retries = opts?.retries ?? 1;
  if (!origin) return { ok: false, status: 0, data: {}, transportError: 'no origin configured' };

  let lastErr = '';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${origin}${path}`, {
        method: 'POST',
        // Server-to-server proof (the booking route's trust check) — sent ONLY to
        // ClarityFlow's own hosts, never to a business-set address.
        headers: { 'Content-Type': 'application/json', ...(process.env.CRON_SECRET && isOwnHost(origin) ? { 'x-cf-internal': process.env.CRON_SECRET } : {}) },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const data = await res.json().catch(() => ({}));
      // A 5xx is worth one retry; a 4xx is a real answer and must not be.
      if (res.status >= 500 && attempt < retries) { lastErr = `server ${res.status}`; continue; }
      return { ok: res.ok, status: res.status, data };
    } catch (e: any) {
      clearTimeout(timer);
      lastErr = e?.name === 'AbortError' ? 'timed out' : String(e?.message || e).slice(0, 80);
      // Retry transport failures only.
    }
  }
  return { ok: false, status: 0, data: {}, transportError: lastErr };
}
