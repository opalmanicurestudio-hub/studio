'use client';
// src/app/(app)/financials/page.tsx — WHAT YOU NEED TO EARN (Pricing foundation; canvas PL-14 "What you need to earn" and
// "Changing a business cost"). One number, the hourly floor, and the four lines it comes from: what home needs (the
// account owner's household bills and budgets, one total from Family, never the details here), what the business costs,
// the hours open a month (opening hours, less time off), and the sum. Below it, the business's costs, each changed in a
// sheet and saved at once: saving puts it in Bills with its next due date (lib/bills-join) and moves the floor
// (lib/hourly-floor-server), with no separate step. Someone else on the team sees the floor as it stands and the
// business's costs, never home's.
import React, { useState, useMemo, useEffect } from 'react';
import { AppHeader } from '@/components/shared/AppHeader';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Plus, Trash2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useFirebase, useCollection, useMemoFirebase } from '@/firebase';
import { collection, doc, writeBatch, query, where, setDoc } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { nanoid } from 'nanoid';
import { useTenant } from '@/context/TenantContext';
import { useInventory } from '@/context/InventoryContext';
import { rateAddOns, stationMinutes } from '@/lib/product-cost';
import { monthlyEquivalent, normalizeCadence, type BillCadence } from '@/lib/bills-recurrence';
import { billableHours, BOOKED_WEEKS, floorOf, monthlyTotal, taxesMonthly } from '@/lib/hourly-floor';
import { WhatIfArea } from '@/components/floor/WhatIfArea';

const BUSINESS_TEMPLATE = [
  { name: 'Rent & Facility', bills: [{ title: 'Rent', amount: 0, dueDay: 1 }, { title: 'Business Insurance', amount: 0, dueDay: 20 }, { title: 'Parking / Building Fees', amount: 0, dueDay: 1 }] },
  { name: 'Utilities', bills: [{ title: 'Electric', amount: 0, dueDay: 20 }, { title: 'Water', amount: 0, dueDay: 20 }, { title: 'Internet', amount: 0, dueDay: 20 }] },
  { name: 'Systems & Admin', bills: [{ title: 'Booking Software', amount: 0, dueDay: 5 }, { title: 'Point of Sale / POS', amount: 0, dueDay: 1 }, { title: 'Marketing / Ads', amount: 0, dueDay: 1 }, { title: 'Accounting Software', amount: 0, dueDay: 1 }, { title: 'Website / Domain', amount: 0, dueDay: 1 }] },
  { name: 'Supplies & Inventory', bills: [{ title: 'Backbar / Product Reserve', amount: 0, dueDay: 1 }, { title: 'Tools & Equipment', amount: 0, dueDay: 1 }, { title: 'Sanitation Supplies', amount: 0, dueDay: 1 }] },
  { name: 'Business Debt', bills: [{ title: 'Business Loan', amount: 0, dueDay: 1 }, { title: 'Tax Reserve (set aside)', amount: 0, dueDay: 1 }, { title: 'Credit Card (biz)', amount: 0, dueDay: 25 }] },
];
const starter = () => ({ id: nanoid(), name: 'Business costs', isActive: true, categories: BUSINESS_TEMPLATE.map((c) => ({ ...c, bills: c.bills.map((b) => ({ ...b, id: nanoid(), cadence: 'monthly' })) })) });
const withIds = (p: any) => ({ ...p, categories: (Array.isArray(p?.categories) ? p.categories : []).map((c: any) => ({ ...c, bills: (Array.isArray(c?.bills) ? c.bills : []).map((b: any) => ({ ...b, id: b?.id || nanoid() })) })) });

