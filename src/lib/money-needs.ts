// src/lib/money-needs.ts — WHAT IN MONEY NEEDS SOMEONE, worked out once for the Money overview's Needs you
// (components/money/MoneyOverview) and Today's money cards (lib/today-money). Pure.

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Bills not paid: how many are overdue and their total, how many are due in the next 8 days and their total, and the
 *  next one due (with its definition: name and amount). */
export function billsDue(instances: any[] | null | undefined, definitions: any[] | null | undefined, now: Date) {
  const today = dayStart(now); const week = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 8);
  const unpaid = (instances || []).filter((i: any) => i.status !== 'paid').map((i: any) => ({ id: String(i.id || ''), def: (definitions || []).find((d: any) => d.id === i.billDefinitionId), due: new Date(i.dueDate) }))
    .filter((x: any) => x.def && Number.isFinite(x.due.getTime()));
  const sum = (l: any[]) => l.reduce((a: number, x: any) => a + (Number(x.def.amount) || 0), 0);
  const overdue = unpaid.filter((x: any) => x.due < today); const soon = unpaid.filter((x: any) => x.due >= today && x.due < week);
  return { overdue: overdue.length, overdueTotal: sum(overdue), overdueIds: overdue.map((x: any) => x.id), soon: soon.length, soonTotal: sum(soon), soonIds: soon.map((x: any) => x.id),
    next: [...soon].sort((a: any, b: any) => a.due.getTime() - b.due.getTime())[0] || null };
}

const t = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
/** A sale rung up at the desk and not saved that someone should now see (the desk's Sales not recorded, OpsBoard):
 *  one that failed; a discard that stopped partway for over 3 minutes; a split payment left for over 10 minutes; a card
 *  payment taken over 2 minutes ago with the sale not saved; anything else untouched for 10 minutes (and under a day
 *  old). A table's check paid at the table is a meal still going on: only once it's been left two hours, and only when
 *  someone has paid on it. Not while a checkout is still going on. */
export function checkStuck(p: any, now: number): boolean {
  const st = String(p?.status || '');
  const tableIdle = p?.source === 'table' && st !== 'failed' && (!(Array.isArray(p?.tenders) && p.tenders.some((x: any) => x && !x.refundedAt)) || now - t(p?.updatedAt || p?.preparedAt) < 2 * 3600000);
  if (tableIdle && st !== 'discarding') return false;
  if (st === 'discarding') return now - (t(p?.discardingAt || p?.updatedAt) || 0) > 3 * 60000;
  return st === 'failed' || (st === 'partial' && now - t(p?.updatedAt || p?.preparedAt) > 10 * 60000) || (st === 'paid_waiting' && now - t(p?.paidAt || p?.updatedAt) > 2 * 60000)
    || (now - t(p?.updatedAt || p?.preparedAt) > 10 * 60000 && now - t(p?.preparedAt) < 24 * 3600000);
}

/** A check paid (in part or whole) but never closed, so it isn't in the sales yet: who or which table, and what was
 *  taken. Null when nothing was taken on it, or (given `now`) while its checkout is still going on (checkStuck). */
export function openCheckOf(pc: any, now?: number): { name: string; cents: number } | null {
  if (!['partial', 'paid_waiting'].includes(String(pc?.status || ''))) return null;
  if (now !== undefined && !checkStuck(pc, now)) return null;
  const taken = String(pc?.status) === 'paid_waiting' ? Math.round(Number(pc?.paidCents) || 0)
    : Math.round((Array.isArray(pc?.tenders) ? pc.tenders : []).filter((x: any) => x && !x.refundedAt).reduce((n: number, x: any) => n + (Number(x.amount) || 0) + (Number(x.tip) || 0), 0) * 100);
  return taken > 0 ? { name: String(pc?.tableName ? `Table ${pc.tableName}` : pc?.clientName || 'A check'), cents: taken } : null;
}
