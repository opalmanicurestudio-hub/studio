'use client';
// src/components/today/useNeedsYou.ts — WHAT WAITS ON YOU, shared by Today and the Front desk (design boards D, G, J and
// L: "One Needs you list for Today and the Front desk"). Reads the people, visits and notes the page needs, builds the
// items in the one format (lib/today-items), applies whose it is and Later (lib/today-marks, api/today), and carries out
// what the buttons do (check in, tell a client their visit starts late, clear a note, leave an opening free). A card
// cleared on one page is cleared on the other, since both read the same records.
import React, { useMemo, useState } from 'react';
import { writeBatch, collection, query, where, doc, limit, getCountFromServer } from 'firebase/firestore';
import { addDays, parseISO } from 'date-fns';
import { useFirebase, useCollection, useMemoFirebase, updateDocumentNonBlocking } from '@/firebase';
import { useTenant } from '@/context/TenantContext';
import { useInventory } from '@/context/InventoryContext';
import { useAppointmentWindow } from '@/hooks/use-appointments';
import { useToday } from '@/hooks/use-transactions';
import { useToast } from '@/hooks/use-toast';
import { payPost } from '@/components/pay/pay-client';
import { isManagerRole, can } from '@/lib/permissions';
import { opensFirst } from '@/lib/send-first';
import { PLAYBOOKS } from '@/lib/opportunities';
import { repairItems } from '@/lib/maintenance-routing';
import { dayOffItems, dayOffSendItems } from '@/lib/today-timeoff';
import { requestItems, noteItems, caseItems, opportunityItems, pulseItems, delayItems, newTimeItems, gapItems, strandedItems, type TodayItem, type TodayOp, type DelayWords } from '@/lib/today-items';
import { marksFor, isStartPage, type Claim, type Snooze, type DoneEntry, type DoneKind, type StartPage } from '@/lib/today-marks';
import { cleanArrange, type Arrange } from '@/lib/today-arrange';
import { isSolo } from '@/lib/today-solo';
import { attentionItems, followUpItems } from '@/lib/desk-attention';
import { suggestionItems } from '@/lib/suggestions';
import { seatsOf } from '@/lib/waiting-area';
import { linkOrigin } from '@/lib/app-origin';
import { atLocation, businessLocations } from '@/lib/business-locations';
import { useLocation } from '@/context/LocationContext';
import { shopItems } from '@/lib/today-shop';
import { noDepositItems } from '@/lib/no-deposit';
import { noDepositPost } from '@/lib/no-deposit-client';
import { moneyItems } from '@/lib/today-money';
import { academyItems } from '@/lib/today-academy';
import { releasedItems } from '@/lib/today-released';
import { dayShape, closeNightItem, closeDayOf, stillClockedIn } from '@/lib/day-shape';
import { houseWeek } from '@/lib/ahead-hours';
import { navShown } from '@/lib/nav';
import { openCheckOf } from '@/lib/money-needs';
import { ACTIVE_STAGES } from '@/lib/orders-view';
import { moduleEnabled } from '@/lib/modules';
import { busyOf, rushItem, rushOn } from '@/lib/today-rush';
import { todayIn, startOfDay as startOfDayIn, addDays as addDaysTo } from '@/lib/tenant-time';
import { useRush } from '@/components/today/useRush';
import { useLabelFlagOrders } from '@/components/orders/use-label-flags';
import { resolvePolicy } from '@/lib/booking-policies';
import { stageOf } from '@/lib/visit';
import { delaySettings } from '@/lib/delay';
import { tenantTimeZone } from '@/lib/tenant-time';
import { arrivalFields } from '@/lib/check-in';
import { arrivalCall } from '@/lib/arrival-client';
import { publicVisitCopy } from '@/lib/public-visit-copy';
import { logAuditClient } from '@/lib/audit-client';
import type { Run, Marks } from '@/components/today/TodayView';

const safeDate = (val: any): Date => { if (!val) return new Date(); if (val instanceof Date) return val; if (typeof val?.toDate === 'function') return val.toDate(); if (typeof val === 'string') return parseISO(val); return new Date(val); };

