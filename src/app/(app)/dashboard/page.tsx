'use client';
// src/app/(app)/dashboard/page.tsx — TODAY (design board D; lib/today-items, components/today/TodayView). The greeting,
// the numbers, the day as a timeline with a Now line and everything that waits on you placed at it, a chip per stream
// when more than one has something waiting, the week ahead and who is working. A team member sees their own visits and
// what is theirs; money only for people allowed to see it. The kitchen's "order up" and the lounge's requests keep their
// place above the day for a business that uses them.
// A manager also gets the front desk's quick actions, and with two or more providers booked today, the day by provider
// (design board J) with a panel for the visit tapped. Checking someone in waits six seconds for Undo; telling a client
// their visit starts late shows the exact message first.
// A one-person business (design board K) gets a page that follows the day on its own: with a client, between clients,
// or done for the day, the next visit and whether it is ready, the day as a list, and tomorrow.
// Whose it is (design board G; lib/today-marks, api/today): I'll take it on the team's cards, Later for you only, and
// Done today with who did what.

import { useTransactionsInRange } from '@/hooks/use-transactions';
import { useAppointmentWindow } from '@/hooks/use-appointments';
import { useClientsOwing, useClientsByIds } from '@/hooks/use-clients';
import { kitchenStep } from '@/lib/kitchen-client';
import { useIdCheck, IdTag } from '@/components/kitchen/IdCheck';
import { loungeMaker } from '@/lib/kitchen';
import { ReadyToRun, useReadyToRun } from '@/components/kitchen/ReadyToRun';
import { moduleEnabled } from '@/lib/modules';
import { useOpenJobHome, goHomeOnce } from '@/hooks/use-my-job';
import { useRouter } from 'next/navigation';
import { START_PATH } from '@/lib/today-marks';
import React, { useMemo, useState } from 'react';
import { AppHeader } from '@/components/shared/AppHeader';
import { MovingInCard } from '@/components/import/MovingInCard';
import { useNeedsYou } from '@/components/today/useNeedsYou';
import { TidyPanel } from '@/components/tidy/TidyPanel';
import { Coffee, Star, ArrowRight, XCircle, Eye, Loader, MapPin, User as UserIcon } from 'lucide-react';
import { type RefreshmentRequest } from '@/lib/data';
import { Button } from '@/components/ui/button';
import { useFirebase, updateDocumentNonBlocking, useCollection, useMemoFirebase } from '@/firebase';
import { doc, collection, query, where, getDocs, limit } from 'firebase/firestore';
import { startOfDay, parseISO, format, addDays } from 'date-fns';
import { useInventory } from '@/context/InventoryContext';
import { useTenant } from '@/context/TenantContext';
import { Badge } from '@/components/ui/badge';
import { cn, safeNumber } from '@/lib/utils';
import { requestWaitMinutes, LOUNGE_ESCALATE_MIN } from '@/lib/retail-orders';
import { motion, AnimatePresence } from 'framer-motion';
import { useToast } from '@/hooks/use-toast';
import Image from 'next/image';
import Link from 'next/link';
import { canSeeFinancials } from '@/lib/privacy';
import { BookingsToday } from '@/components/today/BookingsToday';
import { MotionConfig } from 'framer-motion';
import { greetingFor, dayLine, dayRest, dayRows, visitsLeft, isDone, isBooked, weekAhead, laterLine, providerLanes, visitPanel, quickActions, quickRows, type Stream, type QuickKey } from '@/lib/today-items';
import { salesSplit, goalPace, paceWords } from '@/lib/today-sales';
import { goalForDay } from '@/lib/daily-goal';
import { shapeLine, dayBar, salesDay, morningRows, whileClosed } from '@/lib/day-shape';
import { todayIn } from '@/lib/tenant-time';
import { takesBookings } from '@/lib/business-shape';
import { HandledForYou, useSentToday } from '@/components/today/HandledForYou';
import { BetweenBrief, CalmLine, useAttention } from '@/components/today/BetweenBrief';
import { FromYourTeam } from '@/components/today/FromYourTeam';
import { MaintenanceToday } from '@/components/today/MaintenanceToday';
import { can as canDo } from '@/lib/permissions';
import { TodayStyle, Greeting, DayBar, MorningList, Numbers, StreamChips, TheDay, NeedsYou, QuickActions, QuickList, ProviderLanes, VisitPanelView, PanelHint, WeekAhead, WorkingNow, SideCard, MotionChoice, useMotionPref, MarksContext, OpenHereContext, SnoozedForYou, DoneToday, StartChoice, glass } from '@/components/today/TodayView';
import { RushMode } from '@/components/today/RushMode';
import { ArrangeToday } from '@/components/today/ArrangeToday';
import { arranged, hiddenCount, cleanArrange, type Arrange, type PartId } from '@/lib/today-arrange';
import { RUSH_HREF } from '@/lib/today-rush';
import { formsToSign } from '@/lib/visit-requests';
import { delaySettings } from '@/lib/delay';
import { soloDay } from '@/lib/today-solo';
import { SoloNowCard, SoloNextCard, SoloDayList } from '@/components/today/SoloToday';

