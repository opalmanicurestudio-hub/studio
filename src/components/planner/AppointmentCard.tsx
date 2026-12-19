'use client';

// src/components/planner/AppointmentCard.tsx — A VISIT ON THE PLANNER'S DAY (design canvas VS-01, "The state is the
// card"). The visit's state carries the whole card (lib/visit-state): dark while it's in progress, green once they're
// here, warm when they're late, blue when it's ready to pay, a blue edge while they're on the way, striped while it's a
// request. The client's photo or initials and their name lead, then the service and the time; a group shows as faces.
// One chip says what's happening, one more says the thing that needs you, and one button for what comes next shows only
// when there's room for the whole of it. There's no "…" on the card: tap it for everything, or press and hold (right-
// click, or the menu key) for the quick menu. Setup and cleanup stay on the clock as labeled bands above and below.
//
// A card must render even when its service is gone: `service` is looked up by id and can come back undefined for a
// visit whose service was renamed or deleted, so every read of it is guarded and the visit's own length is the fallback.

import { needsConfirm } from '@/lib/confirm-ask';
import { visitClock, startedAt, expectedMinutes } from '@/lib/visit-clock';
import { formsToSign } from '@/lib/visit-requests';
import { StepRibbon, useStepStatus } from '@/components/planner/StepTimeline';
import { opsStatus } from '@/lib/appointment-ops';
import { visitTone, toneStyle, TONE, TONE_WORD, TINTED, initialsOf, type VisitTone } from '@/lib/visit-state';
import { arrivalOf, arrivalCardText, arrivalDetails, arrivalShown } from '@/lib/arrivals';
import { isRenterVisit } from '@/lib/visit-economics';
import { timeSpan } from '@/components/planner/PlannerRows';
import { useNow } from '@/components/planner/AgendaView';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { format, parseISO, addMinutes } from 'date-fns';
import {
  Clock, Trash2, CheckCircle2, FileText, Calendar, Link as LinkIcon, MapPin, Car, Square, Sparkles, AlertTriangle,
  Undo2, Scale, FileImage, ShieldAlert, TrendingDown, TrendingUp, Hourglass, CreditCard, Inbox, Coffee, Timer, Gift, Cake, Users, Copy, Move,
} from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn, safeNumber } from '@/lib/utils';
import { isAwaitingApproval, approvalChannel, holdReasonLabel, acceptConsequenceLabel, isDeadAppointment, canRaiseIssue } from '@/lib/booking-approval';
import { type Staff } from '@/lib/data';
import { appointmentReadiness } from '@/lib/appointment-requirements';
import { useInventory } from '@/context/InventoryContext';
import { useToast } from '@/hooks/use-toast';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { visitEconomics, signed, pctText, moneyText, bookedPriceOf, STATUS_WORD, type Economics } from '@/lib/visit-economics';
import { useProfitabilityVisibility } from '@/hooks/useProfitabilityVisibility';
import { useTenant } from '@/context/TenantContext';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { companionsOf, companionsLabel } from '@/lib/visit-together';
import { heldOf } from '@/lib/held-booking';

const mins = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;
const first = (n: string) => String(n || '').trim().split(/\s+/)[0] || '';
const andList = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] || '');

const safeDate = (val: any): Date => {
  if (!val) return new Date();
  if (val instanceof Date) return val;
  if (typeof val?.toDate === 'function') return val.toDate();
  if (typeof val === 'string') return parseISO(val);
  return new Date(val);
};

/** A face: the photo when there is one, else the initials, on the card's own colors. */
function Face({ name, url, size, live }: { name: string; url?: string | null; size: number; live: boolean }) {
  return (
    <Avatar className="shrink-0 rounded-full" style={{ width: size, height: size, boxShadow: `0 0 0 2px ${live ? 'var(--vs-live)' : 'var(--vs-card)'}` }}>
      {url ? <AvatarImage src={url} alt="" className="object-cover" /> : null}
      <AvatarFallback className="rounded-full font-semibold" style={{ fontSize: Math.max(10, Math.round(size * 0.38)), background: live ? 'rgb(255 255 255 / 0.16)' : 'var(--vs-soft)', color: live ? 'var(--vs-on-live)' : 'var(--vs-ink)' }}>
        {initialsOf(name)}
      </AvatarFallback>
    </Avatar>);
}

/** A labeled band for the time before or after the visit (setup, cleanup), striped so the day shows when you're busy. */
function Band({ label, heightPct, px, top }: { label: string; heightPct: number; px: number; top: boolean }) {
  return (
    <div aria-hidden className={cn('flex items-center overflow-hidden px-2', top ? 'rounded-t-xl' : 'rounded-b-xl')}
      style={{ height: `${heightPct}%`, background: 'repeating-linear-gradient(-45deg, var(--vs-soft) 0 5px, var(--vs-hatch) 5px 7px)' }}>
      {px >= 16 && <span className="truncate text-[11px] font-semibold leading-none" style={{ color: 'var(--vs-muted-strong)' }}>{label}</span>}
    </div>);
}