/** What a manager's Today reads besides visits: the team, rentals and tasks, notes for them, cases and opportunities. */
export function useWaiting(tenantId: string | undefined, staffId: string | null, isManager: boolean, seesAll = false, bookings = false, desk = false, shop = false,
  money: { on: boolean; owner: boolean; payroll: boolean; manager: boolean } = { on: false, owner: false, payroll: false, manager: false }, academy = false) {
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
  // Online bookings that never reached the calendar, for whoever sees the whole calendar.
  const { data: stranded } = useCollection<any>(useMemoFirebase(() => (bookings ? col('bookingRequests', where('status', '==', 'pending'), limit(50)) : null), [firestore, tenantId, bookings]));
  // The desk's follow-ups (what Needs attention listed): call-backs, open calls and visits from earlier days left open.
  // The same reads the Front desk makes, so they're shared rather than doubled. Anyone on the team may read them.
  const { data: callbacks } = useCollection<any>(useMemoFirebase(() => (desk ? col('callBackDrafts', where('status', '==', 'pending')) : null), [firestore, tenantId, desk]));
  const { data: calls } = useCollection<any>(useMemoFirebase(() => (desk ? col('calls', where('status', '==', 'open')) : null), [firestore, tenantId, desk]));
  const { data: closedOpen } = useCollection<any>(useMemoFirebase(() => (desk ? col('appointments', where('closedReason', '==', 'left_open')) : null), [firestore, tenantId, desk]));
  const leftOpen = useMemo(() => (closedOpen || []).filter((a: any) => a.status === 'expired' && !a.closeOutSettled), [closedOpen]);
  // The online shop (design board F): the Problems screen's own reads (components/orders/ProblemsApp), so they're shared
  // rather than doubled when both are open, for whoever works the shop's orders.
  const { data: shopOrders } = useCollection<any>(useMemoFirebase(() => (shop ? col('retailOrders', where('stage', 'in', ACTIVE_STAGES)) : null), [firestore, tenantId, shop]));
  const { data: refundOrders } = useCollection<any>(useMemoFirebase(() => (shop ? col('retailOrders', where('pendingRefundCents', '>', 0)) : null), [firestore, tenantId, shop]));
  const { data: tickets } = useCollection<any>(useMemoFirebase(() => (shop ? col('retailSupport', where('status', '==', 'open')) : null), [firestore, tenantId, shop]));
  const { data: claims } = useCollection<any>(useMemoFirebase(() => (shop ? col('retailClaims', where('status', '==', 'in_review')) : null), [firestore, tenantId, shop]));
  const { data: returns } = useCollection<any>(useMemoFirebase(() => (shop ? col('retailReturns', where('status', 'in', ['open', 'received'])) : null), [firestore, tenantId, shop]));
  const { data: holds } = useCollection<any>(useMemoFirebase(() => (shop ? col('retailReturns', where('holdsOpen', '>', 0)) : null), [firestore, tenantId, shop]));
  const flagged = useLabelFlagOrders(firestore as any, shop && tenantId ? tenantId : '');
  const shopData = useMemo(() => (shop ? { orders: shopOrders || [], flagged, refundOrders: refundOrders || [], tickets: tickets || [], claims: claims || [], returns: returns || [], holds: holds || [] } : null), [shop, shopOrders, flagged, refundOrders, tickets, claims, returns, holds]);
  // Money (design board F): the Money overview's own Needs you reads (components/money/MoneyOverview), for whoever sees
  // the business's numbers: checks paid but never closed; payroll waiting to be approved (whoever runs payroll); the
  // bank's lines to sort (the owner, who alone reads them); sales tax due (a manager, from api/money/sales-tax).
  const mOn = money.on; const mPay = mOn && money.payroll; const mOwner = mOn && money.owner; const mMgr = mOn && money.manager;
  // (Sales left open: a manager records them, in the desk's Needs attention, so they're a manager's card.)
  const { data: pendingChecks } = useCollection<any>(useMemoFirebase(() => (mMgr ? col('pendingCheckouts', where('status', 'in', ['partial', 'paid_waiting'])) : null), [firestore, tenantId, mMgr]));
  const { data: payDrafts } = useCollection<any>(useMemoFirebase(() => (mPay ? col('payrollDrafts', where('status', '==', 'pending'), limit(1)) : null), [firestore, tenantId, mPay]));
  const [bankWaiting, setBankWaiting] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!firestore || !tenantId || !mOwner) { setBankWaiting(null); return; } let live = true;
    // (Lines still pending at the bank can't be sorted yet, so they aren't counted: as the Money page counts them.)
    const c = collection(firestore, `tenants/${tenantId}/bankTransactions`);
    const count = () => Promise.all([getCountFromServer(query(c, where('status', '==', 'unmatched'))), getCountFromServer(query(c, where('status', '==', 'unmatched'), where('pending', '==', true))).catch(() => null)])
      .then(([all, wait]: any[]) => { if (live) setBankWaiting(Math.max(0, all.data().count - (wait ? wait.data().count : 0))); }).catch(() => {});
    void count(); const id = setInterval(count, 10 * 60000); return () => { live = false; clearInterval(id); };
  }, [firestore, tenantId, mOwner]);
  const [taxReminder, setTaxReminder] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!tenantId || !mMgr) { setTaxReminder(null); return; } let live = true;
    const load = () => payPost('/api/money/sales-tax', { tenantId, action: 'status' }).then((r: any) => { if (live) setTaxReminder(r?.ok && r.reminder ? String(r.reminder.text) : null); }).catch(() => {});
    void load(); const id = setInterval(load, 30 * 60000); return () => { live = false; clearInterval(id); };
  }, [tenantId, mMgr]);
  // (A check counts once its checkout is clearly left, so this is looked at again each minute.)
  const [mTick, setMTick] = React.useState(0);
  React.useEffect(() => { if (!mOn) return; const id = setInterval(() => setMTick((n) => n + 1), 60000); return () => clearInterval(id); }, [mOn]);
  const moneyData = useMemo(() => (mOn ? {
    bankWaiting, taxReminder,
    openChecks: (pendingChecks || []).map((pc: any) => { const c = openCheckOf(pc, Date.now()); return c ? { id: String(pc.id), ...c } : null; }).filter(Boolean) as { id: string; name: string; cents: number }[],
    payroll: payDrafts?.[0] ? { id: String(payDrafts[0].id), gross: Number(payDrafts[0].grossTotal) || 0, from: String(payDrafts[0].periodStart || ''), to: String(payDrafts[0].periodEnd || '') } : null,
  } : null), [mOn, bankWaiting, taxReminder, pendingChecks, payDrafts, mTick]); // eslint-disable-line react-hooks/exhaustive-deps
  // The Academy (design board F): the Academy home's own counts (api/academy/school 'today', kept five minutes on the
  // server), for a licensed school's owners, managers and instructors. Read every ten minutes while the page is in view.
  const [school, setSchool] = React.useState<{ school: any; sig: Record<string, string> } | null>(null);
  React.useEffect(() => {
    if (!tenantId || !academy) { setSchool(null); return; } let live = true; let last = 0;
    const load = () => { if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; last = Date.now();
      payPost('/api/academy/school', { tenantId, action: 'today' }).then((r: any) => { if (live) setSchool(r?.ok && r.mode === 'school' && r.school ? { school: r.school, sig: r.sig || {} } : null); }).catch(() => {}); };
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > 10 * 60000) load(); };
    load(); const id = setInterval(load, 10 * 60000); document.addEventListener('visibilitychange', back);
    return () => { live = false; clearInterval(id); document.removeEventListener('visibilitychange', back); };
  }, [tenantId, academy]);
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
  // Service credit for rebooked time waiting for the desk (api/released-credit), when the business approves each one:
  // for whoever sees every booking. Read by the server only.
  const [released, setReleased] = React.useState<any[]>([]); const [releasedTick, setReleasedTick] = React.useState(0);
  React.useEffect(() => {
    if (!tenantId || !seesAll) { setReleased([]); return; } let live = true;
    const load = () => payPost('/api/released-credit', { tenantId, action: 'waiting' }).then((r: any) => { if (live && r?.ok) setReleased(r.items || []); }).catch(() => {});
    void load(); const id = setInterval(load, 5 * 60000); return () => { live = false; clearInterval(id); };
  }, [tenantId, seesAll, releasedTick]);
  const reloadReleased = React.useCallback(() => setReleasedTick((n) => n + 1), []);
  // Open problems (design board O): one gone unanswered, or with no one to fix it, comes to a manager. (The same query
  // as Today's Maintenance part, so one listener serves both.)
  // A day off asked for (design board O): approved from Needs you, with the clients booked that day asked to choose.
  const { data: dayOffs } = useCollection<any>(useMemoFirebase(() => (m ? col('shiftRequests', where('status', '==', 'pending'), limit(50)) : null), [firestore, tenantId, m]));
  // (A day off approved from Today whose clients' choices haven't finished sending: it comes back to be sent again.)
  const { data: dayOffSends } = useCollection<any>(useMemoFirebase(() => (m ? col('shiftRequests', where('clientsSend.state', 'in', ['due', 'sending']), limit(20)) : null), [firestore, tenantId, m]));
  const { data: problems } = useCollection<any>(useMemoFirebase(() => (m ? col('tickets', where('status', 'in', ['open', 'in_progress']), limit(100)) : null), [firestore, tenantId, m]));
  // Your no-deposit list (board RX-02 R1): one who missed a visit since they were added comes to a manager to decide.
  const { data: noDeposit } = useCollection<any>(useMemoFirebase(() => (m ? col('clients', where('noDeposit.on', '==', true), limit(300)) : null), [firestore, tenantId, m]));
  return useMemo(() => ({ noDeposit, problems, dayOffs, dayOffSends, applications, invites, tasks, rentInvoices, leases, renters, pendingRent, cases, notes, opps, gaps, reloadGaps, released, reloadReleased, stranded, callbacks, calls, leftOpen, shopData, moneyData, school }), [noDeposit, applications, invites, tasks, rentInvoices, leases, renters, pendingRent, cases, notes, opps, gaps, reloadGaps, released, reloadReleased, stranded, callbacks, calls, leftOpen, shopData, moneyData, school, problems, dayOffs, dayOffSends]);
}