const safeDate = (val: any): Date => {
    if (!val) return new Date();
    if (val instanceof Date) return val;
    if (typeof val?.toDate === 'function') return val.toDate();
    if (typeof val === 'string') return parseISO(val);
    return new Date(val);
};
const money = (n: number) => `${n < -0.004 ? '−' : ''}$${(Math.round(Math.abs(n) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;


const RefreshmentQueue = ({ requests, inventory, user, onDeliver, onCancel, onBringing, staff }: any) => {
    // One tick a second so every guest's wait counts up on its own. The same
    // clock the curbside board runs: "pending" tells you nothing at a glance,
    // "waiting 6 min" tells you to move.
    const [nowTick, setNowTick] = React.useState<Date>(() => new Date());
    React.useEffect(() => {
        const id = setInterval(() => setNowTick(new Date()), 1000);
        return () => clearInterval(id);
    }, []);
    if (!requests || requests.length === 0) return (
        <div className="p-12 text-center border-4 border-dashed rounded-[3rem] opacity-30 flex flex-col items-center gap-4">
            <Coffee className="w-12 h-12" />
            <p className="text-[14px] font-medium">No lounge requests right now.</p>
        </div>
    );

    return (
        <div className="space-y-4">
            <AnimatePresence>
                {requests.map((request: any) => {
                    const item = inventory.find((i: any) => i.id === request.itemId);
                    const safeQuantity = safeNumber(request.quantity) || 1;
                    return (
                        <motion.div 
                            key={request.id}
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="flex flex-col xl:flex-row items-start xl:items-center justify-between p-5 rounded-2xl border bg-card transition-all gap-5 group"
                        >
                            <div className="flex flex-row items-start gap-4 text-left w-full xl:w-auto min-w-0">
                                <div className="p-4 bg-primary/5 rounded-2xl shadow-inner border border-primary/10 relative shrink-0">
                                    {item?.imageUrl ? (
                                        <div className="relative w-10 h-10">
                                            <Image src={item.imageUrl} alt={item.name} fill className="object-cover rounded-lg" />
                                        </div>
                                    ) : (
                                        <Coffee className="w-8 h-8 text-primary" />
                                    )}
                                    <div className="absolute -top-2 -right-2 bg-primary text-white rounded-full p-1 shadow-lg h-6 w-6 flex items-center justify-center font-semibold text-[11px]">
                                        {safeQuantity}
                                    </div>
                                </div>
                                <div className="space-y-1 text-left w-full sm:w-auto flex-1">
                                    {request.accessNote && (
                                        <p className="rounded-lg border-2 border-sky-300 bg-sky-50 px-2 py-1 text-[13px] font-semibold text-sky-900">
                                            {request.accessNote}
                                        </p>
                                    )}
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                        {Number(request.ageMin) > 0 && <IdTag min={Number(request.ageMin)} />}
                                        <p className="text-[18px] font-semibold text-foreground">{request.itemName}{(request as any).choicesText ? <span className="ml-1.5 text-[15px] font-medium text-muted-foreground">{(request as any).choicesText}</span> : null}</p>
                                        {(() => {
                                            const mins = requestWaitMinutes(request as any, nowTick);
                                            if (mins === null) return null;
                                            return (
                                                <Badge variant="outline" className={cn('h-6 px-2 border whitespace-nowrap font-medium text-[12.5px]',
                                                    mins >= LOUNGE_ESCALATE_MIN ? 'border-[#b45309] bg-[#fff7ed] text-[#b45309] font-semibold'
                                                        : mins >= 3 ? 'border-amber-300 bg-amber-50 text-amber-800'
                                                        : 'border-primary/30 bg-primary/5 text-primary')}>
                                                    {mins === 0 ? 'Just now' : `Waiting ${mins} ${mins === 1 ? 'minute' : 'minutes'}`}
                                                </Badge>
                                            );
                                        })()}
                                        {request.bringingOutAt && (
                                            <Badge className="bg-primary text-white border-none h-6 px-2 font-semibold text-[12px]">
                                                {request.bringingOutBy || 'Someone'} is bringing it
                                            </Badge>
                                        )}
                                        <div className="flex items-center gap-2">
                                            <Badge variant="outline" className="h-6 px-2 whitespace-nowrap bg-primary/10 text-primary border-none font-medium text-[12.5px]">{safeQuantity} {safeQuantity === 1 ? 'item' : 'items'}</Badge>
                                            {request.isRedemption && (
                                                <Badge className="bg-[#3d5a99] text-white border-none h-6 px-2 font-semibold text-[12px]">
                                                    <Star className="w-2.5 h-2.5 mr-1 fill-current" /> Perk
                                                </Badge>
                                            )}
                                            {request.isGuestKiosk && (
                                                <Badge className="bg-[#b45309] text-white border-none h-6 px-2 font-semibold text-[12px]">
                                                    Lounge guest
                                                </Badge>
                                            )}
                                        </div>
                                    </div>
                                    
                                    {item?.formula && item.formula.length > 0 && (
                                        <div className="flex flex-wrap gap-2 mt-2 mb-3 text-left">
                                            {item.formula.map((f: any, idx: number) => {
                                                const totalNeeded = safeNumber(f.quantityUsed) * safeQuantity;
                                                return (
                                                    <Badge key={idx} variant="outline" className="text-[12px] font-medium bg-muted/50 border-none px-2 py-0.5">
                                                        {totalNeeded.toFixed(1)}{f.unit} {f.name}
                                                    </Badge>
                                                )
                                            })}
                                        </div>
                                    )}

                                    <div className="flex flex-col gap-2 mt-2">
                                        <p className="text-[13px] text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
                                            <span>For <span className="font-medium text-foreground">{request.clientName}</span>, <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" aria-hidden /> {request.stationName || 'the lounge'}</span>{request.staffName && request.staffName !== 'Unassigned' ? <>, <span className="inline-flex items-center gap-1"><UserIcon className="w-3 h-3" aria-hidden /> with {request.staffName}</span></> : null}, asked at {format(safeDate(request.requestedAt), 'h:mm a')}.</span>
                                        </p>
                                        
                                        {(request.guestDescription || request.notes) && (
                                            <div className="p-3 rounded-xl bg-primary/[0.03] border-2 border-primary/5 space-y-2 mt-1">
                                                {request.guestDescription && (
                                                    <p className="text-[13px] font-semibold text-primary flex items-center gap-2">
                                                        <Eye className="w-3.5 h-3.5" />
                                                        ID: {request.guestDescription}
                                                    </p>
                                                )}
                                                {request.notes && (
                                                    <p className="text-[10px] font-medium text-foreground/80 leading-relaxed italic border-l-2 border-primary/20 pl-3">
                                                        "{request.notes}"
                                                    </p>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 w-full xl:w-auto">
                                <Button 
                                    variant="outline"
                                    aria-label="Cancel this request"
                                    onClick={() => onCancel(request.id)}
                                    className="h-12 flex-1 sm:flex-none sm:w-12 rounded-xl border-2 hover:bg-destructive/5 hover:text-destructive hover:border-destructive/20 transition-all"
                                >
                                    <XCircle className="w-5 h-5" />
                                </Button>
                                <Button 
                                    onClick={() => onDeliver(request)}
                                    className="h-12 flex-1 sm:w-44 rounded-xl font-medium text-[14px] group"
                                >
                                    Mark delivered <ArrowRight className="ml-2 w-4 h-4 transition-transform group-hover:translate-x-1" />
                                </Button>
                                {!request.bringingOutAt && onBringing && (
                                    <Button
                                        variant="outline"
                                        onClick={() => onBringing(request.id)}
                                        className="h-12 flex-1 sm:w-40 rounded-xl border font-medium text-[14px]"
                                    >
                                        I&apos;m bringing it
                                    </Button>
                                )}
                            </div>
                        </motion.div>
                    );
                })}
            </AnimatePresence>
        </div>
    );
};


export default function DashboardPage() {
  const { firestore, user } = useFirebase();
  const { selectedTenant, role: tenantRole, roleId, viaPortal } = useTenant() as any;
  const { inventory, staff, services, consentForms, refreshmentRequests, isLoading: ctxLoading } = useInventory();
  const { clients } = useClientsOwing();   // only clients with a balance, for what's owed
  const { appointments, isLoading: apptLoading } = useAppointmentWindow();   // today's world and the year ahead, shared with the planner and desk
  const isInventoryLoading = ctxLoading || apptLoading;
  const tenantId = selectedTenant?.id;
  const { toast } = useToast();
  // Someone with a job at a food business who has just signed in opens on the screen they work from (lib/jobs).
  useOpenJobHome();

  // Who you are here, today's visits, everything that waits on you and what its buttons do: the same as on the Front
  // desk (components/today/useNeedsYou). The whole calendar (a manager or the front desk) also gets the day by provider
  // and the quick actions; the team, rent and money stay with managers.
  const { rush, shape, week: hoursWeek, zone, role, isManager, seesAll, solo, now, dayStart, dayEnd, visits, words, waitingData, items, marks, marksData, marksCtx, justMe, setJustMe, bringBack, run, startPage, setStartPage, arrange: savedArrange, arrangeLoaded, setArrange, staffId: meId } = useNeedsYou('today');
  // Someone who opens on the Front desk goes there once a visit, as a food job's home does (hooks/use-my-job): as this
  // device last knew it (so the page needn't wait on the server), else the server's first answer. Only for people who
  // see the choice. Changing it later never moves you mid-page; it applies next time.
  const router = useRouter(); const tid: string | null = selectedTenant?.id || null; const startKey = tid ? `cf.start.${tid}` : '';
  // What went out on its own today (design board N, part three), for a manager or the front desk.
  const sentToday = useSentToday(tid || undefined, seesAll);
  // Protected Attention: a calm line while you're with a client, and the briefing once their visit is over.
  const [attention, reloadAttention] = useAttention(tid || undefined);
  const startTried = React.useRef(false);
  // (Opened to switch rush mode on, at /dashboard?rush=1, or with rush mode on for this device: Today it is. The
  // address is read once the page is in, when it's up to date.)
  const rushAsked = React.useRef(false);
  React.useEffect(() => { if (/[?&]rush=1(&|$)/.test(window.location.search)) rushAsked.current = true; }, []);
  React.useEffect(() => {
    if (isInventoryLoading || startTried.current || !tid) return;
    let rushing = rushAsked.current; try { rushing = rushing || Number(window.localStorage.getItem(`cf.rush.${tid}`)) > Date.now(); } catch { /* not kept */ }
    if (!seesAll || solo || rushing) { startTried.current = true; return; }
    let kept: string | null = null; try { kept = window.localStorage.getItem(startKey); } catch { /* the server's answer */ }
    const go = () => goHomeOnce(tid, START_PATH['front-desk'], (p) => router.replace(p));
    if (kept === 'front-desk') { startTried.current = true; go(); return; }
    if (startPage) { startTried.current = true; if (startPage === 'front-desk') go(); }
  }, [isInventoryLoading, seesAll, solo, startPage, tid, startKey, router]);
  React.useEffect(() => { if (startPage && startKey) { try { window.localStorage.setItem(startKey, startPage); } catch { /* this visit only */ } } }, [startPage, startKey]);
  // Rush mode (design board I, components/today/RushMode): switched on from its card, a link to /dashboard?rush=1 that
  // this page takes without loading again (OpenHereContext), or that address opened from the Front desk.
  const startRush = rush?.start;
  React.useEffect(() => {
    if (!startRush || !rushAsked.current) return; startTried.current = true; rushAsked.current = false; startRush();
    try { const u = new URL(window.location.href); u.searchParams.delete('rush'); router.replace(`${u.pathname}${u.search}`); } catch { /* the address keeps it */ }
  }, [startRush, router]);
  const openHere = React.useCallback((href: string) => { if (href === RUSH_HREF && startRush) { startRush(); window.scrollTo({ top: 0 }); return true; } return false; }, [startRush]);
  const showMoney = canSeeFinancials(selectedTenant, role);
  const [motionPref, setMotionPref] = useMotionPref();
  const [arranging, setArranging] = useState(false); const arrangeBtn = React.useRef<HTMLButtonElement>(null);
  // Your arrangement as this device last knew it, so the page is drawn that way at once; the server's, once it's read
  // (and kept here for next time).
  // (Kept per person, so on a shared computer nobody sees someone else's for a moment.)
  const arrangeKey = tid && meId ? `cf.arrange.${tid}.${meId}` : '';
  const [keptArrange, setKeptArrange] = useState<Arrange | null>(null);
  React.useEffect(() => { if (!arrangeKey) return; try { setKeptArrange(cleanArrange(JSON.parse(window.localStorage.getItem(arrangeKey) || 'null'))); } catch { setKeptArrange(null); } }, [arrangeKey]);
  React.useEffect(() => { if (!arrangeLoaded || !arrangeKey) return; try { if (savedArrange) window.localStorage.setItem(arrangeKey, JSON.stringify(savedArrange)); else window.localStorage.removeItem(arrangeKey); } catch { /* this visit only */ } }, [arrangeLoaded, savedArrange, arrangeKey]);
  const arrange = arrangeLoaded ? savedArrange : keptArrange;
  const [pick, setPick] = useState<Stream | 'all'>('all');

  // Sales: the business day, the same day last week, and this week so far (from Monday). The business day (design board
  // H, lib/day-shape salesDay) is the calendar day, except while last night's hours still run past midnight or have just
  // ended (then it's that night's day), and it runs to its closing when that's after midnight.
  const todayKey = todayIn(zone, new Date(now));
  const bd = useMemo(() => salesDay(shape, hoursWeek, zone, now), [shape.phase, shape.dayOf, todayKey, hoursWeek, zone]); // eslint-disable-line react-hooks/exhaustive-deps
  const weekStart = useMemo(() => { const d = new Date(bd.start); const back = (d.getDay() + 6) % 7; d.setDate(d.getDate() - back); return d; }, [bd.start]);
  const lastWeekDay = useMemo(() => addDays(bd.start, -7), [bd.start]);   // calendar days, whatever the clock change
  const lastWeekEnd = useMemo(() => addDays(bd.end, -7), [bd.end]);
  const weekTo = useMemo(() => new Date(Math.max(dayEnd.getTime(), bd.end.getTime())), [dayEnd, bd.end]);
  const { transactions: weekTx } = useTransactionsInRange(showMoney ? weekStart : null, showMoney ? weekTo : null);
  const { transactions: lastTx } = useTransactionsInRange(showMoney ? lastWeekDay : null, showMoney ? lastWeekEnd : null);
  // The same day two, three and four weeks back, for where today is heading against its goal (design board I: the pace
  // goes by the last four of this weekday). Only read when there's a goal today.
  const goalToday = goalForDay(selectedTenant, bd.day) || 0;
  const paceDays = useMemo(() => [14, 21, 28].map((n) => [addDays(bd.start, -n), addDays(bd.end, -n)] as const), [bd.start, bd.end]);
  // (Only while the day can show a pace: open, or open late, or with no hours set.)
  const paceOn = showMoney && goalToday > 0 && ['unset', 'open', 'late'].includes(shape.phase);
  const { transactions: tx14, isLoading: l14 } = useTransactionsInRange(paceOn ? paceDays[0][0] : null, paceOn ? paceDays[0][1] : null);
  const { transactions: tx21, isLoading: l21 } = useTransactionsInRange(paceOn ? paceDays[1][0] : null, paceOn ? paceDays[1][1] : null);
  const { transactions: tx28, isLoading: l28 } = useTransactionsInRange(paceOn ? paceDays[2][0] : null, paceOn ? paceDays[2][1] : null);
  // (The goal line waits for those, so its note never changes as they come in.)
  const paceLoading = paceOn && (l14 || l21 || l28);
  // This morning, before opening (design board H): today's published shifts, for whoever sees the whole day.
  const morning = shape.phase === 'before' && seesAll && !solo;
  const { data: todayShifts } = useCollection<any>(useMemoFirebase(() => (morning && firestore && tid ? query(collection(firestore, 'tenants', tid, 'shifts'), where('date', '==', todayKey)) : null), [morning, firestore, tid, todayKey]));
  const morningList = useMemo(() => (morning ? morningRows({ shifts: todayShifts || [], staff: (staff || []) as any[], visits: visits.todays as any[], shape, tz: zone, now, seesVisits: takesBookings(selectedTenant) }) : []),
    [morning, todayShifts, staff, visits.todays, shape, zone, now, selectedTenant]);
  // While you were closed: bookings made and shop orders paid for since the last close (design board H). The orders are
  // read once, from the last close (downloads finish at once, so the open-orders list never holds them), for whoever
  // works the shop's orders.
  const shopper = !!(waitingData as any)?.shopData; const sinceIso = morning && shape.lastClose ? new Date(shape.lastClose).toISOString() : '';
  const [paidSince, setPaidSince] = useState<any[] | null>(null);
  React.useEffect(() => {
    if (!firestore || !tid || !shopper || !sinceIso) { setPaidSince(null); return; } let live = true;
    getDocs(query(collection(firestore, 'tenants', tid, 'retailOrders'), where('paidAt', '>=', sinceIso), limit(300))).then((q) => { if (live) setPaidSince(q.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))); }).catch(() => { if (live) setPaidSince(null); });
    return () => { live = false; };
  }, [firestore, tid, shopper, sinceIso]);
  const closedLines = useMemo(() => (morning ? whileClosed({ shape, now, appointments: takesBookings(selectedTenant) ? ((appointments || []) as any[]) : null, orders: shopper ? paidSince : null }) : []),
    [morning, shape, now, selectedTenant, appointments, shopper, paidSince]);

  const today = useMemo(() => startOfDay(dayStart), [dayStart]);   // moves to the new day at midnight on a screen left open

  const readyToRun = useReadyToRun(firestore, tenantId || null);   // "Order up": ready on the kitchen screen, to carry out
  const pendingRequests = useMemo(() => 
    refreshmentRequests?.filter(r => r.status === 'pending' && safeDate(r.requestedAt) >= today) || []
  , [refreshmentRequests, today]);

  // Handed over with the kitchen's own server step (lib/kitchen-client): stock, a member perk and the visit are counted
  // once, however many screens show the order.
  // (Something only for adults is handed over once their ID is checked: components/kitchen/IdCheck.)
  const idCheck = useIdCheck();
  const handleDeliverRefreshment = async (request: RefreshmentRequest) => {
      if (!tenantId) return;
      const r = await idCheck.withId((c) => kitchenStep(tenantId, 'refreshmentRequests', String((request as any).id), 'deliver', { idCheck: c }));
      if (r.ok) toast({ title: r.already ? 'Already handed over' : 'Delivered', description: r.already ? `${request.clientName}’s order was already handed over.` : `${request.clientName} has their order.` });
      else toast({ variant: 'destructive', title: 'That didn’t go through', description: r.error || 'Try again.' });
  };

  /**
   * "I'm bringing it over."
   *
   * The lounge half of the curbside back-signal. A guest who asked for
   * something and heard nothing assumes they were missed — and unlike a
   * customer in a car park, they can't come and check. One tap turns silence
   * into "Kayla is on her way", and the gap between this and delivery is how
   * long the walk actually takes.
   */
  /** Fire-and-forget: a text must never block a floor action. */
  const notifyLounge = (requestId: string, moment: 'out' | 'staff_escalation') => {
    if (typeof window === 'undefined' || !tenantId) return;
    try {
      void fetch('/api/retail/lounge-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, requestId, moment }),
        keepalive: true,
      }).catch(() => undefined);
    } catch { /* the badge on the board is still true */ }
  };

  const handleBringingRefreshment = async (requestId: string) => {
    if (!firestore || !tenantId) return;
    updateDocumentNonBlocking(doc(firestore, `tenants/${tenantId}/refreshmentRequests`, requestId), {
      bringingOutAt: new Date().toISOString(),
      bringingOutBy: user?.displayName || 'Someone',
    });
    // A badge only reaches a guest who is looking at their phone. Under a
    // lamp, mid-service, they are not — so the text goes too.
    notifyLounge(requestId, 'out');
    toast({ title: 'They know you\u2019re coming', description: 'The guest can see someone is on the way.' });
  };

  // A guest in a chair cannot come and ask. If a request passes the threshold
  // with nobody bringing it, the alert leaves the building and finds a person.
  const loungeEscalatedRef = React.useRef<Set<string>>(new Set());
  React.useEffect(() => {
    const tick = setInterval(() => {
      for (const r of (pendingRequests || []) as any[]) {
        if (!r?.id || loungeEscalatedRef.current.has(r.id)) continue;
        if (r.bringingOutAt) continue;
        const mins = requestWaitMinutes(r, new Date());
        if (mins === null || mins < LOUNGE_ESCALATE_MIN) continue;
        loungeEscalatedRef.current.add(r.id);
        notifyLounge(r.id, 'staff_escalation');
      }
    }, 30000);
    return () => clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRequests, tenantId]);

  // Cancelled with the same server step: anything ordering took off the shelf goes back, once.
  const handleCancelRefreshment = async (requestId: string) => {
      if (!tenantId) return;
      const r = await kitchenStep(tenantId, 'refreshmentRequests', requestId, 'cancel');
      if (r.ok) toast({ title: 'Order canceled', description: 'Anything taken off the shelf for it was put back.' });
      else toast({ variant: 'destructive', title: 'That didn’t go through', description: r.error || 'Try again.' });
  };



  // Forms still to fill in for today's visits (a manager's lanes and quick actions): counted once the clients are read,
  // since a form on file with the client counts.
  const { byId: clientsById, isLoading: clientsLoading } = useClientsByIds(seesAll ? visits.todays.map((a: any) => a.clientId) : []);
  const formsLeft = useMemo(() => {
    const out: Record<string, number> = {}; if (!seesAll || clientsLoading) return out;
    for (const a of visits.todays as any[]) {
      const svc = (services || []).find((x: any) => x.id === a.serviceId); if (!svc) continue;
      const c = a.clientId ? clientsById.get(String(a.clientId)) : null; if (a.clientId && !c) continue;
      const n = formsToSign(a, svc, c, consentForms || [], selectedTenant).length; if (n) out[a.id] = n;
    }
    return out;
  }, [seesAll, clientsLoading, visits.todays, services, clientsById, consentForms, selectedTenant]);


  const view = useMemo(() => {
    const nowD = new Date(now); const t0 = bd.start.getTime(); const t1 = bd.end.getTime();
    const { all, todays } = visits;
    // Net sales, as the Money page reads them (lib/today-sales): never sales tax collected or tips. Today's split by
    // stream (design board F), shown when more than one stream sold something.
    const todaySplit = showMoney ? salesSplit(weekTx, t0, t1) : null;
    const salesToday = todaySplit ? todaySplit.total : 0;
    const lastSame = showMoney ? salesSplit(lastTx, lastWeekDay.getTime(), lastWeekEnd.getTime()).total : 0;
    const week = showMoney ? salesSplit(weekTx, weekStart.getTime(), t1).total : 0;
    const split = todaySplit && todaySplit.parts.length > 1 ? todaySplit.parts.map((p) => ({ label: p.label, value: money(p.amount) })) : null;
    // Today against its goal (design board I; Settings, Your daily goal, or this weekday's own: lib/daily-goal), once the
    // day has started selling, with where it's heading going by the last four of this weekday, each up to this point of
    // its day (a week it was closed doesn't count). In-person sales only, on every day, as the planner reads the goal
    // against the booked total (rent, tuition and online orders left out).
    const dailyGoal = goalToday;
    const selling = shape.phase === 'unset' || shape.phase === 'open' || shape.phase === 'late' || shape.phase === 'after';
    const personOf = (s: { parts: { key: string; amount: number }[] }) => s.parts.find((p) => p.key === 'person')?.amount || 0;
    const weekday = lastWeekDay.toLocaleDateString('en-US', { weekday: 'long', timeZone: zone || undefined });
    const goal = showMoney && todaySplit && dailyGoal > 0 && selling && !paceLoading ? goalPace({ goal: dailyGoal, sales: personOf(todaySplit), closed: shape.phase === 'after',
      othersSold: todaySplit.parts.some((p) => p.key !== 'person'),
      ...(() => {
        const all = ([[lastTx, lastWeekDay, lastWeekEnd], [tx14, ...paceDays[0]], [tx21, ...paceDays[1]], [tx28, ...paceDays[2]]] as [any[], Date, Date][])
          .map(([tx, a, z]) => ({ at: a, whole: personOf(salesSplit(tx, a.getTime(), z.getTime())), soFar: personOf(salesSplit(tx, a.getTime(), Math.min(z.getTime(), a.getTime() + (now - t0)))) }));
        // (Before the pace reads are in, last week alone: the three before it only once there's a pace to show.)
        const weeks = (paceOn ? all : all.slice(0, 1)).map((w) => ({ ...w, used: w.whole > 0 }));
        const used = weeks.filter((w) => w.used);
        return { lastWhole: used.reduce((n, w) => n + w.whole, 0), lastSoFar: used.reduce((n, w) => n + w.soFar, 0), weeks: used.length,
          paceBy: paceWords(weekday, weeks.map((w) => w.used), weeks.map((w) => w.at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: zone || undefined }))) };
      })(),
      lastDay: weekday }) : null;
    const owed = (clients || []).reduce((acc: number, c: any) => acc + safeNumber(c.outstandingBalance), 0);
    const diff = salesToday - lastSame;
    const cells: { label: string; value: string; tone?: 'good' | 'warn' }[] = showMoney
      ? [{ label: bd.lastNight ? `Sales ${new Date(`${bd.day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}` : 'Sales today', value: money(salesToday) }, { label: `Against last ${weekday}`, value: `${diff >= 0 ? '+' : '−'}${money(Math.abs(diff))}`, tone: diff > 0 ? 'good' : undefined }, { label: 'This week so far', value: money(week) }, { label: 'Owed to you', value: money(owed), tone: owed > 0 ? 'warn' : undefined }]
      : [{ label: seesAll ? 'Visits today' : 'Your visits today', value: String(todays.filter(isBooked).length) }, { label: 'Done', value: String(todays.filter(isDone).length) }, { label: 'Left', value: String(visitsLeft(todays, now)) }, { label: 'Working now', value: String((staff || []).filter((s: any) => s.active && !s.onBreak).length) }];
    const w = waitingData;
    const low = (inventory || []).filter((i: any) => i.reorderPoint && i.totalStock <= i.reorderPoint);
    const working = (staff || []).filter((s: any) => s.active).map((s: any) => ({ id: String(s.id), name: String(s.name || 'Team member'), note: s.onBreak ? 'on a break' : 'working' }));
    const lanes = seesAll ? providerLanes(todays, (staff || []) as any[], now, formsLeft) : null;
    // Free for a walk-in: people who see clients (booked in the window the page holds, not a student), clocked in and
    // not on a break. Where no one clocks in (lib/team-member onClock), the lanes say who is free.
    const sees = new Set(((appointments || []) as any[]).filter((a) => a.isRenterBooking !== true && a.staffId).map((a) => String(a.staffId)));
    const clocks = (staff || []).some((m: any) => m.active === true);
    const freeForWalkIn = clocks ? (staff || []).filter((m: any) => m.active === true && !m.onBreak && !m.isStudent && sees.has(String(m.id))).map((m: any) => ({ id: String(m.id), name: String(m.name || '') })) : null;
    const quick = seesAll ? quickActions(todays, now, lanes, formsLeft, freeForWalkIn) : null;
    return { cells, split, goal, todays, lanes, quick, rows: dayRows(todays, now), line: shape.phase === 'unset' ? dayLine(nowD, visitsLeft(todays, now), showMoney ? salesToday : null)
      // (Past midnight, Today's numbers start again at midnight, so the late line says nothing about the night's sales.)
      : shapeLine(shape, now, zone, shape.phase === 'before' || shape.phase === 'open' ? dayRest(shape.phase, visitsLeft(todays, now), showMoney ? salesToday : null, takesBookings(selectedTenant))
        : shape.phase === 'late' ? dayRest('late', 0, showMoney ? salesToday : null, false) : ''),
      bar: dayBar(shape, now, zone), week: weekAhead(all, (w.rentInvoices || []) as any[], nowD), low, later: isManager ? laterLine(low) : null, working };
  }, [now, dayStart, dayEnd, visits, staff, isManager, seesAll, showMoney, weekTx, lastTx, lastWeekDay, lastWeekEnd, weekStart, clients, waitingData, inventory, formsLeft, appointments, shape, zone, selectedTenant, bd, goalToday, paceDays, paceOn, paceLoading, tx14, tx21, tx28]);


  // One person runs the business: the page follows their day (lib/today-solo). Who booked again and tomorrow come from
  // what is booked after now, in the window the page already holds.
  const soloView = useMemo(() => {
    if (!solo) return null;
    const ahead = ((appointments || []) as any[]).filter((a) => a.isRenterBooking !== true && safeDate(a.startTime).getTime() > now);
    const d = delaySettings(selectedTenant);
    return soloDay(visits.todays as any[], ahead, now, { formsLeft, over: { clientMessages: d.clientMessages, marginMin: d.marginMin, autoMaxMin: d.autoMaxMin }, money: showMoney, waiting: items.length });
  }, [solo, appointments, now, selectedTenant, visits.todays, formsLeft, showMoney, items.length]);

  // A chosen stream that has nothing left goes back to everything, so nothing waiting is ever hidden.
  React.useEffect(() => { if (pick !== 'all' && !items.some((x) => x.stream === pick)) setPick('all'); }, [pick, items]);


  // The quick action open, and the visit open on the day by provider.
  const [quickOpen, setQuickOpen] = useState<QuickKey | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const providerName = React.useCallback((id?: string) => String((staff || []).find((m: any) => m.id === id)?.name || ''), [staff]);
  const quickList = useMemo(() => {
    const q = quickOpen ? view.quick?.find((x) => x.key === quickOpen) : null; if (!q || !q.list) return null;
    const TITLE: Partial<Record<QuickKey, [string, string]>> = { checkin: ['Check in', 'No one is waiting to be checked in.'], forms: ['Forms not filled in', 'Every visit still to come has its forms.'], deposits: ['Deposits not paid', 'Every deposit for today is paid.'] };
    const [title, empty] = TITLE[q.key] || [q.label, ''];
    return { title, empty, rows: quickRows(q.key, q.list, view.todays as any[], now, providerName, formsLeft) };
  }, [quickOpen, view, now, providerName, formsLeft]);
  const panel = useMemo(() => {
    const b = sel ? view.lanes?.lanes.flatMap((l) => l.blocks).find((x) => x.id === sel) : null; if (!b) return null;
    return visitPanel(b, b.visitId ? ((view.todays as any[]).find((a) => a.id === b.visitId) || null) : null, providerName(b.staffId), now, formsLeft, words);
  }, [sel, view, providerName, now, formsLeft, words]);

  if (isInventoryLoading) return <div className="h-screen w-full flex flex-col items-center justify-center gap-4 bg-background"><Loader className="h-8 w-8 animate-spin text-muted-foreground" /><p className="text-[14px] text-muted-foreground">Loading today…</p></div>;

  // The lounge sections (drink and snack requests from guests) show only for a business that has its lounge tool on
  // and has had a request today, so a business without one never sees them.
  const usesLounge = moduleEnabled(selectedTenant, 'hospitality') && ((pendingRequests?.length || 0) > 0 || (refreshmentRequests || []).some((r: any) => safeDate(r.requestedAt) >= today));
  const loungeByKitchen = loungeMaker(selectedTenant) === 'kitchen';   // then the kitchen screen makes them, not this list
  const lounge = (() => {   // the lounge's day: how long guests waited for what was handed over, how many asked, and for what
    const todays = (refreshmentRequests || []).filter((r: any) => safeDate(r.requestedAt) >= today);
    const waits = todays.filter((r: any) => r.status === 'delivered' && r.deliveredAt).map((r: any) => Math.max(0, Math.round((safeDate(r.deliveredAt).getTime() - safeDate(r.requestedAt).getTime()) / 60000)));
    const pop: Record<string, number> = {}; for (const r of todays as any[]) pop[r.itemName] = (pop[r.itemName] || 0) + 1;
    return { wait: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null, count: todays.length, top: Object.entries(pop).sort((a, b) => b[1] - a[1])[0]?.[0] || null };
  })();

  // Tidy my day (components/tidy/TidyPanel) for your own day: a provider, or one person running the business. It shows
  // only when a gap is waiting on you, something is being asked, or a light day could be cleared.
  const tidyFrame = 'rounded-[26px] p-5 md:p-6';

  // Arrange your Today page (design board I, lib/today-arrange): each part across the top and beside the list, in the
  // order you put them, less the ones you hid. Only the parts that apply to you here are offered. What waits on you is
  // never one of them.
  const applies: PartId[] = [
    ...(!soloView ? ['day', 'numbers'] as PartId[] : []), ...(view.quick && !soloView ? ['quick'] as PartId[] : []), ...(view.lanes ? ['lanes'] as PartId[] : []),
    ...(meId && tid ? ['team'] as PartId[] : []), ...(meId && tid && !viaPortal ? ['repairs'] as PartId[] : []), 'snoozed', ...(marksData ? ['done'] as PartId[] : []), ...(seesAll ? ['handled'] as PartId[] : []), ...(showMoney && tid ? ['bookings'] as PartId[] : []), 'week', ...(usesLounge ? ['lounge'] as PartId[] : []), ...(isManager && !soloView ? ['working'] as PartId[] : []), ...(isManager ? ['low'] as PartId[] : []),
  ];
  const tops: Record<string, React.ReactNode> = {
    day: <React.Fragment key="day">
      {(morningList.length > 0 || closedLines.length > 0) && <MorningList rows={morningList} closed={closedLines} timeOf={(t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone })} />}
      {view.bar && <DayBar bar={view.bar} title={shape.phase === 'before' ? `Opening at ${view.bar.openLabel}` : shape.phase === 'after' ? `Closed at ${view.bar.closeLabel}` : `Open now, until ${view.bar.closeLabel}`} />}
    </React.Fragment>,
    numbers: <Numbers key="numbers" cells={view.cells} split={view.split} goal={view.goal} />,
    quick: <React.Fragment key="quick">
      {view.quick && <QuickActions actions={view.quick} open={quickOpen} onOpen={setQuickOpen} />}
      {quickList && <QuickList title={quickList.title} rows={quickList.rows} empty={quickList.empty} onClose={() => setQuickOpen(null)} run={run} />}
    </React.Fragment>,
    lanes: view.lanes ? (
      <ProviderLanes key="lanes" lanes={view.lanes} sel={panel ? sel : null} onPick={setSel}>
        {panel ? <VisitPanelView key={sel || ''} p={panel} run={run} onClose={() => setSel(null)} /> : <PanelHint />}
      </ProviderLanes>) : null,
  };
  const sides: Record<string, React.ReactNode> = {
    // What's new for you in Team chat (design board O): only your own conversations and mentions.
    team: meId && tid ? <FromYourTeam key="team" tenantId={tid} staff={(staff || []) as any[]} isManager={isManager} /> : null,
    // Maintenance (design board O): report a problem, and the open ones as they go (a portal sign-in reports from its portal).
    repairs: meId && tid && !viaPortal ? <MaintenanceToday key="repairs" tenantId={tid} me={meId} manager={isManager} timeZone={zone} now={now} /> : null,
    snoozed: <SnoozedForYou key="snoozed" list={marks.snoozed} now={now} onBring={bringBack} />,
    done: marksData ? <DoneToday key="done" list={marks.done} me={marksData.me} seesAll={marksData.seesAll} justMe={justMe} onJustMe={setJustMe} /> : null,
    handled: seesAll ? <HandledForYou key="handled" rows={sentToday} canChange={canDo(selectedTenant, { role: tenantRole }, 'settings.manage')} /> : null,
    // Today's bookings so far and where they came from (TM-06), for those who see the business's numbers.
    bookings: showMoney && tid ? <BookingsToday key="bookings" tenantId={tid} timeZone={zone} /> : null,
    week: <WeekAhead key="week" days={view.week} />,
    lounge: usesLounge ? (
      <SideCard key="lounge" title="Lounge today">
        <ul className="m-0 list-none p-0 text-[14px]">
          <li className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: '#ececee' }}><span>Average wait</span><span className="font-semibold tabular-nums">{lounge.wait === null ? 'Nothing handed over yet' : `${lounge.wait} ${lounge.wait === 1 ? 'minute' : 'minutes'}`}</span></li>
          <li className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: '#ececee' }}><span>Requests</span><span className="font-semibold tabular-nums">{lounge.count}</span></li>
          {lounge.top && <li className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: '#ececee' }}><span>Asked for most</span><span className="min-w-0 truncate font-semibold">{lounge.top}</span></li>}
        </ul>
      </SideCard>) : null,
    working: <WorkingNow key="working" people={view.working} />,
    low: view.low.length > 0 ? (
      <SideCard key="low" title="Running low">
        <ul className="m-0 list-none p-0">{view.low.slice(0, 5).map((i: any) => <li key={i.id} className="flex items-center justify-between gap-3 border-t py-2.5 text-[14px]" style={{ borderColor: '#ececee' }}><span className="min-w-0 truncate">{i.name}</span><span className="font-semibold tabular-nums" style={{ color: '#b45309' }}>{safeNumber(i.totalStock)} left</span></li>)}</ul>
        <Link href="/inventory" className="mt-2 inline-flex min-h-[44px] items-center text-[14px] font-semibold underline underline-offset-2">See inventory</Link>
      </SideCard>) : null,
  };
  const hiddenHere = hiddenCount(arrange, applies);

  // The soft color behind sits in its own clipped layer, so the page never scrolls sideways and the header still sticks.
  return (
    <MotionConfig reducedMotion={motionPref === 'off' ? 'always' : 'user'}>
    <div className={`td-${motionPref} relative flex min-h-screen w-full flex-col`} style={{ background: '#f5f5f7' }}>
      <TodayStyle />
      {idCheck.sheet}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/4 h-[560px] w-[560px] rounded-full blur-[80px]" style={{ background: 'rgba(214,200,255,.45)' }} />
        <div className="absolute right-[-160px] top-[420px] h-[520px] w-[520px] rounded-full blur-[80px]" style={{ background: 'rgba(255,214,190,.4)' }} />
      </div>
      <AppHeader title="Today" />
      <MarksContext.Provider value={marksCtx}>
      <OpenHereContext.Provider value={openHere}>
      <main className="relative mx-auto w-full max-w-[1240px] flex-1 space-y-5 p-4 pb-16 md:space-y-6 md:p-8">
        {rush?.mode ? (
          <RushMode tenantId={tenantId || ''} data={rush.data} until={new Date(rush.mode).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone || undefined })}
            onDone={rush.stop} reload={rush.reload} items={items} run={run}>
            {readyToRun.length > 0 && tenantId && <ReadyToRun tenantId={tenantId} list={readyToRun} />}
          </RushMode>
        ) : (<>
        <MovingInCard tenantId={selectedTenant?.id || ''} tenant={selectedTenant} role={String(tenantRole || '')} />
        <Greeting hello={`${greetingFor(new Date(now))}${user?.displayName ? `, ${String(user.displayName).split(' ')[0]}` : ''}`} line={soloView ? soloView.line : view.line} />
        {arranged('top', arrange, applies).map((id) => tops[id])}
        <StreamChips items={items} pick={pick} onPick={setPick} />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] md:gap-6">
          <div className="min-w-0 space-y-5 md:space-y-6">
            {readyToRun.length > 0 && tenantId && <ReadyToRun tenantId={tenantId} list={readyToRun} />}
            {usesLounge && !loungeByKitchen && (
              <SideCard title={`Lounge requests, ${pendingRequests?.length || 0} waiting`} delay={0.16}>
                <RefreshmentQueue requests={pendingRequests || []} inventory={inventory} user={user} onDeliver={handleDeliverRefreshment} onCancel={handleCancelRefreshment} onBringing={handleBringingRefreshment} staff={staff} />
              </SideCard>
            )}
            {tenantId && !seesAll && <TidyPanel tenantId={tenantId} compact frameClassName={tidyFrame} frameStyle={glass} />}
            <CalmLine a={attention} />
            {tid && <BetweenBrief tenantId={tid} a={attention} sent={sentToday} onSeen={reloadAttention} />}
            {soloView ? (<>
              <SoloNowCard v={soloView} run={run} />
              <SoloNextCard v={soloView} run={run} />
              {tenantId && <TidyPanel tenantId={tenantId} compact frameClassName={tidyFrame} frameStyle={glass} />}
              <NeedsYou items={items} pick={pick} later={view.later} run={run} empty="Nothing is waiting on you. Anything new lands here." />
            </>) : view.lanes ? (
              <NeedsYou items={items} pick={pick} later={view.later} run={run} empty="Nothing is waiting on you. Anything new lands here." />
            ) : (
              <TheDay rows={view.rows} items={items} pick={pick} money={showMoney} later={view.later} run={run}
                empty={seesAll ? 'Nothing is waiting on you. Anything new lands here.' : 'Nothing is waiting on you. Anything for you lands here.'} />
            )}
          </div>
          <div className="min-w-0 space-y-5 md:space-y-6">
            {soloView && <SoloDayList v={soloView} />}
            {arranged('side', arrange, applies).map((id) => sides[id])}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-1 text-[13px]" style={{ color: '#6d7075' }}>
          {hiddenHere > 0 && <span>{hiddenHere === 1 ? 'One part of your Today page is hidden.' : `${hiddenHere} parts of your Today page are hidden.`}</span>}
          <button ref={arrangeBtn} type="button" disabled={!arrangeLoaded} onClick={() => setArranging(true)} aria-haspopup="dialog" className="inline-flex min-h-[44px] items-center rounded-full border bg-white px-3 font-semibold disabled:opacity-50" style={{ borderColor: '#ececee', color: '#16171a' }}>Arrange your Today page</button>
        </div>
        {arranging && <ArrangeToday shown={applies} value={arrange} back={arrangeBtn} onClose={() => setArranging(false)} onSave={(a) => { setArranging(false); void setArrange(a); }} />}
        <MotionChoice value={motionPref} onChange={setMotionPref} />
        {seesAll && !solo && startPage && <StartChoice value={startPage} onChange={(v) => void setStartPage(v)} />}
        </>)}
      </main>
      </OpenHereContext.Provider>
      </MarksContext.Provider>
    </div>
    </MotionConfig>
  );
}
