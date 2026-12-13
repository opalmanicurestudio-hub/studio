'use client';
import { unitCost } from '@/lib/product-cost';
import { useVisitTransactions } from '@/hooks/use-transactions';
import { ReadyCard, ChairCard, AfterCard, SendToClient } from '@/components/visit/VisitFlow';
import { MidServiceAddOnSheet } from '@/components/visit/AddOnSheet';
import { visitClock, startedAt } from '@/lib/visit-clock';
import { swapShare, swapAssist } from '@/lib/swap-credit';
import { klairSettings } from '@/lib/klair';
import { openKlair } from '@/components/klair/Klair';
import { VisitCue } from '@/components/loyalty/VisitCue';
import { logHealthOpen } from '@/lib/health-view-client';
import { PrepSummary } from '@/components/staff-portal/PrepSummary';
import { VisitMoments } from '@/components/opportunities/VisitMoments';
import { DayChange } from '@/components/staff-portal/DayChange';
import { isSoloTeam } from '@/lib/solo';
import { shapeOf, othersCanTake, offerCanReach } from '@/lib/business-shape';
import { QuickActions, type QuickTile } from '@/components/visit/QuickActions';
import { opsCan, opsLevelOf } from '@/lib/appointment-ops';
import { readinessOf } from '@/lib/visit-readiness';
import { earlierRoom, quickBlocked, type QuickMessageKind } from '@/lib/quick-message';
import { seatsOf } from '@/lib/waiting-area';
import { QuickMessageFirst } from '@/components/visit/QuickMessageFirst';
import { ComeEarlierFirst } from '@/components/visit/ComeEarlierFirst';
import { PayLinkSheet } from '@/components/visit/PayLinkSheet';
import { tenantTimeZone } from '@/lib/tenant-time';
import { nicheOf, prepNoteFor } from '@/lib/niche';
import { shrink } from '@/components/making-it-right/VoiceNote';

import { AssistPicker } from '@/components/planner/AssistPicker';
import { StepTimeline } from '@/components/planner/StepTimeline';
import { stateOf, elapsedLabel, useNow } from '@/components/planner/AgendaView';
import { timeSpan, Icon } from '@/components/planner/PlannerRows';
import { LastFormula, PartsPlan, AddAsYouGo, ThisVisitFormula, VisitCharges, HandoffLog, recipeFormula, addToFormula } from '@/components/visit/VisitWork';
import { ProductsUsed } from '@/components/visit/ProductsUsed';
import { SettingsStyle } from '@/components/settings/settings-style';
import { VisitTicket } from '@/components/visit/VisitTicket';
import { getAuth } from 'firebase/auth';
import { placeOf } from '@/lib/service-place';
import { hasRealCard } from '@/lib/card-on-file';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { GiveShareBack } from '@/components/planner/GiveShareBack';
import { RequestDecisionPanel } from '@/components/appointments/RequestDecisionPanel';
import { HeldBooking } from '@/components/planner/HeldBooking';
import { isManagerRole } from '@/lib/permissions';
import { ProviderLateFirst, lateOpensFirst, postProviderLate, type LateAsk } from '@/components/ops/ProviderLateFirst';
import { opensFirstFor } from '@/lib/send-first';
import { OpenFirst } from '@/components/messages/OpenFirst';
import { OpenFirstSheet } from '@/components/messages/OpenFirstSheet';
import { isAwaitingApproval } from '@/lib/booking-approval';
import { PrivateImg, resolvePrivateUrl, openPrivateFile } from '@/components/shared/private-file';
import React, { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { format, differenceInMinutes, parseISO, differenceInSeconds, formatDistanceToNow } from 'date-fns';
import {
  Award, DollarSign, Clock, FileText, Edit, Trash2, Mail, Phone,
  User as UserIcon, Play, Square, Link as LinkIcon, MapPin, PlusCircle,
  ShieldCheck, Ban, Wallet, ShieldAlert, Sparkles, Loader, Users,
  AlertTriangle, Undo2, FileSignature, CheckCircle2, ArrowRight, MessageSquare,
  Ear, Unlock, Scale, FileImage, Maximize2, Zap, FlaskConical, Target,
  RefreshCw, History, HeartHandshake, AlertCircle, BookMarked, Heart,
  CreditCard, CalendarClock, MoreHorizontal, HeartPulse,
  Calendar, Camera, UserX, Globe, Receipt, Send, Bell, Copy, Check,
  Printer, StickyNote, TrendingUp, Gift, ChevronRight, Star, ExternalLink,
  PenLine, ImagePlus, Expand, X, Hash, Info, BadgePercent, ArrowUpRight,
  BarChart2, Repeat2, UserCheck, Clock3, Activity, ChevronLeft, Download,
  Lock, ListChecks, MessageSquareText, CalendarX, BellRing, Rewind, Hourglass, DoorOpen,
} from 'lucide-react';
import { resolvePolicy } from '@/lib/booking-policies';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter,
} from '@/components/ui/sheet';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Label } from '../ui/label';
import { cn, safeNumber } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { useBackLayers } from '@/hooks/use-back-layers';
import { type Appointment, type Client, type Service, type Staff, type AppointmentCheckoutState, type ConsentForm } from '@/lib/data';
import Link from 'next/link';
import { useInventory } from '@/context/InventoryContext';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { formRulesOf, formStateOf, onFileEntry, waivedOnVisit, formOnFileEnough, firstVisitOf, isIntakeLike } from '@/lib/forms';
import { BeforeVisit } from '@/components/planner/BeforeVisit';
import { canSeeCareNoteContents } from '@/lib/privacy';
import { useTenant } from '@/context/TenantContext';
import { useToast } from '@/hooks/use-toast';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { useFirebase, updateDocumentNonBlocking, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { collection, doc, increment, writeBatch, arrayUnion, deleteField, query, where, orderBy, limit } from 'firebase/firestore';
import { motion, AnimatePresence } from 'framer-motion';
import { AddAndConfigurePartsDialog } from './AddAndConfigurePartsDialog';
import { RescheduleAppointmentDialog } from './RescheduleAppointmentDialog';
import { formatPhoneNumber } from 'react-phone-number-input';
import { nanoid } from 'nanoid';
import { Separator } from '../ui/separator';
import { Switch } from '../ui/switch';
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { Textarea } from '../ui/textarea';
import { Input } from '../ui/input';
import NextImage from 'next/image';
import { ImageMarkupDialog } from '../shared/ImageMarkupDialog';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { computeDepositCents } from '@/lib/deposit-policy';
import { StoreCreditBadge } from '@/components/StoreCreditBadge';
import { StoreCreditSection } from '@/components/appointments/StoreCreditSection';
import { useStoreCredit } from '@/hooks/useStoreCredit';
import { useDepositCredit } from '@/hooks/useDepositCredit';
import { ContactProof } from '@/components/visit/ContactProof';
import { useClientVisits, useAppointmentsInRange } from '@/hooks/use-appointments';

// ─── Utility helpers ──────────────────────────────────────────────────────────

// v7 — FIX: this was called (3 times, all in handleSendRequirements) but
// never actually defined or imported anywhere in this file — a hard
// ReferenceError ("Can't find variable: sanitizeForFirestore") the moment
// that function ran, unrelated to any document/consent-status logic. I'd
// wrongly assumed this helper already existed here since it's a
// locally-defined pattern in several other files in this codebase
// (QuickBookForm.tsx, TechnicianReviewDialog.tsx) — but never verified it
// for this specific file before using it. Same standard implementation as
// everywhere else: strips undefined values (which Firestore's set()/
// update() reject outright) before a write.
const sanitizeForFirestore = (obj: any): any => {
  if (obj === null || typeof obj !== 'object') return obj;
  if (obj._methodName !== undefined) return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  return Object.fromEntries(
    Object.entries(obj)
      .filter(([_, v]) => v !== undefined)
      .map(([k, v]) => [k, sanitizeForFirestore(v)]),
  );
};

const safeDate = (val: any): Date => {
  if (!val) return new Date();
  if (val instanceof Date) return val;
  if (typeof val === 'string') return parseISO(val);
  if (typeof val === 'object' && 'seconds' in val) return new Date(val.seconds * 1000);
  if (typeof val === 'object' && typeof val.toDate === 'function') return val.toDate();
  return new Date(val);
};

const safeFormatPhone = (phone: any): string => {
  if (!phone || typeof phone !== 'string') return String(phone || '');
  try { return formatPhoneNumber(phone) || phone; } catch { return phone; }
};

const safeTicketId = (id: any): string => {
  if (typeof id === 'string' && id.length > 0) return id.slice(-6).toUpperCase();
  if (typeof id === 'number') return String(id).slice(-6).toUpperCase();
  return 'N/A';
};

const staffName = (staffId: any, staffList: any[], fallback = 'Staff'): string => {
  if (!staffId) return fallback;
  if (staffId === 'client') return 'Client';
  if (staffId === 'system') return 'System';
  const match = (staffList || []).find((s: any) => s.id === staffId);
  return match?.name || String(staffId).slice(-4).toUpperCase();
};

const isValidDate = (d: Date) => d instanceof Date && !isNaN(d.getTime());

// v15 — format() THROWS RangeError on an Invalid Date and takes the whole
// sheet down with it. Every user-facing date render goes through this.
const fmtDT = (v: any, f: string): string => {
    try {
        const d = safeDate(v);
        return isValidDate(d) ? format(d, f) : '—';
    } catch { return '—'; }
};

// Single source of truth for "was this visit a no-show" — checks the modern
// audit trail first, falls back to the legacy flat fields for older records.
const isNoShowVisit = (a: any): boolean => {
  if (a?.cancellationAudit?.actorType === 'no_show') return true;
  if (a?.status === 'cancelled' && a?.cancellationReason === 'no-show') return true;
  if (a?.noShowConfirmedAt) return true;
  return false;
};

// ─── Copy-to-clipboard hook ────────────────────────────────────────────────────
const useCopyToClipboard = (timeout = 2000) => {
  const [copied, setCopied] = useState(false);
  const copy = useCallback((text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), timeout);
    });
  }, [timeout]);
  return { copied, copy };
};

// ─── Visit frequency sparkline ────────────────────────────────────────────────
const VisitSparkline = ({ visits }: { visits: any[] }) => {
  if (!visits || visits.length < 2) return null;
  const sorted = [...visits].sort((a, b) => safeDate(a.startTime).getTime() - safeDate(b.startTime).getTime());
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const diff = differenceInMinutes(safeDate(sorted[i].startTime), safeDate(sorted[i - 1].startTime));
    gaps.push(diff);
  }
  const max = Math.max(...gaps);
  const w = 80, h = 24;
  const pts = gaps.map((g, i) => {
    const x = (i / (gaps.length - 1 || 1)) * w;
    const y = h - (g / max) * (h - 4);
    return `${x},${y}`;
  }).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="opacity-60">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-primary" />
      {gaps.map((_, i) => {
        const x = (i / (gaps.length - 1 || 1)) * w;
        const y = h - (gaps[i] / max) * (h - 4);
        return <circle key={i} cx={x} cy={y} r="2" fill="currentColor" className="text-primary" />;
      })}
    </svg>
  );
};

// ─── Multi-provider resolution ────────────────────────────────────────────────
// Resolves the full set of staff involved in an appointment right now —
// the lead provider plus anyone assigned to add-ons via serviceStaffOverrides.
// Because lead handoffs write straight to appointment.staffId, this always
// reflects the *current* lead without needing to know handoff history.
type ProviderInfo = {
  staffId: string;
  staffMember: any;
  services: { id: string; name: string; isConcurrent: boolean }[];
  isMain: boolean;
};

const resolveProviders = (appointment: any, service: any, addOns: Service[], staffList: any[]): ProviderInfo[] => {
  if (!appointment || !service) return [];
  const overrides = appointment.checkoutState?.serviceStaffOverrides || {};
  const concurrentIds: string[] = appointment.checkoutState?.concurrentServiceIds || [];
  const map = new Map<string, ProviderInfo>();

  const addService = (svcId: string, svcName: string, staffId: string) => {
    if (!staffId) return;
    const isConcurrent = concurrentIds.includes(svcId);
    const entry = map.get(staffId) || {
      staffId,
      staffMember: (staffList || []).find((s: any) => s.id === staffId),
      services: [],
      isMain: false,
    };
    entry.services.push({ id: svcId, name: svcName, isConcurrent });
    map.set(staffId, entry);
  };

  if (service?.id) addService(service.id, service.name, appointment.staffId);
  const mainEntry = map.get(appointment.staffId);
  if (mainEntry) mainEntry.isMain = true;

  (addOns || []).forEach((s) => {
    const assignedStaffId = overrides[s.id] || appointment.staffId;
    addService(s.id, s.name, assignedStaffId);
  });

  return Array.from(map.values());
};

// ─── Timeline builder ─────────────────────────────────────────────────────────
type TimelineEvent = {
  id: string; timestamp: string; icon: any;
  label: string; detail?: string; tone?: 'good' | 'warn' | 'bad';
};
const TIMELINE_TONE: Record<string, string> = {
  good: 'text-green-600', warn: 'text-amber-600', bad: 'text-destructive', default: 'text-foreground/80',
};
const TIMELINE_BG: Record<string, string> = {
  good: 'bg-green-500', warn: 'bg-amber-500', bad: 'bg-destructive', default: 'bg-slate-400',
};

const buildTimelineEvents = (opts: {
  appointment: any; transactions: any[]; cancellationEvent: any;
  depositDecision: any; auditLogEntries: any[]; staff: any[];
  messages?: any[];
  /** Activity-log entries for this appointment (tenants/{t}/auditLogs, targetId): who did what, and why. */
  activity?: any[];
}): TimelineEvent[] => {
  const { appointment, transactions, cancellationEvent, depositDecision, auditLogEntries, staff } = opts;
  if (!appointment) return [];
  const events: TimelineEvent[] = [];
  const push = (ts: any, icon: any, label: string, detail?: string, tone?: 'good' | 'warn' | 'bad') => {
    if (!ts) return;
    let iso: string;
    try { iso = typeof ts === 'string' ? ts : safeDate(ts).toISOString(); } catch { return; }
    events.push({ id: `${label}-${iso}-${events.length}`, timestamp: iso, icon, label, detail, tone });
  };

  // Resolve whether this appointment involves more than one staff member at
  // all, so we can annotate session start/finish with who the lead was —
  // useful once a mid-session handoff has happened and "the staff member"
  // is no longer a single unambiguous answer.
  const allStaffIdsInvolved = new Set<string>([
    appointment.staffId,
    ...Object.values(appointment.checkoutState?.serviceStaffOverrides || {}),
  ].filter(Boolean) as string[]);
  const isMultiProvider = allStaffIdsInvolved.size > 1;

  if (appointment.createdAt) push(appointment.createdAt, Calendar, 'Appointment booked',
    appointment.source === 'online' ? 'Online booking' : (appointment.isWalkIn || appointment.source === 'walk-in') ? 'Walk-in' : 'Manual entry');

  // v16 — the communications journey, from messageLog: every email/text
  // this appointment triggered, plus what the providers reported back
  // (delivered / opened / clicked / bounced). This is the "they said they
  // never got it" defense — the timeline shows exactly what happened.
  (opts.messages || []).forEach((m: any) => {
    const ch = m.channel === 'sms' ? 'Text' : 'Email';
    const kindLabel = String(m.kind || 'message').replace(/_/g, ' ');
    if (m.status === 'sent') {
      push(m.sentAt, m.channel === 'sms' ? MessageSquare : Mail, `${ch} sent — ${kindLabel}`, m.to || undefined);
    } else if (m.status === 'failed') {
      push(m.sentAt, AlertCircle, `${ch} NOT sent — ${kindLabel}`, m.error || undefined, 'bad');
    } else if (m.status === 'skipped_no_provider') {
      push(m.sentAt, AlertCircle, `${ch} skipped — ${kindLabel}`, 'Provider not configured', 'warn');
    }
    if (m.deliveredAt) push(m.deliveredAt, CheckCircle2, `${ch} delivered`, m.to || undefined, 'good');
    if (m.openedAt) push(m.openedAt, Activity, 'Email opened by client', undefined, 'good');
    if (m.clickedAt) push(m.clickedAt, ExternalLink, 'Client tapped a link in the email', m.clickedUrl || undefined, 'good');
    if (m.bouncedAt) push(m.bouncedAt, AlertCircle, `${ch} bounced / undelivered`, m.failureDetail || 'Check the address and resend', 'bad');
  });

  const auto = appointment.automationState || {};
  if (auto.depositReminderSentAt) push(auto.depositReminderSentAt, Bell, 'Deposit reminder sent');
  if (auto.formReminderSentAt) push(auto.formReminderSentAt, Bell, 'Consent form reminder sent');
  if (auto.cardReminderSentAt) push(auto.cardReminderSentAt, Bell, 'Card-on-file reminder sent');
  if (auto.photoReminderSentAt) push(auto.photoReminderSentAt, Bell, 'Reference photo reminder sent');
  if (auto.balanceNotifiedAt) push(auto.balanceNotifiedAt, Bell, 'Outstanding balance notice sent');
  if (appointment.healthDisclosedAt) push(appointment.healthDisclosedAt, HeartPulse, 'Intake completed');

  // v4 — the client's own self-service journey through the check-in link:
  // when they first opened it, and when they submitted whatever was
  // requested. Previously none of this was visible anywhere — staff had no
  // way to tell from the appointment record whether a client had even
  // looked at the link, let alone acted on it.
  // v5 — "request sent" is its own distinct moment from "client opened it"
  // and "client finished it" — all three matter for staff to see at a
  // glance whether a stalled request needs a nudge.
  if (appointment.lastRequirementsRequestedAt) push(appointment.lastRequirementsRequestedAt, Send, 'Requirements requested — link sent to client');
  if (appointment.completionLinkFirstViewedAt) push(appointment.completionLinkFirstViewedAt, ExternalLink, 'Client opened check-in link');
  const LINK_NAME: Record<string, string> = { visit: 'visit link', before: 'Before your visit page', aftercare: 'aftercare page', feedback: 'How was your visit page' };
  Object.entries(appointment.linkViews || {}).forEach(([k, v]: [string, any]) => {
    if (k === 'visit' && appointment.completionLinkFirstViewedAt) return;
    push(v?.first, ExternalLink, `Client opened their ${LINK_NAME[k] || 'link'}`, Number(v?.count) > 1 ? `${v.count} times` : undefined, 'good');
  });
  if (appointment.policyAcceptance?.acceptedAt) push(appointment.policyAcceptance.acceptedAt, FileSignature, 'Client agreed to the booking policy', appointment.policyAcceptance.policyVersion ? `Version ${appointment.policyAcceptance.policyVersion}` : undefined, 'good');
  if (appointment.completionConsentsAt) {
    const formNames = (appointment.signedForms || []).map((f: any) => f.formTitle).filter(Boolean);
    const fileLabels = (appointment.requirementFiles || []).map((f: any) => f.label).filter(Boolean);
    const parts = [
      formNames.length ? `Signed: ${formNames.join(', ')}` : null,
      fileLabels.length ? `Uploaded: ${fileLabels.join(', ')}` : null,
    ].filter(Boolean);
    push(appointment.completionConsentsAt, FileSignature, 'Forms/files submitted online', parts.join(' · ') || undefined, 'good');
  }
  // v5 — the definitive "request received" signal: everything requested
  // (forms, files, card/deposit) is now actually done — not just the forms
  // portion. Set once, in CompletionGateView, on whichever path finishes
  // last (skip-card branch or the Stripe onComplete callback).
  if (appointment.requirementsCompletedAt) push(appointment.requirementsCompletedAt, CheckCircle2, 'All requested items completed', undefined, 'good');
  if (appointment.marketingConsentAnsweredAt) push(
    appointment.marketingConsentAnsweredAt, Camera,
    `Marketing consent — ${appointment.marketingConsentAnswer ? 'agreed' : 'declined'}`,
  );
  if (appointment.emergencyContactCapturedAt) push(appointment.emergencyContactCapturedAt, Phone, 'Emergency contact added');
  if (appointment.cardUpdatedViaLinkAt) push(appointment.cardUpdatedViaLinkAt, CreditCard, 'Card updated via check-in link', undefined, 'good');
  if (appointment.acknowledgedAt) push(
    appointment.acknowledgedAt, Info, 'Confirmed pre-appointment instructions',
    (appointment.acknowledgedItems || []).length > 0 ? (appointment.acknowledgedItems || []).join(' · ') : undefined,
  );

  // Provider assignments — both booking-time add-on assignments and
  // mid-session handoffs, each carrying its own real timestamp so the
  // timeline can reconstruct who actually worked the session and when,
  // rather than only reflecting whatever the current-state overrides say.
  (appointment.providerAssignments || []).forEach((pa: any) => {
    if (pa.isMidServiceHandoff) {
      push(
        pa.assignedAt,
        Repeat2,
        `Mid-session handoff — ${pa.serviceName || 'Service'} to ${staffName(pa.staffId, staff)}`,
        [pa.previousStaffId ? `From ${staffName(pa.previousStaffId, staff)}` : null, pa.reason ? `"${pa.reason}"` : null]
          .filter(Boolean).join(' · ') || undefined,
        'warn',
      );
    } else {
      push(
        pa.assignedAt,
        Users,
        `${pa.serviceName || 'Add-on'} assigned to ${staffName(pa.staffId, staff)}`,
        pa.isConcurrent ? 'Running concurrently with lead service' : undefined,
      );
    }
  });

  const depositTxn = (transactions || []).find((t: any) =>
    t.appointmentId === appointment.id && (t.category === 'Retainers' || /deposit/i.test(String(t.description || ''))));
  if (depositTxn) push(depositTxn.date || depositTxn.createdAt, Wallet, 'Deposit collected', `$${safeNumber(depositTxn.amount).toFixed(2)}`, 'good');

  if (appointment.checkInStatusTimestamp) push(appointment.checkInStatusTimestamp, MapPin, `Checked in — ${String(appointment.checkInStatus || '').replace(/_/g, ' ')}`);
  if (appointment.suspectedNoShowAt) push(appointment.suspectedNoShowAt, AlertCircle, 'Flagged as suspected no-show', appointment.lateTimeMinutes ? `${appointment.lateTimeMinutes}m past start` : undefined, 'warn');
  if (appointment.noShowEscalatedAt) push(appointment.noShowEscalatedAt, ShieldAlert, 'No-show escalated to manager', undefined, 'warn');
  if (appointment.suspectedNoShowClearedAt) push(appointment.suspectedNoShowClearedAt, CheckCircle2, 'No-show flag cleared', appointment.suspectedNoShowClearedBy ? `by ${staffName(appointment.suspectedNoShowClearedBy, staff)}` : undefined, 'good');
  if (appointment.noShowConfirmedAt) push(appointment.noShowConfirmedAt, UserX, 'No-show confirmed', appointment.noShowConfirmedBy ? `by ${staffName(appointment.noShowConfirmedBy, staff)}` : undefined, 'bad');

  if (appointment.actualStartTime) push(appointment.actualStartTime, Play, 'Session started',
    isMultiProvider ? `Lead: ${staffName(appointment.staffId, staff)}` : undefined);
  if (appointment.actualEndTime) push(appointment.actualEndTime, Square, 'Session finished',
    isMultiProvider ? `Lead: ${staffName(appointment.staffId, staff)}` : undefined, 'good');

  if (appointment.lastRescheduledAt) push(appointment.lastRescheduledAt, RefreshCw,
    `Rescheduled${appointment.rescheduleCount ? ` (×${appointment.rescheduleCount})` : ''}`,
    appointment.lastRescheduledBy ? `by ${staffName(appointment.lastRescheduledBy, staff)}` : undefined);
  if (appointment.incident?.date) push(appointment.incident.date, AlertCircle,
    `Incident logged — ${appointment.incident.type}`, appointment.incident.severity,
    appointment.incident.severity === 'Severe' ? 'bad' : 'warn');

  // WHO DID WHAT — every activity-log entry for this appointment (deposits taken
  // at the desk, waivers and their reasons, desk check-ins, late decisions,
  // reschedules, removals…). The summary is the record; the actor is shown.
  for (const a of (opts.activity || [])) {
    const act = String(a.action || '');
    const icon = /deposit|fee|charge|refund|credit/.test(act) ? Wallet : /reschedul|move|late/.test(act) ? CalendarClock : /check.?in|arriv/.test(act) ? UserCheck
      : /cancel|remov|waiv|no.?show/.test(act) ? Ban : /link|sent|message/.test(act) ? Send : /book/.test(act) ? CalendarClock : Activity;
    const tone: 'good' | 'warn' | 'bad' | undefined = /paid|confirmed|charged|arrived|check/.test(act) ? 'good' : /waiv|late|link|override/.test(act) ? 'warn' : /cancel|remov|declin|fail/.test(act) ? 'bad' : undefined;
    const who = a.actor?.name ? `by ${a.actor.name}${a.actor.via ? ` · ${a.actor.via}` : ''}` : undefined;
    push(a.at || a.createdAt, icon, String(a.summary || act.replace(/[._]/g, ' ')), who, tone);
  }
  const cancelAuditEntry = (auditLogEntries || []).find((a: any) => a.entityType === 'appointment_cancellation');
  if (cancelAuditEntry) {
    push(cancelAuditEntry.timestamp, Ban, cancelAuditEntry.summary || 'Appointment cancelled', undefined, 'bad');
  } else if (appointment.cancelledAt) {
    push(appointment.cancelledAt, Ban,
      `Cancelled${appointment.cancellationReason ? ` — ${String(appointment.cancellationReason).replace(/_/g, ' ')}` : ''}`,
      undefined, 'bad');
  }

  const chargeOutcomeKnown = !!cancellationEvent?.chargeStatus;
  if (cancellationEvent) {
    if (cancellationEvent.createdAt) push(cancellationEvent.createdAt, Send, 'Cancellation pipeline started');
    if (cancellationEvent.processedAt) {
      const map: Record<string, string> = { charged: 'Card charged', failed: 'Card charge failed', uncollected: 'No card on file — added to balance', waived: 'Fee waived', balance: 'Added to balance' };
      push(cancellationEvent.processedAt,
        cancellationEvent.chargeStatus === 'charged' ? CheckCircle2 : AlertTriangle,
        map[cancellationEvent.chargeStatus] || 'Cancellation pipeline processed',
        undefined,
        cancellationEvent.chargeStatus === 'charged' ? 'good' : (cancellationEvent.chargeStatus === 'failed' || cancellationEvent.chargeStatus === 'uncollected') ? 'bad' : undefined);
    }
  }

  if (appointment.depositForfeitedAt) push(appointment.depositForfeitedAt, Ban, 'Deposit forfeited', appointment.depositForfeitedReason, 'bad');
  if (appointment.depositConvertedToCreditAt) push(appointment.depositConvertedToCreditAt, HeartHandshake, 'Deposit converted to store credit', undefined, 'good');
  if (appointment.depositRefundedAt) push(appointment.depositRefundedAt, Wallet, 'Deposit refunded', `$${(safeNumber(appointment.depositRefundedAmountCents) / 100).toFixed(2)}`, 'good');
  if (depositDecision?.decidedAt) push(depositDecision.decidedAt, Wallet, `Deposit decision: ${String(depositDecision.outcome || '').replace(/_/g, ' ')}`, depositDecision.amountDollars ? `$${safeNumber(depositDecision.amountDollars).toFixed(2)}` : undefined);
  if (depositDecision?.resolvedAt) push(depositDecision.resolvedAt, CheckCircle2, `Refund decision resolved — ${String(depositDecision.outcome || '').replace(/_/g, ' ')}`, depositDecision.resolvedBy ? `by ${staffName(depositDecision.resolvedBy, staff)}` : undefined, 'good');
  if (appointment.waivedAt) push(appointment.waivedAt, HeartHandshake, 'Cancellation fee waived', appointment.waivedBy ? `by ${staffName(appointment.waivedBy, staff)}` : undefined, 'good');
  if (!appointment.isEscalated && appointment.resolvedAt) push(appointment.resolvedAt, CheckCircle2, 'Escalation resolved', appointment.resolvedBy ? `by ${staffName(appointment.resolvedBy, staff)}` : undefined, 'good');

  // Session notes added inline
  if (appointment.sessionNote?.addedAt) push(appointment.sessionNote.addedAt, StickyNote, 'Session note added', appointment.sessionNote.addedBy ? `by ${staffName(appointment.sessionNote.addedBy, staff)}` : undefined);

  // v2 — visit outcome recorded (clinical/record-keeping data: what
  // happened, satisfaction rating, retail sold, adverse reaction flag).
  if (appointment.visitOutcome?.recordedAt) push(
    appointment.visitOutcome.recordedAt,
    HeartPulse,
    'Visit outcome recorded',
    appointment.visitOutcome.satisfactionRating ? `${appointment.visitOutcome.satisfactionRating}/5 satisfaction` : undefined,
    appointment.visitOutcome.adverseReaction ? 'warn' : 'good',
  );

  (transactions || []).forEach((t: any) => {
    if (t.appointmentId !== appointment.id) return;
    if (t === depositTxn) return;
    const isCancellationFeeTxn = String(t.category || '').toLowerCase().includes('cancellation');
    if (isCancellationFeeTxn && chargeOutcomeKnown) return;
    push(t.date || t.createdAt, DollarSign, t.description || t.category || 'Transaction',
      `${t.type === 'income' ? '+' : (t.type === 'refund' || t.type === 'reversal' || t.category === 'Refunds') ? '−' : ''}$${Math.abs(safeNumber(t.amount)).toFixed(2)}`);
  });

  return events
    .filter(e => e.timestamp)
    .sort((a, b) => safeDate(a.timestamp).getTime() - safeDate(b.timestamp).getTime());
};

// ─── Requirement row ───────────────────────────────────────────────────────────
type RowStatus = 'good' | 'warn' | 'bad' | 'neutral';
const STATUS_TEXT: Record<RowStatus, string> = {
  good: 'text-green-600', warn: 'text-amber-600', bad: 'text-destructive', neutral: 'text-muted-foreground opacity-50',
};
const RequirementRow = ({ icon, label, value, status, action }: {
  icon: React.ReactNode; label: string; value: React.ReactNode; status: RowStatus; action?: React.ReactNode;
}) => (
  <div className="flex items-center justify-between gap-3 py-2.5">
    <span className="flex items-center gap-2 text-[12px] font-semibold tracking-wide text-muted-foreground">
      <span className="opacity-50">{icon}</span>{label}
    </span>
    <div className="flex items-center gap-2 shrink-0">
      <span className={cn('text-[12px] font-semibold tracking-tight font-mono', STATUS_TEXT[status])}>{value}</span>
      {action}
    </div>
  </div>
);

