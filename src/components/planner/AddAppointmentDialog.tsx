'use client';

import { minusFree, providerFreeOffsets } from '@/lib/availability';
import { hasRealCard } from '@/lib/card-on-file';
import { getAuth } from 'firebase/auth';
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import { Card, CardContent } from '../ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Progress } from '@/components/ui/progress';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { 
  Calendar as CalendarIcon, 
  PlusCircle, 
  ChevronLeft, 
  ChevronRight, 
  User, 
  Award, 
  Clock, 
  Users, 
  Sparkles, 
  ArrowRight, 
  Check, 
  Search,
  ShieldCheck,
  CreditCard,
  Zap,
  Landmark,
  Wallet,
  CheckCircle2,
  Repeat,
  Info,
  Unlock,
  UserPlus,
  Loader,
  Smartphone,
  Mail,
  Cake,
  Star,
  FileImage,
  Workflow
} from 'lucide-react';
import { cn, safeNumber } from '@/lib/utils';
import { computeDepositCents, resolveRebookDeposit, isPoorHistory, resolveBookingPlan } from '@/lib/deposit-policy';
import { onNoDepositList } from '@/lib/no-deposit';
import { type Client, type Service, type Appointment, type Staff, type PricingTier } from '@/lib/data';
import { format, setHours, setMinutes, startOfDay, areIntervalsOverlapping, addMinutes, startOfWeek, addDays, subWeeks, addWeeks, eachDayOfInterval, isSameDay, isBefore, isToday, parseISO, endOfDay, subMinutes, differenceInMinutes } from 'date-fns';
import { weekFor } from '@/lib/time-off';
import { nanoid } from 'nanoid';
import { useForm, Controller, FormProvider } from 'react-hook-form';
import { Switch } from '../ui/switch';
import { useToast } from '@/hooks/use-toast';
import { useFirebase, useUser } from '@/firebase';
import { useTenant } from '@/context/TenantContext';
import { useInventory } from '@/context/InventoryContext';
import { useAppointmentsOnDay } from '@/hooks/use-appointments';
import { useClient, useClientSearch, useDebounced } from '@/hooks/use-clients';
import { collection, doc, writeBatch, increment, arrayUnion, query, where, getDocs } from 'firebase/firestore';
import { Badge } from '../ui/badge';
import { motion, AnimatePresence } from 'framer-motion';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { PhoneInput } from '../ui/phone-input';
import { ImageUpload } from '../shared/ImageUpload';
import { isCertified } from '@/lib/availability';
import { certWarning } from '@/lib/certification';
import { unpaidFeeRuleOf } from '@/lib/booking-policies';
import { StripeTerminalProvider, useTerminalOptional } from '@/components/pos/StripeTerminalProvider';
import { ReaderPanel } from '@/components/pos/ReaderPanel';
import { DESK_CSS } from '@/components/pos/desk/kit';
import { goneForToday } from '@/lib/team-member';

/** Hands the card reader's controls (inside its provider) to the booking screen that takes the deposit. */
function ReaderBridge({ into }: { into: React.MutableRefObject<any> }) {
  const t = useTerminalOptional();
  useEffect(() => { into.current = t; });
  useEffect(() => () => { into.current = null; }, [into]);
  return null;
}

// How a deposit paid at the desk came in, for the books.
const DESK_VIA: { id: 'cash' | 'terminal' | 'other'; label: string }[] = [{ id: 'terminal', label: 'Card machine' }, { id: 'cash', label: 'Cash' }, { id: 'other', label: 'Other' }];

const safeDate = (val: any): Date => {
    let d: Date;
    if (!val) d = new Date();
    else if (val instanceof Date) d = val;
    else if (typeof val === 'string') {
        try { d = parseISO(val); } catch { d = new Date(val); }
    }
    else if (typeof val === 'object' && 'seconds' in val) d = new Date(val.seconds * 1000);
    else d = new Date(val);
    // Never return an Invalid Date — date-fns format() and
    // areIntervalsOverlapping() THROW on them and crash the whole page.
    return Number.isNaN(d.getTime()) ? new Date(0) : d;
};

