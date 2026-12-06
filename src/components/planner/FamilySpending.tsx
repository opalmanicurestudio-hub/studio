'use client';
// src/components/planner/FamilySpending.tsx — FAMILY SPENDING (canvas PL-11), the Spending tab in Family.
//   SpendingMonth   the month at a glance: what home needs each month, the household bills with the next one due (marked
//                   paid here, lib/life-bills), each budget as a bar (green under, amber close or over) with where it's
//                   headed, other spending, and what was added lately
//   SpendForm       how much, what for, who for, a note and the day; "This was for the business" sends it to Books instead
//   BudgetEditor    a monthly amount for each category that matters, and whether budgets buzz
//   HouseholdEditor the household bills themselves (the account owner's): name, amount, how often, the day due. One list
//                   with Pricing foundation, so the hourly floor follows (lib/household-bills)
// Kept under the person's own account (lib/life-spend), never the business's: only they see it.
import React, { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Initial, fieldCls, Label, Section, Card, Note, Switch, Chip, MainButton, QuietButton, callLife } from '@/components/planner/family-kit';
import { monthSummary, money, centsOf, levelOf, monthOf, EVERYONE, ME, type Budgets, type SpendEntry, type LifePerson, type SpendCategory } from '@/lib/life';
import { monthlyEquivalent, normalizeCadence, type BillCadence } from '@/lib/bills-recurrence';
import type { LifeBill } from '@/lib/life-bills';

const localToday = () => format(new Date(), 'yyyy-MM-dd');
const AMBER = 'text-[var(--warn,#b45309)]';

function Bar({ row }: { row: ReturnType<typeof monthSummary>['rows'][number] }) {
  const b = row.category.monthlyCents || 0;
  const pct = b ? Math.min(100, Math.round((row.spentCents / b) * 100)) : 0;
  const warm = row.level === 'close' || row.level === 'reached' || row.level === 'over';
  const line = row.level === 'over' ? `Over by ${money(row.spentCents - b)}. Next month starts fresh on the 1st.`
    : row.level === 'reached' ? 'Budget reached.'
    : row.paceCents != null && row.paceCents > b ? `${money(b - row.spentCents)} left, on pace for ${money(row.paceCents)}`
    : `${money(b - row.spentCents)} left${row.spentCents && row.paceCents != null ? ', on pace to stay under' : ''}`;
  return (
    <div className="space-y-1.5 py-3">
      <p className="flex items-baseline justify-between gap-3"><span className="text-[15.5px] font-semibold">{row.category.label}</span>
        <span className={cn('text-[14px] font-semibold tabular-nums', warm && AMBER)}>{money(row.spentCents)} of {money(b)}</span></p>
      <div className="relative h-2.5 overflow-hidden rounded-full bg-[var(--soft,#f5f5f7)]" role="img" aria-label={`${pct}% of the budget`}>
        <div className={cn('absolute inset-y-0 left-0 rounded-full', warm ? 'bg-[var(--warn,#b45309)]' : 'bg-[#1f7a4d] dark:bg-[#7fd1a5]')} style={{ width: `${pct}%` }} />
      </div>
      <p className={cn('text-[13px]', warm ? AMBER : 'text-[var(--muted,#6d7075)]')}>{line}</p>
    </div>
  );
}

/** When a bill is next due, said plainly: "Due today", "Due Friday", "Due Dec 28", or how late it is. */
function dueWords(due: string, today: string): { text: string; warm: boolean } {
  const days = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
  if (days < 0) return { text: `${-days === 1 ? '1 day' : `${-days} days`} late`, warm: true };
  if (days === 0) return { text: 'Due today', warm: true };
  if (days === 1) return { text: 'Due tomorrow', warm: true };
  return { text: days < 7 ? `Due ${format(parseISO(due), 'EEEE')}` : `Due ${format(parseISO(due), 'MMM d')}`, warm: false };
}

