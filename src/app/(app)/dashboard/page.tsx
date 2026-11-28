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

import { useToday, useTransactionsInRange } from '@/hooks/use-transactions';
import { useAppointmentWindow } from '@/hooks/use-appointments';
import { useClientsOwing, useClientsByIds } from '@/hooks/use-clients';
import { kitchenStep } from '@/lib/kitchen-client';
import { loungeMaker } from '@/lib/kitchen';
import { ReadyToRun, useReadyToRun } from '@/components/kitchen/ReadyToRun';
import { moduleEnabled } from '@/lib/modules';
import { useOpenJobHome } from '@/hooks/use-my-job';
import React, { useMemo, useState } from 'react';
import { AppHeader } from '@/components/shared/AppHeader';
import { MovingInCard } from '@/components/import/MovingInCard';
import { TidyPanel } from '@/components/tidy/TidyPanel';
import { Coffee, Star, ArrowRight, XCircle, Eye, Loader, MapPin, User as UserIcon } from 'lucide-react';
import { type RefreshmentRequest } from '@/lib/data';
import { Button } from '@/components/ui/button';
import { useFirebase, useCollection, useMemoFirebase, updateDocumentNonBlocking } from '@/firebase';
import { collection, query, where, doc, limit, writeBatch } from 'firebase/firestore';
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
import { isManagerRole, can } from '@/lib/permissions';
import { PLAYBOOKS } from '@/lib/opportunities';
import { payPost } from '@/components/pay/pay-client';
import { MotionConfig } from 'framer-motion';
import { greetingFor, dayLine, dayRows, visitsLeft, isDone, isBooked, weekAhead, requestItems, noteItems, caseItems, opportunityItems, pulseItems, laterLine, delayItems, gapItems, providerLanes, visitPanel, quickActions, quickRows, type Stream, type TodayItem, type TodayOp, type QuickKey, type DelayWords } from '@/lib/today-items';
import { TodayStyle, Greeting, Numbers, StreamChips, TheDay, NeedsYou, QuickActions, QuickList, ProviderLanes, VisitPanelView, PanelHint, WeekAhead, WorkingNow, SideCard, MotionChoice, useMotionPref, MarksContext, SnoozedForYou, DoneToday, glass, type Run, type Marks } from '@/components/today/TodayView';
import { formsToSign } from '@/lib/visit-requests';
import { stageOf } from '@/lib/visit';
import { delaySettings } from '@/lib/delay';
import { tenantTimeZone } from '@/lib/tenant-time';
import { arrivalFields } from '@/lib/check-in';
import { arrivalCall } from '@/lib/arrival-client';
import { publicVisitCopy } from '@/lib/public-visit-copy';
import { logAuditClient } from '@/lib/audit-client';
import { isSolo, soloDay } from '@/lib/today-solo';
import { marksFor, type Claim, type Snooze, type DoneEntry, type DoneKind } from '@/lib/today-marks';
import { SoloNowCard, SoloNextCard, SoloDayList } from '@/components/today/SoloToday';

const safeDate = (val: any): Date => {
    if (!val) return new Date();
    if (val instanceof Date) return val;
    if (typeof val?.toDate === 'function') return val.toDate();
    if (typeof val === 'string') return parseISO(val);
    return new Date(val);
};
const money = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const income = (list: any[], from: number, to: number) => (list || []).filter((t) => t.type === 'income').filter((t) => { const d = safeDate(t.date).getTime(); return d >= from && d < to; }).reduce((n, t) => n + safeNumber(t.amount), 0);