// ─── Client stats bar ─────────────────────────────────────────────────────────
// `isLoading` distinguishes "still fetching, don't trust the zeros yet" from
// "confirmed empty" — without it, a slow/failed query and a genuinely new
// client both render identically as dashes, which is exactly what made this
// hard to diagnose. While loading (and only while there's no data yet at
// all), tiles render a muted pulsing "···" instead of a dash.
const ClientStatsBar = ({ client, recentVisits, allVisits, isLoading }: { client: any; recentVisits: any[]; allVisits: any[]; isLoading?: boolean }) => {
  const visits = allVisits || [];
  const lifetimeSpend = safeNumber(client?.lifetimeValue || client?.lifetimeSpend);
  const visitCount = safeNumber(client?.totalVisits || visits.length);
  const noShowCount = visits.filter(isNoShowVisit).length;
  const avgSpend = visitCount > 0 && lifetimeSpend > 0 ? lifetimeSpend / visitCount : 0;
  const showSkeleton = !!isLoading && visitCount === 0;

  const stats = [
    { label: 'Total visits', value: showSkeleton ? '···' : (visitCount || '—'), icon: <Calendar className="w-3 h-3" /> },
    { label: 'Lifetime spend', value: lifetimeSpend > 0 ? `$${lifetimeSpend.toLocaleString()}` : '—', icon: <TrendingUp className="w-3 h-3" /> },
    { label: 'Avg per visit', value: showSkeleton ? '···' : (avgSpend > 0 ? `$${avgSpend.toFixed(0)}` : '—'), icon: <BarChart2 className="w-3 h-3" /> },
    { label: 'No-shows', value: showSkeleton ? '···' : (noShowCount > 0 ? noShowCount : '0'), icon: <UserX className="w-3 h-3" />, warn: !showSkeleton && noShowCount > 1 },
  ];

  return (
    <div className="grid grid-cols-4 gap-2">
      {stats.map((s, i) => (
        <div key={i} className={cn(
          'rounded-xl p-2.5 text-center border',
          s.warn ? 'bg-red-50 border-red-100' : 'bg-muted/5 border-transparent',
          showSkeleton && 'animate-pulse'
        )}>
          <div className={cn('flex justify-center mb-1', s.warn ? 'text-destructive' : 'text-muted-foreground opacity-40')}>{s.icon}</div>
          <p className={cn('text-[12px] font-semibold font-mono leading-none', s.warn ? 'text-destructive' : 'text-foreground')}>{s.value}</p>
          <p className="text-[12px] font-bold text-muted-foreground opacity-50 mt-0.5 leading-tight">{s.label}</p>
        </div>
      ))}
    </div>
  );
};

// ─── Session Note inline panel ────────────────────────────────────────────────
const SessionNotePanel = ({
  appointment, tenantId, firestore, currentUser, staff, onSaved,
}: { appointment: any; tenantId: string; firestore: any; currentUser: any; staff: any[]; onSaved?: () => void }) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(appointment?.sessionNote?.text || '');
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const existing = appointment?.sessionNote?.text;

  const handleSave = async () => {
    if (!draft.trim() || !firestore || !tenantId || !appointment?.id) return;
    setSaving(true);
    try {
      await updateDocumentNonBlocking(
        doc(firestore, 'tenants', tenantId, 'appointments', appointment.id),
        {
          sessionNote: {
            text: draft.trim(),
            addedAt: new Date().toISOString(),
            addedBy: currentUser?.uid || 'staff',
          },
        }
      );
      toast({ title: 'Note saved' });
      setEditing(false);
      onSaved?.();
    } catch {
      toast({ variant: 'destructive', title: 'Could not save note' });
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-2">
      {existing && !editing ? (
        <div className="rounded-2xl border border-primary/10 bg-primary/[0.02] p-4 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <StickyNote className="w-3.5 h-3.5 text-primary/50 shrink-0" />
              <span className="text-[12px] font-semibold text-muted-foreground opacity-60">
                Session note
                {appointment.sessionNote?.addedAt && ` · ${format(safeDate(appointment.sessionNote.addedAt), 'MMM d')}`}
                {appointment.sessionNote?.addedBy && ` · ${staffName(appointment.sessionNote.addedBy, staff)}`}
              </span>
            </div>
            <Button variant="ghost" size="sm" onClick={() => { setDraft(existing); setEditing(true); }}
              className="relative min-h-11 px-2.5 text-[13.5px] font-semibold rounded-full shrink-0 after:absolute after:-inset-2 after:content-['']">
              <Edit className="w-2.5 h-2.5 mr-1" /> Edit
            </Button>
          </div>
          <p className="text-[11px] font-medium text-foreground/80 leading-relaxed pl-5">{existing}</p>
        </div>
      ) : editing ? (
        <div className="space-y-2.5 p-4 rounded-2xl border border-primary/20 bg-primary/[0.02]">
          <Textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder="Add a session note visible to all staff…"
            className="min-h-[80px] rounded-xl text-[11px] resize-none"
            autoFocus
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={handleSave} disabled={saving || !draft.trim()}
              className="min-h-11 flex-1 rounded-full text-[13.5px] font-semibold">
              {saving ? <Loader className="w-3 h-3 animate-spin" /> : 'Save note'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(false)}
              className="min-h-11 px-3 rounded-full text-[13.5px] font-semibold border">
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <button onClick={() => setEditing(true)}
          className="w-full flex items-center gap-2.5 px-4 py-3 min-h-[44px] rounded-2xl border border-primary/15 bg-primary/[0.015] hover:bg-primary/[0.04] hover:border-primary/30 transition-all text-left">
          <PenLine className="w-3.5 h-3.5 text-primary/40 shrink-0" />
          <span className="text-[12px] font-semibold text-primary/40">Add session note</span>
        </button>
      )}
    </div>
  );
};

// ─── Appointment notes hub ────────────────────────────────────────────────────
//
// THE BUG THIS FIXES: three separate note fields were written and then never
// displayed anywhere in this drawer.
//
//   appointment.notes                     ← typed at booking (front desk via
//                                           QuickBookForm, or by the client
//                                           themselves through the public
//                                           booking route)
//   appointment.internalNotes             ← the "internal / staff only" box in
//                                           QuickBookForm. Written in exactly
//                                           one place and READ NOWHERE in the
//                                           entire codebase before this.
//   appointment.checkoutState.reviewNotes ← what the technician types during
//                                           checkout. Saved, then invisible.
//
// The drawer DID have a "Preferences & Notes" panel, which is why this looked
// like a display bug rather than a missing feature — but that panel reads
// client.notes.goals and client.notes.history off the CLIENT document. Same
// word, different document, and on the client record `notes` is an OBJECT while
// on the appointment it's a plain string. So the note you typed at checkout was
// never anywhere near what the drawer was rendering.
//
// Booking and internal notes are editable here on purpose: if a note lands in
// the wrong box, or needs correcting after the fact, this is where somebody
// looking at the appointment will try to fix it.
//
// The checkout note is editable too, but NOT at its original address. It was
// written inside checkoutState, which the checkout flow rewrites wholesale on
// every hand-off — a field edited there would be silently overwritten. So
// checkout now also promotes it to appointment.serviceNotes (a permanent,
// top-level field) and that is what this panel reads and writes. Appointments
// checked out before that change still show their note via a read of the old
// location, and editing one migrates it forward.
const NOTE_TONES = {
  booking:  { label: 'Booking note',  icon: MessageSquare, hint: 'What was typed when this was booked. The client can see this.', ring: 'border-primary/15 bg-primary/[0.02]', dot: 'text-primary/50', dashed: 'border-primary/15' },
  internal: { label: 'Internal note', icon: Lock,          hint: 'Staff only. Never shown to the client.',                        ring: 'border-amber-300/40 bg-amber-50/40', dot: 'text-amber-600/70', dashed: 'border-amber-300/40' },
  service:  { label: 'Service note',  icon: Receipt,       hint: 'What happened during the service. Staff only — starts from the note typed at checkout.', ring: 'border-emerald-300/40 bg-emerald-50/40', dot: 'text-emerald-700/60', dashed: 'border-emerald-300/40' },
} as const;

type NoteKind = keyof typeof NOTE_TONES;

const NOTE_FIELD: Record<NoteKind, string> = {
  booking: 'notes',
  internal: 'internalNotes',
  service: 'serviceNotes',
};