const timeStringToDate = (timeStr: string, date: Date): Date => {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    if (!timeStr) return d;
    const [time, period] = timeStr.split(' ');
    let [hours, minutes] = time.split(':').map(Number);
    if (period === 'PM' && hours < 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
    d.setHours(hours, minutes);
    return d;
}

/**
 * Recursively removes any keys with undefined values from an object.
 * Firestore does not support undefined values in payloads.
 */
const sanitizeForFirestore = (obj: any): any => {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  return Object.fromEntries(
    Object.entries(obj)
      .filter(([_, v]) => v !== undefined)
      .map(([k, v]) => [k, sanitizeForFirestore(v)])
  );
};

type Step = 'details' | 'timing' | 'deposit' | 'success';

export const AddAppointmentDialog: React.FC<any> = ({ open, onOpenChange, client: initialClient, appointmentToRebook, preset }) => {   // preset: { date, time: 'HH:mm', staffId } from "Book here" on a gap
  const isMobile = useIsMobile();
  const { firestore } = useFirebase();
  const { user } = useUser();
  const { selectedTenant, role } = useTenant();
  const { services, staff, pricingTiers, scheduleProfiles, events: eventsFromDB } = useInventory();
  const { toast } = useToast();
  const tenantId = selectedTenant?.id;

  const [step, setStep] = useState<Step>('details');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [assignedStaffId, setAssignedStaffId] = useState<string | null>(null);
  const [clientSearch, setClientSearch] = useState('');
  const [checkInToken, setCheckInToken] = useState('');
  const [inspirationPhotoUrl, setInspirationPhotoUrl] = useState('');
  const [showAllSlots, setShowAllSlots] = useState(false);
  // The deposit, taken on the shop's card reader (when it has one) or paid at the desk another way.
  const readerRef = React.useRef<any>(null);
  const [deskVia, setDeskVia] = useState<'cash' | 'terminal' | 'other'>('terminal');
  const hasStripe = !!(selectedTenant as any)?.stripeAccountId;
  const isManagerRole = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase());

  const methods = useForm({
    defaultValues: {
        clientId: '',
        newClientName: '',
        newClientEmail: '',
        newClientPhone: '',
        serviceId: '',
        staffId: 'any',
        selectedTierId: 'any',
        date: new Date(),
        startTime: '',
        addOnIds: [] as string[],
        overrideBusinessHours: false,
        paymentMethod: 'card_on_file',
    }
  });

  const { register, control, watch, reset, setValue, trigger, handleSubmit } = methods;

  useEffect(() => {
    if (open) {
        setStep('details');
        setIsSubmitting(false);
        setAssignedStaffId(null);
        setClientSearch('');
        setCheckInToken('');
        setInspirationPhotoUrl('');
        setShowAllSlots(selectedTenant?.tightSchedulingEnabled === false);
        
        const staffDefault = (role === 'staff' && user) ? user.uid : (appointmentToRebook ? (appointmentToRebook.staffId || 'any') : 'any');
        reset({
            clientId: initialClient?.id || appointmentToRebook?.clientId || '',
            newClientName: '',
            newClientEmail: '',
            newClientPhone: '',
            serviceId: preset?.serviceId || (appointmentToRebook ? appointmentToRebook.serviceId : ''),
            staffId: preset?.staffId || staffDefault,
            selectedTierId: 'any',
            date: preset?.date || (appointmentToRebook ? safeDate(appointmentToRebook.startTime) : new Date()),
            startTime: preset?.time || (appointmentToRebook ? (() => { try { return format(safeDate(appointmentToRebook.startTime), 'HH:mm'); } catch { return ''; } })() : ''),
            addOnIds: appointmentToRebook ? (appointmentToRebook.addOnIds || []) : [],
            overrideBusinessHours: false,
            paymentMethod: 'card_on_file',
        });
    }
  }, [open, initialClient, appointmentToRebook, reset, role, user, selectedTenant]);

  const watchClientId = watch('clientId');
  const watchServiceId = watch('serviceId');
  const watchStaffId = watch('staffId');
  const watchDate = watch('date');
  const { appointments: appointmentsFromDB } = useAppointmentsOnDay(open ? watchDate : null);   // only the chosen day, for slots and load
  const watchStartTime = watch('startTime');
  const watchTierId = watch('selectedTierId');
  const watchOverride = watch('overrideBusinessHours');

  const { client: selectedClientDoc } = useClient(watchClientId && watchClientId !== 'new' ? watchClientId : null);   // just the chosen client
  const selectedClient = selectedClientDoc || undefined;
  const selectedService = useMemo(() => services?.find(s => s.id === watchServiceId), [services, watchServiceId]);
  const publicScheduleProfile = useMemo(() => scheduleProfiles?.find(p => p.isActive), [scheduleProfiles]);

  const qualifiedStaff = useMemo(() => {
    // Required skills, and — when the business blocks uncertified people — certification (lib/certification).
    const certOk = (s: any) => isCertified(selectedService, s.id);
    if (!selectedService?.requiredSkills || selectedService.requiredSkills.length === 0) return (staff || []).filter(certOk);
    return (staff || []).filter(s => selectedService.requiredSkills!.every(skill => (s.skillSet || []).includes(skill)) && certOk(s));
  }, [selectedService, staff]);

  const availableTiersForService = useMemo(() => {
    if (!selectedService?.serviceTiers || selectedService.serviceTiers.length === 0 || !pricingTiers) return [];
    const tiersWithStaff = new Set(qualifiedStaff.map(s => s.pricingTierId).filter(Boolean));
    return selectedService.serviceTiers
        .filter(st => tiersWithStaff.has(st.tierId))
        .map(st => ({
            ...st,
            name: pricingTiers.find(pt => pt.id === st.tierId)?.name || 'Tier'
        }));
  }, [selectedService, qualifiedStaff, pricingTiers]);
  
  const weekStart = useMemo(() => startOfWeek(watchDate, { weekStartsOn: 0 }), [watchDate]);
  const weekDays = useMemo(() => eachDayOfInterval({ start: weekStart, end: addDays(weekStart, 6) }), [weekStart]);

  const timeSlots = useMemo(() => {
    if (!selectedService || !watchDate || !publicScheduleProfile || !staff || !services || !appointmentsFromDB) return [];
    const bookingInterval = publicScheduleProfile.bookingSlotInterval || 15;
    const dayName = format(watchDate, 'eeee').toLowerCase();
    
    let staffToAudit = watchStaffId === 'any' ? qualifiedStaff : qualifiedStaff.filter(s => s.id === watchStaffId);
    if (watchStaffId === 'any' && watchTierId !== 'any') {
        staffToAudit = staffToAudit.filter(s => s.pricingTierId === watchTierId);
    }

    const options: Set<string> = new Set();
    const isTightScheduling = !!selectedTenant?.tightSchedulingEnabled && !showAllSlots;
    const isMorningAnchor = !!selectedTenant?.morningAnchorEnabled && !showAllSlots;

    staffToAudit.forEach(staffMember => {
        let workingHours;
        const staffDaySchedule = (weekFor(staffMember, format(watchDate, 'yyyy-MM-dd')) as any)?.[dayName];   // (new hours from a date count from it)
        if (staffDaySchedule?.enabled) workingHours = staffDaySchedule;
        else if (staffDaySchedule && !staffDaySchedule.enabled && !watchOverride) return;
        else workingHours = publicScheduleProfile?.week?.[dayName];
        
        const dayStartWithBusinessHours = watchOverride ? startOfDay(watchDate) : timeStringToDate(workingHours?.start || '09:00 AM', watchDate);
        const dayEndWithBusinessHours = watchOverride ? endOfDay(watchDate) : timeStringToDate(workingHours?.end || '05:00 PM', watchDate);
        
        if (!watchOverride && (!workingHours || !workingHours.enabled)) return;

        const busyIntervals: { start: Date, end: Date, padBefore: number, padAfter: number }[] = [];
        appointmentsFromDB.filter(apt => isSameDay(safeDate(apt.startTime), watchDate) && apt.staffId === staffMember.id && apt.status !== 'cancelled').forEach(apt => {
            const aptService = services.find(s => s.id === apt.serviceId);
            const bStart = safeDate(apt.startTime), bEnd = safeDate(apt.endTime);
            if (bStart > bEnd) return; // malformed window — never crash the grid over it
            // Processing time the provider isn't needed for doesn't block them (same rule as online booking).
            minusFree({ start: subMinutes(bStart, aptService?.padBefore || 0), end: addMinutes(bEnd, aptService?.padAfter || 0) }, bStart, providerFreeOffsets(aptService))
              .forEach((part) => busyIntervals.push({ start: part.start, end: part.end, padBefore: 0, padAfter: 0 }));
        });

        (eventsFromDB || []).filter(evt => isSameDay(safeDate(evt.startTime), watchDate) && evt.type === 'blocked' && (!evt.staffIds || evt.staffIds.includes('all') || evt.staffIds.includes(staffMember.id))).forEach(evt => {
            const eStart = safeDate(evt.startTime), eEnd = safeDate(evt.endTime);
            if (eStart > eEnd) return;
            busyIntervals.push({ start: eStart, end: eEnd, padBefore: 0, padAfter: 0 });
        });

        let currentTime = dayStartWithBusinessHours;
        const now = new Date();
        if (isToday(watchDate)) {
            const minSinceStart = (now.getHours() * 60) + now.getMinutes();
            const busStartMin = (dayStartWithBusinessHours.getHours() * 60) + dayStartWithBusinessHours.getMinutes();
            const skip = Math.ceil((minSinceStart - busStartMin) / bookingInterval);
            if (skip > 0) currentTime = addMinutes(dayStartWithBusinessHours, skip * bookingInterval);
        }
        
        while (currentTime < dayEndWithBusinessHours) {
            const totalServiceDuration = selectedService.duration + (selectedService.padBefore || 0) + (selectedService.padAfter || 0);
            const potentialEnd = addMinutes(currentTime, totalServiceDuration);
            if (potentialEnd > dayEndWithBusinessHours) break;

            const mineParts = minusFree({ start: currentTime, end: potentialEnd }, addMinutes(currentTime, selectedService.padBefore || 0), providerFreeOffsets(selectedService));
            const isOverlapping = busyIntervals.some((interval) => {
                const intervalStartWithPad = subMinutes(interval.start, interval.padBefore);
                const intervalEndWithPad = addMinutes(interval.end, interval.padAfter);
                return mineParts.some((mine) => areIntervalsOverlapping(mine, { start: intervalStartWithPad, end: intervalEndWithPad }, { inclusive: false }));
            });

            if (!isOverlapping && (watchOverride || (!isToday(watchDate) || !goneForToday(staffMember, isToday)))) {
                const isStartOfDaySlot = isSameDay(currentTime, dayStartWithBusinessHours) && currentTime.getTime() === dayStartWithBusinessHours.getTime();
                const isDayEmpty = busyIntervals.length === 0;

                let allowed = true;

                if (!watchOverride) {
                    if (isMorningAnchor && isDayEmpty && !isStartOfDaySlot) {
                        allowed = false;
                    }

                    if (allowed && isTightScheduling && !isDayEmpty) {
                        const startsAtAnotherEnd = busyIntervals.some(interval => {
                            const prevEndWithPad = addMinutes(interval.end, interval.padAfter);
                            return Math.abs(differenceInMinutes(currentTime, prevEndWithPad)) < 1;
                        });
                        const endsAtAnotherStart = busyIntervals.some(interval => {
                            const nextStartWithPad = subMinutes(interval.start, interval.padBefore);
                            return Math.abs(differenceInMinutes(potentialEnd, nextStartWithPad)) < 1;
                        });
                        
                        if (!isStartOfDaySlot && !startsAtAnotherEnd && !endsAtAnotherStart) {
                            allowed = false;
                        }
                    }
                }

                if (allowed) {
                    options.add(format(currentTime, 'HH:mm'));
                }
            }
            currentTime = addMinutes(currentTime, bookingInterval);
        }
    });
    return Array.from(options).sort();
  }, [watchDate, watchStaffId, watchTierId, qualifiedStaff, selectedService, staff, appointmentsFromDB, eventsFromDB, publicScheduleProfile, services, watchOverride, selectedTenant, showAllSlots]);

 const depositDetails = useMemo(() => {
    if (!selectedService) return null;

    const poorHistory     = isPoorHistory(selectedClient, selectedTenant);
    const guardianActive  = selectedTenant?.guardianProtocolEnabled !== false;
    const isGuardianForced = guardianActive && poorHistory && selectedService.depositType === 'none';

    // A rebook is its own case: the client is at the counter, not online. The
    // shop decides whether that means take it now, skip it, or treat it like
    // any other booking — see resolveRebookDeposit. Guardian still wins.
    const rebook = resolveRebookDeposit(selectedTenant);
    const isRebook = !!appointmentToRebook;
    // Any other booking, and a rebook "treated like any booking": the same plan the server applies (RX-01 S3c), so this
    // says what it will really take — none for a returning client when the business chose that, or the whole price for
    // extra caution, which wins over the rebooking rule too (as Guardian does).
    const plan = resolveBookingPlan({ tenant: selectedTenant, service: selectedService, price: Number(selectedService.price) || 0, client: selectedClient || null, byStaff: true,
      isNewClient: !selectedClient ? true : (selectedClient as any).beenBefore === true ? false : null } as any);
    // (On your no-deposit list, RX-02: the plan, whatever the rebooking rule says.)
    if (!isRebook || rebook.mode === 'same' || plan.fullPayment || onNoDepositList(selectedClient)) {
      if (!(plan.depositCents > 0)) return null;
      return { amount: plan.depositCents / 100, type: plan.fullPayment ? 'full' : selectedService.depositType, isGuardianForced, rebookForced: false, full: !!plan.fullPayment };
    }

    const cents = computeDepositCents({
      service: selectedService,
      price: selectedService.price,
      depositsLive: !!selectedTenant?.depositsLive,
      poorHistory,
      guardianActive,
      isRebook,
      rebook,
    });
    if (cents <= 0) return null;

    const rebookForced = isRebook && rebook.mode === 'always' && !isGuardianForced
      && selectedService.depositType === 'none';

    return { amount: cents / 100, type: selectedService.depositType, isGuardianForced, rebookForced, full: false };
  }, [selectedService, selectedClient, selectedTenant, appointmentToRebook]);
  // A balance the client owes that the shop collects together with the deposit (its unpaid-fee rule).
  const balanceWithDepositCents = depositDetails && unpaidFeeRuleOf(selectedTenant) === 'with_deposit'
    ? Math.max(0, Math.round((Number((selectedClient as any)?.outstandingBalance) || 0) * 100)) : 0;
  // No card saved: the deposit starts as a pay link rather than a card that isn't there.
  useEffect(() => {
    if (step === 'deposit' && methods.getValues('paymentMethod') === 'card_on_file' && !hasRealCard(selectedClient)) setValue('paymentMethod', 'none');
  }, [step, selectedClient, methods, setValue]);

  const steps = useMemo(() => {
    const flow: Step[] = ['details', 'timing'];
    if (depositDetails) flow.push('deposit');
    flow.push('success');
    return flow;
  }, [depositDetails]);

  const currentStepIndex = steps.indexOf(step);

  const handleNext = async () => {
    if (step === 'details') {
        const isNew = watchClientId === 'new';
        const fieldsToValidate: any[] = isNew ? ['newClientName', 'newClientEmail', 'serviceId'] : ['clientId', 'serviceId'];
        const valid = await trigger(fieldsToValidate);
        if (valid) setStep('timing');
    } else if (step === 'timing') {
        if (!watchStartTime) return toast({ variant: 'destructive', title: 'Pick a time', description: 'Choose an open slot to continue.' });
        if (depositDetails) setStep('deposit');
        else finalizeBooking();
    } else if (step === 'deposit') {
        finalizeBooking();
    }
  };

  const handlePrevStep = () => {
    if (currentStepIndex > 0) {
      setStep(steps[currentStepIndex - 1]);
    }
  };

  const finalizeBooking = async () => {
    setIsSubmitting(true);
    const data = methods.getValues();
    const [hours, minutes] = data.startTime.split(':').map(Number);
    const startDateTime = setMinutes(setHours(startOfDay(data.date), hours), minutes);
    const endDateTime = addMinutes(startDateTime, selectedService!.duration);

    // ── v13: try the shared booking engine first — server-side transaction,
    // shared fairness rotation, no double-booking. Remote-payment bookings
    // (status deposit_pending) and any API failure fall through to the
    // legacy direct write below, unchanged.
    // Every booking goes through the shared booking engine (availability, rules,
    // messages, visit link) — never written from the browser. Then the deposit,
    // through the desk's deposit route: charge the card on file, mark it paid,
    // or leave it for the client to pay from the link the engine just sent them.
    const idTok = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
    const auth = { 'Content-Type': 'application/json', ...(idTok ? { Authorization: `Bearer ${idTok}` } : {}) };
    const payLater = !!depositDetails && data.paymentMethod === 'none';
    const viaReader = !!depositDetails && data.paymentMethod === 'reader';
    // The reader has to be ready before anything is booked, so the card can be taken straight after.
    if (viaReader && !['connected', 'busy'].includes(String(readerRef.current?.readerStatus || ''))) {
      toast({ variant: 'destructive', title: 'Connect the card reader first', description: 'Find and connect it under the deposit, or choose another way to take the deposit. Nothing was booked yet.' });
      setIsSubmitting(false);
      return;
    }
    let out: any = null;
    try {
      const res = await fetch('/api/appointments/book', {
        method: 'POST', headers: auth,
        body: JSON.stringify({
          tenantId, source: 'planner',
          serviceId: data.serviceId,
          staffId: data.staffId || 'any',
          startTime: startDateTime.toISOString(),
          client: data.clientId === 'new'
            ? { name: data.newClientName, email: data.newClientEmail, phone: data.newClientPhone }
            : { id: data.clientId },
          inspirationPhotoUrl: inspirationPhotoUrl || undefined,
          // A desk booking waiting for the client's deposit is held for a day, not the online few minutes (and so is one
          // whose deposit goes on the card reader, in case the card doesn't go through).
          ...(payLater || viaReader ? { holdUntil: new Date(Date.now() + 24 * 3600000).toISOString() } : {}),
        }),
      });
      out = await res.json().catch(() => null);
      if (!res.ok || !out?.ok) {
        toast({ variant: 'destructive', title: res.status === 409 ? 'That time was just taken' : 'Not booked', description: out?.error || 'Nothing was saved — please try again.' });
        if (res.status === 409) setStep('timing');
        setIsSubmitting(false);
        return;
      }
    } catch {
      toast({ variant: 'destructive', title: 'Not booked', description: 'We couldn’t reach the booking system — check your connection. Nothing was saved.' });
      setIsSubmitting(false);
      return;
    }
    setAssignedStaffId(out.staffId);
    setCheckInToken(out.checkInToken);
    if (depositDetails && viaReader) {
      // The card on the reader now, for the deposit (and a balance collected with it) as the booking has it: the server
      // sets the amount and records it as the payment is captured (lib/reader-deposit). The screen then confirms it,
      // asking again a few times if the connection drops; the booking is held for a day meanwhile.
      const depCents = Math.max(0, Math.round(Number(out.depositCents) || 0));
      const total = depCents + Math.max(0, Math.round(Number(out.balanceCollectCents) || 0));
      const t = readerRef.current;
      if (depCents <= 0) {
        toast({ title: 'Booked', description: 'This booking doesn’t need a deposit, so nothing was taken on the card reader.' });
      } else {
        const paid: any = t ? await t.collectPayment({ tenantId, clientId: out.clientId || undefined, amountCents: total, description: `Deposit — ${selectedService?.name || 'appointment'}`, appointmentId: out.appointmentId, kind: 'deposit' }).catch((e: any) => ({ ok: false, error: e?.message })) : { ok: false, error: 'The card reader disconnected.' };
        let d: any = paid?.ok && paid.deposit?.ok ? paid.deposit : null;
        for (let i = 0; !d && paid?.paymentIntentId && i < 3; i++) {
          if (i) await new Promise((r) => setTimeout(r, 1500 * i));
          const r = await fetch('/api/appointments/desk-deposit', { method: 'POST', headers: auth, body: JSON.stringify({ tenantId, appointmentId: out.appointmentId, action: 'reader', paymentIntentId: paid.paymentIntentId }) })
            .then(async (x) => ({ status: x.status, ...(await x.json().catch(() => ({}))) })).catch(() => ({ status: 0 }));
          if (r.ok) d = r;
          else if (r.status === 402 || r.status === 409 || r.status === 403) { d = { ok: false, declined: r.status === 402, error: r.error }; break; }
        }
        if (d?.ok && d.paidTwice) toast({ title: 'Deposit paid twice', description: 'The deposit was also paid another way. Both payments are on the booking; refund one from the booking.' });
        else if (d?.ok) toast({ title: 'Deposit taken', description: `$${(total / 100).toFixed(2)} on the card reader${total > depCents ? `: the $${(depCents / 100).toFixed(2)} deposit and the balance they owed` : ''}.` });
        else if (!paid?.paymentIntentId || d?.declined) toast({ variant: 'destructive', title: 'Booked — deposit not taken', description: `${(!paid?.ok && paid?.error) || d?.error || 'The card didn’t go through.'} The time is held for a day: take the deposit from the booking when you’re ready.` });
        else toast({ variant: 'destructive', title: 'Check the booking before taking it again', description: 'The card may have gone through, but we couldn’t confirm it yet. The booking shows the deposit as soon as the payment is confirmed, and taking the deposit from the booking records this payment first instead of charging again.' });
      }
    } else if (depositDetails && !depositDetails.rebookForced && !(Number(out.depositCents) > 0)) {
      // The server asked for nothing after all (a returning client, by the business's rules): nothing taken or sent.
      toast({ title: 'Booked', description: 'No deposit was due for them, by your rules, so nothing was taken or sent.' });
    } else if (depositDetails && !payLater) {
      // Card on file is charged by the server; paid at the desk another way is recorded with its income line, for what the
      // booking asks (the server's amount; a rebook's own deposit when the rebooking rule takes one).
      const action = data.paymentMethod === 'card_on_file' ? 'charge' : 'settled';
      const settleCents = depositDetails.rebookForced ? Math.round(depositDetails.amount * 100) : Math.round(Number(out.depositCents) || 0);
      const d = await fetch('/api/appointments/desk-deposit', { method: 'POST', headers: auth, body: JSON.stringify({ tenantId, appointmentId: out.appointmentId, action, ...(action === 'settled' ? { amountCents: settleCents, via: deskVia, withBalance: true } : {}) }) })
        .then((r) => r.json()).catch(() => ({}));
      if (!d?.ok) toast({ variant: 'destructive', title: 'Booked — deposit not taken', description: `${d?.error || 'The deposit step didn’t go through.'} Take it from the booking when you’re ready.` });
      else if (d.paidTwice || d.viaReader) toast({ variant: 'destructive', title: d.paidTwice ? 'Deposit paid twice' : 'Already paid on the card reader', description: d.message || 'Check the booking before taking anything more.' });
    } else if (payLater) {
      toast({ title: 'Payment link sent', description: `The client got a link to pay ${out.fullPayment ? 'the whole price' : 'their deposit'} and finish up. The time is held for 24 hours.` });
    } else if (!depositDetails && Number(out.depositCents) > 0) {
      // The booking asked for a deposit this screen didn't show (the client's record and the server's own copy of your
      // no-deposit list disagree, or a rule changed meanwhile): said, so the time isn't let go without anyone knowing.
      toast({ variant: 'destructive', title: 'Booked, with a deposit due', description: `The booking asks for $${(Number(out.depositCents) / 100).toFixed(2)}${out.fullPayment ? ', the whole price' : ' as a deposit'}. Take it or send them a link from the booking now, or the time is let go when its hold runs out.` });
    }
    setStep('success');
    setIsSubmitting(false)
  };

  const handleCopyLink = () => {
    if (checkInToken) {
        const link = `${window.location.origin}/check-in/${checkInToken}`;
        navigator.clipboard.writeText(link);
        toast({ title: 'Link copied' });
    }
  };

  // v10 — live "Booking so far" line for the summary rail (desktop) and
  // the compact strip above the footer (mobile). Lucide icons only.
  const SummaryLine = ({ icon: Icon, label, value }: { icon: any; label: string; value?: string | null }) => (
    <div className="flex items-start gap-2.5 py-2.5 border-b border-dashed border-border/60 last:border-0">
        <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Icon className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0">
            <p className="text-[10px] text-muted-foreground">{label}</p>
            <p className={cn('text-[13px] font-semibold truncate', !value && 'text-muted-foreground/40 font-normal')}>{value || 'Not chosen yet'}</p>
        </div>
    </div>
  );

  const STEP_LABELS: Record<string, string> = {
    details: 'Client & service', timing: 'Provider & time', deposit: 'Deposit',
  };

  const SelectionHeader = ({ icon: Icon, title, stepNum }: { icon: any, title: string, stepNum: number }) => (
    <div className="flex items-center gap-3 mb-6 text-left">
        <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
            <Icon className="w-4 h-4" />
        </div>
        <div className="space-y-0.5">
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Step {stepNum}</p>
            <h3 className="text-lg font-semibold tracking-tight text-slate-900">{title}</h3>
        </div>
    </div>
  );

  // Searched on the server as you type (hooks/use-clients): name, email or phone.
  const clientSearchSettled = useDebounced(clientSearch, 200);
  const { clients: filteredClients } = useClientSearch(clientSearchSettled, 10);

  const currentAssignedPro = useMemo(() => staff?.find(s => s.id === assignedStaffId), [staff, assignedStaffId]);

  return (
    <FormProvider {...methods}>
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={isMobile ? "bottom" : "right"} className={cn("cf-settings cf-legacy", "p-0 border-none bg-background flex flex-col shadow-3xl overflow-hidden", isMobile ? "h-[92dvh] rounded-t-[2.5rem]" : "sm:max-w-3xl max-h-[95dvh]")}>
        <SheetHeader className={cn("border-b bg-muted/5 flex-shrink-0 text-left", isMobile ? "p-4 pt-5" : "p-8 pb-6")}>
            <div className="flex items-center gap-3 mb-2 text-left">
                <Sparkles className="w-4 h-4 text-primary" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Front desk booking</span>
            </div>
            <SheetTitle className="text-xl md:text-2xl font-semibold tracking-tight text-slate-900 leading-none">New Appointment</SheetTitle>
            {step !== 'success' && (
                <div className="pt-5 flex gap-1.5">
                    {steps.filter(s => s !== 'success').map((s, i) => {
                        const done = i < currentStepIndex;
                        const active = s === step;
                        return (
                            <button key={s} type="button" onClick={() => { if (done) setStep(s); }}
                                className={cn('flex-1 text-left min-w-0', done ? 'cursor-pointer' : 'cursor-default')}>
                                <div className={cn('h-1 rounded-full mb-1.5 transition-colors', (done || active) ? 'bg-primary' : 'bg-muted')} />
                                <p className={cn('text-[10px] font-medium truncate', active ? 'text-primary' : done ? 'text-muted-foreground' : 'text-muted-foreground/50')}>{STEP_LABELS[s]}</p>
                            </button>
                        );
                    })}
                </div>
            )}
        </SheetHeader>

        <div className="flex-1 flex min-h-0">
        <div className="flex-1 min-w-0 max-w-full overflow-y-auto overscroll-contain">
            <div className="p-4 sm:p-5 md:p-8 pb-10 max-w-full">
                <AnimatePresence mode="wait">
                    {step === 'details' && (
                        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} key="details" className="space-y-10">
                            <SelectionHeader icon={User} title="Client & Service" stepNum={1} />
                            <div className="space-y-8 text-left">
                                <div className="space-y-3">
                                    <Label className="text-[11px] font-medium text-muted-foreground ml-1">Client</Label>
                                    <Controller
                                        name="clientId"
                                        control={control}
                                        render={({ field }) => (
                                            <div className="space-y-4">
                                                <div className="relative">
                                                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground opacity-40" />
                                                    <Input 
                                                        placeholder="Search by name, email, or phone…" 
                                                        value={clientSearch}
                                                        onChange={e => setClientSearch(e.target.value)}
                                                        className="h-12 pl-11 rounded-xl border font-medium text-sm"
                                                    />
                                                </div>
                                                <div className="grid grid-cols-1 gap-2">
                                                    <button 
                                                        type="button"
                                                        onClick={() => { field.onChange('new'); setClientSearch(''); }}
                                                        className={cn(
                                                            "flex items-center gap-3 p-3.5 rounded-xl border transition-all text-left",
                                                            field.value === 'new' ? "border-primary bg-primary/5" : "border-dashed hover:border-primary/20"
                                                        )}
                                                    >
                                                        <div className="p-3 bg-muted rounded-xl shadow-inner"><UserPlus className="w-5 h-5 text-muted-foreground" /></div>
                                                        <span className="font-semibold text-sm">New client</span>
                                                    </button>
                                                    {filteredClients.map(c => {
                                                        const isSel = field.value === c.id;
                                                        const isClientMember = !!(c.activeMembershipId || c.subscription);
                                                        const hasPkg = (c.activePackages?.length || 0) > 0;
                                                        const hasDebt = (c.outstandingBalance || 0) > 0;
                                                        return (
                                                            <button 
                                                                key={c.id}
                                                                type="button"
                                                                onClick={() => { field.onChange(c.id); setClientSearch(''); }}
                                                                className={cn(
                                                                    "flex items-center gap-3 p-3.5 rounded-xl border transition-all text-left",
                                                                    isSel ? "border-primary bg-primary/5" : "border-transparent bg-muted/10 hover:bg-muted/20"
                                                                )}
                                                            >
                                                                <div className="relative shrink-0">
                                                                    <Avatar className="h-10 w-10 border shadow-sm rounded-xl">
                                                                        <AvatarImage src={c.avatarUrl} className="object-cover" />
                                                                        <AvatarFallback className="font-black text-xs">{(c.name || 'G')[0]}</AvatarFallback>
                                                                    </Avatar>
                                                                    {isClientMember && <div className="absolute -top-1 -right-1 bg-indigo-600 text-white p-0.5 rounded shadow-sm border border-background"><Award className="w-2.5 h-2.5" /></div>}
                                                                </div>
                                                                <div className="flex-1 min-w-0">
                                                                    <div className="flex items-center gap-2">
                                                                        <p className="font-semibold text-sm truncate leading-none text-left">{c.name}</p>
                                                                        {hasPkg && <Badge className="bg-teal-50 text-teal-700 border border-teal-200 text-[9px] h-4 px-1.5 font-medium">Package</Badge>}
                                                                        {hasDebt && <Badge className="bg-red-50 text-red-600 border border-red-200 text-[9px] h-4 px-1.5 font-medium">Owes balance</Badge>}
                                                                        {!!hasRealCard(c) && <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] h-4 px-1.5 font-medium"><CreditCard className="w-2.5 h-2.5 mr-0.5" />Card</Badge>}
                                                                    </div>
                                                                    <p className="text-xs text-muted-foreground truncate text-left">{c.email || c.phone || 'No contact on file'}</p>
                                                                </div>
                                                                {isSel && <Check className="w-5 h-5 text-primary" />}
                                                            </button>
                                                        )
                                                    })}
                                                </div>
                                            </div>
                                        )}
                                    />
                                </div>

                                {selectedClient && (
                                    <div className="flex flex-wrap items-center gap-1.5 p-3 rounded-xl bg-muted/20 border border-dashed">
                                        {selectedClient.activeMembershipId && (
                                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-full px-2 py-0.5"><Award className="w-2.5 h-2.5" /> Member</span>
                                        )}
                                        {(selectedClient.activePackages || []).map((p: any) => (
                                            <span key={p.packageId} className="inline-flex items-center gap-1 text-[10px] font-medium text-teal-700 bg-teal-50 border border-teal-200 rounded-full px-2 py-0.5"><Sparkles className="w-2.5 h-2.5" /> {p.sessionsRemaining} package visit{p.sessionsRemaining === 1 ? '' : 's'} left</span>
                                        ))}
                                        {!!hasRealCard(selectedClient) && (
                                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5"><CreditCard className="w-2.5 h-2.5" /> {selectedClient.cardOnFile?.brand} •••• {selectedClient.cardOnFile?.last4}</span>
                                        )}
                                        {(selectedClient.outstandingBalance || 0) > 0 && (
                                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-red-600 bg-red-50 border border-red-200 rounded-full px-2 py-0.5">Owes ${safeNumber(selectedClient.outstandingBalance).toFixed(2)}</span>
                                        )}
                                        {isPoorHistory(selectedClient, selectedTenant) && (
                                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5"><ShieldCheck className="w-2.5 h-2.5" /> Deposit protected</span>
                                        )}
                                    </div>
                                )}

                                {watchClientId === 'new' && (
                                    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="space-y-5 p-5 rounded-2xl border bg-muted/5 overflow-hidden">
                                        <div className="space-y-1.5">
                                            <Label className="text-[11px] font-medium text-muted-foreground ml-1">Full name</Label>
                                            <Input {...register('newClientName')} placeholder="Alexandra Smith" className="h-11 rounded-lg border text-sm bg-white" />
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <Label className="text-[11px] font-medium text-muted-foreground ml-1">Email</Label>
                                                <Input type="email" {...register('newClientEmail')} placeholder="alex@example.com" className="h-11 rounded-lg border text-sm bg-white" />
                                            </div>
                                            <div className="space-y-1.5 kiosk-phone-input text-left">
                                                <Label className="text-[11px] font-medium text-muted-foreground ml-1">Mobile</Label>
                                                <PhoneInput name="newClientPhone" label="" className="h-12" />
                                            </div>
                                        </div>
                                    </motion.div>
                                )}

                                <div className="space-y-3">
                                    <Label className="text-[11px] font-medium text-muted-foreground ml-1">Service</Label>
                                    <Controller
                                        name="serviceId"
                                        control={control}
                                        render={({ field }) => (
                                            <Select onValueChange={field.onChange} value={field.value}>
                                                <SelectTrigger id="service-add-apt" className="h-12 rounded-xl border bg-white font-medium text-sm">
                                                    <SelectValue placeholder="Select a service…" />
                                                </SelectTrigger>
                                                <SelectContent className="rounded-xl border-2 shadow-2xl">
                                                    {(services || []).filter(s => s.type === 'service').map(s => <SelectItem key={s.id} value={s.id} className="text-sm">{s.name}</SelectItem>)}
                                                </SelectContent>
                                            </Select>
                                        )}
                                    />
                                </div>

                                <div className="space-y-4 pt-4 border-t border-dashed">
                                    <Label className="text-[11px] font-medium text-muted-foreground ml-1 flex items-center gap-2">
                                        <FileImage className="w-3.5 h-3.5 opacity-40" /> Inspiration photo (optional)
                                    </Label>
                                    <ImageUpload onImageUploaded={setInspirationPhotoUrl} initialImage={inspirationPhotoUrl} />
                                </div>
                            </div>
                        </motion.div>
                    )}

                    {step === 'timing' && (
                        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} key="timing" className="space-y-10">
                            <div className="flex flex-col gap-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <SelectionHeader icon={Clock} title="Provider & Time" stepNum={2} />
                                    <div className="flex items-center gap-3 p-2 bg-muted/20 rounded-xl border-2 border-transparent">
                                        <TooltipProvider>
                                            <Tooltip>
                                                <TooltipTrigger asChild>
                                                    <div className="flex items-center gap-2">
                                                        <Unlock className={cn("w-3.5 h-3.5 transition-colors", watchOverride ? "text-primary" : "text-muted-foreground opacity-40")} />
                                                        <Switch checked={watchOverride} onCheckedChange={(val) => setValue('overrideBusinessHours', val)} />
                                                    </div>
                                                </TooltipTrigger>
                                                <TooltipContent className="font-black uppercase text-[9px] tracking-widest border-2">Override Business Hours</TooltipContent>
                                            </Tooltip>
                                        </TooltipProvider>
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <Label className="text-[11px] font-medium text-muted-foreground ml-1">Provider</Label>
                                    <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 max-w-full min-w-0">
                                        <button type="button" onClick={() => setValue('staffId', 'any')}
                                            className={cn('flex flex-col items-center gap-1.5 min-w-[86px] p-3 rounded-2xl border-2 transition-all shrink-0',
                                                watchStaffId === 'any' ? 'border-primary bg-primary/5' : 'border-transparent bg-muted/10 hover:bg-muted/20')}>
                                            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center"><Zap className="w-4 h-4" /></div>
                                            <p className="text-[11px] font-semibold leading-none">First available</p>
                                            <p className="text-[9px] text-muted-foreground">fair rotation</p>
                                        </button>
                                        {qualifiedStaff.map(s => {
                                            const dayLoad = (appointmentsFromDB || []).filter(a => a.staffId === s.id && a.status !== 'cancelled' && isSameDay(safeDate(a.startTime), watchDate)).length;
                                            const dow2 = format(watchDate, 'eeee').toLowerCase();
                                            const sched = (weekFor(s, format(watchDate, 'yyyy-MM-dd')) as any)?.[dow2] ?? (publicScheduleProfile?.week as any)?.[dow2];
                                            const offToday = sched ? sched.enabled === false : false;
                                            const sel = watchStaffId === s.id;
                                            return (
                                                <button key={s.id} type="button" onClick={() => setValue('staffId', s.id)}
                                                    className={cn('flex flex-col items-center gap-1.5 min-w-[86px] p-3 rounded-2xl border-2 transition-all shrink-0',
                                                        sel ? 'border-primary bg-primary/5' : 'border-transparent bg-muted/10 hover:bg-muted/20',
                                                        offToday && !sel && 'opacity-50')}>
                                                    <Avatar className="w-10 h-10 rounded-xl border">
                                                        <AvatarImage src={s.avatarUrl} className="object-cover" />
                                                        <AvatarFallback className="text-xs font-semibold">{(s.name || 'S')[0]}</AvatarFallback>
                                                    </Avatar>
                                                    <p className="text-[11px] font-semibold leading-none truncate max-w-[78px]">{(s.name || 'Staff').split(' ')[0]}</p>
                                                    <p className={cn('text-[9px]', offToday ? 'text-amber-600 font-medium' : 'text-muted-foreground')}>
                                                        {offToday ? 'off this day' : `${dayLoad} today`}
                                                    </p>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    {(() => { const w = certWarning(selectedService, watchStaffId, (staff || []).find((x: any) => x.id === watchStaffId)?.name); return w ? <p className="px-1 text-[12px] font-medium text-amber-700">{w} You can still book it.</p> : null; })()}
                                    {qualifiedStaff.length === 0 && (
                                        <p className="text-[11px] text-amber-600 px-1">No one can be booked for this service — check its required skills or who's certified.</p>
                                    )}
                                </div>

                                <div className="flex items-center justify-between p-4 rounded-2xl border-2 border-primary/20 bg-primary/5 shadow-inner">
                                    <div className="space-y-0.5 text-left">
                                        <Label className="text-xs font-semibold text-primary flex items-center gap-2">
                                            <Workflow className="w-3.5 h-3.5" /> Smart slots
                                        </Label>
                                        <p className="text-[11px] text-primary/70">Hides times that would strand unbookable gaps</p>
                                    </div>
                                    <Switch checked={!showAllSlots} onCheckedChange={(val) => setShowAllSlots(!val)} className="data-[state=checked]:bg-primary" />
                                </div>
                            </div>
                            <div className="rounded-2xl border bg-muted/10 p-3.5 sm:p-5 space-y-5 text-center max-w-full">
                                <div className="flex items-center justify-between">
                                    <Button variant="outline" size="icon" onClick={() => setValue('date', subWeeks(watchDate, 1))} type="button" className="h-11 w-11 rounded-full bg-background border-none font-semibold"><ChevronLeft className="w-5 h-5" /></Button>
                                    <span className="font-semibold text-sm">{format(watchDate, 'MMMM yyyy')}</span>
                                    <Button variant="outline" size="icon" onClick={() => setValue('date', addWeeks(watchDate, 1))} type="button" className="h-11 w-11 rounded-full bg-background border-none font-semibold"><ChevronRight className="w-5 h-5" /></Button>
                                </div>
                                <div className="grid grid-cols-7 gap-1 sm:gap-2">
                                    {weekDays.map(day => {
                                        const dow = format(day, 'eeee').toLowerCase();
                                        const openThatDay = !!(publicScheduleProfile?.week as any)?.[dow]?.enabled;
                                        const past = isBefore(day, startOfDay(new Date())) && !isToday(day);
                                        const sel = isSameDay(day, watchDate);
                                        return (
                                            <button key={day.toISOString()} onClick={() => setValue('date', day)} disabled={past}
                                                className={cn("flex flex-col items-center justify-center p-1.5 sm:p-2 rounded-xl border transition-all aspect-square",
                                                    sel ? "bg-primary text-primary-foreground border-primary" : "bg-background border-transparent hover:border-primary/30",
                                                    past && "opacity-25 cursor-not-allowed",
                                                    !openThatDay && !sel && !past && "opacity-45")}
                                                type="button">
                                                <span className="text-[10px] uppercase font-medium opacity-60">{format(day, 'E')}</span>
                                                <span className="font-semibold text-base sm:text-lg tracking-tight">{format(day, 'd')}</span>
                                                <span className={cn("w-1 h-1 rounded-full mt-0.5", sel ? "bg-primary-foreground" : openThatDay ? "bg-emerald-500" : "bg-transparent")} />
                                            </button>
                                        );
                                    })}
                                </div>
                                <div className="pt-5 border-t border-dashed space-y-1 text-left">
                                    {([['Morning', (t: string) => t < '12:00'], ['Afternoon', (t: string) => t >= '12:00' && t < '17:00'], ['Evening', (t: string) => t >= '17:00']] as [string, (t: string) => boolean][]).map(([groupLabel, test]) => {
                                        const group = timeSlots.filter(test);
                                        if (group.length === 0) return null;
                                        return (
                                            <div key={groupLabel}>
                                                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mt-4 mb-2">{groupLabel}</p>
                                                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                                                    {group.map(time => (
                                                        <Button key={time} variant={watchStartTime === time ? 'default' : 'outline'} onClick={() => setValue('startTime', time)} className={cn("h-11 font-semibold text-sm rounded-full border transition-all", watchStartTime === time ? "" : "bg-background")}>
                                                            {format(timeStringToDate(time, new Date()), 'h:mm a')}
                                                        </Button>
                                                    ))}
                                                </div>
                                            </div>
                                        );
                                    })}
                                    {timeSlots.length === 0 && <div className="py-10 text-xs font-medium text-muted-foreground/60 border border-dashed rounded-2xl text-center">No openings this day — try another date</div>}
                                </div>
                            </div>
                        </motion.div>
                    )}

                    {step === 'deposit' && depositDetails && (
                        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} key="deposit" className="space-y-10">
                            <SelectionHeader icon={CreditCard} title="Deposit" stepNum={3} />
                            <div className="p-8 rounded-2xl bg-primary/5 border border-primary/15 text-center space-y-3">
                                <p className="text-[11px] font-medium uppercase tracking-wider text-primary/70">{depositDetails.full ? 'Paid in full to book' : 'Deposit due to book'}</p>
                                <p className="text-4xl font-semibold text-primary tracking-tight font-mono">${depositDetails.amount.toFixed(2)}</p>
                                <div className="pt-4 border-t border-primary/10 space-y-2">
                                    <Badge variant="outline" className="bg-white border text-primary font-medium text-[10px] h-6 px-3 capitalize">{depositDetails.type || 'standard'} deposit</Badge>
                                    {depositDetails.rebookForced && (
                                        <p className="text-[10px] font-bold text-primary/70">
                                            Your rebooking rule takes a deposit on every rebook — this service does not ask for one on its own.
                                        </p>
                                    )}
                                    {depositDetails.full && <p className="text-[12px] font-medium text-primary/80">Your rule for extra caution: the whole price when they book.</p>}
                                    {depositDetails.isGuardianForced && !depositDetails.full && (
                                        <p className="text-[10px] font-bold text-amber-700">
                                            Guardian is holding a deposit because of this client's own no-show history, whatever the service or your rebooking rule says.
                                        </p>
                                    )}
                                </div>
                            </div>
                            <div className="space-y-4 text-left">
                                <Label className="text-[11px] font-medium text-muted-foreground ml-1">How will they pay the deposit?</Label>
                                <Controller
                                    name="paymentMethod"
                                    control={control}
                                    render={({ field }) => (
                                        <RadioGroup value={field.value} onValueChange={field.onChange} className="grid grid-cols-1 gap-3">
                                            <label htmlFor="pay-vault" className={cn("flex items-center justify-between p-5 rounded-2xl border-2 cursor-pointer transition-all hover:bg-muted/5", !hasRealCard(selectedClient) && "opacity-40 grayscale grayscale-[0.5]")}>
                                                <div className="flex items-center gap-4">
                                                    <RadioGroupItem value="card_on_file" id="pay-vault" disabled={!hasRealCard(selectedClient)}/>
                                                    <div className="space-y-0.5 text-left">
                                                        <span className="text-sm font-semibold text-slate-900">Card on file</span>
                                                        <p className="text-xs text-muted-foreground">{hasRealCard(selectedClient) ? `${selectedClient?.cardOnFile?.brand} •••• ${selectedClient?.cardOnFile?.last4}` : 'No card saved yet'}</p>
                                                    </div>
                                                </div>
                                                <ShieldCheck className={cn("w-5 h-5", hasRealCard(selectedClient) ? "text-primary" : "text-slate-300")} />
                                            </label>
                                            {hasStripe && (
                                            <label htmlFor="pay-reader" className="flex items-center justify-between p-5 rounded-2xl border-2 cursor-pointer transition-all hover:bg-muted/5 border-border">
                                                <div className="flex items-center gap-4">
                                                    <RadioGroupItem value="reader" id="pay-reader" />
                                                    <div className="space-y-0.5 text-left">
                                                        <span className="text-sm font-semibold text-slate-900">Card reader</span>
                                                        <p className="text-xs text-muted-foreground">Tap, insert or swipe a card on your reader now</p>
                                                    </div>
                                                </div>
                                                <Zap className="w-5 h-5 text-primary" />
                                            </label>)}
                                            <label htmlFor="pay-desk" className="flex items-center justify-between p-5 rounded-2xl border-2 cursor-pointer transition-all hover:bg-muted/5 border-border">
                                                <div className="flex items-center gap-4">
                                                    <RadioGroupItem value="desk" id="pay-desk" />
                                                    <div className="space-y-0.5 text-left">
                                                        <span className="text-sm font-semibold text-slate-900">Paid at the desk</span>
                                                        <p className="text-xs text-muted-foreground">Cash, or a card machine that isn’t connected here</p>
                                                    </div>
                                                </div>
                                                <Wallet className="w-5 h-5 text-primary" />
                                            </label>
                                            <label htmlFor="pay-pending" className="flex items-center justify-between p-5 rounded-2xl border-2 border-dashed cursor-pointer transition-all hover:bg-muted/5">
                                                <div className="flex items-center gap-4">
                                                    <RadioGroupItem value="none" id="pay-pending" />
                                                    <div className="space-y-0.5 text-left">
                                                        <span className="text-sm font-semibold text-slate-900">Send payment link</span>
                                                        <p className="text-xs text-muted-foreground">They pay from their phone before the visit</p>
                                                    </div>
                                                </div>
                                                <Smartphone className="w-5 h-5 text-muted-foreground opacity-40" />
                                            </label>
                                        </RadioGroup>
                                    )}
                                />
                                {balanceWithDepositCents > 0 && watch('paymentMethod') !== 'none' && (
                                    <p className="text-xs text-muted-foreground px-1">Their ${(balanceWithDepositCents / 100).toFixed(2)} balance is collected with the deposit: ${(depositDetails.amount + balanceWithDepositCents / 100).toFixed(2)} in all. The balance isn’t part of the deposit.</p>
                                )}
                                {watch('paymentMethod') === 'reader' && hasStripe && tenantId && (
                                    <div className="desk rounded-2xl" style={{ background: 'transparent' }}>
                                        <style>{DESK_CSS}</style>
                                        <StripeTerminalProvider tenantId={tenantId}>
                                            <ReaderBridge into={readerRef} />
                                            <ReaderPanel compact tenantId={tenantId} manager={isManagerRole} />
                                        </StripeTerminalProvider>
                                        <p className="mt-2 text-xs text-muted-foreground px-1">When you book, the reader asks for the card. The deposit is recorded with the payment, so it can be refunded to the card.</p>
                                    </div>
                                )}
                                {watch('paymentMethod') === 'desk' && (
                                    <div className="space-y-2 px-1">
                                        <p className="text-[11px] font-medium text-muted-foreground">How they paid</p>
                                        <div role="group" aria-label="How they paid" className="flex flex-wrap gap-2">
                                            {DESK_VIA.map((v) => (
                                                <button key={v.id} type="button" aria-pressed={deskVia === v.id} onClick={() => setDeskVia(v.id)}
                                                    className={cn('min-h-11 rounded-full px-4 text-sm font-semibold border transition-all', deskVia === v.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-900 border-border')}>{v.label}</button>
                                            ))}
                                        </div>
                                        <p className="text-xs text-muted-foreground">Take it before you book. It’s recorded as income and comes off their bill at the visit.</p>
                                    </div>
                                )}
                            </div>
                        </motion.div>
                    )}

                    {step === 'success' && (
                        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} key="success" className="text-center py-6 sm:py-10 space-y-7 sm:space-y-10">
                            <div className="w-24 h-24 bg-green-500/10 rounded-3xl flex items-center justify-center mx-auto">
                                <CheckCircle2 className="w-12 h-12 text-green-500" />
                            </div>
                            <div className="space-y-3">
                                <h2 className="text-3xl font-semibold tracking-tight text-slate-900">Booked!</h2>
                                <p className="text-muted-foreground font-medium max-w-xs mx-auto leading-relaxed text-center">The appointment is on the calendar and ready to go.</p>
                            </div>
                            
                            <div className="grid gap-4 max-w-sm mx-auto">
                                <Card className="p-5 rounded-2xl border bg-white shadow-sm flex flex-col items-center gap-3 text-left">
                                    <p className="text-[11px] font-medium uppercase tracking-wider text-primary/70">Their provider</p>
                                    <div className="flex items-center gap-4 w-full">
                                        <Avatar className="w-16 h-16 border-4 border-background shadow-xl rounded-2xl">
                                            <AvatarImage src={currentAssignedPro?.avatarUrl} className="object-cover" />
                                            <AvatarFallback className="bg-primary/10 text-primary font-black uppercase">{(currentAssignedPro?.name || 'S')[0]}</AvatarFallback>
                                        </Avatar>
                                        <div className="min-w-0 flex-1">
                                            <p className="font-semibold text-lg leading-none mb-1 truncate text-left">{currentAssignedPro?.name}</p>
                                            <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest opacity-60 text-left">{currentAssignedPro?.role}</p>
                                        </div>
                                    </div>
                                </Card>
                                <Card className="p-5 rounded-2xl border border-dashed bg-muted/10 space-y-4 text-left">
                                    <div className="flex items-center justify-between">
                                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Details</p>
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <CalendarIcon className="w-5 h-5 text-primary opacity-40" />
                                        <div className="space-y-0.5">
                                            <p className="font-black uppercase text-xs">{format(watchDate, 'EEEE, MMM d')}</p>
                                            <p className="text-sm font-black text-primary tracking-tighter font-mono">{format(timeStringToDate(watchStartTime, new Date()), 'h:mm a')}</p>
                                        </div>
                                    </div>
                                    <div className="pt-4 border-t border-white/50 flex items-center gap-4">
                                        <Sparkles className="w-5 h-5 text-primary opacity-40" />
                                        <p className="font-black uppercase text-xs truncate">{selectedService?.name}</p>
                                    </div>
                                    <div className="pt-4 border-t border-white/50 space-y-3">
                                        <p className="text-[11px] font-medium uppercase tracking-wider text-primary/70">Check-in link</p>
                                        <Button variant="outline" size="sm" onClick={handleCopyLink} className="w-full min-h-11 rounded-full border font-medium text-[13.5px] bg-white">
                                            <PlusCircle className="w-3.5 h-3.5 mr-2" /> Copy check-in link
                                        </Button>
                                        <div className="p-3 bg-white/50 rounded-xl border-2 border-dashed border-primary/10 flex items-start gap-2">
                                            <Info className="w-3.5 h-3.5 text-primary opacity-40 mt-0.5" />
                                            <p className="text-[11px] text-slate-500 leading-snug">The link was queued to send by text and email — copy it here if they need it right away.</p>
                                        </div>
                                    </div>
                                </Card>
                            </div>
                            
                            <Button className="w-full h-12 text-sm font-semibold rounded-full transition-all active:scale-[0.98]" onClick={() => onOpenChange(false)}>Done</Button>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>

        {step !== 'success' && (
        <aside className="hidden md:flex w-[248px] shrink-0 border-l bg-muted/5 flex-col p-5 overflow-y-auto">
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-2">Booking so far</p>
            <SummaryLine icon={User} label="Client"
                value={watchClientId === 'new' ? (watch('newClientName') || 'New client') : selectedClient?.name} />
            <SummaryLine icon={Sparkles} label="Service" value={selectedService?.name} />
            <SummaryLine icon={CalendarIcon} label="Day"
                value={watchDate ? format(watchDate, 'EEE, MMM d') : undefined} />
            <SummaryLine icon={Clock} label="Time"
                value={watchStartTime ? format(timeStringToDate(watchStartTime, new Date()), 'h:mm a') : undefined} />
            <SummaryLine icon={Users} label="Provider"
                value={watchStaffId === 'any' ? 'First available' : (staff || []).find(s => s.id === watchStaffId)?.name} />
            {depositDetails && (
                <SummaryLine icon={ShieldCheck} label="Deposit" value={`$${depositDetails.amount.toFixed(2)}`} />
            )}
            {selectedService?.price != null && (
                <div className="mt-auto pt-4 border-t flex items-center justify-between">
                    <span className="text-xs font-medium text-muted-foreground">Total</span>
                    <span className="text-base font-semibold">${safeNumber(selectedService.price).toFixed(2)}</span>
                </div>
            )}
        </aside>
        )}
        </div>
        
        {step !== 'success' && (
            <SheetFooter className={cn("p-4 md:p-6 border-t bg-background/80 backdrop-blur-xl flex-shrink-0 z-20")}>
                <div className="w-full space-y-2">
                <div className="md:hidden flex items-center gap-1.5 text-[11px] text-muted-foreground min-w-0">
                    <User className="w-3 h-3 shrink-0 opacity-50" />
                    <span className="truncate">
                        {[watchClientId === 'new' ? (watch('newClientName') || 'New client') : selectedClient?.name,
                          selectedService?.name,
                          watchStartTime ? `${format(watchDate, 'EEE d')} · ${format(timeStringToDate(watchStartTime, new Date()), 'h:mm a')}` : null]
                          .filter(Boolean).join('  ·  ') || 'Start by picking a client'}
                    </span>
                </div>
                <div className="flex w-full gap-3">
                    {currentStepIndex > 0 && (
                        <Button variant="ghost" onClick={handlePrevStep} className="flex-1 h-12 rounded-full font-medium text-sm text-slate-500">
                            Back
                        </Button>
                    )}
                    <Button 
                        onClick={handleNext} 
                        disabled={isSubmitting || (step === 'details' && (!watchClientId || !watchServiceId))}
                        className={cn(
                            "h-12 font-semibold text-sm rounded-full group transition-all",
                            currentStepIndex === 0 ? "w-full" : "flex-[2.5]"
                        )}
                    >
                        {isSubmitting ? (
                            <Loader className="animate-spin h-5 w-5" />
                        ) : (
                            <>
                                {step === 'details' ? 'Next: Provider & time' :
                                 step === 'timing' && depositDetails ? 'Next: Deposit' :
                                 'Book Appointment'}
                                <ArrowRight className="ml-2 w-4 h-4 transition-transform group-hover:translate-x-1" />
                            </>
                        )}
                    </Button>
                </div>
                </div>
            </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
    </FormProvider>
  );
};

// Export both ways so either import style resolves — prevents the React #130
// undefined-component crash if any file imports this as a default export.
export default AddAppointmentDialog;
