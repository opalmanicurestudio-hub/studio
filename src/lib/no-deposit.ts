// src/lib/no-deposit.ts — YOUR NO-DEPOSIT LIST (board RX-02, round R1). Clients a manager has said never pay a deposit:
// kept on the client's record as noDeposit { on, at, by, byId, why, keptAt }, added and taken off by a manager only
// (api/clients/no-deposit, kept in the activity log). On the list they book without a deposit and without waiting for
// approval, wherever they book (lib/deposit-policy); a video or phone visit, a service paid in full, and a manager's
// "ask this client for a deposit" still win. Missing a visit doesn't take them off: Needs you asks (her answer, Dec 10),
// and a manager keeps them on it (keptAt) or takes them off. Pure: the plan, Settings › Booking, the profile and Needs
// you read it.
import type { TodayItem } from '@/lib/today-items';

export type NoDeposit = { on: true; at: string; by: string; byId: string; why: string | null; keptAt: string | null };

const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) || 0 : v?.toDate ? v.toDate().getTime() : typeof v === 'number' ? v : 0);

export function noDepositOf(client: any): NoDeposit | null {
  const n = client?.noDeposit;
  if (!n || n.on !== true) return null;
  return { on: true, at: String(n.at || ''), by: String(n.by || 'A manager'), byId: String(n.byId || ''), why: n.why ? String(n.why).slice(0, 200) : null, keptAt: n.keptAt ? String(n.keptAt) : null };
}
export const onNoDepositList = (client: any): boolean => client?.noDeposit?.on === true && client?.requireDeposit !== true;

const MISSED = ['no_show', 'no-show', 'noshow'];
/** Visits they missed since a manager added them, or last kept them on: what Needs you asks about. Newest first. */
export function missedSince(client: any, appointments: any[]): any[] {
  const n = noDepositOf(client); if (!n) return [];
  const from = Math.max(ms(n.at), ms(n.keptAt));
  return (appointments || []).filter((a) => a && MISSED.includes(String(a.status || '').toLowerCase()) && ms(a.startTime) > from)
    .sort((x, y) => ms(y.startTime) - ms(x.startTime));
}

/** "Added by Jo, Nov 2" (and why, when they said). */
export function noDepositLine(n: NoDeposit, tz?: string | null): string {
  let d = '';
  try { d = new Date(ms(n.at)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(tz ? { timeZone: tz } : {}) }); } catch { d = ''; }
  const who = String(n.by || 'A manager').split(' ')[0];
  return `Added by ${who}${d ? `, ${d}` : ''}${n.why ? `. “${n.why}”` : ''}`;
}

/** Needs you, for a manager (board RX-02 R1): a client on the list who missed a visit since they were added or last
 *  kept on. Keep them on it (the button), or Take off (with six seconds to undo). From the visits Today has loaded. */
export function noDepositItems(clients: any[], appointments: any[]): TodayItem[] {
  const byClient = new Map<string, any[]>();
  for (const a of appointments || []) { const id = a?.clientId ? String(a.clientId) : ''; if (id) (byClient.get(id) || byClient.set(id, []).get(id)!).push(a); }
  const out: TodayItem[] = [];
  for (const c of clients || []) {
    const id = c?.id ? String(c.id) : ''; if (!id || !noDepositOf(c)) continue;
    const missed = missedSince(c, byClient.get(id) || []); if (!missed.length) continue;
    const name = String(c.name || missed[0].clientName || 'A client').trim(); const first = name.split(/\s+/)[0];
    out.push({ id: `nodep_${id}_${missed[0].id || ms(missed[0].startTime)}`, stream: 'bookings', at: ms(missed[0].startTime),
      title: missed.length === 1 ? `${name} missed a visit` : `${name} missed ${missed.length} visits`,
      sub: `On your no-deposit list. ${first} stays on it unless you take them off.`,
      action: { kind: 'undo', label: `Keep ${first} on it`, pending: `Keeping ${first} on the list`, done: `${first} stays on the list`, op: { type: 'nodep-keep', clientId: id, name } },
      dismiss: { label: 'Take off', pending: `Taking ${first} off the list`, op: { type: 'nodep-off', clientId: id, name } } });
  }
  return out;
}
