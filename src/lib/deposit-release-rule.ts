// src/lib/deposit-release-rule.ts — THE RULE FOR WHEN AN UNPAID DEPOSIT MAY CANCEL A VISIT, on its own (lib/deposit-release
// has the reasons, and the server work that follows). Pure, with nothing server-only, so the screens can use it too:
// the planner card, the held booking and the desk (lib/held-booking). Telling the desk and the client stays in
// lib/deposit-release, which the browser never loads.
import { holdMinutesOf } from '@/lib/deposit-policy';
export type ReleaseCall = 'wait' | 'chase' | 'release' | 'desk';
const H = 3600e3;
const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) || 0 : v?.toDate ? v.toDate().getTime() : Number(v) || 0);

export function protectHoursOf(tenant: any): number {
  const v = Number(tenant?.bookingMode?.depositProtectHours); return Number.isFinite(v) && v >= 0 && v <= 72 ? v : 18;
}
export function releaseCall(a: any, now: number, tenant: any, holdMin: number = holdMinutesOf(tenant)): ReleaseCall {
  if (a?.status !== 'pending_payment' || a?.depositStatus === 'paid') return 'wait';
  if (a.depositDeskHold === true) return 'wait';                                   // the desk has it
  // An accepted request with no deadline: the shop set the payment grace to 0 ("no limit") — never released by a clock.
  if (a.decidedAt && !a.paymentDueAt && Number((tenant?.bookingMode || {}).paymentGraceHours) === 0) return 'wait';
  const start = ms(a.startTime); const created = ms(a.createdAt);
  const due = a.paymentDueAt ? ms(a.paymentDueAt) : created ? created + holdMin * 60000 : NaN;
  const lead = start - now; const protect = protectHoursOf(tenant) * H;
  const walkAway = !a.paymentDueAt && created && now - created < 2 * H;           // a checkout abandoned just now
  if (!Number.isFinite(due) || due > now) return start && lead < 48 * H && lead > 0 && !a.depositChaseAt && !walkAway ? 'chase' : 'wait';
  if (walkAway || !start || lead >= protect) return 'release';
  return 'desk';
}