/** Who you are here, today's visits, and everything that waits on you, with the buttons' work. `via` names the page in
 *  the audit log when someone is checked in from it. */
export function useNeedsYou(via: 'today' | 'front desk' = 'today') {
  const { firestore, user } = useFirebase();
  const { selectedTenant, role: tenantRole, roleId, staffId, viaPortal, screen } = useTenant() as any;
  const inventory = useInventory() as any; const { staff, billInstances, billDefinitions, scheduleProfiles } = inventory;
  const { appointments } = useAppointmentWindow();
  const tenantId: string | undefined = selectedTenant?.id;
  const { toast } = useToast();
  const role = String(roleId || tenantRole || '');
  const isManager = tenantRole === 'owner' || isManagerRole(selectedTenant, role);
  // The whole calendar: a manager, or the front desk (Bookings: everyone's). They get everyone's visits and requests;
  // the team, rent and money stay with managers.
  const seesAll = isManager || can(selectedTenant, { role }, 'bookings.all');
  const solo = isManager && isSolo((staff || []) as any[]);
  const [now, setNow] = useState(() => Date.now());
  React.useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id); }, []);
  const [dayStart, dayEnd] = useToday();
  // A device signed in with a team PIN can't read the manager's lists or online bookings directly (the rules ask for a
  // full account), so those stay off there rather than showing a "couldn't load" notice.
  const fullAccount = !viaPortal;
  // A screen sign-in (a station or wall screen) isn't the team, so it doesn't read the desk's calls and call-backs.
  // The online shop's cards: for whoever works its orders (a manager, the front desk, someone given a packing role, or
  // whoever looks after stock), while the shop is on.
  const meStaff: any = useMemo(() => ((staff || []) as any[]).find((m) => m.id === staffId) || null, [staff, staffId]);
  const shopper = moduleEnabled(selectedTenant, 'retail') && !screen && (isManager || seesAll || !!meStaff?.fulfilmentRole || can(selectedTenant, { role }, 'inventory.manage'));
  // Money's cards: for whoever sees the business's numbers, signed in with a full account (the rules ask for one).
  const isOwnerHere = tenantRole === 'owner';
  const moneyOn = fullAccount && !screen && can(selectedTenant, { role, isOwner: isOwnerHere }, 'money.view');
  const moneyFlags = useMemo(() => ({ on: moneyOn, owner: moneyOn && isOwnerHere, payroll: moneyOn && (isManager || can(selectedTenant, { role, isOwner: isOwnerHere }, 'money.payroll')), manager: moneyOn && isManager }),
    [moneyOn, isOwnerHere, isManager, selectedTenant, role]);
  // The Academy's cards: a licensed school's owners, managers and instructors (who the Academy's own home is for).
  const academyOn = !screen && moduleEnabled(selectedTenant, 'academy') && (selectedTenant as any)?.academy?.mode === 'school' && (isManager || role.toLowerCase() === 'instructor');
  const waitingData = useWaiting(tenantId, staffId || null, isManager && fullAccount, isManager && !solo, seesAll && fullAccount, seesAll && !screen, shopper, moneyFlags, academyOn);

  // Where the day stands against the opening hours (design board H, lib/day-shape), and Close the night once it's near
  // its end or over, for a manager where the business closes its nights (/close), until it's closed.
  const zone = tenantTimeZone(selectedTenant);
  const week = useMemo(() => houseWeek((scheduleProfiles || []) as any[]), [scheduleProfiles]);
  const shape = useMemo(() => dayShape(week, zone, now), [week, zone, now]);
  // (Tonight's in its last hour and after close; before opening and on a closed day, the last night, until it's closed.)
  const closeDay = isManager && fullAccount && !screen && navShown(selectedTenant, '/close') ? closeDayOf(shape, now) : null;
  const [night, setNight] = useState<{ day: string; closed: boolean; left?: number; openTills?: number } | null>(null);
  React.useEffect(() => {
    if (!tenantId || !closeDay) { setNight(null); return; } let live = true;
    const load = () => payPost('/api/close', { tenantId, action: 'state', day: closeDay, lite: true }).then((r: any) => { if (live && r?.ok) setNight({ day: String(r.day || closeDay), closed: !!r.closed, left: Number(r.left) || 0, openTills: Number(r.openTills) || 0 }); }).catch(() => {});
    void load(); const id = setInterval(load, 5 * 60000); return () => { live = false; clearInterval(id); };
  }, [tenantId, closeDay]);

  // Rush mode (design board I, lib/today-rush): for the team at a business that serves food or drink at a counter or a
  // drive-thru, signed in with a full account. How busy it is is read each minute while the doors are open (and every
  // few seconds while rush mode is on), and a card offers rush mode when it's busy.
  const quick = fullAccount && !screen && rushOn(selectedTenant);
  const rush = useRush(tenantId, quick && ['unset', 'open', 'late'].includes(shape.phase), zone, now, via === 'today');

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

  // Telling a client their visit starts late: named and worded exactly as the server sends it (lib/delay delayMessage).
  const words: DelayWords = useMemo(() => ({
    providerFirst: (id?: string) => { const n = (staff || []).find((m: any) => m.id === id)?.name; return n ? String(n).split(' ')[0] : null; },
    choiceFromMin: delaySettings(selectedTenant).choiceFromMin, credit: Number((selectedTenant as any)?.bookingPolicies?.providerDelayCredit) || 0, timeZone: tenantTimeZone(selectedTenant),
    tenant: selectedTenant, canKeep: can(selectedTenant, { role, isOwner: isOwnerHere }, 'settings.manage'),   // (the server checks again)
    canEdit: opensFirst(selectedTenant, isManager),
  }), [staff, selectedTenant, role, isOwnerHere, isManager]);

  // The waiting area (lib/waiting-area): with its seats set, for someone who sees everyone's visits, today's visits (a
  // renter's too, their clients sit there as well) and the walk-in line, read only then. With more than one location, each
  // counts its own against the seats: the one picked in the app, and none until one is.
  const { selectedLocationId } = useLocation();
  const seats = useMemo(() => (seesAll ? seatsOf(selectedTenant) : null), [seesAll, selectedTenant]);
  const lineWalkIns: any[] | null = seats ? (inventory.walkIns || []) : null;
  const waiting = useMemo(() => {
    if (!seats) return null; const t0 = dayStart.getTime(); const t1 = dayEnd.getTime();
    const locs = (inventory.locations || []) as any[]; const several = businessLocations(locs).length > 1;
    if (several && !selectedLocationId) return null;
    const here = (r: any) => !several || atLocation(r, (staff || []) as any[], locs, selectedLocationId);
    return { seats, everyone: ((appointments || []) as any[]).filter((a) => { const t = safeDate(a.startTime).getTime(); return t >= t0 && t < t1 && here(a); }), walkIns: (lineWalkIns || []).filter(here) };
  }, [seats, appointments, lineWalkIns, dayStart, dayEnd, inventory.locations, selectedLocationId, staff]);

  // The grace time a late client has before it's a decision (Booking policies), and who rents (their visits are theirs).
  const grace = useMemo(() => Number(resolvePolicy(selectedTenant).late.graceMinutes.value) || 0, [selectedTenant]);
  const renterIds = useMemo(() => new Set<string>(((staff || []) as any[]).filter((m) => m.role === 'renter' || m.isRenter === true).map((m) => String(m.id))), [staff]);

  // What waits on you, from every part of the app, in the one format (lib/today-items).
  const rawItems = useMemo(() => {
    const w = waitingData; const nowD = new Date(now);
    const oppList = ((w.opps || []) as any[]).map((o) => ({ ...o, label: (PLAYBOOKS as any)[o.kind]?.label, reason: o.subject }));
    const list: TodayItem[] = [
      ...delayItems(visits.todays as any[], now, words),
      // A guest's yes to a later time that needs the team's OK (lib/new-time-server).
      // (Only for whoever can answer it: the visit's own provider where their role moves their own visits, or whoever may move any.)
      ...newTimeItems((visits.todays as any[]).filter((v: any) => can(selectedTenant, { role, isOwner: isOwnerHere }, 'bookings.manage') || (!!staffId && v.staffId === staffId && can(selectedTenant, { role, isOwner: isOwnerHere }, 'bookings.own'))), now),
      ...gapItems((w.gaps || []) as any[]),
      // What Needs attention on the Front desk listed: today's visits that need a decision, and the desk's follow-ups.
      ...(seesAll ? attentionItems(visits.todays as any[], now, { graceMinutes: grace, providerFirst: words.providerFirst, renters: renterIds }) : []),
      // Suggestions from what's happening (lib/suggestions): the right message ready on the visit, by role.
      ...suggestionItems(visits.todays as any[], now, { tenant: selectedTenant, timeZone: tenantTimeZone(selectedTenant), graceMinutes: grace, providerFirst: words.providerFirst, renters: renterIds, waiting,
        linkBase: typeof window !== 'undefined' ? linkOrigin(selectedTenant, window.location.origin) : '', canEdit: words.canEdit,
        mayTiming: can(selectedTenant, { role, isOwner: isOwnerHere }, 'messages.timing'),
        mayMove: (v: any) => can(selectedTenant, { role, isOwner: isOwnerHere }, 'bookings.manage') || (!!staffId && v.staffId === staffId && can(selectedTenant, { role, isOwner: isOwnerHere }, 'bookings.own')) }),
      ...closeNightItem(night, shape, zone, now),
      // A problem gone unanswered, or one no one is set up for (design board O, lib/maintenance-routing).
      ...(isManager && fullAccount ? repairItems((w.problems || []) as any[], now, zone) : []),
      // On your no-deposit list and missed a visit since (lib/no-deposit): keep them on it, or take them off.
      ...(isManager && fullAccount ? noDepositItems((w.noDeposit || []) as any[], (appointments || []) as any[]) : []),
      // Service credit for rebooked time waiting for the desk (lib/today-released), when the business approves each one.
      ...(seesAll ? releasedItems((w.released || []) as any[]) : []),
      ...(isManager && fullAccount ? dayOffItems((w.dayOffs || []) as any[], Object.fromEntries(((staff || []) as any[]).map((s) => [String(s.id), String(s.name || '')])), todayIn(zone, nowD)) : []),
      ...(isManager && fullAccount ? dayOffSendItems((w.dayOffSends || []) as any[], Object.fromEntries(((staff || []) as any[]).map((s) => [String(s.id), String(s.name || '')])), todayIn(zone, nowD), now) : []),
      ...(quick && !rush.mode ? rushItem(busyOf(rush.data), shape.dayOf || todayIn(zone, nowD)) : []),
      // Still clocked in half an hour after closing: a manager can clock them out from here (asked first).
      ...(isManager && fullAccount && !screen ? stillClockedIn((staff || []) as any[], shape, zone, now, staffId || null) : []),
      ...academyItems(w.school?.school, w.school?.sig),
      ...(w.moneyData ? moneyItems({ ...w.moneyData, billInstances: (billInstances || []) as any[], billDefinitions: (billDefinitions || []) as any[] }, nowD) : []),
      ...(w.shopData ? shopItems(w.shopData, now, { retailSettings: (selectedTenant as any)?.retailSettings, timeZone: tenantTimeZone(selectedTenant) }) : []),
      ...(seesAll ? followUpItems({ callbacks: (w.callbacks || []) as any[], calls: (w.calls || []) as any[], leftOpen: (w.leftOpen || []) as any[] }, now) : []),
      // Requests from the whole window (they can be weeks ahead), not only the week the page draws.
      ...(seesAll ? strandedItems((w.stranded || []) as any[], now) : []),
      ...(seesAll ? requestItems(((appointments || []) as any[]).filter((a) => a.isRenterBooking !== true && String(a.status || '').toLowerCase() === 'requested'), now) : []),
      ...noteItems((w.notes || []) as any[]),
      ...(isManager ? caseItems((w.cases || []) as any[]) : []),
      ...opportunityItems(oppList, staffId || null, isManager),
      ...(isManager ? pulseItems({ applications: w.applications as any[], invites: w.invites as any[], tasks: w.tasks as any[], rentInvoices: w.rentInvoices as any[], leases: w.leases as any[], renters: w.renters as any[], pendingRent: w.pendingRent as any[] }, nowD) : []),
    ];
    return list;
  }, [waitingData, now, visits.todays, words, seesAll, appointments, isManager, staffId, grace, renterIds, selectedTenant, billInstances, billDefinitions, night, shape, zone, staff, fullAccount, screen, quick, rush.mode, rush.data, role, isOwnerHere, waiting]);

  // Whose it is, Later and Done today (lib/today-marks), kept by the server and read every minute and after each change.
  const [marksData, setMarksData] = useState<{ claims: Claim[]; snoozes: Snooze[]; done: DoneEntry[]; me: string; seesAll: boolean; startPage: StartPage; arrange: Arrange | null } | null>(null);
  const loadMarks = React.useCallback(async () => {
    if (!tenantId) return; const r: any = await payPost('/api/today', { tenantId, action: 'list', since: dayStart.toISOString() });
    if (r?.ok) setMarksData({ claims: r.claims || [], snoozes: r.snoozes || [], done: r.done || [], me: String(r.me || ''), seesAll: !!r.seesAll, startPage: isStartPage(r.startPage) ? r.startPage : 'today', arrange: cleanArrange(r.arrange) });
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
  // Where you open when you sign in (design board L): saved for you, shown at once.
  const setStartPage = React.useCallback(async (page: StartPage) => {
    setMarksData((d) => (d ? { ...d, startPage: page } : d));
    const e = await markAct({ action: 'start', page });
    if (e) toast({ title: 'That didn’t save', description: e });
  }, [markAct, toast]);
  // How you arranged your Today page (design board I, lib/today-arrange): saved for you, shown at once.
  const setArrange = React.useCallback(async (arrange: Arrange | null) => {
    setMarksData((d) => (d ? { ...d, arrange } : d));
    const e = await markAct({ action: 'arrange', arrange });
    if (e) toast({ title: 'That didn’t save', description: e });
    return e;
  }, [markAct, toast]);
  // What waits on you, less what you’ve put off with Later.
  const items = useMemo(() => rawItems.filter((it) => !marks.hiddenIds.has(it.id)), [rawItems, marks.hiddenIds]);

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
    void logAuditClient(firestore, tenantId, { action: 'checkin.front_desk', targetType: 'appointment', targetId: id, summary: `${name} checked in from ${via === 'today' ? 'Today' : 'the front desk'}`, actor: { type: 'user', id: user?.uid || null, name: user?.displayName || 'Front desk', role: role || 'staff', via } } as any);
    const prov = String((staff || []).find((m: any) => m.id === apt.staffId)?.name || '').split(' ')[0];
    const said = `${first} is checked in${told?.told && prov ? `. ${prov} has been told` : ''}`;
    toast({ title: 'Checked in', description: `${said}.` });
    logDone('checked_in', name);
    return { ok: true, said };
  }, [appointments, firestore, tenantId, user, role, staff, toast, logDone, via]);
  const run: Run = React.useCallback(async (op: TodayOp) => {
    if (!tenantId) return { ok: false, error: 'Choose a business first.' };
    if (op.type === 'note-read') { if (firestore) updateDocumentNonBlocking(doc(firestore, `tenants/${tenantId}/notifications`, op.key), { read: true, readAt: new Date().toISOString() });
      logDone('done', rawItems.find((x) => x.id === `note_${op.key}`)?.title || 'a note'); return { ok: true }; }
    if (op.type === 'check-in') return checkIn(op.visitId);
    if (op.type === 'nodep-keep' || op.type === 'nodep-off') {
      const keep = op.type === 'nodep-keep'; const first = String(op.name || 'The client').split(/\s+/)[0];
      const r = await noDepositPost({ tenantId, clientId: op.clientId, action: keep ? 'keep' : 'remove' });
      if (!r?.ok) { if (!keep) toast({ title: 'That didn’t go through', description: r?.error || 'Try again from their profile.' }); return { ok: false, error: r?.error || 'That didn’t go through. Try again from their profile.' }; }
      logDone('done', keep ? `${op.name}, kept on the no-deposit list` : `${op.name}, off the no-deposit list`);
      return { ok: true, said: keep ? `${first} stays on the list` : undefined };
    }
    if (op.type === 'credit-approve' || op.type === 'credit-decline') {
      // Given now (with the client's email, when that message is on), worked out again from what's paid now; or not given
      // for those visits (api/released-credit).
      const give = op.type === 'credit-approve'; const first = String(op.name || 'The client').split(/\s+/)[0];
      const r: any = await payPost('/api/released-credit', { tenantId, action: give ? 'approve' : 'decline', recordId: op.recordId }).catch(() => null); waitingData.reloadReleased();
      if (!r?.ok) return { ok: false, error: String(r?.error || 'That didn’t go through. Try again.') };
      if (!give) return { ok: true, said: `No credit for ${first} this time` };
      const cents = Math.round(Number(r.cents) || 0);
      return cents > 0 ? { ok: true, said: `${first} has a $${(cents / 100).toFixed(2)} service credit` } : { ok: true, said: `Nothing was left to give ${first}: what booked the time was refunded or voided`, warn: true };
    }
    if (op.type === 'clock-out') {
      // The time clock's own route (api/timeclock/punch): a manager clocking someone else out, recorded as done by them.
      const r: any = await payPost('/api/timeclock/punch', { tenantId, action: 'clock_out', staffId: op.staffId });
      if (!r?.ok) return { ok: false, error: String(r?.error || 'That didn’t go through. Try again from the time clock.') };
      // (Clocking yourself out isn't news for Done today; someone else, by name, is.)
      if (op.staffId !== staffId) logDone('clocked_out', op.name); return { ok: true };
    }
    if (op.type === 'dayoff-approve' || op.type === 'dayoff-send') {
      // Approved (api/shifts/request), then anyone booked with them that day is sent their choices, as a callout does
      // (api/appointments/disruption): a new time, someone else at the same time, or cancel with no fee. A send that
      // didn't finish comes back to Needs you (lib/today-timeoff dayOffSendItems) and runs only this second half.
      const who = String(((staff || []) as any[]).find((s: any) => s.id === op.staffId)?.name || 'Their').split(/\s+/)[0];
      const again = op.type === 'dayoff-send';
      if (!again) {
        const r1: any = await payPost('/api/shifts/request', { tenantId, action: 'decide', requestId: op.requestId, approve: true, clientsHandled: true }).catch(() => null);
        if (!r1?.ok) return { ok: false, error: String(r1?.error || 'That didn’t go through. Try again from the requests page.') };
        logDone('day_off', who);
      }
      const head = again ? '' : 'Approved. '; const later = 'It comes back to Needs you to send again in a few minutes, and anyone who already has their choices isn’t texted twice.';
      const from = startOfDayIn(op.date, zone).toISOString(); const to = new Date(startOfDayIn(addDaysTo(op.date, 1), zone).getTime() - 1000).toISOString();
      // (A day off, not a callout: one record for this request, visits still to come only, nobody already here, and
      // sending again never texts anyone twice.)
      const pre: any = await payPost('/api/appointments/disruption', { tenantId, action: 'preview', kind: 'callout', staffId: op.staffId, from, to, dayOffRequestId: op.requestId }).catch(() => null);
      if (!pre?.ok) return { ok: again ? false : true, ...(again ? { error: 'Who’s booked that day couldn’t be checked. Try again.' } : { said: `${head}Who’s booked that day couldn’t be checked yet. ${later}`, warn: true }) };
      const booked = Array.isArray(pre.affected) ? pre.affected.length : 0;
      if (!booked) return { ok: true, said: `${head}No one is booked with ${who} that day.` };
      const sent: any = await payPost('/api/appointments/disruption', { tenantId, action: 'notify', kind: 'callout', staffId: op.staffId, from, to, reason: 'other', dayOffRequestId: op.requestId }).catch(() => null);
      if (!sent?.ok) return again ? { ok: false, error: sent?.code === 'sending' ? String(sent.error) : 'Sending their choices didn’t finish. Try again; anyone who already has them isn’t texted twice.' } : { ok: true, said: `Approved, but sending the ${booked === 1 ? 'client' : `${booked} clients`} booked that day their choices didn’t finish. ${later}`, warn: true };
      const told = (Array.isArray(sent.affected) ? sent.affected : []).filter((e: any) => e?.notifiedAt).length;
      return { ok: true, said: told === booked ? `${head}${told === 1 ? 'The client' : `All ${told} clients`} booked that day ${told === 1 ? 'has' : 'have'} their choices.` : `${head}${told} of ${booked} clients have their choices; the rest have no phone or email, so they’re on the call list.`, warn: told !== booked };
    }
    if (op.type === 'new-time-confirm' || op.type === 'new-time-decline') {
      // A guest's yes to a later time (api/appointments/new-time): moved now, or they're asked for a new time, no fee.
      const r: any = await payPost('/api/appointments/new-time', { tenantId, appointmentId: op.visitId, decision: op.type === 'new-time-confirm' ? 'confirm' : 'decline' }).catch(() => null);
      if (!r?.ok) { toast({ title: 'That didn’t go through', description: String(r?.error || 'Try again from the visit.') }); return { ok: false, error: String(r?.error || 'That didn’t go through.') }; }
      return { ok: true };
    }
    if (op.type === 'quick-send') {
      // A suggestion's message, from its card (api/visits/quick-message): the saved wording, or the words changed on the card.
      const r: any = await payPost('/api/visits/quick-message', { tenantId, appointmentId: op.visitId, kind: op.kind, ...(typeof op.text === 'string' ? { text: op.text } : {}) }).catch(() => null);
      if (!r?.ok) return { ok: false, error: String(r?.reason || r?.error || 'That didn’t send. Try again from the visit.') };
      logDone('told', String(((appointments || []) as any[]).find((a: any) => a.id === op.visitId)?.clientName || 'the client').trim());
      return { ok: true, said: String(r.said || 'Sent.'), warn: r.smsHeld === true };
    }
    if (op.type === 'gap-leave') {
      const r: any = await payPost('/api/tidy', { tenantId, action: 'decide', openingId: op.openingId, choice: 'leave' }); waitingData.reloadGaps();
      if (!r?.ok) { toast({ title: 'That didn’t go through', description: r?.error || 'Try again from Tidy my day.' }); return { ok: false, error: r?.error }; }
      logDone('left_free', op.what); return { ok: true };
    }
    const skip = op.type === 'delay-skip';
    const r: any = await payPost('/api/appointments/delay-tell', { tenantId, appointmentId: op.visitId, ...(skip ? { skip: true } : { expectedStartAt: op.expectedStartAt, ...(op.type === 'delay-tell' && typeof op.text === 'string' ? { text: op.text, keep: op.keep === true } : {}) }) });
    if (!r?.ok) { if (skip) toast({ title: 'That didn’t go through', description: r?.error || 'Try again from the calendar.' }); return { ok: false, error: r?.error || 'That didn’t send. Try again.' }; }
    const who = String(((appointments || []) as any[]).find((a: any) => a.id === op.visitId)?.clientName || 'the client').trim();
    if (skip) { logDone('not_told', who); return { ok: true }; }
    if (r.via !== 'none') logDone('told', who);
    // Nothing went (no phone or email, or both failed): said in amber, and the visit stays not told.
    const said = r.via === 'none' ? 'It couldn’t be sent by text or email. Call them instead.' : `Sent by ${r.via === 'sms' ? 'text' : r.via === 'both' ? 'text and email' : 'email'}${r.kept === true ? '. Your wording is kept for next time' : ''}`;
    if (r.kept === false && r.keptWhy) toast({ title: 'Not kept for next time', description: String(r.keptWhy) });
    toast({ title: r.via === 'none' ? 'Not sent' : 'Sent', description: r.via === 'none' ? said : `${said}.` });
    return { ok: true, said, warn: r.via === 'none' };
  }, [tenantId, firestore, checkIn, toast, logDone, rawItems, appointments, waitingData, staffId, staff, zone]);

  return { rush: quick ? rush : null, shape, week, zone, tenantId, role, isManager, seesAll, solo, now, dayStart, dayEnd, staffId: (staffId || null) as string | null, visits, words, waitingData, rawItems, items, marks, marksData, marksCtx, justMe, setJustMe, bringBack, run, startPage: (marksData?.startPage || null) as StartPage | null, setStartPage, arrange: (marksData?.arrange || null) as Arrange | null, arrangeLoaded: !!marksData, setArrange };
}