export function AppointmentCard({
  edgeColor,
  appointment,
  client,
  service,
  allServices,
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
  isPhone,
  party,             // { kind: 'party' | 'chain', position, total, names[] } when the visit is part of a group or a multi-stop visit
  clash,             // { fromMs, toMs, onFix } when another visit needs the same hands at the same time (lib/visit-overlap)
  notched,           // the right half is taken by a visit beside it for part of the time: keep the button on the left
  narrowFromPx,      // from how far down the card (in pixels, from its top) that right half is taken
  keepClear,         // [from, to] pixels down the card where a stack is pinned at its right side
  onShowGroup,       // () — light up everyone booked with them on the planner (when they're in a group)
  onChangeLength,    // (visit) — a new length without dragging the end (board PL-04)
  onDuplicate,       // (visit) — book the same again, for them or someone with them
  onPickUp,          // () — lift it to move by touch or keyboard: drag it, or tap a time and someone (board PL-04)
  holdToMove,        // the planner's day grid: pressing and holding lifts the card to move it (the grid does that), so a
                     // finger held down here doesn't open the menu; letting go without moving opens it (menuSignal)
  menuSignal,        // a number that changes when the grid asks for the quick menu (a hold let go without moving)
  lifted,            // held down and ready to move: shown raised
  expectedStartMs,   // live new start when a visit before it is running over (from the planner's delay chain)
}: any) {
  const { staff, inventory, consentForms } = useInventory();
  const { selectedTenant, role, can } = useTenant() as any;
  const { toast } = useToast();
  const { layerOn: showProfitability } = useProfitabilityVisibility();
  const nowDate = useNow(30000); const nowMs = nowDate.getTime();
  const [clock, setClock] = useState<{ over: number; left: number | null } | null>(null);
  const [confirmingDecline, setConfirmingDecline] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [settledStatus, setSettledStatus] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const press = useRef<{ timer: any; x: number; y: number; fired: boolean } | null>(null);
  // Picked up to move: the menu leaves focus where the moving bar put it.
  const pickedUp = useRef(false);
  // The press that opened the menu (a right-click, or a finger held down) ends over the menu: that release mustn't choose
  // an item. Cleared by the next press inside the menu.
  const openedByPress = useRef(false);
  // The quick summary on hover or keyboard focus (computers only); kept shut while the quick menu is open, and not
  // reopened by the focus the menu hands back when it closes.
  const [tipOpen, setTipOpen] = useState(false); const tipSkip = useRef(false);

  useEffect(() => {
    let timer: NodeJS.Timeout | undefined;
    if (appointment.status === 'servicing' && startedAt(appointment)) {
      // The one live clock (lib/visit-clock): service + add-ons + the client's usual extra time + any step extra.
      const update = () => { const c = visitClock(appointment, service, allServices || []); if (c) setClock({ over: c.overMinutes, left: c.leftMinutes }); };
      update();
      timer = setInterval(update, 15000);
    } else setClock(null);
    return () => { if (timer) clearInterval(timer); };
  }, [appointment.status, appointment.actualStartTime, service?.duration]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { if (press.current?.timer) clearTimeout(press.current.timer); }, []);

  const isBirthdayToday = useMemo(() => {
    if (!client?.birthday) return false;
    const birth = safeDate(client.birthday);
    const today = new Date();
    return birth.getDate() === today.getDate() && birth.getMonth() === today.getMonth();
  }, [client?.birthday]);

  // The owner's money layer (board PL-09, lib/visit-economics): the visit's contribution and margin, with where each number
  // came from; unknowns are pending, never a guessed profit. A renter's booking keeps its numbers to itself.
  const econ: Economics | null = useMemo(() => {
    if (!showProfitability || isDeadAppointment(appointment)) return null;
    const assignedStaff = (staff || []).find((s: Staff) => s.id === appointment.staffId);
    const addOns = ((appointment as any).addOnIds || []).map((id: string) => (allServices || []).find((x: any) => x.id === id)).filter(Boolean);
    return visitEconomics({ appointment, service, addOns, staffMember: assignedStaff, inventory: inventory || [], tenant: selectedTenant, canSeePay: ['owner', 'admin', 'manager'].includes(String(role)) || can('money.payroll') });
  }, [showProfitability, appointment, service, staff, inventory, allServices, selectedTenant, role, can]);
  const renterVisit = !!econ?.renter;

  // The ticket follows authority: whoever may see the margin sees the visit's price (useProfitabilityVisibility); never a renter's.
  const ticket = useMemo(() => {
    if (!showProfitability || isDeadAppointment(appointment) || renterVisit) return null;
    // The visit's own price for its service (else the service's), and its add-ons: the same price its profit is worked from.
    const total = bookedPriceOf(appointment, allServices || []);
    return total > 0 ? total : null;
  }, [showProfitability, appointment, service, allServices, renterVisit]);

  const handleCopyCheckInLink = () => {
    if (appointment.checkInToken) {
      navigator.clipboard.writeText(`${window.location.origin}/check-in/${appointment.checkInToken}`);
      toast({ title: 'Visit link copied' });
    }
  };

  useEffect(() => { if (settledStatus && appointment.status === settledStatus) setSettledStatus(null); }, [appointment.status, settledStatus]);

  const settled = !!settledStatus;
  const awaitingDecision = !settled && isAwaitingApproval(appointment);
  const decisionChannel = approvalChannel(appointment);
  const canDecide = awaitingDecision && typeof onApproveRequest === 'function' && typeof onDeclineRequest === 'function';
  // Someone who may not decline is given the path that solves it instead; the server enforces the same rule.
  const declinesDirectly = canDeclineDirectly !== false;
  const canReport = typeof onReportIssue === 'function' && canRaiseIssue(appointment);
  const openIssue = appointment.issue && appointment.issue.status === 'open' ? appointment.issue : null;
  const canResolve = !!openIssue && canResolveIssues === true && typeof onResolveIssue === 'function';
  const holdReason = awaitingDecision ? holdReasonLabel(appointment) : null;
  const acceptConsequence = awaitingDecision ? acceptConsequenceLabel(appointment, client) : null;

  const effectiveStatus = settledStatus || appointment.status;
  const tone: VisitTone = awaitingDecision ? 'request' : visitTone({ ...appointment, status: effectiveStatus }, nowMs, { expectedStartMs: Number(expectedStartMs) || undefined });
  const T = TONE[tone]; const live = tone === 'live';

  // Estimated arrival (lib/arrivals, the same reading as the front desk's arrivals): the time they told us (running
  // late), or their trip (a shared location by road, a spot they marked, what they told us). An estimate, never the
  // booked time.
  const a0: any = appointment;
  const hmOf = (v: number) => format(new Date(v), 'h:mm');
  const arr = arrivalOf(appointment, nowMs, hmOf);
  // A renter's guest's trip is the renter's business (the front desk's arrivals leave it out too).
  const tripShown = arrivalShown(arr) && !(isRenterVisit(appointment, (staff || []).find((m: any) => m.id === appointment.staffId)) && role !== 'renter');
  const arrText = tripShown ? arrivalCardText(arr, hmOf) : null;
  const arrHint = tripShown ? arrivalDetails(arr, safeDate(appointment.startTime).getTime(), nowMs, hmOf).join('. ') : undefined;
  const estimatedArrival = (() => {
    if (appointment.checkInStatus === 'running_late') {
      if (a0.etaAt) return format(safeDate(a0.etaAt), 'h:mm');
      if (appointment.lateTimeMinutes) return format(addMinutes(safeDate(appointment.startTime), appointment.lateTimeMinutes), 'h:mm');
    }
    return tripShown && arr.etaMs !== null ? hmOf(arr.etaMs) : null;
  })();

  const hasDeferredFee = safeNumber(appointment.checkoutState?.additionalCharge) > 0;
  const reqReadiness = appointment.requirements ? appointmentReadiness(appointment.requirements) : null;
  const setupPending = appointment.completionStatus === 'pending' || (reqReadiness ? reqReadiness.confirmationBlocking > 0 : false);
  const awaitingReview = (reqReadiness?.awaitingReview || 0) > 0;
  const stepStatus = useStepStatus(service, appointment);
  const startMs0 = safeDate(appointment.startTime).getTime(); const expMs0 = Number(expectedStartMs) || Date.parse(String(a0.expectedStartAt || '')) || 0;
  const startedYet = appointment.status === 'servicing' || !!a0.actualStartTime || ['completed', 'ready_for_checkout'].includes(String(appointment.status));
  const pushedMin = !startedYet && expMs0 > startMs0 + 60000 ? Math.round((expMs0 - startMs0) / 60000) : 0;

  const padBefore = Number(service?.padBefore) || 0, padAfter = Number(service?.padAfter) || 0;
  const safeDuration = Number(service?.duration ?? appointment.durationMinutes ?? 60) || 60;
  const totalDuration = safeDuration + padBefore + padAfter;

  // The one chip for what's happening: in words, with its icon.
  const stateChip: { Icon: any; text: string; hint?: string } | null = (() => {
    if (tone === 'live') {
      if (stepStatus) return { Icon: stepStatus.free ? Coffee : stepStatus.tone === 'red' ? AlertTriangle : Timer, text: stepStatus.text };
      if (clock && clock.over > 0) return { Icon: AlertTriangle, text: `${mins(clock.over)} over` };
      return { Icon: Timer, text: clock && clock.left != null ? `In progress, ${mins(clock.left)} left` : 'In progress' };
    }
    if (tone === 'here') return { Icon: CheckCircle2, text: 'Here' };
    // On their way (sharing their trip, or told us), whatever the tap said: the trip says more.
    if (arrText && (tone === 'way' || tone === 'late' || tone === 'booked')) return { Icon: Car, text: arrText, hint: arrHint };
    if (tone === 'late') {
      if (appointment.checkInStatus === 'running_late') return { Icon: Clock, text: estimatedArrival ? `About ${estimatedArrival}` : 'Running late' };
      const late = Math.max(1, Math.round((nowMs - Math.max(startMs0, expMs0 > startMs0 + 60000 ? expMs0 : 0)) / 60000));
      return { Icon: Clock, text: late >= 60 ? 'Not checked in' : `${mins(late)} late` };
    }
    if (tone === 'way') return { Icon: Car, text: estimatedArrival ? `On the way, about ${estimatedArrival}` : 'On the way' };
    if (tone === 'pay') return { Icon: CreditCard, text: 'Ready to pay' };
    if (tone === 'request') return { Icon: Inbox, text: decisionChannel === 'request' ? 'Request' : 'Waiting on a yes' };
    if (tone === 'owed') { const h = heldOf(appointment, selectedTenant, client, nowMs); return { Icon: Hourglass, text: h ? h.cardText : effectiveStatus === 'deposit_pending' ? 'Deposit due' : 'Deposit unpaid' }; }
    if (tone === 'done') return { Icon: CheckCircle2, text: effectiveStatus === 'cancelled' ? 'Canceled' : effectiveStatus === 'no_show' ? 'No-show' : effectiveStatus === 'declined' ? 'Declined' : 'Done' };
    if (pushedMin > 0) return { Icon: Clock, text: `Now about ${format(new Date(expMs0), 'h:mm')}` };
    return { Icon: Calendar, text: 'Booked' };
  })();

  // The one thing that needs you (the most pressing first), else one thing worth knowing at a glance.
  const needs = useMemo(() => {
    const a1: any = appointment; const c1: any = client || {};
    const alert: { Icon: any; text: string }[] = []; const info: { Icon: any; text: string }[] = [];
    if (clash) alert.push({ Icon: AlertTriangle, text: `Double booked, ${format(new Date(clash.fromMs), 'h:mm')} to ${format(new Date(clash.toMs), 'h:mm')}` });
    if (appointment.isEscalated) alert.push({ Icon: ShieldAlert, text: 'Manager' });
    if (openIssue) alert.push({ Icon: AlertTriangle, text: openIssue.label || 'A problem' });
    if (!['servicing', 'completed'].includes(String(appointment.status))) {
      const ops = opsStatus(appointment, new Date());
      if (ops.status === 'eta_overdue' || ops.status === 'decision_needed' || ops.status === 'arrived_payment_required') alert.push({ Icon: AlertTriangle, text: ops.label });
      else if (a1.studioAskedToMove) alert.push({ Icon: Clock, text: 'Asked to reschedule' });
    }
    if (formsToSign(a1, service, c1, consentForms, selectedTenant).length && !['completed', 'cancelled', 'declined'].includes(String(appointment.status))) alert.push({ Icon: FileImage, text: 'Form to sign' });
    if (setupPending) alert.push({ Icon: AlertTriangle, text: 'Prep' });
    if (econ && !econ.renter && econ.status === 'loss') alert.push({ Icon: TrendingDown, text: `A loss, ${signed(econ.contribution)}` });
    if (awaitingReview) alert.push({ Icon: FileImage, text: 'Review' });
    if (hasDeferredFee) alert.push({ Icon: Scale, text: 'Fee' });
    { const t0 = startMs0; if (needsConfirm(a1) && t0 > nowMs && t0 - nowMs < 48 * 3600000) alert.push({ Icon: Clock, text: 'Not confirmed' }); }
    if (a1.fixBrief || a1.isRedo) (a1.fixBrief?.safety ? alert : info).push({ Icon: Sparkles, text: a1.fixBrief?.handover ? 'Fix, read the case' : 'Free fix' });
    if (c1.id && (c1.totalVisits === 0 || c1.visitCount === 0 || c1.isNew === true || (Array.isArray(c1.visitHistory) && c1.visitHistory.length === 0))) info.push({ Icon: Sparkles, text: 'First visit' });
    if (companionsOf(a1)) info.push({ Icon: Users, text: companionsLabel(a1) });
    if (isBirthdayToday) info.push({ Icon: Cake, text: 'Birthday' });
    if (c1.lastVisitNote || c1.nextVisitNote || a1.noteFromLastTime) info.push({ Icon: FileImage, text: 'Note from last time' });
    if (Number(c1.giftBalanceCents) > 0 && !['completed', 'cancelled', 'declined'].includes(String(appointment.status))) info.push({ Icon: Gift, text: `Gift card $${(Number(c1.giftBalanceCents) / 100).toFixed(0)}` });
    return { alert: alert[0] || null, info: info[0] || null, all: [...alert, ...info].map((x) => x.text) };
  }, [appointment, client, service, consentForms, selectedTenant, setupPending, econ, awaitingReview, hasDeferredFee, isBirthdayToday, openIssue, nowMs, startMs0, clash?.fromMs, clash?.toMs]); // eslint-disable-line react-hooks/exhaustive-deps

  const involvedStaff = useMemo(() => {
    const ids = new Set<string>();
    if (appointment.staffId) ids.add(appointment.staffId);
    Object.values(appointment.checkoutState?.serviceStaffOverrides || {}).forEach((sid: any) => { if (sid && typeof sid === 'string') ids.add(sid); });
    return (staff || []).filter((s: Staff) => ids.has(s.id));
  }, [appointment, staff]);

  // Room on the card: the body is the card less its setup and cleanup bands.
  const measured = Number(heightPx);
  const bodyPx = Number.isFinite(measured) ? measured * (safeDuration / Math.max(1, totalDuration)) : 200;
  const tier = bodyPx < 56 ? 'compact' : bodyPx < 100 ? 'medium' : 'full';
  // What fits, top down: the name row, the service, the chips, the time, the steps, then the button (only when the whole
  // of it fits: 44 points on a phone, 32 on a computer). Nothing is squeezed on top of anything else.
  // Heights: padding and border 18, the name row 28, a text row 18, the steps 10, the chips 24, the button 44 on a phone
  // and 32 on a computer, and 4 between rows.
  let left = bodyPx - 18 - 28;
  const take = (h: number, want = true) => { if (want && left >= h + 4) { left -= h + 4; return true; } return false; };
  const fitService = take(18);
  const fitChips = fitService && take(24);
  const fitTime = fitChips && take(18);
  const fitRibbon = fitTime && take(10);
  const fitHold = fitRibbon && take(18, !!(holdReason || acceptConsequence));
  const fits = { service: fitService, chips: fitChips, time: fitTime, ribbon: fitRibbon, hold: fitHold };

  // Rows that reach the stretch where a visit sits beside this one keep to the left half, so nothing is cut off.
  const padBeforePx = Number.isFinite(measured) ? measured * (padBefore / Math.max(1, totalDuration)) : 0;
  const narrowAt = notched && Number.isFinite(Number(narrowFromPx)) ? Number(narrowFromPx) - padBeforePx : null;
  // Rows beside a stack pinned at the side of the day keep clear of it.
  const clear: [number, number][] = ((keepClear || []) as [number, number][]).map(([a, b]) => [a - padBeforePx, b - padBeforePx]);
  const besideStack = (top: number, h: number) => clear.some(([a, b]) => top < b && top + h > a);
  let rowY = 9;
  const row = (h: number, on = true): React.CSSProperties | undefined => { if (!on) return undefined; const top = rowY; rowY += h + 4;
    return narrowAt !== null && top + h > narrowAt ? { maxWidth: 'calc(50% - 10px)' } : besideStack(top, h) ? { maxWidth: 'calc(100% - 52px)' } : undefined; };

  const openDetails = () => onViewDetails(appointment);

  const runDecision = async (kind: 'approve' | 'decline') => {
    if (decisionBusy) return;
    setDecisionBusy(true);
    try {
      const res = kind === 'approve' ? await onApproveRequest(appointment) : await onDeclineRequest(appointment);
      if (res && res.ok) setSettledStatus(res.nextStatus || (kind === 'approve' ? 'confirmed' : 'declined'));
      else if (res && res.alreadyStatus) setSettledStatus(String(res.alreadyStatus));
    } finally {
      setDecisionBusy(false);
      setConfirmingDecline(false);
    }
  };

  // Press and hold on a touch screen opens the quick menu; moving the finger lets the planner scroll instead.
  const pressDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch' || holdToMove) return;
    const p = { timer: null as any, x: e.clientX, y: e.clientY, fired: false };
    p.timer = setTimeout(() => { p.fired = true; openedByPress.current = true; setMenuOpen(true); }, 500);
    press.current = p;
  };
  const pressMove = (e: React.PointerEvent) => { const p = press.current; if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) { clearTimeout(p.timer); press.current = null; } };
  const pressEnd = () => { const p = press.current; if (p && !p.fired) { clearTimeout(p.timer); press.current = null; } };
  // The grid asks for the menu: a hold let go without moving (the release is already over, so nothing under it is chosen).
  useEffect(() => { if (menuSignal) setMenuOpen(true); }, [menuSignal]);

  const name = client?.name || appointment.clientName || 'Guest';
  const photo = client?.avatarUrl || client?.photoUrl || null;
  const isParty = party?.kind === 'party' && Array.isArray(party?.names) && party.names.length > 1;
  const others: string[] = isParty ? party.names.filter((n: string, i: number) => i !== (Number(party.position) || 1) - 1) : [];
  const shownStart = pushedMin > 0 ? new Date(expMs0) : safeDate(appointment.startTime);
  // The visit's whole length: add-ons, their usual extra time and a length the team set (lib/visit-clock); the card,
  // its spoken label and its summary all end there.
  const wholeMin = Math.max(1, Math.round(expectedMinutes(appointment, service, allServices || [])) || safeDuration);
  const shownEnd = addMinutes(shownStart, wholeMin);
  const serviceLine = `${service?.name || appointment.serviceName || 'Service'}${isParty ? `, a group of ${party.total}` : party?.kind === 'chain' ? `, part ${party.position} of ${party.total}` : ''}`;
  const timeLine = `${timeSpan(shownStart, shownEnd)}${ticket !== null && !live ? `, $${ticket.toFixed(0)}` : ''}`;
  const moneyChip: { Icon: any; text: string; color: string } | null = !econ ? null
    : econ.renter ? { Icon: Users, text: 'Renter’s booking', color: 'var(--vs-muted-strong)' }
    : econ.contribution === null ? { Icon: TrendingDown, text: 'Profit pending', color: 'var(--vs-muted-strong)' }
    : { Icon: econ.contribution < 0 ? TrendingDown : TrendingUp, text: `${signed(econ.contribution)}, ${pctText(econ.marginPct)}`,
        color: econ.status === 'on_target' ? 'var(--vs-here-ink)' : econ.status === 'loss' || econ.status === 'cost_review' ? 'var(--vs-late-ink)' : 'var(--vs-muted-strong)' };
  const tinted = TINTED.has(tone);
  const chipStyle = (kind: 'state' | 'alert' | 'info'): React.CSSProperties => live
    ? { background: 'rgb(255 255 255 / 0.14)', color: 'var(--vs-on-live)' }
    : kind === 'alert' ? { background: tinted ? 'var(--vs-card)' : 'color-mix(in srgb, var(--vs-late) 14%, transparent)', color: 'var(--vs-late-ink)' }
    : kind === 'info' ? { background: tinted ? 'var(--vs-card)' : 'var(--vs-soft)', color: 'var(--vs-muted-strong)' }
    : { background: tinted ? 'var(--vs-card)' : `color-mix(in srgb, ${TONE_WORD[tone]} 14%, transparent)`, color: TONE_WORD[tone] };
  const chip = (c: { Icon: any; text: string; hint?: string }, kind: 'state' | 'alert' | 'info', pop = false) => { const I = c.Icon; return (
    <span key={`${kind}-${c.text}`} title={c.hint} className="inline-flex h-6 max-w-full shrink-0 items-center gap-1 rounded-full px-2 text-[12px] font-semibold" style={chipStyle(kind)}>
      <I className={cn('h-3 w-3 shrink-0', pop && 'vs-pop')} aria-hidden="true" /><span className="truncate">{c.text}</span>
    </span>); };
  const buttonStyle: React.CSSProperties = live ? { background: 'var(--vs-on-live)', color: 'var(--vs-live)' } : { background: 'var(--vs-ink)', color: 'var(--vs-card)' };
  const btnClass = 'h-11 sm:h-8 shrink-0 rounded-full px-4 text-[13.5px] font-semibold active:scale-95 transition-transform disabled:opacity-60';
  const outlineClass = 'h-11 sm:h-8 shrink-0 rounded-full border px-4 text-[13.5px] font-semibold active:scale-95 transition-transform disabled:opacity-60';

  // The one button for what comes next.
  const nextButton: React.ReactNode = (() => {
    const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };
    if (canDecide && confirmingDecline) return (
      <span className="flex items-center gap-1.5">
        <span className="text-[12.5px] font-semibold" style={{ color: 'var(--vs-late-ink)' }}>{decisionChannel === 'request' ? 'Tell them no?' : 'Release it?'}</span>
        <button type="button" disabled={decisionBusy} aria-label={`Confirm declining ${name}`} className={btnClass} style={{ background: 'var(--bad-ink)', color: 'var(--vs-card)' }} onClick={stop(() => { void runDecision('decline'); })}>Yes</button>
        <button type="button" aria-label="Keep the request" className={outlineClass} style={{ borderColor: T.line }} onClick={stop(() => setConfirmingDecline(false))}>Keep</button>
      </span>);
    if (canDecide) return (
      <span className="flex items-center gap-1.5">
        <button type="button" disabled={decisionBusy} aria-label={`Accept the request from ${name}`} className={btnClass} style={buttonStyle} onClick={stop(() => { void runDecision('approve'); })}>Accept</button>
        {declinesDirectly
          ? <button type="button" disabled={decisionBusy} aria-label={`Decline the request from ${name}`} className={outlineClass} style={{ borderColor: T.line }} onClick={stop(() => setConfirmingDecline(true))}>Decline</button>
          : canReport ? <button type="button" disabled={decisionBusy} aria-label={`Report an issue with ${name}'s booking`} className={outlineClass} style={{ borderColor: T.line }} onClick={stop(() => onReportIssue(appointment))}>Report</button> : null}
      </span>);
    if (appointment.status === 'servicing' && onFinishService) return <button type="button" aria-label={`${name} is finished`} className={btnClass} style={buttonStyle} onClick={stop(() => onFinishService(appointment))}>Finished</button>;
    if (clash && typeof clash.onFix === 'function') return <button type="button" aria-label={`Fix the double booking with ${name}`} className={btnClass} style={{ background: 'var(--vs-late)', color: 'var(--vs-card)' }} onClick={stop(() => clash.onFix())}>Fix</button>;
    if (canResolve) return <button type="button" aria-label={`Resolve the issue on ${name}'s booking`} className={btnClass} style={{ background: 'var(--vs-late)', color: 'var(--vs-card)' }} onClick={stop(() => onResolveIssue(appointment))}>Resolve</button>;
    if (appointment.status === 'ready_for_checkout' && onCompleteClick) return <button type="button" aria-label={`Take payment for ${name}`} className={btnClass} style={buttonStyle} onClick={stop(() => onCompleteClick(appointment))}>{ticket !== null ? `Pay $${ticket.toFixed(0)}` : 'Pay'}</button>;
    if (appointment.status === 'confirmed' && appointment.checkInStatus === 'arrived' && onStartService) return <button type="button" aria-label={`Start ${name}'s service`} className={btnClass} style={buttonStyle} onClick={stop(() => onStartService(appointment))}>Start</button>;
    return null;
  })();

  // The quick summary: what the card may not have room for, in a few lines.
  const addOnNames: string[] = ((appointment as any).addOnIds || []).map((id: string) => (allServices || []).find((x: any) => x.id === id)?.name).filter(Boolean);
  const summary: string[] = [
    `${serviceLine}${addOnNames.length ? `, with ${andList(addOnNames)}` : ''}`,
    `${timeSpan(shownStart, shownEnd)}, ${mins(wholeMin)}${pushedMin > 0 ? `, booked for ${format(safeDate(appointment.startTime), 'h:mm')}` : ''}`,
    ...(involvedStaff.length ? [`With ${andList(involvedStaff.map((x: Staff) => first(x.name)))}`] : []),
    ...(holdReason || acceptConsequence ? [String(holdReason || acceptConsequence)] : []),
    ...needs.all,
    ...(econ ? [econ.renter ? 'A renter’s own booking: their money is theirs'
      : econ.contribution === null ? `Profit pending: ${econ.pending.join(', ').toLowerCase()}`
      : `Profit about ${moneyText(econ.contribution)} (${pctText(econ.marginPct)}), ${STATUS_WORD[econ.status].toLowerCase()}${econ.review.length ? `. ${econ.review[0]}` : ''}`] : []),
  ].filter((l, i, arr) => l && arr.indexOf(l) === i);

  const menuItem = 'min-h-11 text-[14px] font-medium';
  const S0 = toneStyle(tone);
  // A double booking puts an amber edge all round the card, on top of its state.
  const S = clash ? { ...S0, boxShadow: `${S0.boxShadow === 'none' ? '' : `${S0.boxShadow}, `}inset 0 0 0 2px var(--vs-late)` } : S0;

  return (
    <div className="group flex h-full w-full flex-col">
      {padBefore > 0 && <Band top label={`Setup, ${mins(padBefore)}${first(name) ? `, before ${first(name)}` : ''}`} heightPct={(padBefore / totalDuration) * 100} px={Number.isFinite(measured) ? measured * (padBefore / totalDuration) : 0} />}
      <div style={{ height: `${(safeDuration / totalDuration) * 100}%` }} className="min-h-0 flex-1 overflow-hidden">
        <TooltipProvider delayDuration={450} disableHoverableContent>
        <Tooltip open={!isPhone && tipOpen && !menuOpen} onOpenChange={(o) => { if (o && tipSkip.current) { tipSkip.current = false; return; } setTipOpen(o); }}>
        <TooltipTrigger asChild>
        <div
          ref={cardRef}
          data-visit-card
          className={cn(
            'relative flex h-full w-full select-none flex-col gap-1 overflow-hidden rounded-[14px] border px-2 py-1.5 outline-none transition-[background-color,box-shadow] duration-500 sm:px-3 sm:py-2 focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-[3px]',
            live ? 'focus-visible:outline-[color:var(--vs-on-live)]' : 'focus-visible:outline-[color:var(--vs-pay)]',
          )}
          style={{ ...S, WebkitTouchCallout: 'none', ...(lifted ? { transform: 'scale(1.02)', boxShadow: '0 0 0 2px var(--vs-ink)', transition: 'transform 120ms ease-out' } : {}) } as React.CSSProperties}
          role="button"
          tabIndex={0}
          aria-label={`${name}, ${service?.name || appointment.serviceName || 'a visit'}, ${timeSpan(shownStart, shownEnd)}${stateChip ? `, ${stateChip.text}` : ''}. Open the visit; press and hold, or use the menu key, for quick actions.`}
          aria-haspopup="menu"
          onClick={() => { if (press.current?.fired) { press.current = null; return; } press.current = null; openDetails(); }}
          onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetails(); } }}
          onContextMenu={(e) => { e.preventDefault(); openedByPress.current = e.button === 2 || e.ctrlKey || press.current?.fired === true; setMenuOpen(true); }}
          onPointerDown={pressDown} onPointerMove={pressMove} onPointerUp={pressEnd} onPointerCancel={pressEnd} onPointerLeave={pressEnd}
        >
          <DropdownMenu open={menuOpen} onOpenChange={(o) => { setMenuOpen(o); if (!o) { press.current = null; openedByPress.current = false; } }} modal={false}>
            <DropdownMenuTrigger asChild><span aria-hidden className="pointer-events-none absolute right-2 top-2 h-px w-px overflow-hidden whitespace-nowrap text-[0px]" tabIndex={-1}>Quick actions for {name}</span></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="cf-settings cf-legacy min-w-[13rem] rounded-2xl border p-1"
              onPointerDownCapture={() => { openedByPress.current = false; }}
              onPointerUpCapture={(e) => { if (openedByPress.current) { openedByPress.current = false; e.preventDefault(); } }}
              onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => { e.preventDefault(); if (pickedUp.current) { pickedUp.current = false; return; } tipSkip.current = true; cardRef.current?.focus(); }}>
              {canDecide && <>
                <DropdownMenuItem disabled={decisionBusy} onSelect={() => { void runDecision('approve'); }} className={menuItem}><CheckCircle2 className="mr-2 h-3.5 w-3.5" /> Accept the request</DropdownMenuItem>
                {declinesDirectly
                  ? <DropdownMenuItem disabled={decisionBusy} onSelect={() => setConfirmingDecline(true)} className={cn(menuItem, 'text-destructive')}><ShieldAlert className="mr-2 h-3.5 w-3.5" /> Decline the request</DropdownMenuItem>
                  : canReport ? <DropdownMenuItem disabled={decisionBusy} onSelect={() => onReportIssue(appointment)} className={menuItem}><AlertTriangle className="mr-2 h-3.5 w-3.5" /> Report a problem</DropdownMenuItem> : null}
                <DropdownMenuSeparator />
              </>}
              {!canDecide && canReport && <><DropdownMenuItem onSelect={() => onReportIssue(appointment)} className={menuItem}><AlertTriangle className="mr-2 h-3.5 w-3.5" /> Report a problem</DropdownMenuItem><DropdownMenuSeparator /></>}
              {canResolve && <><DropdownMenuItem onSelect={() => onResolveIssue(appointment)} className={cn(menuItem, 'text-amber-700')}><AlertTriangle className="mr-2 h-3.5 w-3.5" /> Resolve the problem</DropdownMenuItem><DropdownMenuSeparator /></>}
              <DropdownMenuItem onSelect={openDetails} className={menuItem}><FileText className="mr-2 h-3.5 w-3.5" /> Open the visit</DropdownMenuItem>
              {typeof onShowGroup === 'function' && <DropdownMenuItem onSelect={() => onShowGroup()} className={menuItem}><Users className="mr-2 h-3.5 w-3.5" /> Show who they’re with</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => onEdit(appointment)} className={menuItem}><Calendar className="mr-2 h-3.5 w-3.5" /> Edit</DropdownMenuItem>
              {typeof onPrintTicket === 'function' && <DropdownMenuItem onSelect={() => onPrintTicket(appointment)} className={menuItem}><FileText className="mr-2 h-3.5 w-3.5" /> Print the ticket</DropdownMenuItem>}
              {typeof onStartService === 'function' && !['servicing', 'ready_for_checkout', 'completed', 'cancelled', 'no_show', 'declined', 'requested'].includes(String(appointment.status)) && (
                <DropdownMenuItem onSelect={() => onStartService(appointment)} className={menuItem}><Clock className="mr-2 h-3.5 w-3.5" /> Start</DropdownMenuItem>)}
              <DropdownMenuSeparator />
              {appointment.status === 'servicing' && <DropdownMenuItem onSelect={() => onFinishService(appointment)} className={menuItem}><Square className="mr-2 h-3.5 w-3.5" /> Finished</DropdownMenuItem>}
              {appointment.status === 'ready_for_checkout' && <DropdownMenuItem onSelect={() => onCompleteClick(appointment)} className={menuItem}><CreditCard className="mr-2 h-3.5 w-3.5" /> Take payment</DropdownMenuItem>}
              {typeof onPickUp === 'function' && <DropdownMenuItem onSelect={() => { pickedUp.current = true; onPickUp(); }} className={menuItem}><Move className="mr-2 h-3.5 w-3.5" /> Pick up and move</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => onReschedule(appointment)} className={menuItem}><Undo2 className="mr-2 h-3.5 w-3.5" /> Move to another time</DropdownMenuItem>
              {typeof onChangeLength === 'function' && <DropdownMenuItem onSelect={() => onChangeLength(appointment)} className={menuItem}><Timer className="mr-2 h-3.5 w-3.5" /> Change the length</DropdownMenuItem>}
              {typeof onDuplicate === 'function' && <DropdownMenuItem onSelect={() => onDuplicate(appointment)} className={menuItem}><Copy className="mr-2 h-3.5 w-3.5" /> Duplicate for someone</DropdownMenuItem>}
              {appointment.checkInToken && <DropdownMenuItem onSelect={handleCopyCheckInLink} className={menuItem}><LinkIcon className="mr-2 h-3.5 w-3.5" /> Copy the visit link</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onDelete(appointment.id)} className={cn(menuItem, 'text-destructive')}><Trash2 className="mr-2 h-3.5 w-3.5" /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {tier === 'compact' ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <Face name={name} url={photo} size={20} live={live} />
              <p className="min-w-0 flex-1 truncate text-[13.5px] font-semibold leading-none">{name}</p>
              <span className="shrink-0 text-[12px] font-semibold tabular-nums leading-none" style={{ color: tone === 'booked' ? T.soft : TONE_WORD[tone] === 'var(--vs-ink)' ? T.soft : TONE_WORD[tone] }}>
                {stateChip && tone !== 'booked' ? stateChip.text : format(shownStart, 'h:mm')}
              </span>
            </div>
          ) : (<>
            <div className="flex min-w-0 shrink-0 items-center gap-2" style={row(28)}>
              {isParty ? (
                <span className="flex shrink-0 -space-x-2">
                  <Face name={name} url={photo} size={tier === 'full' ? 28 : 24} live={live} />
                  {others.slice(0, 2).map((n, i) => <Face key={`${n}-${i}`} name={n} size={tier === 'full' ? 28 : 24} live={live} />)}
                </span>
              ) : <Face name={name} url={photo} size={tier === 'full' ? 28 : 24} live={live} />}
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {edgeColor && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: edgeColor }} />}
                <span className="min-w-0 truncate text-[15px] font-semibold leading-tight tracking-[-0.01em] sm:text-[16px]">{name}</span>
              </span>
              {involvedStaff.length > 1 && tier === 'full' && (
                <span className="flex shrink-0 -space-x-1.5" aria-label={`With ${involvedStaff.map((s: Staff) => first(s.name)).join(' and ')}`}>
                  {involvedStaff.slice(0, 3).map((s: Staff) => <Face key={s.id} name={s.name} url={s.avatarUrl} size={18} live={live} />)}
                </span>)}
            </div>
            {fits.service && <p className="shrink-0 truncate text-[12.5px] font-medium leading-snug sm:text-[13px]" style={{ color: T.soft, ...row(18) }}>
              {fits.time ? serviceLine : `${serviceLine}, ${format(shownStart, 'h:mm')}`}
            </p>}
            {fits.time && <p className="shrink-0 truncate text-[12.5px] font-medium tabular-nums leading-snug sm:text-[13px]" style={{ color: T.soft, ...row(18) }}>
              {pushedMin > 0 && <s className="mr-1">{format(safeDate(appointment.startTime), 'h:mm')}</s>}{timeLine}
            </p>}
            {fits.ribbon && <div className="shrink-0 py-0.5" style={row(10)}><StepRibbon service={service} appointment={appointment} height={6} pushedMin={pushedMin} ink={live ? 'var(--vs-on-live)' : 'var(--vs-ink)'} /></div>}
            {fits.hold && (holdReason || acceptConsequence) && <p className="shrink-0 truncate text-[12px] font-semibold leading-[18px]" style={{ color: T.soft, ...row(18) }}>{holdReason || acceptConsequence}</p>}
            {fits.chips && <div className="flex h-6 min-w-0 shrink-0 flex-wrap items-center gap-1 overflow-hidden" style={row(24)}>
              {clash && needs.alert ? <>{chip(needs.alert, 'alert')}{stateChip && chip(stateChip, 'state', tone === 'here')}</> : <>
                {stateChip && chip(stateChip, 'state', tone === 'here')}
                {fits.time && (needs.alert ? chip(needs.alert, 'alert') : moneyChip ? <span key="money" className="inline-flex h-6 max-w-full shrink-0 items-center gap-1 rounded-full px-2 text-[12px] font-semibold tabular-nums" style={{ ...chipStyle('info'), color: live ? 'var(--vs-on-live)' : moneyChip.color }}><moneyChip.Icon className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{moneyChip.text}</span></span> : needs.info ? chip(needs.info, 'info') : null)}
              </>}
            </div>}
            {nextButton && take(isPhone ? 44 : 32, fits.ribbon) && <div className={cn('mt-auto flex shrink-0', notched || besideStack(bodyPx - 9 - (isPhone ? 44 : 32), isPhone ? 44 : 32) ? 'justify-start' : 'justify-end')} style={narrowAt !== null && narrowAt < bodyPx ? { maxWidth: 'calc(50% - 10px)' } : undefined}>{nextButton}</div>}
          </>)}
        </div>
        </TooltipTrigger>
        <TooltipContent side="right" align="start" sideOffset={8} className="max-w-[300px] rounded-2xl px-3.5 py-3">
          <p className="flex items-baseline justify-between gap-3"><span className="truncate text-[14px] font-semibold">{name}</span>
            {stateChip && <span className="shrink-0 text-[12.5px] font-semibold" style={{ color: TONE_WORD[tone] === 'var(--vs-ink)' ? undefined : TONE_WORD[tone] }}>{stateChip.text}</span>}</p>
          {summary.map((l) => <p key={l} className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{l}</p>)}
        </TooltipContent>
        </Tooltip>
        </TooltipProvider>
      </div>
      {padAfter > 0 && <Band top={false} label={`Cleanup, ${mins(padAfter)}`} heightPct={(padAfter / totalDuration) * 100} px={Number.isFinite(measured) ? measured * (padAfter / totalDuration) : 0} />}
    </div>
  );
}
