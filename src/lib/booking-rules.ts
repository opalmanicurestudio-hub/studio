// src/lib/booking-rules.ts — WHAT IT TAKES TO CONFIRM, BY KIND OF CLIENT (RX-01 S3c, board RX-01 "The rules, by kind of
// client"). The business's own rules read in one place for new clients, returning clients and extra caution (a poor
// booking history, or a client a manager added), from the settings that already decide them: the card for incidentals,
// deposits and Guardian, paid in full for video and phone, the hold time and owed balances. Two choices are new here:
//   returningDeposit  'same' (today) or 'none': someone who's been in before books without the deposit, unless their
//                     history asks for one, the visit is paid in full, or the service itself is set to take a deposit
//   cautionPaysInFull extra caution pays the whole price when booking, not a deposit (online payments on, Guardian on)
// Both start as today's behaviour; nothing changes until the owner picks otherwise. Pure: the booking plan
// (lib/deposit-policy, which keeps the two choices so it stays free of imports) and Settings › Booking read it.
import { bookingRulesOf, DEFAULT_BOOKING_RULES, type BookingRules, type ReturningDeposit } from './deposit-policy';
export { bookingRulesOf, DEFAULT_BOOKING_RULES, type BookingRules, type ReturningDeposit };

export type Kind = 'new' | 'returning' | 'caution' | 'list';
export const KINDS: [Kind, string][] = [['new', 'New clients'], ['returning', 'Returning'], ['caution', 'Extra caution'], ['list', 'On your list']];
export type RuleRow = { key: string; label: string; values: Record<Kind, string> };

const all = (v: string): Record<Kind, string> => ({ new: v, returning: v, caution: v, list: v });

/** The table on Settings › Booking: each rule as each kind of client meets it today. Everything it needs is passed in
 *  (the resolved settings), so it says exactly what the booking plan will do. */
export function rulesByKind(s: {
  mode: string; cardFor: 'everyone' | 'new' | 'off'; depositsLive: boolean; guardianOn: boolean; guardianPercent: number;
  remotePayInFull: boolean; holdMinutes: number; unpaidFeeRule: string; rules: Omit<BookingRules, 'groupAlwaysPays' | 'groupDepositPercent'> & { groupAlwaysPays?: number; groupDepositPercent?: number };
  /** Requests from a proven regular are accepted for you after this many visits (0: never). */ autoApproveAfter?: number;
  /** Groups are taken online: a group, or one client's several services, always arrives as one request (api/appointments/book-group). */ groupsOnline?: boolean;
}): RuleRow[] {
  const leaveCard = s.mode === 'card_on_file';   // "They leave a card": a card from everyone, and no deposit
  const cardEveryone = leaveCard || s.cardFor === 'everyone';
  // (Extra caution is a poor history: someone who's been in. Under "new clients only", their card is saved when they pay
  // online, when they're asked to.)
  const cautionFull = s.depositsLive && s.guardianOn && s.rules.cautionPaysInFull;
  const cautionPays = s.depositsLive && s.guardianOn && (!leaveCard || cautionFull);
  // (On your list, board RX-02: no deposit and no approval; the card for incidentals is asked as for anyone who's been in.)
  const card: Record<Kind, string> = cardEveryone ? all('Needed')
    : s.cardFor === 'new' ? { new: 'Needed', returning: 'Not asked', caution: cautionPays ? 'Saved when they pay online' : 'Not asked', list: 'Not asked' }
      : { new: 'Not asked', returning: 'Not asked', caution: cautionPays ? 'Saved when they pay online' : 'Not asked', list: 'Not asked' };
  const svc = 'The service’s deposit';
  const deposit: Record<Kind, string> = !s.depositsLive ? all('Off')
    : leaveCard ? { new: 'None, they leave a card', returning: 'None, they leave a card', caution: cautionFull ? 'The whole price' : 'None, unless a manager added them', list: 'None' }
      : { new: svc, returning: s.rules.returningDeposit === 'none' ? 'None' : svc,
        caution: !s.guardianOn ? svc : cautionFull ? 'The whole price' : `The service’s, or ${s.guardianPercent}% when it has none`, list: 'None' };
  const remote = s.depositsLive && s.remotePayInFull;
  const online = 'Video and phone, online';
  const full: Record<Kind, string> = { new: remote ? online : 'No', returning: remote ? online : 'No', caution: cautionFull ? 'Every booking' : remote ? online : 'No', list: remote ? online : 'No' };
  // (With the next deposit: someone with no deposit to pay has it added to their visit instead.)
  const owed: Record<Kind, string> = s.unpaidFeeRule === 'before_booking' ? all('Paid before booking') : s.unpaidFeeRule === 'keep_booking' ? all('Kept on their record')
    : s.unpaidFeeRule === 'with_deposit' ? { new: 'With the next deposit', returning: s.rules.returningDeposit === 'none' || leaveCard ? 'Added to the next visit' : 'With the next deposit', caution: leaveCard && !cautionFull ? 'Added to the next visit' : 'With the next deposit', list: 'Added to the next visit' }
      : all('Added to the next visit');
  // A group at the business's size or more (board RX-02 R2): everyone's own deposit counts, the list's and a returning
  // client's too. At the desk the organizer pays it all as one deposit. A service with no deposit (her answer, Dec 11):
  // the business's group percent when it set one; otherwise the organizer leaves a card.
  const gMin = Math.max(0, Number(s.rules.groupAlwaysPays) || 0); const p0 = Math.round(Number(s.rules.groupDepositPercent) || 0); const gPct = p0 > 100 ? 100 : p0 > 0 ? p0 : 0;
  const orNone = `The service’s, or ${gPct ? `${gPct}% when it has none` : 'the organizer’s card when it has none'}`;
  const group: Record<Kind, string> = !gMin ? all('As on their own') : !s.depositsLive ? all('Off')
    : leaveCard ? { new: deposit.new, returning: deposit.returning, caution: deposit.caution, list: 'None, they leave a card' }
      : { new: orNone, returning: orNone, caution: s.guardianOn ? deposit.caution : orNone, list: orNone };
  return [
    { key: 'card', label: 'A card on file, for incidentals', values: card },
    { key: 'deposit', label: 'Deposit', values: deposit },
    { key: 'group', label: gMin ? `In a group of ${gMin} or more` : 'In a group', values: group },
    { key: 'full', label: 'Paid in full', values: full },
    { key: 'policies', label: 'Policies agreed', values: all('When they book') },
    { key: 'forms', label: 'Questions and forms', values: all('As each form asks') },
    { key: 'owed', label: 'An unpaid fee', values: owed },
    { key: 'approval', label: 'Waits for you to say yes', values: s.mode === 'approval'
      ? { new: 'Yes', returning: (Number(s.autoApproveAfter) || 0) > 0 ? 'Yes, unless a proven regular' : 'Yes', caution: 'Yes', list: s.groupsOnline ? 'Only a group or several services' : 'No' }
      : all(s.groupsOnline ? 'Only a group or several services' : 'No') },
    { key: 'hold', label: 'Held while paying online', values: all(`${s.holdMinutes} ${s.holdMinutes === 1 ? 'minute' : 'minutes'}`) },
  ];
}
