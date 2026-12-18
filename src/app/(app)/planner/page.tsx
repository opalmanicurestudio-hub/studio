'use client';

import { hourlyRate } from '@/lib/product-cost';
import { ProviderLateFirst, lateOpensFirst, postProviderLate, type LateAsk } from '@/components/ops/ProviderLateFirst';
import { CancelFirst, toldBy } from '@/components/messages/CancelFirst';
import { useTransactionsInRange } from '@/hooks/use-transactions';
import { useAppointmentsInRange, useAppointmentById } from '@/hooks/use-appointments';
import { shownFor, readPlace, placeDay, keepSpot, PLACE_KEY, type PlannerPlace, type Spot } from '@/lib/planner-place';
import { partyKeyOf, togetherWith, joinGroupFor, type JoinGroup } from '@/lib/visit-together';
import { dayAvs, bookedPriceOf, isRenterVisit, visitEconomics, signed } from '@/lib/visit-economics';
import { logAuditClient } from '@/lib/audit-client';
import { slotOf, changedMeanwhile, whatsInTheWay, HOLD_MS } from '@/lib/planner-drag';
import { useClient, useClientsByIds } from '@/hooks/use-clients';
import { writePartHandoff } from '@/lib/part-handoff';
import { startBlocker } from '@/lib/visit-requests';
import { StaffBookSheet } from '@/components/pos/desk/StaffBookSheet';
import { FindATime } from '@/components/planner/FindATime';
import { FamilySheet, type FamilyStart } from '@/components/planner/FamilySheet';
import { readBudgets, ymdIn } from '@/lib/life';
import { tenantTimeZone } from '@/lib/tenant-time';
import { FamilyPlanSheet } from '@/components/planner/FamilyPlanCard';
import { MonthView, WeekView } from '@/components/planner/RangeViews';
import { PlannerHeader } from '@/components/planner/PlannerHeader';
import { handoffEntry } from '@/lib/handoff-log';
import { NowFirst } from '@/components/planner/NowFirst';
import { AgendaView } from '@/components/planner/AgendaView';
import { VisitPanel } from '@/components/planner/VisitPanel';
import { SettingsStyle } from '@/components/settings/settings-style';
import { AppHeader } from '@/components/shared/AppHeader';
import { Button } from '@/components/ui/button';
import { PlusCircle, ChevronLeft, ChevronRight, Loader, Clock, BarChart, Calendar as CalendarIcon, User, Building, QrCode, Sparkles, CreditCard, AlertTriangle, Square, Undo2, ArrowRight, Hourglass, Armchair } from 'lucide-react';
import { type Appointment, type Event, type Staff, type Resource, type Membership, type AppointmentCheckoutState, Service, type Client, type Package, type Redemption, type CustomFormula } from '@/lib/data';
import { format, addDays, subDays, startOfWeek, endOfDay, differenceInDays, isPast, isToday, startOfDay, isSameDay, subWeeks, addWeeks, eachDayOfInterval, parseISO, addMinutes, addMonths, subMonths, subMinutes } from 'date-fns';
import { query, where, collection, doc, getDoc, writeBatch, increment, arrayUnion, deleteField } from 'firebase/firestore';
import React, { useState, useMemo, useEffect, useCallback, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { cn, safeNumber } from '@/lib/utils';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { EditAppointmentDialog } from '@/components/planner/EditAppointmentDialog';
import { Badge } from '@/components/ui/badge';
import { AddEventDialog, EditEventDialog, type EventPreset } from '@/components/planner/EventsDialog';
import { saveNewEvents, laterInSeries, laterUpdates, writeUpdates, deleteEvents } from '@/lib/event-series';
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { useFirebase, useCollection, useMemoFirebase, deleteDocumentNonBlocking, setDocumentNonBlocking, updateDocumentNonBlocking, useUser } from '@/firebase';
import { useIsMobile } from '@/hooks/use-mobile';
import { arrivalFields } from '@/lib/check-in';
import { arrivalCall } from '@/lib/arrival-client';
import { unconfirmedOn } from '@/lib/confirm-ask';
import { weekNumbers, billsLine, dayTotals } from '@/lib/week-numbers';
import { WeekToCover, type CoverView } from '@/components/planner/WeekToCover';
import { goalForDate } from '@/lib/daily-goal';
import { ThisWeekSheet } from '@/components/planner/ThisWeekSheet';
import { dayInfo } from '@/components/planner/PlannerHeader';
import { UnconfirmedSheet } from '@/components/planner/UnconfirmedSheet';
import { TidySheet } from '@/components/tidy/TidySheet';
import { PhoneHeader, NeedsYouLine, PhoneBottomBar, MoreSheet, PhoneBell } from '@/components/planner/PhonePlanner';
import { DayList } from '@/components/planner/DayList';
import { DayTimeline } from '@/components/planner/DayTimeline';
import { WeeklyKpiSheet } from '@/components/planner/WeeklyKpiSheet';
import { WaitlistSheet } from '@/components/planner/WaitlistSheet';
import { AppointmentDetailsSheet } from '@/components/planner/AppointmentDetailsSheet';
import { useSkipStaleLayers } from '@/hooks/use-back-layers';
import { OverrideCancellationDialog } from '@/components/planner/OverrideCancellationDialog';
import { CancelAppointmentDialog } from '@/components/planner/CancelAppointmentDialog';
import { TechnicianReviewDialog } from '@/components/planner/TechnicianReviewDialog';
import { ScanCheckInDialog } from '@/components/planner/ScanCheckInDialog';
import { printAppointmentTicket } from '@/lib/appointment-ticket';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { useTenant } from '@/context/TenantContext';
import { useInventory } from '@/context/InventoryContext';
import { nanoid } from 'nanoid';
import { type Transaction, type BillDefinition } from '@/lib/financial-data';
import { DebugErrorBoundary } from '@/components/shared/DebugErrorBoundary';
import { ProHead, ProPanel } from '@/components/planner/ProInsights';
import { useTurnStanding } from '@/components/turns/useTurnStanding';
import { rulesOf as turnRulesOf } from '@/lib/turns';
import { moduleEnabled as proModuleOn } from '@/lib/modules';
import { isSoloTeam as proSolo } from '@/lib/solo';
import { CalendarPlus as ProBook, Search as ProFind, ListOrdered as ProTurns, Hourglass as ProWait, Eye as ProJust, Clock3 as ProOpening } from 'lucide-react';
import { approveBooking, denyBooking, raiseIssue, resolveIssue, isAwaitingApproval, isDeadAppointment, type IssueOutcome } from '@/lib/booking-approval';
import { findCoverageOptions } from '@/lib/appointment-coverage';
import { ResolveIssueSheet } from '@/components/planner/ResolveIssueSheet';
import { resolveAuthority } from '@/lib/appointment-authority';
import { ReportIssueDialog } from '@/components/planner/ReportIssueDialog';
import { DayPulse } from '@/components/planner/DayPulse';
import { computeServiceProfitability } from '@/lib/service-cost';
import { useProfitabilityVisibility } from '@/hooks/useProfitabilityVisibility';
import { providersOf } from '@/lib/visit-watch';
import { AlertCircle, XCircle } from 'lucide-react';
import { LeftOpen, useLeftOpen } from '@/components/ops/LeftOpen';
import { publicVisitCopy } from '@/lib/public-visit-copy';
import { pageAccent } from '@/lib/studio-page';
import { onTeam } from '@/lib/team-member';
import { reservationHolds } from '@/lib/space-clash';

const safeDate = (val: any): Date => {
    if (!val) return new Date();
    if (val instanceof Date) return val;
    if (typeof val === 'string') {
        try { return parseISO(val); } catch { return new Date(val); }
    }
    if (typeof val === 'object' && 'seconds' in val) return new Date(val.seconds * 1000);
    return new Date(val);
};

const sanitizeForFirestore = (obj: any): any => {
    if (obj === null || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
    return Object.fromEntries(
        Object.entries(obj)
            .filter(([_, v]) => v !== undefined)
            .map(([k, v]) => [k, sanitizeForFirestore(v)])
    );
};

// v16 — SELF-DIAGNOSIS for React error #130 ("element type is invalid…
// got: undefined"). That error means one of the components imported above
// is undefined at runtime — a named-vs-default export mismatch in its
// file. Instead of guessing which of ~15 imports it is, this checks them
// all and prints the guilty name(s) on screen. Zero cost when all is well.
const IMPORT_CHECK: Record<string, any> = {
  AppHeader, Button, Badge, Label, Separator, ScrollArea, ScrollBar,
  RadioGroup, RadioGroupItem, Tooltip, TooltipProvider, TooltipTrigger, TooltipContent, EditAppointmentDialog, AddEventDialog, DayTimeline,
  WeeklyKpiSheet, WaitlistSheet, AppointmentDetailsSheet, OverrideCancellationDialog, CancelAppointmentDialog,
  TechnicianReviewDialog, DebugErrorBoundary,
};
const UNDEFINED_IMPORTS = Object.entries(IMPORT_CHECK)
  .filter(([, v]) => v === undefined)
  .map(([k]) => k);

function PlannerPageContent() {
  const searchParams = useSearchParams();
  const viewParam = searchParams.get('view');

  const isMobile = useIsMobile();
  useSkipStaleLayers();   // coming back from a page opened inside a visit steps over the visit's old history entries
  // Wide enough to keep a visit open beside the board instead of covering it.
  const [wideScreen, setWideScreen] = useState(false);
  useEffect(() => { const m = window.matchMedia('(min-width: 1180px)'); const f = () => setWideScreen(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  // Your place on the planner, kept for this browser tab: coming back from the desk, a client's page or anywhere else
  // opens the same day, the same person and the same spot, not today at the top (only within a few hours, so tomorrow
  // still opens on tomorrow's today).
  const { user: currentUser } = useUser();
  const { selectedTenant, role, isLoading: isTenantLoading, can, staffId: myId } = useTenant();
  const placeKey = `${PLACE_KEY}_${currentUser?.uid || 'me'}`;
  const [place] = useState<PlannerPlace | null>(() => { try { return readPlace(sessionStorage.getItem(placeKey)); } catch { return null; } });
  const [currentDate, setCurrentDate] = useState<Date>(() => placeDay(place) || new Date());
  // Where you were on each day you've looked at, in minutes from midnight (so it survives the day's first hour moving
  // and a density change).
  const spots = useRef<Record<string, Spot>>(place?.spots || {});
  const { firestore } = useFirebase();
  const tenantId = selectedTenant?.id;
  const router = useRouter();

  const {
      inventory, services, staff: allStaff, events: eventsFromInventory,
      walkIns, billDefinitions, billInstances, memberships, packages, isLoading: ctxLoading
  } = useInventory();
  // The shared working window plus the month on screen (when it's further back): never the whole history.
  const apMonthKey = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getTime();
  const [apFrom, apTo] = useMemo(() => { const m = new Date(apMonthKey); return [new Date(m.getTime() - 7 * 864e5), new Date(new Date(m.getFullYear(), m.getMonth() + 1, 1).getTime() + 14 * 864e5)]; }, [apMonthKey]);
  const { appointments: rangeAppointments, isLoading: apptLoading } = useAppointmentsInRange(apFrom, apTo, { withWindow: true });
  // A visit opened by link (?visit= / ?rebook=) from outside both is read on its own.
  const linkedId = searchParams?.get('visit') || searchParams?.get('rebook_apt_id') || null;
  const { appointment: linkedAppointment } = useAppointmentById(linkedId && !rangeAppointments.some((a: any) => a.id === linkedId) ? linkedId : null);
  const appointments: Appointment[] = useMemo(() => (linkedAppointment && !rangeAppointments.some((a: any) => a.id === linkedAppointment.id) ? [...rangeAppointments, linkedAppointment] : rangeAppointments), [rangeAppointments, linkedAppointment]);
  // The clients on the calendar this month (and whoever is open or waiting), read by id — not every client.
  const plannerClientIds = useMemo(() => { const lo = apFrom.getTime(), hi = apTo.getTime(); const out: string[] = [];
    for (const a of appointments as any[]) { const t = a.startTime instanceof Date ? a.startTime.getTime() : 0; if (a.clientId && t >= lo && t < hi) out.push(String(a.clientId)); }
    for (const w of (walkIns || []) as any[]) if (w?.clientId) out.push(String(w.clientId));
    return out; }, [appointments, walkIns, apFrom, apTo]);
  const { clients: plannerClients } = useClientsByIds(plannerClientIds);
  const [extraClientId, setExtraClientId] = useState<string | null>(null);
  const { client: extraClient } = useClient(extraClientId && !plannerClients.some((c: any) => c.id === extraClientId) ? extraClientId : null);
  const clients = useMemo(() => (extraClient ? [...plannerClients, extraClient] : plannerClients), [plannerClients, extraClient]);
  const apptsSeen = useRef(false); if (!apptLoading) apptsSeen.current = true;
  const isLoading = ctxLoading || (apptLoading && !apptsSeen.current);   // first load only; moving between months stays quiet

  const [showCancelled, setShowCancelled] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [issueFor, setIssueFor] = useState<any | null>(null);
  const [issueBusy, setIssueBusy] = useState(false);
  const [resolveFor, setResolveFor] = useState<any | null>(null);
  const [resolveBusy, setResolveBusy] = useState(false);
  const [awaitingCursor, setAwaitingCursor] = useState(0);
  const [tmhr, setTmhr] = useState(0);
  useEffect(() => { setTmhr(hourlyRate(selectedTenant)); }, [selectedTenant]);

  const events = eventsFromInventory || [];

  const studioEventsQ = useMemoFirebase(
    () => !firestore || !tenantId ? null :
      query(collection(firestore, `tenants/${tenantId}/studioEvents`),
        where('status', 'in', ['draft', 'upcoming', 'active', 'completed'])
      ),
    [firestore, tenantId]
  );
  const { data: studioEventsRaw } = useCollection<any>(studioEventsQ);

  const studioEventsToday = useMemo(() => {
    if (!studioEventsRaw) return [];
    return studioEventsRaw.filter(e => {
      const d = e.date ? safeDate(e.date) : e.startTime ? safeDate(e.startTime) : null;
      return d && isSameDay(d, currentDate);
    });
  }, [studioEventsRaw, currentDate]);

  // Tours booked through the public Rentals page land as boothApplications
  // (kind:'tour'). Any with a concrete tourStartIso show on the Studio lane so
  // a solo owner sees tours beside appointments. Declined/cancelled are hidden.
  const tourAppsQ = useMemoFirebase(
    () => !firestore || !tenantId ? null :
      query(collection(firestore, `tenants/${tenantId}/boothApplications`), where('kind', '==', 'tour')),
    [firestore, tenantId]
  );
  const { data: tourAppsRaw } = useCollection<any>(tourAppsQ);

  // School tours (booked on the school website) share the same tour records
  // and schedule as booth tours; they're shown here the same way.
  const schoolToursQ = useMemoFirebase(
    () => !firestore || !tenantId ? null :
      query(collection(firestore, `tenants/${tenantId}/tours`), where('purpose', '==', 'school')),
    [firestore, tenantId]
  );
  const { data: schoolToursRaw } = useCollection<any>(schoolToursQ);
  const toursToday = useMemo(() => {
    const school = (schoolToursRaw || []).filter((t: any) => ['requested', 'confirmed'].includes(String(t.status || '')) && t.date && t.time).map((t: any) => {
      const startIso = `${t.date}T${t.time}:00`; const s0 = safeDate(startIso);
      return { id: `school-${t.id}`, name: t.name, tourStartIso: startIso, tourEndIso: s0 && !isNaN(s0.getTime()) ? addMinutes(s0, t.durationMins || 30).toISOString() : undefined, status: t.status, phone: t.phone, email: t.email, boothName: 'School tour' };
    }).filter((t: any) => { const d = safeDate(t.tourStartIso); return d && !isNaN(d.getTime()) && isSameDay(d, currentDate); });
    if (!tourAppsRaw) return school;
    return [...school, ...tourAppsRaw.filter((t: any) => {
      if (!t || !t.tourStartIso) return false;
      // Hide every resolved state — 'closed' is what the "Resolve" button sets,
      // so without it a handled tour lingered on the planner all day.
      if (['declined', 'cancelled', 'closed', 'completed', 'archived', 'no_show', 'done', 'converted'].includes(String(t.status || ''))) return false;
      const d = safeDate(t.tourStartIso);
      return d && !isNaN(d.getTime()) && isSameDay(d, currentDate);
    })];
  }, [tourAppsRaw, schoolToursRaw, currentDate]);

  // Accepted interview slots from the hiring funnel render as calendar items
  // here at the DISPLAY layer only — interviews never touch the appointments
  // collection, so revenue and utilization stats stay clean.
  const interviewsQ = useMemoFirebase(
    () => !firestore || !tenantId ? null :
      query(collection(firestore, `tenants/${tenantId}/interviewInvites`), where('status', '==', 'accepted')),
    [firestore, tenantId]
  );
  const { data: interviewsRaw } = useCollection<any>(interviewsQ);

  const interviewsToday = useMemo(() => {
    if (!interviewsRaw) return [];
    return interviewsRaw.filter((iv: any) => {
      if (!iv || !iv.chosenSlot) return false;
      const d = safeDate(iv.chosenSlot);
      return d && !isNaN(d.getTime()) && isSameDay(d, currentDate);
    });
  }, [interviewsRaw, currentDate]);

  // Rent joins the planner the same way interviews did — display-layer only.
  // Invoices and leases never touch the appointments collection; blocks
  // derive live, so paying or renewing clears the planner by itself.
  const rentInvoicesQ = useMemoFirebase(
    () => !firestore || !tenantId ? null :
      query(collection(firestore, `tenants/${tenantId}/rentInvoices`), where('status', 'in', ['due', 'late'])),
    [firestore, tenantId]
  );
  const { data: rentInvoicesRaw } = useCollection<any>(rentInvoicesQ);

  // Blocked time — written by renters from their portal and by staff from
  // theirs. The booking engine has always refused to book over these; the
  // planner never DREW them, so a blocked hour looked open here and the owner
  // learned otherwise only when a booking was refused.
  const staffBlocksQ = useMemoFirebase(
    () => (firestore && tenantId ? collection(firestore, `tenants/${tenantId}/staffBlocks`) : null),
    [firestore, tenantId],
  );
  const { data: staffBlocksRaw } = useCollection<any>(staffBlocksQ);
  const plannerLeasesQ = useMemoFirebase(
    () => !firestore || !tenantId ? null : collection(firestore, `tenants/${tenantId}/leases`),
    [firestore, tenantId]
  );
  const { data: plannerLeasesRaw } = useCollection<any>(plannerLeasesQ);

  // Rentable spaces as their own planner lane. Until now every tour and every
  // day rental piled into the single Studio column — fine on a quiet day, and
  // unreadable on exactly the busy day you most need to read it.
  const { data: boothsData } = useCollection<any>(useMemoFirebase(
    () => !firestore || !tenantId ? null : collection(firestore, `tenants/${tenantId}/booths`),
    [firestore, tenantId]
  ));
  const plannerRentersQ = useMemoFirebase(
    () => !firestore || !tenantId ? null : collection(firestore, `tenants/${tenantId}/renters`),
    [firestore, tenantId]
  );
  const { data: plannerRentersRaw } = useCollection<any>(plannerRentersQ);

  const rentItemsToday = useMemo(() => {
    const leaseById = new Map(((plannerLeasesRaw || []) as any[]).map((l: any) => [l.id, l]));
    const renterById = new Map(((plannerRentersRaw || []) as any[]).map((r: any) => [r.id, r]));
    const nameFor = (inv: any): string => {
      const lease = inv.leaseId ? leaseById.get(inv.leaseId) : null;
      const r = lease?.renterId ? renterById.get(lease.renterId) : null;
      const nm = r ? `${r.firstName || ''} ${r.lastName || ''}`.trim() : '';
      return nm || inv.renterName || 'Renter';
    };
    const pad = (n: number) => String(n).padStart(2, '0');
    const curIso = `${currentDate.getFullYear()}-${pad(currentDate.getMonth() + 1)}-${pad(currentDate.getDate())}`;
    const n = new Date();
    const todayIso = `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`;
    const out: any[] = [];
    for (const inv of ((rentInvoicesRaw || []) as any[])) {
      const due = String(inv.dueDate || '').slice(0, 10);
      const total = ((Number(inv.amountCents) || 0) + (Number(inv.lateFeeCents) || 0)) / 100;
      if (inv.status === 'due' && due === curIso) {
        out.push({ kind: 'due', id: inv.id, name: nameFor(inv), total, due });
      } else if (inv.status === 'late' && curIso === todayIso) {
        // Late rent isn't tied to a calendar day — it sits on TODAY's plan
        // until it's collected or waived.
        out.push({ kind: 'late', id: inv.id, name: nameFor(inv), total, due });
      }
    }
    for (const l of ((plannerLeasesRaw || []) as any[])) {
      if (l.status !== 'active' || !l.endDate) continue;
      if (String(l.endDate).slice(0, 10) !== curIso) continue;
      const r = l.renterId ? renterById.get(l.renterId) : null;
      const nm = (r ? `${r.firstName || ''} ${r.lastName || ''}`.trim() : '') || 'Renter';
      out.push({ kind: 'lease_end', id: l.id, name: nm, autoRenew: !!l.autoRenew, due: String(l.endDate).slice(0, 10) });
    }
    return out;
  }, [rentInvoicesRaw, plannerLeasesRaw, plannerRentersRaw, currentDate]);

  // Paid day/hourly reservations (from the reserve API, via Stripe) land here so
  // the Studio lane is one unified calendar — appointments, tours, and rentals.
  const reservationsQ = useMemoFirebase(
    () => !firestore || !tenantId ? null :
      query(collection(firestore, `tenants/${tenantId}/boothReservations`), where('status', 'in', ['confirmed', 'checked_in'])),
    [firestore, tenantId]
  );
  const { data: reservationsRaw } = useCollection<any>(reservationsQ);


  const reservationsToday = useMemo(() => {
    if (!reservationsRaw) return [];
    const cd = currentDate;
    const curIso = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
    // Status matters, and until now it was ignored entirely: a CANCELLED
    // reservation kept rendering as a live booking, so the planner showed a
    // space as taken that anyone was free to sell.
    //
    // pending_payment is the interesting one. It is a real claim — someone is
    // mid-checkout on the public page — but only while its hold lasts (lib/space-clash, the one rule the booking routes
    // use, which also keeps a cancellation not yet settled). Inside
    // that window it belongs on the calendar so nobody sells over it; past it
    // the hold is dead and showing it would block a space for nothing.
    const now = Date.now();
    return (reservationsRaw as any[]).filter(r => {
      if (!r || !r.startDate) return false;
      if (!(r.startDate <= curIso && (r.endDate || r.startDate) >= curIso)) return false;
      return reservationHolds(r, now);
    });
  }, [reservationsRaw, currentDate]);

  // ── MAINTENANCE ON THE PLANNER ──────────────────────────────────────
  // Two live feeds keep every planner honest about spaces nobody can use:
  // open blocking tickets (urgent/high, unresolved → the station is out of
  // service until fixed) and preventive-maintenance plans (nextRunAt = the
  // day the work happens — visible when browsing ahead, not just today).
  // They render as blocked time on the Studio lane, on the matching
  // resource column, and as secondary blocks on every staff column, so
  // the whole team sees it before anyone books into a dead space.
  const openTicketsQ = useMemoFirebase(
    () => !firestore || !tenantId ? null :
      query(collection(firestore, `tenants/${tenantId}/tickets`), where('status', 'in', ['open', 'in_progress'])),
    [firestore, tenantId]
  );
  const { data: openTicketsRaw } = useCollection<any>(openTicketsQ);
  const maintPlansQ = useMemoFirebase(
    () => !firestore || !tenantId ? null : collection(firestore, `tenants/${tenantId}/maintenancePlans`),
    [firestore, tenantId]
  );
  const { data: maintPlansRaw } = useCollection<any>(maintPlansQ);

  const maintenanceToday = useMemo(() => {
    const items: any[] = [];
    const cd = currentDate;
    const curIso = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
    // Blocking tickets: the space is down from the day it was reported
    // until someone marks it resolved.
    (openTicketsRaw || []).forEach((t: any) => {
      if (!['urgent', 'high'].includes(String(t.priority || ''))) return;
      const created = String(t.createdAt || '').slice(0, 10);
      if (created && created > curIso) return; // not reported yet on this day
      items.push({
        kind: 'ticket', id: t.id,
        title: `Out of service — ${t.boothName || t.resourceName || t.title}`,
        detail: `${t.title}${t.assigneeName ? ` · ${t.assigneeName} on it` : ' · unassigned'}`,
        resourceId: t.resourceId || null, status: t.status,
      });
    });
    // Scheduled preventive runs: pinned to the exact day the ticket opens.
    (maintPlansRaw || []).forEach((p: any) => {
      if (p.active === false) return;
      if (String(p.nextRunAt || '') !== curIso) return;
      items.push({
        kind: 'plan', id: p.id,
        title: `Scheduled maintenance — ${p.boothName || p.resourceName || p.title}`,
        detail: `${p.title}${p.assigneeName ? ` · ${p.assigneeName}` : ''} · repeats every ${p.everyDays} days`,
        resourceId: p.resourceId || null, status: 'scheduled',
      });
    });
    return items;
  }, [openTicketsRaw, maintPlansRaw, currentDate]);

  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isTechnicianReviewOpen, setIsTechnicianReviewOpen] = useState(false);
  const [isAddAppointmentOpen, setIsAddAppointmentOpen] = useState(false);
  // "Book here" on a gap → the booking dialog opens on that provider and time.
  const [bookPreset, setBookPreset] = useState<{ date: Date; time: string; staffId?: string; serviceId?: string; addOnIds?: string[]; joinGroup?: JoinGroup | null } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [familyOpen, setFamilyOpen] = useState(false);
  const [familyStart, setFamilyStart] = useState<FamilyStart | null>(null);
  const openFamily = (start: FamilyStart | null = null) => { setFamilyStart(start); setFamilyOpen(true); };
  const [familyPlan, setFamilyPlan] = useState<any>(null);
  // Tidy a day (Tidy my day lives here now, design boards L and M): from More, or /planner?tidy=<provider, or me>&date=
  // <yyyy-mm-dd> (Today's opening card, and the old Tidy my day page and its notes). A manager can pick any provider.
  const [tidyFor, setTidyFor] = useState<{ staffId: string; date: string } | null>(null);
  const tidyParam = searchParams.get('tidy'); const tidyDateParam = searchParams.get('date'); const openedTidy = useRef<string | null>(null);
  useEffect(() => { if (!tidyParam || !/^[A-Za-z0-9_-]{1,120}$/.test(tidyParam) || openedTidy.current === `${tidyParam}|${tidyDateParam}`) return;
    openedTidy.current = `${tidyParam}|${tidyDateParam}`; const day = tidyDateParam && /^\d{4}-\d{2}-\d{2}$/.test(tidyDateParam) ? tidyDateParam : format(new Date(), 'yyyy-MM-dd');
    setTidyFor({ staffId: tidyParam, date: day }); try { setCurrentDate(new Date(`${day}T12:00:00`)); } catch { /* today */ } }, [tidyParam, tidyDateParam]);
  // A budget reminder opens /planner?family=spending: Family, on Spending, once.
  const familyParam = searchParams.get('family'); const openedFamily = useRef(false);
  useEffect(() => { if (familyParam !== 'spending' || openedFamily.current) return; openedFamily.current = true; setFamilyStart({ tab: 'spending' }); setFamilyOpen(true); }, [familyParam]);
  // A link to a day (a family reminder opens /planner?date=2026-12-12): that day, once.
  const openedDay = useRef<string | null>(null);
  useEffect(() => { if (tidyParam || !tidyDateParam || !/^\d{4}-\d{2}-\d{2}$/.test(tidyDateParam) || openedDay.current === tidyDateParam) return;
    openedDay.current = tidyDateParam; try { setCurrentDate(new Date(`${tidyDateParam}T12:00:00`)); } catch { /* today */ } }, [tidyParam, tidyDateParam]);
  const [bookMode, setBookMode] = useState<'one' | 'repeat' | 'group' | 'steps'>('one');
  // A group lit up across the columns (board PL-08): everyone in it stands out, the rest steps back; one tap or Escape
  // clears it, and the day, the scroll and everything else stay as they were.
  const [groupFocus, setGroupFocus] = useState<{ key: string; label: string } | null>(null);
  useEffect(() => { if (!groupFocus) return; const h = (e: KeyboardEvent) => { if (e.key !== 'Escape' || e.defaultPrevented) return;
    // (Escape that closes a dialog or a menu is theirs.)
    if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return; setGroupFocus(null); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [groupFocus]);
  const [bookGuests, setBookGuests] = useState<{ serviceId: string; staffId: string }[] | null>(null);
  // Board or Agenda — remembered per person on this device; providers open on the agenda filtered to themselves.
  const [plannerView, setPlannerView] = useState<'board' | 'agenda' | 'week' | 'month'>(() => { try { const k = `cf_planner_view_${typeof window !== 'undefined' ? (localStorage.getItem('cf_uid') || 'me') : 'me'}`; const v = localStorage.getItem(k); if (v === 'board' || v === 'agenda' || v === 'week' || v === 'month') return v as any; } catch { /* fine */ } return 'board'; });
  const [agendaProvider, setAgendaProvider] = useState<string>(place?.provider || 'all');
  // PERSONAL VIEW SETTINGS — remembered per person on this device: start my day at, default provider, card colour.
  const prefsKey = `cf_planner_prefs_${currentUser?.uid || 'me'}`;
  const [prefs, setPrefs] = useState<{ startHour: number | null; defaultProvider: string; colourBy: 'state' | 'provider' }>({ startHour: null, defaultProvider: 'all', colourBy: 'state' });
  const [prefsOpen, setPrefsOpen] = useState(false);
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(prefsKey) || 'null'); if (v) { setPrefs((p) => ({ ...p, ...v })); if (v.defaultProvider && v.defaultProvider !== 'all' && !place?.provider) setAgendaProvider(v.defaultProvider); } } catch { /* fine */ } }, [prefsKey]);
  const savePrefs = (patch: any) => setPrefs((p) => { const n = { ...p, ...patch }; try { localStorage.setItem(prefsKey, JSON.stringify(n)); } catch { /* fine */ } return n; });
  // On a phone: Now (what matters this minute) · Grid (one provider at a time, swipe between) · List — remembered on this device.
  // A visit's own address: /planner?visit=<id> opens that visit (on its day) — from a copied link, the desk, a profile.
  const visitParam = searchParams.get('visit'); const openedVisitParam = useRef<string | null>(null);
  useEffect(() => { if (!visitParam || openedVisitParam.current === visitParam || !appointments?.length) return; const a: any = appointments.find((x: any) => x.id === visitParam); if (!a) return;
    openedVisitParam.current = visitParam; try { setCurrentDate(safeDate(a.startTime)); } catch { /* fine */ } setSelectedAppointment(a); setIsDetailsOpen(true); }, [visitParam, appointments]);
  const [phoneView, setPhoneView] = useState<'now' | 'grid' | 'list' | 'week' | 'month'>(() => { try { const v = localStorage.getItem('cf_planner_phone_view'); if (v === 'now' || v === 'grid' || v === 'list' || v === 'week' || v === 'month') return v as any; } catch { /* fine */ } return 'now'; });
  const [unconfOpen, setUnconfOpen] = useState(false);
  const [phoneMoreOpen, setPhoneMoreOpen] = useState(false);
  // The day as a grid or a list, whichever the person used last: a day opened from the week or month, or the Day tab from Today, opens that way.
  const [phoneDayPick, setPhoneDayPick] = useState<'grid' | 'list'>(() => { try { return typeof window !== 'undefined' && localStorage.getItem('cf_planner_phone_day') === 'grid' ? 'grid' : 'list'; } catch { return 'list'; } });
  const choosePhoneView = (v: 'now' | 'grid' | 'list' | 'week' | 'month') => { setPhoneView(v); if (v === 'grid' || v === 'list') setPhoneDayPick(v); try { localStorage.setItem('cf_planner_phone_view', v); if (v === 'grid' || v === 'list') localStorage.setItem('cf_planner_phone_day', v); } catch { /* fine */ } };
  const [panelAppt, setPanelAppt] = useState<any | null>(null);
  const [lateAsk, setLateAsk] = useState<any | null>(null);
  // What each person sees is the owner's setting for their role (Settings, Team, "See everyone's bookings"), not its name:
  // the front desk and managers see everyone; someone without it sees only visits they're on, in every view.
  const roleKnown = !isTenantLoading && role != null;
  const seesAll = roleKnown && can('bookings.all');
  const me = myId || currentUser?.uid || null;
  useEffect(() => { if (roleKnown && !seesAll && currentUser?.uid && me) { setPlannerView((v) => { try { if (localStorage.getItem(`cf_planner_view_${currentUser.uid}`)) return v; } catch { /* fine */ } return 'agenda'; }); setAgendaProvider(me); } }, [roleKnown, seesAll, currentUser?.uid, me]);
  const choosePlannerView = (v: 'board' | 'agenda' | 'week' | 'month') => { setPlannerView(v); try { localStorage.setItem(`cf_planner_view_${currentUser?.uid || 'me'}`, v); } catch { /* fine */ } };
  const shownAppointments = useMemo(() => shownFor(appointments || [], seesAll, me), [appointments, seesAll, me]);
  const dayAppointments = useMemo(() => shownAppointments.filter((a: any) => { try { return isSameDay(safeDate(a.startTime), currentDate); } catch { return false; } }), [shownAppointments, currentDate]);

  // "Tell them we're late": the provider-late route works out who moves and gives each client their choice.
  // (Where messages open first, each client's message opens to change before it goes: board MS-01.)
  const [lateFirst, setLateFirst] = useState<LateAsk | null>(null);
  const [cancelFirst, setCancelFirst] = useState<{ appointmentId: string; outcome: any; first: string } | null>(null);
  const tellLate = async (minutes: number) => { if (!tenantId || !lateAsk) return; const staffId = lateAsk.staffId; setLateAsk(null);
    if (lateOpensFirst(selectedTenant, role, currentUser?.uid)) { setLateFirst({ staffId, minutes }); return; }
    try { const r: any = await postProviderLate({ tenantId, staffId, minutes }).catch(() => null);
      if (!r?.ok) { toast({ title: r?.error || 'That wasn’t sent. Please try again.', variant: 'destructive' }); return; }
      lateSaid(r, minutes);
    } catch { toast({ title: 'That wasn’t sent. Please try again.', variant: 'destructive' }); } };
  const lateSaid = (r: any, minutes: number) => {
      // Who was told, and what happens next for each of them (the route gives each client their choice).
      const all: any[] = Array.isArray(r.affected) ? r.affected : []; const told = all.filter((a: any) => a.told); const notTold = all.filter((a: any) => !a.told);
      toast(!all.length ? { title: 'Nobody else needed to be told', description: 'There are no more visits booked after this one today.' }
        : { title: `${told.length} client${told.length === 1 ? '' : 's'} told you’re running about ${minutes} minutes behind`, description: `Each one can keep their appointment, or reschedule or cancel at no charge from their visit link.${notTold.length ? ` ${notTold.map((a: any) => String(a.clientName || 'One client').split(' ')[0]).join(', ')} couldn’t be messaged, so please let them know another way.` : ''}`, ...(notTold.length ? { variant: 'destructive' as const } : {}) });
  };
  // What a move or a new length snaps to (the planner brief, configurable snapping): this person's choice on this
  // device, else the business's booking interval.
  const snapKey = `cf_planner_snap_${currentUser?.uid || 'me'}`;
  const readSnap = (k: string): number | null => { try { const n = Number(localStorage.getItem(k)); return [5, 10, 15, 20, 30, 60].includes(n) ? n : null; } catch { return null; } };
  const [snapPref, setSnapPref] = useState<number | null>(() => readSnap(snapKey));
  useEffect(() => { setSnapPref(readSnap(snapKey)); }, [snapKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Board density, remembered on this device.
  const [density, setDensity] = useState<'roomy' | 'compact'>(() => { try { return (localStorage.getItem('cf_planner_density') as any) || 'roomy'; } catch { return 'roomy'; } });
  // A card dropped on a new time: ask the server (hours, clashes, the client's say) before it lands; managers may move anyway.
  // A move that needs a look first (board PL-04): a reason it won't work, or a new provider, a fee or a policy to confirm.
  const [moveAsk, setMoveAsk] = useState<{ appointment: any; staffId: string; time: string; reason: string | null; lines?: string[]; fee?: number; drag?: boolean; dateStr?: string } | null>(null);
  // Moving anyway past what's in the way (a manager): why, in their words, kept with the move.
  const [overrideWhy, setOverrideWhy] = useState('');
  useEffect(() => { setOverrideWhy(''); }, [moveAsk]);
  // Moving one person in a group: just them, or everyone (each checked by the engine; anyone who can't move is named).
  const [groupMoveAsk, setGroupMoveAsk] = useState<{ appointment: any; staffId: string; time: string; others: any[] } | null>(null);
  const moveGroup = async (lead: any, staffId: string, time: string, others: any[]) => {
    if (!tenantId) return; const dateStr = format(currentDate, 'yyyy-MM-dd'); const { getAuth } = await import('firebase/auth'); const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
    const call = (a: any, sid: string) => fetch('/api/appointments/reschedule', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, appointmentId: a.id, staffId: sid, date: dateStr, time, ...(Number.isFinite(new Date(`${dateStr}T${time}:00`).getTime()) ? { startAt: new Date(`${dateStr}T${time}:00`).toISOString() } : {}), action: 'move' }) }).then((r) => r.json()).catch(() => null);
    const fails: string[] = []; const untold: string[] = []; let moved = 0;
    const nameOf = (a: any) => (clients || []).find((c: any) => c.id === a.clientId)?.name || a.clientName || 'Guest';
    for (const [a, sid] of [[lead, staffId], ...others.map((o: any) => [o, o.staffId])] as [any, string][]) { const r: any = await call(a, sid); if (r?.ok) { moved++; if (!(r.told?.email || r.told?.sms)) untold.push(String(nameOf(a)).split(' ')[0]); } else fails.push(`${nameOf(a)} (${String(r?.error || r?.reason || 'not free').replace(/[.!]+$/, '')})`); }
    const at = format(new Date(`${dateStr}T${time}:00`), 'h:mm a');
    const toldLine = untold.length ? `${untold.join(', ')} couldn’t be messaged, so please let them know the new time another way.` : moved ? 'Everyone who moved has been sent the new time and how to make another change.' : '';
    toast(fails.length ? { title: `Moved ${moved} of ${moved + fails.length} to ${at}`, description: `Couldn’t move ${fails.join(', ')}. Please contact them to find a new time. ${toldLine}`.trim(), variant: 'destructive' }
      : { title: `Everyone moved to ${at}`, description: toldLine, ...(untold.length ? { variant: 'destructive' as const } : {}) });
  };
  // One save at a time per visit, so a second drop or tap can't send it twice.
  const movingIds = useRef<Set<string>>(new Set());
  const moveAppointment = async (appointment: any, staffId: string, time: string, override = false, how: { drag?: boolean; reviewed?: boolean; byStudio?: boolean; dateStr?: string; why?: string } = {}): Promise<boolean> => {
    if (!tenantId) return false; const dateStr = how.dateStr || format(currentDate, 'yyyy-MM-dd');
    const who0 = String(appointment.clientName || 'The client').split(' ')[0];
    if (movingIds.current.has(appointment.id)) { toast({ title: `Still saving ${who0}’s last change. One moment.` }); return false; }
    movingIds.current.add(appointment.id);
    try { const { getAuth } = await import('firebase/auth'); const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
      // (The exact moment shown on this screen goes too, so the business's own clock decides the day and time, whatever this device's time zone.)
      const at0 = new Date(`${dateStr}T${time}:00`); const startAt = Number.isFinite(at0.getTime()) ? at0.toISOString() : undefined;
      const call = (body: any) => fetch('/api/appointments/reschedule', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, appointmentId: appointment.id, staffId, date: dateStr, time, startAt, ...body }) }).then((r) => r.json()).catch(() => null);
      if (!override && !how.reviewed) { const c: any = await call({ action: 'check' }); if (!c || c.ok === false) { toast({ title: c?.error || 'That time couldn’t be checked. Please try again.' }); return false; }
        const lines = moveLines(appointment, staffId, time, dateStr, c);
        if (c.reason) { setMoveAsk({ appointment, staffId, time, reason: String(c.reason), lines: lines.slice(0, 2), drag: how.drag, dateStr }); return false; }
        // A new provider, a fee or a policy note is confirmed first; a plain drag waits a few seconds with Undo.
        if (lines.length > 1 || c.feeDue > 0) { setMoveAsk({ appointment, staffId, time, reason: null, lines, fee: Number(c.feeDue) || 0, drag: how.drag, dateStr }); return false; }
        if (how.drag) { holdMove(appointment, staffId, time, dateStr, Number(c.duration) || 0); return false; } }
      const m: any = await call({ action: 'move', override, overrideReason: override ? (how.why || 'Moved on the planner') : undefined, ...(how.byStudio ? { initiatedBy: 'studio', applyFee: false } : {}) });
      const who = String(appointment.clientName || 'The client').split(' ')[0]; const at = format(new Date(`${dateStr}T${time}:00`), 'h:mm a');
      // Part of a group, moved alone by someone who can't move the others: the rest stayed where they were, said in the same toast.
      const gid = (appointment as any).groupId; const left = !!gid && !can('bookings.manage') && (appointments || []).some((x: any) => x.groupId === gid && x.id !== appointment.id && !['cancelled', 'declined', 'completed'].includes(String(x.status)));
      const groupLine = left ? ' The rest of their group stayed at their times; someone who can manage every booking can move them.' : '';
      if (m?.ok) toast(m.told?.email || m.told?.sms ? { title: `${who} moved to ${at}`, description: `${who} has been sent the new time and how to make another change.${groupLine}` }
        : { title: `${who} moved to ${at}`, description: `${who} couldn’t be messaged, so please let them know the new time another way.${groupLine}`, variant: 'destructive' });
      else toast({ title: m?.error || m?.reason || 'That move didn’t go through. Please try another time.', description: `${who0} stays where they were.` });
      return !!m?.ok;
    } catch { toast({ title: 'That move didn’t go through. Please try again.', description: `${who0} stays where they were.` }); return false; }
    finally { movingIds.current.delete(appointment.id); }
  };
  // What a move does, in plain words: the new time, a new provider, and any fee or policy note from the check.
  const moveLines = (a: any, staffId: string, time: string, dateStr: string, c: any): string[] => {
    const len = Number(c?.duration) || Math.max(5, Math.round((safeDate(a.endTime).getTime() - safeDate(a.startTime).getTime()) / 60000));
    const from = new Date(`${dateStr}T${time}:00`); const out = [`${format(from, 'EEE, MMM d')}, ${format(from, 'h:mm')} to ${format(new Date(from.getTime() + len * 60000), 'h:mm a')}, ${len} minutes`];
    if (staffId && staffId !== a.staffId) { const to = (allStaff || []).find((m: any) => m.id === staffId); const was = (allStaff || []).find((m: any) => m.id === a.staffId);
      out.push(`With ${String(to?.name || 'another provider').split(' ')[0]} instead of ${String(was?.name || 'their provider').split(' ')[0]}`); }
    if (Number(c?.feeDue) > 0) out.push(`It’s inside the ${c.feeWindowHours}-hour window, so the $${Number(c.feeDue).toFixed(2)} change fee applies if they asked for it`);
    if (c?.policyNote) out.push(String(c.policyNote));
    return out;
  };
  // A move from dragging waits a few seconds with Undo before it's saved and the client is told; until then the visit
  // stays where it was and the planner shows where it's going. Leaving the page saves it straight away.
  const [pendingMove, setPendingMove] = useState<{ id: string; columnId: string; staffId: string; startMs: number; lenMin: number; label: string; saving?: boolean; savedAt?: number } | null>(null);
  const heldRef = useRef<{ a: any; staffId: string; time: string; dateStr: string; was: { startTime: any; staffId: any }; timer: any; dismiss: () => void } | null>(null);
  const holdMove = (a: any, staffId: string, time: string, dateStr: string, lenMin: number) => {
    const h0 = heldRef.current; if (h0) { if (h0.a.id === a.id) { clearTimeout(h0.timer); h0.dismiss(); heldRef.current = null; } else void saveHeldRef.current(); }
    const who = String(a.clientName || 'The client').split(' ')[0]; const from = new Date(`${dateStr}T${time}:00`);
    const len = lenMin || Math.max(5, Math.round((safeDate(a.endTime).getTime() - safeDate(a.startTime).getTime()) / 60000));
    const colId = columns.find((c: any) => c.id === staffId) ? staffId : (a.resourceId && columns.find((c: any) => c.id === a.resourceId) ? a.resourceId : staffId);
    setPendingMove({ id: a.id, columnId: colId, staffId, startMs: from.getTime(), lenMin: len, label: `${who}, ${format(from, 'h:mm')} to ${format(new Date(from.getTime() + len * 60000), 'h:mm a')}` });
    const t = toast({ duration: HOLD_MS, title: `Moving ${who} to ${format(from, 'h:mm a')}`, description: 'It saves in a few seconds, then they’re sent the new time.',
      action: <ToastAction altText={`Undo moving ${who}`} onClick={() => undoHeld()}>Undo</ToastAction> });
    // (What it was is read from the visit as saved: a card moved again while it waits is drawn at its new place.)
    const saved = apptsNow.current.find((x: any) => x.id === a.id) || a;
    heldRef.current = { a: saved, staffId, time, dateStr, was: { startTime: saved.startTime, staffId: saved.staffId }, timer: setTimeout(() => { void saveHeldRef.current(); }, HOLD_MS), dismiss: t.dismiss };
  };
  const undoHeld = () => { const h = heldRef.current; if (!h) return; clearTimeout(h.timer); heldRef.current = null; setPendingMove((p) => (p?.id === h.a.id ? null : p)); h.dismiss();
    toast({ title: `${String(h.a.clientName || 'They').split(' ')[0]} stays at ${format(safeDate(h.a.startTime), 'h:mm a')}`, description: 'Nothing was changed or sent.' }); };
  const apptsNow = useRef<any[]>([]); apptsNow.current = (appointments as any[]) || [];
  const saveHeld = async () => {
    const h = heldRef.current; if (!h) return; clearTimeout(h.timer); heldRef.current = null; h.dismiss();
    // Someone else changed it meanwhile: nothing is saved, and the planner shows it as it is now. (Read afresh when the
    // planner has moved on to dates that no longer include it.)
    const clear = () => setPendingMove((p) => (p?.id === h.a.id ? null : p));
    setPendingMove((p) => (p && p.id === h.a.id ? { ...p, saving: true } : p));
    let live = apptsNow.current.find((x: any) => x.id === h.a.id);
    if (!live && firestore && tenantId) { try { const d = await getDoc(doc(firestore, 'tenants', tenantId, 'appointments', h.a.id)); if (d.exists()) live = { id: d.id, ...(d.data() as any) }; } catch { /* checked below */ } }
    if (changedMeanwhile(live, h.was)) {
      clear(); toast({ title: `${String(h.a.clientName || 'Their').split(' ')[0]}’s visit changed while the move was waiting, so it wasn’t moved`, description: 'The planner shows it as it is now. Move it again if you still need to.' }); return; }
    let saved = false;
    try { saved = await moveAppointment(live, h.staffId, h.time, false, { reviewed: true, dateStr: h.dateStr }); }
    // Saved: the card stays where it went until the planner's own copy shows it there (no flick back on a slow
    // connection); not saved: it goes back now.
    finally { if (saved) setPendingMove((p) => (p && p.id === h.a.id ? { ...p, saving: true, savedAt: Date.now() } : p)); else clear(); }
  };
  useEffect(() => { const p = pendingMove; if (!p?.savedAt) return;
    const a: any = ((appointments as any[]) || []).find((x: any) => x.id === p.id);
    const there = !!a && Math.abs(safeDate(a.startTime).getTime() - p.startMs) < 60000;
    if (there) { setPendingMove(null); return; }
    const t = setTimeout(() => setPendingMove((q) => (q && q.id === p.id && q.savedAt === p.savedAt ? null : q)), Math.max(0, p.savedAt + 8000 - Date.now())); return () => clearTimeout(t); }, [pendingMove, appointments]);
  const saveHeldRef = useRef(saveHeld); saveHeldRef.current = saveHeld;
  // A new length (board PL-04): from the grip's drag or the card's menu; shown first, saved only when confirmed.
  const [lengthAsk, setLengthAsk] = useState<{ appointment: any; minutes: number } | null>(null);
  const [lengthBusy, setLengthBusy] = useState(false);
  const lengthOf = (a: any) => Math.max(5, Math.round((safeDate(a.endTime).getTime() - safeDate(a.startTime).getTime()) / 60000));
  const lengthClash = (a: any, endMs: number): string | null => {
    const st = safeDate(a.startTime); const col: any = columns.find((c: any) => c.id === a.staffId) || (allStaff || []).find((m: any) => m.id === a.staffId);
    const items = itemsByColumn.get(a.staffId) || ((appointments as any[]) || []).filter((x: any) => x.staffId === a.staffId && isSameDay(safeDate(x.startTime), st));
    return whatsInTheWay(items as any[], col, st, st.getTime(), endMs, a.id);
  };
  const lengthMoney = (a: any, minutes: number): string | null => {
    if (!layerOn) return null; const svc = (services || []).find((x: any) => x.id === a.serviceId); const addOns = (a.addOnIds || []).map((id: string) => (services || []).find((x: any) => x.id === id)).filter(Boolean);
    const sm = (allStaff || []).find((m: any) => m.id === a.staffId);
    const canSeePay = ['owner', 'admin', 'manager'].includes(String(role)) || can('money.payroll');
    const b = visitEconomics({ appointment: a, service: svc, addOns, staffMember: sm, inventory: inventory || [], tenant: selectedTenant, canSeePay });
    const n = visitEconomics({ appointment: { ...a, durationMinutes: minutes, customLength: true }, service: svc, addOns, staffMember: sm, inventory: inventory || [], tenant: selectedTenant, canSeePay });
    if (b.renter || b.contribution === null || n.contribution === null || Math.round(b.contribution) === Math.round(n.contribution)) return null;
    return `Profit ${signed(b.contribution)} to ${signed(n.contribution)}`;
  };
  const saveLength = async (a: any, minutes: number, undo?: { endTime: any; durationMinutes: any; customLength: any }) => {
    if (!firestore || !tenantId || lengthBusy) return;
    // (Not while its move is being saved: the two would cross. Once the planner shows it at its new time, it can.)
    const pm = pendingMove; if (movingIds.current.has(a.id) || (pm && pm.id === a.id && (pm.saving || pm.savedAt))) { toast({ title: `Still saving ${String(a.clientName || 'their').split(' ')[0]}’s move. One moment.` }); return; }
    setLengthBusy(true);
    // (From the visit as saved: one drawn where it's moving to keeps its saved start until the move saves, which then
    // carries the new length with it.)
    const savedA = apptsNow.current.find((x: any) => x.id === a.id) || a;
    const who = String(a.clientName || 'Their visit').split(' ')[0]; const st = safeDate(savedA.startTime); const end = new Date(st.getTime() + minutes * 60000);
    const before = { endTime: savedA.endTime, durationMinutes: savedA.durationMinutes ?? null, customLength: savedA.customLength ?? null };
    try { const b = writeBatch(firestore);
      b.update(doc(firestore, 'tenants', tenantId, 'appointments', a.id), undo ? { endTime: undo.endTime, durationMinutes: undo.durationMinutes ?? deleteField(), customLength: undo.customLength ?? deleteField() } : { endTime: end.toISOString(), durationMinutes: minutes, customLength: true });
      if (a.checkInToken) b.set(doc(firestore, 'appointmentCheckIns', a.checkInToken), { endTime: undo ? (typeof undo.endTime === 'string' ? undo.endTime : safeDate(undo.endTime).toISOString()) : end.toISOString(), tenantId }, { merge: true });
      await b.commit();
      void logAuditClient(firestore, tenantId, { action: 'appointment.length', targetType: 'appointment', targetId: a.id, summary: undo ? `Put ${a.clientName || 'a visit'} back to its earlier length.` : `Changed ${a.clientName || 'a visit'} to ${minutes} minutes, ending ${format(end, 'h:mm a')}.`,
        actor: { type: 'user', id: currentUser?.uid || null, name: currentUser?.displayName || 'The team', role: String(role || 'staff'), via: 'planner' } } as any);
      setLengthAsk(null);
      if (undo) toast({ title: `${who} is back to ending at ${format(safeDate(undo.endTime), 'h:mm a')}` });
      else toast({ title: `${who} now ends at ${format(end, 'h:mm a')}`, description: `${minutes} minutes. The price stays the same.`,
        action: <ToastAction altText="Undo the new length" onClick={() => { void saveLength({ ...a, endTime: end.toISOString(), durationMinutes: minutes, customLength: true }, lengthOf(a), before); }}>Undo</ToastAction> });
    } catch { toast({ title: 'That length didn’t save. Please try again.', description: `${who} keeps the length they had.` }); }
    finally { setLengthBusy(false); }
  };
  useEffect(() => { const now = () => { if (heldRef.current) void saveHeldRef.current(); };
    const hide = () => { if (document.visibilityState === 'hidden') now(); };
    document.addEventListener('visibilitychange', hide); window.addEventListener('pagehide', now);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', now); now(); }; }, []);
  const [isEditAppointmentOpen, setIsEditAppointmentOpen] = useState(false);
  const [isAddEventOpen, setIsAddEventOpen] = useState(false);
  // New (canvas PL-07): the Block time and Event tabs open the event page with this start, carried over from the booking.
  const [eventPreset, setEventPreset] = useState<EventPreset | null>(null);
  const [bookAway, setBookAway] = useState(false);   // the booking waits, as it was, while Block time or Event is up
  const [isEditEventOpen, setIsEditEventOpen] = useState(false);
  const [isKpiSheetOpen, setIsKpiSheetOpen] = useState(false);
  const [isWaitlistSheetOpen, setIsWaitlistSheetOpen] = useState(false);
  const [isOverrideOpen, setIsOverrideOpen] = useState(false);
  const [isCancelDialogOpen, setIsCancelDialogOpen] = useState(false);
  const [selectedAppointment, setSelectedAppointment] = useState<Appointment | null>(null);
  useEffect(() => { setExtraClientId((selectedAppointment as any)?.clientId || null); }, [(selectedAppointment as any)?.clientId]);   // the open visit's client, even from another month
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  const [clientForNewApt, setClientForNewApt] = useState<Client | null>(null);
  const [appointmentToRebook, setAppointmentToRebook] = useState<Appointment | null>(null);

  const { toast } = useToast();
  const [mobileSelectedColumnId, setMobileSelectedColumnId] = useState<string>(place?.col || '');
  const [activeView, setActiveView] = useState<'staff' | 'resources' | 'booths'>(viewParam === 'resources' ? 'resources' : viewParam === 'booths' ? 'booths' : 'staff');

  const onMobileColumnChange = useCallback((id: string) => {
    setMobileSelectedColumnId(id);
    // One "whose day" on a phone: moving the day grid to a provider moves Now and the list too.
    setAgendaProvider((prev) => ((allStaff || []).some((st: any) => st.id === id) ? id : prev));
  }, [allStaff]);

  const { data: scheduleProfilesData } = useCollection<any>(useMemoFirebase(() => !firestore || !tenantId ? null : query(collection(firestore, `tenants/${tenantId}/scheduleProfiles`), where("isPublic", "==", true)), [firestore, tenantId]));
  const { data: resourcesData } = useCollection<Resource>(useMemoFirebase(() => !firestore || !tenantId ? null : collection(firestore, 'tenants', tenantId, 'resources'), [firestore, tenantId]));
  const publicScheduleProfile = useMemo(() => scheduleProfilesData?.find(p => p.isActive), [scheduleProfilesData]);

  // Lounge orders, so the printed ticket can list what the guest has already had
  // brought to them. Same plain subscription the kitchen board uses.
  const { refreshmentRequests } = useInventory() as any;   // pending lounge orders and those since yesterday (the visits on the board)

  // The waiting list. Front desk writes it from Quick Book; the walk-in kiosk
  // writes it through /api/waitlist when every chair is full. Until now nothing
  // read it back out, so the "we'll notify you when a slot opens" promise had
  // no machinery behind it. The sheet below is that machinery.
  const { data: waitlistRaw } = useCollection<any>(useMemoFirebase(() => !firestore || !tenantId ? null : collection(firestore, 'tenants', tenantId, 'waitlist'), [firestore, tenantId]));

  const waitlistEntries = useMemo(() => waitlistRaw || [], [waitlistRaw]);

  // Badge count is people still WAITING — a booked or removed row is history,
  // and a badge that counts history would never go down.
  const openWaitlistCount = useMemo(() => {
    const closed = ['booked', 'closed', 'cancelled', 'expired', 'declined', 'converted', 'done'];
    return waitlistEntries.filter((e: any) => !closed.includes(String(e?.status || 'waiting'))).length;
  }, [waitlistEntries]);

  const staff = useMemo(() => {
    // Skip "ghost" staff docs — records with no name AND no role. These are
    // created accidentally when a merge-write (status/lastBookingAssignedAt)
    // fires against a provider id that has no real staff record yet. They have
    // no business appearing as a bookable provider column, so we hide them
    // here. (A real provider always has a name.)
    const real = (allStaff || []).filter((s: any) => s && (s.name || '').trim());
    if (!seesAll && me) return real.filter((s: any) => s.id === me);
    return real;
  }, [allStaff, seesAll, me]);

  // Columns you've hidden on this computer (the "4 of 5 people" picker). Phones show one column at a time instead.
  const [hiddenCols, setHiddenCols] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('cf_planner_hidden_cols') || '[]'); } catch { return []; } });
  const [colPickOpen, setColPickOpen] = useState(false);
  const toggleCol = (id: string) => setHiddenCols((h) => { const n = h.includes(id) ? h.filter((x) => x !== id) : [...h, id]; try { localStorage.setItem('cf_planner_hidden_cols', JSON.stringify(n)); } catch { /* fine */ } return n; });
  // Who gets a column: people who work here and are active. A renter, or someone switched off, only when they have a
  // visit on this day.
  const staffColumns = useMemo(() => {
    const busy = new Set((appointments || []).filter((a: any) => { try { return isSameDay(safeDate(a.startTime), currentDate) && !['cancelled', 'declined'].includes(String(a.status)); } catch { return false; } }).map((a: any) => a.staffId));
    return (staff || []).filter((st: any) => (st.role !== 'renter' && onTeam(st)) || busy.has(st.id));
  }, [staff, appointments, currentDate]);

  // A team member's numbers from their name on the planner (the planner brief, "Professional KPI dashboard"): a preview on
  // hover, their numbers in a drawer (a sheet on a phone) without leaving the day; switch people inside it. What each
  // person may see is decided by the server (api/planner/pro). Turns show beside each name while the business uses them.
  const [proFor, setProFor] = useState<string | null>(null);
  const seeEveryone = String(role) === 'owner' || can('bookings.all');
  const turnsShown = !!selectedTenant && turnRulesOf((selectedTenant as any).turns).on && proModuleOn(selectedTenant, 'kiosk') && !proSolo(staff || []);
  const turnRanks = useTurnStanding(tenantId, turnsShown && (seeEveryone || !!myId));
  const proTeam = useMemo(() => (staffColumns || []).filter((st: any) => seeEveryone || st.id === myId), [staffColumns, seeEveryone, myId]);
  const proHead = (column: any, o: { compact: boolean; sub: React.ReactNode }) => (
    <ProHead column={column} tenantId={String(tenantId || '')} date={format(currentDate, 'yyyy-MM-dd')} uid={currentUser?.uid || null} rank={turnsShown ? turnRanks?.[column.id] || null : null}
      onOpen={seeEveryone || column.id === myId ? setProFor : null} onTurns={() => router.push('/turns')} sub={o.sub} compact={o.compact} mobile={!!isMobile} />);
  const proActions = (id: string, d: any) => {
    const mayBook = can('bookings.manage') || (id === myId && can('bookings.own'));
    const book = (when: Date) => { setProFor(null); setBookPreset({ date: when, time: format(when, 'HH:mm'), staffId: id }); setAppointmentToRebook(null); setClientForNewApt(null); setIsAddAppointmentOpen(true); };
    const opening = d?.schedule?.opening ? new Date(d.schedule.opening.at) : null;
    return [
      ...(mayBook ? [{ label: 'Book for them', icon: ProBook, onClick: () => book(currentDate) }] : []),
      ...(mayBook && opening ? [{ label: `Book ${format(opening, 'h:mm a')}`, icon: ProOpening, onClick: () => book(opening) }] : []),
      { label: 'Find a time', icon: ProFind, onClick: () => { setProFor(null); setFindOpen(true); } },
      ...(can('bookings.manage') ? [{ label: 'Waiting list', icon: ProWait, onClick: () => { setProFor(null); setIsWaitlistSheetOpen(true); } }] : []),
      ...(d?.scope?.turns ? [{ label: 'Turn chart', icon: ProTurns, onClick: () => router.push('/turns') }] : []),
      ...(isMobile && columns.some((c: any) => c.id === id) ? [{ label: 'Show just them', icon: ProJust, onClick: () => { setProFor(null); onMobileColumnChange(id); } }] : []),
    ];
  };

  // Family plans (canvas PL-09): the signed-in person's own, from their own account, drawn in green in their column.
  // Their team sees only the "Away" block a held plan puts on the calendar; they see the plan itself instead.
  const lifeFrom = format(addDays(currentDate, -1), 'yyyy-MM-dd'); const lifeTo = format(addDays(currentDate, 7), 'yyyy-MM-dd');
  const { data: lifePlans } = useCollection<any>(useMemoFirebase(() => (firestore && currentUser?.uid && !String(currentUser.uid).startsWith('portal:')
    ? query(collection(firestore, `users/${currentUser.uid}/lifePlans`), where('date', '>=', lifeFrom), where('date', '<=', lifeTo)) : null), [firestore, currentUser?.uid, lifeFrom, lifeTo]));
  // What was spent at each family plan (Spent at the game, canvas PL-11), and the category names for it.
  const { data: lifeSpend } = useCollection<any>(useMemoFirebase(() => (firestore && currentUser?.uid && !String(currentUser.uid).startsWith('portal:')
    ? query(collection(firestore, `users/${currentUser.uid}/lifeSpend`), where('date', '>=', lifeFrom), where('date', '<=', lifeTo)) : null), [firestore, currentUser?.uid, lifeFrom, lifeTo]));
  const { data: lifeSettingDocs } = useCollection<any>(useMemoFirebase(() => (firestore && currentUser?.uid && !String(currentUser.uid).startsWith('portal:')
    ? collection(firestore, `users/${currentUser.uid}/lifeSettings`) : null), [firestore, currentUser?.uid]));
  const lifeCategories = useMemo(() => readBudgets((lifeSettingDocs || []).find((d: any) => d.id === 'budgets') || null).categories, [lifeSettingDocs]);
  const { data: lifePeople } = useCollection<any>(useMemoFirebase(() => (firestore && currentUser?.uid && !String(currentUser.uid).startsWith('portal:')
    ? collection(firestore, `users/${currentUser.uid}/lifePeople`) : null), [firestore, currentUser?.uid]));
  const myStaffId = useMemo(() => (allStaff || []).find((s: any) => s.id === currentUser?.uid || s.userId === currentUser?.uid)?.id || null, [allStaff, currentUser?.uid]);

  const columns = useMemo(() => {
    let cols: any[] = activeView === 'staff'
      ? staffColumns.filter((st: any) => isMobile || !hiddenCols.includes(st.id))
      : activeView === 'booths'
        // Only spaces that can actually hold a booking. A column nobody can be
        // put in is noise on the busiest screen in the building.
        ? (boothsData || []).filter((b: any) => b && b.isActive !== false)
        : (resourcesData || []);
    if (can('bookings.all')) cols = [{ id: 'business', name: 'Business', isBusiness: true }, ...cols];
    return cols;
  }, [activeView, staffColumns, hiddenCols, isMobile, resourcesData, boothsData, role]);

  useEffect(() => {
    if (!roleKnown) return;
    if (columns.length > 0 && (!mobileSelectedColumnId || !columns.some((c: any) => c.id === mobileSelectedColumnId))) setMobileSelectedColumnId(columns[0].id);
  }, [columns, mobileSelectedColumnId, roleKnown]);
  // Keep your place for the tab as it changes (the scroll is noted as you scroll, written at most every half second).
  const placeTimer = useRef<any>(null);
  const keepPlace = useCallback(() => { clearTimeout(placeTimer.current); placeTimer.current = setTimeout(() => { try {
    sessionStorage.setItem(placeKey, JSON.stringify({ date: format(currentDate, 'yyyy-MM-dd'), provider: agendaProvider, col: mobileSelectedColumnId, spots: spots.current, at: Date.now() })); } catch { /* fine */ } }, 500); }, [currentDate, agendaProvider, mobileSelectedColumnId, placeKey]);
  useEffect(() => { keepPlace(); }, [keepPlace]);
  const onGridPlace = useCallback((p: { date: string } & Spot) => { spots.current = keepSpot(spots.current, p.date, p); keepPlace(); }, [keepPlace]);

  useEffect(() => {
    const rebookAptId = searchParams.get('rebook_apt_id');
    if (rebookAptId && appointments && appointments.length > 0) {
      const apt = appointments.find((a: Appointment) => a.id === rebookAptId);
      if (apt) {
        setAppointmentToRebook(apt);
        setClientForNewApt(null);
        setIsAddAppointmentOpen(true);
        router.replace('/planner');
      }
    }
  }, [searchParams, appointments, router]);

  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(currentDate, { weekStartsOn: 0 }), i)), [currentDate]);

  const itemsByColumn = useMemo(() => {
    const map = new Map<string, (Appointment | Event | any)[]>();
    (columns || []).forEach(c => map.set(c.id, []));
    const targetDateStart = startOfDay(currentDate);
    const dayAppointmentsForCols = (appointments || []).filter((a: any) => isSameDay(safeDate(a.startTime), targetDateStart) && !isDeadAppointment(a));

    // A move waiting out its Undo is drawn where it's going (the card itself, with Undo on it), so a dropped visit is
    // seen to move straight away; Undo, a refusal or someone else's change puts it back.
    const pend = pendingMove;
    const drawn: typeof shownAppointments = pend ? shownAppointments.map((a: any) => (a.id === pend.id ? { ...a, startTime: new Date(pend.startMs), endTime: new Date(pend.startMs + pend.lenMin * 60000), staffId: pend.staffId || a.staffId, pendingSave: true } : a)) : shownAppointments;
    drawn.filter(a => isSameDay(safeDate(a.startTime), targetDateStart))
      .filter(a => showCancelled || !isDeadAppointment(a))
      .forEach(a => {
        if (activeView === 'staff') {
            const involvedIds = new Set<string>();
            if (a.staffId) involvedIds.add(a.staffId);
            if (a.checkoutState?.serviceStaffOverrides) {
                Object.values(a.checkoutState.serviceStaffOverrides).forEach((id: any) => { if (id && typeof id === 'string') involvedIds.add(id); });
            }
            // Anyone else on it (an add-on given to another provider), the same people the other views count as on it.
            ((a as any).assignedStaffIds || []).forEach((id: any) => { if (id && typeof id === 'string' && !id.startsWith('portal:')) involvedIds.add(id); });
            Array.from(involvedIds).forEach(sid => {
                if (map.has(sid)) map.get(sid)!.push({ ...a, itemType: 'appointment', isSecondary: sid !== a.staffId } as any);
            });
        } else {
            (a.requiredResourceIds || []).forEach(rid => { if (map.has(rid)) map.get(rid)!.push({ ...a, itemType: 'appointment' } as any); });
        }
    });

    if (activeView === 'staff') {
        (staffBlocksRaw || [])
          // A renter can keep a block off the studio's calendar; the engine still
          // refuses bookings into it either way.
          .filter((b: any) => b && b.startTime && b.showOnStudioCalendar !== false && isSameDay(safeDate(b.startTime), targetDateStart))
          .forEach((b: any) => {
            if (!map.has(b.staffId)) return;
            const endTime = b.endTime || new Date(safeDate(b.startTime).getTime() + (Number(b.durationMin) || Number(b.duration) || 60) * 60000).toISOString();
            map.get(b.staffId)!.push({ ...b, endTime, itemType: 'block' } as any);
          });
    }

    if (map.has('business')) {
        // Bills are not on the schedule: they live in "needs you" (for people who can see money) and on the Bills page.

        studioEventsToday.forEach(se => {
            let startTime: string;
            if (se.startTime) {
                startTime = typeof se.startTime === 'string' ? se.startTime : safeDate(se.startTime).toISOString();
            } else if (se.date && se.time) {
                try {
                    const d = safeDate(se.date);
                    const [timePart, meridian] = se.time.split(' ');
                    const [h, m] = timePart.split(':').map(Number);
                    let hours = h;
                    if (meridian?.toUpperCase() === 'PM' && h !== 12) hours += 12;
                    if (meridian?.toUpperCase() === 'AM' && h === 12) hours = 0;
                    d.setHours(hours, m || 0, 0, 0);
                    startTime = d.toISOString();
                } catch {
                    const d = safeDate(se.date);
                    d.setHours(9, 0, 0, 0);
                    startTime = d.toISOString();
                }
            } else {
                const d = safeDate(se.date || new Date());
                d.setHours(9, 0, 0, 0);
                startTime = d.toISOString();
            }

            let endTime: string;
            if (se.endTime) {
                endTime = typeof se.endTime === 'string' ? se.endTime : safeDate(se.endTime).toISOString();
            } else {
                endTime = addMinutes(safeDate(startTime), (se.durationMinutes || 180)).toISOString();
            }

            map.get('business')!.push({
                ...se,
                itemType:    'studio_event',
                startTime,
                endTime,
                id:          se.id,
                title:       se.title || se.name || 'Event',
                status:      se.status,
                guestCount:  se.guestCount || 0,
                isStudioEvent: true,
            } as any);
        });

        toursToday.forEach(t => {
            const start = safeDate(t.tourStartIso);
            const end = t.tourEndIso ? safeDate(t.tourEndIso) : addMinutes(start, 20);
            map.get('business')!.push({
                id:        `tour-${t.id}`,
                itemType:  'event',
                type:      'tour',
                title:     `Tour — ${t.name || 'Guest'}`,
                name:      `Tour — ${t.name || 'Guest'}`,
                startTime: start.toISOString(),
                endTime:   (isNaN(end.getTime()) ? addMinutes(start, 20) : end).toISOString(),
                allDay:    false,
                staffIds:  [],
                checklist: [],
                guestCount: 0,
                notes:     [t.boothName, t.phone, t.email].filter(Boolean).join(' · '),
                location:  t.boothName || '',
                status:    t.status || 'new',
                guestName: t.name || 'Guest',
                boothName: t.boothName || null,
                phone:     t.phone || null,
                email:     t.email || null,
                tourTimeTBD: !!t.tourTimeTBD,
                isTourRequest: true,
            } as any);
        });

        interviewsToday.forEach(iv => {
            const start = safeDate(iv.chosenSlot);
            if (!start || isNaN(start.getTime())) return;
            map.get('business')!.push({
                id:        `interview-${iv.id}`,
                itemType:  'event',
                type:      'interview',
                title:     `Interview — ${iv.firstName || 'Applicant'}${iv.roleTitle ? ` (${iv.roleTitle})` : ''}`,
                name:      `Interview — ${iv.firstName || 'Applicant'}`,
                startTime: start.toISOString(),
                endTime:   addMinutes(start, 45).toISOString(),
                allDay:    false,
                staffIds:  [],
                checklist: [],
                guestCount: 0,
                notes:     [iv.roleTitle, 'Hiring interview — details on the Applicants page'].filter(Boolean).join(' · '),
                location:  '',
                status:    'confirmed',
            } as any);
        });

        rentItemsToday.forEach(it => {
            const cd = currentDate;
            const pad = (x: number) => String(x).padStart(2, '0');
            const curIso = `${cd.getFullYear()}-${pad(cd.getMonth() + 1)}-${pad(cd.getDate())}`;
            const start = safeDate(`${curIso}T09:00:00`);
            const end = safeDate(`${curIso}T09:30:00`);
            if (!start || !end) return;
            const money = typeof it.total === 'number' ? `$${it.total.toFixed(2)}` : '';
            map.get('business')!.push({
                id:        `rent-${it.kind}-${it.id}`,
                itemType:  'event',
                type:      'rent',
                title:     it.kind === 'late' ? `Rent LATE — ${it.name} (${money})`
                          : it.kind === 'due' ? `Rent due — ${it.name} (${money})`
                          : `Lease ends — ${it.name}${it.autoRenew ? ' (auto-renews tonight)' : ' (renew or end in Booths)'}`,
                name:      it.kind === 'lease_end' ? `Lease ends — ${it.name}` : `Rent — ${it.name}`,
                startTime: start.toISOString(),
                endTime:   end.toISOString(),
                allDay:    true,
                staffIds:  [],
                checklist: [],
                guestCount: 0,
                notes:     it.kind === 'late' ? `Past due since ${it.due} — collect or waive on the Booths page`
                          : it.kind === 'due' ? 'Due today — the invoice is on the Booths page'
                          : '',
                location:  '',
                status:    'confirmed',
            } as any);
        });

        reservationsToday.forEach(r => {
            const cd = currentDate;
            const curIso = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
            const isHourly = r.bookingType === 'hourly' && r.startTime && r.endTime;
            const start = safeDate(`${curIso}T${isHourly ? r.startTime : '09:00'}:00`);
            const end = safeDate(`${curIso}T${isHourly ? r.endTime : '17:00'}:00`);
            map.get('business')!.push({
                id:        `resv-${r.id}-${curIso}`,
                itemType:  'event',
                type:      'reservation',
                title:     `${r.status === 'pending_payment' ? 'Holding' : isHourly ? 'Hourly' : 'Day'} rental — ${r.name || 'Guest'}`,
                name:      `${r.boothName || 'Space'} · ${r.name || 'Guest'}`,
                startTime: start.toISOString(),
                endTime:   end.toISOString(),
                allDay:    !isHourly,
                staffIds:  [],
                checklist: [],
                guestCount: 0,
                notes:     [r.boothName, r.phone].filter(Boolean).join(' · '),
                location:  r.boothName || '',
                status:    r.status,
                guestName: r.name || 'Guest',
                boothName: r.boothName || null,
                phone:     r.phone || null,
                email:     r.email || null,
                bookingType: isHourly ? 'hourly' : 'daily',
                checkedInAt: r.checked_inAt || null,
                bookedEndIso: isHourly ? end.toISOString() : null,
                overageStatus: r.overageStatus || null,
                overageDueCents: r.overageDueCents || 0,
                balanceDueCents: r.balancePaid ? 0 : (r.balanceDueCents || 0),
                overageRateCentsPerHour: isHourly ? ((): number => { const h = (end.getTime() - start.getTime()) / 3600000; return h > 0 ? Math.round((r.amountCents || 0) / h) : 0; })() : 0,
                isReservation: true,
                isTentative: r.status === 'pending_payment',
            } as any);

            // In BOOTHS view the rental belongs to the space it occupies, not
            // to a shared Studio lane. Matching on boothId first and falling
            // back to the stored name means older reservations written before
            // boothId was recorded still land somewhere sensible.
            if (activeView === 'booths') {
                const col = (columns || []).find((c: any) =>
                    c.id === r.boothId || (r.boothName && c.name === r.boothName));
                if (col && map.has(col.id)) {
                    map.get(col.id)!.push({
                        id:        `resv-col-${r.id}-${curIso}`,
                        itemType:  'event',
                        type:      'reservation',
                        title:     `${r.status === 'pending_payment' ? 'Holding' : isHourly ? 'Hourly' : 'Day'} rental — ${r.name || 'Guest'}`,
                        name:      r.name || 'Guest',
                        startTime: start.toISOString(),
                        endTime:   end.toISOString(),
                        allDay:    !isHourly,
                        staffIds:  [], checklist: [], guestCount: 0,
                        notes:     [r.phone, r.paymentStatus === 'unpaid' ? 'unpaid' : null].filter(Boolean).join(' · '),
                        location:  r.boothName || '',
                        status:    r.status,
                        guestName: r.name || 'Guest',
                        boothName: r.boothName || null,
                        bookingType: isHourly ? 'hourly' : 'daily',
                        isReservation: true,
                        isTentative: r.status === 'pending_payment',
                    } as any);
                }
            }
        });
    }

    events?.filter(e => isSameDay(safeDate(e.startTime), targetDateStart)).forEach(e => {
        // Your own family hold: you see the plan itself (below), your team sees "Away".
        if ((e as any).lifeOwner && (e as any).lifeOwner === currentUser?.uid) return;
        const targetStaffIds = e.staffIds || [];
        const isGlobal = targetStaffIds.length === 0 || targetStaffIds.includes('all');
        if (isGlobal) {
            // An event's own hold (lib/event-block) isn't drawn again in the business column: the event's card is there.
            if (map.has('business') && !(e as any).isStudioEventBlock) map.get('business')!.push({ ...e, itemType: 'event' } as any);
            if (e.type === 'blocked' && activeView === 'staff') {
                columns.forEach(col => {
                    if (col.id !== 'business' && map.has(col.id)) map.get(col.id)!.push({ ...e, itemType: 'event', isSecondary: true } as any);
                });
            }
        } else if (activeView === 'staff') {
            targetStaffIds.forEach(sid => { if (map.has(sid)) map.get(sid)!.push({ ...e, itemType: 'event' } as any); });
        }
    });

    if (activeView === 'staff' && myStaffId && map.has(myStaffId)) {
        const people = new Map((lifePeople || []).map((p: any) => [p.id, p]));
        (lifePlans || []).filter((p: any) => p && (p.allDay ? p.date === format(targetDateStart, 'yyyy-MM-dd') : isSameDay(safeDate(p.start), targetDateStart))).forEach((p: any) => {
            const who: any = people.get(p.personId);
            // On the grid an all-day plan is a short band at the top of the day; a timed one starts when you leave.
            const top = startOfDay(targetDateStart);
            // A plan from a calendar linked in another business holds time there, not here.
            const elsewhere = !!p.tenantId && p.tenantId !== tenantId;
            map.get(myStaffId)!.push({ ...p, id: `life-${p.id}`, planId: p.id, itemType: 'life', staffId: myStaffId, personName: who?.name || '', tone: who?.tone || 'soft',
              ...(elsewhere ? { holds: false, elsewhere: true } : {}),
              startTime: p.allDay ? top.toISOString() : (p.leaveBy || p.start), endTime: p.allDay ? new Date(top.getTime() + 30 * 60000).toISOString() : p.end } as any);
        });
    }

    // A resident renter's leased hours are not a booking, but they are the
    // single biggest reason a space cannot be sold. Shown only in BOOTHS view,
    // where "why is this column full" is the question being asked. Without it
    // an empty-looking column reads as sellable when it is already somebody's.
    if (activeView === 'booths') {
        const dow = targetDateStart.getDay();
        (plannerLeasesRaw || []).forEach((l: any) => {
            if (!['active', 'on_leave', 'pending_signature'].includes(String(l?.status))) return;
            const slot = l.scheduleSlot;
            const col = (columns || []).find((c: any) => c.id === l.boothId);
            if (!col || !map.has(col.id)) return;
            // No scheduleSlot at all means a full-time lease: the space is
            // theirs every day, which is exactly what an all-day block says.
            const wholeDay = !slot || !Array.isArray(slot.days) || slot.days.length === 0;
            if (!wholeDay && !slot.days.includes(dow)) return;
            const st = new Date(targetDateStart);
            const en = new Date(targetDateStart);
            if (!wholeDay && slot.startTime && slot.endTime) {
                const [sh, sm] = String(slot.startTime).split(':').map(Number);
                const [eh, em] = String(slot.endTime).split(':').map(Number);
                st.setHours(sh || 0, sm || 0, 0, 0);
                en.setHours(eh || 23, em || 59, 0, 0);
            } else {
                st.setHours(0, 0, 0, 0);
                en.setHours(23, 59, 0, 0);
            }
            map.get(col.id)!.push({
                id: `lease-${l.id}-${col.id}`,
                itemType: 'event', type: 'blocked',
                title: `Leased — ${l.renterName || 'resident renter'}`,
                name: `Leased — ${l.renterName || 'resident renter'}`,
                startTime: st.toISOString(), endTime: en.toISOString(),
                allDay: wholeDay || !slot.startTime,
                staffIds: [], checklist: [], guestCount: 0,
                notes: 'Resident lease — not available to rent',
                location: col.name || '', status: 'confirmed',
                isSecondary: true, isLeaseHold: true,
            } as any);
        });
    }

    // Maintenance blocks propagate exactly like global blocked events: the
    // Studio lane gets the primary item, the matching resource column gets
    // it in resources view, and in the staff view the people booked at that
    // station today get a secondary copy, so nobody plans a day around a space
    // they can't use, without repeating it down every column.
    maintenanceToday.forEach((mi) => {
        const start = new Date(targetDateStart); start.setHours(9, 0, 0, 0);
        const end = new Date(targetDateStart); end.setHours(17, 0, 0, 0);
        const base = {
            id: `maint-${mi.kind}-${mi.id}`,
            itemType: 'event', type: 'blocked',
            title: mi.title, name: mi.title,
            startTime: start.toISOString(), endTime: end.toISOString(),
            allDay: true, staffIds: [], checklist: [], guestCount: 0,
            notes: mi.detail, location: '', status: mi.status,
            isMaintenance: true,
        } as any;
        if (map.has('business')) map.get('business')!.push(base);
        if (activeView === 'resources' && mi.resourceId && map.has(mi.resourceId)) {
            map.get(mi.resourceId)!.push({ ...base, isSecondary: true });
        }
        // A space out of service cannot be rented either — the booths lane
        // needs the same warning the resources lane gets.
        if (activeView === 'booths' && mi.resourceId && map.has(mi.resourceId)) {
            map.get(mi.resourceId)!.push({ ...base, isSecondary: true });
        }
        // In the staff view, only the people booked at that station today get the copy, not everyone.
        if (activeView === 'staff' && mi.resourceId) {
            const atIt = new Set(dayAppointmentsForCols.filter((a: any) => a.resourceId === mi.resourceId || a.stationId === mi.resourceId).map((a: any) => a.staffId));
            columns.forEach(col => {
                if (col.id !== 'business' && atIt.has(col.id) && map.has(col.id)) map.get(col.id)!.push({ ...base, isSecondary: true });
            });
        }
    });

    map.forEach(items => items.sort((a, b) => safeDate(a.startTime || a.dueDate).getTime() - safeDate(b.startTime || b.dueDate).getTime()));
    return map;
  }, [currentDate, appointments, shownAppointments, pendingMove, columns, activeView, showCancelled, plannerLeasesRaw, billInstances, billDefinitions, events, studioEventsToday, toursToday, interviewsToday, rentItemsToday, reservationsToday, maintenanceToday, staffBlocksRaw, lifePlans, lifePeople, myStaffId, currentUser?.uid, tenantId]);

  const { layerOn, canLayer, setLayerOn } = useProfitabilityVisibility();
  // The owner's money layer (board PL-09): for the owner and anyone the owner lets see money (Team, "Sees money"), each
  // switching it for themselves from More (it never changes the owner's choice). Off, or for anyone else, no money shows
  // anywhere on the planner and nothing else moves.
  const moneyLayer = !!layerOn;
  const moneyToggle: [string, () => void][] = canLayer ? [[layerOn ? 'Hide visit profit' : 'Show visit profit', () => setLayerOn(!layerOn)]] : [];


  /* TODAY, not this week. The weekly sheet answers "how is the week going";
   * somebody staring at a day wants "is this day worth what it looks like",
   * and should not have to open anything to find out. Same visibility flag as
   * the ticket on the card — money follows authority, consistently. */
  const dayPulse = useMemo(() => {
    if (!layerOn) return null;
    const dayStart = startOfDay(currentDate);
    // (A renter's booking is theirs: never in the business's day total.)
    const live = (appointments || []).filter(a =>
      isSameDay(safeDate(a.startTime), dayStart) && !isDeadAppointment(a) && !isRenterVisit(a, (allStaff || []).find((x: any) => x.id === (a as any).staffId)));
    if (live.length === 0) return null;

    let booked = 0;
    let net = 0;
    let bookedMinutes = 0;

    live.forEach((a: any) => {
      const svc = (services || []).find((s: any) => s.id === a.serviceId);
      const price = bookedPriceOf(a, services || []);
      booked += price;

      const start = safeDate(a.startTime);
      const end = safeDate(a.endTime);
      if (start && end) bookedMinutes += Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));

      if (price > 0 && svc) {
        const assigned = (allStaff || []).find((s: any) => s.id === a.staffId);
        try {
          const r = computeServiceProfitability(svc, a, assigned, inventory || [], hourlyRate(selectedTenant), price);
          net += Number(r.margin || 0);
        } catch {
          /* one unpriceable service must not blank the whole strip */
        }
      }
    });

    /* Capacity is the columns actually on the floor today, not a fixed
     * number of hours — a day with two providers cannot be judged against a
     * day with five. */
    const providerCount = Math.max(1, (columns || []).filter((c: any) => !c.isBusiness).length);
    const availableMinutes = providerCount * 8 * 60;

    return { booked, net, bookedMinutes, availableMinutes };
  }, [layerOn, appointments, services, allStaff, inventory, selectedTenant, currentDate, columns]);

  // The planner's money records: this week and last (for "last week at this point"), not the whole history.
  const txWeekKey = startOfWeek(currentDate).getTime();
  const [txFrom, txTo] = useMemo(() => [new Date(txWeekKey - 7 * 864e5), new Date(txWeekKey + 7 * 864e5)], [txWeekKey]);
  const { transactions } = useTransactionsInRange(txFrom, txTo);
  // The day's average visit spend: booked, and taken at checkout, each with what it's out of (lib/visit-economics).
  const avs = useMemo(() => (moneyLayer ? dayAvs(dayAppointments.filter((a: any) => agendaProvider === 'all' || providersOf(a).includes(agendaProvider)),
    (a: any) => bookedPriceOf(a, services || []), transactions || [], (a: any) => isRenterVisit(a, (allStaff || []).find((x: any) => x.id === a.staffId))) : null), [moneyLayer, dayAppointments, agendaProvider, services, transactions, allStaff]);

  // "This week" (lib/week-numbers): taken, still booked, goal, last week at this point, and the week's share of the bills.
  const weekNums = useMemo(() => {
    const ws = startOfWeek(currentDate); const team = (allStaff || []).filter((st: any) => st.role !== 'renter' && onTeam(st));
    // (Which days are open, so a goal set by weekday adds up each open day's own: lib/daily-goal.)
    const openWeekdays = Array.from({ length: 7 }, (_, k) => addDays(ws, k)).filter((d) => !dayInfo(d, appointments || [], team).closed).map((d) => d.getDay());
    return weekNumbers({ weekStart: ws, transactions: transactions || [], appointments: appointments || [], services: services || [], billDefinitions: billDefinitions || [], tenant: selectedTenant, openDays: openWeekdays.length, openWeekdays });
  }, [transactions, appointments, services, billDefinitions, currentDate, selectedTenant, allStaff]);

  // The week's one number (canvas PL-15; api/floor-week): what this week has to cover, the account owner's alone since
  // their pay is in it. Booked is the planner's own count (lib/week-numbers): with others on the team taking bookings,
  // only the owner's own visits and takings, as the floor counts the owner's pace.
  const isAccountOwner = !!currentUser?.uid && (selectedTenant as any)?.userId === currentUser.uid;
  const coverWeek = format(startOfWeek(currentDate), 'yyyy-MM-dd');
  const [weekCoverData, setWeekCoverData] = useState<any>(null);
  useEffect(() => {
    if (!isAccountOwner || !tenantId) { setWeekCoverData(null); return; }
    let off = false;
    (async () => {
      const { getAuth } = await import('firebase/auth'); const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
      const r = await fetch('/api/floor-week', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, weekStart: coverWeek }) })
        .then((x) => x.json()).catch(() => null);
      if (!off) setWeekCoverData(r?.ok && r.cover ? r : null);
    })();
    return () => { off = true; };
  }, [isAccountOwner, tenantId, coverWeek]);
  const coverView: CoverView | null = useMemo(() => {
    // (Only the week on screen: while the next week's number is on its way, none.)
    if (!weekCoverData?.cover || weekCoverData.weekStart !== coverWeek) return null;
    const ws = startOfWeek(currentDate); const s0 = ws.getTime(); const s1 = addDays(ws, 7).getTime(); const mine = String(weekCoverData.staffId || '');
    const inWeek = (appointments || []).filter((a: any) => { const t = safeDate(a.startTime).getTime(); return t >= s0 && t < s1 && !['cancelled', 'declined'].includes(String(a.status)); });
    // (Anyone else's visits or takings this week, walk-ins too: then only hers are counted.)
    const takenBy = (transactions || []).filter((t: any) => { const d = safeDate(t.date).getTime(); return d >= s0 && d < s1 && t.type === 'income' && t.staffId; });
    const onlyMine = !!mine && (inWeek.some((a: any) => a.staffId && String(a.staffId) !== mine) || takenBy.some((t: any) => String(t.staffId) !== mine));
    const ap = onlyMine ? (appointments || []).filter((a: any) => String(a.staffId || '') === mine) : (appointments || []);
    const tx = onlyMine ? (transactions || []).filter((t: any) => String(t.staffId || '') === mine) : (transactions || []);
    const n = weekNumbers({ weekStart: ws, transactions: tx, appointments: ap, services: services || [], billDefinitions: [], tenant: selectedTenant, openDays: 0 });
    const per = dayTotals({ weekStart: ws, transactions: tx, appointments: ap, services: services || [] });
    // (A bill's day as Bills reads it, lib/bills-join dayOf: a plain date, or midnight UTC as the nightly makes them, is
    // that day; anything else, the day where the business is. Never the browser's clock, which would move it a day.)
    const zone = tenantTimeZone(selectedTenant);
    const billDay = (bi: any) => { const v = bi?.dueDate; let str = ''; try { str = typeof v === 'string' ? v : safeDate(v).toISOString(); } catch { return ''; }
      if (/^\d{4}-\d{2}-\d{2}/.test(str) && (str.length === 10 || /T00:00:00(\.000)?Z$/.test(str))) return str.slice(0, 10);
      const t = Date.parse(str); return isNaN(t) ? '' : bi?.generatedBy === 'bill-scheduler' ? new Date(t).toISOString().slice(0, 10) : ymdIn(new Date(t), zone); };
    const days = per.map((amount, i) => { const d = addDays(ws, i); const key = format(d, 'yyyy-MM-dd');
      const due = (billInstances || []).map((bi: any) => ({ bi, def: (billDefinitions || []).find((x: any) => x.id === bi.billDefinitionId) }))
        .filter(({ bi, def }) => def && def.context !== 'Personal' && billDay(bi) === key).map(({ def }) => String(def?.name || 'A bill'));
      // (A cost paid every week, on its day, when Bills doesn't have it that day yet.)
      const weekly = weekCoverData.cover.parts.filter((p: any) => p.weekday === d.getDay()).map((p: any) => String(p.label));
      return { date: d, amount, bills: [...new Set([...due, ...weekly])] }; });
    return { cover: weekCoverData.cover, booked: n.projected, taken: n.taken, days, onlyMine };
  }, [weekCoverData, coverWeek, currentDate, appointments, transactions, services, selectedTenant, billInstances, billDefinitions]);

  // ── Visits from earlier days that were never finished — closed overnight, settled here (components/ops/LeftOpen) ──
  const leftOpenList = useLeftOpen(firestore, tenantId);
  const [leftOpenSheet, setLeftOpenSheet] = useState(false);

  const handleUpdateStatus = (id: string, isWalkIn: boolean, status: string, lateMinutes?: number) => {
    if (!firestore || !tenantId || !selectedTenant) return;
    const docRef = isWalkIn ? doc(firestore, 'tenants', tenantId, 'walkIns', id) : doc(firestore, 'tenants', tenantId, 'appointments', id);
    const tmhrValue = hourlyRate(selectedTenant);
    const premium = selectedTenant.lateInconveniencePremium || 0;

    if (status === 'running_late' && lateMinutes && !isWalkIn) {
        const apt = appointments?.find(a => a.id === id);
        if (apt) {
            const grace = selectedTenant.lateArrivalGracePeriod || 15;
            const autoCancel = selectedTenant.autoCancelLateArrivals === true;
            const primarySvc = services?.find(s => s.id === apt.serviceId);
            const addOns = (apt.addOnIds || []).map(aid => services?.find(s => s.id === aid)).filter(Boolean) as Service[];
            const totalDur = (primarySvc?.duration || 0) + addOns.reduce((sum, a) => sum + a.duration, 0);
            const totalPadding = (primarySvc?.padBefore || 0) + (primarySvc?.padAfter || 0);
            const fullSessionBlock = totalDur + totalPadding;
            const staffId = apt.staffId;
            let clash = null;

            if (staffId) {
                const theoreticalStart = addMinutes(safeDate(apt.startTime), lateMinutes);
                const theoreticalEnd = addMinutes(theoreticalStart, fullSessionBlock);
                const nextApt = (appointments || []).filter(a => a.staffId === staffId && a.id !== apt.id && (a.status === 'confirmed' || a.status === 'deposit_pending') && safeDate(a.startTime) > safeDate(apt.startTime)).sort((a, b) => safeDate(a.startTime).getTime() - safeDate(b.startTime).getTime())[0];
                if (nextApt) {
                    const nextService = services?.find(s => s.id === nextApt.serviceId);
                    const nextStartWithPad = subMinutes(safeDate(nextApt.startTime), nextService?.padBefore || 0);
                    if (theoreticalEnd > nextStartWithPad) clash = { nextApt, clashTime: format(nextStartWithPad, 'h:mm a') };
                }
            }

            if ((lateMinutes > grace && autoCancel) || clash) {
                const cancelReason = clash ? 'clash' : 'late';
                const overheadRecovery = (fullSessionBlock / 60) * tmhrValue;
                const materialRecovery = (primarySvc?.cost || 0) + addOns.reduce((sum, a) => sum + (a.cost || 0), 0);
                const fee = Number((overheadRecovery + materialRecovery).toFixed(2));
                const batch = writeBatch(firestore);
                batch.update(docRef, sanitizeForFirestore({ checkInStatus: 'auto_cancelled', status: 'cancelled', lateTimeMinutes: lateMinutes, cancellationReason: cancelReason, cancellationFeeApplied: fee }));
                if (fee > 0 && apt.clientId) batch.update(doc(firestore, 'tenants', tenantId, 'clients', apt.clientId), { outstandingBalance: increment(fee), unpaidFees: arrayUnion(sanitizeForFirestore({ feeId: nanoid(), appointmentId: apt.id, appointmentDate: safeDate(apt.startTime).toISOString(), feeAmount: fee, reason: `Profitable Auto-Cancel: ${clash ? 'Clash with next session' : 'Beyond grace period'} (${fullSessionBlock}m session block)` })) });
                batch.commit().then(() => toast({ variant: "destructive", title: clash ? "Conflict: Auto-Cancelled" : "Late: Auto-Cancelled", description: clash ? `Session block overlaps with session at ${clash.clashTime}.` : `Arrival of +${lateMinutes}m is beyond grace.` }));
                return;
            } else if (lateMinutes > grace) {
                const timeLostCost = (lateMinutes / 60) * tmhrValue;
                const fee = Number((timeLostCost + premium).toFixed(2));
                const batch = writeBatch(firestore);
                batch.update(docRef, sanitizeForFirestore({ checkInStatus: 'running_late', lateTimeMinutes: lateMinutes }));
                if (apt.clientId && fee > 0) batch.update(doc(firestore, 'tenants', tenantId, 'clients', apt.clientId), { outstandingBalance: increment(fee), unpaidFees: arrayUnion(sanitizeForFirestore({ feeId: nanoid(), appointmentId: apt.id, appointmentDate: safeDate(apt.startTime).toISOString(), feeAmount: fee, reason: `Dynamic Late Penalty: +${lateMinutes}m (Foundation Recovery + Premium)` })) });
                batch.commit().then(() => toast({ title: "Status Updated: Fee Applied", description: `Client accommodated with a $${fee.toFixed(2)} penalty.` }));
                return;
            }
        }
    }

    const updates: any = { checkInStatus: status };
    if (lateMinutes !== undefined) updates.lateTimeMinutes = lateMinutes;
    updateDocumentNonBlocking(docRef, updates);
    toast({ title: "Status Updated" });
  };

  const handleConfirmCancellation = async (data: any) => {
    if (!selectedAppointment || !firestore || !tenantId) return;
    const appointmentRef = doc(firestore, 'tenants', tenantId, 'appointments', selectedAppointment.id);
    const clientRef = doc(firestore, 'tenants', tenantId, 'clients', selectedAppointment.clientId);
    const currentClient = (clients || []).find(c => c.id === selectedAppointment.clientId);
    const now = new Date().toISOString();
    const { staffAuthHeader } = await import('@/lib/staff-fetch');
    const post = async (path: string, body: any) => { try { const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, ...body }) }); return await r.json(); } catch (e: any) { return { ok: false, error: String(e?.message || e) }; } };
    const who: 'client' | 'no_show' | 'studio' = data.cancellationAudit?.actorType === 'studio' ? 'studio' : data.reason === 'no-show' || data.cancellationAudit?.actorType === 'no_show' ? 'no_show' : 'client';
    // The card is really charged (it used to be recorded as paid without charging anything); a decline goes on their balance.
    // The charge writes the fee's one line in the books itself (named after the payment), under the category staff pay
    // and reports count: no-show → No-Show Revenue, late cancellation → Cancellation Fee. Nothing here writes a second.
    // No answer from the card processor is not a decline: nothing is saved, and asking again is the same charge.
    let intentId: string | null = null;
    if (data.chargeFee && data.feeAmount > 0 && data.paymentMethod === 'card_on_file') {
      let r: any = null; let status = 0;
      try { const res = await fetch('/api/stripe/charge-card', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, clientId: selectedAppointment.clientId, amountCents: Math.round(Number(data.feeAmount) * 100),
        description: `${who === 'no_show' ? 'Missed-appointment' : 'Late-cancellation'} fee`, category: who === 'no_show' ? 'No-Show Revenue' : 'Cancellation Fee', appointmentId: selectedAppointment.id, reason: data.reason, mode: 'auto', kind: 'deposit', onLost: 'refund' }) });
        status = res.status; r = await res.json().catch(() => null); } catch { r = null; }
      if (status < 500 && r?.ok && r.paymentIntentId) intentId = r.paymentIntentId;
      else if (!r || status >= 500 || r.unknown) { toast({ variant: 'destructive', title: 'The charge wasn’t confirmed', description: 'Stripe didn’t answer, so the charge may or may not have gone through. Nothing was saved. Try again in a couple of minutes: it won’t charge twice.' }); return; }
      else { data = { ...data, paymentMethod: 'add_to_balance' }; toast({ variant: 'destructive', title: 'The card didn’t go through', description: `$${Number(data.feeAmount).toFixed(2)} was added to what they owe instead.` }); }
    }
    // We cancelled: the deposit is refunded or kept as credit, as chosen.
    if (who === 'studio' && data.depositDisposition && selectedAppointment.clientId) {
      const r: any = await post('/api/stripe/studio-cancel-refund', { clientId: selectedAppointment.clientId, appointmentId: selectedAppointment.id, disposition: data.depositDisposition, staffId: data.cancellationAudit?.actorId || null, reason: data.reason, ...(data.additionalCreditCents ? { additionalCreditCents: data.additionalCreditCents } : {}) });
      if (!r?.ok) toast({ variant: 'destructive', title: 'The deposit wasn’t refunded', description: r?.error || 'Refund it from the client’s record.' });
    }
    const batch = writeBatch(firestore);
    // Each redemption is also copied into the business's redemption log, which the membership ledger watches live.
    const logRedemption = (ref: any, data: any) => { batch.set(ref, data); batch.set(doc(firestore, 'tenants', tenantId, 'redemptionLog', ref.id), { ...data, at: data.date || data.redeemedAt || new Date().toISOString(), clientPath: ref.path }); };

    batch.update(appointmentRef, sanitizeForFirestore({ status: 'cancelled', cancellationReason: data.reason, cancellationFeeApplied: data.feeAmount, cancellationPaymentStatus: data.paymentMethod === 'card_on_file' ? 'paid' : (data.paymentMethod === 'waived' ? 'waived' : 'unpaid') }));
    if (selectedAppointment.checkInToken) batch.set(doc(firestore, 'appointmentCheckIns', selectedAppointment.checkInToken), sanitizeForFirestore({ status: 'cancelled', cancellationReason: data.reason, tenantId }), { merge: true });
    if (selectedAppointment.checkInToken) batch.set(doc(firestore, 'tenants', tenantId, 'appointmentCheckIns', selectedAppointment.checkInToken), sanitizeForFirestore({ status: 'cancelled', cancellationReason: data.reason, tenantId }), { merge: true });

    // ── SIBLINGS OF THE SAME VISIT ──────────────────────────────────────────
    // A multi-provider visit is one appointment row per leg: colour with Ana,
    // then cut with Bea. Voiding one leg used to leave the others on the books,
    // so a client who cancelled still showed up as expected for her cut, her
    // chair stayed held, and her tech's day never freed up. The legs are one
    // visit and cancel together.
    //
    // A party is one row per guest. Those are different PEOPLE, so a guest
    // cancelling never touches anyone else — but voiding the ORGANIZER's row
    // voids the party, because that is what "cancel the party of five" means.
    // Nothing here is silent: the toast says exactly how many rows were voided.
    const siblingVisitId = (selectedAppointment as any).multiProviderGroupId || null;
    const partyId = (selectedAppointment as any).isPrimaryGroup ? ((selectedAppointment as any).groupBookingId || null) : null;
    const siblings = (siblingVisitId || partyId)
        ? (appointments || []).filter((s: any) => {
            if (s.id === selectedAppointment.id) return false;
            if (['cancelled', 'canceled', 'completed', 'no_show'].includes(String(s.status || ''))) return false;
            if (siblingVisitId && s.multiProviderGroupId === siblingVisitId) return true;
            if (partyId && s.groupBookingId === partyId) return true;
            return false;
        })
        : [];
    siblings.forEach((s: any) => {
        batch.update(doc(firestore, 'tenants', tenantId, 'appointments', s.id), sanitizeForFirestore({
            status: 'cancelled',
            cancellationReason: data.reason,
            cancelledWithAppointmentId: selectedAppointment.id,
        }));
        // set-with-merge, not update: a mirror that was never written would
        // fail the whole batch and take the real cancellation down with it.
        if (s.checkInToken) {
            batch.set(doc(firestore, 'appointmentCheckIns', s.checkInToken), sanitizeForFirestore({ status: 'cancelled', cancellationReason: data.reason, tenantId }), { merge: true });
            batch.set(doc(firestore, 'tenants', tenantId, 'appointmentCheckIns', s.checkInToken), sanitizeForFirestore({ status: 'cancelled', cancellationReason: data.reason, tenantId }), { merge: true });
        }
    });

    // A fee charged to the card above is in the books already (the charge wrote its line); one not charged is owed.
    if (data.chargeFee && data.feeAmount > 0) {
        if (data.paymentMethod === 'add_to_balance') {
            batch.update(clientRef,{ unpaidFees: arrayUnion(sanitizeForFirestore({ feeId: nanoid(), appointmentId: selectedAppointment.id, appointmentDate: safeDate(selectedAppointment.startTime).toISOString(), feeAmount: data.feeAmount, reason: `Late Cancellation: ${data.reason.replace('_', ' ')}`, staffId: selectedAppointment.staffId })), outstandingBalance: increment(data.feeAmount) });
        }
    }

    if (currentClient && (data.reason === 'late' || data.reason === 'no-show' || data.reason === 'client_request')) {
        const isLateOrNoShow = data.reason === 'late' || data.reason === 'no-show';
        if (currentClient.activeMembershipId) {
            const membership = (memberships || []).find(m => m.id === currentClient.activeMembershipId);
            const shouldForfeit = (data.reason === 'no-show' && membership?.forfeitOnNoShow) || (data.reason === 'late' && membership?.forfeitOnLateCancel);
            if (shouldForfeit) {
                const perkId = selectedAppointment.serviceId;
                const currentUsage = currentClient.subscription?.perkUsage || {};
                batch.update(clientRef, { 'subscription.perkUsage': { ...currentUsage, [perkId]: (currentUsage[perkId] || 0) + 1 }, 'subscription.perkLastUsed': now });
                const redemptionRef = doc(collection(firestore, `tenants/${tenantId}/clients/${currentClient.id}/redemptions`));
                logRedemption(redemptionRef, sanitizeForFirestore({ id: redemptionRef.id, clientId: currentClient.id, type: 'membership', offeringId: membership!.id, offeringName: membership!.name, serviceId: selectedAppointment.serviceId, serviceName: services.find(s => s.id === selectedAppointment.serviceId)?.name || 'Service', date: now, staffId: currentUser?.uid, isForfeit: true }));
            }
        }
        const activePack = currentClient.activePackages?.find(p => { const pkgDef = (packages || []).find(pkg => pkg.id === p.packageId); return pkgDef?.serviceId === selectedAppointment.serviceId; });
        if (activePack && isLateOrNoShow) {
            const nextPackages = currentClient.activePackages!.map(p => p.packageId === activePack.packageId ? { ...p, sessionsRemaining: p.sessionsRemaining - 1 } : p).filter(p => p.sessionsRemaining > 0);
            batch.update(clientRef, { activePackages: nextPackages });
            const redemptionRef = doc(collection(firestore, `tenants/${tenantId}/clients/${currentClient.id}/redemptions`));
            const pkgDef = packages.find(pkg => pkg.id === activePack.packageId);
            logRedemption(redemptionRef, sanitizeForFirestore({ id: redemptionRef.id, clientId: currentClient.id, type: 'package', offeringId: activePack.packageId, offeringName: pkgDef?.name || 'Package', serviceId: selectedAppointment.serviceId, serviceName: services.find(s => s.id === selectedAppointment.serviceId)?.name || 'Service', date: now, staffId: currentUser?.uid, isForfeit: true }));
        }
    }

    try {
        await batch.commit();
        // The client is told, in the business's own policy wording (lib/cancel-notice) — this sheet used to tell nobody.
        const fee = data.chargeFee ? Number(data.feeAmount) || 0 : 0;
        const outcome = { who, feeDollars: who === 'studio' ? 0 : Number(data.feeAmount) || 0, collected: !fee && Number(data.feeAmount) > 0 ? 'waived' : intentId ? 'card' : 'balance',
          deposit: who === 'studio' && data.depositDisposition ? { outcome: data.depositDisposition === 'refund' ? 'refund' : 'store_credit', dollars: 0 } : null };
        const clientFirst = String(selectedAppointment.clientName || 'The client').split(' ')[0];
        // (Where messages open first, their message opens to change before it goes: board MS-01.)
        if (lateOpensFirst(selectedTenant, role, currentUser?.uid)) {
          setCancelFirst({ appointmentId: selectedAppointment.id, outcome, first: clientFirst });
          toast({ title: `${clientFirst}’s visit is canceled`, description: `${siblings.length > 0 ? `${siblings.length} linked ${siblings.length === 1 ? 'booking' : 'bookings'} on the same visit ${siblings.length === 1 ? 'was' : 'were'} canceled too. ` : ''}Their message is open to send.` });
          setIsCancelDialogOpen(false); setIsDetailsOpen(false); return;
        }
        const tell: any = await post('/api/appointments/cancel-notify', { appointmentId: selectedAppointment.id, outcome });
        const told = toldBy(tell);
        toast({
            title: `${clientFirst}’s visit is canceled`,
            description: `${siblings.length > 0 ? `${siblings.length} linked ${siblings.length === 1 ? 'booking' : 'bookings'} on the same visit ${siblings.length === 1 ? 'was' : 'were'} canceled too. ` : ''}${told ? `${clientFirst} has been sent the details, any fee, and how to book again.` : `${clientFirst} couldn’t be messaged because there’s no email or mobile number on file, so please let them know another way.`} The time is free again.`,
            ...(told ? {} : { variant: 'destructive' as const }),
        });
    } catch (e) {
        toast({ variant: 'destructive', title: 'That didn’t save. Please try again.' });
    }
    setIsCancelDialogOpen(false);
    setIsDetailsOpen(false);
  };

  // Takes a visit or its id: cards pass the visit, the sheet and panels pass the id.
  const handleStartService = (x: string | { id: string }) => {
    const id = typeof x === 'string' ? x : x?.id;
    if (!firestore || !tenantId || !appointments || !id) return;
    const now = new Date().toISOString();
    const appointment = appointments.find(a => a.id === id);
    if (!appointment) return;
    // The same readiness check as the visit sheet, from every Start button (cards, the side panel, Now, the menu).
    const blocked = startBlocker(appointment, (services || []).find((s: any) => s.id === appointment.serviceId), (clients || []).find((c: any) => c.id === appointment.clientId), undefined, selectedTenant);
    if (blocked) { toast({ variant: 'destructive', title: 'Not ready to start', description: `${blocked}. Open the visit to sort it out.` }); return; }
    const batch = writeBatch(firestore);
    // (Who started it goes on the visit's activity timeline, lib/visit-activity.)
    const startedBy = { id: String(me || '') || null, name: (allStaff || []).find((m: any) => m.id === me)?.name || currentUser?.displayName || null };
    batch.update(doc(firestore, 'tenants', tenantId, 'appointments', id), { status: 'servicing', actualStartTime: now, startedBy });
    if (appointment.checkInToken) batch.set(doc(firestore, 'appointmentCheckIns', appointment.checkInToken), { status: 'servicing', tenantId }, { merge: true });
    if (appointment.staffId) batch.set(doc(firestore, 'tenants', tenantId, 'staff', appointment.staffId), { status: 'busy' }, { merge: true });
    batch.commit();
  };

  const handleFinishService = (apt: Appointment) => { setSelectedAppointment(apt); setIsTechnicianReviewOpen(true); };

  /**
   * Prints the guest ticket.
   *
   * The appointment document stores IDs, not names — there is no serviceName and
   * no price on it — so everything the ticket displays is resolved here from the
   * collections this page already holds in memory, and handed to the printer as
   * plain strings. `onPrintTicket` is called with the appointment alone, which is
   * why this resolution cannot live in the caller.
   */
  const handlePrintTicket = useCallback((aptArg: any) => {
    // Prefer the live copy from state: the row a card was rendered with can be a
    // few seconds stale, and the check-in status is exactly what changes.
    const apt = (appointments || []).find((a: any) => a?.id === aptArg?.id) || aptArg;
    if (!apt) return;

    const client = (clients || []).find((c: any) => c.id === apt.clientId) || null;
    const service = (services || []).find((s: any) => s.id === apt.serviceId) || null;
    const provider = (allStaff || []).find((s: any) => s.id === apt.staffId) || null;

    // Tiered pricing, resolved the same way the checkout resolves it, so the
    // ticket never quotes a price the register will not charge.
    const tierPrice = (service as any)?.serviceTiers?.find(
      (t: any) => t.tierId === (provider as any)?.pricingTierId
    )?.price;
    const dollars = tierPrice ?? (service as any)?.price;
    const priceCents = typeof dollars === 'number' && isFinite(dollars) ? Math.round(dollars * 100) : null;

    const addOnNames = ((apt.addOnIds || []) as string[])
      .map((id) => (services || []).find((s: any) => s.id === id)?.name)
      .filter((n): n is string => !!n);

    const resourceNames = ((apt.requiredResourceIds || []) as string[])
      .map((id) => (resourcesData || []).find((r: any) => r.id === id)?.name)
      .filter((n): n is string => !!n);

    // Lounge orders for THIS visit only, and never a cancelled one.
    const amenities = (refreshmentRequests || [])
      .filter((r: any) => r && r.appointmentId && r.appointmentId === apt.id)
      .filter((r: any) => !['cancelled', 'canceled', 'recalled'].includes(String(r.status || '').toLowerCase()))
      .map((r: any) => ({ name: r.itemName || 'Amenity', quantity: safeNumber(r.quantity || 1) || 1, status: r.status || null }));

    const t: any = selectedTenant || {};
    const opened = printAppointmentTicket(apt, {
      studioName: t.name || null,
        accent: pageAccent(t) || t.brandColor || null, logoUrl: t.logoUrl || t.bookingPageSettings?.cfPageConfig?.logoUrl || null,   // the Studio look, in their colours
      studioPhone: t.phone || null,
      studioEmail: t.email || null,
      studioAddress: t.address || null,
      clientName: (client as any)?.name || null,
      clientPhone: (client as any)?.phone || null,
      serviceName: (service as any)?.name || null,
      addOnNames,
      staffName: (provider as any)?.name || null,
      resourceNames,
      priceCents,
      amenities,
      origin: typeof window !== 'undefined' ? window.location.origin : null,
    });

    // A blocked popup is silent — without this the owner presses Print and
    // nothing at all appears to happen.
    if (!opened) {
      toast({
        variant: 'destructive',
        title: 'Allow popups to print',
        description: 'Your browser blocked the ticket window. Allow popups for this site, then press Print again.',
      });
    }
  }, [appointments, clients, services, allStaff, resourcesData, refreshmentRequests, selectedTenant, toast]);

  /**
   * Marks a guest as arrived from the front desk.
   *
   * Only the top-level `appointmentCheckIns` mirror is written here, never the
   * scoped `tenants/{id}/appointmentCheckIns` copy — that one is `allow write: if
   * false` in firestore.rules, so touching it would fail the whole batch and the
   * check-in would silently not happen.
   */
  const handleDeskCheckIn = useCallback((aptArg: any) => {
    if (!firestore || !tenantId || !aptArg?.id) return;
    const apt = (appointments || []).find((a: any) => a?.id === aptArg.id) || aptArg;
    const now = new Date().toISOString();
    const batch = writeBatch(firestore);
    const fields = arrivalFields(apt, 'planner', now);
    batch.update(doc(firestore, 'tenants', tenantId, 'appointments', apt.id), fields);
    if (apt.checkInToken) {
      batch.set(doc(firestore, 'appointmentCheckIns', apt.checkInToken), { ...fields, tenantId }, { merge: true });
    }
    // Their provider is nudged once it's saved, unless they checked the client in themselves (the server knows who's
    // asking): buzzed at once, and they can answer (lib/arrival-nudge).
    const wasHere = apt.checkInStatus === 'arrived';
    batch.commit()
      .then(() => { if (!wasHere) void arrivalCall({ tenantId, appointmentId: apt.id, action: 'tell', via: 'planner' });
        toast({ title: 'Checked in', description: `${(clients || []).find((c: any) => c.id === apt.clientId)?.name || 'Guest'} is marked as arrived.` }); })
      .catch(() => toast({ variant: 'destructive', title: 'Check-in failed', description: 'The arrival was not saved. Try again.' }));
  }, [firestore, tenantId, appointments, clients, toast]);

  const handleUpdateAppointment = (apt: Appointment) => {
    if (!firestore || !tenantId) return;
    updateDocumentNonBlocking(doc(firestore, 'tenants', tenantId, 'appointments', apt.id), apt);
    if (apt.checkInToken) updateDocumentNonBlocking(doc(firestore, 'appointmentCheckIns', apt.checkInToken), publicVisitCopy({ ...apt, tenantId }));   // the copy is token-readable: safe fields only
    setIsEditAppointmentOpen(false);
    toast({ title: "Session Updated" });
  };

  const handleOverrideConfirm = async (staffId: string, reason: string) => {
    if (!selectedAppointment || !firestore || !tenantId) return;
    const batch = writeBatch(firestore);
    batch.update(doc(firestore, 'tenants', tenantId, 'appointments', selectedAppointment.id), { status: 'confirmed', checkInStatus: 'pending', overrideReason: reason, overriddenBy: staffId, cancellationReason: deleteField() as any, cancellationFeeApplied: 0 });
    if (selectedAppointment.checkInToken) batch.set(doc(firestore, 'appointmentCheckIns', selectedAppointment.checkInToken), { status: 'confirmed', checkInStatus: 'pending', tenantId }, { merge: true });
    try {
        await batch.commit();
        setIsOverrideOpen(false);
        setIsDetailsOpen(false);
        toast({ title: "Cancellation Overridden" });
    } catch (e) {
        toast({ variant: 'destructive', title: "Override Failed" });
    }
  };

  const handleSendToFrontDesk = (appointmentId: string, checkoutState: AppointmentCheckoutState) => {
    if (!firestore || !tenantId) return;
    const apt = (appointments || []).find(a => a.id === appointmentId);
    if (!apt) return;
    const batch = writeBatch(firestore);
    const cs: any = checkoutState;
    if (cs.saveAsCustomFormula && cs.customFormulaName && apt.clientId) {
        const newFormula: CustomFormula = { id: nanoid(), name: cs.customFormulaName, date: new Date().toISOString(), items: cs.formula || [], notes: cs.reviewNotes };
        batch.update(doc(firestore, 'tenants', tenantId, 'clients', apt.clientId), { customFormulas: arrayUnion(sanitizeForFirestore(newFormula)) });
    }
    // One hand-off for every screen (lib/part-handoff): log, note, who's busy or free, ready to pay only when all parts are done.
    const { allDone } = writePartHandoff(batch, firestore, tenantId, apt, checkoutState);
    batch.commit().then(() => { toast({ title: allDone ? "Service Finished" : "Part Completed", description: allDone ? "Ready for checkout." : "Hand-off confirmed." }); setIsTechnicianReviewOpen(false); setIsDetailsOpen(false); })
      .catch(() => toast({ variant: 'destructive', title: 'Hand-off not saved', description: 'Try again.' }));
  };

  const cancelledToday = useMemo(
    () => shownAppointments.filter(a =>
      isSameDay(safeDate(a.startTime), startOfDay(currentDate)) && isDeadAppointment(a)).length,
    [shownAppointments, currentDate],
  );

  const liveSelectedAppointment = useMemo(() => (selectedAppointment ? ((appointments || []).find((a: any) => a.id === selectedAppointment.id) || selectedAppointment) : null), [selectedAppointment, appointments]);
  // On a phone the planner is hidden while a visit is open as its own page; when it shows again, the day goes back to
  // where you were (a hidden scroll box can lose its place).
  const [placeAgain, setPlaceAgain] = useState(0); const visitWasOpen = useRef(false);
  const phoneVisitOpen = !!isMobile && isDetailsOpen && !!liveSelectedAppointment;
  useEffect(() => { if (visitWasOpen.current && !phoneVisitOpen) setPlaceAgain((n) => n + 1); visitWasOpen.current = phoneVisitOpen; }, [phoneVisitOpen]);

  const awaitingUpcoming = useMemo(() => {
    const floor = startOfDay(new Date()).getTime();
    return shownAppointments
      .filter(a => isAwaitingApproval(a) && safeDate(a.startTime).getTime() >= floor)
      .sort((a, b) => safeDate(a.startTime).getTime() - safeDate(b.startTime).getTime());
  }, [shownAppointments]);

  const jumpToNextAwaiting = useCallback(() => {
    if (awaitingUpcoming.length === 0) return;
    const idx = awaitingCursor % awaitingUpcoming.length;
    const target = awaitingUpcoming[idx];
    setAwaitingCursor(idx + 1);
    const when = safeDate(target.startTime);
    if (!isSameDay(when, currentDate)) setCurrentDate(when);
    if (activeView === 'staff' && target.staffId) setMobileSelectedColumnId(target.staffId);
    setFocusId(target.id);
  }, [awaitingUpcoming, awaitingCursor, currentDate, activeView]);

  const revealCancelled = useCallback(() => {
    const next = !showCancelled;
    setShowCancelled(next);
    if (!next) { setFocusId(null); return; }
    const first = (appointments || [])
      .filter(a => isSameDay(safeDate(a.startTime), startOfDay(currentDate)) && isDeadAppointment(a))
      .sort((a, b) => safeDate(a.startTime).getTime() - safeDate(b.startTime).getTime())[0];
    if (first) setFocusId(first.id);
  }, [showCancelled, appointments, currentDate]);

  const authorityPolicy = useMemo(
    () => (selectedTenant as any)?.appointmentAuthority || null,
    [selectedTenant],
  );

  /* The same resolution the server runs, so the button says the right word
   * before the round trip. The server is still the one that enforces it. */
  const myAuthority = useMemo(() => {
    const me = (allStaff || []).find((s: any) => s.id === currentUser?.uid || s.userId === currentUser?.uid);
    return resolveAuthority({
      isManager: can('bookings.manage') || (me as any)?.role === 'manager',
      employmentModel: (me as any)?.employmentModel || null,
      decisionAuthority: (me as any)?.decisionAuthority || null,
      role: (me as any)?.role || null,
      policy: authorityPolicy,
    });
  }, [allStaff, currentUser, role, authorityPolicy]);

  const decidingStaffName = useMemo(() => {
    const me = (allStaff || []).find((s: any) => s.id === currentUser?.uid || s.userId === currentUser?.uid);
    return me?.name || selectedTenant?.name || 'The studio';
  }, [allStaff, currentUser, selectedTenant]);

  const reportDecision = useCallback((res: any, okTitle: string) => {
    if (res.ok) { toast({ title: okTitle, description: res.message }); return; }
    if (res.alreadyStatus) {
      toast({ title: 'Already answered', description: `Nothing changed — this one is ${String(res.alreadyStatus).replace(/_/g, ' ')}.` });
      return;
    }
    toast({ variant: 'destructive', title: res.reason });
  }, [toast]);

  // An online group or multi-service request is answered together: accept one part → every requested part is accepted,
  // guests first and the organiser last (the organiser's part carries the group's deposit, so it's the one that asks for money).
  const linkedParts = useCallback((apt: any) => { const key = apt?.groupId ? 'groupId' : apt?.visitId ? 'visitId' : null; if (!key || !apt?.onlineGroupRequest) return [apt];
    const all = (appointments || []).filter((x: any) => x[key] === apt[key] && (x.status === 'requested' || x.approvalStatus === 'pending'));
    return [...all.filter((x: any) => x.groupRole !== 'organizer' && x.visitStep !== 0), ...all.filter((x: any) => x.groupRole === 'organizer' || x.visitStep === 0)]; }, [appointments]);
  const handleApproveRequest = useCallback(async (apt: any) => {
    const parts = linkedParts(apt); let res: any = null;
    for (const part of parts.length ? parts : [apt]) res = await approveBooking(firestore, tenantId, part, currentUser?.uid, selectedTenant?.name, decidingStaffName);
    reportDecision(res, parts.length > 1 ? `Group of ${parts.length} accepted` : 'Request accepted');
    return res;
  }, [firestore, tenantId, currentUser, selectedTenant, decidingStaffName, reportDecision, linkedParts]);

  const handleReportIssue = useCallback(async (code: string, note: string) => {
    if (!issueFor) return;
    setIssueBusy(true);
    try {
      const me = (allStaff || []).find((s: any) => s.id === currentUser?.uid || s.userId === currentUser?.uid);
      const res = await raiseIssue(firestore, tenantId, issueFor, code, note, {
        uid: currentUser?.uid,
        name: decidingStaffName,
        role: (me as any)?.role || role || null,
        isManager: can('bookings.manage'),
      }, authorityPolicy, allStaff || [], (selectedTenant as any)?.userId || null);
      if (res.ok) {
        toast({ title: 'Sent to a manager', description: res.message });
        setIssueFor(null);
      } else {
        toast({ variant: 'destructive', title: res.reason });
      }
    } finally {
      setIssueBusy(false);
    }
  }, [issueFor, allStaff, currentUser, firestore, tenantId, decidingStaffName, role, authorityPolicy, toast]);

  const isManagerHere = can('bookings.manage');

  /* Recomputed only while the sheet is open — a shortlist for one decision,
   * not a background job scanning every card on the day. */
  const coverageOptions = useMemo(() => {
    if (!resolveFor) return [];
    return findCoverageOptions({
      appointment: resolveFor,
      service: (services || []).find((s: any) => s.id === resolveFor.serviceId) || null,
      staff: allStaff || [],
      appointments: appointments || [],
    });
  }, [resolveFor, services, allStaff, appointments]);

  /* Only while the sheet is open. The ticket is what the shop will not now
   * take; the deposit is separate money it has to hand back. */
  const resolveImpact = useMemo(() => {
    if (!resolveFor) return null;
    const svc = (services || []).find((s: any) => s.id === resolveFor.serviceId);
    const addOns = (resolveFor.addOnIds || [])
      .map((id: string) => (services || []).find((s: any) => s.id === id))
      .filter(Boolean);
    const dollars = Number(svc?.price || 0)
      + addOns.reduce((sum: number, a: any) => sum + Number(a?.price || 0), 0);
    const start = safeDate(resolveFor.startTime);
    const end = safeDate(resolveFor.endTime);
    const chairMinutes = start && end ? Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000)) : 0;
    return { ticketCents: Math.round(dollars * 100), chairMinutes };
  }, [resolveFor, services]);

  const handleResolveIssue = useCallback(async (
    outcome: IssueOutcome,
    opts: { newStaffId?: string; newStaffName?: string; note?: string },
  ) => {
    if (!resolveFor) return;
    setResolveBusy(true);
    try {
      const me = (allStaff || []).find((s: any) => s.id === currentUser?.uid || s.userId === currentUser?.uid);
      const res = await resolveIssue(firestore, tenantId, resolveFor, outcome, {
        uid: currentUser?.uid,
        name: decidingStaffName,
        role: (me as any)?.role || role || null,
        isManager: isManagerHere,
      }, opts, { staff: allStaff || [], ownerUid: (selectedTenant as any)?.userId || null });
      if (res.ok) {
        toast({ title: 'Issue closed', description: res.message });
        setResolveFor(null);
      } else {
        toast({ variant: 'destructive', title: res.reason });
      }
    } finally {
      setResolveBusy(false);
    }
  }, [resolveFor, allStaff, currentUser, firestore, tenantId, decidingStaffName, role, isManagerHere, toast]);

  const handleDeclineRequest = useCallback(async (apt: any) => {
    const parts = linkedParts(apt); let res: any = null;   // a group is declined together — no half-groups left holding slots
    for (const part of parts.length ? parts : [apt]) res = await denyBooking(firestore, tenantId, part, currentUser?.uid, decidingStaffName, 'alternative');
    reportDecision(res, parts.length > 1 ? `Group of ${parts.length} declined` : 'Request declined');
    return res;
  }, [firestore, tenantId, currentUser, decidingStaffName, reportDecision, linkedParts]);

  // Bills due: the Bills screen in Money lists them and marks them paid (the owner's personal ones included, private to them).
  const openBills = useCallback(() => router.push('/money?tab=bills'), [router]);
  const billInstancesWithDefinitions = useMemo(() => {
    if (!billInstances || !billDefinitions) return [];
    const today = startOfDay(new Date());
    return billInstances.filter(i => { const d = safeDate(i.dueDate); return i.status !== 'paid' && (isPast(d) || isToday(d) || differenceInDays(d, today) <= 7); }).map(instance => { const definition = billDefinitions.find(def => def.id === instance.billDefinitionId); return definition ? { ...instance, definition } : null; }).filter((i): i is any => i !== null);
  }, [billInstances, billDefinitions]);

  // Events and blocks for the agenda (the board draws them from its columns).
  const dayExtras = useMemo(() => { const seen = new Set<string>(); const out: any[] = []; const all: any[] = Array.from(((itemsByColumn as any)?.values?.() || Object.values(itemsByColumn || {})) as any).flat();
    for (const it of all) { if (!it || (it.itemType !== 'event' && it.itemType !== 'block' && it.itemType !== 'life') || seen.has(it.id)) continue; seen.add(it.id); out.push(it); } return out; }, [itemsByColumn]);
  // Week density for the date strip: visits per day, against the busiest day this week.
  const weekLoad = useMemo(() => { const m = new Map<string, number>(); for (const a of shownAppointments as any[]) { if (['cancelled', 'declined'].includes(String(a.status))) continue; try { const k = format(safeDate(a.startTime), 'yyyy-MM-dd'); m.set(k, (m.get(k) || 0) + 1); } catch { /* fine */ } } return m; }, [shownAppointments]);
  const visitActions = { onCheckIn: (a: any) => handleDeskCheckIn(a), onApprove: (a: any) => handleApproveRequest(a), onDecline: (a: any) => handleDeclineRequest(a), canDecline: myAuthority === 'full', onEdit: (a: any) => { setSelectedAppointment(a); setIsEditAppointmentOpen(true); }, onReschedule: (a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); },
    onRebook: (a: any) => { setAppointmentToRebook(a); setClientForNewApt(null); setIsAddAppointmentOpen(true); }, onPrintTicket: (a: any) => handlePrintTicket(a), onReportIssue: (a: any) => setIssueFor(a), onResolveIssue: (a: any) => setResolveFor(a), canResolve: isManagerHere };

  if (UNDEFINED_IMPORTS.length > 0) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-background p-8">
        <div className="max-w-md p-6 rounded-2xl border border-red-200 bg-red-50 text-left space-y-3">
          <p className="text-sm font-semibold text-red-700">Found the crash — a component import is undefined:</p>
          <p className="text-lg font-mono font-bold text-red-800">{UNDEFINED_IMPORTS.join(', ')}</p>
          <p className="text-xs text-red-600 leading-relaxed">
            The file for {UNDEFINED_IMPORTS.length === 1 ? 'this component' : 'these components'} exists but doesn't export
            {UNDEFINED_IMPORTS.length === 1 ? ' this exact name' : ' these exact names'} (it probably uses a default export
            or a different name). Send this name to your developer and it's a one-line fix.
          </p>
        </div>
      </div>
    );
  }

  if (isLoading) return <div className="flex h-screen w-full items-center justify-center bg-background"><Loader className="h-8 w-8 animate-spin text-primary" /></div>;



  // A tick on an event's checklist saves (it used to do nothing).
  const toggleEventItem = (eventId: string, itemId: string, completed: boolean) => {
    const ev: any = (events || []).find((e: any) => e.id === eventId); if (!ev || !firestore || !tenantId) return;
    updateDocumentNonBlocking(doc(firestore, 'tenants', tenantId, 'events', eventId), { checklist: (ev.checklist || []).map((c: any) => (c.id === itemId ? { ...c, completed } : c)) });
  };
  const showGroup = (a: any) => { const key = partyKeyOf(a); if (!key) return; const n = togetherWith(a, shownAppointments).length + 1;
    setGroupFocus({ key, label: a.groupName ? `${a.groupName}, ${n} visits` : `${String(a.clientName || 'Their').split(' ')[0]}’s group, ${n} visits` }); };
  const closeBooking = () => { setIsAddAppointmentOpen(false); setClientForNewApt(null); setAppointmentToRebook(null); setBookPreset(null); setBookMode('one'); setBookGuests(null); setBookAway(false); };
  const openBook = (mode: 'one' | 'group' | 'steps' | 'repeat' = 'one', preset: any = null) => { setBookPreset(preset); setAppointmentToRebook(null); setClientForNewApt(null); setBookGuests(null); setBookMode(mode); setIsAddAppointmentOpen(true); };
  // Tomorrow's visits nobody has confirmed (lib/confirm-ask) — one line, a sheet to ask them.
  const unconfirmedTomorrow = unconfirmedOn(shownAppointments, addDays(startOfDay(new Date()), 1));
  const unconfirmedItem = unconfirmedTomorrow.length && can('messages.links') ? [{ key: 'unconfirmed', label: `${unconfirmedTomorrow.length} visit${unconfirmedTomorrow.length === 1 ? '' : 's'} tomorrow not confirmed`, onClick: () => setUnconfOpen(true) }] : [];
  const needsYouOthers = [
    ...(leftOpenList.length ? [{ key: 'left-open', label: `${leftOpenList.length} visit${leftOpenList.length === 1 ? '' : 's'} left open from earlier days`, onClick: () => setLeftOpenSheet(true), tone: 'warn' as const }] : []),
    ...(can('money.view') && billInstancesWithDefinitions.length ? [{ key: 'bills', label: billsLine(billInstancesWithDefinitions) || 'Bills due', onClick: openBills, tone: 'warn' as const }] : []),
    ...unconfirmedItem,
  ];
  // The people the views offer: everyone on the team, or just you when your role sees only its own visits.
  const viewTeam = (allStaff || []).filter((st: any) => st.role !== 'renter' && onTeam(st) && (seesAll || st.id === me));
  const phoneProviders = viewTeam;
  const phoneDayView = isMobile && (phoneView === 'grid' || phoneView === 'list');
  // On a phone a visit is its own page: the planner stays mounted underneath (hidden), so Back returns to the same spot.
  const visitPage = !!isMobile && isDetailsOpen && !!liveSelectedAppointment;

  // The visit: a side panel on computers, its own page on phones (see visitPage).
  const visitDetails = (asPage: boolean) => (
    <AppointmentDetailsSheet
      // The LIVE row, not the snapshot taken when it opened: after Accept, Decline or any change it shows the new state at once.
      // From a suggestion on Today (lib/suggestions): the message it suggested opens first, for the visit it was about.
      openQuick={visitParam && selectedAppointment?.id === visitParam && ['where_are_you', 'at_risk', 'earlier', 'wait_outside', 'ready_for_you'].includes(String(searchParams.get('quick') || '')) ? searchParams.get('quick') : null}
      open={isDetailsOpen} asPage={asPage} onReportIssue={(a: any) => setIssueFor(a)} onOpenChange={setIsDetailsOpen} appointment={liveSelectedAppointment}
      client={clients?.find(c => c.id === liveSelectedAppointment?.clientId) || null}
      service={services?.find(s => s.id === liveSelectedAppointment?.serviceId) || null}
      tmhr={tmhr} transactions={transactions || []}
      onStartService={handleStartService} onFinishService={handleFinishService}
      onEdit={(a: any) => { setSelectedAppointment(a); setIsEditAppointmentOpen(true); }}
      onDelete={(id: string) => deleteDocumentNonBlocking(doc(firestore!, 'tenants', tenantId!, 'appointments', id))}
      onCancel={(id: string) => { setSelectedAppointment((appointments || []).find(a => a.id === id) || null); setIsCancelDialogOpen(true); }}
      onRebook={(a: any) => { setAppointmentToRebook(a); setClientForNewApt(null); setIsAddAppointmentOpen(true); }}
      onBookNewForClient={(id: string) => { setClientForNewApt(clients?.find(c => c.id === id) || null); setAppointmentToRebook(null); setIsAddAppointmentOpen(true); }}
      onPrintTicket={handlePrintTicket} onOverride={handleOverrideConfirm}
      onOpenVisit={(a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); }}
      onShowGroup={showGroup}
      onAddToGroup={(a: any) => { const g = joinGroupFor(a, appointments || []); if (!g) return; const st = safeDate(a.startTime);
        openBook('one', { date: startOfDay(st), time: format(st, 'HH:mm'), joinGroup: g }); }}
    />
  );

  return (
    <div className="cf-settings cf-legacy flex h-[100dvh] w-full flex-col overflow-hidden" style={{ background: 'var(--paper)' }}>
      <SettingsStyle />
      {isMobile !== true && <AppHeader title="Planner" />}
                    {groupMoveAsk && <div role="dialog" aria-label="Move the group?" className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.35)' }} onClick={() => setGroupMoveAsk(null)}>
        <div className="w-full max-w-sm space-y-3 rounded-3xl p-5" style={{ background: 'var(--card)' }} onClick={(e) => e.stopPropagation()}>
          <p className="text-[17px] font-semibold">Move just this person, or the whole group?</p>
          <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{groupMoveAsk.others.length + 1} people are booked together. Moving everyone keeps each with their own provider at {groupMoveAsk.time}; anyone who can’t move is named.</p>
          <div className="flex flex-wrap gap-2"><button type="button" onClick={() => { const g = groupMoveAsk; setGroupMoveAsk(null); void moveGroup(g.appointment, g.staffId, g.time, g.others); }} className="h-11 rounded-full px-5 text-[14px] font-semibold" style={{ background: 'var(--ink)', color: '#fff' }}>Everyone</button>
            <button type="button" onClick={() => { const g = groupMoveAsk; setGroupMoveAsk(null); void moveAppointment(g.appointment, g.staffId, g.time); }} className="h-11 rounded-full px-5 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Just this person</button>
            <button type="button" onClick={() => setGroupMoveAsk(null)} className="h-11 rounded-full px-4 text-[14px]" style={{ color: 'var(--muted)' }}>Cancel</button></div>
        </div></div>}
      {moveAsk && (() => { const m = moveAsk; const who = String(m.appointment.clientName || 'them').split(' ')[0]; const close = () => setMoveAsk(null);
        const go = (o: { override?: boolean; byStudio?: boolean }) => { close(); void moveAppointment(m.appointment, m.staffId, m.time, !!o.override, { reviewed: true, byStudio: o.byStudio, dateStr: m.dateStr, why: o.override ? overrideWhy.trim() : undefined }); };
        const mayOverride = !!m.reason && String(role) !== 'staff';
        const btn = 'h-11 rounded-full px-5 text-[14px] font-semibold';
        return <div role="dialog" aria-modal="true" aria-label={m.reason ? 'That time won’t work' : `Move ${who}?`} className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.35)' }} onClick={close} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
                <div className="w-full max-w-sm space-y-3 rounded-3xl p-5" style={{ background: 'var(--card)' }} onClick={(e) => e.stopPropagation()}>
                  <p className="text-[17px] font-semibold">{m.reason ? 'That time won’t work' : `Move ${who}?`}</p>
                  {m.reason && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{m.reason}</p>}
                  {!!m.lines?.length && <ul className="space-y-1 text-[14px]">{m.lines.map((l) => <li key={l}>{l}</li>)}</ul>}
                  {mayOverride && <label className="block space-y-1 text-[14px]"><span className="font-semibold">Moving it anyway? Say why</span>
                    <input value={overrideWhy} onChange={(e) => setOverrideWhy(e.target.value.slice(0, 200))} placeholder="Kept with the move and in the activity log" className="h-11 w-full rounded-xl border px-3 text-[15px]" style={{ borderColor: 'var(--line)', background: 'var(--paper)' }} /></label>}
                  <div className="flex flex-wrap gap-2">
                    {m.reason ? mayOverride && <button type="button" disabled={overrideWhy.trim().length < 3} onClick={() => go({ override: true })} className={`${btn} disabled:opacity-40`} style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Move anyway</button>
                      : m.fee ? <><button type="button" autoFocus onClick={() => go({ byStudio: true })} className={btn} style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>We moved it, no fee</button>
                          <button type="button" onClick={() => go({})} className={btn} style={{ background: 'var(--soft)' }}>They asked, add the ${m.fee.toFixed(2)} fee</button></>
                      : <button type="button" autoFocus onClick={() => go({})} className={btn} style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Move</button>}
                    <button type="button" onClick={close} className={btn} style={{ background: 'var(--soft)' }}>Keep where it was</button></div>
                </div></div>; })()}
      {lengthAsk && (() => { const L = lengthAsk; const a = L.appointment; const who = String(a.clientName || 'them').split(' ')[0]; const st = safeDate(a.startTime);
        const step = snapPref || slotOf(publicScheduleProfile, selectedTenant);
        const end = new Date(st.getTime() + L.minutes * 60000); const was = lengthOf(a); const clash = lengthClash(a, end.getTime()); const money = lengthMoney(a, L.minutes);
        const blocked = !!clash && String(role) === 'staff'; const close = () => { if (!lengthBusy) setLengthAsk(null); };
        const setMin = (n: number) => setLengthAsk({ appointment: a, minutes: Math.max(step, Math.min(12 * 60, n)) });
        return <div role="dialog" aria-modal="true" aria-label={`Change ${who}’s length`} className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.35)' }} onClick={close} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
          <div className="w-full max-w-sm space-y-3 rounded-3xl p-5" style={{ background: 'var(--card)' }} onClick={(e) => e.stopPropagation()}>
            <p className="text-[17px] font-semibold">Change {who}’s length</p>
            <div className="flex items-center justify-between gap-3 rounded-2xl px-3 py-2" style={{ background: 'var(--soft)' }}>
              <button type="button" aria-label={`${step} minutes shorter`} disabled={L.minutes <= step} onClick={() => setMin(L.minutes - step)} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[20px] disabled:opacity-40" style={{ background: 'var(--card)' }}>−</button>
              <span className="text-center" aria-live="polite"><span className="block text-[17px] font-semibold tabular-nums">{L.minutes} minutes</span><span className="block text-[13.5px] tabular-nums" style={{ color: 'var(--muted)' }}>Ends {format(end, 'h:mm a')}{L.minutes !== was ? `, was ${format(new Date(st.getTime() + was * 60000), 'h:mm a')}` : ''}</span></span>
              <button type="button" aria-label={`${step} minutes longer`} disabled={L.minutes >= 12 * 60} onClick={() => setMin(L.minutes + step)} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[20px] disabled:opacity-40" style={{ background: 'var(--card)' }}>+</button>
            </div>
            <p className="text-[14px]" style={{ color: 'var(--muted)' }}>The start stays at {format(st, 'h:mm a')} and the price stays the same.</p>
            {clash && <p className="text-[14px] font-semibold" style={{ color: 'var(--vs-late-ink)' }}>{clash}{blocked ? '. Someone who manages bookings can make this change.' : ''}</p>}
            {money && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{money}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={L.minutes === was || blocked || lengthBusy} onClick={() => void saveLength(a, L.minutes)} className="h-11 rounded-full px-5 text-[14px] font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{lengthBusy ? 'Saving' : clash ? 'Save anyway' : 'Save length'}</button>
              <button type="button" onClick={close} className="h-11 rounded-full px-5 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Keep it as it was</button></div>
          </div></div>; })()}
                    {prefsOpen && <div role="dialog" aria-label="View settings" className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" style={{ background: 'rgba(0,0,0,.35)' }} onClick={() => setPrefsOpen(false)}>
                <div className="w-full max-w-md space-y-4 rounded-t-3xl p-5 pb-8 sm:rounded-3xl sm:pb-5" style={{ background: 'var(--card)' }} onClick={(e) => e.stopPropagation()}>
                  <p className="text-[17px] font-semibold">Your view <span className="text-[13px] font-normal" style={{ color: 'var(--muted)' }}>Just for you, on this device</span></p>
                  <label className="flex items-center justify-between gap-3 text-[15px]">Start my day at<select value={prefs.startHour ?? ''} onChange={(e) => savePrefs({ startHour: e.target.value === '' ? null : Number(e.target.value) })} className="h-11 rounded-xl border px-3" style={{ borderColor: 'var(--line)' }}><option value="">The first visit</option>{Array.from({ length: 14 }, (_, i) => i + 5).map((h) => <option key={h} value={h}>{format(new Date(2026, 0, 1, h), 'h a')}</option>)}</select></label>
                  {seesAll && <label className="flex items-center justify-between gap-3 text-[15px]">Show first<select value={prefs.defaultProvider} onChange={(e) => { savePrefs({ defaultProvider: e.target.value }); setAgendaProvider(e.target.value); }} className="h-11 rounded-xl border px-3" style={{ borderColor: 'var(--line)' }}><option value="all">Everyone</option>{viewTeam.map((st: any) => <option key={st.id} value={st.id}>{st.id === currentUser?.uid ? `Me (${st.name})` : st.name}</option>)}</select></label>}
                  <label className="flex items-center justify-between gap-3 text-[15px]">Card color<select value={prefs.colourBy} onChange={(e) => savePrefs({ colourBy: e.target.value })} className="h-11 rounded-xl border px-3" style={{ borderColor: 'var(--line)' }}><option value="state">By state (done, in progress…)</option><option value="provider">By provider</option></select></label>
                  <button type="button" onClick={() => setPrefsOpen(false)} className="h-11 w-full rounded-full text-[15px] font-semibold" style={{ background: 'var(--ink)', color: '#fff' }}>Done</button>
                </div></div>}
      {leftOpenSheet && tenantId && (
        <div role="dialog" aria-modal="true" aria-label="Left open from earlier days" className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" onClick={() => setLeftOpenSheet(false)}>
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-[24px] bg-card p-5 sm:rounded-[24px]" onClick={(ev) => ev.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between"><p className="text-[18px] font-bold">Left open from earlier days</p><button type="button" onClick={() => setLeftOpenSheet(false)} className="min-h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'hsl(var(--secondary))' }}>Close</button></div>
            <LeftOpen firestore={firestore} tenantId={tenantId} items={leftOpenList} staff={allStaff || []} who={(currentUser as any)?.displayName || 'Planner'} />
          </div>
        </div>)}
      <FamilyPlanSheet item={familyPlan} open={!!familyPlan} onOpenChange={(v) => { if (!v) setFamilyPlan(null); }} onManage={() => openFamily()}
        spent={familyPlan ? (lifeSpend || []).filter((e: any) => e.planId === familyPlan.planId).map((e: any) => ({ id: e.id, cents: e.amountCents, title: e.note || lifeCategories.find((c) => c.id === e.category)?.label || 'Spent', sub: lifeCategories.find((c) => c.id === e.category)?.label || 'Other' })) : []}
        onAddSpent={() => { const p = familyPlan; setFamilyPlan(null); setTimeout(() => openFamily({ spend: { planId: p?.planId, personId: p?.personId && p.personId !== 'me' ? p.personId : undefined, category: lifeCategories.some((c) => c.id === 'kids') ? 'kids' : undefined } }), 150); }} />
      {familyOpen && <FamilySheet open={familyOpen} onOpenChange={(v) => { setFamilyOpen(v); if (!v) setFamilyStart(null); }} tenantId={tenantId} uid={currentUser?.uid} myName={(allStaff || []).find((s: any) => s.id === myStaffId)?.name} canBooks={can('money.manage')} ownsBusiness={!!currentUser?.uid && (selectedTenant as any)?.userId === currentUser.uid} start={familyStart} />}
      {findOpen && tenantId && <FindATime tenantId={tenantId} services={services || []} staff={(allStaff || []).filter((st: any) => st.role !== 'renter' && onTeam(st))} from={currentDate < new Date() ? new Date() : currentDate} isMobile={isMobile} onClose={() => setFindOpen(false)}
        onBookGroup={(x) => { setFindOpen(false); setCurrentDate(x.date); const [lead, ...rest] = x.people; setBookPreset({ date: x.date, time: x.time, staffId: lead.staffId, serviceId: lead.serviceId }); setBookGuests(rest); setBookMode('group'); setAppointmentToRebook(null); setClientForNewApt(null); setIsAddAppointmentOpen(true); }}
        onBook={(x) => { setFindOpen(false); setCurrentDate(x.date); setBookPreset({ date: x.date, time: x.time, staffId: x.staffId, serviceId: x.serviceId, addOnIds: x.addOnIds || [] }); setAppointmentToRebook(null); setClientForNewApt(null); setIsAddAppointmentOpen(true); }} />}
      {isMobile ? <div style={{ display: visitPage ? 'none' : 'contents' }}>
        <PhoneHeader date={currentDate} onDate={(d: Date) => setCurrentDate(d)} appointments={shownAppointments} staff={phoneProviders} events={studioEventsRaw || []} onFindTime={() => setFindOpen(true)}
          visits={dayAppointments.filter((a: any) => !['cancelled', 'declined'].includes(String(a.status)) && (agendaProvider === 'all' || providersOf(a).includes(agendaProvider))).length}
          booked={can('money.view') && dayPulse ? dayPulse.booked : null}
          providers={phoneProviders} provider={agendaProvider}
          onProvider={(id: string) => { setAgendaProvider(id); if (id !== 'all' && columns.some((c: any) => c.id === id)) setMobileSelectedColumnId(id); }}
          strip={phoneDayView} bell={<PhoneBell />}
          week={coverView ? <WeekToCover v={coverView} onOpen={() => setIsKpiSheetOpen(true)} /> : null} dayNotes={coverView ? coverView.days : null}
          dayToggle={phoneDayView ? <button type="button" onClick={() => choosePhoneView(phoneView === 'grid' ? 'list' : 'grid')} aria-label={phoneView === 'grid' ? 'Show the day as a list' : 'Show the day as a grid'} className="h-11 shrink-0 rounded-full border px-3 text-[13.5px] font-semibold" style={{ borderColor: 'var(--line, #ececee)', background: 'var(--paper, #fff)' }}>{phoneView === 'grid' ? 'List' : 'Grid'}</button> : null} />
        <NeedsYouLine requests={awaitingUpcoming.length} others={needsYouOthers} onOpen={() => setPhoneMoreOpen(true)} />
      </div> : <PlannerHeader date={currentDate} onDate={(d: Date) => setCurrentDate(d)} isMobile={isMobile}
        appointments={shownAppointments} staff={viewTeam} events={studioEventsRaw || []}
        figures={{ visits: dayAppointments.filter((a: any) => !['cancelled', 'declined'].includes(String(a.status))).length, booked: dayPulse ? dayPulse.booked : null, goal: goalForDate(selectedTenant, currentDate) }}
        onFigures={can('money.view') ? () => setIsKpiSheetOpen(true) : undefined}
        weekCard={coverView ? <WeekToCover v={coverView} onOpen={() => setIsKpiSheetOpen(true)} shared /> : null}
        needsYou={[
          ...(leftOpenList.length ? [{ key: 'left-open', label: `${leftOpenList.length} visit${leftOpenList.length === 1 ? '' : 's'} left open from earlier days`, onClick: () => setLeftOpenSheet(true), tone: 'warn' as const }] : []),
          ...unconfirmedItem,
          ...(awaitingUpcoming.length ? [{ key: 'awaiting', label: `${awaitingUpcoming.length} booking${awaitingUpcoming.length === 1 ? '' : 's'} awaiting your answer`, onClick: jumpToNextAwaiting, tone: 'warn' as const }] : []),
          ...(can('money.view') && billInstancesWithDefinitions.length ? [{ key: 'bills', label: billsLine(billInstancesWithDefinitions) || 'Bills due', onClick: openBills, tone: 'warn' as const }] : []),
          ...(cancelledToday > 0 ? [{ key: 'cancelled', label: `${cancelledToday} canceled today, ${showCancelled ? 'hide' : 'show'}`, onClick: revealCancelled }] : []),
          ...studioEventsToday.map((se: any) => ({ key: `ev-${se.id}`, label: `${se.status === 'active' ? 'Live now: ' : ''}${se.title || se.name || 'Event'}${se.time ? `, ${se.time}` : ''}`, onClick: () => router.push(`/events/${se.id}/manifest`) })),
        ]}
        onBook={() => { setBookPreset(null); setAppointmentToRebook(null); setClientForNewApt(null); setBookMode('one'); setIsAddAppointmentOpen(true); }}
        onScan={() => setIsScannerOpen(true)} onWaitlist={() => setIsWaitlistSheetOpen(true)} waitlistCount={openWaitlistCount}
        moreItems={[
          ...(can('money.view') ? [['This week', () => setIsKpiSheetOpen(true)] as [string, () => void], [`Bills due${billInstancesWithDefinitions.length ? `, ${billInstancesWithDefinitions.length}` : ''}`, openBills] as [string, () => void]] : []),
          ['Find a time', () => setFindOpen(true)], ['Family', () => openFamily()], ['Classes and events', () => router.push('/events')], ['Waiting list', () => setIsWaitlistSheetOpen(true)], ['Tidy a day', () => setTidyFor({ staffId: 'me', date: format(currentDate, 'yyyy-MM-dd') })], ['Scan check-in code', () => setIsScannerOpen(true)], ['View settings', () => setPrefsOpen(true)],
          ...moneyToggle,
          (() => { const base = slotOf(publicScheduleProfile, selectedTenant); const now = snapPref || base; const steps = Array.from(new Set([5, 10, 15, 30, base])).sort((x, y) => x - y);
            const next = steps[(steps.indexOf(now) + 1) % steps.length];
            return [`Moves snap to ${now} minutes, change to ${next}`, () => { setSnapPref(next === base ? null : next); try { if (next === base) localStorage.removeItem(snapKey); else localStorage.setItem(snapKey, String(next)); } catch { /* fine */ } }] as [string, () => void]; })(),
          [density === 'compact' ? 'Roomy cards' : 'Compact cards', () => setDensity((d) => { const n = d === 'compact' ? 'roomy' : 'compact'; try { localStorage.setItem('cf_planner_density', n); } catch { /* fine */ } return n; })],
        ]}
        onFindTime={() => setFindOpen(true)}
        viewControls={<><span className="hidden sm:inline-flex gap-1 rounded-full p-0.5" style={{ background: 'var(--soft)' }} role="tablist" aria-label="View">{(['board', 'agenda', 'week', 'month'] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={plannerView === v} onClick={() => choosePlannerView(v)} className="min-h-11 rounded-full px-3 text-[13px] font-semibold capitalize" style={plannerView === v ? { background: 'var(--ink)', color: '#fff' } : {}}>{v}</button>)}</span>
          {plannerView === 'board' && ((resourcesData || []).length > 0 || (boothsData || []).length > 0) && <span className="hidden gap-1 rounded-full p-0.5 sm:inline-flex" style={{ background: 'var(--soft)' }} role="tablist" aria-label="Board by">{([['staff', 'People'], ...((resourcesData || []).length ? [['resources', 'Rooms']] : []), ...((boothsData || []).length ? [['booths', 'Booths']] : [])] as [typeof activeView, string][]).map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={activeView === v} onClick={() => setActiveView(v)} className="min-h-11 rounded-full px-3 text-[13px] font-semibold" style={activeView === v ? { background: 'var(--ink)', color: 'var(--paper)' } : {}}>{l}</button>)}</span>}
          {plannerView === 'board' && activeView === 'staff' && staffColumns.length > 1 && <span className="relative hidden sm:inline-block">
            <button type="button" onClick={() => setColPickOpen((v) => !v)} aria-expanded={colPickOpen} className="min-h-11 rounded-full px-3 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>{staffColumns.filter((st: any) => !hiddenCols.includes(st.id)).length} of {staffColumns.length} people ▾</button>
            {colPickOpen && <><div className="fixed inset-0 z-30" onClick={() => setColPickOpen(false)} /><div role="menu" aria-label="Who shows on the board" className="absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-2xl py-1 text-[14px]" style={{ background: 'var(--card)', border: '1px solid var(--line)', boxShadow: '0 12px 30px rgba(0,0,0,.12)' }}>
              <p className="px-4 pb-1 pt-2 text-[12px]" style={{ color: 'var(--muted)' }}>Show on the board · this computer</p>
              {staffColumns.map((st: any) => { const on = !hiddenCols.includes(st.id); const n = dayAppointments.filter((a: any) => a.staffId === st.id && !['cancelled', 'declined'].includes(String(a.status))).length;
                return <button key={st.id} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => toggleCol(st.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-black/5"><span className="flex h-5 w-5 items-center justify-center rounded-md border text-[12px]" style={on ? { background: 'var(--ink)', borderColor: 'var(--ink)', color: 'var(--paper)' } : { borderColor: 'var(--line)' }}>{on ? '✓' : ''}</span><span className="min-w-0 flex-1 truncate">{st.name}</span><span className="text-[12px]" style={{ color: 'var(--muted)' }}>{n ? `${n} visit${n === 1 ? '' : 's'}` : 'none today'}</span></button>; })}
              {hiddenCols.length > 0 && <button type="button" onClick={() => { setHiddenCols([]); try { localStorage.removeItem('cf_planner_hidden_cols'); } catch { /* fine */ } }} className="w-full border-t px-4 py-2.5 text-left text-[13px] font-semibold" style={{ borderColor: 'var(--line)' }}>Show everyone</button>}
            </div></>}
          </span>}</>} />}
      <main className="flex-1 flex flex-col min-h-0 bg-muted/50" style={isMobile ? { paddingBottom: 'calc(56px + env(safe-area-inset-bottom))', display: visitPage ? 'none' : undefined } : undefined}>
        {avs && avs.booked.visits > 0 && (isMobile ? ['now', 'grid', 'list'].includes(phoneView) : ['board', 'agenda'].includes(plannerView)) && <div className="flex shrink-0 flex-wrap items-baseline gap-x-4 gap-y-0.5 border-b px-4 py-1.5 text-[13.5px]" style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}>
          <span>{isToday(currentDate) ? 'Today' : format(currentDate, 'EEE, MMM d')}: <span className="font-semibold tabular-nums">${Math.round(avs.booked.avg || 0)}</span> average visit booked, across {avs.booked.visits} visit{avs.booked.visits === 1 ? '' : 's'}{agendaProvider !== 'all' ? ` with ${String((allStaff || []).find((x: any) => x.id === agendaProvider)?.name || 'them').split(' ')[0]}` : ''}</span>
          <span style={{ color: 'var(--muted)' }}>{avs.takenAtCheckout.visits ? <><span className="font-semibold tabular-nums" style={{ color: 'var(--ink)' }}>${Math.round(avs.takenAtCheckout.avg || 0)}</span> taken at checkout, across {avs.takenAtCheckout.visits}</> : 'Nothing checked out yet'}{avs.stillToCheckOut ? `; ${avs.stillToCheckOut} still to check out` : avs.takenAtCheckout.visits ? '; all checked out' : ''}</span>
        </div>}
        {isMobile && phoneView === 'now' && <NowFirst appointments={dayAppointments} clients={clients || []} services={services || []} staff={viewTeam} providerFilter={agendaProvider} onProviderFilter={setAgendaProvider}
          onStart={(a: any) => handleStartService(a.id)} onFinish={(a: any) => handleFinishService(a)} onToDesk={(a: any) => router.push(`/pos?checkout_id=${a.id}`)} onRunningLate={can('messages.timing') ? (nx: any) => setLateAsk(nx) : undefined} onOpen={(a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); }} onBook={() => openBook()}
          onApprove={visitActions.onApprove} onDecline={visitActions.onDecline} canDecline={visitActions.canDecline} bare
          onBookAt={(staffId: string, when: Date) => openBook('one', { date: when, time: format(when, 'HH:mm'), staffId })} />}
        {(isMobile ? phoneView === 'month' : plannerView === 'month') && <MonthView date={currentDate} appointments={shownAppointments} services={services || []} staff={viewTeam} events={studioEventsRaw || []} blocks={staffBlocksRaw || []}
          showMoney={!!layerOn} goal={(d: Date) => goalForDate(selectedTenant, d)} isMobile={isMobile} onMonth={(d: Date) => setCurrentDate(d)} onOpenDay={(d: Date) => { setCurrentDate(d); if (isMobile) choosePhoneView(phoneDayPick); else choosePlannerView('board'); }} />}
        {(isMobile ? phoneView === 'week' : plannerView === 'week') && <WeekView date={currentDate} appointments={shownAppointments} clients={clients || []} services={services || []} staff={viewTeam} events={studioEventsRaw || []} blocks={staffBlocksRaw || []}
          isMobile={isMobile} showMoney={!!layerOn} provider={agendaProvider} onWeek={(d: Date) => setCurrentDate(d)} onOpenVisit={(a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); }} onOpenDay={(d: Date) => { setCurrentDate(d); if (isMobile) choosePhoneView(phoneDayPick); else choosePlannerView('board'); }} />}
        {isMobile && phoneView === 'list' && <DayList date={currentDate} appointments={dayAppointments} clients={clients || []} services={services || []} staff={viewTeam}
          providerFilter={agendaProvider} extras={dayExtras} onOpen={(a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); }}
          onOpenExtra={(x: any) => { if (x.itemType === 'life') setFamilyPlan(x); else if (x.itemType === 'event' && x.source !== 'family_calendar') { setSelectedEvent(x); setIsEditEventOpen(true); } }}
          onBookAt={(staffId: string, when: Date) => openBook('one', { date: when, time: format(when, 'HH:mm'), staffId })} />}
        {!isMobile && plannerView === 'agenda' && (
          <div className="flex min-h-0 flex-1 gap-4 p-3 sm:p-4">
            <AgendaView date={currentDate} appointments={dayAppointments} clients={clients || []} services={services || []} staff={viewTeam} selectedId={panelAppt?.id || null}
              onSelect={(a: any) => setPanelAppt(a)} onOpen={(a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); }} providerFilter={agendaProvider} onProviderFilter={setAgendaProvider}
              extras={dayExtras} onOpenExtra={(x: any) => { if (x.itemType === 'life') setFamilyPlan(x); else if (x.itemType === 'event' && x.source !== 'family_calendar') { setSelectedEvent(x); setIsEditEventOpen(true); } }}
              onBookAt={(staffId: string, when: Date) => { setBookPreset({ date: when, time: format(when, 'HH:mm'), staffId }); setIsAddAppointmentOpen(true); }} />
            {panelAppt && <div className="hidden w-[380px] shrink-0 lg:block"><VisitPanel appointment={dayAppointments.find((a: any) => a.id === panelAppt.id) || panelAppt} appointments={appointments || []} clients={clients || []} services={services || []} staff={allStaff || []}
              onStart={(a: any) => handleStartService(a.id)} onFinish={(a: any) => handleFinishService(a)} onToDesk={(a: any) => router.push(`/pos?checkout_id=${a.id}`)} onRunningLate={can('messages.timing') ? (nextA: any) => setLateAsk(nextA) : undefined} onOpen={(a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); }} onClose={() => setPanelAppt(null)} actions={visitActions} /></div>}
          </div>)}
        {cancelFirst && tenantId && <CancelFirst tenantId={tenantId} appointmentId={cancelFirst.appointmentId} outcome={cancelFirst.outcome} onClose={() => setCancelFirst(null)}
          onTold={(t) => toast(t ? { title: `${cancelFirst.first} has been sent the details, any fee, and how to book again.` } : { variant: 'destructive', title: `${cancelFirst.first} couldn’t be messaged, so please let them know another way.` })} />}
        {lateFirst && tenantId && <ProviderLateFirst tenantId={tenantId} ask={lateFirst} onClose={() => setLateFirst(null)} onSent={(r) => lateSaid(r, lateFirst.minutes)} />}
        {lateAsk && <div role="dialog" aria-label="How far behind?" className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.35)' }} onClick={() => setLateAsk(null)}>
          <div className="w-full max-w-sm space-y-3 rounded-3xl p-5" style={{ background: 'var(--card)' }} onClick={(e) => e.stopPropagation()}>
            <p className="text-[17px] font-semibold">How far behind?</p><p className="text-[14px]" style={{ color: 'var(--muted)' }}>Everyone affected today is told and can keep their time, move, or cancel without a fee.</p>
            <div className="flex flex-wrap gap-2">{[10, 15, 20, 30, 45].map((m) => <button key={m} type="button" onClick={() => void tellLate(m)} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>{m} minutes</button>)}<button type="button" onClick={() => setLateAsk(null)} className="h-11 rounded-full px-4 text-[14px]" style={{ color: 'var(--muted)' }}>Cancel</button></div>
          </div></div>}
        {(isMobile ? phoneView === 'grid' : plannerView === 'board') && <div className="flex min-h-0 flex-1"><div className="flex min-h-0 min-w-0 flex-1 flex-col">{groupFocus && <div role="status" className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-[14px]" style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}>
            <span className="min-w-0 truncate"><span className="font-semibold">Showing {groupFocus.label}</span><span style={{ color: 'var(--muted)' }}>. Everyone else steps back.</span></span>
            <button type="button" onClick={() => setGroupFocus(null)} className="min-h-11 shrink-0 rounded-full px-4 text-[13.5px] font-semibold" style={{ background: 'var(--soft)' }}>Clear</button></div>}<DayTimeline
          spots={spots.current} onPlace={onGridPlace} placeAgain={placeAgain} focusGroup={groupFocus?.key || null} onShowGroup={showGroup}
          date={currentDate} columns={columns} itemsByColumn={itemsByColumn} onOpenFamily={(x: any) => setFamilyPlan(x)}
          startHour={prefs.startHour} colourBy={prefs.colourBy} tenant={selectedTenant}
          density={density} onBookAt={(columnId: string, when: Date) => { setBookPreset({ date: when, time: format(when, 'HH:mm'), staffId: columns.find((c: any) => c.id === columnId && 'role' in c) ? columnId : undefined }); setIsAddAppointmentOpen(true); }}
          onMoveAppointment={(a: any, columnId: string, time: string) => { const col: any = columns.find((c: any) => c.id === columnId); const sid = col && 'role' in col ? columnId : a.staffId;
            const others = a.groupId ? (appointments || []).filter((x: any) => x.groupId === a.groupId && x.id !== a.id && !['cancelled', 'declined', 'completed'].includes(String(x.status))) : [];
            if (others.length && can('bookings.manage')) setGroupMoveAsk({ appointment: a, staffId: sid, time, others });
            else void moveAppointment(a, sid, time, false, { drag: true }); }}
          slotMinutes={snapPref || slotOf(publicScheduleProfile, selectedTenant)}
          pendingMove={pendingMove} moneyLayer={!!layerOn} inventory={inventory || []} canSeePay={['owner', 'admin', 'manager'].includes(String(role)) || can('money.payroll')}
          onResizeAppointment={(a: any, end: Date) => setLengthAsk({ appointment: a, minutes: Math.max(5, Math.round((end.getTime() - safeDate(a.startTime).getTime()) / 60000)) })}
          onChangeLength={(a: any) => setLengthAsk({ appointment: a, minutes: lengthOf(a) })}
          onDuplicate={(a: any) => { const st = safeDate(a.startTime), en = safeDate(a.endTime);
            // Their own add-ons (not ones added from their booking answers); joined to their group only when they're in one.
            const g = a.groupId ? joinGroupFor(a, appointments || []) : null;
            openBook('one', { date: startOfDay(st), time: format(en, 'HH:mm'), serviceId: a.serviceId, addOnIds: a.addOnIdsBeforePrep ?? a.addOnIds ?? [], staffId: a.staffId, ...(g ? { joinGroup: g } : {}) }); }}
          onUndoMove={undoHeld}
          showColumnHeader={activeView === 'resources' || activeView === 'booths'} isMobile={isMobile || false} activeView={activeView}
          allStaff={allStaff || []} mobileSelectedColumnId={mobileSelectedColumnId} onMobileColumnChange={onMobileColumnChange} mobileAll={isMobile && agendaProvider === 'all'} proHead={proHead}
          onCompleteClick={a => router.push(`/pos?checkout_id=${a.id}`)} onUpdateStatus={handleUpdateStatus}
          onDeleteAppointment={id => deleteDocumentNonBlocking(doc(firestore!, 'tenants', tenantId!, 'appointments', id))}
          onPrintReceipt={() => {}} onPrintTicket={handlePrintTicket}
          onEditAppointment={a => { setSelectedAppointment(a); setIsEditAppointmentOpen(true); }}
          onEditEvent={e => { setSelectedEvent(e); setIsEditEventOpen(true); }} onChecklistItemToggle={toggleEventItem} onChecklistItemToggleCallback={() => {}} onUpdateEvent={() => {}}
          dailyTransactions={transactions?.filter(t => isSameDay(safeDate(t.date), currentDate)) || []} allTransactions={transactions || []} onAddTransaction={() => {}}
          onReschedule={a => { setSelectedAppointment(a); setIsDetailsOpen(true); }}
          onRebook={a => { setAppointmentToRebook(a); setClientForNewApt(null); setIsAddAppointmentOpen(true); }}
          onStartService={handleStartService} onFinishService={handleFinishService}
          onBookNewForClient={id => { setClientForNewApt(clients?.find(c => c.id === id) || null); setAppointmentToRebook(null); setIsAddAppointmentOpen(true); }}
          onDeleteEvent={id => deleteDocumentNonBlocking(doc(firestore!, 'tenants', tenantId!, 'events', id))}
          onDeleteAppointmentFromDB={id => deleteDocumentNonBlocking(doc(firestore!, 'tenants', tenantId!, 'appointments', id))}
          onViewDetails={a => { if (wideScreen && !isMobile) setPanelAppt(a); else { setSelectedAppointment(a); setIsDetailsOpen(true); } }}
          onApproveRequest={handleApproveRequest} onDeclineRequest={handleDeclineRequest}
          onReportIssue={(a: any) => setIssueFor(a)} canDeclineDirectly={myAuthority === 'full'}
          onResolveIssue={(a: any) => setResolveFor(a)} canResolveIssues={isManagerHere}
          focusId={focusId} onFocusSettled={() => setFocusId(null)}
          walkIns={walkIns} clients={clients} services={services} resources={resourcesData || []}
        /></div>
          {wideScreen && !isMobile && panelAppt && <div className="w-[380px] shrink-0 overflow-y-auto border-l p-3" style={{ borderColor: 'var(--line)' }}><VisitPanel appointment={dayAppointments.find((a: any) => a.id === panelAppt.id) || panelAppt} appointments={appointments || []} clients={clients || []} services={services || []} staff={allStaff || []}
            onStart={(a: any) => handleStartService(a.id)} onFinish={(a: any) => handleFinishService(a)} onToDesk={(a: any) => router.push(`/pos?checkout_id=${a.id}`)} onRunningLate={can('messages.timing') ? (nextA: any) => setLateAsk(nextA) : undefined} onOpen={(a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); }} onClose={() => setPanelAppt(null)} actions={visitActions} /></div>}
        </div>}
      </main>
      {visitPage && <DebugErrorBoundary>{visitDetails(true)}</DebugErrorBoundary>}
      {proFor && tenantId && <DebugErrorBoundary><ProPanel staffId={proFor} team={proTeam} tenantId={String(tenantId)} date={format(currentDate, 'yyyy-MM-dd')} uid={currentUser?.uid || null} onSwitch={setProFor} onClose={() => setProFor(null)} actions={proActions} /></DebugErrorBoundary>}
      {tidyFor && tenantId && <TidySheet tenantId={tenantId} staffId={tidyFor.staffId} date={tidyFor.date} onClose={() => setTidyFor(null)} />}
      {unconfOpen && tenantId && <UnconfirmedSheet tenantId={tenantId} visits={unconfirmedTomorrow} staff={allStaff || []} onClose={() => setUnconfOpen(false)} onOpenVisit={(a: any) => { setUnconfOpen(false); setSelectedAppointment(a); setIsDetailsOpen(true); }} />}
      {isMobile && !visitPage && <PhoneBottomBar view={phoneView} onView={(v) => { if (v === 'now') setCurrentDate(startOfDay(new Date())); choosePhoneView(v === 'grid' && phoneView !== 'grid' && phoneView !== 'list' ? phoneDayPick : v); }} onToday={isToday(currentDate)} onBook={() => openBook()} onMore={() => setPhoneMoreOpen(true)} moreBadge={awaitingUpcoming.length + needsYouOthers.length} />}
      {isMobile && phoneMoreOpen && <MoreSheet onClose={() => setPhoneMoreOpen(false)} requests={awaitingUpcoming} staff={allStaff || []}
        onOpenVisit={(a: any) => { setSelectedAppointment(a); setIsDetailsOpen(true); }} onApprove={visitActions.onApprove} onDecline={visitActions.onDecline} canDecline={visitActions.canDecline}
        others={[...needsYouOthers, ...(cancelledToday > 0 ? [{ key: 'cancelled', label: `${cancelledToday} canceled today, ${showCancelled ? 'hide' : 'show'}`, onClick: revealCancelled }] : []), ...studioEventsToday.map((se: any) => ({ key: `ev-${se.id}`, label: `${se.status === 'active' ? 'Live now: ' : ''}${se.title || se.name || 'Event'}${se.time ? `, ${se.time}` : ''}`, onClick: () => router.push(`/events/${se.id}/manifest`) }))]}
        items={[
          [openWaitlistCount ? `Waiting list, ${openWaitlistCount}` : 'Waiting list', () => setIsWaitlistSheetOpen(true)],
          ['Find a time', () => setFindOpen(true)],
          ['Family', () => openFamily()],
          ['Scan check-in', () => setIsScannerOpen(true)],
          ['Tidy a day', () => setTidyFor({ staffId: 'me', date: format(currentDate, 'yyyy-MM-dd') })],
          ...moneyToggle,
          ['Classes and events', () => router.push('/events')],
          ...(can('money.view') ? [['This week', () => setIsKpiSheetOpen(true)] as [string, () => void], ...(billInstancesWithDefinitions.length ? [[`Bills due, ${billInstancesWithDefinitions.length}`, openBills] as [string, () => void]] : [])] : []),
          ['Month', () => choosePhoneView('month')],
          ...((resourcesData || []).length ? [[activeView === 'resources' ? 'Day by people' : 'Day by rooms', () => { setActiveView(activeView === 'resources' ? 'staff' : 'resources'); setMobileSelectedColumnId(''); choosePhoneView('grid'); }] as [string, () => void]] : []),
          ['View settings', () => setPrefsOpen(true)],
        ]} />}

      {!isMobile && <DebugErrorBoundary>{visitDetails(false)}</DebugErrorBoundary>}

      <ResolveIssueSheet
        open={!!resolveFor}
        onOpenChange={(v: boolean) => { if (!v) setResolveFor(null); }}
        appointment={resolveFor}
        raisedByName={resolveFor?.issue?.raisedByName}
        coverage={coverageOptions}
        impact={resolveImpact}
        busy={resolveBusy}
        onResolve={handleResolveIssue}
      />

      <ReportIssueDialog
        open={!!issueFor}
        onOpenChange={(v: boolean) => { if (!v) setIssueFor(null); }}
        clientName={issueFor?.clientName}
        policy={authorityPolicy}
        busy={issueBusy}
        onSubmit={handleReportIssue}
      />

      <OverrideCancellationDialog open={isOverrideOpen} onOpenChange={setIsOverrideOpen} staff={allStaff || []} onConfirm={handleOverrideConfirm} />

      {selectedAppointment && (
        <EditAppointmentDialog open={isEditAppointmentOpen} onOpenChange={setIsEditAppointmentOpen} appointment={selectedAppointment} clients={clients || []} services={services || []} appointments={appointments} onConfirm={handleUpdateAppointment} />
      )}

      {selectedAppointment && <CancelAppointmentDialog open={isCancelDialogOpen} onOpenChange={setIsCancelDialogOpen} appointment={selectedAppointment} tenant={selectedTenant} onConfirm={handleConfirmCancellation} />}
      {selectedAppointment && <TechnicianReviewDialog open={isTechnicianReviewOpen} onOpenChange={setIsTechnicianReviewOpen} appointmentData={{ appointment: selectedAppointment, client: (clients || []).find(c => c.id === selectedAppointment.clientId), service: (services || []).find(s => s.id === selectedAppointment.serviceId) }} onTakePayment={(id: string) => router.push(`/pos?checkout_id=${id}`)} staff={allStaff || []} onSendToFrontDesk={handleSendToFrontDesk} />}

      <StaffBookSheet open={isAddAppointmentOpen} onClose={closeBooking} away={bookAway}
        tenantId={tenantId || ''} tenant={selectedTenant} clients={clients || []} services={services || []} staff={(allStaff || []).filter((st: any) => st.role !== 'renter' && onTeam(st))}
        appointments={appointments || []} role={role} uid={currentUser?.uid || null}
        prefill={{
          clientId: (appointmentToRebook as any)?.clientId || (clientForNewApt as any)?.id || null,
          serviceId: bookPreset?.serviceId || (appointmentToRebook as any)?.serviceId || null,
          addOnIds: bookPreset?.addOnIds?.length ? bookPreset.addOnIds : (appointmentToRebook as any)?.addOnIds || [],
          staffId: bookPreset?.staffId || (appointmentToRebook as any)?.staffId || null,
          date: bookPreset ? format(bookPreset.date, 'yyyy-MM-dd') : !appointmentToRebook && currentDate > new Date() ? format(currentDate, 'yyyy-MM-dd') : null,
          time: bookPreset?.time || null, mode: bookMode, guests: bookGuests || undefined, joinGroup: bookPreset?.joinGroup || null,
        }}
        onFindTime={() => { closeBooking(); setFindOpen(true); }}
        onSwitch={(to, at) => { setBookAway(true);
          setEventPreset({ type: to === 'block' ? 'blocked' : 'business', date: new Date(`${at.date}T00:00:00`), ...(at.time ? { time: at.time } : {}), ...(at.staffId ? { staffIds: [at.staffId] } : {}) }); setIsAddEventOpen(true); }} />

      <AddEventDialog
        open={isAddEventOpen}
        onOpenChange={(o) => { setIsAddEventOpen(o); if (!o) { setEventPreset(null); if (bookAway) closeBooking(); } }}
        preset={eventPreset}
        onSwitch={(at) => { setIsAddEventOpen(false); setEventPreset(null);
          if (bookAway) setBookAway(false);   // the booking comes back as it was left
          else openBook('one', { date: new Date(`${at.date}T00:00:00`), ...(at.start ? { time: at.start } : {}), ...(at.staffIds.length === 1 ? { staffId: at.staffIds[0] } : {}) }); }}
        onConfirm={async (data) => {
          if (!firestore || !tenantId) return;
          /* A BLOCK GOES THROUGH THE POLICY, an event does not. Blocking a
           * calendar is a decline made in advance, so it answers to the same
           * authority model as declining a booking; a business event on the
           * shop's own calendar answers to nobody. Several at once go through
           * it one date at a time (lib/event-series). */
          try {
            const res = await saveNewEvents(firestore, tenantId, data, {
              by: currentUser?.uid || null, byName: decidingStaffName, isManager: can('bookings.manage'),
              staff: allStaff || [], events: events || [], policy: (selectedTenant as any)?.blockPolicy || null, ownerUid: (selectedTenant as any)?.userId || null,
            });
            const n = data.occurrences.length;
            if (res.added + res.requested === 0) { toast({ variant: 'destructive', title: res.reason || 'Nothing was added.' }); return; }
            setIsAddEventOpen(false); setEventPreset(null); if (bookAway) closeBooking();
            const parts = [
              res.added ? `${res.added} ${data.type === 'blocked' ? (res.added === 1 ? 'block' : 'blocks') : (res.added === 1 ? 'event' : 'events')} added` : '',
              res.requested ? `${res.requested} sent to a manager` : '',
              res.refused ? `${res.refused} not added: ${res.reason}` : '',
            ].filter(Boolean);
            toast({ title: n === 1 ? (res.requested ? 'Sent for approval' : data.type === 'blocked' ? 'Blocked' : 'Event added') : parts.join(' · '), description: n === 1 && res.requested ? 'Your time stays bookable until they answer.' : undefined });
          } catch {
            toast({ variant: 'destructive', title: 'Those events weren’t saved. Try again.' });
          }
        }}
        staff={allStaff || []}
      />

      {selectedEvent && (() => {
        // Only an event saved on the calendar opens here: a lease hold or a maintenance visit drawn on it comes from the
        // lease or the plan, and is changed there.
        const raw: any = (events || []).find((e: any) => e.id === selectedEvent.id);
        if (!raw) return null;
        const uid = currentUser?.uid || '';
        const manager = can('schedule.manage') || can('bookings.manage');
        const blockManager = can('bookings.manage');   // blocks answer to the booking authority (lib/block-submit)
        // Someone without schedule rights changes their own events: ones that are theirs, or that they added. A block
        // someone else put on them is for the booking manager to lift.
        const own = (e: any) => !!uid && ((e.staffIds || []).includes(uid) || e.createdBy === uid || e.requestedBy === uid);
        const mayChange = (e: any) => manager || own(e);
        const mayDelete = (e: any) => (e.type === 'blocked' ? blockManager || (own(e) && e.requestedBy === uid) : mayChange(e));
        const later = laterInSeries(events || [], raw).filter(mayChange);
        const laterDeletable = later.filter(mayDelete);
        return (
          <EditEventDialog
            open={isEditEventOpen}
            onOpenChange={(o) => { setIsEditEventOpen(o); if (!o) setSelectedEvent(null); }}
            event={raw}
            staff={allStaff || []}
            laterCount={later.length}
            readOnly={mayChange(raw) ? null : 'This is on someone else’s calendar. A manager can change it.'}
            onConfirm={async ({ event: ev, later: alsoLater, changed }) => {
              if (!firestore || !tenantId || !mayChange(raw)) return;
              const { itemType, isSecondary, isStudioEvent, ...clean } = ev as any;
              try {
                const patch = Object.fromEntries(Object.entries({ ...clean, startTime: new Date(clean.startTime).toISOString(), endTime: new Date(clean.endTime).toISOString(), updatedAt: new Date().toISOString() }).filter(([, v]) => v !== undefined));
                await writeUpdates(firestore, tenantId, [{ id: raw.id, patch }]);
                const ups = alsoLater ? laterUpdates(later, changed) : [];
                if (ups.length) await writeUpdates(firestore, tenantId, ups);
                setIsEditEventOpen(false); setSelectedEvent(null);
                toast({ title: ups.length ? `Saved, and ${ups.length} after it changed` : 'Saved' });
              } catch { toast({ variant: 'destructive', title: 'That wasn’t saved. Try again.' }); }
            }}
            onDelete={mayDelete(raw) ? async (which) => {
              if (!firestore || !tenantId) return;
              const ids = [raw.id, ...(which === 'later' ? laterDeletable.map((e: any) => e.id) : [])];
              try {
                await deleteEvents(firestore, tenantId, ids);
                setIsEditEventOpen(false); setSelectedEvent(null);
                toast({ title: ids.length === 1 ? 'Deleted' : `${ids.length} events deleted` });
              } catch { toast({ variant: 'destructive', title: 'That wasn’t deleted. Try again.' }); }
            } : undefined}
            deleteLaterCount={laterDeletable.length}
          />
        );
      })()}

      <ScanCheckInDialog
        open={isScannerOpen}
        onOpenChange={setIsScannerOpen}
        firestore={firestore}
        tenantId={tenantId || ''}
        appointments={appointments || []}
        clients={clients || []}
        services={services || []}
        staff={allStaff || []}
        onSelect={(a: any) => { setSelectedAppointment(a); setIsScannerOpen(false); setIsDetailsOpen(true); }}
        onCheckIn={handleDeskCheckIn}
        onPrintTicket={handlePrintTicket}
      />

      {isKpiSheetOpen && (can('money.view') || !!coverView) && <ThisWeekSheet n={weekNums} cover={coverView} label={`${format(startOfWeek(currentDate), 'MMM d')} – ${format(addDays(startOfWeek(currentDate), 6), 'MMM d')}`} onClose={() => setIsKpiSheetOpen(false)} />}
      <WaitlistSheet
        open={isWaitlistSheetOpen}
        onOpenChange={setIsWaitlistSheetOpen}
        tenantId={tenantId || ''}
        entries={waitlistEntries}
        clients={clients || []}
        services={services || []}
        staff={allStaff || []}
        isMobile={isMobile || false}
        onBookClient={(client: any) => {
          // Hand the person straight to the booking dialog with their record
          // already attached — the whole point of the list is that the desk
          // does not have to look them up a second time.
          setAppointmentToRebook(null);
          setClientForNewApt(client);
          setIsWaitlistSheetOpen(false);
          setIsAddAppointmentOpen(true);
        }}
      />
    </div>
  );
}

export default function PlannerPageWrapper() {
  return (
    <Suspense fallback={<div className="flex h-screen w-full items-center justify-center bg-background"><Loader className="h-8 w-8 animate-spin text-primary" /></div>}>
      <DebugErrorBoundary>
        <PlannerPageContent />
      </DebugErrorBoundary>
    </Suspense>
  );
}