const EditableNoteRow = ({
  kind, value, appointment, tenantId, firestore, provenance,
}: {
  kind: NoteKind;
  value: string;
  appointment: any; tenantId: string; firestore: any;
  /** Small line under the heading, e.g. "From checkout · Jul 24". */
  provenance?: string | null;
}) => {
  const tone = NOTE_TONES[kind];
  const field = NOTE_FIELD[kind];
  const Icon = tone.icon;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value || '');
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  // Keep the editor honest if the document changes underneath us (this drawer
  // re-resolves the appointment live) — but never clobber an open edit.
  useEffect(() => { if (!editing) setDraft(value || ''); }, [value, editing]);

  const handleSave = async () => {
    if (!firestore || !tenantId || !appointment?.id) return;
    const next = draft.trim();
    if (next === (value || '').trim()) { setEditing(false); return; }
    setSaving(true);
    try {
      await updateDocumentNonBlocking(
        doc(firestore, 'tenants', tenantId, 'appointments', appointment.id),
        // Clearing a note removes the field rather than storing an empty
        // string, so "no note" reads the same as it did before one existed.
        { [field]: next ? next : deleteField() },
      );
      toast({ title: next ? 'Note saved' : 'Note cleared' });
      setEditing(false);
    } catch {
      toast({ variant: 'destructive', title: 'Could not save note' });
    } finally { setSaving(false); }
  };

  if (editing) {
    return (
      <div className={cn('space-y-2.5 p-3.5 rounded-2xl border', tone.ring)}>
        <div className="flex items-center gap-2">
          <Icon className={cn('w-3.5 h-3.5 shrink-0', tone.dot)} />
          <span className="text-[12px] font-semibold text-muted-foreground opacity-70">{tone.label}</span>
        </div>
        <p className="text-[12px] font-bold text-muted-foreground opacity-60 leading-snug">{tone.hint}</p>
        <Textarea
          value={draft}
          onChange={e => setDraft(e.target.value)}
          placeholder={
            kind === 'booking' ? 'What the client asked for, parking notes, anything they should see…'
            : kind === 'service' ? 'What was done, what to watch for next time, product used…'
            : 'Anything the team needs to know that the client should not see…'
          }
          className="min-h-[76px] rounded-xl text-[11px] resize-none"
          autoFocus
        />
        <div className="flex gap-2">
          <Button size="sm" onClick={handleSave} disabled={saving}
            className="min-h-11 flex-1 rounded-full text-[13.5px] font-semibold">
            {saving ? <Loader className="w-3 h-3 animate-spin" /> : 'Save'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => { setDraft(value || ''); setEditing(false); }}
            className="min-h-11 px-3 rounded-full text-[13.5px] font-semibold border">
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  if (!value) {
    return (
      <button onClick={() => setEditing(true)}
        className={cn('w-full flex items-center gap-2.5 px-4 py-3 rounded-2xl border transition-all text-left min-h-[44px] hover:bg-muted/20', tone.dashed)}>
        <PenLine className={cn('w-3.5 h-3.5 shrink-0', tone.dot)} />
        <span className="text-[12px] font-semibold text-muted-foreground opacity-50">Add {tone.label.toLowerCase()}</span>
      </button>
    );
  }

  return (
    <div className={cn('rounded-2xl border p-4 space-y-2', tone.ring)}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <Icon className={cn('w-3.5 h-3.5 shrink-0 mt-px', tone.dot)} />
          <div className="min-w-0">
            <span className="block text-[12px] font-semibold text-muted-foreground opacity-60 truncate">{tone.label}</span>
            {provenance && (
              <span className="block text-[12px] font-bold text-muted-foreground opacity-40 truncate">{provenance}</span>
            )}
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={() => { setDraft(value); setEditing(true); }}
          className="relative min-h-11 px-2.5 text-[13.5px] font-semibold rounded-full shrink-0 after:absolute after:-inset-2 after:content-['']">
          <Edit className="w-2.5 h-2.5 mr-1" /> Edit
        </Button>
      </div>
      <p className="text-[11px] font-medium text-foreground/80 leading-relaxed pl-5 whitespace-pre-wrap break-words">{value}</p>
    </div>
  );
};

const AppointmentNotesPanel = ({
  appointment, tenantId, firestore, currentUser, staff,
}: { appointment: any; tenantId: string; firestore: any; currentUser: any; staff: any[] }) => {
  const bookingNote = typeof appointment?.notes === 'string' ? appointment.notes.trim() : '';
  const internalNote = typeof appointment?.internalNotes === 'string' ? appointment.internalNotes.trim() : '';
  const resolutionNote = typeof appointment?.resolutionNotes === 'string' ? appointment.resolutionNotes.trim() : '';

  // The service note is PERMANENT and editable. Checkout promotes whatever the
  // technician typed into appointment.serviceNotes (see handleSendToFrontDesk),
  // so it survives checkoutState being rewritten on the next hand-off.
  //
  // The fallback to checkoutState.reviewNotes is for appointments that were
  // already checked out BEFORE that promotion existed — their note only lives
  // inside checkoutState. Showing it here means no historical note disappears,
  // and the first time somebody edits one it gets written to serviceNotes,
  // quietly migrating itself.
  const promotedNote = typeof appointment?.serviceNotes === 'string' ? appointment.serviceNotes.trim() : '';
  const legacyNote = typeof appointment?.checkoutState?.reviewNotes === 'string'
    ? appointment.checkoutState.reviewNotes.trim() : '';
  const serviceNote = promotedNote || legacyNote;
  const serviceNoteAt = appointment?.serviceNotesRecordedAt || appointment?.actualEndTime;
  const serviceProvenance = serviceNote && serviceNoteAt ? `From checkout · ${fmtDT(serviceNoteAt, 'MMM d')}` : null;

  return (
    <div className="space-y-2">
      <EditableNoteRow kind="booking" value={bookingNote} appointment={appointment} tenantId={tenantId} firestore={firestore} />
      <EditableNoteRow kind="internal" value={internalNote} appointment={appointment} tenantId={tenantId} firestore={firestore} />
      <EditableNoteRow kind="service" value={serviceNote} appointment={appointment} tenantId={tenantId} firestore={firestore}
        provenance={serviceProvenance} />

      {resolutionNote && (
        <div className="rounded-2xl border border-border bg-muted/60 p-4 space-y-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <span className="text-[12px] font-semibold text-muted-foreground opacity-60">
              Escalation resolved
              {appointment?.resolvedAt && ` · ${fmtDT(appointment.resolvedAt, 'MMM d')}`}
            </span>
          </div>
          <p className="text-[11px] font-medium text-foreground/80 leading-relaxed pl-5 whitespace-pre-wrap break-words">{resolutionNote}</p>
        </div>
      )}

      <SessionNotePanel
        appointment={appointment} tenantId={tenantId} firestore={firestore}
        currentUser={currentUser} staff={staff}
      />
    </div>
  );
};

// ─── Visit outcome panel (v2 — clinical / record-keeping) ─────────────────────
// Captures the "what actually happened" story for a completed visit — repairs
// made, retail sold, an adverse-reaction flag, and a 1-5 satisfaction rating
// — so the client's visit history tells the real story instead of just "✔
// Service name." Stored on appointment.visitOutcome; surfaced in the timeline
// (see buildTimelineEvents above) and in the Recent Visits list below.
type VisitOutcome = {
  text: string;
  satisfactionRating: number | null;
  retailPurchased: string;
  adverseReaction: boolean;
  recordedAt: string;
  recordedBy: string | null;
};

const VisitOutcomePanel = ({
  appointment, tenantId, firestore, currentUser, onSaved,
}: { appointment: any; tenantId: string; firestore: any; currentUser: any; onSaved?: () => void }) => {
  const existing: VisitOutcome | undefined = appointment?.visitOutcome;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(existing?.text || '');
  const [rating, setRating] = useState<number | null>(existing?.satisfactionRating ?? null);
  const [retail, setRetail] = useState(existing?.retailPurchased || '');
  const [adverse, setAdverse] = useState(!!existing?.adverseReaction);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const handleSave = async () => {
    if (!firestore || !tenantId || !appointment?.id) return;
    setSaving(true);
    try {
      const outcome: VisitOutcome = {
        text: text.trim(),
        satisfactionRating: rating,
        retailPurchased: retail.trim(),
        adverseReaction: adverse,
        recordedAt: new Date().toISOString(),
        recordedBy: currentUser?.uid || null,
      };
      await updateDocumentNonBlocking(
        doc(firestore, 'tenants', tenantId, 'appointments', appointment.id),
        { visitOutcome: outcome },
      );
      toast({ title: 'Visit outcome saved' });
      setEditing(false);
      onSaved?.();
    } catch {
      toast({ variant: 'destructive', title: 'Could not save outcome' });
    } finally { setSaving(false); }
  };

  if (existing && !editing) {
    return (
      <div className="rounded-2xl border border-primary/10 bg-primary/[0.02] p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <HeartPulse className="w-3.5 h-3.5 text-primary/50 shrink-0" />
            <span className="text-[12px] font-semibold text-muted-foreground opacity-60">
              Visit outcome
              {existing.recordedAt && ` · ${format(safeDate(existing.recordedAt), 'MMM d')}`}
            </span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => { setText(existing.text); setRating(existing.satisfactionRating); setRetail(existing.retailPurchased); setAdverse(existing.adverseReaction); setEditing(true); }}
            className="min-h-11 px-2 text-[13.5px] font-semibold rounded-full">
            <Edit className="w-2.5 h-2.5 mr-1" /> Edit
          </Button>
        </div>
        {existing.text && <p className="text-[11px] font-medium text-foreground/80 leading-relaxed pl-5">{existing.text}</p>}
        <div className="flex flex-wrap items-center gap-3 pl-5">
          {existing.satisfactionRating != null && (
            <span className="flex items-center gap-0.5">
              {Array.from({ length: 5 }).map((_, i) => (
                <Star key={i} className={cn('w-3 h-3', i < (existing.satisfactionRating || 0) ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground opacity-20')} />
              ))}
            </span>
          )}
          {existing.retailPurchased && (
            <span className="text-[12px] font-bold text-green-700 flex items-center gap-1"><Gift className="w-2.5 h-2.5" /> {existing.retailPurchased}</span>
          )}
          {existing.adverseReaction && (
            <span className="text-[12px] font-semibold text-destructive flex items-center gap-1"><AlertTriangle className="w-2.5 h-2.5" /> Adverse reaction noted</span>
          )}
        </div>
      </div>
    );
  }

  if (editing) {
    return (
      <div className="space-y-2.5 p-4 rounded-2xl border border-primary/20 bg-primary/[0.02]">
        <Textarea
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="What happened this visit — repairs made, length/shape change, product switch…"
          className="min-h-[70px] rounded-xl text-[11px] resize-none"
          autoFocus
        />
        <Input
          value={retail}
          onChange={e => setRetail(e.target.value)}
          placeholder="Retail purchased (optional) — e.g. Cuticle Oil"
          className="h-9 rounded-xl text-[11px]"
        />
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1">
            <span className="text-[12px] font-semibold text-muted-foreground mr-1">Satisfaction</span>
            {Array.from({ length: 5 }).map((_, i) => (
              <button key={i} type="button" onClick={() => setRating(i + 1)}>
                <Star className={cn('w-4 h-4', i < (rating || 0) ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground opacity-20')} />
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setAdverse(v => !v)}
            className={cn('flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-[13.5px] font-semibold transition-all', adverse ? 'border-amber-600 bg-amber-50 text-amber-700' : 'border-muted text-muted-foreground')}
          >
            <AlertTriangle className="w-3 h-3" /> Adverse reaction
          </button>
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={handleSave} disabled={saving}
            className="min-h-11 flex-1 rounded-full text-[13.5px] font-semibold">
            {saving ? <Loader className="w-3 h-3 animate-spin" /> : 'Save outcome'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(false)}
            className="min-h-11 px-3 rounded-full text-[13.5px] font-semibold border">
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <button onClick={() => setEditing(true)}
      className="w-full flex items-center gap-2.5 px-4 py-3 rounded-2xl border border-primary/15 bg-primary/[0.015] hover:bg-primary/[0.04] hover:border-primary/30 transition-all text-left">
      <HeartPulse className="w-3.5 h-3.5 text-primary/40" />
      <span className="text-[12px] font-semibold text-primary/40">Record visit outcome</span>
    </button>
  );
};

// ─── After-photo capture panel ────────────────────────────────────────────────
const AfterPhotoPanel = ({ appointment, tenantId, firestore }: { appointment: any; tenantId: string; firestore: any }) => {
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const afterPhotos: string[] = appointment?.afterPhotoUrls || [];

  const handleFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setUploading(true);
    try {
      const formData = new FormData();
      for (const f of Array.from(files)) { const small = await shrink(f); formData.append('files', new File([await (await fetch(small)).blob()], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })); }
      formData.append('tenantId', tenantId);
      formData.append('appointmentId', appointment.id);
      const tk = await getAuth().currentUser?.getIdToken().catch(() => '');
      const res = await fetch('/api/upload/appointment-photos', { method: 'POST', body: formData, headers: tk ? { Authorization: `Bearer ${tk}` } : {} });
      const { urls } = await res.json();
      if (urls?.length) {
        await updateDocumentNonBlocking(
          doc(firestore, 'tenants', tenantId, 'appointments', appointment.id),
          { afterPhotoUrls: [...afterPhotos, ...urls] }
        );
        toast({ title: `${urls.length} photo${urls.length !== 1 ? 's' : ''} attached` });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Upload failed' });
    } finally { setUploading(false); }
  };

  return (
    <div className="space-y-3">
      {afterPhotos.length > 0 && (
        <div className="grid grid-cols-4 gap-2">
          {afterPhotos.map((url, i) => (
            <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-green-100 bg-muted/5">
              <img src={url} alt="After photo" className="w-full h-full object-cover" />
            </div>
          ))}
        </div>
      )}
      <input ref={inputRef} type="file" accept="image/*" multiple className="hidden" onChange={e => handleFiles(e.target.files)} />
      <button
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className={cn(
          'w-full flex items-center justify-center gap-2.5 px-4 py-3 rounded-full border transition-all',
          afterPhotos.length > 0 ? 'border-[color:var(--ok)] bg-[color:var(--ok-soft)]' : 'border-primary/15 bg-primary/[0.015] hover:bg-primary/[0.04] hover:border-primary/30'
        )}>
        {uploading ? <Loader className="w-4 h-4 animate-spin text-primary/40" /> : <ImagePlus className="w-3.5 h-3.5 text-primary/40" />}
        <span className="text-[12px] font-semibold text-primary/40">
          {uploading ? 'Uploading…' : afterPhotos.length > 0 ? 'Add more after photos' : 'Attach after photos'}
        </span>
      </button>
    </div>
  );
};

// ─── Cancellation record ───────────────────────────────────────────────────────
const CancellationRecord = ({
  appointment, transactions, staff, cancellationEvent, depositDecision,
  onProcessRefund, onKeepAsCredit, isProcessingRefund,
}: {
  appointment: any; transactions: any[]; staff: any[];
  cancellationEvent: any; depositDecision: any;
  onProcessRefund: () => void; onKeepAsCredit: () => void; isProcessingRefund: boolean;
}) => {
  const realAudit = appointment?.cancellationAudit;
  const hasLegacyData = !!(appointment?.cancellationReason || appointment?.cancellationFeeApplied != null || appointment?.cancelledAt);
  const audit = realAudit || (hasLegacyData ? {
    actorType: appointment.studioCancelled ? 'studio'
      : appointment.cancellationReason === 'no-show' ? 'no_show'
      : appointment.cancellationReason === 'automation' ? 'system'
      : 'client',
    reason: appointment.cancellationReason,
    studioReason: appointment.cancellationStudioReason,
    clientReason: appointment.cancellationClientReason,
    feeAmount: safeNumber(appointment.cancellationFeeApplied ?? appointment.cancellationFeeCharged),
    feeWaived: !!appointment.cancellationFeeWaived,
    paymentStatus: appointment.cancellationPaymentStatus,
    timestamp: appointment.cancelledAt,
    _legacy: true,
  } : null);

  const aptTxns = (transactions || [])
    .filter((t: any) => t.appointmentId === appointment.id)
    .sort((a: any, b: any) => safeDate(a.createdAt || a.date || 0).getTime() - safeDate(b.createdAt || b.date || 0).getTime());

  const feeAmount = safeNumber(audit?.feeAmount);
  const feeWaived = !!audit?.feeWaived && feeAmount > 0;
  const feeCharged = audit && !audit.feeWaived ? feeAmount : 0;
  const refunded = safeNumber(appointment.depositRefundedAmountCents) / 100;
  const creditFromDeposit = safeNumber(appointment.depositConvertedAmountCents) / 100;
  const depositPaid = appointment.depositStatus === 'paid' ? safeNumber(appointment.depositAmountCents) / 100 : 0;
  const storeCreditIssued = aptTxns.filter((t: any) => t.type === 'store_credit_issued' || t.category === 'Store Credit').reduce((s: number, t: any) => s + safeNumber(t.amount), 0);
  const feeChargeRecorded = aptTxns.some((t: any) => t.type === 'income' && (String(t.category || '').toLowerCase().includes('cancellation') || String(t.description || '').toLowerCase().includes('cancellation')));
  const chargeOutcomeKnown = !!cancellationEvent?.chargeStatus;
  const feeMarkedButMissing = feeCharged > 0 && !feeChargeRecorded && (!chargeOutcomeKnown || cancellationEvent.chargeStatus === 'uncollected' || cancellationEvent.chargeStatus === 'failed');
  const actorLabel = audit?.actorType === 'studio' ? `Studio / ${staffName(audit.actorId, staff, 'Staff')}` : audit?.actorType === 'no_show' ? 'No-Show (automatic)' : audit?.actorType === 'system' ? 'System (automation)' : audit ? 'Client' : 'Unknown';
  const reasonText = (audit?.studioReason || audit?.clientReason || audit?.reason || '').toString().replace(/_/g, ' ');
  const dispositionLabel = appointment.depositDisposition === 'refunded' ? `Refunded to card${refunded > 0 ? ` · $${refunded.toFixed(2)}` : ''}` : appointment.depositDisposition === 'store_credit' ? `Converted to credit${creditFromDeposit > 0 ? ` · $${creditFromDeposit.toFixed(2)}` : ''}` : appointment.depositDisposition === 'forfeited' || appointment.depositForfeited ? 'Forfeited (studio kept it)' : null;

  const rows: { label: string; value: string; tone: string }[] = [];
  if (depositPaid > 0) rows.push({ label: 'Deposit collected', value: `$${depositPaid.toFixed(2)}`, tone: 'text-foreground/80' });
  rows.push({ label: 'Cancellation fee', value: feeWaived ? 'Waived' : feeCharged > 0 ? `$${feeCharged.toFixed(2)}` : 'None', tone: feeWaived ? 'text-green-600' : feeCharged > 0 ? 'text-amber-600' : 'text-muted-foreground opacity-50' });
  if (dispositionLabel) rows.push({ label: 'Deposit outcome', value: dispositionLabel, tone: 'text-primary/80' });
  if (storeCreditIssued > 0) rows.push({ label: 'Store credit issued', value: `$${storeCreditIssued.toFixed(2)}`, tone: 'text-green-600' });
  if (chargeOutcomeKnown) {
    const chargeLabelMap: Record<string, string> = { charged: 'Charged successfully', failed: 'Card declined', uncollected: 'No card — added to balance', waived: 'Waived', balance: 'Added to balance' };
    rows.push({ label: 'Charge outcome', value: chargeLabelMap[cancellationEvent.chargeStatus] || cancellationEvent.chargeStatus, tone: cancellationEvent.chargeStatus === 'charged' ? 'text-green-600' : cancellationEvent.chargeStatus === 'failed' || cancellationEvent.chargeStatus === 'uncollected' ? 'text-destructive' : 'text-amber-600' });
  }

  const isNoShow = audit?.actorType === 'no_show';
  const showWaiverRow = (feeWaived || appointment.cancellationFeeWaived) && appointment.waivedBy;
  const refundPending = depositDecision?.outcome === 'refund_pending';

  if (!audit) {
    return (
      <div className="rounded-[1.75rem] bg-destructive/5 border border-destructive/20 overflow-hidden p-5">
        <div className="flex items-center gap-2.5">
          <Ban className="w-5 h-5 text-destructive shrink-0" />
          <p className="text-[12.5px] font-semibold leading-tight text-muted-foreground">Canceled</p>
        </div>
        <p className="text-[12px] font-bold text-muted-foreground tracking-tight mt-2 pl-7 opacity-60">No further cancellation detail was recorded for this appointment.</p>
      </div>
    );
  }

  return (
    <div className="rounded-[1.75rem] bg-destructive/5 border border-destructive/20 overflow-hidden">
      <div className="p-5 space-y-2.5">
        <div className="flex items-center gap-2.5">
          {isNoShow ? <UserX className="w-5 h-5 text-destructive shrink-0" /> : <Ban className="w-5 h-5 text-destructive shrink-0" />}
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-destructive leading-tight">
              {isNoShow ? 'No-Show' : `Cancelled by ${actorLabel}`}
            </p>
            {audit?.timestamp && <p className="text-[12px] font-bold text-destructive/60 tracking-wide">{fmtDT(audit.timestamp, 'MMM d, yyyy · h:mm a')}</p>}
          </div>
        </div>
        {reasonText && <p className="text-[12px] font-bold text-foreground/80 tracking-tight leading-relaxed pl-7">{reasonText}{audit?.reasonDetail ? ` — "${audit.reasonDetail}"` : ''}</p>}
        {isNoShow && safeNumber(appointment.lateTimeMinutes) > 0 && (
          <p className="text-[12px] font-bold text-muted-foreground tracking-tight pl-7 opacity-70">
            {appointment.noShowConfirmedBy ? `Confirmed by ${staffName(appointment.noShowConfirmedBy, staff)}` : `Automatically flagged after ${appointment.lateTimeMinutes}m past start`}
          </p>
        )}
      </div>
      <div className="px-5 pb-5 space-y-2">
        <div className="rounded-2xl bg-card border border-destructive/10 divide-y divide-dashed divide-muted/40">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center justify-between px-4 py-3">
              <span className="text-[12px] font-semibold text-muted-foreground">{r.label}</span>
              <span className={cn('text-[11px] font-semibold tracking-tight font-mono', r.tone)}>{r.value}</span>
            </div>
          ))}
        </div>
        {showWaiverRow && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-green-50 border border-green-200">
            <HeartHandshake className="w-3.5 h-3.5 text-green-600 shrink-0 mt-0.5" />
            <p className="text-[12px] font-semibold tracking-wide text-green-700 leading-relaxed">
              Fee waived by {staffName(appointment.waivedBy, staff)}{appointment.waivedReason ? ` — "${appointment.waivedReason}"` : ''}
            </p>
          </div>
        )}
        {chargeOutcomeKnown && cancellationEvent.errorMessage && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200">
            <AlertCircle className="w-3.5 h-3.5 text-destructive shrink-0 mt-0.5" />
            <p className="text-[12px] font-semibold tracking-wide text-destructive leading-relaxed">Stripe error: {cancellationEvent.errorMessage}</p>
          </div>
        )}
        {feeMarkedButMissing && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-[12px] font-semibold tracking-wide text-amber-700 leading-relaxed">A ${feeCharged.toFixed(2)} fee was marked but no matching charge is in the ledger — verify the card was actually run.</p>
          </div>
        )}
        {refundPending && (
          <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 space-y-2.5">
            <p className="text-[12px] font-semibold tracking-wide text-blue-800 flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5" /> Deposit refund pending — ${safeNumber(depositDecision.amountDollars).toFixed(2)}
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={onProcessRefund} disabled={isProcessingRefund} className="min-h-11 flex-1 rounded-full text-[13.5px] font-semibold">
                {isProcessingRefund ? <Loader className="w-3 h-3 animate-spin" /> : 'Refund to card'}
              </Button>
              <Button size="sm" variant="outline" onClick={onKeepAsCredit} disabled={isProcessingRefund} className="min-h-11 flex-1 rounded-full text-[13.5px] font-semibold border">
                Keep as credit
              </Button>
            </div>
          </div>
        )}
        {aptTxns.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-[12px] font-semibold text-muted-foreground opacity-50 pl-1">Ledger Receipts</p>
            {aptTxns.map((t: any) => (
              <div key={t.id} className="flex items-center justify-between px-3 py-2 rounded-lg bg-muted/10 border border-muted/30">
                <div className="min-w-0 flex items-center gap-2">
                  <History className="w-3 h-3 text-muted-foreground opacity-40 shrink-0" />
                  <span className="text-[12px] font-bold tracking-tight text-foreground/80 truncate">{String(t.description || t.category || 'Transaction')}</span>
                </div>
                <span className={cn('text-[12px] font-semibold font-mono shrink-0 ml-2', t.type === 'income' ? 'text-green-600' : t.type === 'refund' || t.type === 'reversal' || t.category === 'Refunds' ? 'text-muted-foreground' : t.type === 'store_credit_issued' ? 'text-primary' : 'text-amber-600')}>
                  {t.type === 'income' ? '+' : t.type === 'refund' || t.type === 'reversal' || t.category === 'Refunds' ? '−' : ''}${Math.abs(safeNumber(t.amount)).toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// ─── Completion receipt ────────────────────────────────────────────────────────
const CompletionReceipt = ({ appointment, transactions, staff, providers }: { appointment: any; transactions: any[]; staff: any[]; providers?: ProviderInfo[] }) => {
  const aptTxns = (transactions || []).filter((t: any) => t.appointmentId === appointment.id);
  const serviceRevenue = aptTxns.filter((t: any) => t.category === 'Service Revenue').reduce((s: number, t: any) => s + safeNumber(t.amount), 0);
  const tips = aptTxns.filter((t: any) => t.category === 'Tips').reduce((s: number, t: any) => s + safeNumber(t.amount), 0);
  const discounts = aptTxns.filter((t: any) => t.category === 'Discounts').reduce((s: number, t: any) => s + safeNumber(t.amount), 0);
  const tax = aptTxns.filter((t: any) => t.category === 'Tax').reduce((s: number, t: any) => s + safeNumber(t.amount), 0);
  const giftCardUsed = aptTxns.filter((t: any) => t.paymentMethod === 'gift_card' || t.category === 'Gift Card').reduce((s: number, t: any) => s + safeNumber(t.amount), 0);
  const adjustments = aptTxns.filter((t: any) => ['Protocol Recovery', 'Strategic Adjustment', 'Adjustment Fee'].includes(t.category)).reduce((s: number, t: any) => s + safeNumber(t.amount), 0);
  const promoCode = aptTxns.find((t: any) => t.promoCode)?.promoCode || appointment.promoCode;

  // Break down payment methods for split payments
  const paymentMethods: Record<string, number> = {};
  aptTxns.filter((t: any) => t.category === 'Service Revenue' && t.paymentMethod).forEach((t: any) => {
    paymentMethods[t.paymentMethod] = (paymentMethods[t.paymentMethod] || 0) + safeNumber(t.amount);
  });
  const singleMethod = Object.keys(paymentMethods).length <= 1
    ? (Object.keys(paymentMethods)[0] || aptTxns[0]?.paymentMethod || '—')
    : null;

  const total = serviceRevenue + tips + adjustments - discounts;
  const completedByName = staffName(appointment.staffId, staff, 'Unassigned');
  const otherProviders = (providers || []).filter(p => !p.isMain);
  const duration = appointment.actualStartTime && appointment.actualEndTime
    ? differenceInMinutes(safeDate(appointment.actualEndTime), safeDate(appointment.actualStartTime))
    : null;

  return (
    <div className="rounded-[1.75rem] bg-green-50 border border-green-200 overflow-hidden">
      <div className="p-5 flex items-center gap-2.5">
        <Receipt className="w-5 h-5 text-green-600 shrink-0" />
        <div>
          <p className="text-[11px] font-semibold text-green-700 leading-tight">Session Completed</p>
          {appointment.actualEndTime && <p className="text-[12px] font-bold text-green-700/60 tracking-wide">{format(safeDate(appointment.actualEndTime), 'MMM d, yyyy · h:mm a')}</p>}
        </div>
        {duration && (
          <div className="ml-auto flex items-center gap-1 text-[12px] font-semibold text-green-600/60">
            <Clock className="w-3 h-3" /> {duration}m
          </div>
        )}
      </div>
      <div className="px-5 pb-5">
        <div className="rounded-2xl bg-card border border-green-100 divide-y divide-dashed divide-muted/30">
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-[12px] font-semibold text-muted-foreground">Service Revenue</span>
            <span className="text-[11px] font-semibold font-mono">${serviceRevenue.toFixed(2)}</span>
          </div>
          {adjustments > 0 && (
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-[12px] font-semibold text-muted-foreground">Adjustments</span>
              <span className="text-[11px] font-semibold font-mono text-amber-600">${adjustments.toFixed(2)}</span>
            </div>
          )}
          {discounts > 0 && (
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-[12px] font-semibold text-muted-foreground">
                Discount{promoCode ? ` · ${promoCode}` : ''}
              </span>
              <span className="text-[11px] font-semibold font-mono text-amber-600">-${discounts.toFixed(2)}</span>
            </div>
          )}
          {tips > 0 && (
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-[12px] font-semibold text-muted-foreground">Gratuity</span>
              <span className="text-[11px] font-semibold font-mono text-green-600">${tips.toFixed(2)}</span>
            </div>
          )}
          {tax > 0 && (
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-[12px] font-semibold text-muted-foreground">Tax</span>
              <span className="text-[11px] font-semibold font-mono">${tax.toFixed(2)}</span>
            </div>
          )}
          {giftCardUsed > 0 && (
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-[12px] font-semibold text-muted-foreground flex items-center gap-1"><Gift className="w-3 h-3" /> Gift Card</span>
              <span className="text-[11px] font-semibold font-mono text-primary">-${giftCardUsed.toFixed(2)}</span>
            </div>
          )}
          {singleMethod ? (
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-[12px] font-semibold text-muted-foreground">Payment</span>
              <span className="text-[11px] font-semibold font-mono">{singleMethod}</span>
            </div>
          ) : (
            Object.entries(paymentMethods).map(([method, amount]) => (
              <div key={method} className="flex items-center justify-between px-4 py-3">
                <span className="text-[12px] font-semibold text-muted-foreground">{method}</span>
                <span className="text-[11px] font-semibold font-mono">${amount.toFixed(2)}</span>
              </div>
            ))
          )}
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-[12px] font-semibold text-muted-foreground">Performed By</span>
            <span className="text-[11px] font-semibold font-mono">{completedByName}</span>
          </div>
          {otherProviders.length > 0 && (
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-[12px] font-semibold text-muted-foreground">Also Worked By</span>
              <span className="text-[12px] font-semibold font-mono text-right">
                {otherProviders.map(p => p.staffMember?.name || 'Staff').join(', ')}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between px-4 py-3 bg-green-50/50">
            <span className="text-[12px] font-semibold text-foreground/80">Total Collected</span>
            <span className="text-[13px] font-semibold font-mono text-primary">${total.toFixed(2)}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

// ─── Readiness banner ──────────────────────────────────────────────────────────
export const ReadinessBanner = ({ appointment, client, complianceInfo, hasDeposit, isLoadingDeposit, cardSecured, skipChecklist }: {
  appointment: any; client: any; skipChecklist?: boolean;   // the visit's checklist (components/visit/VisitFlow ReadyCard) covers forms, deposit and card
  complianceInfo: { healthPendingForms: ConsentForm[]; otherPendingForms: ConsentForm[]; allCertified: boolean };
  hasDeposit: boolean; isLoadingDeposit: boolean; cardSecured: boolean;
}) => {
  const flags = appointment?.readinessFlags || {};
  const hasBan = client?.status === 'banned';
  const hasDispute = client?.hasOpenDispute === true;
  const hasAllergy = !!(client?.allergyNotes || client?.medicalNotes);
  const outstandingBalance = safeNumber(client?.outstandingBalance);
  const depositRequiredButMissing = !skipChecklist && !!flags.depositRequired && !hasDeposit && !isLoadingDeposit;
  const healthFormsPending = !skipChecklist && complianceInfo.healthPendingForms.length > 0;
  const otherFormsPending = !skipChecklist && complianceInfo.otherPendingForms.length > 0;
  const cardActuallyMissing = !skipChecklist && !!flags.cardRequired && !cardSecured;

  // No-show history warning
  const noShowCount = safeNumber(client?.noShowCount);

  const blockers = [
    hasBan && { level: 'banned', msg: `Not to be booked. A manager can restore bookings on the client’s Overview.${client?.banMessage ? ` Note on file: ${String(client.banMessage).slice(0, 200)}` : ''}` },
    !hasBan && client?.offboard?.level === 'desk_only' && { level: 'warn', msg: 'Front desk bookings only. A deposit is required for every booking.' },
    hasDispute && { level: 'dispute', msg: `Open chargeback dispute on file — verify before service` },
    healthFormsPending && { level: 'danger', msg: `Intake form needed: ${complianceInfo.healthPendingForms.map(f => f.title).join(', ')}` },
    hasAllergy && { level: 'allergy', msg: [client.allergyNotes ? `Allergy: ${client.allergyNotes}` : '', client.medicalNotes ? `Medical: ${client.medicalNotes}` : ''].filter(Boolean).join(' · ') },
    noShowCount > 1 && { level: 'warn', msg: `${noShowCount} previous no-shows — collect deposit or card before starting` },
    otherFormsPending && { level: 'warn', msg: `${complianceInfo.otherPendingForms.length} form${complianceInfo.otherPendingForms.length !== 1 ? 's' : ''} not yet signed` },
    depositRequiredButMissing && { level: 'danger', msg: `Deposit not received — collect below before starting` },
    cardActuallyMissing && { level: 'warn', msg: `No card on file — collect at check-in` },
    outstandingBalance > 0 && { level: 'warn', msg: `Outstanding $${outstandingBalance.toFixed(2)} — settle at checkout` },
    safeNumber(client?.giftBalanceCents) > 0 && { level: 'info', msg: `Has $${(safeNumber(client.giftBalanceCents) / 100).toFixed(2)} on ${safeNumber(client.giftCardCount) > 1 ? `${client.giftCardCount} gift cards` : 'a gift card'} — offer it at checkout` },
    flags.needsConsultationBuffer && { level: 'info', msg: `No reference photos — allow 15 min design consultation` },
  ].filter(Boolean) as { level: string; msg: string }[];

  if (flags.depositRequired && isLoadingDeposit) {
    return (
      <div className="flex items-center gap-2.5 p-4 rounded-2xl bg-muted/10 border border-muted/30">
        <Loader className="w-4 h-4 text-muted-foreground animate-spin shrink-0" />
        <p className="text-[12px] font-semibold text-muted-foreground">Verifying deposit status…</p>
      </div>
    );
  }

  if (blockers.length === 0) {
    if (skipChecklist) return null;
    return (
      <div className="flex items-center gap-2.5 p-4 rounded-2xl bg-green-50 border border-green-200">
        <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
        <p className="text-[12px] font-semibold text-green-700">Ready to start — all requirements met</p>
      </div>
    );
  }

  const BG: Record<string, string> = { banned: 'bg-foreground border-slate-900', dispute: 'bg-purple-50 border-purple-300', danger: 'bg-red-50 border-red-300', allergy: 'bg-red-50 border-red-400', warn: 'bg-amber-50 border-amber-200', info: 'bg-blue-50 border-blue-200' };
  const TX: Record<string, string> = { banned: 'text-white', dispute: 'text-purple-900', danger: 'text-red-900', allergy: 'text-red-900', warn: 'text-amber-900', info: 'text-blue-800' };
  const IC: Record<string, string> = { banned: 'text-white', dispute: 'text-purple-600', danger: 'text-red-600', allergy: 'text-red-600', warn: 'text-amber-600', info: 'text-blue-500' };

  return (
    <div className="space-y-2">
      {blockers.map((b, i) => (
        <div key={i} className={cn('flex items-start gap-3 p-4 rounded-2xl border', BG[b.level])}>
          <AlertTriangle className={cn('w-4 h-4 shrink-0 mt-0.5', IC[b.level])} />
          <p className={cn('text-[12px] font-semibold tracking-wide leading-snug', TX[b.level])}>{b.msg}</p>
        </div>
      ))}
    </div>
  );
};

// ─── Mid-session handoff dialog ────────────────────────────────────────────────
// Lets staff reassign the lead service or a specific add-on to a different
// provider while the session is already underway — e.g. the client asks for
// a different artist halfway through. Writes a providerAssignments entry
// tagged isMidServiceHandoff so the timeline renders it distinctly from
// booking-time add-on assignments, and (for lead handoffs) updates
// appointment.staffId directly so the rest of the app picks up the new lead.
const MidServiceHandoffDialog = ({
  open, onOpenChange, appointment, service, currentAddOns, staff,
  tenantId, firestore, currentUser,
}: {
  open: boolean; onOpenChange: (v: boolean) => void; appointment: any; service: Service;
  currentAddOns: Service[]; staff: any[]; tenantId: string; firestore: any; currentUser: any;
}) => {
  const { toast } = useToast();
  const [selectedServiceId, setSelectedServiceId] = useState('');
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // The lead changing part-way: the one who started keeps a share for the time they worked (lib/swap-credit).
  const [sharePct, setSharePct] = useState(0);

  useEffect(() => {
    if (open) {
      setSelectedServiceId(service?.id || '');
      setSelectedStaffId('');
      setReason('');
      setSharePct(swapShare(appointment, service, [service, ...(currentAddOns || [])]));
    }
  }, [open, service?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  const assignableServices = useMemo(() => {
    if (!appointment || !service) return [];
    const overrides = appointment.checkoutState?.serviceStaffOverrides || {};
    return [
      { id: service?.id || '', name: service?.name || appointment.serviceName || 'Service', currentStaffId: appointment.staffId, isLead: true },
      ...(currentAddOns || []).map((s) => ({
        id: s.id,
        name: s.name,
        currentStaffId: overrides[s.id] || appointment.staffId,
        isLead: false,
      })),
    ];
  }, [appointment, service, currentAddOns]);

  const selectedTarget = assignableServices.find((s) => s.id === selectedServiceId);
  const eligibleStaff = (staff || []).filter((s: any) => s.id !== selectedTarget?.currentStaffId);

  const handleSubmit = async () => {
    if (!selectedServiceId || !selectedStaffId || !firestore || !tenantId || !appointment?.id || !selectedTarget) return;
    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const appointmentRef = doc(firestore, 'tenants', tenantId, 'appointments', appointment.id);
      const logEntry: any = {
        serviceId: selectedServiceId,
        serviceName: selectedTarget.name,
        staffId: selectedStaffId,
        previousStaffId: selectedTarget.currentStaffId,
        isConcurrent: (appointment.checkoutState?.concurrentServiceIds || []).includes(selectedServiceId),
        isMidServiceHandoff: true,
        assignedAt: now,
        assignedBy: currentUser?.uid || 'staff',
      };
      if (reason.trim()) logEntry.reason = reason.trim();

      const updates: any = { providerAssignments: arrayUnion(logEntry) };
      if (selectedTarget.isLead) {
        updates.staffId = selectedStaffId;
        const sw = swapAssist(appointment, selectedTarget.currentStaffId, selectedStaffId, sharePct);
        if (sw.assist) { updates.assist = sw.assist; logEntry.creditShare = sw.assist.pct; updates.providerAssignments = arrayUnion(logEntry); }
        else if (!sw.keepExisting && appointment.assist?.staffId === selectedStaffId) updates.assist = deleteField();
      } else {
        const newOverrides = { ...(appointment.checkoutState?.serviceStaffOverrides || {}) };
        newOverrides[selectedServiceId] = selectedStaffId;
        updates.checkoutState = { ...(appointment.checkoutState || {}), serviceStaffOverrides: newOverrides };
      }
      // Who's working on this visit, for staff phones (their add-on list reads this).
      updates.assignedStaffIds = [...new Set([updates.staffId || appointment.staffId, ...Object.values(updates.checkoutState?.serviceStaffOverrides || appointment.checkoutState?.serviceStaffOverrides || {})].filter((x: any) => typeof x === 'string' && x))];
      await updateDocumentNonBlocking(appointmentRef, updates);
      toast({ title: 'Handoff recorded', description: `${selectedTarget.name} reassigned to ${staffName(selectedStaffId, staff)}` });
      onOpenChange(false);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not record handoff', description: e?.message || 'Unknown error' });
    } finally { setSubmitting(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="cf-settings cf-legacy rounded-3xl border max-w-md">
        <DialogHeader>
          <DialogTitle className="text-sm font-semibold tracking-tight flex items-center gap-2">
            <Repeat2 className="w-4 h-4 text-primary" /> Hand off to someone else
          </DialogTitle>
          <DialogDescription className="text-[12px] font-bold tracking-wide text-muted-foreground leading-relaxed">
            Reassign a provider while the session is already underway. This is logged with its own timestamp on the activity timeline.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label className="text-[12px] font-semibold text-muted-foreground">Which part of the service?</Label>
            <div className="grid gap-2">
              {assignableServices.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => { setSelectedServiceId(s.id); setSelectedStaffId(''); }}
                  className={cn(
                    'flex items-center justify-between p-3 rounded-xl border text-left transition-all',
                    selectedServiceId === s.id ? 'border-primary bg-primary/5' : 'border-border bg-card'
                  )}
                >
                  <span className="text-[12px] font-semibold tracking-tight flex items-center gap-2 min-w-0">
                    {s.isLead && <Badge className="h-4 px-1.5 text-[12px] bg-primary text-white border-none shrink-0">LEAD</Badge>}
                    <span className="truncate">{s.name}</span>
                  </span>
                  <span className="text-[12px] font-bold text-muted-foreground shrink-0 ml-2">
                    Now: {staffName(s.currentStaffId, staff)}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-[12px] font-semibold text-muted-foreground">Hand off to</Label>
            <div className="grid gap-2 max-h-40 overflow-y-auto">
              {eligibleStaff.map((s: any) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedStaffId(s.id)}
                  className={cn(
                    'flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-all',
                    selectedStaffId === s.id ? 'border-primary bg-primary/5' : 'border-border bg-card'
                  )}
                >
                  <Avatar className="h-6 w-6 border shrink-0">
                    <AvatarImage src={s.avatarUrl} className="object-cover" />
                    <AvatarFallback className="text-[12px] font-semibold bg-primary/10 text-primary">{(s.name || 'S')[0]}</AvatarFallback>
                  </Avatar>
                  <span className="text-[12px] font-semibold tracking-tight truncate">{s.name}</span>
                </button>
              ))}
              {eligibleStaff.length === 0 && (
                <p className="text-[12px] font-bold text-muted-foreground opacity-50 text-center py-2">No other staff available</p>
              )}
            </div>
          </div>

          {selectedTarget?.isLead && selectedStaffId && (() => { const prevName = staffName(selectedTarget.currentStaffId, staff); const nextName = staffName(selectedStaffId, staff);
            const other = appointment?.assist?.staffId && appointment.assist.staffId !== selectedTarget.currentStaffId && appointment.assist.staffId !== selectedStaffId;
            return (
            <div className="space-y-2 rounded-xl border p-3">
              <Label className="text-[12px] font-semibold text-muted-foreground">Sharing the credit</Label>
              {other ? <p className="text-[12px] text-muted-foreground">{staffName(appointment.assist.staffId, staff)} already shares this visit. Change that under “Assisted by” if {prevName} should share instead.</p> : <>
                <div className="flex items-center gap-3"><input type="range" min={0} max={95} step={5} value={sharePct} onChange={(e) => setSharePct(Number(e.target.value))} className="flex-1" aria-label={`${prevName}'s share`} /><span className="w-10 text-right text-[13px] font-semibold tabular-nums">{sharePct}%</span></div>
                <p className="text-[12px] text-muted-foreground">{sharePct > 0 ? `${prevName} keeps ${sharePct}% of the service’s commission for the time they worked; ${nextName} gets ${100 - sharePct}%.` : `${nextName} gets all of it.`}</p></>}
            </div>); })()}

          <div className="space-y-2">
            <Label className="text-[12px] font-semibold text-muted-foreground">Reason (optional)</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. client requested a different artist for nail art"
              className="min-h-[60px] rounded-xl text-[11px] resize-none"
            />
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} className="rounded-full font-semibold text-[13.5px] border min-h-11">
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!selectedServiceId || !selectedStaffId || submitting} className="rounded-full font-semibold text-[13.5px] min-h-11">
            {submitting ? <Loader className="w-3.5 h-3.5 animate-spin" /> : 'Hand off'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ─── Main component ────────────────────────────────────────────────────────────
/** RUNNING LATE — decide on the planner, and the client is told straight away
 *  (text/email + their visit link). The front desk's panel has the fuller
 *  options (an adjusted service, switch provider, late fee). */

/** ONLINE APPOINTMENTS — Join, and this booking's own link (a private room instead of the service's shared one). */
function OnlineLinkCard({ appointment, tenantId, service }: { appointment: any; tenantId: string; service: any }) {
  const place = placeOf(service, appointment);
  const [link, setLink] = React.useState(''); const [tell, setTell] = React.useState(true); const [busy, setBusy] = React.useState(false); const [msg, setMsg] = React.useState<string | null>(null);
  if (place.kind === 'phone') {
    const num = String(appointment?.clientPhone || '').trim();
    return (
      <div className="space-y-2 rounded-2xl border p-4">
        <p className="text-sm font-semibold">Phone call</p>
        {place.phoneWho === 'they_call' ? <p className="text-sm text-muted-foreground">The client calls your business number at their appointment time.</p>
          : num ? <><p className="text-sm">You call {String(appointment?.clientName || 'the client').split(' ')[0]} on {num}.</p>
              <a href={`tel:${num.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground">Call</a></>
            : <p className="text-sm text-muted-foreground">No phone number on this booking — add one to the client’s profile.</p>}
      </div>
    );
  }
  if (place.kind !== 'online') return null;
  const save = async (value: string) => {
    setBusy(true); setMsg(null);
    const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
    const r = await fetch('/api/appointments/meeting-link', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, appointmentId: appointment.id, link: value, tell: !!value && tell }) }).then((x) => x.json()).catch(() => ({}));
    setBusy(false); if (r?.ok) setLink('');
    setMsg(!r?.ok ? r?.error || 'That didn’t save.' : value ? (r.told ? 'Saved and sent to the client.' : 'Saved — it’s on their visit link.') : 'Back to the service’s shared link.');
  };
  return (
    <div className="space-y-2 rounded-2xl border p-4">
      <p className="text-sm font-semibold">Online appointment</p>
      {place.meetingLink ? <>
        <p className="break-all text-sm">{place.meetingLink}</p>
        <p className="text-xs text-muted-foreground">{place.ownLink ? 'This booking’s own link.' : 'The service’s shared link — every booking of this service gets it. Give this one its own room below if you don’t use a waiting room.'}</p>
        <a href={place.meetingLink} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground">Join</a>
      </> : <p className="text-sm text-muted-foreground">No link yet — add one so the client can join.</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="This booking’s own link — https://…" className="h-10 flex-1 rounded-xl border px-3 text-sm" />
        <button type="button" disabled={busy || !link.trim()} onClick={() => save(link.trim())} className="min-h-11 rounded-full border px-4 text-sm font-semibold disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} /> Send it to the client</label>
      {place.ownLink && <button type="button" disabled={busy} onClick={() => save('')} className="inline-flex min-h-11 items-center text-[13.5px] underline">Use the service’s shared link instead</button>}
      {msg && <p className="text-sm font-semibold">{msg}</p>}
    </div>
  );
}

function LateBanner({ appointment, tenantId, onCancel, onDone, othersTake = true }: { appointment: any; tenantId?: string; onCancel?: (id: string, walkIn: boolean) => void; onDone?: () => void; othersTake?: boolean }) {
  const [tell, setTell] = React.useState(true); const [busy, setBusy] = React.useState<string | null>(null); const [msg, setMsg] = React.useState<string | null>(null);
  const done = ['completed', 'cancelled', 'no_show', 'servicing'].includes(String(appointment?.status || ''));
  if (!appointment || done || appointment.checkInStatus !== 'running_late') return null;
  const first = String(appointment.clientName || 'They').split(' ')[0];
  const mins = Number(appointment.clientLateMinutes || appointment.lateTimeMinutes) || 0;
  const eta = appointment.etaAt || appointment.clientEtaAt;
  const etaText = eta ? new Date(eta).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
  const reply = appointment.lateReply;
  const send = async (option: 'keep' | 'move') => {
    setBusy(option); setMsg(null);
    try {
      const { getAuth } = await import('firebase/auth'); const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
      const r = await fetch('/api/appointments/late-decision', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, appointmentId: appointment.id, option, tell }) }).then((x) => x.json());
      setMsg(r?.ok ? (tell ? `${first} has been told${r.told?.email || r.told?.sms ? '' : ' (no email or phone on file — tell them yourself)'}.` : 'Saved — tell them yourself.') : (r?.error || 'That didn’t save — please try again.'));
      if (r?.ok) onDone?.();
    } catch { setMsg('That didn’t save — please try again.'); } finally { setBusy(null); }
  };
  return (
    <section aria-label="Running late" className="space-y-3 rounded-3xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <div><p className="font-semibold">{first} is running {mins ? `~${mins} min ` : ''}late{etaText ? ` — arriving about ${etaText}` : ''}</p>
        {appointment.clientLateNote && <p className="text-sm">“{appointment.clientLateNote}”</p>}</div>
      {reply?.message && <p className="rounded-2xl bg-card/70 p-3 text-sm"><b>They’ve been told:</b> {reply.message}</p>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} /> Tell {first} by text/email (their visit link updates too)</label>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11 rounded-full px-5 font-semibold" size="sm" disabled={!!busy} onClick={() => send('keep')}>{busy === 'keep' ? 'Saving…' : 'Still see them'}</Button>
        <Button className="min-h-11 rounded-full px-5 font-semibold" size="sm" variant="outline" disabled={!!busy} onClick={() => send('move')}>{busy === 'move' ? 'Saving…' : 'Ask them to pick a new time'}</Button>
        {onCancel && <Button className="min-h-11 rounded-full px-5 font-semibold" size="sm" variant="outline" disabled={!!busy} onClick={() => onCancel(appointment.id, !!appointment.isWalkIn)}>Not today (cancel)…</Button>}
      </div>
      <p className="text-xs">{othersTake ? 'An adjusted service, another provider or a late fee' : 'An adjusted service or a late fee'}: use <b>Running late</b> at the front desk.</p>
      {msg && <p className="text-sm font-semibold">{msg}</p>}
    </section>
  );
}

export const AppointmentDetailsSheet: React.FC<any> = ({
  open, onOpenChange, appointment: initialAppointment, client, service, tmhr,
  transactions: _transactionsFromParent, onStartService, onFinishService, onEdit, onDelete, onCancel,
  onReschedule, onRebook, onBookNewForClient, onPrintTicket, onOverride, onWaiveFee, inset = 0,
  asPage = false, onReportIssue,
  /** Opened from a suggestion on Today (lib/suggestions): the message it suggested, opened first once. */
  openQuick = null,
}) => {
  const isMobile = useIsMobile();
  // This visit's own money records, whenever they happened (hooks/use-transactions), rather than whatever list the
  // screen that opened the sheet had loaded. The deposit check below depends on seeing an earlier deposit.
  const { transactions } = useVisitTransactions(initialAppointment?.id);
  const [mounted, setMounted] = useState(false);
  const { inventory, services: allServices, staff, consentForms, consentFormsLoading } = useInventory();
  // Only what the visit needs (hooks/use-appointments): this client's own history, and the same day's visits (who's next
  // in this chair or room). The live copy of this visit is in one or both.
  const { appointments: clientVisits } = useClientVisits(open ? (client?.id || (initialAppointment as any)?.clientId || null) : null);
  const visitDayMs = (() => { const d = initialAppointment?.startTime ? new Date(initialAppointment.startTime as any) : null; if (!d || !Number.isFinite(d.getTime())) return 0; d.setHours(0, 0, 0, 0); return d.getTime(); })();
  const [sameDayFrom, sameDayTo] = useMemo(() => (visitDayMs ? [new Date(visitDayMs), new Date(visitDayMs + 2 * 86_400_000)] : [null, null]), [visitDayMs]);
  const { appointments: sameDayVisits } = useAppointmentsInRange(open ? sameDayFrom : null, open ? sameDayTo : null);
  const allAppointments = useMemo(() => { const m = new Map<string, any>(); for (const a of [...sameDayVisits, ...clientVisits]) m.set(a.id, a); return [...m.values()]; }, [sameDayVisits, clientVisits]);
  const { role, roleId, selectedTenant, can, staffId: myStaffId } = useTenant() as any;
  const { user: currentUser } = useUser();
  const tenantId = selectedTenant?.id;
  const othersTake = othersCanTake(shapeOf(selectedTenant, staff || null));   // lib/business-shape: never "someone else" for one person
  const lateOthers = offerCanReach(shapeOf(selectedTenant, staff || null), selectedTenant, staff || null);   // what the desk's Running late can offer
  // THE VISIT — one screen in five tabs (the sheet and the visit ticket, merged). Opens on Now; resets per visit.
  useNow(open && initialAppointment?.status === 'servicing' ? 1000 : 60000);   // the header's live timer
  const [visitTab, setVisitTab] = useState<'now' | 'client' | 'service' | 'money' | 'history'>('now');
  useEffect(() => { setVisitTab('now'); }, [initialAppointment?.id]);
  // Health information mode (private information): the visit shows allergy and medical notes, intake files and form status, so opening it is
  // recorded (who, when, which client). Only when there is something of that kind to see.
  useEffect(() => {
    const a: any = initialAppointment; const c: any = client;
    if (!open || !a?.id || !c?.id) return;
    if (c.allergyNotes || c.medicalNotes || a.prep?.answers || a.bookingAnswers?.lines?.length || (a.requirementFiles || []).length || (a.signedForms || []).length || a.healthDisclosedAt)
      logHealthOpen(selectedTenant, { clientId: String(c.id), what: 'Visit: private notes and intake', appointmentId: String(a.id) });
  }, [open, initialAppointment?.id, client?.id, selectedTenant]);   // eslint-disable-line react-hooks/exhaustive-deps
  // This visit's formula lives on checkoutState.formula — the hand-off review opens with it and saves it.
  const writeFormula = (items: any[] | null) => { if (!firestore || !tenantId || !initialAppointment?.id) return; updateDocumentNonBlocking(doc(firestore, `tenants/${tenantId}/appointments`, initialAppointment.id), { 'checkoutState.formula': items === null ? deleteField() : items } as any); };
  const { toast } = useToast();
  const { firestore } = useFirebase();
  const { copied: ticketCopied, copy: copyTicket } = useCopyToClipboard();

  useEffect(() => { setMounted(true); }, []);

  const [isAddAndConfigureOpen, setIsAddAndConfigureOpen] = useState(false);
  const [isRescheduleOpen, setIsRescheduleOpen] = useState(false);
  const [isHandoffOpen, setIsHandoffOpen] = useState(false);
  const [elapsedTime, setElapsedTime] = useState<string | null>(null);
  const [isRunningOver, setIsRunningOver] = useState(false);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  // v5 — proper gallery lightbox: tracks the WHOLE set of images in whatever
  // group was opened, plus the current position, so the viewer can page
  // through every photo in that requirement (or the inspiration set)
  // without closing and re-clicking a tiny thumbnail each time.
  const [lightboxImages, setLightboxImages] = useState<{ url: string; name: string }[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const openLightbox = (images: { url: string; name: string }[], index: number) => {
    setLightboxImages(images);
    setLightboxIndex(index);
    setExpandedImage(images[index]?.url || null);
  };
  const [isMarkupOpen, setIsMarkupOpen] = useState(false);
  const [isEscalating, setIsEscalating] = useState(false);
  const [isResolving, setIsResolving] = useState(false);
  const [resolutionNote, setResolutionNote] = useState('');
  const [isRequestOpen, setIsRequestOpen] = useState(false);
  const [requestPhotos, setRequestPhotos] = useState(false);
  // v2 — ad-hoc extras beyond the service's own default requirements. Staff
  // pick specific additional forms/files for THIS appointment; the service
  // defaults (service.requiredFormIds) are still always included regardless.
  const [selectedExtraFormIds, setSelectedExtraFormIds] = useState<string[]>([]);
  const [customFileLabel, setCustomFileLabel] = useState('');
  // v4 — new request types
  const [requestPhotoId, setRequestPhotoId] = useState(false);
  const [persistCustomFile, setPersistCustomFile] = useState(false);
  const [requestMarketingConsent, setRequestMarketingConsent] = useState(false);
  const [requestEmergencyContact, setRequestEmergencyContact] = useState(false);
  const [requestAcknowledgment, setRequestAcknowledgment] = useState(false);
  const [acknowledgmentText, setAcknowledgmentText] = useState(() => prepNoteFor(nicheOf(selectedTenant)));   // to start from, for the kind of business (lib/niche)
  const [reqLink, setReqLink] = useState<string | null>(null);
  const [reqSending, setReqSending] = useState(false);
  // (Where messages open first, what's still needed opens to change before it goes: board MS-01.)
  const [reqFirst, setReqFirst] = useState<{ items: string[] } | null>(null);
  const [reqCopied, setReqCopied] = useState(false);
  const [sendOpen, setSendOpen] = useState(false); const [addOnOpen, setAddOnOpen] = useState(false); const [quickLate, setQuickLate] = useState(false); const [quickMsg, setQuickMsg] = useState<QuickMessageKind | null>(null); const [earlyOpen, setEarlyOpen] = useState(false); const [payLinkShown, setPayLinkShown] = useState(false);
  // On a phone the visit is its own page (asPage): every action is a full row on a second screen, More, not a pop-up menu.
  const [moreOpen, setMoreOpen] = useState(false);
  // Move on a phone: tap Move, then a time that fits (planner, PL-05). Part of the page, not a pop-up.
  const [moveOpen, setMoveOpen] = useState(false);
  useEffect(() => { setMoreOpen(false); setMoveOpen(false); setQuickLate(false); setQuickMsg(null); setEarlyOpen(false); setPayLinkShown(false); }, [initialAppointment?.id]);
  // The phone's own Back closes More or Move, then the visit, instead of leaving the planner.
  useBackLayers(asPage && open ? (moreOpen || moveOpen ? 2 : 1) : 0, () => { if (moveOpen) setMoveOpen(false); else if (moreOpen) setMoreOpen(false); else onOpenChange(false); });
  // A new visit starts with a clean request composer: never the last client's link or ticks.
  useEffect(() => { setReqLink(null); setReqCopied(false); setIsRequestOpen(false); setRequestPhotos(false); setSelectedExtraFormIds([]); setCustomFileLabel(''); setRequestPhotoId(false); setPersistCustomFile(false); setRequestMarketingConsent(false); setRequestEmergencyContact(false); setRequestAcknowledgment(false); }, [initialAppointment?.id]);
  const [isCollectingDeposit, setIsCollectingDeposit] = useState(false);
  const [isProcessingRefund, setIsProcessingRefund] = useState(false);
  const [isSendingSMS, setIsSendingSMS] = useState(false);
  const [openAccordions, setOpenAccordions] = useState<string[]>(['timeline']);

  // Live appointment from store
  const appointment = useMemo(() => {
    if (!initialAppointment || !allAppointments) return initialAppointment;
    return allAppointments.find((a: any) => a.id === initialAppointment.id) || initialAppointment;
  }, [initialAppointment, allAppointments]);

  const currentAddOns = useMemo(() => {
    if (!appointment?.addOnIds || !allServices) return [];
    return appointment.addOnIds.map((id: string) => allServices.find(s => s.id === id)).filter((s): s is Service => !!s);
  }, [appointment?.addOnIds, allServices]);

  // Resolved set of every staff member currently involved in this appointment
  // (lead + any add-on overrides), kept in sync automatically whenever a
  // booking-time assignment or a mid-session handoff updates the appointment.
  const providers = useMemo(
    () => resolveProviders(appointment, service, currentAddOns, staff || []),
    [appointment, service, currentAddOns, staff]
  );

  // Cancellation event (only fetch when cancelled)
  const cancellationEventQuery = useMemoFirebase(() => {
    if (!firestore || !tenantId || !appointment?.cancellationEventId) return null;
    return query(collection(firestore, `tenants/${tenantId}/cancellationEvents`), where('id', '==', appointment.cancellationEventId));
  }, [firestore, tenantId, appointment?.cancellationEventId]);
  const { data: cancellationEventDocs } = useCollection<any>(cancellationEventQuery);
  const cancellationEvent = cancellationEventDocs?.[0] || null;

  // Deposit decisions (only when cancelled)
  const depositDecisionsQuery = useMemoFirebase(() => {
    if (!firestore || !tenantId || !appointment?.id || appointment.status !== 'cancelled') return null;
    return query(collection(firestore, `tenants/${tenantId}/depositDecisions`), where('appointmentId', '==', appointment.id));
  }, [firestore, tenantId, appointment?.id, appointment?.status]);
  const { data: depositDecisionDocs } = useCollection<any>(depositDecisionsQuery);
  const latestDepositDecision = useMemo(() => {
    if (!depositDecisionDocs || depositDecisionDocs.length === 0) return null;
    return [...depositDecisionDocs].sort((a: any, b: any) => safeDate(b.decidedAt || 0).getTime() - safeDate(a.decidedAt || 0).getTime())[0];
  }, [depositDecisionDocs]);

  // Audit log for timeline
  const auditLogQuery = useMemoFirebase(() => {
    if (!firestore || !tenantId || !appointment?.id) return null;
    return query(collection(firestore, `tenants/${tenantId}/auditLog`), where('entityId', '==', appointment.id));
  }, [firestore, tenantId, appointment?.id]);
  const { data: auditLogDocs } = useCollection<any>(auditLogQuery);
  // The activity log everyone else writes to (plural collection, targetId).
  const activityQuery = useMemoFirebase(() => {
    if (!firestore || !tenantId || !appointment?.id) return null;
    return query(collection(firestore, `tenants/${tenantId}/auditLogs`), where('targetId', '==', appointment.id));
  }, [firestore, tenantId, appointment?.id]);
  const { data: activityDocs } = useCollection<any>(activityQuery);

  // v16 — every email/text this appointment triggered, live. Single
  // equality filter — no composite index needed.
  const messageLogQuery = useMemoFirebase(() => {
    if (!firestore || !tenantId || !appointment?.id) return null;
    return query(collection(firestore, `tenants/${tenantId}/messageLog`), where('appointmentId', '==', appointment.id));
  }, [firestore, tenantId, appointment?.id]);
  const { data: messageDocs } = useCollection<any>(messageLogQuery);
  const messages = useMemo(
    () => [...(messageDocs || [])].sort((a: any, b: any) => String(a.sentAt || '').localeCompare(String(b.sentAt || ''))),
    [messageDocs],
  );

  const timelineEvents = useMemo(() => buildTimelineEvents({
    appointment, transactions: transactions || [], cancellationEvent,
    depositDecision: latestDepositDecision, auditLogEntries: auditLogDocs || [], staff: staff || [],
    messages, activity: activityDocs || [],
  }), [appointment, transactions, cancellationEvent, latestDepositDecision, auditLogDocs, staff, messages, activityDocs]);

  // v18 — STATUS AT A GLANCE. The four questions the front desk asks about
  // every appointment, answered without opening a single drawer. Color is
  // the language: red = act now, amber = waiting on the client, green =
  // settled, slate = nothing to do.
  const glance = useMemo(() => {
    const a: any = appointment || {};
    const msgs: any[] = messages || [];
    const failedMsgs = msgs.filter((m) => m.bouncedAt || m.status === 'failed').length;

    const depCents = Number(a.depositAmountCents) || 0;
    const deposit = depCents <= 0
      ? { label: 'Not required', tone: 'slate' as const, hint: '' }
      : a.depositStatus === 'paid'
        ? { label: `Paid $${(depCents / 100).toFixed(0)}`, tone: 'green' as const, hint: '' }
        : { label: `Owed $${(depCents / 100).toFixed(0)}`, tone: 'amber' as const, hint: 'Collect below or resend the link' };

    const reqs = a.requirementsCompletedAt
      ? { label: 'All submitted', tone: 'green' as const, hint: '' }
      : a.completionConsentsAt
        ? { label: 'Partially done', tone: 'amber' as const, hint: 'Forms in — something still open' }
        : a.completionLinkFirstViewedAt
          ? { label: 'Opened, not done', tone: 'amber' as const, hint: 'They saw it — may need a nudge' }
          : a.lastRequirementsRequestedAt
            ? { label: 'Sent, unopened', tone: 'amber' as const, hint: 'Consider a reminder' }
            : { label: 'None requested', tone: 'slate' as const, hint: '' };

    const comms = failedMsgs > 0
      ? { label: `${failedMsgs} not delivered`, tone: 'red' as const, hint: 'Fix contact info & resend below' }
      : msgs.length === 0
        ? { label: 'Nothing sent yet', tone: 'slate' as const, hint: '' }
        : msgs.some((m) => m.openedAt || m.clickedAt)
          ? { label: 'Seen by client', tone: 'green' as const, hint: '' }
          : msgs.some((m) => m.deliveredAt)
            ? { label: 'Delivered', tone: 'green' as const, hint: '' }
            : { label: 'Sent', tone: 'slate' as const, hint: '' };

    const st = String(a.status || 'confirmed');
    const visit = st === 'cancelled'
      ? { label: 'Cancelled', tone: 'red' as const, hint: '' }
      : st === 'completed'
        ? { label: 'Completed', tone: 'green' as const, hint: '' }
        : st === 'servicing'
          ? { label: 'In progress', tone: 'green' as const, hint: '' }
          : a.checkInStatus === 'arrived'
            ? { label: 'Arrived', tone: 'green' as const, hint: '' }
            : a.clientRunningLateAt
              ? { label: 'Running late', tone: 'amber' as const, hint: 'Client tapped "running late"' }
              : { label: 'Booked', tone: 'slate' as const, hint: '' };

    return { deposit, reqs, comms, visit };
  }, [appointment, messages]);

  // v16 — fix-and-resend: editable destination for the confirmation, so a
  // typo'd email is corrected HERE (client record included) and resent in
  // one motion.
  const [resendEmail, setResendEmail] = useState('');
  const [resendPhone, setResendPhone] = useState('');
  const [isResendingConf, setIsResendingConf] = useState(false);
  useEffect(() => {
    setResendEmail(client?.email || '');
    setResendPhone(client?.phone || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client?.id]);
  const handleResendConfirmation = async () => {
    if (isResendingConf || !appointment?.id) return;
    setIsResendingConf(true);
    try {
      // Corrected address? Save it to the client record too, so every
      // FUTURE reminder and follow-up uses the fixed one.
      if (firestore && client?.id && !(client as any).contactHidden) {
        const fixes: any = {};
        if (resendEmail.trim() && resendEmail.trim() !== (client.email || '')) fixes.email = resendEmail.trim();
        if (resendPhone.trim() && resendPhone.trim() !== (client.phone || '')) fixes.phone = resendPhone.trim();
        if (Object.keys(fixes).length > 0) {
          updateDocumentNonBlocking(doc(firestore, `tenants/${tenantId}/clients`, client.id), fixes);
        }
      }
      const res = await fetch('/api/notifications/resend-confirmation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId, appointmentId: appointment.id,
          clientEmail: resendEmail.trim(), clientPhone: resendPhone.trim(),
        }),
      });
      const out = await res.json().catch(() => null);
      if (out?.ok) toast({ title: 'Confirmation sent', description: `${out.emailSent ? 'Email' : ''}${out.emailSent && out.smsSent ? ' and ' : ''}${out.smsSent ? 'text' : ''} on the way — watch the journey below.` });
      else toast({ variant: 'destructive', title: 'Could not send', description: out?.reason || 'Check the message log below for details.' });
    } catch {
      toast({ variant: 'destructive', title: 'Could not send', description: 'Network problem — try again.' });
    } finally {
      setIsResendingConf(false);
    }
  };

  // ── Client visit history ────────────────────────────────────────────────────
  // Two sources, merged: the live in-memory `allAppointments` list from
  // useInventory() (already loaded for the calendar — zero extra cost, and
  // not dependent on any composite index), and a dedicated Firestore query
  // scoped to this client for anything outside whatever window the in-memory
  // list covers. A where()+orderBy() query like this REQUIRES a Firestore
  // composite index (clientId + startTime) — if that index is missing, the
  // query fails silently and returns nothing, forever, with no visible error.
  // That failure mode is exactly what produced dashed-out stats and a
  // false "first time with this provider" banner for a client who's actually
  // been in many times. Merging both sources means the stats stay correct
  // even if that index was never created; the loading flag below lets the
  // UI tell "still fetching" apart from "genuinely zero."
  const clientHistoryQuery = useMemoFirebase(() => {
    if (!firestore || !tenantId || !client?.id) return null;
    return query(collection(firestore, `tenants/${tenantId}/appointments`), where('clientId', '==', client.id), orderBy('startTime', 'desc'), limit(50));
  }, [firestore, tenantId, client?.id]);
  const { data: clientHistoryDocs } = useCollection<any>(clientHistoryQuery);

  const clientVisitsFromContext = useMemo(
    () => (allAppointments || []).filter((a: any) => a?.clientId === client?.id),
    [allAppointments, client?.id]
  );

  const allClientVisits = useMemo(() => {
    const merged = new Map<string, any>();
    clientVisitsFromContext.forEach((a: any) => { if (a?.id) merged.set(a.id, a); });
    (clientHistoryDocs || []).forEach((a: any) => { if (a?.id) merged.set(a.id, a); });
    return Array.from(merged.values()).sort(
      (a: any, b: any) => safeDate(b.startTime).getTime() - safeDate(a.startTime).getTime()
    );
  }, [clientVisitsFromContext, clientHistoryDocs]);

  // True only while the Firestore query is genuinely still in flight AND we
  // have nothing yet from either source — once the in-memory list supplies
  // anything, there's no reason to show a loading state at all.
  const isLoadingClientHistory = !!clientHistoryQuery && clientHistoryDocs === undefined && allClientVisits.length === 0;

  const recentVisits = useMemo(
    () => allClientVisits.filter((a: any) => a.id !== appointment?.id).slice(0, 5),
    [allClientVisits, appointment?.id]
  );

  // Consent forms
  const signedConsentsQuery = useMemoFirebase(() => {
    if (!firestore || !tenantId || !client?.id) return null;
    return collection(firestore, `tenants/${tenantId}/clients/${client.id}/signedConsents`);
  }, [firestore, tenantId, client?.id]);
  const { data: signedConsents } = useCollection<any>(signedConsentsQuery);

  const complianceInfo = useMemo(() => {
    if (!service || !consentForms) return { requiredForms: [], pendingForms: [], healthPendingForms: [], otherPendingForms: [], allCertified: true };
    // The service's forms plus any added to this visit (the same list the cards use: lib/visit-requests).
    const requiredIds = Array.from(new Set([...(service?.requiredFormIds || []), ...(((appointment as any)?.requiredFormIds || []) as string[])]));
    const requiredForms = (consentForms || []).filter(f => requiredIds.includes(f.id));
    const aptSignedIds = (appointment?.signedForms || []).map((f: any) => f.formId);
    // One rule for "still on file" (lib/forms): signed for this visit, or signed before in the wording the form has now
    // and within the business's time limit (a form signed at every visit always asks again). The client record's map
    // first, the signedConsents copy for anything it doesn't have.
    const rules = formRulesOf(selectedTenant);
    const waived = waivedOnVisit(appointment);
    const isFormSatisfied = (formId: string) => {
      if (aptSignedIds.includes(formId) || waived.has(formId)) return true;
      const sc = signedConsents?.find((x: any) => x.formId === formId);
      const entry = onFileEntry(client, formId) || (sc?.signedAt && !sc.revokedAt ? { signedAt: sc.signedAt, version: sc.version || null, guardian: !!sc.guardianName } : null);
      return formOnFileEnough(formStateOf((consentForms || []).find((f: any) => f.id === formId) || null, entry, rules, new Date(), { firstVisit: firstVisitOf(appointment, client) }));
    };
    const pendingForms = requiredForms.filter(rf => !isFormSatisfied(rf.id));
    const healthPendingForms = pendingForms.filter(f => isIntakeLike(f));   // an intake questionnaire, or any form with private answers
    const otherPendingForms = pendingForms.filter(f => !isIntakeLike(f));
    // v2 — every form in the tenant's library, tagged with whether it's
    // already satisfied for THIS appointment. Feeds the new "request
    // additional forms" picker so staff can request something beyond the
    // service's own defaults, and see at a glance which forms don't need
    // asking for again.
    const allFormsWithStatus = (consentForms || []).map(f => ({
      ...f,
      isSatisfied: isFormSatisfied(f.id),
    }));
    return { requiredForms, pendingForms, healthPendingForms, otherPendingForms, allCertified: pendingForms.length === 0, allFormsWithStatus };
  }, [service, consentForms, signedConsents, appointment?.signedForms, (appointment as any)?.requiredFormIds, (appointment as any)?.formsWaived, client, selectedTenant]);

  const { availableCredits, totalAvailable: totalStoreCreditAvailable } = useStoreCredit(client);
  const { hasDeposit: hasLiveDeposit, isLoadingDeposit: isLoadingLiveDeposit } = useDepositCredit(appointment?.clientId, client?.email, tenantId, true, appointment?.id);
  const cardSecured = !!(appointment?.cardOnFileSecured || hasRealCard(client));
  const depositOwedCents = safeNumber(appointment?.depositAmountCents);
  const depositUnpaid = depositOwedCents > 0 && appointment?.depositStatus !== 'paid' && !hasLiveDeposit && !isLoadingLiveDeposit;
  const depositActuallyMissing = !!appointment?.readinessFlags?.depositRequired && depositUnpaid;
  const canCollectDepositNow = !!appointment && appointment.status !== 'cancelled' && cardSecured && depositUnpaid;

  // ── Financial data (fixed: guard Invalid Date) ─────────────────────────────
  const financialData = useMemo(() => {
    if (!appointment || !service) return null;
    try {
      const isCompleted = appointment.status === 'completed';
      const addOns = (appointment.addOnIds || []).map((id: string) => (allServices || []).find((s) => s.id === id)).filter((s): s is Service => !!s);
      const allServicesInApt = [service, ...addOns];
      const assignedStaffMember = (staff || []).find((s) => s.id === appointment.staffId);
      const productCost = allServicesInApt.flatMap((s) => s?.products || []).reduce((acc: number, p: any) => {
        const product = (inventory || []).find((i) => i.id === p.id);
        if (!product) return acc;
        let costPerBaseUnit = 0;
        costPerBaseUnit = unitCost(product) ?? 0;
        return acc + costPerBaseUnit * (p.quantityUsed || 1);
      }, 0);

      // ← BUG FIX: guard Invalid Date before calling differenceInMinutes
      const start = safeDate(appointment.actualStartTime || appointment.startTime);
      const end = safeDate(appointment.actualEndTime || appointment.endTime);
      const actualDuration = appointment.actualEndTime && isValidDate(start) && isValidDate(end)
        ? differenceInMinutes(end, start)
        : allServicesInApt.reduce((acc, s) => acc + (s?.duration || 0), 0);

      const timeCost = ((actualDuration + (service?.padBefore || 0) + (service?.padAfter || 0)) / 60) * (tmhr || 0);
      const breakEven = timeCost + productCost;
      const baseRevenue = allServicesInApt.reduce((acc, s) => {
        const tierPrice = s.serviceTiers?.find((t: any) => t.tierId === assignedStaffMember?.pricingTierId)?.price;
        return acc + (tierPrice ?? s.price ?? 0);
      }, 0);
      const adjustmentCharge = safeNumber(appointment.checkoutState?.additionalCharge);
      const revenue = isCompleted
        ? (transactions || []).filter((t: any) => t.appointmentId === appointment.id && t.category === 'Service Revenue').reduce((acc: number, t: any) => acc + t.amount, 0)
        : baseRevenue;

      // Spend vs average comparison
      const clientAvgSpend = safeNumber(client?.averageSpend);
      const vsAverage = clientAvgSpend > 0 ? ((revenue - clientAvgSpend) / clientAvgSpend) * 100 : null;

      return { revenue, breakEven, profit: revenue - breakEven, adjustmentCharge, vsAverage, productCost, timeCost };
    } catch {
      return { revenue: 0, breakEven: 0, profit: 0, adjustmentCharge: 0, vsAverage: null, productCost: 0, timeCost: 0 };
    }
  }, [appointment, service, tmhr, inventory, transactions, allServices, staff, client]);

  // ── Derived flags used by the keyboard-shortcut effect below ───────────────
  // NOTE: these must be declared BEFORE the keyboard-shortcut useEffect (and
  // before the early-return guard), since that effect's dependency array
  // reads them on every render — including the very first one during SSR /
  // static generation. Declaring them further down with `const` caused a
  // ReferenceError ("Cannot access 'canStart' before initialization") because
  // `const` bindings are in the temporal dead zone until their own
  // declaration line runs, and that effect's deps array was evaluated before
  // this line was ever reached.
  const canStart = !!appointment && !['servicing', 'ready_for_checkout', 'completed', 'cancelled', 'no_show', 'declined', 'requested'].includes(appointment.status);
  const canFinish = !!appointment && appointment.status === 'servicing';
  const startDisabled = !!(complianceInfo.healthPendingForms.length > 0 || complianceInfo.otherPendingForms.length > 0 || depositActuallyMissing);

  // ── Live session timer ──────────────────────────────────────────────────────
  useEffect(() => {
    let timer: NodeJS.Timeout | undefined;
    if (appointment?.status === 'servicing' && startedAt(appointment)) {
      const update = () => { const c = visitClock(appointment, service, allServices || []); if (!c) return; setElapsedTime(c.label); setIsRunningOver(c.over); };
      update();
      timer = setInterval(update, 1000);
    }
    return () => { if (timer) clearInterval(timer); };
  }, [appointment, service, allServices]);

  // ── Keyboard shortcuts ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') onOpenChange(false);
      if (e.key === 'k' && canStart && !startDisabled) onStartService(appointment.id);
      if (e.key === 'f' && canFinish) onFinishService(appointment);
      if (e.key === 'p' && onPrintTicket) onPrintTicket(appointment);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, appointment, canStart, canFinish]);

  const handleAddAndConfigureConfirm = (selectedAddOns: Service[], configs: any) => {
    if (!firestore || !tenantId || !appointment?.id) return;
    const appointmentRef = doc(firestore, 'tenants', tenantId, 'appointments', appointment.id);
    const currentCheckoutState = appointment.checkoutState || {};
    const newStaffOverrides = { ...(currentCheckoutState.serviceStaffOverrides || {}) };
    const newConcurrentIds = [...(currentCheckoutState.concurrentServiceIds || [])];
    const existingAssignments: any[] = appointment.providerAssignments || [];
    const newAssignmentLogEntries: any[] = [];
    const now = new Date().toISOString();

    selectedAddOns.forEach((s) => {
      const config = configs[s.id];
      if (config) {
        const previousStaffId = newStaffOverrides[s.id];
        newStaffOverrides[s.id] = config.staffId;
        if (config.isConcurrent) newConcurrentIds.push(s.id);

        // Only log genuine cross-provider assignments that are new or
        // changed — this is the only place a booking-time staff handoff gets
        // a real timestamp, so the timeline can later reconstruct who
        // actually worked a multi-provider session and when, instead of
        // just reflecting current-state overrides.
        const isCrossProvider = !!config.staffId && config.staffId !== appointment.staffId;
        const alreadyLogged = existingAssignments.some(
          (a) => a.serviceId === s.id && a.staffId === config.staffId
        );
        if (isCrossProvider && config.staffId !== previousStaffId && !alreadyLogged) {
          newAssignmentLogEntries.push({
            serviceId: s.id,
            serviceName: s.name,
            staffId: config.staffId,
            isConcurrent: !!config.isConcurrent,
            assignedAt: now,
            assignedBy: currentUser?.uid || 'staff',
          });
        }
      }
    });

    updateDocumentNonBlocking(appointmentRef, {
      addOnIds: selectedAddOns.map(s => s.id),
      assignedStaffIds: [...new Set([appointment.staffId, ...Object.values(newStaffOverrides || {})].filter((x: any) => typeof x === 'string' && x))],
      checkoutState: {
        ...currentCheckoutState,
        serviceStaffOverrides: newStaffOverrides,
        concurrentServiceIds: Array.from(new Set(newConcurrentIds)),
      },
      ...(newAssignmentLogEntries.length > 0 && {
        providerAssignments: arrayUnion(...newAssignmentLogEntries),
      }),
    });
    setIsAddAndConfigureOpen(false);
  };

  const handleCopyLink = useCallback(() => {
    if (appointment?.checkInToken) {
      const link = `${window.location.origin}/check-in/${appointment.checkInToken}`;
      navigator.clipboard.writeText(link);
      toast({ title: 'Link Copied' });
    }
  }, [appointment?.checkInToken, toast]);

  // v15 — the old version wrote the canvas DATA URL (megabytes of base64)
  // straight into the Firestore doc — over the 1 MiB limit it silently
  // failed, and either way the ORIGINAL photo URL was destroyed. Now: the
  // marked-up image uploads through the same route After Photos already
  // use, the doc stores a normal URL, and the untouched original is kept
  // in inspirationPhotoOriginalUrl the first time a markup is saved.
  const handleMarkupSave = async (markedUpUrl: string) => {
    if (!firestore || !tenantId || !appointment?.id) throw new Error('Not ready');   // the markup screen stays open
    try {
      let finalUrl = markedUpUrl;
      if (markedUpUrl.startsWith('data:')) {
        const blob = await (await fetch(markedUpUrl)).blob();
        const formData = new FormData();
        formData.append('files', new File([blob], `markup-${appointment.id}-${Date.now()}.png`, { type: 'image/png' }));
        formData.append('tenantId', tenantId);
        formData.append('appointmentId', appointment.id);
        const tk = await getAuth().currentUser?.getIdToken().catch(() => '');
        const res = await fetch('/api/upload/appointment-photos', { method: 'POST', body: formData, headers: tk ? { Authorization: `Bearer ${tk}` } : {} });
        const out = await res.json().catch(() => null);
        if (!out?.urls?.[0]) throw new Error('Upload failed');
        finalUrl = out.urls[0];
      }
      updateDocumentNonBlocking(doc(firestore, 'tenants', tenantId, 'appointments', appointment.id), {
        inspirationPhotoUrl: finalUrl,
        ...(appointment.inspirationPhotoOriginalUrl ? {} : { inspirationPhotoOriginalUrl: appointment.inspirationPhotoUrl || null }),
      });
      toast({ title: 'Markup saved', description: 'The original photo is kept too.' });
    } catch (e) {
      // The markup screen stays open and says it didn't save, so nothing drawn is lost.
      throw e instanceof Error ? e : new Error('Upload failed');
    }
  };

  // v15 — email the (marked-up) photo to the client for their records.
  const [isSharingImage, setIsSharingImage] = useState(false);
  const handleShareImage = async () => {
    if (!tenantId || !appointment?.id || !appointment.inspirationPhotoUrl) return;
    setIsSharingImage(true);
    try {
      const res = await fetch('/api/notifications/share-image', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, appointmentId: appointment.id, imageUrl: appointment.inspirationPhotoUrl, clientEmail: client?.email || undefined }),
      });
      const out = await res.json().catch(() => null);
      if (out?.ok) toast({ title: 'Sent to client', description: `${client?.name || 'They'}\u2019ll have it in their inbox.` });
      else toast({ variant: 'destructive', title: 'Could not send', description: out?.reason || 'Check that the client has an email on file.' });
    } catch {
      toast({ variant: 'destructive', title: 'Could not send', description: 'Network error — try again.' });
    } finally { setIsSharingImage(false); }
  };

  const handleSendSMS = async (message: string) => {
    if (!client?.phone) { toast({ variant: 'destructive', title: 'No phone number on file' }); return; }
    setIsSendingSMS(true);
    try {
      await fetch('/api/notifications/send-sms', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: client.phone, message, tenantId }),
      });
      toast({ title: 'SMS sent', description: `Message sent to ${safeFormatPhone(client.phone)}` });
    } catch {
      toast({ variant: 'destructive', title: 'SMS failed' });
    } finally { setIsSendingSMS(false); }
  };

  // After-visit and day-of links from the "Send to client" sheet (api/visits/send-client), and "we're running late"
  // (the same notice as the planner's, to this provider's next clients).
  const sendKind = async (kind: 'aftercare' | 'review' | 'rebook' | 'visit_link') => {
    if (!tenantId || !appointment?.id) return;
    const out: any = await fetch('/api/visits/send-client', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, appointmentId: appointment.id, kind }) }).then((x) => x.json()).catch(() => ({ ok: false, reason: 'No connection. Try again.' }));
    const what = { aftercare: 'Aftercare', review: '“How was your visit?”', rebook: 'Booking link', visit_link: 'Visit link' }[kind];
    toast(out.ok ? { title: `${what} sent`, description: `${out.via === 'sms' ? 'Texted' : 'Emailed'} to ${client?.name || 'the client'}.` } : { variant: 'destructive', title: 'Not sent', description: out.reason || out.error || 'Try again.' });
  };
  // (Where messages open first, each client's message opens to change before it goes: board MS-01.)
  const [lateFirst, setLateFirst] = useState<LateAsk | null>(null);
  const lateToast = (r2: any, minutes: number) => { const n = Array.isArray(r2?.affected) ? r2.affected.filter((x: any) => x.told).length : 0;
    toast(r2?.ok ? { title: n ? `Told ${n} client${n === 1 ? '' : 's'} you’re running about ${minutes} minutes behind` : 'Nobody else needed to be told' } : { variant: 'destructive', title: r2?.error || 'Couldn’t send that' }); };
  const runningLate = async (minutes: number) => {
    if (!tenantId || !appointment?.staffId) return;
    if (lateOpensFirst(selectedTenant, role)) { setLateFirst({ staffId: appointment.staffId, minutes }); return; }
    const r2: any = await postProviderLate({ tenantId, staffId: appointment.staffId, minutes }).catch(() => null);
    lateToast(r2, minutes);
  };
  // Afterwards: their next booked visit, and when the service says to come back (return plan) as a suggestion.
  const nextVisitForClient = useMemo(() => { if (!appointment?.clientId) return null; const t0 = Date.parse(String(appointment.startTime || '')) || Date.now();
    return (allAppointments || []).filter((x: any) => x.clientId === appointment.clientId && x.id !== appointment.id && !['cancelled', 'declined', 'no_show', 'expired'].includes(String(x.status)) && (Date.parse(String(x.startTime || '')) || 0) > t0)
      .sort((a: any, b: any) => String(a.startTime).localeCompare(String(b.startTime)))[0] || null; }, [allAppointments, appointment?.clientId, appointment?.id, appointment?.startTime]);
  const suggestNextLabel = useMemo(() => { const w = Number((service as any)?.returnMinWeeks) || Number((service as any)?.rebookWeeks) || 0; const t0 = Date.parse(String(appointment?.startTime || '')); if (!w || !t0) return null;
    return new Date(t0 + w * 7 * 864e5).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }, [service, appointment?.startTime]);

  // Sent by the server, which builds the link from this visit and says what actually went out.
  const sendRequestLink = (body: any) => fetch('/api/notifications/send-completion-link', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenantId, appointmentId: appointment?.id, ...body }) }).then((x) => x.json()).catch(() => ({ ok: false, reason: 'No connection. The link is saved; copy it below to send it yourself.' }));
  const handleSendRequirements = async (preset?: { currentPhoto?: boolean; inspo?: boolean }) => {
    if (!firestore || !tenantId || !appointment?.id || !service) return;
    if (!client?.email && !client?.phone) { toast({ variant: 'destructive', title: 'Phone or email needed', description: 'Add a phone number or email to this client first.' }); return; }
    if (!appointment.checkInToken) { toast({ variant: 'destructive', title: 'Missing check-in token', description: 'This appointment has no check-in link to attach requirements to.' }); return; }
    setReqSending(true);
    try {
      // v2 — FIX: reuse the appointment's existing checkInToken instead of
      // minting a new, independent nanoid. Previously this created a SECOND
      // token/link for the same appointment, pointing at the old separate
      // /complete/{tenantId}/{token} page — the exact bug already fixed in
      // QuickBookForm. Now it's the same token, same /check-in/ link, for
      // the whole lifecycle of the appointment.
      const token = appointment.checkInToken;
      const price = service?.serviceTiers?.find((t: any) => t.tierId === (staff || []).find((s: any) => s.id === appointment.staffId)?.pricingTierId)?.price ?? service?.price ?? 0;
      // What the booking itself asked for, by the business's rules for this client (no deposit for a returning client or
      // one on your no-deposit list, none when they leave a card): never worked out again from the service alone. Only a
      // visit with no amount kept at all falls back to the service's deposit.
      const depositCents = appointment.depositStatus === 'paid'
        ? 0 // v15 — already paid: the guest link must never re-request it
        : appointment.depositAmountCents != null ? Math.max(0, Math.round(Number(appointment.depositAmountCents) || 0))
          : (() => { try { return computeDepositCents({ service, price, depositsLive: selectedTenant?.depositsLive === true }); } catch { return 0; } })();
      // v2 — service defaults + whatever staff picked ad-hoc for this visit,
      // deduplicated. Ad-hoc picks are NOT limited to what the service
      // mandates — this is what lets staff request a one-off consultation
      // form or a form the service itself never lists.
      // v3 — FIX: previously this always included every one of the
      // service's default requiredFormIds, regardless of whether the
      // client had already satisfied them. That meant "request from
      // client" could bundle in forms already on file just because the
      // service happens to list them, which isn't "only what was
      // requested." Now only service defaults that are ACTUALLY still
      // pending (per complianceInfo, which already respects the
      // requiresEveryAppointment override) get included automatically.
      // Ad-hoc picks from the new picker below are still always included
      // regardless of satisfaction status — staff explicitly chose to ask
      // for those again, which is a deliberate override, not a default.
      const pendingDefaultFormIds = (complianceInfo.pendingForms || []).map((f: any) => f.id);
      const requiredFormIds = Array.from(new Set([...pendingDefaultFormIds, ...selectedExtraFormIds]));
      const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
      const fileRequirements: any[] = [];
      if (preset?.currentPhoto) fileRequirements.push({ id: 'current_photo', type: 'file_upload', label: 'A photo of how things look now', required: true, prompt: 'Add a photo of how things look now', minCount: 1, maxCount: 4, acceptedTypes: ['image/*'] });
      if (requestPhotos || preset?.inspo) {
        fileRequirements.push({ id: 'inspo', type: 'file_upload', label: 'Inspiration photos', required: true, prompt: 'Share your inspiration photos', minCount: 1, maxCount: 5, acceptedTypes: ['image/*'] });
      }
      // v4 — Photo ID preset. persistToProfile: true so this saves onto the
      // client's permanent record and doesn't get re-requested next visit —
      // unlike inspiration photos, which are genuinely appointment-specific.
      if (requestPhotoId) {
        fileRequirements.push({ id: 'photo_id', type: 'file_upload', label: 'Photo ID', required: true, prompt: 'Please upload a photo of your ID', minCount: 1, maxCount: 2, acceptedTypes: ['image/*'], persistToProfile: true });
      }
      if (customFileLabel.trim()) {
        fileRequirements.push({ id: `custom_${nanoid()}`, type: 'file_upload', label: customFileLabel.trim(), required: true, prompt: customFileLabel.trim(), minCount: 1, maxCount: 5, acceptedTypes: ['image/*', 'application/pdf'], persistToProfile: persistCustomFile });
      }
      // v4 — treat an on-file card that's already expired the same as no
      // card at all: skipCardStep should be false so the client is routed
      // through Stripe to add a fresh one, rather than silently treating
      // the appointment as "card already secured" with a card that can no
      // longer actually be charged.
      const cardExp = client?.cardOnFile?.expMonth && client?.cardOnFile?.expYear
        ? new Date(Number(client.cardOnFile.expYear), Number(client.cardOnFile.expMonth), 0)
        : null;
      const cardIsExpired = !!cardExp && cardExp < new Date();
      const hasUsableCard = !!(client?.cardOnFile?.paymentMethodId || hasRealCard(client)) && !cardIsExpired;
      const batch = writeBatch(firestore);
      // merge: true — an appointment may already have a bookingCompletions
      // doc from booking time (e.g. deposit still pending); this must add
      // to it, not silently overwrite whatever's already in progress there.
      // v5 — FIX: this write was the one place in the whole file that
      // wasn't wrapped in sanitizeForFirestore. requestMarketingConsent,
      // requestEmergencyContact, and acknowledgments all fall back to a
      // literal `undefined` when their toggle is off — and Firestore's
      // set()/update() reject undefined outright (unlike null, which is
      // fine), throwing "Function WriteBatch.set() called with invalid
      // data. Unsupported field value: undefined" the moment any one of
      // those three toggles was left off. sanitizeForFirestore strips
      // undefined keys before the write reaches Firestore, exactly like
      // every other batch.set/update in this file already does.
      batch.set(doc(firestore, `tenants/${tenantId}/bookingCompletions`, token), sanitizeForFirestore({
        token, tenantId, appointmentId: appointment.id, clientId: client.id, clientName: client.name,
        clientEmail: String(client?.email || '').toLowerCase().trim(), serviceId: service?.id || appointment.serviceId || '', serviceName: service?.name || appointment.serviceName || 'Service',
        depositAmountCents: depositCents, requiredConsentFormIds: requiredFormIds,
        skipCardStep: hasUsableCard,
        cardAlreadyOnFile: hasUsableCard,
        fileRequirements,
        // v4 — the three new non-form, non-file request types
        requestMarketingConsent: requestMarketingConsent || undefined,
        requestEmergencyContact: requestEmergencyContact || undefined,
        acknowledgments: requestAcknowledgment && acknowledgmentText.trim()
          ? [{ id: `ack_${nanoid()}`, text: acknowledgmentText.trim() }]
          : undefined,
        status: 'pending', createdAt: new Date().toISOString(), expiresAt,
      }), { merge: true });
      batch.update(doc(firestore, `tenants/${tenantId}/appointments`, appointment.id), { completionStatus: 'pending', depositAmountCents: depositCents, lastRequirementsRequestedAt: new Date().toISOString() });
      const auditRef = doc(collection(firestore, `tenants/${tenantId}/completionRequests`));
      batch.set(auditRef, {
        id: auditRef.id, tenantId, appointmentId: appointment.id, clientId: client.id, clientName: client.name, token,
        requested: {
          deposit: depositCents > 0, card: !hasUsableCard, consentForms: requiredFormIds.length,
          extraFormIds: selectedExtraFormIds, photos: requestPhotos, photoId: requestPhotoId,
          customFile: customFileLabel.trim() || null, marketingConsent: requestMarketingConsent,
          emergencyContact: requestEmergencyContact, acknowledgment: requestAcknowledgment ? acknowledgmentText.trim() : null,
        },
        depositAmountCents: depositCents, channel: 'link', status: 'sent',
        source: 'appointment_details', requestedBy: currentUser?.uid || null,
        requestedAt: new Date().toISOString(), expiresAt,
      });
      await batch.commit();
      const link = `${window.location.origin}/check-in/${token}`;
      setReqLink(link);
      // Sent by the server, which builds the link from this visit and says what actually went out.
      const items = [...(requiredFormIds.length ? ['forms'] : []), ...(preset?.currentPhoto ? ['photo_current'] : []), ...(requestPhotos || preset?.inspo ? ['inspo'] : []), ...(requestPhotoId ? ['photo_id'] : []), ...(customFileLabel.trim() ? ['file'] : []), ...(depositCents > 0 ? ['deposit'] : []), ...(!hasUsableCard ? ['card'] : []), ...(requestEmergencyContact ? ['emergency'] : [])];
      if (opensFirstFor(selectedTenant, role, currentUser?.uid)) { setReqFirst({ items }); return; }
      const out = await sendRequestLink({ items, reason: 'requirements', hand: true });
      if (out.ok) toast({ title: 'Sent', description: `${out.smsSent ? 'Texted' : 'Emailed'} to ${client.name || 'the client'}.` });
      else toast({ variant: 'destructive', title: 'Not sent', description: `${out.reason || 'It could not be sent.'} The link is ready below to copy.` });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not send', description: e?.message || 'Unknown error' });
    } finally { setReqSending(false); }
  };

  const handleCollectDepositNow = async () => {
    if (!firestore || !tenantId || !appointment?.id || !client?.id || !service) return;
    // ── v15: DOUBLE-CHARGE GUARDS. The button hides when paid, but a stale
    // render, second device, or second tab could still fire this — so the
    // handler itself refuses to charge twice (and the server checks again).
    if (appointment.depositStatus === 'paid' || appointment.depositTransactionId) {
      toast({ title: 'Deposit already collected', description: 'This appointment\u2019s deposit is already paid — nothing was charged.' });
      return;
    }
    const existingDepositTxn = (transactions || []).find((t: any) =>
      t.appointmentId === appointment.id && (t.kind === 'deposit' || t.category === 'Retainers' || /deposit|retainer/i.test(String(t.description || ''))));
    if (existingDepositTxn) {
      // Money already moved — repair the status flag instead of charging again.
      updateDocumentNonBlocking(doc(firestore, 'tenants', tenantId, 'appointments', appointment.id), {
        depositStatus: 'paid', depositPaidAt: new Date().toISOString(), depositTransactionId: existingDepositTxn.id || null,
      });
      toast({ title: 'Deposit already collected', description: 'Found the earlier payment in the ledger — status fixed, nothing was charged.' });
      return;
    }
    if (!(depositOwedCents > 0)) { toast({ variant: 'destructive', title: 'No deposit amount set' }); return; }
    setIsCollectingDeposit(true);
    try {
      // The server charges the saved card and records the deposit, once: the visit is marked paid and the deposit's
      // credit is added there (api/appointments/desk-deposit, lib/deposit-record), never from this screen.
      const res = await fetch('/api/appointments/desk-deposit', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) },
        body: JSON.stringify({ tenantId, appointmentId: appointment.id, action: 'charge' }),
      });
      const out = await res.json().catch(() => null);
      if (!out?.ok) {
        if (out?.code === 'authentication_required') toast({ variant: 'destructive', title: 'Card needs verification', description: 'Their bank wants them to approve this charge. Send them the pay link instead.' });
        else toast({ variant: 'destructive', title: 'Could not collect deposit', description: out?.error || 'The card didn’t go through.' });
        return;
      }
      if (out.already) { toast({ title: 'Deposit already collected', description: 'This appointment’s deposit is already paid — nothing more was charged.' }); return; }
      const charged = safeNumber(out.chargedCents) || safeNumber(out.depositCents) || depositOwedCents;
      const deposit = safeNumber(out.depositCents) || depositOwedCents;
      toast({ title: 'Deposit collected', description: charged > deposit
        ? `$${(charged / 100).toFixed(2)} charged to the card on file: the $${(deposit / 100).toFixed(2)} deposit and the balance they owed.`
        : `$${(deposit / 100).toFixed(2)} charged to the card on file.` });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not collect deposit', description: e?.message || 'Unknown error' });
    } finally { setIsCollectingDeposit(false); }
  };

  const handleProcessPendingRefund = async () => {
    if (!latestDepositDecision || !tenantId || !firestore) return;
    setIsProcessingRefund(true);
    try {
      const res = await fetch('/api/stripe/deposit-refund', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, creditId: latestDepositDecision.creditId }) });
      const out = await res.json().catch(() => null);
      if (!res.ok || !out?.ok) { toast({ variant: 'destructive', title: 'Refund failed', description: out?.error || 'Could not refund the deposit.' }); return; }
      const batch = writeBatch(firestore);
      batch.update(doc(firestore, 'tenants', tenantId, 'appointments', appointment.id), { depositDisposition: 'refunded', depositRefunded: true, depositRefundedAt: new Date().toISOString(), depositRefundedAmountCents: Math.round(safeNumber(latestDepositDecision.amountDollars) * 100) });
      batch.update(doc(firestore, `tenants/${tenantId}/depositDecisions`, latestDepositDecision.id), { outcome: 'refunded', resolvedAt: new Date().toISOString(), resolvedBy: currentUser?.uid || 'staff' });
      await batch.commit();
      toast({ title: 'Deposit refunded', description: `$${safeNumber(latestDepositDecision.amountDollars).toFixed(2)} returned to ${client?.name || 'the client'}.` });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Refund failed', description: e?.message || 'Unknown error' });
    } finally { setIsProcessingRefund(false); }
  };

  const handleKeepAsCredit = async () => {
    if (!latestDepositDecision || !tenantId || !firestore) return;
    setIsProcessingRefund(true);
    try {
      await updateDocumentNonBlocking(doc(firestore, `tenants/${tenantId}/depositDecisions`, latestDepositDecision.id), { outcome: 'kept_as_credit', resolvedAt: new Date().toISOString(), resolvedBy: currentUser?.uid || 'staff' });
      toast({ title: 'Kept as store credit' });
    } finally { setIsProcessingRefund(false); }
  };

  const handleEscalate = async () => {
    if (!firestore || !tenantId || !appointment?.id) return;
    setIsEscalating(true);
    const batch = writeBatch(firestore);
    const adminsAndOwners = (staff || []).filter(s => s.role === 'admin' || s.role === 'owner');
    const now = new Date().toISOString();
    const appointmentRef = doc(firestore, `tenants/${tenantId}/appointments`, appointment.id);
    batch.update(appointmentRef, { isEscalated: true });
    if (appointment.isWalkIn) {
      const walkInRef = doc(firestore, `tenants/${tenantId}/walkIns`, String(appointment.id).replace('apt-walkin-', ''));
      batch.update(walkInRef, { isEscalated: true });
    }
    adminsAndOwners.forEach(admin => {
      const notifRef = doc(collection(firestore, `tenants/${tenantId}/notifications`));
      batch.set(notifRef, { id: notifRef.id, userId: admin.id, type: 'escalation', message: `URGENT ESCALATION: Service Issue for ${client?.name || 'Guest'} at ${safeTicketId(appointment.id)}`, link: `/pos?checkout_id=${appointment.id}`, createdAt: now, read: false });
    });
    try { await batch.commit(); toast({ title: 'Manager Notified', description: 'Escalation sequence initiated.' }); }
    catch { toast({ variant: 'destructive', title: 'Escalation Failed' }); }
    finally { setIsEscalating(false); }
  };

  const handleResolveEscalation = async () => {
    if (!firestore || !tenantId || !appointment?.id) return;
    setIsResolving(true);
    const batch = writeBatch(firestore);
    const now = new Date().toISOString();
    batch.update(doc(firestore, `tenants/${tenantId}/appointments`, appointment.id), { isEscalated: false, resolutionNotes: resolutionNote, resolvedAt: now, resolvedBy: currentUser?.uid });
    if (appointment.isWalkIn) {
      batch.update(doc(firestore, `tenants/${tenantId}/walkIns`, String(appointment.id).replace('apt-walkin-', '')), { isEscalated: false });
    }
    try { await batch.commit(); toast({ title: 'Escalation Resolved' }); setResolutionNote(''); }
    catch { toast({ variant: 'destructive', title: 'Resolution Failed' }); }
    finally { setIsResolving(false); }
  };

  // Opened from a suggestion on Today (lib/suggestions, /planner?visit=…&quick=…): the message it suggested opens first,
  // once, where this person may send it and the visit can still use it.
  const quickOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !openQuick || !appointment?.id || quickOpened.current === `${appointment.id}|${openQuick}`) return;
    quickOpened.current = `${appointment.id}|${openQuick}`;
    const tz = tenantTimeZone(selectedTenant); const now = Date.now();
    const mayMove = can('bookings.manage') || (!!appointment.staffId && appointment.staffId === myStaffId && can('bookings.own'));
    if (openQuick === 'earlier') { if (can('messages.timing') && mayMove && earlierRoom(appointment, selectedTenant, now, tz)) setEarlyOpen(true); return; }
    if ((openQuick === 'where_are_you' || openQuick === 'at_risk' || openQuick === 'wait_outside' || openQuick === 'ready_for_you') && can('messages.timing') && (openQuick === 'ready_for_you' || appointment.checkInToken)
      && !quickBlocked(openQuick, appointment, now, tz, { graceMinutes: Number(resolvePolicy(selectedTenant).late.graceMinutes.value) || 0 })) setQuickMsg(openQuick);
  }, [open, openQuick, appointment?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── All hooks done — safe to early-return ──────────────────────────────────
  if (!mounted || !open) return null;
  if (!appointment || !client || !service) return asPage ? (
    <div className="flex min-h-0 flex-1 flex-col" style={{ background: 'var(--paper)' }}>
      <div className="px-2" style={{ paddingTop: 'max(8px, env(safe-area-inset-top))' }}><button type="button" onClick={() => onOpenChange(false)} className="flex h-11 items-center gap-1 rounded-full px-3 text-[15px] font-semibold"><ChevronLeft className="h-5 w-5" aria-hidden="true" />Planner</button></div>
      <p className="px-5 pt-6 text-[15px]" style={{ color: 'var(--muted)' }}>This visit is still loading, or its client or service is no longer on file.</p>
    </div>) : null;

  const isOwnerOrAdminUser = can('money.view');
  const ticketId = safeTicketId(appointment.id);
  const mainStaffId = appointment.checkoutState?.serviceStaffOverrides?.[service.id] || appointment.staffId;
  const mainStaffMember = (staff || []).find((s: Staff) => s.id === mainStaffId);
  const reqFiles = appointment.requirementFiles || [];
  const isCancelled = appointment.status === 'cancelled';
  const isCompleted = appointment.status === 'completed';
  // By role, as the owner set each one (Settings, Roles; lib/permissions): moving and canceling any visit, or only their
  // own; and which messages they may send: timing ones, links (what's still needed, photos, visit links), their own words.
  // The quick tiles, More and the menu all follow it, and the server checks the same when it moves a visit or sends.
  const ownVisit = !!appointment.staffId && appointment.staffId === myStaffId;
  const mayManage = can('bookings.manage') || (ownVisit && can('bookings.own'));
  const mayMessage = can('messages.links'); const mayTiming = can('messages.timing'); const mayWrite = can('messages.written');
  const maySayLate = mayTiming && opsCan(role, opsLevelOf(selectedTenant), ownVisit, 'provider_late');   // running late, from anywhere on the visit
  const outstandingBalance = safeNumber(client.outstandingBalance);
  const adjustmentCharge = financialData?.adjustmentCharge ?? 0;

  const SourceIcon = appointment.source === 'online' ? Globe : appointment.isWalkIn || appointment.source === 'walk-in' ? MapPin : Edit;
  const sourceLabel = appointment.source === 'online' ? 'Online' : appointment.isWalkIn || appointment.source === 'walk-in' ? 'Walk-in' : 'Manual';

  const statusLabel: Record<string, string> = {
    confirmed: 'Confirmed', deposit_pending: 'Waiting for the deposit', ready_for_checkout: 'Ready to pay',
    servicing: 'In progress', completed: 'Completed', cancelled: 'Cancelled',
  };

  // Preferred staff detection — guarded against the loading state so a slow
  // (or previously broken) history fetch can't render a false "first time"
  // claim for a client who's actually been in many times before.
  const staffFreq: Record<string, number> = {};
  allClientVisits.forEach((a: any) => { if (a.staffId) staffFreq[a.staffId] = (staffFreq[a.staffId] || 0) + 1; });
  const preferredStaffId = Object.entries(staffFreq).sort((a, b) => b[1] - a[1])[0]?.[0];
  const isPreferredStaff = preferredStaffId === mainStaffId && allClientVisits.length > 1;
  const isFirstTimeWithStaff = !isLoadingClientHistory && allClientVisits.filter((a: any) => a.staffId === mainStaffId).length === 0;

  // ── Identity header ────────────────────────────────────────────────────────
  const IdentityHeader = (
    <div className="flex items-center gap-3 min-w-0">
      <Link href={`/clients/${client.id}`} className="shrink-0 transition-opacity hover:opacity-80">
        <Avatar className="w-11 h-11 border border-background shadow-lg rounded-2xl shrink-0">
          <AvatarImage src={client.avatarUrl} className="object-cover" />
          <AvatarFallback className="text-sm font-semibold bg-primary/10 text-primary">
            {(client?.name || 'G').substring(0, 2).toUpperCase()}
          </AvatarFallback>
        </Avatar>
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Link href={`/clients/${client.id}`} className="hover:underline">
            <h2 className="truncate text-[22px] font-light leading-tight" style={{ color: 'var(--ink)' }}>{client.name}</h2>
            {elapsedLabel(appointment) && <span className="ml-auto shrink-0 text-[22px] font-light tabular-nums" style={{ color: stateOf(appointment, service).over ? 'var(--warn, #b45309)' : 'var(--ink)' }} aria-label="Time so far">{elapsedLabel(appointment)}</span>}
          </Link>
          {client.activeMembershipId && <Badge className="h-[16px] px-1.5 rounded-full font-semibold text-[12px] bg-indigo-600 text-white border-none shrink-0"><Award className="w-2 h-2 mr-0.5" />Member</Badge>}
          {client.status === 'banned' && <Badge className="h-[16px] px-1.5 rounded-full font-semibold text-[12px] bg-foreground text-background border-none shrink-0"><Ban className="w-2 h-2 mr-0.5" />Banned</Badge>}
          {client.hasOpenDispute && <Badge className="h-[16px] px-1.5 rounded-full font-semibold text-[12px] bg-purple-600 text-white border-none shrink-0"><AlertTriangle className="w-2 h-2 mr-0.5" />Dispute</Badge>}
          <StoreCreditBadge credits={Array.isArray(availableCredits) ? availableCredits : []} totalAvailable={totalStoreCreditAvailable} />
        </div>
        {(() => { const prov = (staff || []).find((x: any) => x.id === appointment.staffId); const st = stateOf(appointment, service);
          const visits = (allAppointments || []).filter((x: any) => x.clientId === appointment.clientId && x.status === 'completed' && x.id !== appointment.id).length;
          let when = ''; try { const s0 = new Date(appointment.startTime?.toDate ? appointment.startTime.toDate() : appointment.startTime); const e0 = new Date(appointment.endTime?.toDate ? appointment.endTime.toDate() : appointment.endTime);
            when = `${format(s0, (s0.getHours() < 12) === (e0.getHours() < 12) ? 'EEE, MMM d, h:mm' : 'EEE, MMM d, h:mm a')} to ${format(e0, 'h:mm a')}`; } catch { /* fine */ }
          const chip = (t: string, c?: string) => <span key={t} className="rounded-full px-2.5 py-0.5 text-[12px] font-semibold" style={c ? { background: `color-mix(in srgb, ${c} 12%, transparent)`, color: c } : { background: 'var(--soft)', color: 'var(--ink)' }}>{t}</span>;
          return (<>
            <p className="mt-1 truncate text-[13px]" style={{ color: 'var(--muted)' }}>{service?.name || appointment.serviceName || 'Service'}{when ? `, ${when}` : ''}{prov ? `, with ${prov.name}` : ''}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">{chip(st.word, st.color)}{visits === 0 ? chip('First visit', 'var(--accent)') : chip(`${visits} visit${visits === 1 ? '' : 's'} before`)}{Array.isArray(appointment.addOnIds) && appointment.addOnIds.length > 0 && chip(`+${appointment.addOnIds.length} add-on${appointment.addOnIds.length === 1 ? '' : 's'}`)}</div>
          </>); })()}
        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
          {client.phone && (
            <span className="flex items-center gap-1 shrink-0">
              <a href={`tel:${client.phone}`} className="text-[12px] font-bold text-primary flex items-center gap-1 hover:underline">
                <Phone className="w-2.5 h-2.5" /> {safeFormatPhone(client.phone)}
              </a>
              <a href={`sms:${client.phone}`} title="Text" className="text-primary/40 hover:text-primary transition-colors"><MessageSquare className="w-3 h-3" /></a>
            </span>
          )}
          {!client.phone && (client as any).phoneHint && <span className="text-[12px] font-bold flex items-center gap-1 shrink-0" style={{ color: 'var(--muted)' }} title="Contact details are private to the business"><Phone className="w-2.5 h-2.5" /> {(client as any).phoneHint}</span>}
          {!client.email && (client as any).emailHint && <span className="text-[12px] font-bold truncate flex items-center gap-1 min-w-0 max-w-[160px]" style={{ color: 'var(--muted)' }} title="Contact details are private to the business"><Mail className="w-2.5 h-2.5 shrink-0" /><span className="truncate">{(client as any).emailHint}</span></span>}
          {client.email && (
            <a href={`mailto:${client.email}`} className="text-[12px] font-bold text-primary truncate flex items-center gap-1 hover:underline min-w-0 max-w-[140px]">
              <Mail className="w-2.5 h-2.5 shrink-0" /><span className="truncate">{client.email}</span>
            </a>
          )}
          <button
            onClick={() => copyTicket(appointment.id)}
            className="flex items-center gap-1 text-[13.5px] font-semibold text-muted-foreground opacity-50 hover:opacity-80 transition-opacity shrink-0"
            title="Copy ticket ID"
          >
            {ticketCopied ? <Check className="w-2.5 h-2.5 text-green-600" /> : <Hash className="w-2.5 h-2.5" />}
            {ticketId}
          </button>
        </div>
      </div>
      <Badge variant="outline" className={cn(
        'h-6 px-2 rounded-full font-semibold text-[12px]  border shrink-0',
        isCancelled ? 'border-destructive/30 text-destructive bg-destructive/5'
        : isCompleted ? 'border-green-300 text-green-700 bg-green-50'
        : canFinish ? 'border-primary/30 text-primary bg-primary/5'
        : 'border-muted text-muted-foreground'
      )}>
        {statusLabel[appointment.status] || appointment.status}
      </Badge>
    </div>
  );

  // ── On a phone, the visit at a glance (canvas PL-04): what, how much, the deposit, the ticket ──────────────
  const summaryRows: [string, string, string?][] = (() => {
    const out: [string, string, string?][] = [];
    const addOns = Array.isArray(appointment?.addOnIds) ? appointment.addOnIds.length : 0;
    out.push(['Service', `${service?.name || appointment?.serviceName || 'Service'}${addOns ? `, and ${addOns} add-on${addOns === 1 ? '' : 's'}` : ''}`]);
    const amount = Number(financialData?.revenue) || 0;
    // A canceled or declined visit has no price to show; "not paid yet" only matters while the visit is still to come or under way.
    const off = isCancelled || appointment?.status === 'declined';
    const over = isCompleted || ['no_show', 'checked_out', 'paid'].includes(String(appointment?.status));
    if (amount > 0 && !off) out.push([isCompleted ? 'Paid' : 'Price', `$${amount.toFixed(2).replace(/\.00$/, '')}`]);
    if (depositOwedCents > 0 && !off) {
      const dep = `$${(depositOwedCents / 100).toFixed(2).replace(/\.00$/, '')}`;
      if (hasLiveDeposit || appointment?.depositStatus === 'paid') out.push(['Deposit', `${dep} paid`, 'var(--ok-ink)']);
      else if (depositUnpaid && !over) out.push(['Deposit', `${dep}, not paid yet`, 'var(--warn-ink)']);
    }
    out.push(['Ticket', String(ticketId)]);
    return out;
  })();
  const SummaryCard = (
    <div className="overflow-hidden rounded-[20px]" style={{ border: '1px solid var(--line)', background: 'var(--card)' }} aria-label="This visit">
      {summaryRows.map(([k, v, tone], i) => <div key={k} className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2.5 text-[14.5px]" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
        <span className="shrink-0" style={{ color: 'var(--muted)' }}>{k}</span><span className="min-w-0 text-right font-semibold" style={tone ? { color: tone } : undefined}>{v}</span></div>)}
    </div>);

  // ── Sheet body ─────────────────────────────────────────────────────────────
  const SheetBody = (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="space-y-5 p-4 md:p-6 pb-6">
        <div hidden={visitTab !== 'now'} className="space-y-5">
        {asPage && SummaryCard}
        {klairSettings(selectedTenant).on && !['cancelled', 'declined'].includes(String(appointment?.status || '')) && (
          <button type="button" onClick={() => { onOpenChange(false); openKlair({ appointmentId: appointment.id, clientName: client?.name || appointment.clientName || 'this client' }); }}
            className="flex h-12 w-full items-center gap-3 rounded-2xl px-4 text-left text-[14.5px]" style={{ background: '#000', color: '#e6e7ea' }}>
            <span aria-hidden className="inline-flex items-center gap-[3px]">{[8, 14, 20, 12, 6].map((h, i) => <i key={i} style={{ display: 'block', width: 3, height: h, borderRadius: 2, background: '#7fd1a5' }} />)}</span>
            Ask {klairSettings(selectedTenant).name} about {String(client?.name || appointment?.clientName || 'this visit').split(' ')[0]}
          </button>)}
        <LateBanner appointment={appointment} tenantId={tenantId} othersTake={lateOthers} onCancel={onCancel && mayManage ? (id: string, w: boolean) => { onOpenChange(false); onCancel(id, w); } : undefined} />
        {(() => {
          // Quick actions (board QA-01): what this visit can use now, by its status and how the business works.
          const st = String(appointment?.status || ''); const first = String(client?.name || appointment?.clientName || 'them').split(' ')[0];
          const live = !['cancelled', 'declined', 'no_show', 'completed', 'checked_out', 'paid', 'ready_for_checkout'].includes(st);
          const reach = !!(client?.email || client?.phone) && !!appointment?.checkInToken && !!service;
          // What's still needed only when something this send asks for is (forms, a deposit, a card or a photo, from the send
          // sheet's own list), so nothing is marked as owed that isn't. Confirming is their visit link, under Send something.
          const missing = reach ? readinessOf(appointment, service, client, selectedTenant, consentForms || []).missing : [];
          const owed = missing.some((x) => ['forms', 'deposit', 'card', 'photo_current'].includes(x));
          // Running late: the provider, or a manager, and for today's visits, as the running-late send allows.
          const startMs = Date.parse(String(appointment?.startTime || '')); const today = Number.isFinite(startMs) && new Date(startMs).toDateString() === new Date().toDateString() && startMs >= Date.now() - 4 * 3600000;
          const mayLate = today && mayTiming && opsCan(role, opsLevelOf(selectedTenant), ownVisit, 'provider_late');
          // Where are you? / Ready for you / a message they write (lib/quick-message): by what's happening with the visit now.
          const contact = !!(client?.email || client?.phone || appointment?.clientEmail || appointment?.clientPhone); const tz = tenantTimeZone(selectedTenant);
          const graceMinutes = Number(resolvePolicy(selectedTenant).late.graceMinutes.value) || 0;
          const mayQuick = (k: QuickMessageKind) => (k === 'custom' ? mayWrite : mayTiming) && contact && !quickBlocked(k, appointment, Date.now(), tz, { graceMinutes }) && (!['where_are_you', 'at_risk', 'wait_outside', 'full_visit'].includes(k) || !!appointment?.checkInToken)
            && (k !== 'wait_outside' || seatsOf(selectedTenant) != null);   // (asking to wait outside comes with the waiting area's seats, Settings, Guest comforts)
          // A payment link after the visit (lib/visit-pay-link): paid and waiting to be saved, open (send it again or call it
          // off), or one to send from checkout for a visit waiting to be paid, where the client can be reached by message.
          const L = appointment?.payLink || null; const aid = encodeURIComponent(String(appointment?.id || ''));
          const linkOpen = !!L && !L.paidAt && !L.closedAt && Date.parse(String(L.until || '')) > Date.now();
          const linkPaid = !!L?.paidAt && !L?.closedAt && st === 'ready_for_checkout';
          const linkSendable = st === 'ready_for_checkout' && can('checkout.take') && can('messages.money') && contact && !!appointment?.checkInToken && !appointment?.linkRevokedAt
            && !appointment?.isRenterBooking && !appointment?.renterProviderId && !!(selectedTenant as any)?.stripeAccountId && (selectedTenant as any)?.clientScreen?.payOnVisitLink !== false;
          const tiles: QuickTile[] = [
            ...(linkPaid && can('checkout.take') ? [{ key: 'paylink', label: 'Save the paid sale', icon: CreditCard, kind: 'money' as const, href: `/pos?checkout_id=${aid}` }]
              : linkOpen && (can('checkout.take') || can('messages.money')) ? [{ key: 'paylink', label: 'Payment link sent', icon: CreditCard, kind: 'money' as const, onClick: () => setPayLinkShown(true) }]
              : linkSendable ? [{ key: 'paylink', label: 'Send a payment link', icon: CreditCard, kind: 'money' as const, href: `/pos?checkout_id=${aid}&later=1` }] : []),
            ...(live && appointment?.staffId && mayLate ? [{ key: 'late', label: 'We’re running late', icon: Clock, kind: 'time' as const, onClick: () => setQuickLate((v) => !v) }] : []),
            ...(mayQuick('where_are_you') ? [{ key: 'where', label: 'Where are you?', icon: MapPin, kind: 'time' as const, onClick: () => setQuickMsg('where_are_you') }] : []),
            ...(mayQuick('at_risk') ? [{ key: 'risk', label: 'Their visit is at risk', icon: Hourglass, kind: 'time' as const, onClick: () => setQuickMsg('at_risk') }] : []),
            // Their full visit runs only into the provider's own time (cleanup, a break, the end of their day): only that
            // provider can choose to make room (lib/quick-send-server).
            ...(ownVisit && mayQuick('full_visit') ? [{ key: 'full', label: 'Fit them in anyway', icon: HeartHandshake, kind: 'time' as const, onClick: () => setQuickMsg('full_visit') }] : []),
            ...(live && mayManage ? [{ key: 'move', label: 'Move to another time', icon: CalendarClock, kind: 'time' as const, onClick: () => (asPage ? setMoveOpen(true) : setIsRescheduleOpen(true)) }] : []),
            // Come earlier (api/visits/come-earlier): an earlier time today with their own provider, held until they say yes.
            ...(live && mayManage && mayTiming && contact && earlierRoom(appointment, selectedTenant, Date.now(), tz) ? [{ key: 'earlier', label: 'Come earlier', icon: Rewind, kind: 'time' as const, onClick: () => setEarlyOpen(true) }] : []),
            ...(st === 'servicing' && othersTake ? [{ key: 'handoff', label: 'Hand off to someone else', icon: Users, kind: 'time' as const, onClick: () => setIsHandoffOpen(true) }] : []),
            ...(live && st !== 'servicing' && owed && mayMessage ? [{ key: 'needed', label: 'What’s still needed', icon: ListChecks, kind: 'before' as const, busy: reqSending, onClick: () => { void handleSendRequirements({ currentPhoto: missing.includes('photo_current') }); } }] : []),
            ...(live && st !== 'servicing' && reach && mayMessage ? [
              { key: 'photo', label: 'Ask for a photo', icon: Camera, kind: 'before' as const, busy: reqSending, onClick: () => { void handleSendRequirements({ inspo: true }); } }] : []),
            ...(mayQuick('wait_outside') ? [{ key: 'outside', label: 'Ask them to wait outside', icon: DoorOpen, kind: 'talk' as const, onClick: () => setQuickMsg('wait_outside') }] : []),
            ...(mayQuick('ready_for_you') ? [{ key: 'ready', label: 'Ready for you', icon: BellRing, kind: 'talk' as const, onClick: () => setQuickMsg('ready_for_you') }] : []),
            ...(mayQuick('custom') ? [{ key: 'write', label: `Write to ${first}`, icon: MessageSquareText, kind: 'talk' as const, onClick: () => setQuickMsg('custom') }] : []),
            ...(!['cancelled', 'declined'].includes(st) && mayMessage ? [{ key: 'send', label: `Send ${first} something`, icon: Send, kind: 'talk' as const, onClick: () => setSendOpen(true) }] : []),
            ...(live && onCancel && mayManage ? [{ key: 'cancel', label: 'Cancel the visit', icon: CalendarX, kind: 'cancel' as const, onClick: () => { onOpenChange(false); onCancel(appointment.id, !!appointment.isWalkIn); } }] : []),
          ];
          return <QuickActions tiles={tiles}>
            {quickLate && <div className="space-y-2 rounded-[18px] border border-border p-3">
              <p className="text-[14px] font-semibold">About how far behind?</p>
              <div className="flex flex-wrap gap-2">{[5, 10, 15, 20, 30].map((m) => <button key={m} type="button" onClick={() => { setQuickLate(false); void runningLate(m); }}
                className="inline-flex h-11 items-center rounded-full bg-secondary px-4 text-[14px] font-semibold">{m} minutes</button>)}</div>
              <p className="text-[12.5px] text-muted-foreground">The clients whose times move are told, in your words.</p>
            </div>}
          </QuickActions>;
        })()}
        {tenantId && appointment?.clientId && !['cancelled', 'no_show'].includes(String(appointment?.status || '')) && <VisitCue tenantId={tenantId} clientId={appointment.clientId} />}
        {tenantId && <OnlineLinkCard appointment={appointment} tenantId={tenantId} service={(allServices || []).find((x: any) => x.id === appointment?.serviceId)} />}
        {tenantId && appointment?.id && !['cancelled', 'no_show', 'completed', 'checked_out', 'paid'].includes(String(appointment?.status || '')) && <div className="space-y-2">
          <PrepSummary apt={appointment} tenantId={tenantId} solo={isSoloTeam(staff || [])} />
          <DayChange apt={appointment} tenantId={tenantId} solo={isSoloTeam(staff || [])} staffName={(staff || []).find((m: any) => m.id === appointment?.staffId)?.name || appointment?.staffName} />
        </div>}
        {tenantId && appointment?.clientId && <VisitMoments tenantId={tenantId} appointment={appointment} />}
        {tenantId && <AssistPicker tenantId={tenantId} appointment={appointment} staff={staff || []} defaultPct={Number((selectedTenant as any)?.payRules?.assistPct) || 20} />}
        {!['cancelled', 'declined'].includes(String(appointment?.status)) && <div className="space-y-3">
          <StepTimeline service={service} appointment={appointment} extraMinutes={Number((appointment as any)?.clientExtraMinutes) || 0} tenantId={tenantId}
            next={(() => { const t0 = Date.parse(String(appointment?.startTime || '')) || 0; if (!t0) return null; const mineR: string[] = Array.isArray((appointment as any)?.requiredResourceIds) ? (appointment as any).requiredResourceIds : [];
              const nx = (allAppointments || []).filter((x: any) => x.id !== appointment.id && !['cancelled', 'no_show', 'declined', 'completed'].includes(String(x.status)) && (Date.parse(String(x.startTime || '')) || 0) > t0 && (Date.parse(String(x.startTime || '')) || 0) < t0 + 10 * 3600000
                && (x.staffId === appointment.staffId || (Array.isArray(x.requiredResourceIds) && x.requiredResourceIds.some((r: string) => mineR.includes(r))))).sort((a: any, b: any) => String(a.startTime).localeCompare(String(b.startTime)))[0];
              return nx ? { clientName: String(nx.clientName || '').split(' ')[0], startMs: Date.parse(String(nx.startTime)) } : null; })()} />
          {Array.isArray((appointment as any)?.kits) && (appointment as any).kits.length > 0 && <p className="text-[13px] text-muted-foreground">Kit used: {(appointment as any).kits.map((k: any) => `${k.name} ${k.code}`).join(' · ')}</p>}
          {appointment.status !== 'completed' && <LastFormula appointment={appointment} client={client} allAppointments={allAppointments || []} onUse={(items) => writeFormula(items)} />}
          {(() => { const sg: any = (client as any)?.timingSuggestions?.[String(appointment?.serviceId || '')]; if (!sg || sg.dismissedAt || !Number(sg.extra)) return null;
            return <p className="rounded-2xl px-4 py-3 text-[14px]" style={{ background: 'color-mix(in srgb, var(--accent) 9%, transparent)' }}>{String(client?.name || 'They').split(' ')[0]}’s {String(service?.name || 'visits').toLowerCase()} usually take{Number(sg.extra) > 0 ? 's' : 's'} about {Math.abs(Number(sg.extra))} min {Number(sg.extra) > 0 ? 'longer' : 'less'} than booked. <a href={`/clients/${client?.id}`} className="font-semibold underline underline-offset-2">Review on their profile</a></p>; })()}
          <PartsPlan appointment={appointment} service={service} allServices={allServices || []} staff={staff || []} />
          {['confirmed', 'servicing'].includes(String(appointment.status)) && <AddAsYouGo inventory={inventory || []} onAdd={(pid, q) => { const it: any = (inventory || []).find((x: any) => x.id === pid); if (!it) return; const base = appointment.checkoutState?.formula?.length ? appointment.checkoutState.formula : recipeFormula(service, inventory || []); writeFormula(addToFormula(base, it, q)); }} />}
        </div>}

        </div>
        <div hidden={visitTab !== 'now'} className="space-y-5">
        {appointment.status === 'servicing' && <div className="space-y-2">
          <ChairCard appointment={appointment} service={service} allServices={allServices || []} client={client} onAddOn={() => setAddOnOpen(true)} />
          {othersTake && <button type="button" onClick={() => setIsHandoffOpen(true)} className="inline-flex min-h-11 items-center text-[13.5px] font-semibold underline underline-offset-4">Hand off to someone else</button>}
        </div>}
        {isCancelled
          ? <div className="space-y-3">
              <CancellationRecord appointment={appointment} transactions={transactions} staff={staff || []} cancellationEvent={cancellationEvent} depositDecision={latestDepositDecision} onProcessRefund={handleProcessPendingRefund} onKeepAsCredit={handleKeepAsCredit} isProcessingRefund={isProcessingRefund} />
              {appointment.depositKeptFrom && <GiveShareBack tenantId={String(selectedTenant?.id || appointment?.tenantId || '')} appointment={appointment}
                isManager={isManagerRole(selectedTenant, String(roleId || role || '').toLowerCase()) || String((selectedTenant as any)?.userId || '') === String(currentUser?.uid || '-')} />}
            </div>
          : isCompleted
            ? <div className="space-y-3">
                <CompletionReceipt appointment={appointment} transactions={transactions} staff={staff || []} providers={providers} />
                <AfterCard appointment={appointment} nextVisit={nextVisitForClient} suggestDate={suggestNextLabel} onBookNext={() => onBookNewForClient?.(client.id)} onSend={(k) => { void sendKind(k); }} />
              </div>
            : isAwaitingApproval(appointment)
              // A waiting request gets its answer here — not "ready to start".
              ? <RequestDecisionPanel appointment={appointment} firestore={firestore} tenantId={String(selectedTenant?.id || appointment?.tenantId || '')}
                  actorUid={currentUser?.uid || null} actorName={String(currentUser?.displayName || currentUser?.email || selectedTenant?.name || 'The studio')} studioName={selectedTenant?.name || null} />
              : <div className="space-y-3">
                  {appointment.status === 'pending_payment' && <HeldBooking tenantId={String(selectedTenant?.id || appointment?.tenantId || '')} tenant={selectedTenant} appointment={appointment} client={client}
                    isManager={isManagerRole(selectedTenant, String(roleId || role || '').toLowerCase()) || String((selectedTenant as any)?.userId || '') === String(currentUser?.uid || '-')} />}
                  {appointment.status !== 'servicing' && appointment.status !== 'ready_for_checkout' && <ReadyCard appointment={appointment} service={service} client={client} tenant={selectedTenant} forms={consentForms || []} sending={reqSending}
                    onSendMissing={mayMessage ? (items) => { void handleSendRequirements({ currentPhoto: items.includes('photo_current'), inspo: items.includes('inspo') }); } : undefined} onOpenSend={mayMessage ? () => setSendOpen(true) : undefined} />}
                  <ReadinessBanner appointment={appointment} client={client} complianceInfo={complianceInfo} hasDeposit={hasLiveDeposit} isLoadingDeposit={isLoadingLiveDeposit} cardSecured={cardSecured} skipChecklist />
                </div>}
          {(appointment as any)?.fixBrief && (() => { const f: any = (appointment as any).fixBrief; return (
            <div className="space-y-1 rounded-2xl border p-3 text-[14px]" style={{ borderColor: 'var(--line)' }}>
              <p className="text-[12px] tracking-[0.1em] text-muted-foreground">making it right{f.number ? ` · ${String(f.number).toLowerCase()}` : ''}</p>
              <p className="font-semibold">{f.handover ? 'Fixing a visit someone else did.' : 'A free fix of an earlier visit.'}{f.reason ? ` ${f.reason}.` : ''}</p>
              {f.said && <p>They said: “{f.said}”</p>}
              {Array.isArray(f.plan) && f.plan.length > 0 && <p><b>Plan:</b> {f.plan.join(' → ')}</p>}
              {f.note && <p>{f.note}</p>}
              {f.caseId && <a href={`/cases?id=${f.caseId}`} className="text-[13.5px] underline underline-offset-2">Open the case</a>}
            </div>); })()}
          {(appointment as any)?.contentVisit?.campaignId && (() => { const cv: any = (appointment as any).contentVisit; return (
            <div className="space-y-1 rounded-2xl border p-3 text-[14px]" style={{ borderColor: 'var(--line)' }}>
              <p className="text-[12px] tracking-[0.1em] text-muted-foreground">content visit</p>
              <p className="font-semibold">They’ll film or photograph this visit for “{cv.name || 'a campaign'}”.</p>
              <p className="text-[13px] text-muted-foreground">Leave a little extra time for the shots. The visit is covered by an approved discount at checkout.</p>
              <Link href={`/referrals/campaigns/${encodeURIComponent(cv.campaignId)}`} className="text-[13.5px] underline underline-offset-2">Open the brief and shot list</Link>
            </div>); })()}

        </div>
        <div hidden={visitTab !== 'now'} className="space-y-5">

        </div>
        <div hidden={visitTab !== 'now'} className="space-y-5">
        {safeNumber(appointment.rescheduleCount) > 0 && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-blue-50 border border-blue-200 text-[12px] font-bold text-blue-700">
            <RefreshCw className="w-3 h-3 shrink-0" />
            Rescheduled {appointment.rescheduleCount}×
            {appointment.lastRescheduledAt && ` · last moved ${format(safeDate(appointment.lastRescheduledAt), 'MMM d, h:mm a')}`}
            {appointment.lastRescheduledBy && ` by ${staffName(appointment.lastRescheduledBy, staff)}`}
          </div>
        )}

        </div>
        <div hidden={visitTab !== 'client'} className="space-y-5">
        <div className="space-y-3">
          <h3 className="text-[12px] font-semibold text-muted-foreground opacity-60 flex items-center gap-1.5">
            <Activity className="w-3 h-3" /> Client Intelligence
          </h3>
          <ClientStatsBar client={client} recentVisits={recentVisits} allVisits={allClientVisits} isLoading={isLoadingClientHistory} />
          {(isPreferredStaff || isFirstTimeWithStaff) && (
            <div className={cn('flex items-center gap-2 px-3.5 py-2.5 rounded-xl border text-[12px] font-bold', isPreferredStaff ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-amber-50 border-amber-200 text-amber-700')}>
              {isPreferredStaff ? <><Star className="w-3 h-3 shrink-0" /> Preferred artist — {allClientVisits.filter((a: any) => a.staffId === mainStaffId).length} visits together</> : <><UserCheck className="w-3 h-3 shrink-0" /> First time with {mainStaffMember?.name || 'this artist'}</>}
            </div>
          )}
          {client.referralSource && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-muted/5 border border-transparent text-[12px] font-bold text-muted-foreground">
              <ArrowUpRight className="w-3 h-3 shrink-0 opacity-50" /> Referred via {client.referralSource}
            </div>
          )}
        </div>

        </div>
        <div hidden={visitTab !== 'service'} className="space-y-5">
        <ThisVisitFormula appointment={appointment} onClear={() => writeFormula(null)} />
        {appointment?.status === 'completed' && tenantId && <ProductsUsed tenantId={tenantId} visitId={String(appointment.id)} className="rounded-2xl p-4" style={{ background: 'var(--card)', border: '1px solid var(--line)' }} />}
        <Card className="rounded-[1.5rem] border bg-muted/5 shadow-inner overflow-hidden">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-foreground/80 tracking-tight">
                <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
                {fmtDT(appointment.startTime, 'EEE, MMM d · h:mm a')}
                {appointment.rescheduledFromTime && (
                  <span className="text-[12px] font-bold text-muted-foreground line-through opacity-50">
                    {format(safeDate(appointment.rescheduledFromTime), 'MMM d, h:mm a')}
                  </span>
                )}
              </div>
              <span className="flex items-center gap-1 text-[12px] font-semibold text-muted-foreground opacity-60 shrink-0">
                <SourceIcon className="w-3 h-3" /> {sourceLabel}
              </span>
            </div>

            {providers.length > 1 && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200">
                <Users className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span className="text-[12px] font-semibold text-indigo-700 shrink-0">Multi-Provider:</span>
                  {providers.map((p) => (
                    <span key={p.staffId} className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-card border border-indigo-200">
                      <Avatar className="h-3.5 w-3.5">
                        <AvatarImage src={p.staffMember?.avatarUrl} className="object-cover" />
                        <AvatarFallback className="text-[6px] font-semibold bg-primary/10 text-primary">
                          {(p.staffMember?.name || 'S')[0]}
                        </AvatarFallback>
                      </Avatar>
                      <span className="text-[12px] font-semibold text-indigo-700">
                        {p.staffMember?.name || 'Staff'}
                        {p.isMain ? ' (Lead)' : p.services.some(sv => sv.isConcurrent) ? ' (Concurrent)' : ''}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-between items-start gap-4">
              <div className="space-y-1 min-w-0 flex-1">
                <p className="font-semibold text-base tracking-tight text-foreground truncate leading-tight">{service.name}</p>
                <div className="flex items-center gap-2 text-[12px] font-bold text-muted-foreground">
                  <Clock className="w-2.5 h-2.5" /> {service.duration}m
                  {(appointment.addOnIds || []).length > 0 && <span className="opacity-60">· {(appointment.addOnIds || []).length} add-on{(appointment.addOnIds || []).length !== 1 ? 's' : ''}</span>}
                </div>
                <div className="flex items-center gap-2 pt-1.5 mt-1 border-t border-dashed border-primary/10">
                  <Avatar className="h-5 w-5 border shadow-sm">
                    <AvatarImage src={mainStaffMember?.avatarUrl} className="object-cover" />
                    <AvatarFallback className="text-[12px] font-semibold bg-primary/10 text-primary">{(mainStaffMember?.name || 'S')[0]}</AvatarFallback>
                  </Avatar>
                  <span className="text-[12px] font-semibold text-primary truncate">{mainStaffMember?.name || 'Unassigned'}</span>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="text-2xl font-semibold text-primary font-mono">${(financialData?.revenue ?? 0).toFixed(2)}</p>
                {financialData?.vsAverage !== null && financialData?.vsAverage !== undefined && (
                  <p className={cn('text-[12px] font-semibold ', financialData.vsAverage >= 0 ? 'text-green-600' : 'text-amber-600')}>
                    {financialData.vsAverage >= 0 ? '↑' : '↓'} {Math.abs(financialData.vsAverage).toFixed(0)}% vs avg
                  </p>
                )}
              </div>
            </div>
            {(appointment.addOnIds || []).length > 0 && (
              <div className="space-y-2 pt-2 border-t border-dashed">
                {(appointment.addOnIds || []).map((id: string) => {
                  const s = (allServices || []).find((svc) => svc.id === id);
                  if (!s) return null;
                  const assignedStaffId = appointment.checkoutState?.serviceStaffOverrides?.[id];
                  const isDifferentProvider = !!assignedStaffId && assignedStaffId !== appointment.staffId;
                  const isConcurrent = (appointment.checkoutState?.concurrentServiceIds || []).includes(id);
                  const assignedStaffMember = isDifferentProvider ? (staff || []).find((st: any) => st.id === assignedStaffId) : null;
                  return (
                    <div key={id} className="flex items-center justify-between text-[12px] font-bold text-muted-foreground bg-card p-2 rounded-lg border border-muted/20">
                      <span className="truncate flex items-center gap-2 min-w-0">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span className="truncate">{s.name}</span>
                        {isDifferentProvider && (
                          <span className="flex items-center gap-1 shrink-0 text-primary/70 normal-case">
                            <Avatar className="h-3.5 w-3.5 border shrink-0">
                              <AvatarImage src={assignedStaffMember?.avatarUrl} className="object-cover" />
                              <AvatarFallback className="text-[6px] font-semibold bg-primary/10 text-primary">
                                {(assignedStaffMember?.name || 'S')[0]}
                              </AvatarFallback>
                            </Avatar>
                            {assignedStaffMember?.name || 'Staff'}
                            {isConcurrent && <span className="text-[12px] font-semibold px-1 rounded bg-indigo-100 text-indigo-700 shrink-0">CONCURRENT</span>}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-primary font-mono">${(s.price ?? 0).toFixed(2)}</span>
                    </div>
                  );
                })}
              </div>
            )}
            {appointment.promoCode && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200">
                <BadgePercent className="w-3 h-3 text-amber-600 shrink-0" />
                <span className="text-[12px] font-semibold text-amber-700">Promo: {appointment.promoCode}</span>
              </div>
            )}
            {!isCancelled && (
              <Button variant="ghost" size="sm" onClick={() => setIsAddAndConfigureOpen(true)} className="min-h-11 px-2 text-[13.5px] font-semibold text-primary border border-primary/20 rounded-full hover:bg-primary/5 w-fit">
                <PlusCircle className="w-3 h-3 mr-1" /> Add a part
              </Button>
            )}
          </CardContent>
        </Card>

        </div>
        <div hidden={visitTab !== 'money'} className="space-y-5">
        {tenantId && appointment?.id && visitTab === 'money' && <VisitCharges tenantId={tenantId} appointmentId={String(appointment.id)} />}
        {!isCancelled && !isCompleted && (
          <div className="space-y-3">
            <h3 className="text-[12px] font-semibold text-muted-foreground opacity-60 flex items-center gap-1.5">
              <DollarSign className="w-3 h-3" /> Financial Summary
            </h3>
            <div className="rounded-2xl border bg-card shadow-inner divide-y divide-dashed divide-muted/30 px-4">
              <RequirementRow
                icon={<Wallet className="w-3.5 h-3.5" />} label="Deposit"
                status={appointment.depositStatus === 'paid' ? 'good' : depositOwedCents > 0 ? 'bad' : 'neutral'}
                value={appointment.depositStatus === 'paid' ? `Paid $${(depositOwedCents / 100).toFixed(2)}` : depositOwedCents > 0 ? `Due $${(depositOwedCents / 100).toFixed(2)}` : '—'}
                action={canCollectDepositNow && (
                  <Button size="sm" onClick={handleCollectDepositNow} disabled={isCollectingDeposit}
                    className="min-h-11 px-2.5 rounded-full text-[13.5px] font-semibold">
                    {isCollectingDeposit ? <Loader className="w-3 h-3 animate-spin" /> : <><CreditCard className="w-3 h-3 mr-1" />Collect</>}
                  </Button>
                )}
              />
              <RequirementRow icon={<ShieldCheck className="w-3.5 h-3.5" />} label="Card on File" status={cardSecured ? 'good' : 'neutral'} value={cardSecured ? 'Secured' : 'Not on file'} />
              {outstandingBalance > 0 && (
                <RequirementRow icon={<AlertTriangle className="w-3.5 h-3.5" />} label="Outstanding Balance" status="bad" value={`$${outstandingBalance.toFixed(2)}`} />
              )}
              {adjustmentCharge > 0 && (
                <RequirementRow icon={<Scale className="w-3.5 h-3.5" />} label="Adjustment Fee" status="warn" value={`$${adjustmentCharge.toFixed(2)} at checkout`} />
              )}
              {isOwnerOrAdminUser && financialData && financialData.breakEven > 0 && (
                <RequirementRow
                  icon={<TrendingUp className="w-3.5 h-3.5" />} label="Margin"
                  status={financialData.profit > 0 ? 'good' : financialData.profit === 0 ? 'warn' : 'bad'}
                  value={`$${financialData.profit.toFixed(2)} (${financialData.revenue > 0 ? ((financialData.profit / financialData.revenue) * 100).toFixed(0) : 0}%)`}
                />
              )}
              <div className="py-2">
                <StoreCreditSection client={client} />
              </div>
            </div>
            {canCollectDepositNow && (
              <p className="text-[12px] font-bold text-muted-foreground tracking-tight opacity-60 leading-relaxed pl-1">
                Card on file but no deposit was collected — charge it now instead of waiting on a link.
              </p>
            )}
          </div>
        )}

        </div>
        <div hidden={visitTab !== 'client'} className="space-y-5">
        <div className="space-y-2">
          <h3 className="text-[12px] font-semibold text-muted-foreground opacity-60 flex items-center gap-1.5">
            <StickyNote className="w-3 h-3" /> Notes
          </h3>
          <AppointmentNotesPanel
            appointment={appointment} tenantId={tenantId!} firestore={firestore}
            currentUser={currentUser} staff={staff || []}
          />
        </div>

        </div>
        <div hidden={visitTab !== 'client'} className="space-y-5">
        {isCompleted && (
          <div className="space-y-2">
            <h3 className="text-[12px] font-semibold text-muted-foreground opacity-60 flex items-center gap-1.5">
              <Camera className="w-3 h-3" /> After Photos
            </h3>
            <AfterPhotoPanel appointment={appointment} tenantId={tenantId!} firestore={firestore} />
          </div>
        )}

        </div>
        <div hidden={visitTab !== 'service'} className="space-y-5">
        {isCompleted && (
          <div className="space-y-2">
            <h3 className="text-[12px] font-semibold text-muted-foreground opacity-60 flex items-center gap-1.5">
              <HeartPulse className="w-3 h-3" /> Visit Outcome
            </h3>
            <VisitOutcomePanel
              appointment={appointment} tenantId={tenantId!} firestore={firestore} currentUser={currentUser}
            />
          </div>
        )}

        </div>
        <div hidden={visitTab !== 'now'} className="space-y-5">
        <div className="space-y-3">
          <BeforeVisit tenantId={tenantId!} tenant={selectedTenant} appointment={appointment} client={client}
            services={[service, ...(((appointment as any)?.addOnIds || []) as string[]).map((id) => (allServices || []).find((x: any) => x.id === id))]}
            forms={consentForms || []} signedConsents={signedConsents} canSeeHealth={canSeeCareNoteContents(selectedTenant, roleId || role)} formsLoading={consentFormsLoading}
            me={{ uid: currentUser?.uid || null, name: (staff || []).find((s: any) => s.id === currentUser?.uid)?.name || currentUser?.displayName || null }} solo={shapeOf(selectedTenant, staff || null).alone} role={role} mayLinks={mayMessage} />

          <div className="p-4 rounded-2xl bg-muted/10 border space-y-1 shadow-inner divide-y divide-dashed divide-muted/30">
            <div className="pt-2">
              <Button variant="ghost" className="w-full min-h-11 rounded-full font-semibold text-[13.5px] text-primary hover:bg-primary/5 border border-primary/10" onClick={handleCopyLink}>
                <LinkIcon className="w-3 h-3 mr-2" /> Copy their visit link
              </Button>
            </div>
            {reqFiles.map((rf: any) => {
              const imageFiles = (rf.files || []).filter((f: any) => /\.(png|jpe?g|gif|webp)$/i.test(f.name || ''));
              const otherFiles = (rf.files || []).filter((f: any) => !/\.(png|jpe?g|gif|webp)$/i.test(f.name || ''));
              return (
                <div key={rf.requirementId} className="space-y-2 pt-2">
                  <div className="flex items-center justify-between text-[12px] font-semibold">
                    <span className="flex items-center gap-2 text-muted-foreground"><FileImage className="w-3 h-3 opacity-40" /> {rf.label || 'Files'}</span>
                    <span className="text-green-600">{(rf.files || []).length} received</span>
                  </div>
                  {imageFiles.length > 0 && (
                    <div className="grid grid-cols-3 gap-2.5">
                      {imageFiles.map((f: any, i: number) => (
                        <button
                          key={i}
                          onClick={async () => { const urls = await Promise.all(imageFiles.map((im: any) => resolvePrivateUrl(im.url).catch(() => im.url))); openLightbox(imageFiles.map((im: any, k: number) => ({ url: urls[k], name: im.name })), i); }}
                          className="group relative aspect-square rounded-xl overflow-hidden border bg-muted/5 cursor-zoom-in"
                        >
                          <PrivateImg src={f.url} alt={f.name} className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
                          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                            <Maximize2 className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                          <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/70 to-transparent px-2 py-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                            <p className="text-[12px] text-white font-bold truncate">{f.name}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                  {otherFiles.length > 0 && (
                    <div className="grid grid-cols-3 gap-2.5">
                      {otherFiles.map((f: any, i: number) => (
                        <a key={i} href={f.url} onClick={(e) => { e.preventDefault(); void openPrivateFile(f.url); }} target="_blank" rel="noreferrer" className="flex flex-col items-center justify-center gap-1 aspect-square rounded-xl border bg-muted/5 hover:border-primary/30 transition-colors p-2 text-center">
                          <FileText className="w-5 h-5 text-muted-foreground opacity-40" />
                          <p className="text-[12px] text-muted-foreground break-all line-clamp-2">{f.name}</p>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {!reqLink ? (
              !isRequestOpen ? (
                <Button variant="ghost" className="w-full min-h-11 rounded-full font-semibold text-[13.5px] text-primary hover:bg-primary/5 border border-primary/10 mt-1" onClick={() => setIsRequestOpen(true)}>
                  <ArrowRight className="w-3 h-3 mr-2" /> Ask the client
                </Button>
              ) : (
                <div className="space-y-3 pt-2">
                  {(complianceInfo.allFormsWithStatus || []).length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[12px] font-semibold text-muted-foreground ml-1">Additional forms for this visit</p>
                      <div className="rounded-xl border divide-y overflow-hidden max-h-40 overflow-y-auto">
                        {(complianceInfo.allFormsWithStatus || [])
                          .filter((f: any) => !(service?.requiredFormIds || []).includes(f.id)) // service defaults are already always included — no need to double-list them here
                          .map((f: any) => {
                            const isChecked = selectedExtraFormIds.includes(f.id);
                            return (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setSelectedExtraFormIds(prev => isChecked ? prev.filter(id => id !== f.id) : [...prev, f.id])}
                                className={cn('w-full flex items-center justify-between px-3 py-2 text-left transition-colors', isChecked ? 'bg-primary/5' : 'bg-card hover:bg-muted/10')}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <div className={cn('w-4 h-4 rounded border shrink-0 flex items-center justify-center', isChecked ? 'bg-primary border-primary' : 'border-border')}>
                                    {isChecked && <Check className="w-2.5 h-2.5 text-white" />}
                                  </div>
                                  <span className="text-[12px] font-bold truncate">{f.title || f.name}</span>
                                </span>
                                {f.isSatisfied && !isChecked && (
                                  <span className="text-[12px] font-semibold text-green-600 shrink-0 ml-2">On file</span>
                                )}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setRequestPhotos(v => !v)} className={cn('flex items-center justify-between p-3 rounded-xl border text-left transition-all', requestPhotos ? 'border-primary bg-primary/5' : 'border-border bg-card')}>
                      <span className="text-[12px] font-semibold flex items-center gap-1.5"><FileImage className="w-3.5 h-3.5 text-primary shrink-0" /> Inspo photos</span>
                    </button>
                    <button type="button" onClick={() => setRequestPhotoId(v => !v)} className={cn('flex items-center justify-between p-3 rounded-xl border text-left transition-all', requestPhotoId ? 'border-primary bg-primary/5' : 'border-border bg-card')}>
                      <span className="text-[12px] font-semibold flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-primary shrink-0" /> Photo ID</span>
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[12px] font-semibold text-muted-foreground ml-1">Request a specific file (optional)</p>
                    <Input
                      value={customFileLabel}
                      onChange={(e) => setCustomFileLabel(e.target.value)}
                      placeholder="e.g. Doctor's note, referral..."
                      className="h-10 rounded-xl border text-[11px]"
                    />
                    {customFileLabel.trim() && (
                      <label className="flex items-center gap-2 ml-1 cursor-pointer">
                        <input type="checkbox" checked={persistCustomFile} onChange={(e) => setPersistCustomFile(e.target.checked)} className="h-3.5 w-3.5 rounded border accent-primary" />
                        <span className="text-[12px] font-bold text-muted-foreground tracking-wide">Save to client profile (don't ask again)</span>
                      </label>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setRequestMarketingConsent(v => !v)} className={cn('p-3 rounded-xl border text-left transition-all', requestMarketingConsent ? 'border-primary bg-primary/5' : 'border-border bg-card')}>
                      <span className="text-[12px] font-semibold flex items-center gap-1.5"><Camera className="w-3.5 h-3.5 text-primary shrink-0" /> Marketing consent</span>
                    </button>
                    <button type="button" onClick={() => setRequestEmergencyContact(v => !v)} className={cn('p-3 rounded-xl border text-left transition-all', requestEmergencyContact ? 'border-primary bg-primary/5' : 'border-border bg-card')}>
                      <span className="text-[12px] font-semibold flex items-center gap-1.5"><Phone className="w-3.5 h-3.5 text-primary shrink-0" /> Emergency contact</span>
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <button type="button" onClick={() => setRequestAcknowledgment(v => !v)} className={cn('w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all', requestAcknowledgment ? 'border-primary bg-primary/5' : 'border-border bg-card')}>
                      <span className="text-[12px] font-semibold flex items-center gap-2"><Info className="w-3.5 h-3.5 text-primary" /> Pre-appointment acknowledgment</span>
                      <div className={cn('w-9 h-5 rounded-full relative transition-colors shrink-0', requestAcknowledgment ? 'bg-primary' : 'bg-border')}>
                        <div className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-card shadow transition-all', requestAcknowledgment ? 'left-[18px]' : 'left-0.5')} />
                      </div>
                    </button>
                    {requestAcknowledgment && (
                      <textarea
                        value={acknowledgmentText}
                        onChange={(e) => setAcknowledgmentText(e.target.value)}
                        rows={2}
                        className="w-full rounded-xl border px-3 py-2 text-[11px] resize-none"
                      />
                    )}
                  </div>

                  <Button onClick={() => { void handleSendRequirements(); }} disabled={reqSending || !mayMessage} title={mayMessage ? undefined : 'Your role doesn’t allow messaging clients.'} className="w-full h-11 rounded-full font-semibold text-[13.5px]">
                    {reqSending ? <Loader className="w-4 h-4 animate-spin" /> : 'Send the link'}
                  </Button>
                </div>
              )
            ) : (
              <div className="space-y-2 pt-2">
                <div className="flex items-center gap-2">
                  <input readOnly value={reqLink} onFocus={e => e.currentTarget.select()} className="flex-1 h-10 rounded-xl border px-3 text-[12px] font-mono bg-card" />
                  <Button onClick={() => { navigator.clipboard.writeText(reqLink!); setReqCopied(true); setTimeout(() => setReqCopied(false), 2000); }} className="min-h-11 px-3 rounded-full font-semibold text-[13.5px] shrink-0">
                    {reqCopied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
                <p className="text-[12px] font-semibold text-muted-foreground tracking-tight">{client.name}’s visit link, ready to copy</p>
              </div>
            )}
          </div>
        </div>

        </div>
        <div hidden={visitTab !== 'client'} className="space-y-5">
        {appointment.inspirationPhotoUrl && (
          <div className="space-y-3">
            <div className="flex justify-between items-center gap-2 flex-wrap">
              <h3 className="text-[12px] font-semibold text-muted-foreground opacity-60">Inspiration & Mapping</h3>
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => setIsMarkupOpen(true)} className="min-h-11 px-3 text-[13.5px] font-semibold text-primary border border-primary/20 rounded-full hover:bg-primary/5">
                  <Edit className="w-3 h-3 mr-1.5" /> Markup
                </Button>
                <Button variant="ghost" size="sm" onClick={handleShareImage} disabled={isSharingImage} className="min-h-11 px-3 text-[13.5px] font-semibold text-primary border border-primary/20 rounded-full hover:bg-primary/5">
                  {isSharingImage ? <Loader className="w-3 h-3 animate-spin" /> : <><Send className="w-3 h-3 mr-1.5" /> Send to client</>}
                </Button>
              </div>
            </div>
            <div className="relative w-full rounded-2xl overflow-hidden border border-primary/10 bg-slate-950/90 group cursor-zoom-in" onClick={() => openLightbox([{ url: appointment.inspirationPhotoUrl, name: 'Inspiration reference' }], 0)}>
              <img src={appointment.inspirationPhotoUrl} alt="Inspiration" className="w-full max-h-[68vh] object-contain" />
              <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <Maximize2 className="w-8 h-8 text-white" />
              </div>
              <div className="absolute top-4 right-4">
                <Badge className="bg-primary/90 backdrop-blur-md text-white border-none font-semibold text-[12px] h-6 px-3 shadow-xl">Guest Choice</Badge>
              </div>
            </div>
          </div>
        )}

        </div>
        <div hidden={visitTab !== 'history'} className="space-y-5">
        {appointment.incident && (
          <div className="space-y-3">
            <h3 className="text-[12px] font-semibold text-muted-foreground opacity-60">Incident Report</h3>
            <div className={cn('rounded-2xl border p-4 space-y-2.5', appointment.incident.severity === 'Severe' ? 'bg-red-50 border-red-300' : appointment.incident.severity === 'Moderate' ? 'bg-amber-50 border-amber-300' : 'bg-muted/60 border-border')}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold tracking-wide flex items-center gap-2 text-foreground"><AlertCircle className="w-3.5 h-3.5" /> {appointment.incident.type}</span>
                <Badge className={cn('text-[12px] font-semibold border-none text-white shrink-0', appointment.incident.severity === 'Severe' ? 'bg-red-600' : appointment.incident.severity === 'Moderate' ? 'bg-amber-600' : 'bg-slate-500')}>{appointment.incident.severity}</Badge>
              </div>
              {appointment.incident.date && <p className="text-[12px] font-bold text-muted-foreground opacity-60">{format(safeDate(appointment.incident.date), 'MMM d, yyyy · h:mm a')}</p>}
              <p className="text-[12px] font-medium text-foreground/80 leading-relaxed">{appointment.incident.description}</p>
              {appointment.incident.actionsTaken && <p className="text-[12px] font-bold text-muted-foreground"><span className="opacity-60">Action taken: </span>{appointment.incident.actionsTaken}</p>}
              {appointment.incident.photoUrls?.length > 0 && (
                <div className="grid grid-cols-4 gap-2 pt-1">
                  {appointment.incident.photoUrls.map((url: string, i: number) => (
                    <button key={i} onClick={() => openLightbox(appointment.incident.photoUrls.map((u: string) => ({ url: u, name: 'Incident documentation' })), i)} className="relative aspect-square rounded-lg overflow-hidden border bg-card cursor-zoom-in">
                      <img src={url} alt="Incident documentation" className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {([
            ['Visit', glance.visit],
            ['Deposit', glance.deposit],
            ['Forms & docs', glance.reqs],
            ['Notifications', glance.comms],
          ] as const).map(([label, g]) => {
            const TONES: Record<string, string> = {
              red: 'border-red-200 bg-red-50',
              amber: 'border-amber-200 bg-amber-50',
              green: 'border-emerald-200 bg-emerald-50',
              slate: 'border-border bg-card',
            };
            const TEXT: Record<string, string> = {
              red: 'text-red-700', amber: 'text-amber-700', green: 'text-emerald-700', slate: 'text-foreground/80',
            };
            return (
              <div key={label} className={cn('rounded-2xl border px-3 py-2.5', TONES[g.tone])}>
                <p className="text-[12px] font-semibold tracking-[0.18em] text-muted-foreground">{label}</p>
                <p className={cn('text-[11px] font-semibold tracking-tight mt-0.5', TEXT[g.tone])}>{g.label}</p>
                {g.hint && <p className="text-[12px] font-bold text-muted-foreground mt-0.5 leading-snug">{g.hint}</p>}
              </div>
            );
          })}
        </div>

        </div>
        <div hidden={visitTab !== 'history'} className="space-y-5">
        <Accordion type="single" collapsible className="w-full">
          <AccordionItem value="timeline" className="border rounded-2xl overflow-hidden bg-card shadow-inner">
            <AccordionTrigger className="px-4 py-3 hover:no-underline">
              <span className="flex items-center gap-2 font-semibold text-[12px] text-foreground/80">
                <History className="w-3.5 h-3.5 text-primary" /> Activity Timeline
                <Badge variant="outline" className="h-5 px-2 rounded-full text-[12px] font-semibold border ml-1">{timelineEvents.length}</Badge>
              </span>
            </AccordionTrigger>
            <AccordionContent className="px-4 pb-4 pt-1">
              {timelineEvents.length === 0 ? (
                <p className="text-[12px] font-bold text-muted-foreground opacity-40 text-center py-3">No recorded activity yet</p>
              ) : (
                <div className="border-l-2 border-dashed border-muted/40 ml-1.5 pl-4">
                  {timelineEvents.map((ev) => {
                    const Icon = ev.icon;
                    const tone = TIMELINE_TONE[ev.tone || 'default'];
                    const bg = TIMELINE_BG[ev.tone || 'default'];
                    return (
                      <div key={ev.id} className="relative pb-4 last:pb-0">
                        <span className={cn('absolute -left-[1.45rem] top-0.5 w-3 h-3 rounded-full border border-white', bg)} />
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className={cn('text-[12px] font-semibold tracking-tight flex items-center gap-1.5', tone)}>
                              <Icon className="w-3 h-3 shrink-0" /> {ev.label}
                            </p>
                            {ev.detail && <p className="text-[12px] font-bold text-muted-foreground tracking-tight opacity-60 mt-0.5">{ev.detail}</p>}
                          </div>
                          <span className="text-[12px] font-bold text-muted-foreground tracking-wide opacity-50 shrink-0 whitespace-nowrap">
                            {fmtDT(ev.timestamp, 'MMM d, h:mm a')}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </AccordionContent>
          </AccordionItem>
        </Accordion>

        </div>
        <div hidden={visitTab !== 'history'} className="space-y-5">
        <Accordion type="single" collapsible className="w-full">
          <AccordionItem value="comms" className="border rounded-2xl overflow-hidden bg-card shadow-inner">
            <AccordionTrigger className="px-4 py-3 hover:no-underline">
              <span className="flex items-center gap-2 font-semibold text-[12px] text-foreground/80">
                <Send className="w-3.5 h-3.5 text-primary" /> Communications
                <Badge variant="outline" className="h-5 px-2 rounded-full text-[12px] font-semibold border ml-1">{messages.length}</Badge>
                {messages.some((m: any) => m.bouncedAt || m.status === 'failed') && (
                  <Badge className="h-5 px-2 rounded-full text-[12px] font-semibold bg-red-100 text-red-700 border-red-200 border">NEEDS ATTENTION</Badge>
                )}
              </span>
            </AccordionTrigger>
            <AccordionContent className="px-4 pb-4 pt-1 space-y-3">
              <ContactProof appointment={appointment} messages={messages} studio={String((selectedTenant as any)?.name || (selectedTenant as any)?.businessName || 'Your business')} tz={(selectedTenant as any)?.timezone || (selectedTenant as any)?.timeZone} />
              {messages.length === 0 && (
                <p className="text-[12px] font-bold text-muted-foreground opacity-40 text-center py-2">Nothing sent for this appointment yet</p>
              )}
              {messages.map((m: any) => {
                const failed = !!(m.bouncedAt || m.status === 'failed');
                const skipped = m.status === 'skipped_no_provider';
                // Furthest point reached in the journey
                const stage = failed ? 'Failed' : m.clickedAt ? 'Clicked' : m.openedAt ? 'Opened' : m.deliveredAt ? 'Delivered' : skipped ? 'Skipped' : 'Sent';
                const STEPS = ['Sent', 'Delivered', 'Opened', 'Clicked'];
                const reached = STEPS.indexOf(stage);
                return (
                  <div key={m.id} className={cn('rounded-xl border p-3', failed ? 'border-red-200 bg-red-50/50' : 'bg-muted/5')}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[12px] font-semibold tracking-tight flex items-center gap-1.5">
                          {m.channel === 'sms' ? <MessageSquare className="w-3 h-3 text-primary shrink-0" /> : <Mail className="w-3 h-3 text-primary shrink-0" />}
                          {String(m.kind || 'message').replace(/_/g, ' ')}
                        </p>
                        <p className="text-[12px] font-bold text-muted-foreground mt-0.5 break-all">{m.to || '—'}</p>
                        {(m.subject || m.preview) && <p className="text-[12px] font-medium text-muted-foreground/70 mt-0.5 line-clamp-1 italic">{m.subject || m.preview}</p>}
                      </div>
                      <span className="text-[12px] font-bold text-muted-foreground tracking-wide opacity-50 shrink-0 whitespace-nowrap">
                        {m.sentAt ? fmtDT(m.sentAt, 'MMM d, h:mm a') : ''}
                      </span>
                    </div>
                    {!failed && !skipped && (
                      <div className="flex items-center gap-1 mt-2 flex-wrap">
                        {(m.channel === 'sms' ? STEPS.slice(0, 2) : STEPS).map((s, i) => (
                          <span key={s} className={cn(
                            'px-2 h-5 inline-flex items-center rounded-full text-[12px] font-semibold tracking-wide border',
                            i <= reached ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : 'bg-card text-muted-foreground/70 border-border',
                          )}>
                            {i <= reached ? '✓ ' : ''}{s}
                          </span>
                        ))}
                        {m.openedAt && <span className="text-[12px] font-bold text-muted-foreground opacity-60">opened {fmtDT(m.openedAt, 'MMM d, h:mm a')}</span>}
                      </div>
                    )}
                    {failed && (
                      <p className="text-[12px] font-semibold text-red-700 mt-2">
                        {m.failureDetail || m.error || 'Not delivered — check the address/number below and resend.'}
                      </p>
                    )}
                    {skipped && (
                      <p className="text-[12px] font-semibold text-amber-700 mt-2">Skipped — the {m.channel === 'sms' ? 'texting' : 'email'} provider isn't configured yet.</p>
                    )}
                  </div>
                );
              })}

              <div className="rounded-xl border p-3 space-y-2">
                <p className="text-[12px] font-semibold text-foreground/80">Fix contact info &amp; resend confirmation</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input value={resendEmail} onChange={(e) => setResendEmail(e.target.value)} placeholder="client@email.com" type="email" className="h-9 text-xs" />
                  <Input value={resendPhone} onChange={(e) => setResendPhone(e.target.value)} placeholder="Phone" type="tel" className="h-9 text-xs" />
                </div>
                <Button onClick={handleResendConfirmation} disabled={isResendingConf || (!resendEmail.trim() && !resendPhone.trim())} className="w-full min-h-11 text-[13.5px] font-semibold rounded-full">
                  {isResendingConf ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <><Send className="w-3.5 h-3.5 mr-1.5" /> Send confirmation now</>}
                </Button>
                <p className="text-[12px] font-bold text-muted-foreground opacity-60">Changed address or number? It's saved to the client's record too, so reminders and follow-ups use the fixed one.</p>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>

        </div>
        <div hidden={visitTab !== 'client'} className="space-y-5">
        <div className="space-y-3">
          <h3 className="text-[12px] font-semibold text-muted-foreground opacity-60">Dossier Intelligence</h3>
          <Accordion type="multiple" className="w-full space-y-2">

            <AccordionItem value="pref-notes" className="border rounded-2xl overflow-hidden bg-muted/5 shadow-inner">
              <AccordionTrigger className="px-4 py-3 hover:no-underline font-semibold text-[12px] text-foreground/80">
                <Sparkles className="w-3.5 h-3.5 mr-2 opacity-40" /> Client Profile &amp; Preferences
              </AccordionTrigger>
              <AccordionContent className="px-4 pb-4 pt-2 space-y-4">
                <p className="text-[12px] font-bold text-muted-foreground opacity-40 leading-relaxed">
                  Standing record for {client.name || 'this client'} — carries across every visit
                </p>
                {client.notes?.goals && <div className="space-y-1"><p className="text-[12px] font-semibold text-primary/60">Strategic Goals</p><p className="text-[12px] font-medium leading-relaxed italic">"{client.notes.goals}"</p></div>}
                {client.sensoryNeeds && <div className="space-y-1"><p className="text-[12px] font-semibold text-blue-600/60">Sensory Needs</p><p className="text-[12px] font-medium leading-relaxed italic">"{client.sensoryNeeds}"</p></div>}
                {client.allergyNotes && <div className="space-y-1"><p className="text-[12px] font-semibold text-red-600">Allergy / Medical</p><p className="text-[12px] font-medium leading-relaxed text-red-700">"{client.allergyNotes}"</p></div>}
                {client.notes?.history && <div className="space-y-1"><p className="text-[12px] font-semibold text-muted-foreground opacity-60">History Alert</p><p className="text-[12px] font-medium leading-relaxed italic">"{client.notes.history}"</p></div>}
                {!client.notes?.goals && !client.sensoryNeeds && !client.allergyNotes && !client.notes?.history && (
                  <p className="text-[12px] font-bold text-muted-foreground opacity-40 text-center py-2">No preference data archived</p>
                )}
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="prev-formulas" className="border rounded-2xl overflow-hidden bg-muted/5 shadow-inner">
              <AccordionTrigger className="px-4 py-3 hover:no-underline font-semibold text-[12px] text-foreground/80">
                <FlaskConical className="w-3.5 h-3.5 mr-2 opacity-40" /> Technical Formulas
              </AccordionTrigger>
              <AccordionContent className="px-4 pb-4 pt-2 space-y-3">
                {client.customFormulas && client.customFormulas.length > 0 ? (
                  <div className="grid gap-2">
                    {client.customFormulas.map((f: any) => (
                      <div key={f.id} className="p-3 rounded-xl bg-card border border-transparent hover:border-primary/10 transition-all flex justify-between items-center shadow-sm">
                        <div className="min-w-0">
                          <span className="text-[12px] font-semibold tracking-tight truncate block">{f.name}</span>
                          <span className="text-[12px] font-bold text-muted-foreground opacity-60">{fmtDT(f.date, 'MMM d, yyyy')}</span>
                          {f.text && <span className="mt-1 block whitespace-pre-wrap font-mono text-[12px] text-foreground/80">{f.text}</span>}
                        </div>
                        <ArrowRight className="w-3 h-3 text-primary opacity-20" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[12px] font-bold text-muted-foreground opacity-40 text-center py-2">No historical formulas found</p>
                )}
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="recent-visits" className="border rounded-2xl overflow-hidden bg-muted/5 shadow-inner">
              <AccordionTrigger className="px-4 py-3 hover:no-underline font-semibold text-[12px] text-foreground/80">
                <Calendar className="w-3.5 h-3.5 mr-2 opacity-40" /> Recent Visits
                <Badge variant="outline" className="h-4 px-1.5 rounded-full text-[12px] font-semibold border ml-2">{allClientVisits.length}</Badge>
              </AccordionTrigger>
              <AccordionContent className="px-4 pb-4 pt-2 space-y-2">
                {allClientVisits.length > 1 && (
                  <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-card border border-muted/20 mb-2">
                    <div className="min-w-0">
                      <p className="text-[12px] font-semibold text-muted-foreground opacity-60 mb-1">Visit frequency</p>
                      <VisitSparkline visits={allClientVisits} />
                    </div>
                  </div>
                )}
                {recentVisits.length > 0 ? recentVisits.map((a: any) => {
                  const svc = (allServices || []).find((s: any) => s.id === a.serviceId);
                  const staffMember = (staff || []).find((s: any) => s.id === a.staffId);
                  return (
                    <div key={a.id} className="flex items-center justify-between p-2.5 rounded-xl bg-card border border-muted/20">
                      <div className="min-w-0">
                        <p className="text-[12px] font-semibold tracking-tight truncate">{svc?.name || 'Service'}</p>
                        <p className="text-[12px] font-bold text-muted-foreground opacity-60">
                          {fmtDT(a.startTime, 'MMM d, yyyy')}
                          {staffMember && ` · ${staffMember.name}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {a.visitOutcome?.satisfactionRating && (
                          <span className="flex items-center gap-0.5" title="Satisfaction rating">
                            {Array.from({ length: a.visitOutcome.satisfactionRating }).map((_, i) => (
                              <Star key={i} className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                            ))}
                          </span>
                        )}
                        {a.visitOutcome?.adverseReaction && (
                          <AlertTriangle className="w-2.5 h-2.5 text-destructive" title="Adverse reaction noted" />
                        )}
                        <Badge className={cn('text-[12px] font-semibold border-none text-white shrink-0', a.status === 'cancelled' ? 'bg-destructive' : a.status === 'completed' ? 'bg-green-500' : 'bg-slate-400')}>{a.status}</Badge>
                      </div>
                    </div>
                  );
                }) : isLoadingClientHistory ? (
                  <p className="text-[12px] font-bold text-muted-foreground opacity-40 text-center py-2">Loading visit history…</p>
                ) : (
                  <p className="text-[12px] font-bold text-muted-foreground opacity-40 text-center py-2">No other visits on record</p>
                )}
                <Link href={`/clients/${client.id}`} className="flex items-center justify-center gap-1 text-[12px] font-bold text-primary tracking-tight opacity-60 hover:opacity-100 pt-1">
                  Full history on profile <ExternalLink className="w-2.5 h-2.5" />
                </Link>
              </AccordionContent>
            </AccordionItem>

          </Accordion>
        </div>

        </div>
        <div hidden={visitTab !== 'now'} className="space-y-5">
        <div className="space-y-3">
          {appointment.isEscalated ? (
            <div className="flex flex-col gap-4 rounded-[22px] border p-5" style={{ borderColor: 'color-mix(in srgb, var(--warn) 30%, transparent)', background: 'var(--warn-soft)' }}>
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <Label className="flex items-center gap-2 text-[15px] font-semibold" style={{ color: 'var(--warn-ink)' }}><ShieldAlert className="h-4 w-4" /> Reported to a manager</Label>
                  <p className="text-[13px]" style={{ color: 'var(--muted)' }}>A manager has been told and will follow up.</p>
                </div>
              </div>
              {isOwnerOrAdminUser && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="space-y-4 border-t pt-4" style={{ borderColor: 'color-mix(in srgb, var(--warn) 25%, transparent)' }}>
                  <div className="space-y-2">
                    <Label className="ml-1 text-[13px] font-semibold">What was done</Label>
                    <Textarea value={resolutionNote} onChange={e => setResolutionNote(e.target.value)} placeholder="For example: offered a free fix next week, and she accepted." className="min-h-[80px] rounded-xl" />
                  </div>
                  <Button onClick={handleResolveEscalation} disabled={isResolving || !resolutionNote.trim()} className="h-12 w-full rounded-full text-[14px] font-semibold">
                    {isResolving ? <Loader className="animate-spin" /> : 'Mark it resolved'}
                  </Button>
                </motion.div>
              )}
            </div>
          ) : (
            <>
              {appointment.resolutionNotes && (
                <div className="rounded-xl border border-muted/30 bg-muted/5 p-3.5 space-y-1">
                  <p className="text-[12px] font-semibold text-muted-foreground opacity-60 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3 h-3 text-green-500" /> Resolved
                    {appointment.resolvedAt && `, ${format(safeDate(appointment.resolvedAt), 'MMM d, h:mm a')}`}
                    {appointment.resolvedBy && ` · ${staffName(appointment.resolvedBy, staff)}`}
                  </p>
                  <p className="text-[12px] font-medium text-foreground/80 leading-relaxed">{appointment.resolutionNotes}</p>
                </div>
              )}
              <button onClick={handleEscalate} disabled={isEscalating} className="flex min-h-[58px] w-full items-center justify-between gap-3 rounded-2xl border p-3.5 text-left transition-all" style={{ borderColor: 'color-mix(in srgb, var(--warn) 30%, transparent)', background: 'var(--warn-soft)' }}>
                <span className="flex items-center gap-2.5 text-[14px] font-semibold" style={{ color: 'var(--warn-ink)' }}><ShieldAlert className="h-4 w-4" /> Report a problem to a manager</span>
                {isEscalating ? <Loader className="h-4 w-4 animate-spin" style={{ color: 'var(--warn-ink)' }} /> : <ArrowRight className="h-4 w-4" style={{ color: 'var(--warn-ink)' }} />}
              </button>
            </>
          )}
        </div>

        </div>
        <div hidden={visitTab !== 'history'} className="space-y-5">
          <HandoffLog appointment={appointment} staff={staff || []} allServices={allServices || []} />
          {tenantId && appointment?.id && !String(appointment.id).startsWith('apt-walkin-') && visitTab === 'history' && <div className="rounded-2xl border p-3" style={{ borderColor: 'var(--line)' }}><VisitTicket tenantId={tenantId} appointmentId={String(appointment.id)} hideProducts /></div>}
        </div>
        <div hidden={visitTab !== 'money' || !['completed', 'cancelled'].includes(String(appointment?.status))}><p className="rounded-2xl p-4 text-[14px]" style={{ background: 'var(--soft)' }}>Payments, receipts and refunds for this visit are under <button type="button" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-2" onClick={() => setVisitTab('history')}>History</button>.</p></div>
        {!isMobile && (canStart || canFinish) && (
          <p className="text-center text-[12px] font-bold text-muted-foreground opacity-30 pb-2">
            {canStart ? 'K' : 'F'} to {canStart ? 'start' : 'finish'} · P to print · Esc to close
          </p>
        )}

      </div>
    </div>
  );

  // ── Action bar ─────────────────────────────────────────────────────────────
  const ActionBar = (
    <div className="border-t bg-card/95 backdrop-blur-md flex-shrink-0 p-3 md:px-6 flex items-center gap-2">
      {canStart && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                onClick={() => onStartService(appointment.id)}
                disabled={startDisabled}
                className="flex-1 h-11 rounded-full font-semibold text-sm"
              >
                <Play className="mr-2 h-4 w-4" /> Start
              </Button>
            </TooltipTrigger>
            {startDisabled && (
              <TooltipContent>
                <p className="text-xs">
                  {complianceInfo.healthPendingForms.length > 0 ? 'Intake form needed' : depositActuallyMissing ? 'Deposit required' : 'Forms pending'}
                </p>
              </TooltipContent>
            )}
          </Tooltip>
        </TooltipProvider>
      )}
      {canFinish && (
        <Button onClick={() => onFinishService(appointment)} className="flex-1 h-11 rounded-full font-semibold text-sm">
          <Square className="mr-2 h-4 w-4" /> Finished
        </Button>
      )}
      {isCancelled && (
        <Button onClick={() => onRebook?.(appointment)} className="flex-1 h-11 rounded-full font-semibold text-sm">
          <Undo2 className="mr-2 h-4 w-4" /> Rebook
        </Button>
      )}
      {isCompleted && (
        <Button onClick={() => onBookNewForClient?.(client.id)} variant="outline" className="flex-1 h-11 rounded-full font-semibold border text-sm">
          <Calendar className="mr-2 h-4 w-4" /> Book the next visit
        </Button>
      )}
      {!canStart && !canFinish && !isCancelled && !isCompleted && (
        <Button variant="outline" className="flex-1 h-11 rounded-full font-semibold border" asChild>
          <Link href={`/clients/${client.id}`}><UserIcon className="mr-2 h-4 w-4" /> Their profile</Link>
        </Button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="h-11 w-11 rounded-full border shrink-0 font-semibold">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="cf-settings cf-legacy w-64 rounded-2xl border">
          <DropdownMenuItem asChild className="min-h-11 text-[14px] font-medium">
            <Link href={`/clients/${client.id}`}><UserIcon className="mr-2 h-3.5 w-3.5" /> Their profile</Link>
          </DropdownMenuItem>
          {onPrintTicket && (
            <DropdownMenuItem onClick={() => onPrintTicket(appointment)} className="min-h-11 text-[14px] font-medium">
              <Printer className="mr-2 h-3.5 w-3.5" /> Print the ticket
            </DropdownMenuItem>
          )}
          {client.phone && (
            <DropdownMenuItem asChild className="min-h-11 text-[14px] font-medium">
              <a href={`sms:${client.phone}`}><MessageSquare className="mr-2 h-3.5 w-3.5" /> Text from your phone</a>
            </DropdownMenuItem>
          )}
          {client.email && (
            <DropdownMenuItem asChild className="min-h-11 text-[14px] font-medium">
              <a href={`mailto:${client.email}`}><Mail className="mr-2 h-3.5 w-3.5" /> Email them</a>
            </DropdownMenuItem>
          )}
          {!isCancelled && mayManage && (
            <DropdownMenuItem onClick={() => setIsRescheduleOpen(true)} className="min-h-11 text-[14px] font-medium">
              <CalendarClock className="mr-2 h-3.5 w-3.5" /> Move to another time
            </DropdownMenuItem>
          )}
          {appointment.status === 'servicing' && othersTake && (
            <DropdownMenuItem onClick={() => setIsHandoffOpen(true)} className="min-h-11 text-[14px] font-medium">
              <Repeat2 className="mr-2 h-3.5 w-3.5" /> Hand off to someone else
            </DropdownMenuItem>
          )}
          {isCompleted && onBookNewForClient && (
            <DropdownMenuItem onClick={() => onBookNewForClient(client.id)} className="min-h-11 text-[14px] font-medium">
              <Calendar className="mr-2 h-3.5 w-3.5" /> Book the next visit
            </DropdownMenuItem>
          )}
          {!isCancelled && mayManage && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => { onOpenChange(false); onCancel(appointment.id, !!appointment.isWalkIn); }} className="min-h-11 text-[14px] font-medium text-destructive focus:text-destructive">
                <AlertTriangle className="mr-2 h-3.5 w-3.5" /> Cancel the visit
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  // Who sent this new client: one of the business's partners (RX-03 F1) or someone on the team (F2).
  const sentBy = (appointment as any)?.sentBy;
  const SentLine = (sentBy?.kind === 'partner' || sentBy?.kind === 'team') && sentBy.name ? (
    <div className="mx-4 mt-2 rounded-2xl px-4 py-3 text-[13px]" style={{ background: 'var(--surface-soft)', color: 'var(--ink)' }}>
      <span className="font-semibold">Sent by {String(sentBy.name)}</span>{sentBy.kind === 'team' ? ', on your team' : ', one of your partners'}. New client.
    </div>) : null;
  const OfferLine = ((appointment as any)?.pendingDiscountCode || (appointment as any)?.renterOfferLine) ? (
    <div className="mx-4 mt-2 rounded-2xl px-4 py-3 text-[13px] font-semibold" style={{ background: 'var(--ok-soft)', color: 'var(--ok-ink)' }}>
      {(appointment as any).pendingDiscountCode
        ? <>Offer at checkout: code <span className="font-semibold">{(appointment as any).pendingDiscountCode}</span>. It’s applied when you check them out.</>
        : <>Offer to honor: {(appointment as any).renterOfferLine}</>}
    </div>) : null;

  // ── The visit as its own page (phones) ─────────────────────────────────────
  // No sliding panel and no pop-up menus: Back returns to the planner, the next step is a big button at the bottom, and
  // everything else is a full row on More.
  const firstName = String(client?.name || appointment?.clientName || 'them').split(' ')[0];
  // Others booked in the same group, still to come and not started: a move can take just this person or everyone.
  const groupOthers = (appointment as any)?.groupId ? (allAppointments || []).filter((x: any) => x.groupId === (appointment as any).groupId && x.id !== appointment.id
    && !['cancelled', 'declined', 'completed', 'no_show', 'servicing', 'ready_for_checkout', 'checked_out', 'paid'].includes(String(x.status)) && !x.actualStartTime && x.checkInStatus !== 'arrived') : [];
  const msOf = (v: any) => (v?.toDate ? v.toDate().getTime() : typeof v === 'object' && v && 'seconds' in v ? Number(v.seconds) * 1000 : Date.parse(String(v || '')));
  const lengthLine = (() => { const m = Math.round((msOf(appointment?.endTime) - msOf(appointment?.startTime)) / 60000); if (!Number.isFinite(m) || m <= 0) return ''; const h = Math.floor(m / 60), r = m % 60; return `about ${h ? `${h} hour${h === 1 ? '' : 's'}` : ''}${h && r ? ' ' : ''}${r ? `${r} minutes` : ''}`; })();
  const isWalkInVisit = String(appointment?.id || '').startsWith('apt-walkin-');
  const copyVisitLink = async () => { const url = `${window.location.origin}/planner?visit=${encodeURIComponent(String(appointment.id))}`; try { await navigator.clipboard.writeText(url); toast({ title: 'Link copied' }); } catch { window.prompt('Link to this visit', url); } };
  type PageRow = { key: string; label: string; sub?: string; tone?: 'amber' | 'red'; onClick?: () => void; href?: string };
  const ROW_ICON: Record<string, string> = { move: 'move', next: 'cal', addon: 'plus', handoff: 'user', send: 'msg', email: 'mail', call: 'phone', text: 'msg', profile: 'user', print: 'print', link: 'copy', issue: 'flag', cancel: 'flag' };
  const pageRows: PageRow[] = [
    ...(!isCancelled && !isCompleted && mayManage ? [{ key: 'move', label: 'Move to another time', sub: 'Only times that fit are shown', onClick: () => { setMoreOpen(false); setMoveOpen(true); } }] : []),
    ...(!isCancelled && onBookNewForClient ? [{ key: 'next', label: 'Book the next visit', onClick: () => onBookNewForClient(client.id) }] : []),
    ...(appointment.status === 'servicing' ? [{ key: 'addon', label: 'Add something', sub: `An add-on, with ${firstName}’s yes`, onClick: () => setAddOnOpen(true) },
      // (Working as one person: nobody else to hand it to.)
      ...(othersTake ? [{ key: 'handoff', label: 'Hand off to someone else', sub: 'Another provider finishes the visit', onClick: () => setIsHandoffOpen(true) }] : [])] : []),
    ...(!isCancelled && mayMessage ? [{ key: 'send', label: `Send ${firstName} something`, sub: 'Forms, a photo request, running late', onClick: () => setSendOpen(true) }] : []),
    ...(client.email ? [{ key: 'email', label: `Email ${firstName}`, sub: 'From your own email', href: `mailto:${client.email}` }] : []),
    ...(client.phone ? [{ key: 'call', label: `Call ${firstName}`, sub: safeFormatPhone(client.phone), href: `tel:${client.phone}` }] : []),
    ...(client.phone ? [{ key: 'text', label: `Text ${firstName}`, sub: 'From your own phone', href: `sms:${client.phone}` }] : []),
    { key: 'profile', label: `${firstName}’s profile`, sub: 'Past visits, notes and forms', href: `/clients/${client.id}` },
    ...(onPrintTicket ? [{ key: 'print', label: 'Print the ticket', onClick: () => onPrintTicket(appointment) }] : []),
    ...(!isWalkInVisit ? [{ key: 'link', label: 'Copy a link to this visit', onClick: () => { void copyVisitLink(); } }] : []),
    ...(onReportIssue && !isCancelled && !isCompleted ? [{ key: 'issue', label: 'Report a problem', sub: 'A manager hears about it', tone: 'amber' as const, onClick: () => onReportIssue(appointment) }] : []),
    ...(!isCancelled && onCancel && mayManage ? [{ key: 'cancel', label: 'Cancel the visit', sub: 'Asks first, with any fee shown', tone: 'red' as const, onClick: () => { onOpenChange(false); onCancel(appointment.id, !!appointment.isWalkIn); } }] : []),
  ];
  const startWhy = complianceInfo.healthPendingForms.length > 0 ? 'The intake form is needed before starting.' : depositActuallyMissing ? 'The deposit is needed before starting.' : 'Forms are still to be signed before starting.';
  const primary: { label: string; onClick?: () => void; href?: string; disabled?: boolean } | null =
    canStart ? { label: 'Start', onClick: () => onStartService(appointment.id), disabled: startDisabled }
    : canFinish ? { label: 'Finished', onClick: () => onFinishService(appointment) }
    : appointment.status === 'ready_for_checkout' && can('checkout.take') ? { label: 'Take payment', href: `/pos?checkout_id=${encodeURIComponent(String(appointment.id))}` }
    : isCancelled && onRebook ? { label: 'Rebook', onClick: () => onRebook(appointment) }
    : isCompleted && onBookNewForClient ? { label: 'Book the next visit', onClick: () => onBookNewForClient(client.id) }
    : null;
  const pill = 'flex h-[50px] items-center justify-center rounded-full px-5 text-[15px] font-semibold';
  // The page's header: when and with whom ("4:45 to 5:45 PM, with Mia", with the day when it isn't today), then its state.
  const pageWhen = (() => { try { const s0 = new Date(msOf(appointment.startTime)), e0 = new Date(msOf(appointment.endTime || appointment.startTime)); const prov = (staff || []).find((x: any) => x.id === appointment.staffId);
    const sameDay = new Date().toDateString() === s0.toDateString();
    return `${sameDay ? '' : `${format(s0, 'EEE, MMM d')}, `}${timeSpan(s0, e0)}${prov?.name ? `, with ${String(prov.name).split(' ')[0]}` : ''}`; } catch { return ''; } })();
  const pageChips = (() => { const st = stateOf(appointment, service);
    const before = (allAppointments || []).filter((x: any) => x.clientId === appointment.clientId && x.status === 'completed' && x.id !== appointment.id).length;
    const chip = (t: string, c?: string) => <span key={t} className="rounded-full px-2.5 py-0.5 text-[12px] font-semibold" style={c ? { background: `color-mix(in srgb, ${c} 12%, transparent)`, color: c } : { background: 'var(--soft)', color: 'var(--ink)' }}>{t}</span>;
    return [chip(st.word, st.color), before === 0 ? chip('First visit', 'var(--accent)') : chip(`${before} visit${before === 1 ? '' : 's'} before`),
      client.activeMembershipId ? chip('Member') : null, client.status === 'banned' ? chip('Banned', 'var(--warn-ink)') : null, client.hasOpenDispute ? chip('Open dispute', 'var(--warn-ink)') : null, Number(totalStoreCreditAvailable) > 0 ? chip(`$${Number(totalStoreCreditAvailable).toFixed(2).replace(/\.00$/, '')} store credit`, 'var(--ok-ink)') : null]; })();
  const rowTone = (t?: 'amber' | 'red') => (t === 'red' ? 'var(--bad-ink)' : t === 'amber' ? 'var(--warn-ink)' : 'var(--ink)');
  const PhonePage = (
    <div className="flex min-h-0 flex-1 flex-col" style={{ background: 'var(--paper)', color: 'var(--ink)' }}>
      <div className="flex-shrink-0 border-b px-3.5 pb-3" style={{ borderColor: 'var(--line)', paddingTop: 'max(8px, env(safe-area-inset-top))' }}>
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => (moveOpen ? setMoveOpen(false) : moreOpen ? setMoreOpen(false) : onOpenChange(false))} aria-label={moreOpen || moveOpen ? 'Back to the visit' : 'Back to the planner'}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border" style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}>
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.02em]">{moveOpen ? `Move ${client.name}` : client.name}</h1>
            <p className="truncate text-[13px]" style={{ color: 'var(--muted)' }}>{moveOpen ? [service?.name || appointment.serviceName, lengthLine].filter(Boolean).join(', ') : moreOpen ? 'Everything for this visit' : pageWhen}</p>
          </div>
          {!moreOpen && !moveOpen && elapsedLabel(appointment) && <span className="shrink-0 text-[17px] font-semibold tabular-nums" style={{ color: stateOf(appointment, service).over ? 'var(--warn-ink)' : 'var(--ink)' }} aria-label="Time so far">{elapsedLabel(appointment)}</span>}
        </div>
        {!moreOpen && !moveOpen && <>
          <div className="mt-2.5 flex flex-wrap gap-1.5">{pageChips}</div>
          <nav className="-mx-3.5 mt-2.5 flex gap-2 overflow-x-auto px-3.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Visit sections">{([['now', 'Now'], ['client', 'Client'], ['service', 'Service'], ['money', 'Money'], ['history', 'History']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={visitTab === k} onClick={() => setVisitTab(k)} className="flex min-h-11 shrink-0 items-center rounded-full border px-4 text-[13.5px] font-semibold" style={{ background: 'var(--paper)', borderColor: visitTab === k ? 'var(--ink)' : 'var(--line)', boxShadow: visitTab === k ? 'inset 0 0 0 0.5px var(--ink)' : undefined }}>{l}</button>)}</nav>
        </>}
      </div>
      {moveOpen
        ? <RescheduleAppointmentDialog inline open onOpenChange={(o: boolean) => { if (!o) setMoveOpen(false); }} appointment={appointment} client={client} tenant={selectedTenant} tenantId={tenantId}
            actorName={currentUser?.displayName || 'Staff'} actorId={currentUser?.uid || 'system'} isMobile groupOthers={groupOthers} onRescheduled={() => onOpenChange(false)} />
        : moreOpen
        ? <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
            <div className="overflow-hidden rounded-[20px] border" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              {pageRows.map((r, i) => { const inner = <><span style={{ color: rowTone(r.tone) }}><Icon k={ROW_ICON[r.key] || 'list'} /></span><span className="min-w-0 flex-1"><span className="block text-[15.5px] font-semibold" style={{ color: rowTone(r.tone) }}>{r.label}</span>{r.sub && <span className="block text-[12.5px]" style={{ color: 'var(--muted)' }}>{r.sub}</span>}</span><ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" /></>;
                const cls = 'flex min-h-[58px] w-full items-center gap-3 px-3.5 py-2.5 text-left'; const st = i ? { borderTop: '1px solid var(--line)' } : undefined;
                return r.href ? (r.href.startsWith('/') ? <Link key={r.key} href={r.href} className={cls} style={st}>{inner}</Link> : <a key={r.key} href={r.href} className={cls} style={st}>{inner}</a>)
                  : <button key={r.key} type="button" onClick={r.onClick} className={cls} style={st}>{inner}</button>; })}
            </div>
          </div>
        : <>{SentLine}{OfferLine}{SheetBody}</>}
      {!moreOpen && !moveOpen && <div className="flex-shrink-0 border-t px-4 pt-3" style={{ borderColor: 'var(--line)', background: 'var(--paper)', paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }}>
        {primary?.disabled && <p className="pb-2 text-[13px]" style={{ color: 'var(--warn-ink)' }}>{startWhy}</p>}
        <div className="flex gap-2">
          {primary && (primary.href
            ? <Link href={primary.href} className={cn(pill, 'flex-1')} style={{ background: 'var(--ink)', color: 'var(--paper)' }}>{primary.label}</Link>
            : <button type="button" onClick={primary.onClick} disabled={primary.disabled} className={cn(pill, 'flex-1 disabled:opacity-45')} style={{ background: 'var(--ink)', color: 'var(--paper)' }}>{primary.label}</button>)}
          <button type="button" onClick={() => setMoreOpen(true)} className={cn(pill, 'border', primary ? '' : 'flex-1')} style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}>More</button>
        </div>
      </div>}
    </div>
  );

  return (
    <>
      {asPage ? PhonePage : <Sheet open={open} onOpenChange={onOpenChange} modal={!(inset > 0 && !isMobile)}>
        <SheetContent
          side={isMobile ? 'bottom' : 'right'} inset={isMobile ? 0 : inset}
          className={cn(
            'cf-settings cf-legacy flex flex-col p-0 border-none bg-background shadow-2xl overflow-hidden',
            isMobile ? 'h-[94dvh] rounded-t-[2.5rem] w-full' : 'sm:max-w-lg md:max-w-xl'
          )}
        >
          <SettingsStyle />
          <SheetHeader className="border-b bg-muted/5 flex-shrink-0 p-4 md:p-5">
            {isMobile && <div className="w-10 h-1 bg-muted-foreground/20 rounded-full mx-auto mb-3" />}
            <SheetTitle className="sr-only">Session Details for {client.name}</SheetTitle>
            <SheetDescription className="sr-only">Appointment {ticketId}</SheetDescription>
            {IdentityHeader}
            <nav className="mt-3 flex gap-1 overflow-x-auto" role="tablist" aria-label="Visit sections">{([['now', 'Now'], ['client', 'Client'], ['service', 'Service'], ['money', 'Money'], ['history', 'History']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={visitTab === k} onClick={() => setVisitTab(k)} className="min-h-11 shrink-0 rounded-full px-4 text-[13px] font-semibold" style={visitTab === k ? { background: 'var(--ink)', color: '#fff' } : { background: 'var(--soft)' }}>{l}</button>)}
              {appointment?.id && !String(appointment.id).startsWith('apt-walkin-') && <button type="button" onClick={async () => { const url = `${window.location.origin}/planner?visit=${encodeURIComponent(String(appointment.id))}`; try { await navigator.clipboard.writeText(url); } catch { window.prompt('Link to this visit', url); } }} className="ml-auto min-h-11 shrink-0 rounded-full px-3 text-[13px] font-semibold" style={{ color: 'var(--muted)' }} aria-label="Copy a link to this visit">Copy link</button>}</nav>
          </SheetHeader>
          {SentLine}{OfferLine}
          {SheetBody}
          {ActionBar}
        </SheetContent>
      </Sheet>}

      <AddAndConfigurePartsDialog
        open={isAddAndConfigureOpen}
        onOpenChange={setIsAddAndConfigureOpen}
        onConfirm={handleAddAndConfigureConfirm}
        allAddOns={(allServices || []).filter(s => s.type === 'addon' && (service?.compatibleAddOnIds || []).includes(s.id))}
        initialSelected={currentAddOns}
        staff={staff || []}
        defaultStaffId={appointment.staffId || ''}
        leadService={service}
        existingOverrides={appointment.checkoutState?.serviceStaffOverrides}
        existingConcurrentIds={appointment.checkoutState?.concurrentServiceIds}
      />

      {!asPage && <RescheduleAppointmentDialog
        open={isRescheduleOpen}
        onOpenChange={setIsRescheduleOpen}
        appointment={appointment}
        client={client}
        tenant={selectedTenant}
        tenantId={tenantId}
        actorName={currentUser?.displayName || 'Staff'}
        actorId={currentUser?.uid || 'system'}
        isMobile={isMobile}
        groupOthers={groupOthers}
        onRescheduled={() => onOpenChange(false)}
      />}

      <SendToClient open={sendOpen} onClose={() => setSendOpen(false)} appointment={appointment} service={service} client={client} tenant={selectedTenant} forms={consentForms || []}
        onSendRequests={async (items) => { await handleSendRequirements({ currentPhoto: items.includes('photo_current'), inspo: items.includes('inspo') }); setSendOpen(false); }}
        onSendKind={sendKind} onRunningLate={maySayLate ? runningLate : undefined} />
      {reqFirst && <OpenFirstSheet title="Their message" onClose={() => setReqFirst(null)}>
        <OpenFirst load={() => sendRequestLink({ items: reqFirst.items, reason: 'requirements', preview: true })} savedName={reqFirst.items.length ? 'What’s still needed' : 'Their visit link'}
          onDone={(t) => { setReqFirst(null); if (t) toast({ title: 'Sent', description: t }); }}
          send={async (text, via) => { const out = await sendRequestLink({ items: reqFirst.items, reason: 'requirements', text, ...(via ? { channels: via } : {}) }); return out.ok ? { ok: true, said: `${out.smsSent && out.emailSent ? 'Texted and emailed' : out.smsSent ? 'Texted' : 'Emailed'} to ${client?.name || 'the client'}.` } : { ok: false, error: String(out.reason || 'That didn’t send. Please try again.') }; }}
          noContact={{ text: 'We can’t reach them by message. The link is ready below to copy and send yourself.', label: 'Done', run: async () => ({ ok: true }) }}
          note="If you close this, nothing is sent; the link is ready below to copy." />
      </OpenFirstSheet>}
      {quickMsg && tenantId && <QuickMessageFirst tenantId={tenantId} appointmentId={String(appointment.id)} clientName={String(client?.name || appointment.clientName || '')} kind={quickMsg}
        opens={opensFirstFor(selectedTenant, role, currentUser?.uid)} onClose={() => setQuickMsg(null)}
        onSaid={(ok, said) => toast(ok ? { title: 'Sent', description: said } : { variant: 'destructive', title: 'Not sent', description: said })} />}
      {payLinkShown && tenantId && <PayLinkSheet tenantId={tenantId} appointment={appointment} clientName={String(client?.name || appointment.clientName || '')}
        opens={opensFirstFor(selectedTenant, role, currentUser?.uid)} mayResend={can('messages.money')} onClose={() => setPayLinkShown(false)}
        onSaid={(ok, said) => toast(ok ? { title: 'Payment link', description: said } : { variant: 'destructive', title: 'Not done', description: said })} />}
      {earlyOpen && tenantId && <ComeEarlierFirst tenantId={tenantId} appointmentId={String(appointment.id)} clientName={String(client?.name || appointment.clientName || '')}
        opens={opensFirstFor(selectedTenant, role, currentUser?.uid)} onClose={() => setEarlyOpen(false)}
        onSaid={(ok, said) => toast(ok ? { title: 'Asked', description: said } : { variant: 'destructive', title: 'Not sent', description: said })} />}
      {lateFirst && tenantId && <ProviderLateFirst tenantId={tenantId} ask={lateFirst} onClose={() => setLateFirst(null)} onSent={(r) => lateToast(r, lateFirst.minutes)} />}
      {addOnOpen && firestore && tenantId && <MidServiceAddOnSheet apt={appointment} service={service} allServices={allServices || []} allStaff={staff || []} allShifts={[]} tenantId={tenantId} firestore={firestore} currentStaffId={appointment.staffId} onClose={() => setAddOnOpen(false)} />}
      <MidServiceHandoffDialog
        open={isHandoffOpen}
        onOpenChange={setIsHandoffOpen}
        appointment={appointment}
        service={service}
        currentAddOns={currentAddOns}
        staff={staff || []}
        tenantId={tenantId!}
        firestore={firestore}
        currentUser={currentUser}
      />

      {appointment.inspirationPhotoUrl && isMarkupOpen && (
        <ImageMarkupDialog
          open={isMarkupOpen}
          onOpenChange={setIsMarkupOpen}
          imageUrl={appointment.inspirationPhotoUrl}
          onSave={handleMarkupSave}
          title={`Mapping for ${client.name}`}
        />
      )}

      <Dialog open={!!expandedImage} onOpenChange={(val) => !val && setExpandedImage(null)}>
        <DialogContent className="max-w-fit p-0 border-none bg-transparent shadow-none overflow-hidden flex items-center justify-center">
          <DialogHeader className="sr-only">
            <DialogTitle>Full Size Image</DialogTitle>
            <DialogDescription>Full screen preview{lightboxImages.length > 1 ? ', use arrow keys or the on-screen buttons to browse' : ''}</DialogDescription>
          </DialogHeader>
          <div
            className="relative rounded-[2.5rem] overflow-hidden border-4 border-white/20 shadow-2xl bg-black/40 backdrop-blur-xl max-w-[95vw] max-h-[95vh]"
            onKeyDown={(e) => {
              if (lightboxImages.length <= 1) return;
              if (e.key === 'ArrowRight') { const next = (lightboxIndex + 1) % lightboxImages.length; setLightboxIndex(next); setExpandedImage(lightboxImages[next].url); }
              if (e.key === 'ArrowLeft') { const prev = (lightboxIndex - 1 + lightboxImages.length) % lightboxImages.length; setLightboxIndex(prev); setExpandedImage(lightboxImages[prev].url); }
            }}
            tabIndex={0}
          >
            {expandedImage && <img src={expandedImage} alt={lightboxImages[lightboxIndex]?.name || 'Expanded'} className="block max-w-full max-h-[90vh] object-contain" />}

            {lightboxImages.length > 1 && (
              <>
                <button
                  onClick={() => { const prev = (lightboxIndex - 1 + lightboxImages.length) % lightboxImages.length; setLightboxIndex(prev); setExpandedImage(lightboxImages[prev].url); }}
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 hover:bg-black/70 flex items-center justify-center text-white transition-colors"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  onClick={() => { const next = (lightboxIndex + 1) % lightboxImages.length; setLightboxIndex(next); setExpandedImage(lightboxImages[next].url); }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 hover:bg-black/70 flex items-center justify-center text-white transition-colors"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
                <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-black/50 rounded-full px-3 py-1">
                  <p className="text-[12px] font-bold text-white">{lightboxIndex + 1} / {lightboxImages.length}</p>
                </div>
              </>
            )}

            {expandedImage && (
              <a
                href={expandedImage}
                download={lightboxImages[lightboxIndex]?.name || undefined}
                target="_blank"
                rel="noreferrer"
                className="absolute bottom-3 right-3 w-11 h-11 rounded-full bg-black/50 hover:bg-black/70 flex items-center justify-center text-white transition-colors"
                title="Download"
              >
                <Download className="w-4 h-4" />
              </a>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};
