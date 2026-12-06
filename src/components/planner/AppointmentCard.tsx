'use client';

// ─────────────────────────────────────────────────────────────────────────────
// FIX #1 (previous pass): the earlier version had
//   <profitStyles[profitTier].Icon className="..." />
// which is invalid JSX — you cannot use a member/index expression directly
// as a JSX tag. JSX tag names must be either a plain identifier (capitalized
// for components) or a simple dotted identifier chain (e.g. <Foo.Bar />),
// not an arbitrary expression with a bracket index in it. The fix: extract
// the icon component into a local variable first (capitalized, since it
// holds a component reference), then use that variable as the tag. Search
// "FIX #1:" to find that spot.
//
// FIX #2 (this pass): the runtime crash
//   ReferenceError: Cannot access '_' before initialization
// was caused by the `estimatedArrival` useMemo listing itself
// (`estimatedArrival`) inside its own dependency array — a temporal-dead-zone
// reference to a `const` before that `const`'s initializer has finished
// running. Removed the self-reference from the deps array. Search "FIX #2:"
// to find that spot.
// ─────────────────────────────────────────────────────────────────────────────

import { hourlyRate } from '@/lib/product-cost';
import { needsConfirm } from '@/lib/confirm-ask';
import { visitClock, startedAt } from '@/lib/visit-clock';
import { formsToSign } from '@/lib/visit-requests';
import { StepRibbon, useStepStatus } from '@/components/planner/StepTimeline';
import { extraMinutesFor } from '@/lib/client-timing';
import { opsStatus } from '@/lib/appointment-ops';
import React, { useState, useMemo, useEffect } from 'react';
import { format, differenceInMinutes, parseISO, differenceInSeconds, addMinutes } from 'date-fns';
import {
  Award,
  MoreHorizontal,
  Clock,
  Trash2,
  CheckCircle,
  FileText,
  Calendar,
  Users,
  Cake,
  Link as LinkIcon,
  MapPin,
  Car,
  Square,
  Sparkles,
  Repeat,
  AlertTriangle,
  Undo2,
  Scale,
  FileImage,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Minus, Gift, Camera } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn, safeNumber } from '@/lib/utils';
import { isAwaitingApproval, approvalChannel, holdReasonLabel, acceptConsequenceLabel, isDeadAppointment, canRaiseIssue } from '@/lib/booking-approval';
import { type Appointment, type Client, type Service, Staff } from '@/lib/data';
import { appointmentReadiness } from '@/lib/appointment-requirements';
import { useInventory } from '@/context/InventoryContext';
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from '../ui/tooltip';
import { useToast } from '@/hooks/use-toast';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { computeServiceProfitability, classifyProfitability, type ProfitabilityTier } from '@/lib/service-cost';
import { useProfitabilityVisibility } from '@/hooks/useProfitabilityVisibility';
import { useTenant } from '@/context/TenantContext';
import { heldOf } from '@/lib/held-booking';
const mins = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;

const safeDate = (val: any): Date => {
    if (!val) return new Date();
    if (val instanceof Date) return val;
    if (typeof val?.toDate === 'function') return val.toDate();
    if (typeof val === 'string') return parseISO(val);
    return new Date(val);
};

