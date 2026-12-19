// src/lib/settings-clashes.ts — SETTINGS THAT WORK AGAINST EACH OTHER (settings audit, round S1). Two choices that
// each look fine alone but together quietly stop something: asking clients to pay to hold a time when no service takes
// a deposit, a fee with no card or deposit to take it from. Each comes with the fix: a one-tap change (written only
// when the owner taps it) or the place to put it right. Settings home shows them beside the settings map's own warnings
// (lib/settings-map attentionItems). Pure.
import { resolvePolicy } from '@/lib/booking-policies';
import { cardForOf } from '@/lib/deposit-policy';
import { GRACE_EVENTS, graceRule } from '@/lib/grace';
import { resolveQuietHours } from '@/lib/message-policy';

export type Clash = { id: string; words: string; fix: { label: string; patch: Record<string, any> } | { label: string; href: string } };

export function clashesOf(t: any, services: any[] | null | undefined): Clash[] {
  const tn = t || {}; const out: Clash[] = [];
  const menu = (services || []).filter((s: any) => s && s.isActive !== false && !s.archived && !s.ownerRenterId);
  const withDeposit = menu.filter((s: any) => resolvePolicy(tn, s).deposit.required.value);
  const mode = tn.bookingMode?.mode || 'instant';

  if (mode === 'deposit_required' && menu.length > 0 && withDeposit.length === 0) out.push({ id: 'hold_no_deposit',
    words: 'Clients are asked to pay to hold a time, but no service takes a deposit, so every booking confirms without one.',
    fix: { label: 'Add a deposit to a service', href: '/services' } });

  const feeSet = (tn.noShowFeeMode || 'full_service') !== 'none' || (tn.defaultCancellationMode || 'matrix') !== 'none';
  if (feeSet && cardForOf(tn) === 'off' && mode !== 'card_on_file' && withDeposit.length === 0 && menu.length > 0) out.push({ id: 'fee_no_card',
    words: 'You charge for late cancellations and missed visits, but clients leave no card and pay no deposit, so a fee can only be asked for at their next visit.',
    fix: { label: 'Ask every client for a card', patch: { 'bookingMode.cardFor': 'everyone', 'bookingMode.requireCardOnFile': true } } });

  const movesDeposit = GRACE_EVENTS.filter((g) => { const r = graceRule(tn, g.id); return r.enabled === true && r.permits === 'transfer_deposit'; });
  if (movesDeposit.length && withDeposit.length === 0 && menu.length > 0) out.push({ id: 'waiver_no_deposit',
    words: `A courtesy waiver moves the deposit to a new time (${movesDeposit.map((g) => g.label.toLowerCase()).join(', ')}), but no service takes a deposit, so it does nothing.`,
    fix: { label: 'Choose what the waiver does', href: '/settings/policies' } });

  const q = resolveQuietHours(tn);
  if (q.enabled && q.startHour === q.endHour) out.push({ id: 'quiet_empty',
    words: 'Quiet hours start and end at the same hour, so they never apply.',
    fix: { label: 'Quiet from 9 pm to 8 am', patch: { 'messageQuietHours.startHour': 21, 'messageQuietHours.endHour': 8 } } });

  return out;
}
