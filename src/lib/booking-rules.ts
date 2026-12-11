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

export type Kind = 'new' | 'returning' | 'caution';
export const KINDS: [Kind, string][] = [['new', 'New clients'], ['returning', 'Returning'], ['caution', 'Extra caution']];
export type RuleRow = { key: string; label: string; values: Record<Kind, string> };

const all = (v: string): Record<Kind, string> => ({ new: v, returning: v, caution: v });

/** The table on Settings › Booking: each rule as each kind of client meets it today. Everything it needs is passed in
 *  (the resolved settings), so it says exactly what the booking plan will do. */
export function rulesByKind(s: {
  mode: string; cardFor: 'everyone' | 'new' | 'off'; depositsLive: boolean; guardianOn: boolean; guardianPercent: number;
  remotePayInFull: boolean; holdMinutes: number; unpaidFeeRule: string; rules: BookingRules;
}): RuleRow[] {
  const leaveCard = s.mode === 'card_on_file';   // "They leave a card": a card from everyone, and no deposit
  const cardEveryone = leaveCard || s.cardFor === 'everyone';
  // (Extra caution is a poor history: someone who's been in. Under "new clients only", their card is saved when they pay
  // online, when they're asked to.)
  const cautionFull = s.depositsLive && s.guardianOn && s.rules.cautionPaysInFull;
  const cautionPays = s.depositsLive && s.guardianOn && (!leaveCard || cautionFull);
  const card: Record<Kind, string> = cardEveryone ? all('Needed')
    : s.cardFor === 'new' ? { new: 'Needed', returning: 'Not asked', caution: cautionPays ? 'Saved when they pay online' : 'Not asked' }
      : { new: 'Not asked', returning: 'Not asked', caution: cautionPays ? 'Saved when they pay online' : 'Not asked' };
  const svc = 'The service’s deposit';
  const deposit: Record<Kind, string> = !s.depositsLive ? all('Off')
    : leaveCard ? { new: 'None, they leave a card', returning: 'None, they leave a card', caution: cautionFull ? 'The whole price' : 'None, unless a manager added them' }
      : { new: svc, returning: s.rules.returningDeposit === 'none' ? 'None' : svc,
        caution: !s.guardianOn ? svc : cautionFull ? 'The whole price' : `The service’s, or ${s.guardianPercent}% when it has none` };
  const remote = s.depositsLive && s.remotePayInFull;
  const online = 'Video and phone, online';
  const full: Record<Kind, string> = { new: remote ? online : 'No', returning: remote ? online : 'No', caution: cautionFull ? 'Every booking' : remote ? online : 'No' };
  // (With the next deposit: someone with no deposit to pay has it added to their visit instead.)
  const owed: Record<Kind, string> = s.unpaidFeeRule === 'before_booking' ? all('Paid before booking') : s.unpaidFeeRule === 'keep_booking' ? all('Kept on their record')
    : s.unpaidFeeRule === 'with_deposit' ? { new: 'With the next deposit', returning: s.rules.returningDeposit === 'none' || leaveCard ? 'Added to the next visit' : 'With the next deposit', caution: leaveCard && !cautionFull ? 'Added to the next visit' : 'With the next deposit' }
      : all('Added to the next visit');
  return [
    { key: 'card', label: 'A card on file, for incidentals', values: card },
    { key: 'deposit', label: 'Deposit', values: deposit },
    { key: 'full', label: 'Paid in full', values: full },
    { key: 'policies', label: 'Policies agreed', values: all('When they book') },
    { key: 'forms', label: 'Questions and forms', values: all('As each form asks') },
    { key: 'owed', label: 'An unpaid fee', values: owed },
    { key: 'hold', label: 'Held while paying online', values: all(`${s.holdMinutes} ${s.holdMinutes === 1 ? 'minute' : 'minutes'}`) },
  ];
}