export function AppointmentCard({
  edgeColor,
  appointment,
  client,
  service,
  allServices,
  style,
  onUpdateStatus,
  onDelete,
  onCompleteClick,
  onEdit,
  onReschedule,
  onViewDetails,
  onFinishService,
  onStartService,
  onPrintTicket,
  onApproveRequest,
  onDeclineRequest,
  onReportIssue,
  onResolveIssue,
  canDeclineDirectly,
  canResolveIssues,
  heightPx,
  expectedStartMs,   // live new start when a visit before it is running over (from the planner's delay chain)
}: any) {
  const { staff, inventory, consentForms } = useInventory();
  const { selectedTenant } = useTenant();
  const { toast } = useToast();
  const { showProfitability } = useProfitabilityVisibility();
  const [elapsedTime, setElapsedTime] = useState<string | null>(null);
  const [isRunningOver, setIsRunningOver] = useState(false); const [overMinutes, setOverMinutes] = useState(0);
  const [confirmingDecline, setConfirmingDecline] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [settledStatus, setSettledStatus] = useState<string | null>(null);

  useEffect(() => {
    let timer: NodeJS.Timeout | undefined;
    if (appointment.status === 'servicing' && startedAt(appointment)) {
      // The one live clock (lib/visit-clock): service + add-ons + the client's usual extra time + any step extra.
      const updateTimer = () => {
        const c = visitClock(appointment, service, allServices || []); if (!c) return;
        setElapsedTime(c.label); setOverMinutes(c.overMinutes); setIsRunningOver(c.over);
      };
      updateTimer();
      timer = setInterval(updateTimer, 1000);
    }
    return () => { if (timer) clearInterval(timer); };
  }, [appointment.status, appointment.actualStartTime, service?.duration]);

  const isBirthdayToday = useMemo(() => {
    if (!client?.birthday) return false;
    const birth = safeDate(client.birthday);
    const today = new Date();
    return birth.getDate() === today.getDate() && birth.getMonth() === today.getMonth();
  }, [client?.birthday]);

  const profitTier: ProfitabilityTier | null = useMemo(() => {
    if (!showProfitability) return null;
    if (appointment.status === 'cancelled') return null;
    const assignedStaff = (staff || []).find((s: Staff) => s.id === appointment.staffId);
    const price = service?.price || 0;
    if (price <= 0) return null;
    const result = computeServiceProfitability(
      service,
      appointment,
      assignedStaff,
      inventory || [],
      hourlyRate(selectedTenant),
      price
    );
    return classifyProfitability(result.marginPct);
  }, [showProfitability, appointment, service, staff, inventory, selectedTenant?.tmhr]);

  /**
   * THE NUMBER AN OWNER IS ACTUALLY LOOKING FOR.
   *
   * Round 6 stripped the ticket value off the card along with the badge
   * rainbow, which was right for a provider — appointment acceptance should
   * not become a bidding system — and wrong for whoever is reading the day to
   * see how it is going. The rule is not "hide money", it is "money follows
   * authority": the same useProfitabilityVisibility flag that already gates
   * the margin now also gates the ticket. Someone who cannot decline does not
   * need the number to make a decision; someone running the shop does.
   */
  const ticket = useMemo(() => {
    if (!showProfitability) return null;
    if (isDeadAppointment(appointment)) return null;
    const base = Number(service?.price || 0);
    const addOns = (appointment.addOnIds || [])
      .map((id: string) => (allServices || []).find((s: any) => s.id === id))
      .reduce((sum: number, s: any) => sum + Number(s?.price || 0), 0);
    const total = base + addOns;
    return total > 0 ? total : null;
  }, [showProfitability, appointment, service, allServices]);

  const profitStyles: Record<ProfitabilityTier, { edgeClass: string; badgeClass: string; Icon: any; label: string }> = {
    healthy: { edgeClass: '', badgeClass: '', Icon: TrendingUp, label: 'Healthy' },
    thin: { edgeClass: 'border-l-4 border-l-foreground/25', badgeClass: '', Icon: Minus, label: 'Thin' },
    negative: { edgeClass: 'border-l-4 border-l-destructive', badgeClass: '', Icon: TrendingDown, label: 'Below cost' },
  };

  // FIX #1: pull the icon component reference out into its own variable BEFORE
  // the JSX return, rather than indexing into profitStyles[...] inline
  // inside the tag position. `ProfitIcon` is a plain capitalized identifier,
  // which is valid as a JSX tag; `profitStyles[profitTier].Icon` used
  // directly as `<profitStyles[profitTier].Icon />` is not.
  const ProfitIcon = profitTier ? profitStyles[profitTier].Icon : null;

  const handleCopyCheckInLink = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (appointment.checkInToken) {
      navigator.clipboard.writeText(`${window.location.origin}/check-in/${appointment.checkInToken}`);
      toast({ title: "Link Copied" });
    }
  };

  const statusDisplay: Record<string, { text: string; className: string; bgClassName: string; dotColor: string }> = {
    /* THE LEFT EDGE HAS TO CARRY A STATE OR IT CARRIES NOTHING.
     *
     * Round 6 collapsed every status to an ink hairline, which was right when
     * the card was outlined all round — the border was structure, not signal.
     * Round 24 turned the left border into a 3px accent, and an accent that is
     * the same neutral for every state is just a thicker line. So the EDGE now
     * carries the status and the rest of the border stays quiet:
     *
     *   primary   this is agreed and happening (confirmed, live)
     *   amber     money is owed
     *   emerald   ready to take payment
     *   ink       nothing is required of you (finished, cancelled)
     *   dashed    nobody has answered it yet
     *
     * Five meanings, four hues, scannable down a column at arm's length. */
    confirmed: { text: 'Booked', className: 'border-border border-l-primary text-foreground bg-card', bgClassName: 'bg-card', dotColor: 'bg-primary' },
    servicing: { text: 'In progress', className: 'border-primary/30 border-l-primary ring-2 sm:ring-4 ring-primary/10 text-primary bg-primary/[0.04]', bgClassName: 'bg-primary/5', dotColor: 'bg-primary' },
    completed: { text: 'Finished', className: 'border-border border-l-foreground/25 text-muted-foreground bg-muted/30', bgClassName: 'bg-muted/30', dotColor: 'bg-emerald-600' },
    cancelled: { text: 'Cancelled', className: 'border-border border-l-foreground/20 text-muted-foreground bg-muted/20 grayscale opacity-70', bgClassName: 'bg-muted/20', dotColor: 'bg-foreground/30' },
    deposit_pending: { text: 'Deposit due', className: 'border-amber-600/25 border-l-amber-600 text-amber-900 bg-amber-500/[0.05]', bgClassName: 'bg-amber-500/5', dotColor: 'bg-amber-600' },
    ready_for_checkout: { text: 'Ready to pay', className: 'border-emerald-600/25 border-l-emerald-600 text-emerald-900 bg-emerald-500/[0.05]', bgClassName: 'bg-emerald-500/5', dotColor: 'bg-emerald-600' },
    pending_payment: { text: 'Deposit unpaid', className: 'border-amber-600/25 border-l-amber-600 text-amber-900 bg-amber-500/[0.05]', bgClassName: 'bg-amber-500/5', dotColor: 'bg-amber-600' },
    declined: { text: 'Declined', className: 'border-border border-l-foreground/20 text-muted-foreground bg-muted/20 grayscale opacity-70', bgClassName: 'bg-muted/20', dotColor: 'bg-foreground/30' },
    requested: { text: 'Requested', className: 'border-dashed border-primary/30 border-l-primary/70 text-foreground bg-primary/[0.03]', bgClassName: 'bg-primary/5', dotColor: 'bg-primary/60' },
  };

  useEffect(() => {
    if (settledStatus && appointment.status === settledStatus) setSettledStatus(null);
  }, [appointment.status, settledStatus]);

  const settled = !!settledStatus;
  const awaitingDecision = !settled && isAwaitingApproval(appointment);
  const decisionChannel = approvalChannel(appointment);
  const canDecide = awaitingDecision
    && typeof onApproveRequest === 'function'
    && typeof onDeclineRequest === 'function';
  /* Someone who may not decline is not told "no" — they are given the path
   * that actually solves it. The server enforces the same rule; this only
   * decides which word appears on the button. */
  const declinesDirectly = canDeclineDirectly !== false;
  const canReport = typeof onReportIssue === 'function' && canRaiseIssue(appointment);
  const openIssue = appointment.issue && appointment.issue.status === 'open' ? appointment.issue : null;
  const canResolve = !!openIssue && canResolveIssues === true && typeof onResolveIssue === 'function';
  const holdReason = awaitingDecision ? holdReasonLabel(appointment) : null;
  const acceptConsequence = awaitingDecision ? acceptConsequenceLabel(appointment, client) : null;

  const effectiveStatus = settledStatus || appointment.status;
  const cardStatus = isDeadAppointment({ ...appointment, status: effectiveStatus }) && effectiveStatus !== 'declined'
    ? 'cancelled'
    : awaitingDecision
      ? 'requested'
      : effectiveStatus;
  const currentStatus = statusDisplay[cardStatus];

  // FIX #2: removed the self-reference to `estimatedArrival` from this memo's
  // own dependency array. The previous array was:
  //   [appointment.checkInStatus, appointment.lateTimeMinutes, appointment.status, estimatedArrival]
  // `estimatedArrival` cannot be read inside the array that determines its own
  // value — at the moment this array is evaluated, the `const estimatedArrival`
  // binding exists (hoisted) but is still in the temporal dead zone, since its
  // initializer (this very useMemo call) hasn't returned yet. Referencing it
  // here throws "Cannot access 'estimatedArrival' before initialization",
  // which is exactly what the minified stack trace ("Cannot access '_' before
  // initialization") was reporting.
  // Estimated arrival: the time they told us (running late), or — on their way
  // and sharing their trip — now + their rough travel time (if it's fresh).
  const a0: any = appointment;
  const tripFresh = !!a0.clientTrip?.at && Date.now() - Date.parse(a0.clientTrip.at) < 10 * 60000 && Number(a0.clientTrip?.etaMin) > 0;
  const estimatedArrival = useMemo(() => {
      if (appointment.checkInStatus === 'running_late') {
          if (a0.etaAt) return format(safeDate(a0.etaAt), 'h:mm a');
          if (appointment.lateTimeMinutes) return format(addMinutes(safeDate(appointment.startTime), appointment.lateTimeMinutes), 'h:mm a');
      }
      if (appointment.checkInStatus === 'on_my_way' && tripFresh) return format(addMinutes(new Date(), Number(a0.clientTrip.etaMin)), 'h:mm a');
      return null;
  }, [appointment.checkInStatus, appointment.lateTimeMinutes, appointment.startTime, a0.etaAt, tripFresh, a0.clientTrip?.etaMin]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasDeferredFee = safeNumber(appointment.checkoutState?.additionalCharge) > 0;
  const reqFiles = appointment.requirementFiles || [];
  const hasInspiration = !!appointment.inspirationPhotoUrl || reqFiles.some((rf: any) => (rf.files || []).length > 0);
  const reqReadiness = appointment.requirements ? appointmentReadiness(appointment.requirements) : null;
  const setupPending = appointment.completionStatus === 'pending' || (reqReadiness ? reqReadiness.confirmationBlocking > 0 : false);
  const awaitingReview = (reqReadiness?.awaitingReview || 0) > 0;

  // Soft pills (step-ribbon card): tone by meaning, never shouting.
  const CHIP_TONES: Record<string, string> = {
    alert: 'bg-[#FBEAE8] text-[#B42318]',
    live: 'bg-foreground text-background',
    good: 'bg-[#e8f3ec] text-[#1f7a4d]',
    info: 'bg-[#f5f5f7] text-[#6d7075]',
  };
  // The card's header words: what is happening with this visit right now, in one short phrase.
  const stepStatus = useStepStatus(service, appointment);
  const startMs0 = safeDate(appointment.startTime).getTime(); const expMs0 = Number(expectedStartMs) || Date.parse(String((appointment as any).expectedStartAt || '')) || 0;
  const startedYet = appointment.status === 'servicing' || !!(appointment as any).actualStartTime || ['completed', 'ready_for_checkout'].includes(String(appointment.status));
  const pushedMin = !startedYet && expMs0 > startMs0 + 60000 ? Math.round((expMs0 - startMs0) / 60000) : 0;

  const totalPadding = (service?.padBefore || 0) + (service?.padAfter || 0);
  /* ── A CARD MUST RENDER EVEN WHEN ITS SERVICE IS GONE ──────────────────
   * `service` is looked up by id from the current service list, so it comes
   * back undefined for any appointment whose service was renamed, deleted, or
   * written by a path that did not stamp a matching serviceId. Every
   * dereference below then threw DURING RENDER — and a card that throws takes
   * the timeline with it, which is felt as taps doing nothing at all.
   *
   * The appointment itself always carries enough to draw a card. Falling back
   * to its own duration keeps the row honest instead of blank. */
  const safeDuration = Number(service?.duration ?? appointment.durationMinutes ?? 60) || 60;
  const totalDuration = safeDuration + totalPadding;

  const isMember = !!(client?.activeMembershipId || client?.subscription);
  const hasPackage = (client?.activePackages?.length || 0) > 0;

  const chips = useMemo(() => {
    const out: Array<{ key: string; tone: string; Icon: any; label: string }> = [];
    const push = (key: string, tone: string, Icon: any, label: string) => out.push({ key, tone, Icon, label });

    if (appointment.isEscalated) push('esc', 'alert', ShieldAlert, 'Manager');
    if (appointment.issue && appointment.issue.status === 'open') push('issue', 'alert', AlertTriangle, 'Issue');
    if (appointment.status !== 'servicing' && appointment.status !== 'completed') {
      const ops = opsStatus(appointment, new Date());
      if (ops.status === 'eta_overdue' || ops.status === 'decision_needed' || ops.status === 'arrived_payment_required') push('ops', 'alert', AlertTriangle, ops.label);
      else if ((appointment as any).studioAskedToMove) push('asked-move', 'alert', Clock, 'Asked to reschedule');
      else if (appointment.checkInStatus === 'running_late') push('late', 'alert', Clock, estimatedArrival ? `Late, about ${estimatedArrival}` : `${mins(Number(appointment.lateTimeMinutes) || 0)} late`);
      if (appointment.checkInStatus === 'arrived') push('here', 'good', MapPin, 'Here');
      if (appointment.checkInStatus === 'on_my_way') push('otw', 'info', Car, tripFresh ? `On the way, about ${mins(a0.clientTrip.etaMin)}` : 'On the way');
    }
    if (setupPending) push('prep', 'alert', AlertTriangle, 'Prep');
    if (profitTier === 'negative') push('cost', 'alert', TrendingDown, 'Below cost');
    if (appointment.status === 'servicing') push('live', 'live', Sparkles, overMinutes > 0 ? `${mins(overMinutes)} over` : 'In progress');
    // Pushed back by a visit running behind (the delay check records when it is now expected to start).
    { const ax: any = appointment; const exp = Date.parse(String(ax.expectedStartAt || '')) || 0, st0 = Date.parse(String(ax.startTime || '')) || 0;
      if (exp > st0 + 60000 && !['servicing', 'completed', 'cancelled', 'no_show', 'declined'].includes(String(appointment.status)) && !ax.actualStartTime) push('behind', 'alert', Clock, `Starts about ${mins(Math.round((exp - st0) / 60000))} late${ax.delayTold?.at ? ', told' : ''}`); }
    // What the desk needs to know at a glance — first visit, a form still to sign, add-ons, a group, a renter's client.
    const a1: any = appointment; const c1: any = client || {};
    if (a1.fixBrief || a1.isRedo) push('fix', a1.fixBrief?.safety ? 'alert' : 'info', Sparkles, a1.fixBrief?.handover ? 'Fix, read the case' : 'Free fix');
    if (c1.id && (c1.totalVisits === 0 || c1.visitCount === 0 || c1.isNew === true || (Array.isArray(c1.visitHistory) && c1.visitHistory.length === 0))) push('first', 'info', Sparkles, 'First visit');
    { const ex = Number(a1.clientExtraMinutes) || extraMinutesFor(c1, a1.serviceId); if (ex > 0) push('usual-time', 'info', Sparkles, `Usually ${mins(ex)} longer`); }
    if (formsToSign(a1, service, c1, consentForms, selectedTenant).length && !['completed', 'cancelled', 'declined'].includes(String(appointment.status))) push('form', 'alert', FileImage, 'Form to sign');
    if (a1.bookedVia === 'assistant') push('assistant', 'info', Sparkles, 'Booked by an assistant');
    // Not heard from yet, and the visit is within two days (lib/confirm-ask).
    { const t0 = Date.parse(String(a1.startTime || '')) || 0; if (needsConfirm(a1) && t0 > Date.now() && t0 - Date.now() < 48 * 3600000) push('unconfirmed', 'info', Clock, 'Not confirmed'); }
    if (Array.isArray(a1.addOnIds) && a1.addOnIds.length) push('addons', 'info', Sparkles, a1.addOnIds.length === 1 ? '+1 add-on' : `+${a1.addOnIds.length} add-ons`);
    if ((Number(a1.partySize) || 0) > 1 || a1.groupId) push('group', 'info', Repeat, a1.partySize ? `Group of ${a1.partySize}` : 'Group');
    if (a1.renterStaffId || a1.renterServiceName || a1.isRenterBooking) push('renter', 'info', Award, 'Collected for renter');
    if (c1.lastVisitNote || c1.nextVisitNote || a1.noteFromLastTime) push('note', 'info', FileImage, 'Note from last time');
    if (awaitingReview) push('rev', 'info', FileImage, 'Review');
    if (hasDeferredFee) push('fee', 'info', Scale, 'Fee');
    if (isMember) push('mem', 'info', Award, 'Member');
    if (hasPackage) push('pkg', 'info', Repeat, 'Package');
    if (Number(c1.giftBalanceCents) > 0 && !['completed', 'cancelled', 'declined'].includes(String(appointment.status))) push('gift', 'info', Gift, `Gift card $${(Number(c1.giftBalanceCents) / 100).toFixed(0)}`);
    if (hasInspiration) push('ref', 'info', FileImage, 'Photo');
    if (appointment.isSecondary) push('part', 'info', Sparkles, 'Part');
    if (appointment.isWalkIn) push('walk', 'info', Users, 'Walk-in');
    if (a1.contentVisit?.campaignId) push('content', 'info', Camera, 'Content visit');
    if (isBirthdayToday) push('bday', 'info', Cake, 'Birthday');
    return out;
  }, [appointment, client, service, setupPending, profitTier, awaitingReview, hasDeferredFee, isMember, hasPackage, hasInspiration, isBirthdayToday, estimatedArrival, tripFresh, overMinutes]);


  const head: { text: string; color: string } = (() => {
    const RED = '#B42318', INK = '#16171a', GREEN = '#1f7a4d', BLUE = '#164A86', MUTED = '#6d7075', AMBER = '#b45309';
    if (pushedMin > 0) return { text: `Starts +${pushedMin}`, color: RED };
    if (appointment.status === 'servicing') return stepStatus ? { text: stepStatus.text, color: stepStatus.tone === 'red' ? AMBER : INK } : isRunningOver ? { text: `${mins(overMinutes)} over`, color: AMBER } : { text: elapsedTime ? `In progress, ${elapsedTime}` : 'In progress', color: INK };
    if (appointment.checkInStatus === 'arrived') return { text: 'Here', color: GREEN };
    if (appointment.checkInStatus === 'running_late') return { text: estimatedArrival ? `Late, about ${estimatedArrival}` : 'Running late', color: RED };
    if (appointment.checkInStatus === 'on_my_way') return { text: estimatedArrival ? `On the way, about ${estimatedArrival}` : 'On the way', color: BLUE };
    if (appointment.status === 'ready_for_checkout') return { text: 'Ready to pay', color: BLUE };
    // Held, not confirmed yet (lib/held-booking, RX-01 S3b): while they pay, the hold ran out, or the deposit is due.
    if (appointment.status === 'pending_payment') { const h = heldOf(appointment, selectedTenant, client, Date.now()); if (h) return { text: h.cardText, color: AMBER }; }
    return { text: currentStatus?.text || '', color: MUTED };
  })();
  const headKeys = new Set(['live', 'behind', 'late', 'here', 'otw']);   // already said in the header

  const involvedStaff = useMemo(() => {
    const ids = new Set<string>();
    if (appointment.staffId) ids.add(appointment.staffId);
    const overrides = appointment.checkoutState?.serviceStaffOverrides || {};
    Object.values(overrides).forEach((sid: any) => { if (sid && typeof sid === 'string') ids.add(sid); });
    return staff.filter((s: Staff) => ids.has(s.id));
  }, [appointment, staff]);

  const measuredHeight = Number(heightPx);
  const tier = !Number.isFinite(measuredHeight) || measuredHeight >= 104
    ? 'full'
    : measuredHeight < 56
      ? 'compact'
      : 'medium';

  const chipCap = tier === 'full' ? 2 : 1;   // calmer cards: the header says what's happening; a chip or two says why

  const openDetails = () => onViewDetails(appointment);

  const runDecision = async (kind: 'approve' | 'decline') => {
    if (decisionBusy) return;
    setDecisionBusy(true);
    try {
      const res = kind === 'approve'
        ? await onApproveRequest(appointment)
        : await onDeclineRequest(appointment);
      if (res && res.ok) {
        setSettledStatus(res.nextStatus || (kind === 'approve' ? 'confirmed' : 'declined'));
      } else if (res && res.alreadyStatus) {
        setSettledStatus(String(res.alreadyStatus));
      }
    } finally {
      setDecisionBusy(false);
      setConfirmingDecline(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full group">
      {(service?.padBefore ?? 0) > 0 && <div style={{ height: `${((service?.padBefore ?? 0) / totalDuration) * 100}%` }} className="bg-muted/10 rounded-t-xl bg-[repeating-linear-gradient(-45deg,transparent,transparent_4px,rgba(0,0,0,0.05)_4px,rgba(0,0,0,0.05)_5px)]" />}
      <div style={{ height: `${(safeDuration / totalDuration) * 100}%` }} className="flex-1 min-h-0 overflow-hidden">
        <Card 
          className={cn(
            'px-2 py-1.5 sm:px-3 sm:py-2.5 border w-full h-full flex flex-col gap-1 sm:gap-1.5 transition-shadow duration-300 relative rounded-[14px] overflow-hidden bg-card border-border shadow-none hover:shadow-[0_8px_22px_-14px_rgba(22,23,26,0.35)]',
            (isRunningOver || appointment.isEscalated) && 'border-[#f2d3b0]',
            pushedMin > 0 && 'border-dashed border-[#D9A39C]',
            ['completed', 'cancelled', 'no_show', 'declined'].includes(String(appointment.status)) && 'opacity-70',
            awaitingDecision && 'bg-[repeating-linear-gradient(-45deg,transparent,transparent_5px,rgba(22,23,26,0.06)_5px,rgba(22,23,26,0.06)_7px)]',
            profitTier && profitStyles[profitTier].edgeClass
          )}
          role="button"
          tabIndex={0}
          // "colour by provider" (planner view settings) shows as a dot by the time
          aria-label={`Open details for ${client.name}`}
          onClick={openDetails}
          onKeyDown={(e: any) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetails(); }
          }}
        >
          {tier !== 'compact' && (
            <div className="flex min-w-0 items-center gap-2 text-[11px] sm:text-[12px] font-[500] tabular-nums leading-none text-muted-foreground">
              <span className="flex shrink-0 items-center gap-1.5">{edgeColor && <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: edgeColor }} />}{pushedMin > 0 ? <><s className="text-[#6d7075]">{format(safeDate(appointment.startTime), 'h:mm')}</s><span className="text-[#B42318]">~{format(new Date(expMs0), 'h:mm')}</span></> : format(safeDate(appointment.startTime), 'h:mm')}</span>
              <span className="min-w-0 flex-1 truncate text-center" style={{ color: head.color }}>{head.text}</span>
              <span className="shrink-0">{format(addMinutes(pushedMin > 0 ? new Date(expMs0) : safeDate(appointment.startTime), safeDuration), 'h:mm')}</span>
            </div>)}
          <StepRibbon service={service} appointment={appointment} height={tier === 'compact' ? 4 : 8} pushedMin={pushedMin} />
          <div className="flex items-start justify-between gap-1.5 sm:gap-2 min-w-0">
            <div className="min-w-0 flex-1 text-left">
                <div className={cn(
                    "items-center gap-1 mb-0.5 sm:mb-1",
                    tier === 'compact' ? "hidden" : "flex flex-nowrap overflow-hidden",
                )}>
                    {chips.filter((c) => !headKeys.has(c.key)).slice(0, chipCap).map(chip => {
                      const ChipIcon = chip.Icon;
                      return (
                        <span
                          key={chip.key}
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1 rounded-full px-2 h-5 text-[11px] sm:text-[12px] font-[600] ",
                            CHIP_TONES[chip.tone] || CHIP_TONES.info,
                            chip.key === 'live' && 'animate-pulse',
                          )}
                        >
                          <ChipIcon className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                          {chip.label}
                        </span>
                      );
                    })}
                    {chips.filter((c) => !headKeys.has(c.key)).length > chipCap && (
                      <span className="inline-flex shrink-0 items-center rounded-full px-2 h-5 text-[11px] sm:text-[12px] font-[600] bg-[#f5f5f7] text-[#6d7075]">
                        +{chips.filter((c) => !headKeys.has(c.key)).length - chipCap}
                      </span>
                    )}
                </div>
                <div className="flex items-baseline gap-2 mb-1">
                  {tier === 'compact' && <span className={cn("shrink-0 tabular-nums font-[700] leading-none text-[11px] sm:text-[12px]", appointment.status === 'servicing' ? (isRunningOver ? 'text-amber-700' : 'text-primary') : 'text-muted-foreground')}>
                    {appointment.status === 'servicing' && elapsedTime ? elapsedTime : format(safeDate(appointment.startTime), 'h:mm')}
                  </span>}
                  <p className="font-[600] tracking-[-0.01em] text-[14px] sm:text-[15px] text-foreground truncate leading-none flex-1 min-w-0">{client.name}</p>
                  {ticket !== null && tier !== 'compact' && appointment.status !== 'servicing' && (
                    <span className={cn(
                      'shrink-0 tabular-nums font-semibold tracking-tight leading-none text-[12px] sm:text-[13px]',
                      profitTier === 'negative' ? 'text-destructive' : 'text-foreground',
                    )}>
                      ${ticket.toFixed(0)}
                    </span>
                  )}
                </div>
                {tier !== 'compact' && (
                  <p className="text-[12px] sm:text-[13px] font-[500] text-muted-foreground truncate leading-snug">{service?.name || appointment.serviceName || 'Service'}</p>
                )}
                {holdReason && tier === 'full' && (
                  <p className="text-[12px] font-bold text-foreground/70 truncate">{holdReason}</p>
                )}
                {openIssue && tier !== 'compact' && (
                  <p className="text-[12px] font-bold text-destructive truncate">{openIssue.label}</p>
                )}
                {acceptConsequence && tier === 'full' && (
                  <p className="text-[12px] font-bold text-muted-foreground truncate">{acceptConsequence}</p>
                )}
            </div>
            <div className="flex flex-col items-end gap-1 shrink-0">
                <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="Appointment actions"
                    aria-label={`Actions for ${client.name}`}
                    className="h-11 w-11 sm:h-8 sm:w-8 rounded-full bg-card/70 border hover:bg-card active:scale-95 font-semibold"
                    onClick={e => e.stopPropagation()}
                    onKeyDown={e => e.stopPropagation()}
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="cf-settings cf-legacy min-w-[13rem] rounded-2xl border p-1">
                    {!canDecide && canReport && (
                      <>
                        <DropdownMenuItem onSelect={() => { onReportIssue(appointment); }} className="min-h-11 text-[14px] font-medium"><AlertTriangle className="mr-2 h-3.5 w-3.5" /> Report a problem</DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    {canResolve && (
                      <>
                        <DropdownMenuItem onSelect={() => { onResolveIssue(appointment); }} className="min-h-11 text-[14px] font-medium text-amber-700"><AlertTriangle className="mr-2 h-3.5 w-3.5" /> Resolve the problem</DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    {canDecide && (
                      <>
                        <DropdownMenuItem disabled={decisionBusy} onSelect={() => { void runDecision('approve'); }} className="min-h-11 text-[14px] font-medium"><CheckCircle className="mr-2 h-3.5 w-3.5" /> Accept the request</DropdownMenuItem>
                        {declinesDirectly
                          ? <DropdownMenuItem disabled={decisionBusy} onSelect={() => { setConfirmingDecline(true); }} className="min-h-11 text-[14px] font-medium text-destructive"><ShieldAlert className="mr-2 h-3.5 w-3.5" /> Decline the request</DropdownMenuItem>
                          : canReport
                            ? <DropdownMenuItem disabled={decisionBusy} onSelect={() => { onReportIssue(appointment); }} className="min-h-11 text-[14px] font-medium"><AlertTriangle className="mr-2 h-3.5 w-3.5" /> Report a problem</DropdownMenuItem>
                            : null}
                        <DropdownMenuSeparator />
                      </>
                    )}
                    <DropdownMenuItem onSelect={() => { openDetails(); }} className="min-h-11 text-[14px] font-medium"><FileText className="mr-2 h-3.5 w-3.5" /> Open the visit</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => { onEdit(appointment); }} className="min-h-11 text-[14px] font-medium"><Calendar className="mr-2 h-3.5 w-3.5" /> Edit</DropdownMenuItem>
                    {typeof onPrintTicket === 'function' && (
                      <DropdownMenuItem onSelect={() => { onPrintTicket(appointment); }} className="min-h-11 text-[14px] font-medium"><FileText className="mr-2 h-3.5 w-3.5" /> Print the ticket</DropdownMenuItem>
                    )}
                    {typeof onStartService === 'function' && !['servicing', 'ready_for_checkout', 'completed', 'cancelled', 'no_show', 'declined', 'requested'].includes(String(appointment.status)) && (
                      <DropdownMenuItem onSelect={() => { onStartService(appointment); }} className="min-h-11 text-[14px] font-medium"><Clock className="mr-2 h-3.5 w-3.5" /> Start</DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    {appointment.status === 'servicing' && <DropdownMenuItem onSelect={() => { onFinishService(appointment); }} className="min-h-11 text-[14px] font-medium"><Square className="mr-2 h-3.5 w-3.5" /> Finished</DropdownMenuItem>}
                    {appointment.status === 'ready_for_checkout' && <DropdownMenuItem onSelect={() => { onCompleteClick(appointment); }} className="min-h-11 text-[14px] font-medium"><CheckCircle className="mr-2 h-3.5 w-3.5" /> Take payment</DropdownMenuItem>}
                    <DropdownMenuItem onSelect={() => { onReschedule(appointment); }} className="min-h-11 text-[14px] font-medium"><Undo2 className="mr-2 h-3.5 w-3.5" /> Move to another time</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => { handleCopyCheckInLink({ stopPropagation: () => {} } as any); }} className="min-h-11 text-[14px] font-medium"><LinkIcon className="mr-2 h-3.5 w-3.5" /> Copy the visit link</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => { onDelete(appointment.id); }} className="min-h-11 text-[14px] font-medium text-destructive"><Trash2 className="mr-2 h-3.5 w-3.5" /> Delete</DropdownMenuItem>
                </DropdownMenuContent>
                </DropdownMenu>
                
                {involvedStaff.length > 1 && (
                    <div className="flex -space-x-3 overflow-hidden">
                        {involvedStaff.map(s => (
                            <TooltipProvider key={s.id}>
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <Avatar className="h-4 w-4 sm:h-5 sm:w-5 border border-background shadow-sm">
                                            <AvatarImage src={s.avatarUrl} className="object-cover" />
                                            <AvatarFallback className="text-[12px] sm:text-[12px] font-semibold">{(s.name || 'S')[0]}</AvatarFallback>
                                        </Avatar>
                                    </TooltipTrigger>
                                    <TooltipContent className="rounded-xl border font-semibold text-[12px]">{s.name}</TooltipContent>
                                </Tooltip>
                            </TooltipProvider>
                        ))}
                    </div>
                )}
            </div>
          </div>

          {appointment.status === 'servicing' && elapsedTime && tier === 'full' && !stepStatus && (
            <div className="flex-1 flex items-center justify-center py-0.5">
                <p className={cn("text-lg sm:text-xl font-[800] tabular-nums leading-none", isRunningOver ? "text-[#B42318]" : "text-foreground")}>{elapsedTime}</p>
            </div>
          )}

          <div className="mt-auto pt-1 sm:pt-2 flex items-center justify-between">
            <div className={cn("flex items-center gap-1.5 sm:gap-1.5", tier !== 'compact' && 'invisible')}>
                <div className={cn("w-1.5 h-1.5 rounded-full shadow-sm", currentStatus?.dotColor)} />
                <p className="text-[12px] font-semibold text-muted-foreground text-left">
                    {(appointment.checkInStatus === 'running_late' || appointment.checkInStatus === 'on_my_way') && estimatedArrival
                        ? `Est ${estimatedArrival}`
                        : currentStatus?.text || ''
                    }
                </p>
            </div>
            {canResolve && !canDecide && tier !== 'compact' && (
                <Button size="xs" aria-label={`Resolve the issue on ${client.name}'s booking`} className="min-h-11 sm:min-h-8 px-2 bg-[#b45309] text-white border-none font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); onResolveIssue(appointment); }}>Resolve</Button>
            )}
            {canDecide && tier !== 'compact' && !confirmingDecline && (
                <div className="flex items-center gap-1">
                    <Button size="xs" disabled={decisionBusy} aria-label={`Accept the request from ${client.name}`} className="min-h-11 sm:min-h-8 px-4 bg-primary text-white border-none font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); runDecision('approve'); }}>Accept</Button>
                    {declinesDirectly
                      ? <Button size="xs" variant="outline" disabled={decisionBusy} aria-label={`Decline the request from ${client.name}`} className="min-h-11 sm:min-h-8 px-4 border font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); setConfirmingDecline(true); }}>Decline</Button>
                      : canReport
                        ? <Button size="xs" variant="outline" disabled={decisionBusy} aria-label={`Report an issue with ${client.name}'s booking`} className="min-h-11 sm:min-h-8 px-4 border font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); onReportIssue(appointment); }}>Report</Button>
                        : null}
                </div>
            )}
            {canDecide && confirmingDecline && (
                <div className="flex items-center gap-1">
                    <span className="text-[12px] font-semibold text-destructive">{decisionChannel === 'request' ? 'Tell them no?' : 'Release it?'}</span>
                    <Button size="xs" disabled={decisionBusy} aria-label={`Confirm declining ${client.name}`} className="min-h-11 sm:min-h-8 px-2 bg-destructive text-white border-none font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); runDecision('decline'); }}>Yes</Button>
                    <Button size="xs" variant="outline" aria-label="Keep the request" className="min-h-11 sm:min-h-8 px-2 border font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); setConfirmingDecline(false); }}>Keep</Button>
                </div>
            )}
            {tier !== 'compact' && !canDecide && !canResolve && appointment.status === 'confirmed' && appointment.checkInStatus === 'arrived' && onStartService && (
                <Button size="xs" aria-label={`Start ${client.name}'s service`} className="min-h-11 sm:min-h-8 px-3 bg-primary text-white border-none font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); onStartService(appointment); }}>Start</Button>
            )}
            {tier !== 'compact' && appointment.status === 'servicing' && onFinishService && (
                <Button size="xs" aria-label={`${client.name} is finished`} className="min-h-11 sm:min-h-8 px-3 bg-primary text-white border-none font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); onFinishService(appointment); }}>Finished</Button>
            )}
            {appointment.status === 'ready_for_checkout' && (
                <Button size="xs" aria-label={`Take payment for ${client.name}`} className="min-h-11 sm:min-h-8 px-2.5 bg-primary text-white border-none font-semibold text-[13.5px] rounded-full active:scale-95" onClick={e => { e.stopPropagation(); onCompleteClick(appointment); }}>Pay</Button>
            )}
          </div>
        </Card>
      </div>
      {(service?.padAfter ?? 0) > 0 && <div style={{ height: `${((service?.padAfter ?? 0) / totalDuration) * 100}%` }} className="bg-muted/10 rounded-b-xl bg-[repeating-linear-gradient(-45deg,transparent,transparent_4px,rgba(0,0,0,0.05)_4px,rgba(0,0,0,0.05)_5px)]" />}
    </div>
  );
}