/** The household bills, next one due first, each marked paid with one tap (for the due day shown, once). */
function HouseholdBills({ bills, tenantId, toast }: { bills: LifeBill[]; tenantId: string | null | undefined; toast: any }) {
  const today = localToday();
  const [busy, setBusy] = useState('');
  const list = [...bills].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const pay = async (b: LifeBill) => {
    setBusy(b.id);
    const r = await callLife({ tenantId, action: 'bill.pay', id: b.id, due: b.dueDate });
    setBusy('');
    if (!r?.ok) { toast({ variant: 'destructive', title: 'The bill wasn’t marked paid', description: r?.error || 'Nothing changed. Try again.' }); return; }
    toast(r.already ? { title: 'That bill is already paid' } : { title: `${b.name} marked paid`, description: r.next ? `Next due ${format(parseISO(r.next), 'MMMM d')}.` : undefined });
  };
  return (
    <Card>
      {list.map((b) => {
        const d = dueWords(b.dueDate, today);
        return (
          <div key={b.id} className="flex min-h-[64px] items-center gap-3 py-2">
            <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{b.name}</span>
              <span className={cn('block truncate text-[13px]', d.warm ? AMBER : 'text-[var(--muted,#6d7075)]')}>{d.text}, {money(Math.round(Number(b.amount) * 100))}</span></span>
            <button type="button" disabled={busy === b.id} onClick={() => pay(b)} className="inline-flex h-11 shrink-0 items-center rounded-full border border-[var(--line,#ececee)] px-4 text-[14px] font-semibold disabled:opacity-50">{busy === b.id ? 'Saving' : 'Mark paid'}</button>
          </div>
        );
      })}
    </Card>
  );
}

export function SpendingMonth({ entries, budgets, people, bills = [], tenantId, toast, onAdd, onEdit, onBudgets, onHousehold }: {
  entries: SpendEntry[]; budgets: Budgets; people: LifePerson[];
  /** The person's household bills (users/{uid}/lifeBills). */ bills?: LifeBill[]; tenantId?: string | null; toast?: any;
  onAdd: () => void; onEdit: (id: string) => void; onBudgets: () => void;
  /** For the account owner: change the household bills themselves. */ onHousehold?: () => void;
}) {
  const today = localToday();
  const sum = useMemo(() => monthSummary(entries, budgets, today), [entries, budgets, today]);
  const withBudget = sum.rows.filter((r) => r.category.monthlyCents != null);
  const without = sum.rows.filter((r) => r.category.monthlyCents == null && r.spentCents > 0);
  const recent = [...entries].sort((a, b) => (b.date === a.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date))).slice(0, 8);
  const label = (id: string) => budgets.categories.find((c) => c.id === id)?.label || 'Other';
  const whoOf = (id: string) => (id === EVERYONE ? 'Everyone' : id === ME ? 'Me' : people.find((p) => p.id === id)?.name || '');
  // What home needs each month: the household bills (each as a month's amount) and the budgets. The account owner's
  // Pricing foundation counts the same (one list: lib/bills-join), so the hourly floor follows it.
  const billsMonthly = Math.round(bills.reduce((n, b) => n + monthlyEquivalent({ amount: Number(b.amount) || 0, cadence: b.cadence }), 0) * 100);
  const budgetsMonthly = budgets.categories.reduce((n, c) => n + (c.monthlyCents || 0), 0);
  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] text-[var(--muted,#6d7075)]">{format(parseISO(`${sum.month}-01`), 'MMMM')}, {sum.daysLeft} {sum.daysLeft === 1 ? 'day' : 'days'} left</p>
          <p className="text-[30px] font-semibold tracking-[-0.02em] tabular-nums">{money(sum.totalCents)}</p>
          <p className="text-[13.5px] text-[var(--muted,#6d7075)]">{sum.plannedCents ? `of ${money(sum.plannedCents)} planned this month` : 'spent this month'}</p>
        </div>
        <button type="button" onClick={onAdd} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--ink,#16171a)] px-4 text-[15px] font-semibold text-[var(--paper,#fff)]"><Plus className="h-4 w-4" aria-hidden="true" />Spent</button>
      </div>
      {(billsMonthly > 0 || budgetsMonthly > 0) && (
        <div className="rounded-2xl bg-[var(--soft,#f5f5f7)] px-4 py-3">
          <p className="text-[13px] text-[var(--muted,#6d7075)]">What home needs each month</p>
          <p className="text-[20px] font-semibold tabular-nums">{money(billsMonthly + budgetsMonthly)}</p>
          <p className="text-[13px] text-[var(--muted,#6d7075)]">{[billsMonthly ? `bills ${money(billsMonthly)}` : '', budgetsMonthly ? `budgets ${money(budgetsMonthly)}` : ''].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())}</p>
        </div>
      )}
      {bills.length > 0 && <Section title="Household bills"><HouseholdBills bills={bills} tenantId={tenantId} toast={toast} /></Section>}
      {onHousehold && <button type="button" onClick={onHousehold} className="inline-flex min-h-11 items-center rounded-full bg-[var(--soft,#f5f5f7)] px-4 text-[14.5px] font-semibold">{bills.length ? 'Change household bills' : 'Add household bills'}</button>}
      {withBudget.length > 0 ? <Card>{withBudget.map((r) => <Bar key={r.category.id} row={r} />)}</Card>
        : <Note>Set a budget for what matters, like eating out or groceries, and each one gets a bar that shows where the month is headed.</Note>}
      {without.length > 0 && <Section title="Without a budget">
        <Card>{without.map((r) => <p key={r.category.id} className="flex min-h-12 items-center justify-between gap-3 text-[15px]"><span>{r.category.label}</span><span className="font-semibold tabular-nums">{money(r.spentCents)}</span></p>)}</Card>
      </Section>}
      <button type="button" onClick={onBudgets} className="inline-flex min-h-11 items-center rounded-full bg-[var(--soft,#f5f5f7)] px-4 text-[14.5px] font-semibold">{withBudget.length ? 'Change budgets' : 'Set budgets'}</button>
      {recent.length > 0 && <Section title="Lately">
        <Card>
          {recent.map((e) => (
            <button key={e.id} type="button" onClick={() => onEdit(e.id)} className="flex min-h-[56px] w-full items-center gap-3 py-2 text-left">
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{e.note || label(e.category)}</span>
                <span className="block truncate text-[13px] text-[var(--muted,#6d7075)]">{[label(e.category), whoOf(e.personId), format(parseISO(e.date), 'MMM d')].filter(Boolean).join(', ')}</span></span>
              <span className="shrink-0 font-semibold tabular-nums">{money(e.amountCents)}</span>
            </button>
          ))}
        </Card>
      </Section>}
      <Note tone="green">Private by default. Spending is kept under your own account, like your family plans. Your team and the business never see it.</Note>
    </div>
  );
}