const OFTEN: { value: BillCadence; label: string }[] = [
  { value: 'weekly', label: 'Every week' }, { value: 'bi-weekly', label: 'Every 2 weeks' }, { value: 'monthly', label: 'Every month' },
  { value: 'quarterly', label: 'Every 3 months' }, { value: 'annual', label: 'Every year' },
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const nth = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`;
const isWeekly = (c: unknown) => { const n = normalizeCadence(String(c || '')); return n === 'weekly' || n === 'bi-weekly'; };
const usd = (v: number, cents = false) => `$${(Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
/** "Due the 5th", "Every week, on Thursday", "Every 3 months, the 15th". */
function whenWords(b: any): string {
  const c = normalizeCadence(b?.cadence); const d = Number(b?.dueDay);
  if (c === 'daily') return 'Every day';
  if (isWeekly(c)) return `${c === 'weekly' ? 'Every week' : 'Every 2 weeks'}, on ${WEEKDAYS[((Number.isFinite(d) ? d : 1) % 7 + 7) % 7]}`;
  const day = Number.isFinite(d) && d >= 1 ? `the ${nth(Math.min(31, d))}` : 'the 1st';
  return c === 'monthly' ? `Due ${day}` : `${c === 'quarterly' ? 'Every 3 months' : 'Every year'}, ${day}`;
}
const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2';
const field = 'h-11 w-full rounded-xl border border-border bg-background px-3 text-[15px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground';

type Draft = { cat: string; id: string | null; title: string; amount: string; cadence: BillCadence; dueDay: number; paymentUrl: string; lateFee: string };

export default function FinancialFoundationPage() {
  const { firestore, user } = useFirebase();
  const { selectedTenant } = useTenant();
  const tenantId = selectedTenant?.id;
  const { toast } = useToast();
  // Home's part is the account owner's alone (their own pay and household bills): no one else on the team reads it.
  const isAccountOwner = !!user?.uid && selectedTenant?.userId === user.uid;
  const lifestyleQ = useMemoFirebase(() => (tenantId && isAccountOwner ? collection(firestore, `tenants/${tenantId}/lifestyleProfiles`) : null), [firestore, tenantId, isAccountOwner]);
  const businessQ = useMemoFirebase(() => (tenantId ? collection(firestore, `tenants/${tenantId}/businessProfiles`) : null), [firestore, tenantId]);
  const scheduleQ = useMemoFirebase(() => (tenantId ? query(collection(firestore, `tenants/${tenantId}/scheduleProfiles`), where('isActive', '==', true)) : null), [firestore, tenantId]);
  const { data: lifestyleData } = useCollection<any>(lifestyleQ);
  const { data: businessData, isLoading: bLoading } = useCollection<any>(businessQ);
  const { data: scheduleData } = useCollection<any>(scheduleQ);

  const plans = useMemo(() => { const l = (businessData || []).map(withIds); return l.length ? l : bLoading ? [] : [starter()]; }, [businessData, bLoading]);
  const plan = useMemo(() => plans.find((p: any) => p.isActive) || plans[0] || null, [plans]);
  const home = useMemo(() => (lifestyleData || []).find((p: any) => p.isActive) || null, [lifestyleData]);
  const schedule = useMemo(() => (scheduleData || [])[0] || null, [scheduleData]);

  // Running-cost items used and equipment wear: what they'd add, for the owner to count or not.
  const { inventory, services } = useInventory();
  const since = useMemo(() => new Date(Date.now() - 30 * 86400000).toISOString(), []);
  const usedQ = useMemoFirebase(() => (firestore && tenantId && isAccountOwner ? query(collection(firestore, 'tenants', tenantId, 'stockCorrections'), where('date', '>=', since)) : null), [firestore, tenantId, since, isAccountOwner]);
  const { data: recentMoves } = useCollection<any>(usedQ);
  const homeMonthly = isAccountOwner ? monthlyTotal(home) : 0;
  const businessMonthly = monthlyTotal(plan);
  const totalHours = billableHours(schedule);
  // How full the owner has been: their own calendar's last eight weeks, against the hours open (canvas PL-15).
  const t: any = selectedTenant;
  // (Worked out on the server, from the owner's own visits: never every visit in the business streamed to this page.)
  const [booked, setBooked] = useState<{ share: number; bookedHours: number; openHours: number } | null>(null);
  const [ownerStaffId, setOwnerStaffId] = useState('');
  useEffect(() => {
    if (!isAccountOwner || !tenantId) return; let on = true;
    (async () => {
      const tk = await getAuth().currentUser?.getIdToken().catch(() => '');
      const r = tk ? await fetch('/api/bridge', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tk}` }, body: JSON.stringify({ tenantId, action: 'booked' }) }).then((x) => x.json()).catch(() => null) : null;
      if (on && r?.ok) { setBooked(r.booked || null); setOwnerStaffId(String(r.staffId || '')); }
    })();
    return () => { on = false; };
  }, [isAccountOwner, tenantId, schedule?.week]);
  const [useBooked, setUseBooked] = useState<boolean>(t?.floorBooked?.on === true);
  const [taxPct, setTaxPct] = useState<number | null>(Number(t?.floorTaxPct) > 0 ? Number(t.floorTaxPct) : null);
  const [otherTax, setOtherTax] = useState(''); const [otherOpen, setOtherOpen] = useState(false);
  useEffect(() => { setUseBooked(t?.floorBooked?.on === true); }, [t?.id, t?.floorBooked?.on]);
  useEffect(() => { const v = Number(t?.floorTaxPct); setTaxPct(v > 0 ? v : null); setOtherOpen(v > 0 && ![20, 25, 30].includes(v)); setOtherTax(v > 0 && ![20, 25, 30].includes(v) ? String(v) : ''); }, [t?.id, t?.floorTaxPct]);
  const bookedOn = isAccountOwner && useBooked && !!booked;
  const hours = bookedOn && booked ? totalHours * booked.share : totalHours;
  const extra = useMemo(() => rateAddOns(inventory || [], recentMoves || [], hours), [inventory, recentMoves, hours]);
  const [incRunning, setIncRunning] = useState<boolean>((selectedTenant as any)?.rateIncludes?.runningCosts === true);
  const [incWear, setIncWear] = useState<boolean>((selectedTenant as any)?.rateIncludes?.equipmentWear === true);
  // The business loads after the page: take its saved choices when it arrives, or when another business is chosen.
  useEffect(() => { setIncRunning((selectedTenant as any)?.rateIncludes?.runningCosts === true); setIncWear((selectedTenant as any)?.rateIncludes?.equipmentWear === true); }, [selectedTenant?.id, (selectedTenant as any)?.rateIncludes?.runningCosts, (selectedTenant as any)?.rateIncludes?.equipmentWear]);
  const counted = (incRunning ? extra.runningPerMonth : 0) + (incWear ? extra.wearPerMonth : 0);
  const taxShare = isAccountOwner && taxPct ? taxPct / 100 : 0;
  const taxes = taxesMonthly(homeMonthly, taxShare);
  const parts = { homeMonthly, businessMonthly, taxShare, runningMonthly: incRunning ? extra.runningPerMonth : 0, wearMonthly: incWear ? extra.wearPerMonth : 0 };
  const live = floorOf({ ...parts, hours });
  const everyOpen = floorOf({ ...parts, hours: totalHours });
  // (A tax line kept in business costs as well would count taxes twice.)
  const taxLine = taxPct ? (plan?.categories || []).flatMap((c: any) => c.bills || []).find((b: any) => Number(b.amount) > 0 && /tax (reserve|savings|set ?aside)|reserve.*tax|set aside.*tax|estimated tax|income tax/i.test(String(b.title || ''))) : null;
  const saved = Number(selectedTenant?.tmhr) || 0;
  const shown = isAccountOwner ? live : saved;

  const [busy, setBusy] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [taxBurden, setTaxBurden] = useState('');
  useEffect(() => { setTaxBurden(String(selectedTenant?.employerTaxBurdenPct ?? 10)); }, [selectedTenant?.id, selectedTenant?.employerTaxBurdenPct]);
  const [vacation, setVacation] = useState(''); const [holidays, setHolidays] = useState('');
  useEffect(() => { setVacation(String(schedule?.timeOff?.vacationDays ?? 0)); setHolidays(String(schedule?.timeOff?.holidays ?? 0)); }, [schedule?.timeOff?.vacationDays, schedule?.timeOff?.holidays]);

  /** After a save: Bills follow, and the floor (lib/bills-join, lib/hourly-floor-server). */
  const follow = async (done: string) => {
    const tk = await getAuth().currentUser?.getIdToken().catch(() => '');
    const r = tk && tenantId ? await fetch('/api/bills', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tk}` }, body: JSON.stringify({ tenantId, action: 'sync' }) }).then((x) => x.json()).catch(() => null) : null;
    toast(r?.ok ? { title: done, description: r.tmhr ? `Your hourly floor is ${usd(Number(r.tmhr), true)}.` : 'Bills are up to date.' } : { variant: 'destructive', title: 'Saved, but Bills didn’t update', description: 'Save again to try once more.' });
  };
  /** The owner's choice of running costs and wear is kept with the amounts it counts, so the floor can follow on its own. */
  const ownerChoices = (o: { tax?: number | null; booked?: boolean } = {}) => (isAccountOwner ? { rateIncludes: { runningCosts: incRunning, equipmentWear: incWear },
    rateAddOnsMonthly: { running: Math.round(extra.runningPerMonth * 100) / 100, wear: Math.round(extra.wearPerMonth * 100) / 100 },
    floorTaxPct: o.tax !== undefined ? o.tax : taxPct, floorBooked: { on: (o.booked !== undefined ? o.booked : useBooked) && !!ownerStaffId, staffId: ownerStaffId || null } } : {});
  /** Taxes set aside, or counting the hours booked: chosen, saved, and the floor follows. */
  const chooseFloor = async (o: { tax?: number | null; booked?: boolean }) => {
    if (!isAccountOwner || !firestore || !tenantId) return;
    if (o.tax !== undefined) setTaxPct(o.tax); if (o.booked !== undefined) setUseBooked(o.booked);
    try { await setDoc(doc(firestore, 'tenants', tenantId), ownerChoices(o), { merge: true }); } catch { toast({ variant: 'destructive', title: 'That didn’t save. Try again.' }); return; }
    await follow('Saved');
  };
  const saveOtherTax = () => { const v = Math.round(Number(otherTax)); if (Number.isFinite(v) && v >= 1 && v <= 60 && v !== taxPct) void chooseFloor({ tax: v }); };
  const savePlan = async (next: any, done: string) => {
    if (!firestore || !tenantId) return false;
    setBusy('plan');
    try {
      await setDoc(doc(firestore, `tenants/${tenantId}/businessProfiles/${next.id}`), next);
      if (isAccountOwner) await setDoc(doc(firestore, 'tenants', tenantId), ownerChoices(), { merge: true });
    } catch { setBusy(''); toast({ variant: 'destructive', title: 'That didn’t save. Try again.' }); return false; }
    setBusy(''); await follow(done); return true;
  };

  const openItem = (cat: string, b: any | null) => setDraft(b
    ? { cat, id: b.id, title: String(b.title || ''), amount: Number(b.amount) > 0 ? String(b.amount) : '', cadence: normalizeCadence(b.cadence), dueDay: Number.isFinite(Number(b.dueDay)) ? Number(b.dueDay) : 1, paymentUrl: String(b.paymentUrl || ''), lateFee: Number(b.lateFee) > 0 ? String(b.lateFee) : '' }
    : { cat: cat || (plan?.categories?.[0]?.name || 'Business costs'), id: null, title: '', amount: '', cadence: 'monthly', dueDay: 1, paymentUrl: '', lateFee: '' });
  const amountOk = (v: string) => /^\d+(\.\d{1,2})?$/.test(v.trim()) && Number(v) >= 0 && Number(v) <= 1_000_000;
  const draftBad = draft ? (!draft.title.trim() ? 'Say what it is.' : !amountOk(draft.amount || '0') ? 'Type how much it is.' : draft.lateFee && !amountOk(draft.lateFee) ? 'Check the late fee.' : draft.paymentUrl && !/^https?:\/\//i.test(draft.paymentUrl.trim()) ? 'A link to pay online starts with https://' : '') : '';
  const saveItem = async () => {
    if (!draft || draftBad || !plan) return;
    const item = { title: draft.title.trim().slice(0, 80), amount: Math.round(Number(draft.amount || 0) * 100) / 100, cadence: draft.cadence, dueDay: draft.dueDay,
      paymentUrl: draft.paymentUrl.trim().slice(0, 500), lateFee: draft.lateFee ? Math.round(Number(draft.lateFee) * 100) / 100 : 0 };
    const cats = (plan.categories || []).map((c: any) => ({ ...c, bills: (c.bills || []).filter((b: any) => b.id !== draft.id) }));
    const old = draft.id ? (plan.categories || []).flatMap((c: any) => c.bills || []).find((b: any) => b.id === draft.id) : null;
    const into = cats.find((c: any) => c.name === draft.cat) || (cats.push({ name: draft.cat, bills: [] }), cats[cats.length - 1]);
    into.bills = [...into.bills, { ...(old || {}), id: draft.id || nanoid(), ...item, isCustom: old ? !!old.isCustom : true }];
    if (await savePlan({ ...plan, categories: cats }, `${item.title} saved`)) setDraft(null);
  };
  const removeItem = async () => {
    if (!draft?.id || !plan) return;
    const cats = (plan.categories || []).map((c: any) => ({ ...c, bills: (c.bills || []).filter((b: any) => b.id !== draft.id) }));
    if (await savePlan({ ...plan, categories: cats }, `${draft.title || 'That cost'} taken out`)) setDraft(null);
  };
  const choose = async (running: boolean, wear: boolean) => {
    if (!isAccountOwner || !firestore || !tenantId) return;
    setIncRunning(running); setIncWear(wear);
    try { await setDoc(doc(firestore, 'tenants', tenantId), { rateIncludes: { runningCosts: running, equipmentWear: wear }, rateAddOnsMonthly: { running: Math.round(extra.runningPerMonth * 100) / 100, wear: Math.round(extra.wearPerMonth * 100) / 100 } }, { merge: true }); }
    catch { toast({ variant: 'destructive', title: 'That didn’t save. Try again.' }); return; }
    await follow('Saved');
  };
  const saveTax = async () => {
    const v = Math.round(Number(taxBurden) * 10) / 10;
    if (!firestore || !tenantId || !Number.isFinite(v) || v < 0 || v > 60 || v === Number(selectedTenant?.employerTaxBurdenPct ?? 10)) return;
    await setDoc(doc(firestore, 'tenants', tenantId), { employerTaxBurdenPct: v }, { merge: true }).then(() => toast({ title: 'Saved' })).catch(() => toast({ variant: 'destructive', title: 'That didn’t save. Try again.' }));
  };
  const saveTimeOff = async () => {
    if (!firestore || !tenantId || !schedule?.id) return;
    const v = Math.max(0, Math.min(200, Math.round(Number(vacation) || 0))); const h = Math.max(0, Math.min(60, Math.round(Number(holidays) || 0)));
    if (v === Number(schedule?.timeOff?.vacationDays ?? 0) && h === Number(schedule?.timeOff?.holidays ?? 0)) return;
    try { await setDoc(doc(firestore, `tenants/${tenantId}/scheduleProfiles/${schedule.id}`), { timeOff: { ...(schedule.timeOff || {}), vacationDays: v, holidays: h } }, { merge: true }); }
    catch { toast({ variant: 'destructive', title: 'That didn’t save. Try again.' }); return; }
    await follow('Time off saved');
  };
  // (Hours changed in Settings, or the floor never saved since: the owner puts the floor shown here in use. With no hours,
  // nothing is saved: a $0 floor would make every service's time free.)
  const updateFloor = async () => {
    if (!isAccountOwner || !firestore || !tenantId) return;
    if (!(totalHours > 0)) { toast({ variant: 'destructive', title: 'Set your opening hours first' }); return; }
    setBusy('floor');
    try { await setDoc(doc(firestore, 'tenants', tenantId), ownerChoices(), { merge: true }); } catch { setBusy(''); toast({ variant: 'destructive', title: 'That didn’t save. Try again.' }); return; }
    setBusy(''); await follow('Floor updated');
  };
  const switchPlan = async (id: string) => {
    if (!firestore || !tenantId || id === plan?.id) return;
    const batch = writeBatch(firestore);
    for (const p of plans) batch.set(doc(firestore, `tenants/${tenantId}/businessProfiles/${p.id}`), { ...p, isActive: p.id === id });
    try { await batch.commit(); } catch { toast({ variant: 'destructive', title: 'That didn’t switch. Try again.' }); return; }
    await follow('Plan switched');
  };
  const copyPlan = async () => {
    if (!firestore || !tenantId || !plan) return;
    const next = { ...withIds({ categories: (plan.categories || []).map((c: any) => ({ ...c, bills: (c.bills || []).map((b: any) => ({ ...b, id: '' })) })) }), id: nanoid(), name: `${plan.name || 'Business costs'}, a copy`, isActive: false };
    await setDoc(doc(firestore, `tenants/${tenantId}/businessProfiles/${next.id}`), next).then(() => toast({ title: 'A copy to try changes on', description: 'Switch to it when you want the floor to use it.' })).catch(() => toast({ variant: 'destructive', title: 'That didn’t save. Try again.' }));
  };

  const groups = (plan?.categories || []).filter((c: any) => (c.bills || []).length > 0);
  // Each service's time at the floor: the ones furthest under first.
  const svcAll = (services || []).filter((x: any) => x?.type !== 'addon' && !x?.archived && Number(x?.price) > 0 && Number(x?.duration) > 0)
    .map((x: any) => ({ id: String(x.id), name: String(x.name || 'A service'), price: Number(x.price), minutes: Math.round(stationMinutes(x)) }));
  const svcRows = svcAll.map((x) => ({ ...x, cost: (x.minutes / 60) * shown })).sort((a, b) => (a.price - a.cost) - (b.price - b.cost)).slice(0, 6);
  const muted = 'text-muted-foreground';
  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground">
      <AppHeader title="What you need to earn" />
      <main className="mx-auto w-full min-w-0 max-w-2xl flex-1 space-y-8 p-4 md:p-8">
        <section className="flex flex-col items-center gap-1 pt-2 text-center" aria-labelledby="floor-title">
          <h1 id="floor-title" className={cn('text-[13px] font-medium', muted)}>Your hourly floor</h1>
          <p className="text-[44px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{usd(shown, true)}</p>
          <p className={cn('text-[13px]', muted)}>{!(totalHours > 0) ? 'Set your opening hours to work it out.' : bookedOn ? 'An hour, at the hours you actually book. Services are costed at this rate for the time they take.' : 'Services are costed at this rate for the time they take.'}</p>
          {!isAccountOwner && <p className={cn('max-w-md text-[13px]', muted)}>It includes the owner’s own pay, so only the owner sees how it’s made. A change to a business cost here moves it.</p>}
          {isAccountOwner && totalHours > 0 && Math.abs(Math.round(live * 100) - Math.round(saved * 100)) >= 1 && <div className="mt-2 flex flex-col items-center gap-2">
            <p className={cn('text-[13px]', muted)}>The floor in use is {usd(saved, true)}.</p>
            <button type="button" onClick={() => void updateFloor()} disabled={busy === 'floor'} className={cn(btn, 'bg-foreground text-background')}>{busy === 'floor' ? 'Saving' : `Use ${usd(live, true)}`}</button>
          </div>}
        </section>

        <section className="rounded-3xl border border-border bg-card px-4" aria-label="Where the floor comes from">
          {isAccountOwner && (
            <div className="flex items-start justify-between gap-3 border-b border-border py-3">
              <span className="min-w-0"><span className="block text-[15px] font-semibold">Home needs {usd(homeMonthly)} a month</span>
                <span className={cn('block text-[13px]', muted)}>Your household bills and budgets in Family. Only you see these.</span></span>
              <a href="/planner?family=spending" className={cn(btn, 'shrink-0 border border-border')}>Change in Family</a>
            </div>
          )}
          <div className="border-b border-border py-3">
            <span className="block text-[15px] font-semibold">The business costs {usd(businessMonthly + (isAccountOwner ? counted : 0))} a month</span>
            <span className={cn('block text-[13px]', muted)}>Rent, supplies and the rest, below{isAccountOwner && counted > 0 ? `, with ${usd(counted)} of running costs and wear` : ''}</span>
          </div>
          {isAccountOwner && (
            <div className="space-y-2 border-b border-border py-3">
              <span className="block text-[15px] font-semibold">{taxPct ? `Taxes set aside, ${taxPct}%: ${usd(taxes)} a month` : 'Taxes aren’t counted yet'}</span>
              <span className={cn('block text-[13px]', muted)}>{taxPct ? 'A share of what’s left after business costs, so what home needs is what you keep. Your accountant can give you your own number.' : 'Nobody takes tax out of what the business makes for you. Pick a share to set aside, and the floor counts it.'}</span>
              <div role="radiogroup" aria-label="Taxes to set aside" className="flex flex-wrap gap-2">
                {[20, 25, 30].map((p) => <button key={p} type="button" role="radio" aria-checked={taxPct === p && !otherOpen} onClick={() => { setOtherOpen(false); void chooseFloor({ tax: p }); }} className={cn(btn, taxPct === p && !otherOpen ? 'bg-foreground text-background' : 'border border-border')}>{p}%</button>)}
                <button type="button" role="radio" aria-checked={otherOpen} onClick={() => setOtherOpen(true)} className={cn(btn, otherOpen ? 'bg-foreground text-background' : 'border border-border')}>Other</button>
                <button type="button" role="radio" aria-checked={!taxPct && !otherOpen} onClick={() => { setOtherOpen(false); void chooseFloor({ tax: null }); }} className={cn(btn, !taxPct && !otherOpen ? 'bg-foreground text-background' : 'border border-border')}>Not counted</button>
              </div>
              {otherOpen && <label className="flex items-center gap-2 text-[14px]"><span className={muted}>Set aside</span>
                <input inputMode="numeric" value={otherTax} onChange={(e) => setOtherTax(e.target.value.replace(/\D/g, '').slice(0, 2))} onBlur={saveOtherTax} onKeyDown={(e) => { if (e.key === 'Enter') saveOtherTax(); }} aria-label="Percent to set aside for taxes" className={cn(field, 'w-[76px] text-right')} /><span>%</span></label>}
              {taxLine && <p className="text-[13px] text-amber-700 dark:text-amber-400">{taxLine.title} in business costs counts taxes a second time. Take it out there, or choose Not counted here.</p>}
            </div>
          )}
          <div className="flex items-start justify-between gap-3 border-b border-border py-3">
            <span className="min-w-0"><span className="block text-[15px] font-semibold">{bookedOn ? `${Math.round(hours)} hours booked a month` : `${Math.round(totalHours)} hours open a month`}</span>
              <span className={cn('block text-[13px]', muted)}>{bookedOn && booked ? `About ${Math.round(booked.share * 100)}% of your ${Math.round(totalHours)} open hours, from your own calendar, last ${BOOKED_WEEKS} weeks` : 'Your opening hours, less time off'}</span></span>
            <a href="/settings?tab=hours" className={cn(btn, 'shrink-0 border border-border')}>Change hours</a>
          </div>
          {isAccountOwner && booked && (
            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 border-b border-border py-3 text-[14px]">
              <input type="checkbox" className="mt-1 h-5 w-5" checked={useBooked} onChange={(e) => void chooseFloor({ booked: e.target.checked })} />
              <span className="min-w-0"><span className="block font-semibold">Count only the hours you book</span>
                <span className={cn('block text-[13px]', muted)}>You were booked about {Math.round(booked.share * 100)}% of your open hours, last {BOOKED_WEEKS} weeks. Spread over those hours, each one has to carry more. It follows your calendar each night.</span></span>
            </label>
          )}
          <div className="py-3">
            <span className="block text-[15px] font-semibold tabular-nums">{isAccountOwner ? `${usd(homeMonthly + businessMonthly + counted + taxes)} ÷ ${Math.round(hours)} hours = ${usd(live, true)}` : `With the owner’s pay, ${usd(saved, true)} an hour`}</span>
            <span className={cn('block text-[13px]', muted)}>When home or the business changes, the floor moves with it{bookedOn ? `. If every open hour were booked, it would be ${usd(everyOpen, true)}.` : ''}</span>
          </div>
        </section>

        {svcRows.length > 0 && shown > 0 && (
          <section aria-labelledby="svc-title" className="space-y-3">
            <div className="flex items-end justify-between gap-3">
              <h2 id="svc-title" className="text-[17px] font-semibold">Your services against the floor</h2>
              <a href="/services" className={cn('min-h-[44px] content-center text-[14px] font-semibold underline underline-offset-2')}>All services</a>
            </div>
            <div className="rounded-3xl border border-border bg-card px-4">
              {svcRows.map((r) => (
                <div key={r.id} className="flex min-h-[56px] items-center gap-3 border-b border-border py-2 last:border-b-0">
                  <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium">{r.name}, {usd(r.price, r.price % 1 !== 0)}</span>
                    <span className={cn('block text-[13px]', muted)}>{r.minutes} minutes, your time costs {usd(r.cost, true)}</span></span>
                  <span className={cn('shrink-0 text-[13px] font-semibold', r.price >= r.cost ? 'text-[#1f7a4d] dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400')}>{r.price >= r.cost ? 'Covers it' : `Under by ${usd(r.cost - r.price, true)}`}</span>
                </div>))}
            </div>
            <p className={cn('text-[13px]', muted)}>Time only, at the floor. The Services page counts products as well.</p>
          </section>
        )}

        <section aria-labelledby="costs-title" className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <h2 id="costs-title" className="text-[17px] font-semibold">Business costs</h2>
            <span className={cn('text-[14px] tabular-nums', muted)}>{usd(businessMonthly)} a month</span>
          </div>
          {groups.map((c: any) => {
            const total = (c.bills || []).reduce((n: number, b: any) => n + monthlyEquivalent({ amount: Math.max(0, Number(b.amount) || 0), cadence: b.cadence }), 0);
            return (
              <div key={c.name} className="rounded-3xl border border-border bg-card px-4">
                <div className="flex items-baseline justify-between gap-3 pb-1 pt-3"><span className={cn('text-[13px] font-medium', muted)}>{c.name}</span><span className={cn('text-[13px] tabular-nums', muted)}>{total > 0 ? `${usd(total)} a month` : ''}</span></div>
                {(c.bills || []).map((b: any) => (
                  <button key={b.id} type="button" onClick={() => openItem(c.name, b)} className="flex min-h-[56px] w-full items-center gap-3 border-t border-border py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground">
                    <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium">{b.title || 'A cost'}</span>
                      <span className={cn('block truncate text-[13px]', muted)}>{Number(b.amount) > 0 ? `${whenWords(b)}${normalizeCadence(b.cadence) !== 'monthly' ? `, about ${usd(monthlyEquivalent({ amount: Number(b.amount), cadence: b.cadence }))} a month` : ''}` : 'Not set yet. Tap to add how much.'}</span></span>
                    <span className={cn('shrink-0 text-[15px] font-semibold tabular-nums', !(Number(b.amount) > 0) && muted)}>{Number(b.amount) > 0 ? usd(Number(b.amount), Number(b.amount) % 1 !== 0) : 'None'}</span>
                  </button>
                ))}
              </div>
            );
          })}
          <button type="button" onClick={() => openItem('', null)} disabled={!plan} className={cn(btn, 'gap-1.5 border border-border')}><Plus className="h-4 w-4" aria-hidden="true" />Add a business cost</button>
        </section>

        <section aria-labelledby="more-title" className="space-y-3">
          <h2 id="more-title" className="text-[17px] font-semibold">More that counts</h2>
          <div className="space-y-4 rounded-3xl border border-border bg-card p-4">
            <div className="space-y-2">
              <p className="text-[15px] font-semibold">Time off a year</p>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-[13px]"><span className={muted}>Vacation days</span>
                  <input inputMode="numeric" value={vacation} onChange={(e) => setVacation(e.target.value.replace(/\D/g, '').slice(0, 3))} onBlur={() => void saveTimeOff()} disabled={!schedule} className={field} /></label>
                <label className="space-y-1 text-[13px]"><span className={muted}>Holidays</span>
                  <input inputMode="numeric" value={holidays} onChange={(e) => setHolidays(e.target.value.replace(/\D/g, '').slice(0, 2))} onBlur={() => void saveTimeOff()} disabled={!schedule} className={field} /></label>
              </div>
              <p className={cn('text-[13px]', muted)}>{schedule ? 'Days you’re closed come off the hours open, so each hour carries a little more.' : 'Set your opening hours first.'}</p>
            </div>
            <label className="flex items-center justify-between gap-3 border-t border-border pt-4">
              <span className="min-w-0"><span className="block text-[15px] font-semibold">Payroll taxes on top of pay</span><span className={cn('block text-[13px]', muted)}>What you pay as an employer, as a share of the team’s pay</span></span>
              <span className="flex shrink-0 items-center gap-1"><input inputMode="decimal" value={taxBurden} onChange={(e) => setTaxBurden(e.target.value.replace(/[^\d.]/g, '').slice(0, 4))} onBlur={() => void saveTax()} aria-label="Payroll taxes, percent" className={cn(field, 'w-[76px] text-right')} /><span className="text-[15px]">%</span></span>
            </label>
            {isAccountOwner && totalHours > 0 && (extra.runningPerMonth > 0 || extra.wearPerMonth > 0) && (
              <div className="space-y-2 border-t border-border pt-4">
                <p className="text-[15px] font-semibold">Counted in the floor only if you add them</p>
                {extra.runningPerMonth > 0 && (
                  <label className="flex min-h-[44px] cursor-pointer items-start gap-3 text-[14px]">
                    <input type="checkbox" className="mt-1 h-5 w-5" checked={incRunning} onChange={(e) => void choose(e.target.checked, incWear)} />
                    <span className="min-w-0 flex-1">Running-cost items used, last 30 days<span className={cn('block text-[13px]', muted)}>{extra.runningItems.slice(0, 3).map((x: any) => x.name).join(', ')}{extra.runningItems.length > 3 ? ` and ${extra.runningItems.length - 3} more` : ''}: {usd(extra.runningPerMonth, true)} a month</span></span>
                    <span className="shrink-0 tabular-nums">+{usd(extra.runningPerHour, true)} an hour</span>
                  </label>
                )}
                {extra.wearPerMonth > 0 && (
                  <label className="flex min-h-[44px] cursor-pointer items-start gap-3 text-[14px]">
                    <input type="checkbox" className="mt-1 h-5 w-5" checked={incWear} onChange={(e) => void choose(incRunning, e.target.checked)} />
                    <span className="min-w-0 flex-1">Equipment wear<span className={cn('block text-[13px]', muted)}>{extra.wearItems.length} {extra.wearItems.length === 1 ? 'piece' : 'pieces'} spread over their expected life: {usd(extra.wearPerMonth, true)} a month</span></span>
                    <span className="shrink-0 tabular-nums">+{usd(extra.wearPerHour, true)} an hour</span>
                  </label>
                )}
                <p className={cn('text-[13px]', muted)}>Leave one out if it’s already in your business costs, so it isn’t counted twice.</p>
              </div>
            )}
          </div>
        </section>

        {isAccountOwner && tenantId && <WhatIfArea tenantId={tenantId} services={svcAll} refreshKey={`${saved}|${plan?.id || ''}`} />}

        {plans.length > 0 && (
          <section aria-labelledby="plans-title" className="space-y-3 pb-8">
            <h2 id="plans-title" className="text-[17px] font-semibold">Plans</h2>
            <div className="rounded-3xl border border-border bg-card px-4" role="radiogroup" aria-label="Which plan the floor uses">
              {plans.map((p: any) => (
                <button key={p.id} type="button" role="radio" aria-checked={p.id === plan?.id} onClick={() => void switchPlan(p.id)} className="flex min-h-[56px] w-full items-center justify-between gap-3 border-b border-border py-2 text-left last:border-b-0">
                  <span className="min-w-0"><span className="block truncate text-[15px] font-medium">{p.name || 'Business costs'}</span><span className={cn('block text-[13px] tabular-nums', muted)}>{usd(monthlyTotal(p))} a month</span></span>
                  <span className={cn('shrink-0 text-[13px] font-semibold', p.id === plan?.id ? 'text-foreground' : muted)}>{p.id === plan?.id ? 'In use' : 'Use this'}</span>
                </button>
              ))}
            </div>
            <button type="button" onClick={() => void copyPlan()} disabled={!plan} className={cn(btn, 'border border-border')}>Make a copy to try changes</button>
          </section>
        )}
      </main>

      <Sheet open={!!draft} onOpenChange={(v) => { if (!v) setDraft(null); }}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 border-border bg-background p-0 text-foreground sm:max-w-md">
          {draft && <>
            <SheetHeader className="space-y-1 border-b border-border px-5 pb-4 pt-5 text-left">
              <SheetTitle className="text-[22px] font-semibold tracking-[-0.02em]">{draft.id ? draft.title || 'A business cost' : 'A new business cost'}</SheetTitle>
              <SheetDescription className={cn('text-[14px]', muted)}>Business cost. Saving puts it in Bills with its next due date.</SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
              <label className="block space-y-1.5"><span className={cn('text-[13px] font-medium', muted)}>What it is</span>
                <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value.slice(0, 80) })} placeholder="Like Shop rent" className={field} /></label>
              <label className="block space-y-1.5"><span className={cn('text-[13px] font-medium', muted)}>How much</span>
                <span className="relative block"><span className={cn('pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px]', muted)}>$</span>
                  <input inputMode="decimal" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value.replace(/[^\d.]/g, '').slice(0, 10) })} placeholder="0.00" className={cn(field, 'pl-7')} /></span></label>
              <div className="space-y-1.5"><span className={cn('block text-[13px] font-medium', muted)}>How often</span>
                <div role="radiogroup" aria-label="How often" className="flex flex-wrap gap-2">
                  {OFTEN.map((o) => <button key={o.value} type="button" role="radio" aria-checked={draft.cadence === o.value} onClick={() => setDraft({ ...draft, cadence: o.value, dueDay: isWeekly(o.value) === isWeekly(draft.cadence) ? draft.dueDay : 1 })}
                    className={cn(btn, draft.cadence === o.value ? 'bg-foreground text-background' : 'border border-border')}>{o.label}</button>)}
                  {draft.cadence === 'daily' && <span className={cn(btn, 'bg-foreground text-background')}>Every day</span>}
                </div></div>
              {draft.cadence !== 'daily' && isWeekly(draft.cadence) && <div className="space-y-1.5"><span className={cn('block text-[13px] font-medium', muted)}>Due on</span>
                <div role="radiogroup" aria-label="Due on" className="flex gap-1">
                  {WEEKDAYS.map((d, k) => <button key={d} type="button" role="radio" aria-checked={draft.dueDay === k} aria-label={d} onClick={() => setDraft({ ...draft, dueDay: k })}
                    className={cn('inline-flex h-11 w-11 items-center justify-center rounded-full text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground', draft.dueDay === k ? 'bg-foreground text-background' : 'border border-border')}>{d[0]}</button>)}
                </div>
                {Number(draft.amount) > 0 && <p className={cn('text-[13px]', muted)}>Counts as {usd(monthlyEquivalent({ amount: Number(draft.amount), cadence: draft.cadence }))} a month: {draft.cadence === 'weekly' ? '52' : '26'} {WEEKDAYS[draft.dueDay]}s ÷ 12.{draft.cadence === 'weekly' ? ' Four months a year have five.' : ''}</p>}
              </div>}
              {draft.cadence !== 'daily' && !isWeekly(draft.cadence) && <label className="block space-y-1.5"><span className={cn('text-[13px] font-medium', muted)}>Due on</span>
                <select value={draft.dueDay} onChange={(e) => setDraft({ ...draft, dueDay: Number(e.target.value) })} className={field}>
                  {Array.from({ length: 31 }, (_, k) => k + 1).map((d) => <option key={d} value={d}>The {nth(d)}</option>)}
                </select></label>}
              <label className="block space-y-1.5"><span className={cn('text-[13px] font-medium', muted)}>Group</span>
                <select value={draft.cat} onChange={(e) => setDraft({ ...draft, cat: e.target.value })} className={field}>
                  {Array.from(new Set([...(plan?.categories || []).map((c: any) => String(c.name)), draft.cat])).filter(Boolean).map((n) => <option key={n} value={n}>{n}</option>)}
                </select></label>
              <label className="block space-y-1.5"><span className={cn('text-[13px] font-medium', muted)}>Pay online at</span>
                <input value={draft.paymentUrl} onChange={(e) => setDraft({ ...draft, paymentUrl: e.target.value.slice(0, 500) })} placeholder="Optional, like https://" className={field} /></label>
              <label className="block space-y-1.5"><span className={cn('text-[13px] font-medium', muted)}>Late fee, if it’s paid late</span>
                <span className="relative block"><span className={cn('pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px]', muted)}>$</span>
                  <input inputMode="decimal" value={draft.lateFee} onChange={(e) => setDraft({ ...draft, lateFee: e.target.value.replace(/[^\d.]/g, '').slice(0, 9) })} placeholder="Optional" className={cn(field, 'pl-7')} /></span></label>
              {Number(draft.amount) > 0 && draft.cadence !== 'monthly' && !isWeekly(draft.cadence) && <p className={cn('text-[13px]', muted)}>About {usd(monthlyEquivalent({ amount: Number(draft.amount), cadence: draft.cadence }))} a month, which is what the floor counts.</p>}
              {draftBad && draft.title && <p className="text-[13px] text-amber-700 dark:text-amber-400">{draftBad}</p>}
              {draft.id && <button type="button" onClick={() => void removeItem()} disabled={busy === 'plan'} className={cn(btn, 'gap-1.5 text-destructive')}><Trash2 className="h-4 w-4" aria-hidden="true" />Take it out</button>}
            </div>
            <div className="border-t border-border px-5 py-4">
              <button type="button" onClick={() => void saveItem()} disabled={!!draftBad || busy === 'plan'} className={cn(btn, 'w-full bg-foreground text-background')}>{busy === 'plan' ? 'Saving' : 'Save'}</button>
            </div>
          </>}
        </SheetContent>
      </Sheet>
    </div>
  );
}