/** What a manager's Today reads besides visits: the team, rentals and tasks, notes for them, cases and opportunities. */
function useWaiting(tenantId: string | undefined, staffId: string | null, isManager: boolean, seesAll = false) {
  const { firestore } = useFirebase();
  const col = (name: string, ...q: any[]) => (firestore && tenantId ? (q.length ? query(collection(firestore, `tenants/${tenantId}/${name}`), ...q) : collection(firestore, `tenants/${tenantId}/${name}`)) : null);
  const m = isManager;
  const { data: applications } = useCollection<any>(useMemoFirebase(() => (m ? col('applications', where('status', '==', 'new'), limit(50)) : null), [firestore, tenantId, m]));
  const { data: invites } = useCollection<any>(useMemoFirebase(() => (m ? col('interviewInvites', where('status', 'in', ['countered', 'needs_new_times', 'accepted']), limit(100)) : null), [firestore, tenantId, m]));
  const { data: tasks } = useCollection<any>(useMemoFirebase(() => (m ? col('tasks', limit(500)) : null), [firestore, tenantId, m]));
  const { data: rentInvoices } = useCollection<any>(useMemoFirebase(() => (m ? col('rentInvoices', where('status', 'in', ['due', 'late'])) : null), [firestore, tenantId, m]));
  const { data: leases } = useCollection<any>(useMemoFirebase(() => (m ? col('leases', where('status', '==', 'active')) : null), [firestore, tenantId, m]));
  const { data: renters } = useCollection<any>(useMemoFirebase(() => (m ? col('renters') : null), [firestore, tenantId, m]));
  const { data: pendingRent } = useCollection<any>(useMemoFirebase(() => (m ? col('rentLedger', where('status', '==', 'pending')) : null), [firestore, tenantId, m]));
  const { data: cases } = useCollection<any>(useMemoFirebase(() => (m ? col('cases', where('status', 'in', ['heard', 'owned']), limit(50)) : null), [firestore, tenantId, m]));
  const { data: notes } = useCollection<any>(useMemoFirebase(() => (staffId ? col('notifications', where('userId', '==', staffId), where('read', '==', false), limit(30)) : null), [firestore, tenantId, staffId]));
  // Opportunities are read by the server only (api/opportunities, which already shows each person theirs).
  const [opps, setOpps] = React.useState<any[]>([]);
  React.useEffect(() => {
    if (!tenantId) return; let live = true;
    const load = () => payPost('/api/opportunities', { tenantId, action: 'list' }).then((r: any) => { if (live && r?.ok) setOpps((r.items || []).filter((o: any) => o.status === 'open')); }).catch(() => {});
    void load(); const id = setInterval(load, 5 * 60000); return () => { live = false; clearInterval(id); };
  }, [tenantId]);
  // Openings a cancellation left (Tidy my day, api/tidy): every provider's, for a manager (who can tidy anyone's day).
  const [gaps, setGaps] = React.useState<any[]>([]); const [gapsTick, setGapsTick] = React.useState(0);
  React.useEffect(() => {
    if (!tenantId || !seesAll) { setGaps([]); return; } let live = true;
    const load = () => payPost('/api/tidy', { tenantId, action: 'asks' }).then((r: any) => { if (live && r?.ok) setGaps(r.gaps || []); }).catch(() => {});
    void load(); const id = setInterval(load, 60000); return () => { live = false; clearInterval(id); };
  }, [tenantId, seesAll, gapsTick]);
  const reloadGaps = React.useCallback(() => setGapsTick((n) => n + 1), []);
  return useMemo(() => ({ applications, invites, tasks, rentInvoices, leases, renters, pendingRent, cases, notes, opps, gaps, reloadGaps }), [applications, invites, tasks, rentInvoices, leases, renters, pendingRent, cases, notes, opps, gaps, reloadGaps]);
}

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
  const { selectedTenant, role: tenantRole, roleId, staffId } = useTenant() as any;
  const { inventory, staff, services, consentForms, refreshmentRequests, isLoading: ctxLoading } = useInventory();
  const { clients } = useClientsOwing();   // only clients with a balance, for what's owed
  const { appointments, isLoading: apptLoading } = useAppointmentWindow();   // today's world and the year ahead, shared with the planner and desk
  const isInventoryLoading = ctxLoading || apptLoading;
  const tenantId = selectedTenant?.id;
  const { toast } = useToast();
  // Someone with a job at a food business who has just signed in opens on the screen they work from (lib/jobs).
  useOpenJobHome();

  const role = String(roleId || tenantRole || '');
  const isManager = tenantRole === 'owner' || isManagerRole(selectedTenant, role);
  // The whole calendar: a manager, or the front desk (Bookings: everyone's). They get everyone's visits, the day by
  // provider and the quick actions; the team, rent and money stay with managers.
  const seesAll = isManager || can(selectedTenant, { role }, 'bookings.all');
  const showMoney = canSeeFinancials(selectedTenant, role);
  const [motionPref, setMotionPref] = useMotionPref();
  const [pick, setPick] = useState<Stream | 'all'>('all');
  const [now, setNow] = useState(() => Date.now());
  React.useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id); }, []);

  // Sales: today, the same day last week, and this week so far (from Monday).
  const [dayStart, dayEnd] = useToday();
  const weekStart = useMemo(() => { const d = new Date(dayStart); const back = (d.getDay() + 6) % 7; d.setDate(d.getDate() - back); return d; }, [dayStart]);
  const lastWeekDay = useMemo(() => { const d = new Date(dayStart); d.setDate(d.getDate() - 7); return d; }, [dayStart]);
  const { transactions: weekTx } = useTransactionsInRange(showMoney ? weekStart : null, showMoney ? dayEnd : null);
  const lastWeekEnd = useMemo(() => addDays(lastWeekDay, 1), [lastWeekDay]);   // a calendar day, whatever the clock change
  const { transactions: lastTx } = useTransactionsInRange(showMoney ? lastWeekDay : null, showMoney ? lastWeekEnd : null);

  const solo = isManager && isSolo((staff || []) as any[]);
  const waitingData = useWaiting(tenantId, staffId || null, isManager, isManager && !solo);
  const today = useMemo(() => startOfDay(dayStart), [dayStart]);   // moves to the new day at midnight on a screen left open

  const readyToRun = useReadyToRun(firestore, tenantId || null);   // "Order up": ready on the kitchen screen, to carry out
  const pendingRequests = useMemo(() => 
    refreshmentRequests?.filter(r => r.status === 'pending' && safeDate(r.requestedAt) >= today) || []
  , [refreshmentRequests, today]);

  // Handed over with the kitchen's own server step (lib/kitchen-client): stock, a member perk and the visit are counted
  // once, however many screens show the order.
  const handleDeliverRefreshment = async (request: RefreshmentRequest) => {
      if (!tenantId) return;
      const r = await kitchenStep(tenantId, 'refreshmentRequests', String((request as any).id), 'deliver');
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


  // Today's visits and the week ahead: all this page draws from the year the window holds. A renter's are the renter's.
  const visits = useMemo(() => {
    const t0 = dayStart.getTime(); const t1 = dayEnd.getTime();
    const mine = (a: any) => seesAll || (staffId && a.staffId === staffId);
    const names = new Map<string, string>((staff || []).map((s: any) => [String(s.id), String(s.name || '')]));
    const until = addDays(dayStart, 8).getTime();
    const all = ((appointments || []) as any[]).filter((a) => { if (a.isRenterBooking === true || !mine(a)) return false; const t = safeDate(a.startTime).getTime(); return t >= t0 && t < until; })
      .map((a) => (a.staffName ? a : { ...a, staffName: names.get(String(a.staffId || '')) || undefined }));
    return { all, todays: all.filter((a) => { const t = safeDate(a.startTime).getTime(); return t >= t0 && t < t1; }) };
  }, [appointments, dayStart, dayEnd, staff, seesAll, staffId]);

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

  // Telling a client their visit starts late: named and worded exactly as the server sends it (lib/delay delayMessage).
  const words: DelayWords = useMemo(() => ({
    providerFirst: (id?: string) => { const n = (staff || []).find((m: any) => m.id === id)?.name; return n ? String(n).split(' ')[0] : null; },
    choiceFromMin: delaySettings(selectedTenant).choiceFromMin, credit: Number((selectedTenant as any)?.bookingPolicies?.providerDelayCredit) || 0, timeZone: tenantTimeZone(selectedTenant),
  }), [staff, selectedTenant]);

  const view = useMemo(() => {
    const nowD = new Date(now); const t0 = dayStart.getTime(); const t1 = dayEnd.getTime();
    const { all, todays } = visits;
    const salesToday = showMoney ? income(weekTx, t0, t1) : 0;
    const lastSame = showMoney ? income(lastTx, lastWeekDay.getTime(), lastWeekEnd.getTime()) : 0;
    const week = showMoney ? income(weekTx, weekStart.getTime(), t1) : 0;
    const owed = (clients || []).reduce((acc: number, c: any) => acc + safeNumber(c.outstandingBalance), 0);
    const diff = salesToday - lastSame; const weekday = lastWeekDay.toLocaleDateString('en-US', { weekday: 'long' });
    const cells: { label: string; value: string; tone?: 'good' | 'warn' }[] = showMoney
      ? [{ label: 'Sales today', value: money(salesToday) }, { label: `Against last ${weekday}`, value: `${diff >= 0 ? '+' : '−'}${money(Math.abs(diff))}`, tone: diff > 0 ? 'good' : undefined }, { label: 'This week so far', value: money(week) }, { label: 'Owed to you', value: money(owed), tone: owed > 0 ? 'warn' : undefined }]
      : [{ label: seesAll ? 'Visits today' : 'Your visits today', value: String(todays.filter(isBooked).length) }, { label: 'Done', value: String(todays.filter(isDone).length) }, { label: 'Left', value: String(visitsLeft(todays, now)) }, { label: 'Working now', value: String((staff || []).filter((s: any) => s.active && !s.onBreak).length) }];
    const w = waitingData;
    const oppList = ((w.opps || []) as any[]).map((o) => ({ ...o, label: (PLAYBOOKS as any)[o.kind]?.label, reason: o.subject }));
    const items: TodayItem[] = [
      ...delayItems(todays, now, words),
      ...gapItems((w.gaps || []) as any[]),
      // Requests from the whole window (they can be weeks ahead), not only the week this page draws.
      ...(seesAll ? requestItems(((appointments || []) as any[]).filter((a) => a.isRenterBooking !== true && String(a.status || '').toLowerCase() === 'requested'), now) : []),
      ...noteItems((w.notes || []) as any[]),
      ...(isManager ? caseItems((w.cases || []) as any[]) : []),
      ...opportunityItems(oppList, staffId || null, isManager),
      ...(isManager ? pulseItems({ applications: w.applications as any[], invites: w.invites as any[], tasks: w.tasks as any[], rentInvoices: w.rentInvoices as any[], leases: w.leases as any[], renters: w.renters as any[], pendingRent: w.pendingRent as any[] }, nowD) : []),
    ];
    const low = (inventory || []).filter((i: any) => i.reorderPoint && i.totalStock <= i.reorderPoint);
    const working = (staff || []).filter((s: any) => s.active).map((s: any) => ({ id: String(s.id), name: String(s.name || 'Team member'), note: s.onBreak ? 'on a break' : 'working' }));
    const lanes = seesAll ? providerLanes(todays, (staff || []) as any[], now, formsLeft) : null;
    // Free for a walk-in: people who see clients (booked in the window the page holds, not a student), clocked in and
    // not on a break. Where no one clocks in (lib/team-member onClock), the lanes say who is free.
    const sees = new Set(((appointments || []) as any[]).filter((a) => a.isRenterBooking !== true && a.staffId).map((a) => String(a.staffId)));
    const clocks = (staff || []).some((m: any) => m.active === true);
    const freeForWalkIn = clocks ? (staff || []).filter((m: any) => m.active === true && !m.onBreak && !m.isStudent && sees.has(String(m.id))).map((m: any) => ({ id: String(m.id), name: String(m.name || '') })) : null;
    const quick = seesAll ? quickActions(todays, now, lanes, formsLeft, freeForWalkIn) : null;
    return { cells, items, todays, lanes, quick, rows: dayRows(todays, now), line: dayLine(nowD, visitsLeft(todays, now), showMoney ? salesToday : null), week: weekAhead(all, (w.rentInvoices || []) as any[], nowD), low, later: isManager ? laterLine(low) : null, working };
  }, [now, dayStart, dayEnd, visits, staff, isManager, seesAll, staffId, showMoney, weekTx, lastTx, lastWeekDay, lastWeekEnd, weekStart, clients, waitingData, inventory, words, formsLeft, appointments]);

  // Whose it is, Later and Done today (lib/today-marks), kept by the server and read every minute and after each change.
  const [marksData, setMarksData] = useState<{ claims: Claim[]; snoozes: Snooze[]; done: DoneEntry[]; me: string; seesAll: boolean } | null>(null);
  const loadMarks = React.useCallback(async () => {
    if (!tenantId) return; const r: any = await payPost('/api/today', { tenantId, action: 'list', since: dayStart.toISOString() });
    if (r?.ok) setMarksData({ claims: r.claims || [], snoozes: r.snoozes || [], done: r.done || [], me: String(r.me || ''), seesAll: !!r.seesAll });
  }, [tenantId, dayStart]);
  React.useEffect(() => { void loadMarks(); const id = setInterval(() => void loadMarks(), 60000); return () => clearInterval(id); }, [loadMarks]);
  const markAct = React.useCallback(async (body: any): Promise<string | null> => {
    if (!tenantId) return 'Choose a business first.';
    const r: any = await payPost('/api/today', { tenantId, since: dayStart.toISOString(), ...body }); void loadMarks();
    return r?.ok ? null : String(r?.error || 'That didn’t go through. Try again.');
  }, [tenantId, loadMarks, dayStart]);
  const logDone = React.useCallback((kind: DoneKind, what: string) => { void markAct({ action: 'log', kind, what }); }, [markAct]);
  const [justMe, setJustMe] = useState(false);
  const marks = useMemo(() => marksFor({ claims: marksData?.claims || [], snoozes: marksData?.snoozes || [], done: marksData?.done || [], me: marksData?.me || '', dayStart: dayStart.getTime(), now, justMe }), [marksData, dayStart, now, justMe]);
  const marksCtx: Marks | null = useMemo(() => (!marksData ? null : {
    me: marksData.me, now, canTakeOver: isManager, claimOf: marks.claimOf, theirs: marks.theirs,
    claim: (it) => markAct({ action: 'claim', itemId: it.id, title: it.title }),
    letGo: (it) => markAct({ action: 'letgo', itemId: it.id }),
    // Hidden at once; if it doesn't save, the next read brings it back and says so.
    snooze: async (it, until) => {
      setMarksData((d) => (d ? { ...d, snoozes: [...d.snoozes.filter((z) => z.itemId !== it.id), { itemId: it.id, until, title: it.title }] } : d));
      const e = await markAct({ action: 'snooze', itemId: it.id, until, title: it.title });
      if (e) toast({ title: 'That card is back', description: e });
      return e;
    },
  }), [marksData, now, isManager, marks.claimOf, marks.theirs, markAct, toast]);
  const bringBack = React.useCallback(async (z: Snooze) => {
    setMarksData((d) => (d ? { ...d, snoozes: d.snoozes.filter((x) => x.itemId !== z.itemId) } : d));
    const e = await markAct({ action: 'unsnooze', itemId: z.itemId });
    if (e) toast({ title: 'That card is still snoozed', description: e });
  }, [markAct, toast]);
  // What waits on you, less what you’ve put off with Later.
  const items = useMemo(() => view.items.filter((it) => !marks.hiddenIds.has(it.id)), [view.items, marks.hiddenIds]);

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

  // What the buttons do once they go ahead (lib/today-items TodayOp).
  const checkIn = React.useCallback(async (id: string) => {
    const apt: any = ((appointments || []) as any[]).find((a: any) => a.id === id);
    if (!firestore || !tenantId || !apt) return { ok: false, error: 'That visit wasn’t found. Open it from the calendar.' };
    const name = String(apt.clientName || 'The client').trim(); const first = name.split(/\s+/)[0];
    if (stageOf(apt) !== 'booked') return { ok: true, said: `${first} is already checked in` };
    const at = new Date().toISOString(); const fields = arrivalFields(apt, 'front desk', at);
    try {
      const b = writeBatch(firestore);
      b.update(doc(firestore, 'tenants', tenantId, 'appointments', id), fields);
      if (apt.checkInToken) b.set(doc(firestore, 'appointmentCheckIns', apt.checkInToken), publicVisitCopy({ ...fields, tenantId }), { merge: true });
      await b.commit();
    } catch { return { ok: false, error: 'The check-in didn’t save. Try again.' }; }
    // Their provider: one nudge they can answer (lib/arrival-nudge), unless they checked the client in themselves.
    const told = await arrivalCall({ tenantId, appointmentId: id, action: 'tell', via: 'front desk' }).catch(() => null);
    void logAuditClient(firestore, tenantId, { action: 'checkin.front_desk', targetType: 'appointment', targetId: id, summary: `${name} checked in from Today`, actor: { type: 'user', id: user?.uid || null, name: user?.displayName || 'Front desk', role: role || 'staff', via: 'today' } } as any);
    const prov = String((staff || []).find((m: any) => m.id === apt.staffId)?.name || '').split(' ')[0];
    const said = `${first} is checked in${told?.told && prov ? `. ${prov} has been told` : ''}`;
    toast({ title: 'Checked in', description: `${said}.` });
    logDone('checked_in', name);
    return { ok: true, said };
  }, [appointments, firestore, tenantId, user, role, staff, toast, logDone]);
  const run: Run = React.useCallback(async (op: TodayOp) => {
    if (!tenantId) return { ok: false, error: 'Choose a business first.' };
    if (op.type === 'note-read') { if (firestore) updateDocumentNonBlocking(doc(firestore, `tenants/${tenantId}/notifications`, op.key), { read: true, readAt: new Date().toISOString() });
      logDone('done', view.items.find((x) => x.id === `note_${op.key}`)?.title || 'a note'); return { ok: true }; }
    if (op.type === 'check-in') return checkIn(op.visitId);
    if (op.type === 'gap-leave') {
      const r: any = await payPost('/api/tidy', { tenantId, action: 'decide', openingId: op.openingId, choice: 'leave' }); waitingData.reloadGaps();
      if (!r?.ok) { toast({ title: 'That didn’t go through', description: r?.error || 'Try again from Tidy my day.' }); return { ok: false, error: r?.error }; }
      logDone('left_free', op.what); return { ok: true };
    }
    const skip = op.type === 'delay-skip';
    const r: any = await payPost('/api/appointments/delay-tell', { tenantId, appointmentId: op.visitId, ...(skip ? { skip: true } : { expectedStartAt: op.expectedStartAt }) });
    if (!r?.ok) { if (skip) toast({ title: 'That didn’t go through', description: r?.error || 'Try again from the calendar.' }); return { ok: false, error: r?.error || 'That didn’t send. Try again.' }; }
    const who = String(((appointments || []) as any[]).find((a: any) => a.id === op.visitId)?.clientName || 'the client').trim();
    if (skip) { logDone('not_told', who); return { ok: true }; }
    if (r.via !== 'none') logDone('told', who);
    // Nothing went (no phone or email, or both failed): said in amber, and the visit stays not told.
    const said = r.via === 'none' ? 'It couldn’t be sent by text or email. Call them instead.' : `Sent by ${r.via === 'sms' ? 'text' : r.via === 'both' ? 'text and email' : 'email'}`;
    toast({ title: r.via === 'none' ? 'Not sent' : 'Sent', description: r.via === 'none' ? said : `${said}.` });
    return { ok: true, said, warn: r.via === 'none' };
  }, [tenantId, firestore, checkIn, toast, logDone, view.items, appointments, waitingData]);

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

  // The soft color behind sits in its own clipped layer, so the page never scrolls sideways and the header still sticks.
  return (
    <MotionConfig reducedMotion={motionPref === 'off' ? 'always' : 'user'}>
    <div className={`td-${motionPref} relative flex min-h-screen w-full flex-col`} style={{ background: '#f5f5f7' }}>
      <TodayStyle />
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/4 h-[560px] w-[560px] rounded-full blur-[80px]" style={{ background: 'rgba(214,200,255,.45)' }} />
        <div className="absolute right-[-160px] top-[420px] h-[520px] w-[520px] rounded-full blur-[80px]" style={{ background: 'rgba(255,214,190,.4)' }} />
      </div>
      <AppHeader title="Today" />
      <MarksContext.Provider value={marksCtx}>
      <main className="relative mx-auto w-full max-w-[1240px] flex-1 space-y-5 p-4 pb-16 md:space-y-6 md:p-8">
        <MovingInCard tenantId={selectedTenant?.id || ''} tenant={selectedTenant} role={String(tenantRole || '')} />
        <Greeting hello={`${greetingFor(new Date(now))}${user?.displayName ? `, ${String(user.displayName).split(' ')[0]}` : ''}`} line={soloView ? soloView.line : view.line} />
        {!soloView && <Numbers cells={view.cells} />}
        {view.quick && !soloView && <QuickActions actions={view.quick} open={quickOpen} onOpen={setQuickOpen} />}
        {quickList && <QuickList title={quickList.title} rows={quickList.rows} empty={quickList.empty} onClose={() => setQuickOpen(null)} run={run} />}
        {view.lanes && (
          <ProviderLanes lanes={view.lanes} sel={panel ? sel : null} onPick={setSel}>
            {panel ? <VisitPanelView key={sel || ''} p={panel} run={run} onClose={() => setSel(null)} /> : <PanelHint />}
          </ProviderLanes>
        )}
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
            <SnoozedForYou list={marks.snoozed} now={now} onBring={bringBack} />
            {marksData && <DoneToday list={marks.done} me={marksData.me} seesAll={marksData.seesAll} justMe={justMe} onJustMe={setJustMe} />}
            <WeekAhead days={view.week} />
            {usesLounge && (
              <SideCard title="Lounge today">
                <ul className="m-0 list-none p-0 text-[14px]">
                  <li className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: '#ececee' }}><span>Average wait</span><span className="font-semibold tabular-nums">{lounge.wait === null ? 'Nothing handed over yet' : `${lounge.wait} ${lounge.wait === 1 ? 'minute' : 'minutes'}`}</span></li>
                  <li className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: '#ececee' }}><span>Requests</span><span className="font-semibold tabular-nums">{lounge.count}</span></li>
                  {lounge.top && <li className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: '#ececee' }}><span>Asked for most</span><span className="min-w-0 truncate font-semibold">{lounge.top}</span></li>}
                </ul>
              </SideCard>
            )}
            {isManager && !soloView && <WorkingNow people={view.working} />}
            {isManager && view.low.length > 0 && (
              <SideCard title="Running low">
                <ul className="m-0 list-none p-0">{view.low.slice(0, 5).map((i: any) => <li key={i.id} className="flex items-center justify-between gap-3 border-t py-2.5 text-[14px]" style={{ borderColor: '#ececee' }}><span className="min-w-0 truncate">{i.name}</span><span className="font-semibold tabular-nums" style={{ color: '#b45309' }}>{safeNumber(i.totalStock)} left</span></li>)}</ul>
                <Link href="/inventory" className="mt-2 inline-flex min-h-[44px] items-center text-[14px] font-semibold underline underline-offset-2">See inventory</Link>
              </SideCard>
            )}
          </div>
        </div>
        <MotionChoice value={motionPref} onChange={setMotionPref} />
      </main>
      </MarksContext.Provider>
    </div>
    </MotionConfig>
  );
}