export function SpendForm({ entry, entries, budgets, people, meName, tenantId, canBooks, start, onDone, toast }: {
  entry?: SpendEntry; entries: SpendEntry[]; budgets: Budgets; people: LifePerson[]; meName: string; tenantId: string | null | undefined; canBooks: boolean;
  start?: { planId?: string; personId?: string; category?: string }; onDone: () => void; toast: any;
}) {
  const [amount, setAmount] = useState(entry ? (entry.amountCents / 100).toFixed(2) : '');
  const [category, setCategory] = useState(entry?.category || start?.category || budgets.categories[0]?.id || 'other');
  const [personId, setPersonId] = useState(entry?.personId || start?.personId || EVERYONE);
  const [note, setNote] = useState(entry?.note || '');
  const [date, setDate] = useState(entry?.date || localToday());
  const [business, setBusiness] = useState(false);
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(false);
  const cents = centsOf(amount);
  // What this does to its budget, said before saving.
  const cat: SpendCategory | undefined = budgets.categories.find((c) => c.id === category);
  const ahead = useMemo(() => {
    if (business || !cents || !cat?.monthlyCents || monthOf(date) !== monthOf(localToday())) return '';
    const before = entries.filter((e) => e.category === category && monthOf(e.date) === monthOf(date) && e.id !== entry?.id).reduce((n, e) => n + e.amountCents, 0);
    const after = before + cents; const lv = levelOf(after, cat.monthlyCents);
    const month = format(parseISO(`${date}`), 'MMMM');
    return lv === 'over' ? `${cat.label}: this puts you ${money(after - cat.monthlyCents)} over for ${month}` : lv === 'reached' ? `${cat.label}: this reaches the budget for ${month}` : `${cat.label}: ${money(cat.monthlyCents - after)} left after this`;
  }, [business, cents, cat, category, date, entries, entry?.id]);
  const save = async () => {
    setBusy('save');
    const body = { tenantId, amount, category, personId, note, date, ...(start?.planId && !entry ? { planId: start.planId } : {}), ...(business ? { business: true } : {}) };
    const r = await callLife(entry ? { ...body, action: 'spend.update', id: entry.id } : { ...body, action: 'spend.add' });
    setBusy('');
    if (!r.ok) { toast({ variant: 'destructive', title: 'Not saved', description: r.error }); return; }
    toast(r.books ? { title: 'Sent to Books', description: 'It’s there for you to check. It doesn’t count against your family budgets.' } : r.alert ? { title: r.alert.title, description: r.alert.body } : { title: 'Saved' });
    onDone();
  };
  const remove = async () => {
    setBusy('remove'); const r = await callLife({ tenantId, action: 'spend.remove', id: entry!.id }); setBusy('');
    if (!r.ok) { toast({ variant: 'destructive', title: 'Not removed', description: r.error }); return; }
    toast({ title: 'Removed' }); onDone();
  };
  const choosers: [string, string, any][] = [[EVERYONE, 'Everyone', 'soft'], ...people.map((p) => [p.id, p.name, p.tone] as [string, string, any]), [ME, 'Me', 'soft']];
  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <label htmlFor="spend-amount" className="block text-[13px] text-[var(--muted,#6d7075)]">How much</label>
        <div className="flex items-center justify-center gap-1">
          <span className="text-[34px] font-semibold text-[var(--muted,#6d7075)]">$</span>
          <input id="spend-amount" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 10))} placeholder="0.00"
            className="w-[200px] bg-transparent text-center text-[40px] font-semibold tracking-[-0.02em] tabular-nums text-[var(--ink,#16171a)] outline-none" />
        </div>
      </div>
      <div className="space-y-2">
        <Label>What for</Label>
        <div role="radiogroup" aria-label="What for" className="flex flex-wrap gap-2">
          {budgets.categories.map((c) => <Chip key={c.id} on={category === c.id} onClick={() => setCategory(c.id)}>{c.label}</Chip>)}
        </div>
      </div>
      {!business && <div className="space-y-2">
        <Label>Who for</Label>
        <div role="radiogroup" aria-label="Who for" className="flex flex-wrap gap-2">
          {choosers.map(([id, n, t]) => <Chip key={id} on={personId === id} onClick={() => setPersonId(id)}>{id !== EVERYONE && <Initial name={id === ME ? meName : n} tone={t} size={26} />}{n}</Chip>)}
        </div>
      </div>}
      <div className="space-y-1.5"><Label htmlFor="spend-note">Note (optional)</Label><input id="spend-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Pizza after the game" className={fieldCls} /></div>
      <div className="space-y-1.5"><Label htmlFor="spend-date">Day</Label><input id="spend-date" type="date" value={date} max={localToday()} onChange={(e) => setDate(e.target.value)} className={cn(fieldCls, 'block min-w-0 appearance-none text-left')} /></div>
      {canBooks && <div className="divide-y divide-[var(--line,#ececee)] border-y border-[var(--line,#ececee)]">
        <Switch checked={business} onChange={setBusiness} label="This was for the business" hint="Goes to Books instead, for you to check" />
      </div>}
      {business && <Note>It goes to Books as a business cost paid personally, for you to check. It doesn’t count against your family budgets, and nothing about your family goes with it.</Note>}
      {ahead && <p className={cn('text-center text-[13px]', ahead.includes('over') ? AMBER : 'text-[var(--muted,#6d7075)]')}>{ahead}</p>}
      <MainButton disabled={!cents} busy={busy === 'save'} onClick={save}>{business ? 'Send to Books' : cents ? `Save ${money(cents)}` : 'Save'}</MainButton>
      {entry && (confirm ? (
        <div className="space-y-3">
          <QuietButton danger disabled={busy === 'remove'} onClick={remove}>Remove {money(entry.amountCents)}</QuietButton>
          <QuietButton onClick={() => setConfirm(false)}>Keep it</QuietButton>
        </div>
      ) : <QuietButton onClick={() => setConfirm(true)}>Remove this</QuietButton>)}
    </div>
  );
}

