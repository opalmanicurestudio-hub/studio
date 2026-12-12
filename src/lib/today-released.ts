// src/lib/today-released.ts — SERVICE CREDIT FOR REBOOKED TIME, WAITING ON TODAY (board RP-01, "When the hour is
// filled": the desk approves each one, when the business chooses that in Policies). Pure. Each one says who, how much
// and why, gives it (with the client's email, when that message is on) or doesn't (never offered again for those
// visits), with the six seconds to undo either.
import type { TodayItem } from '@/lib/today-items';

const firstOf = (n: any) => String(n || '').trim().split(/\s+/)[0] || 'the client';
const money = (c: number) => `$${(Math.max(0, Math.round(c)) / 100).toFixed(2)}`;

export function releasedItems(list: { id: string; clientName?: string; when?: string; cents: number }[]): TodayItem[] {
  return (list || []).filter((x) => x && x.id && x.cents > 0).slice(0, 8).map((x) => {
    const name = String(x.clientName || '').trim() || 'A client'; const first = firstOf(name); const amt = money(x.cents);
    return { id: `released_${x.id}`, stream: 'money' as const, share: true,
      title: `Give ${name} a ${amt} service credit?`,
      sub: `The time they gave back${x.when ? ` on ${x.when}` : ''} was booked and paid by someone else. Once it’s given, it comes off their services.`,
      action: { kind: 'undo' as const, label: 'Give it', pending: `Giving ${first} the credit`, done: `Gave ${first} the credit`, op: { type: 'credit-approve' as const, recordId: x.id, name } },
      dismiss: { label: 'Not this time', pending: `Not giving ${first} the credit`, op: { type: 'credit-decline' as const, recordId: x.id, name } } };
  });
}