export function BudgetEditor({ budgets, tenantId, onDone, toast }: { budgets: Budgets; tenantId: string | null | undefined; onDone: () => void; toast: any }) {
  const [rows, setRows] = useState(budgets.categories.map((c) => ({ id: c.id, label: c.label, amount: c.monthlyCents == null ? '' : String(Math.round(c.monthlyCents / 100)) })));
  const [alerts, setAlerts] = useState(budgets.alerts);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const bad = rows.find((r) => r.amount.trim() && centsOf(r.amount) == null);
  const save = async () => {
    setBusy(true);
    const r = await callLife({ tenantId, action: 'budgets.save', alerts, categories: rows.map((x) => ({ id: x.id, label: x.label, monthlyCents: x.amount.trim() ? centsOf(x.amount) : null })) });
    setBusy(false);
    if (!r.ok) { toast({ variant: 'destructive', title: 'Not saved', description: r.error }); return; }
    toast({ title: 'Budgets saved' }); onDone();
  };
  const add = () => { const l = adding.trim().slice(0, 30); if (!l) return; setRows([...rows.filter((r) => r.id !== 'other'), { id: '', label: l, amount: '' }, ...rows.filter((r) => r.id === 'other')]); setAdding(''); };
  return (
    <div className="space-y-6">
      <Section title="A month">
        <Card>
          {rows.map((r, i) => (
            <div key={`${r.id}-${i}`} className="flex min-h-[60px] items-center gap-3">
              <span className="min-w-0 flex-1 text-[15.5px] font-semibold">{r.label}</span>
              <div className="relative w-[120px] shrink-0">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] text-[var(--muted,#6d7075)]">$</span>
                <input inputMode="decimal" aria-label={`Budget for ${r.label}`} value={r.amount} placeholder="None" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(/[^\d.]/g, '').slice(0, 9) } : x)))} className={cn(fieldCls, 'pl-7 text-right font-semibold')} />
              </div>
              {r.id !== 'other' && <button type="button" aria-label={`Remove ${r.label}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--muted,#6d7075)]"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>}
            </div>
          ))}
        </Card>
        {bad && <p className={cn('text-[13px]', AMBER)}>Check the budget for {bad.label}.</p>}
      </Section>
      <div className="flex gap-2">
        <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add a category, like Pets" aria-label="New category" className={fieldCls} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <button type="button" disabled={!adding.trim()} onClick={add} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--soft,#f5f5f7)] px-4 text-[14.5px] font-semibold disabled:opacity-50"><Plus className="h-4 w-4" aria-hidden="true" />Add</button>
      </div>
      <div className="divide-y divide-[var(--line,#ececee)] border-y border-[var(--line,#ececee)]">
        <Switch checked={alerts} onChange={setAlerts} label="Tell me when it’s close" hint="At 80%, when you reach it, and if you go over. Only to your phone." />
      </div>
      <p className="text-[13px] text-[var(--muted,#6d7075)]">Leave a budget empty for none. Each month starts fresh on the 1st.</p>
      <MainButton disabled={!!bad} busy={busy} onClick={save}>Save budgets</MainButton>
    </div>
  );
}

// ── Household bills, changed here ────────────────────────────────────────────────────────────────────────────────────
const OFTEN: { value: BillCadence; label: string }[] = [
  { value: 'weekly', label: 'Every week' }, { value: 'bi-weekly', label: 'Every 2 weeks' }, { value: 'monthly', label: 'Every month' },
  { value: 'quarterly', label: 'Every 3 months' }, { value: 'annual', label: 'Every year' },
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const nth = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`;
type HRow = { key: string; fromBill: string | null; name: string; amount: string; cadence: BillCadence; dueDay: number };

export function HouseholdEditor({ bills, tenantId, onDone, toast }: { bills: LifeBill[]; tenantId: string | null | undefined; onDone: () => void; toast: any }) {
  // (This business's household bills; any from another business you own stay with that one.)
  const mine = bills.filter((b) => !b.tenantId || b.tenantId === tenantId);
  const others = bills.length - mine.length;
  const [rows, setRows] = useState<HRow[]>(() => [...mine].sort((a, b) => a.name.localeCompare(b.name)).map((b) => ({ key: b.id, fromBill: b.fromBill || null, name: b.name,
    amount: String(Number(b.amount) || ''), cadence: normalizeCadence(b.cadence), dueDay: Number.isFinite(Number(b.dueDay)) ? Number(b.dueDay) : 1 })));
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<HRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const bad = rows.find((r) => !r.name.trim() || centsOf(r.amount) == null);
  const monthly = rows.reduce((n, r) => n + monthlyEquivalent({ amount: (centsOf(r.amount) || 0) / 100, cadence: r.cadence }), 0);
  const save = async () => {
    setBusy(true);
    const r = await callLife({ tenantId, action: 'household.save', bills: rows.map((x) => ({ fromBill: x.fromBill, name: x.name.trim(), amount: (centsOf(x.amount) || 0) / 100, cadence: x.cadence, dueDay: x.dueDay })) });
    setBusy(false);
    if (!r?.ok) { toast({ variant: 'destructive', title: 'Not saved', description: r?.error || 'Nothing changed. Try again.' }); return; }
    toast({ title: 'Household bills saved', description: r.tmhr ? `Your hourly floor is now $${Number(r.tmhr).toFixed(2)}.` : undefined }); onDone();
  };
  return (
    <div className="space-y-6">
      {rows.length === 0 && <Note>Add the bills home pays, like the mortgage or rent, utilities, phone and insurance. They count toward what home needs each month, and your hourly floor follows.</Note>}
      {rows.map((r, i) => {
        const weekly = r.cadence === 'weekly' || r.cadence === 'bi-weekly';
        return (
          <Card key={r.key}>
            <div className="space-y-3 py-3">
              <div className="flex items-center gap-2">
                <input value={r.name} onChange={(e) => set(i, { name: e.target.value.slice(0, 80) })} placeholder="What it is, like Electric" aria-label="What the bill is" className={fieldCls} />
                <button type="button" aria-label={`Remove ${r.name || 'this bill'}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--muted,#6d7075)]"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
              </div>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] text-[var(--muted,#6d7075)]">$</span>
                <input inputMode="decimal" value={r.amount} onChange={(e) => set(i, { amount: e.target.value.replace(/[^\d.]/g, '').slice(0, 10) })} placeholder="0.00" aria-label={`How much ${r.name || 'it'} is`} className={cn(fieldCls, 'pl-7')} />
              </div>
              <div role="radiogroup" aria-label="How often" className="flex flex-wrap gap-2">
                {OFTEN.map((o) => <Chip key={o.value} on={r.cadence === o.value} onClick={() => set(i, { cadence: o.value, dueDay: (o.value === 'weekly' || o.value === 'bi-weekly') === weekly ? r.dueDay : 1 })}>{o.label}</Chip>)}
                {!OFTEN.some((o) => o.value === r.cadence) && <Chip on onClick={() => {}}>Every day</Chip>}
              </div>
              {r.cadence !== 'daily' && weekly && <div className="space-y-1.5"><span className="block text-[14.5px] text-[var(--muted,#6d7075)]">Due on</span>
                <div role="radiogroup" aria-label="Due on" className="flex gap-1">
                  {WEEKDAYS.map((d, k) => <button key={d} type="button" role="radio" aria-checked={r.dueDay === k} aria-label={d} onClick={() => set(i, { dueDay: k })}
                    className={cn('inline-flex h-11 w-11 items-center justify-center rounded-full text-[14px] font-semibold', r.dueDay === k ? 'bg-[var(--ink,#16171a)] text-[var(--paper,#fff)]' : 'bg-[var(--soft,#f5f5f7)] text-[var(--ink,#16171a)]')}>{d[0]}</button>)}
                </div></div>}
              {r.cadence !== 'daily' && !weekly && <label className="flex items-center justify-between gap-3 text-[14.5px]"><span className="text-[var(--muted,#6d7075)]">Due on</span>
                <select value={r.dueDay} onChange={(e) => set(i, { dueDay: Number(e.target.value) })} className={cn(fieldCls, 'w-auto min-w-[150px]')}>
                  {Array.from({ length: 31 }, (_, k) => k + 1).map((d) => <option key={d} value={d}>The {nth(d)}</option>)}
                </select></label>}
            </div>
          </Card>
        );
      })}
      <button type="button" onClick={() => setRows([...rows, { key: `new-${rows.length}-${Date.now()}`, fromBill: null, name: '', amount: '', cadence: 'monthly', dueDay: 1 }])}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--soft,#f5f5f7)] px-4 text-[14.5px] font-semibold"><Plus className="h-4 w-4" aria-hidden="true" />Add a bill</button>
      {rows.length > 0 && <p className="text-[14px] text-[var(--muted,#6d7075)]">{money(Math.round(monthly * 100))} a month, with each bill at its monthly amount.</p>}
      {others > 0 && <p className="text-[13px] text-[var(--muted,#6d7075)]">{others === 1 ? 'One bill comes' : `${others} bills come`} from another business you own. Change {others === 1 ? 'it' : 'them'} there.</p>}
      {bad && <p className={cn('text-[13px]', AMBER)}>{!bad.name.trim() ? 'Give each bill a name.' : `Check how much ${bad.name} is.`}</p>}
      <p className="text-[13px] text-[var(--muted,#6d7075)]">One list with What you need to earn: what home needs, and your hourly floor, follow it. Only you see these.</p>
      <MainButton disabled={!!bad} busy={busy} onClick={save}>Save household bills</MainButton>
    </div>
  );
}
