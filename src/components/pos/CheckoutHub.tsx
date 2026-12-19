'use client';

import { depositCredit } from '@/lib/group-deposit';
import { can as canDo } from '@/lib/permissions';
import { posTaxOf } from '@/lib/pos-tax';
import { lateFeeDue, lateFeeLabel } from '@/lib/late-fees';
import { doc, updateDoc } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { visitTiming, overtimePrice } from '@/lib/timing';
import { automationOn } from '@/lib/automation-switches';
import { splitTip } from '@/lib/tip-split';
import { viaWords, dollars } from '@/lib/pay-via';
import { SplitBill } from '@/components/pos/SplitBill';
import { saleProfileOf } from '@/lib/sale-profile';
import { PosCatalog } from '@/components/pos/PosCatalog';
import { RegisterScanSheet } from '@/components/pos/RegisterScanSheet';
import { mustScanAtRegister } from '@/lib/register-scan';
import { deskBook } from '@/lib/pos-scan';
import { useClientScreen, useVisitScreen } from '@/components/pos/ClientScreen';
import { SaleComplete } from '@/components/pos/SaleComplete';
import { DESK_CSS, Icon as DIcon, Ring, deskAccent } from '@/components/pos/desk/kit';
import { HeldStockGate } from '@/components/pos/desk/HeldStockGate';
import { AgeGate } from '@/components/pos/desk/AgeGate';
import { useTerminalOptional } from '@/components/pos/StripeTerminalProvider';
import { ReaderPanel } from '@/components/pos/ReaderPanel';
import { approveWithPin } from '@/lib/approve-client';
import { CheckoutNudge } from '@/components/pos/CheckoutNudge';
import { hasRealCard } from '@/lib/card-on-file';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { offerProblem } from '@/lib/offers';
import { prepAddOnsOf, usedQty, ceilingOf, dayFeeOf } from '@/lib/prep-checkout';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader, ShieldCheck, Lock } from 'lucide-react';
import { type Client, type Staff, type Membership, getServicePrice, type RecoveryPreset } from '@/lib/data';
import { Label } from '../ui/label';
import { BrowseDiscountsDialog } from '../discounts/BrowseDiscountsDialog';
import { useInventory } from '@/context/InventoryContext';
import { cn, safeNumber } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
import { useToast } from '@/hooks/use-toast';
import { subMonths, parseISO, isAfter, subYears } from 'date-fns';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '../ui/textarea';
import { useTenant } from '@/context/TenantContext';
import { useFirebase } from '@/firebase';
import { CashCheckout } from './CashCheckout';
import { GuestSearch } from './GuestSearch';
import { StoreCreditPanel } from '@/components/pos/StoreCreditPanel';
import { LoyaltyPanel } from '@/components/loyalty/LoyaltyPanel';
import { GiftCardPanel } from '@/components/pos/GiftCardPanel';
import { brandAccent } from '@/lib/brand-accent';
import { deskScript, shopSettings } from '@/lib/gift-designs';
import { liveOffer, todayIn } from '@/lib/gift-offers';
import { useClientSearch, useDebounced } from '@/hooks/use-clients';
import { pageAccent } from '@/lib/studio-page';
import { OpenFirst } from '@/components/messages/OpenFirst';
import { OpenFirstSheet } from '@/components/messages/OpenFirstSheet';
import { opensFirstFor } from '@/lib/send-first';
import type { Via } from '@/lib/reach';

// The card reader, where the desk has started one (null otherwise).
const useTerminalSafe = (): any => useTerminalOptional();

const safeDate = (val: any): Date => {
  if (!val) return new Date();
  if (val instanceof Date) return val;
  if (typeof val === 'string') return parseISO(val);
  if (typeof val === 'object' && 'seconds' in val) return new Date(val.seconds * 1000);
  return new Date(val);
};

// ─── LineItem ─────────────────────────────────────────────────────────────────
// One consistent visual language for every cart sub-line (add-ons, amenities,
// adjustments, waived states) instead of each type having its own border/bg
// treatment. Differentiated by a leading icon + tone color, not by structure.
type LineItemTone = 'muted' | 'warning' | 'success' | 'primary';

const LineItem = ({ icon: Icon, label, sub, amount, tone = 'muted', strike = false }: {
  icon?: any;
  label: string;
  sub?: string;
  amount: number;
  tone?: LineItemTone;
  strike?: boolean;
}) => {
  const toneText: Record<LineItemTone, string> = {
    muted:   'text-muted-foreground',
    warning: 'text-amber-600',
    success: 'text-green-600',
    primary: 'text-primary',
  };
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <div className="flex items-center gap-2 min-w-0">
        {Icon && <Icon className={cn('w-3 h-3 shrink-0', toneText[tone])} />}
        <div className="min-w-0">
          <span className={cn('text-[10px] font-bold uppercase tracking-tight truncate', toneText[tone], strike && 'line-through opacity-40')}>{label}</span>
          {sub && <span className="block text-[8px] font-black uppercase tracking-widest opacity-50">{sub}</span>}
        </div>
      </div>
      <span className={cn('text-[10px] font-black font-mono shrink-0', toneText[tone], strike && 'line-through opacity-40')}>${amount.toFixed(2)}</span>
    </div>
  );
};

// ─── WaiveFeeDialog ───────────────────────────────────────────────────────────
const WaiveFeeDialog = ({ open, onOpenChange, staff, onConfirm, title = 'Admin Override', description = 'Authorize fee waiver with manager PIN.', tenantIdForApproval, approvalKind, approvalRef }: any) => {
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const { toast } = useToast();

  const handleConfirm = async () => {
    if (!reason.trim()) { toast({ variant: 'destructive', title: 'Add a reason' }); return; }
    // The PIN is checked on the server (PINs are never on this device); the approval is single-use.
    const r = await approveWithPin(tenantIdForApproval || '', pin, { kind: approvalKind || 'waive', ref: approvalRef || null, reason });
    if (!r.ok || !r.approver) { toast({ variant: 'destructive', title: 'Not approved', description: r.error || 'Manager authorization required.' }); return; }
    const authorizedStaff: any = { ...r.approver, approvalToken: r.token };
    onConfirm(authorizedStaff, reason);
    setPin(''); setReason('');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md rounded-[28px] border bg-background">
        <DialogHeader className="text-left">
          <DialogTitle className="flex items-center gap-2.5 text-[20px] font-light tracking-tight text-left"><ShieldCheck className="h-5 w-5" />{title}</DialogTitle>
          <DialogDescription className="text-[14px] text-left">{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5"><Label className="text-[13px] font-semibold">Manager PIN</Label>
            <Input type="password" inputMode="numeric" placeholder="••••" aria-label="Manager PIN" maxLength={8} className="h-14 rounded-2xl text-center text-[28px] tracking-[0.4em]" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} autoFocus /></div>
          <div className="space-y-1.5"><Label className="text-[13px] font-semibold">Reason</Label>
            <Textarea value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. client had a verified emergency" aria-label="Reason" className="rounded-2xl" /></div>
        </div>
        <DialogFooter className="flex flex-col gap-2 sm:flex-col">
          <Button onClick={handleConfirm} disabled={pin.length < 4 || !reason.trim()} className="h-12 w-full rounded-full text-[15px] font-semibold">Approve</Button>
          <Button variant="ghost" onClick={() => onOpenChange(false)} className="w-full rounded-full">Cancel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ─── CardOnFileConfirm ────────────────────────────────────────────────────────
const CardOnFileConfirm = ({ client, amount, surcharge, onConfirm, onCancel, isProcessing }: {
  client: Client;
  amount: number;
  surcharge?: number;
  onConfirm: () => void;
  onCancel: () => void;
  isProcessing: boolean;
}) => {
  const card = (client as any).cardOnFile;
  const hasSurcharge = safeNumber(surcharge) > 0;
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
      <div className="flex items-center gap-3 rounded-2xl p-4" style={{ border: '1px solid var(--line)', background: 'var(--card)' }}>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full" style={{ background: 'var(--soft)' }}><DIcon name="card" size={20} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">{String(card?.brand || 'Card').replace(/^./, (c: string) => c.toUpperCase())} ending {String(card?.last4 || '••••')}</p>
          <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Expires {safeNumber(card?.expMonth ?? card?.expiryMonth)}/{safeNumber(card?.expYear ?? card?.expiryYear)}{hasSurcharge ? ` · includes $${safeNumber(surcharge).toFixed(2)} card fee` : ''}</p>
        </div>
        <p className="shrink-0 text-[22px] font-light tabular-nums tracking-tight">${safeNumber(amount).toFixed(2)}</p>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} disabled={isProcessing} className="h-12 rounded-full px-5 text-[14px] font-semibold disabled:opacity-40" style={{ background: 'var(--soft)' }}>Back</button>
        <button type="button" onClick={onConfirm} disabled={isProcessing} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-[15px] font-semibold disabled:opacity-60" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>
          {isProcessing ? <><Loader className="h-4 w-4 animate-spin" />Charging…</> : <>Charge ${safeNumber(amount).toFixed(2)}</>}</button>
      </div>
    </motion.div>
  );
};

// ─── TerminalPaymentUI ────────────────────────────────────────────────────────
const TerminalPaymentUI = ({ amount, onCancel, onSuccess, onRetry, onCheck, onRelease, busy }: {
  amount: number;
  onCancel: () => void;
  onSuccess: () => void;
  onRetry?: () => void;
  onCheck?: () => void;
  onRelease?: () => void;
  busy?: 'check' | 'release' | null;
}) => {
  const terminal = useTerminalSafe();
  const status: string = terminal?.paymentStatus || 'idle';
  const error  = terminal?.paymentError;
  const words: Record<string, [string, string]> = {
    idle:             ['Getting the reader ready', 'One moment'],
    creating:         ['Getting the reader ready', 'One moment'],
    waiting_for_card: ['Tap, insert or swipe', 'The total is on the reader'],
    processing:       ['Processing', 'Keep the card in until the reader says so'],
    capturing:        ['Almost done', 'Confirming the payment'],
    succeeded:        ['Paid', 'Thank you'],
    failed:           ['That didn’t go through', error || 'Try again, or choose another way to pay'],
    cancelled:        ['Cancelled', 'Nothing was charged'],
    unconfirmed:      ['We couldn’t confirm the payment', 'The card may have been charged. Don’t charge it again: check again, or cancel this payment first.'],
  };
  const [title, sub] = words[status] || [status, ''];
  const step = ({ idle: 0.1, creating: 0.2, waiting_for_card: 0.45, processing: 0.7, capturing: 0.9, succeeded: 1 } as Record<string, number>)[status] ?? 0;
  useEffect(() => { if (status === 'succeeded') { const t = setTimeout(onSuccess, 900); return () => clearTimeout(t); } }, [status, onSuccess]);
  const waiting = status === 'waiting_for_card';
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
      <div className="flex flex-col items-center gap-4 rounded-3xl px-5 py-8 text-center" style={{ background: status === 'succeeded' ? 'color-mix(in srgb, var(--ok) 10%, var(--card))' : status === 'failed' || status === 'unconfirmed' ? 'color-mix(in srgb, var(--warn) 9%, var(--card))' : 'var(--soft)' }}>
        <span className="relative flex items-center justify-center" style={{ color: status === 'failed' || status === 'unconfirmed' ? 'var(--warn)' : 'var(--ok)' }}>
          {waiting && <span aria-hidden className="d-ping absolute inset-0 rounded-full" />}
          <Ring progress={step} size={88} stroke={4}>
            <span style={{ color: status === 'failed' || status === 'unconfirmed' ? 'var(--warn)' : 'var(--ink)' }}><DIcon name={status === 'succeeded' ? 'check' : status === 'failed' || status === 'unconfirmed' ? 'alert' : 'card'} size={32} stroke={1.6} /></span>
          </Ring>
        </span>
        <div aria-live="polite"><p className="text-[20px] font-light tracking-tight">{title}</p><p className="mt-0.5 text-[13.5px]" style={{ color: 'var(--muted)' }}>{sub}</p></div>
        <p className="text-[34px] font-light tabular-nums leading-none tracking-tight">${safeNumber(amount).toFixed(2)}</p>
      </div>
      {(waiting || status === 'idle' || status === 'creating') && <button type="button" onClick={() => { terminal?.cancelPayment(); onCancel(); }} className="h-11 w-full rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Cancel</button>}
      {(status === 'failed' || status === 'cancelled') && <div className="flex gap-2">
        {onRetry && <button type="button" onClick={onRetry} className="h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Try again</button>}
        <button type="button" onClick={onCancel} className="h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Another way to pay</button></div>}
      {status === 'unconfirmed' && <div className="flex gap-2">
        {onCheck && <button type="button" onClick={onCheck} disabled={!!busy} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full text-[14px] font-semibold disabled:opacity-60" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{busy === 'check' ? <><Loader className="h-4 w-4 animate-spin" />Checking…</> : 'Check again'}</button>}
        {onRelease && <button type="button" onClick={onRelease} disabled={!!busy} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full text-[14px] font-semibold disabled:opacity-60" style={{ background: 'var(--soft)' }}>{busy === 'release' ? <><Loader className="h-4 w-4 animate-spin" />Cancelling…</> : 'Cancel this payment'}</button>}</div>}
    </motion.div>
  );
};

// ─── EmbeddedCardForm ─────────────────────────────────────────────────────────
// Uses Stripe.js to collect a new card, charge it, and optionally save to profile
const EmbeddedCardForm = ({ tenantId, clientId, clientEmail, amount, saveCard, onSuccess, onCancel, prepare, onRefused }: {
  tenantId:    string;
  clientId?:   string;
  clientEmail?: string;
  amount:      number;
  saveCard:    boolean;
  onSuccess:   (paymentIntentId: string) => void;
  onCancel:    () => void;
  /** Saves the sale as its started ticket first; null when it couldn't be (nothing is charged then). */
  prepare?:    () => Promise<string | null>;
  /** The server wouldn't start the payment (the sale is already paid, being split…): the checkout says why. True when handled. */
  onRefused?:  (r: any, pendingId: string | null) => boolean;
}) => {
  const { toast } = useToast();
  const mountRef     = useRef<HTMLDivElement>(null);
  const stripeRef     = useRef<any>(null);
  const elementsRef  = useRef<any>(null);
  const cardRef      = useRef<any>(null);
  const [isReady,    setIsReady]    = useState(false);
  const [isLoading,  setIsLoading]  = useState(true);
  const [isCharging, setIsCharging] = useState(false);
  const [cardError,  setCardError]  = useState<string | null>(null);

  useEffect(() => {
    let stripe: any;
    let card: any;

    const init = async () => {
      // Load Stripe.js
      if (!(window as any).Stripe) {
        await new Promise<void>((resolve) => {
          const s = document.createElement('script');
          s.src = 'https://js.stripe.com/v3/';
          s.onload = () => resolve();
          document.head.appendChild(s);
        });
      }

      // Get publishable key + connected account from server
      const res = await fetch('/api/stripe/publishable-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId }),
      });
      const { publishableKey, stripeAccountId } = await res.json();
      if (!publishableKey) { setIsLoading(false); return; }

      stripe = (window as any).Stripe(publishableKey, { stripeAccount: stripeAccountId });
      stripeRef.current = stripe;
      const elements = stripe.elements();
      elementsRef.current = elements;

      card = elements.create('card', {
        style: {
          base: {
            fontSize:        '16px',
            color:           (mountRef.current && getComputedStyle(mountRef.current).color) || '#16171a',
            fontFamily:      'inherit',
            '::placeholder': { color: 'hsl(var(--muted-foreground))' },
          },
          invalid: { color: '#ef4444' },
        },
        hidePostalCode: false,
      });

      if (mountRef.current) {
        card.mount(mountRef.current);
        cardRef.current = card;
        card.on('ready', () => setIsReady(true));
        card.on('change', (e: any) => setCardError(e.error?.message || null));
        setIsLoading(false);
      }
    };

    init().catch(console.error);

    return () => {
      try { cardRef.current?.destroy(); } catch {}
    };
  }, [tenantId]);

  const handleCharge = async () => {
    if (!cardRef.current || !elementsRef.current) return;
    setIsCharging(true);
    setCardError(null);

    try {
      // 0. The sale is saved as its started ticket first, and the payment names it (never started for a sale already paid).
      const pendingId = prepare ? await prepare() : null;
      if (prepare && !pendingId) { setCardError('The sale couldn’t be started. Check the internet connection and try again. Nothing was charged.'); setIsCharging(false); return; }
      // 1. Create PaymentIntent on server
      const piRes = await fetch('/api/stripe/pos-payment-intent', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) },
        body:    JSON.stringify({ tenantId, clientId, amountCents: Math.round(amount * 100), saveCard, description: 'Front desk', ...(pendingId ? { pendingId } : {}) }),
      });
      const piData = await piRes.json().catch(() => ({}));
      if (!piData.clientSecret && piData.code && onRefused?.(piData, pendingId)) { setIsCharging(false); return; }
      if (!piData.clientSecret) throw new Error(piData.error || 'Could not create payment');

      // 2. Confirm on client
      const confirmResult = await stripeRef.current.confirmCardPayment(piData.clientSecret, {
        payment_method: {
          card: cardRef.current,
          billing_details: { email: clientEmail || undefined },
        },
        ...(saveCard ? { setup_future_usage: 'off_session' } : {}),
      });

      if (confirmResult.error) {
        setCardError(confirmResult.error.message || 'Card declined');
        setIsCharging(false);
        return;
      }

      // 3. If save requested, notify server to vault the card
      if (saveCard && clientId && confirmResult.paymentIntent?.payment_method) {
        await fetch('/api/stripe/vault-card', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) },
          body:    JSON.stringify({
            tenantId,
            clientId,
            paymentIntentId: confirmResult.paymentIntent.id,
            customerId:      piData.customerId,
          }),
        });
      }

      onSuccess(confirmResult.paymentIntent?.id || '');
    } catch (err: any) {
      setCardError(err.message);
      toast({ variant: 'destructive', title: 'Payment Failed', description: err.message });
    } finally {
      setIsCharging(false);
    }
  };

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
      <p className="text-[14px] font-semibold">Type in a card</p>
      <div className="flex min-h-[52px] items-center rounded-2xl px-4 py-3.5" style={{ background: 'var(--paper)', border: '1px solid var(--line)', color: 'var(--ink)' }}>
        {isLoading && <div className="d-shimmer h-2 w-full rounded-full" aria-hidden />}
        <div ref={mountRef} className={cn('w-full', isLoading && 'hidden')} />
      </div>
      {cardError && <p className="flex items-center gap-1.5 text-[13px]" style={{ color: 'var(--warn)' }}><DIcon name="alert" size={15} />{cardError}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} disabled={isCharging} className="h-12 rounded-full px-5 text-[14px] font-semibold disabled:opacity-40" style={{ background: 'var(--soft)' }}>Back</button>
        <button type="button" onClick={handleCharge} disabled={!isReady || isCharging} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-[15px] font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>
          {isCharging ? 'Charging…' : <><DIcon name="card" size={18} />Charge ${safeNumber(amount).toFixed(2)}</>}</button>
      </div>
      {saveCard && <p className="flex items-center gap-1.5 text-[12.5px]" style={{ color: 'var(--muted)' }}><Lock className="h-3.5 w-3.5" />The card is saved to their profile for future visits.</p>}
    </motion.div>
  );
};



// ─── CheckoutHub ──────────────────────────────────────────────────────────────
export const CheckoutHub = ({
  cart,
  onCartChange,
  appointmentsData,
  onSelectAppointment,
  groupRest,
  groupLeadOf,
  clients,
  isGroupCheckout,
  payerOptions,
  selectedClientId,
  setSelectedClientId,
  onAddClientClick,
  onScanClick,
  subtotal,
  tax,
  taxLabel,
  lastSale,
  clearLastSale,
  onAddItem,
  onPosScan,
  popupLeft = null,
  getPendingId,
  prepareNow,
  splitActive,
  setSplitActive,
  ticketPaid = null,
  setTicketPaid,
  getTicketPaid,
  getCreditCut,
  getTicket,
  savePaidSale,
  otherPaid = null,
  saveOtherPaidSale,
  moments,
  momentReward,
  momentDiscountValue,
  onDone,
  staffDiscount,
  setStaffDiscount,
  staffDiscountValue,
  groupInfo,
  groupDiscountRaw,
  groupDiscountValue,
  skipGroupDiscount,
  setSkipGroupDiscount,
  discountBreakdown,
  skipMomentReward,
  setSkipMomentReward,
  skipMemberDiscount,
  setSkipMemberDiscount,
  total,
  tipAmount,
  setTipAmount,
  onCheckout,
  appliedDiscountCodes,
  setAppliedDiscountCodes,
  discount,
  membershipDiscount,
  isSubmitting,
  paymentTab,
  setPaymentTab,
  discounts,
  amountTendered,
  setAmountTendered,
  appliedAdjustments,
  onApplyAdjustmentToggle,
  redeemedOffer,
  setRedeemedOffer,
  memberships,
  packages,
  allowStacking,
  waivedAppointmentFees,
  onWaiveFeeToggle,
  tipAllocations,
  setTipAllocations,
  activeTill,
  staff,
  role,
  onRequestOverride,
  tenantId,
  cashierName,
  storeCreditApplied,
  servicesDue,
  onStoreCreditApplied,
  loyaltyReward = null, setLoyaltyReward, loyaltyBill,
  giftApplied = [], setGiftApplied, giftCardValue = 0, giftHoldId = '', addGiftCardToCart,
  walletOffers = [],
  offerClientId = null,
  offerServiceIds = [],
  heldShort = [], heldApproval = null, setHeldApproval,
  ageNeed = { min: 0, names: [] }, ageCheck = null, setAgeCheck,
  payLinkOpen = null, getPayLinkOpen, callOffPayLink, moveOnAfterLink,
 }: any) => {

  const [promoCodeInput,        setPromoCodeInput]        = useState('');
  const [isDiscountBrowserOpen, setIsDiscountBrowserOpen] = useState(false);
  const [isPayerDialogOpen,     setIsPayerDialogOpen]     = useState(false);
  const { services, inventory }                           = useInventory();
  const { selectedTenant, can: canMe }                    = useTenant();
  const { toast }                                         = useToast();
  const { firestore }                                     = useFirebase();

  const [isWaiveAuthOpen,    setIsPointOfSaleWaiveAuthOpen] = useState(false);
  const [pendingWaiveAptId,  setPendingWaiveAptId]          = useState<string | null>(null);
  const [clientSearch,       setClientSearch]               = useState('');

  const [recoveryAmount,    setRecoveryAmount]    = useState<number>(0);
  const [recoveryReason,    setRecoveryReason]    = useState('');
  const [isRecoveryDialogOpen, setIsRecoveryDialogOpen] = useState(false);
  const [showPinEntry,      setShowPinEntry]       = useState(false);
  const [overridePin,       setOverridePin]        = useState('');
  const [overrideReason,    setOverrideReason]     = useState('');
  const [recoveryApprovalToken, setRecoveryApprovalToken] = useState<string | null>(null);   // a manager's approval for recovery above the limit
  const [addOpen, setAddOpen] = useState(false);   // "Add to this sale" — the catalog inside checkout
  const [sdOpen, setSdOpen] = useState(false); const [sdKind, setSdKind] = useState<'pct' | 'amt'>('pct'); const [sdValue, setSdValue] = useState(0); const [sdReason, setSdReason] = useState(''); const [sdPin, setSdPin] = useState('');
  const [isOverrideUnlocked,setIsOverrideUnlocked]= useState(false);

  // ── Card payment sub-mode ──────────────────────────────────────────────────
  // 'select'       = choose which card method
  // 'cof_confirm'  = confirming card-on-file charge
  // 'cof_charging' = actively charging card on file
  // 'terminal'     = terminal reader flow
  // 'new_card'     = embedded browser card form
  type CardMode = 'select' | 'cof_tip' | 'cof_confirm' | 'cof_charging' | 'terminal' | 'new_card' | 'reader';
  const [cardMode,        setCardMode]        = useState<CardMode>('select');
  const [isCofCharging,   setIsCofCharging]   = useState(false);
  const [saveNewCard,     setSaveNewCard]      = useState(true);
  const [stripePaymentId, setStripePaymentId] = useState<string | null>(null);

  const terminal = useTerminalSafe();

  const isOwnerOrAdmin = canDo(selectedTenant, role, 'checkout.discount');
  // Sales tax not set up yet (Settings → Payments): none is added, and the desk says so; a manager can go and set it.
  const taxUnset = posTaxOf(selectedTenant).unset;
  const canSetTax = ['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase());

  const selectedClient = useMemo(
    () => clients.find((c: Client) => c.id === selectedClientId),
    [selectedClientId, clients]
  );

  const hasCardOnFile = !!hasRealCard(selectedClient);
  const readerConnected = terminal?.readerStatus === 'connected';

  const isBirthdayToday = useMemo(() => {
    if (!selectedClient?.birthday) return false;
    const birth = safeDate(selectedClient.birthday);
    const today = new Date();
    return birth.getDate() === today.getDate() && birth.getMonth() === today.getMonth();
  }, [selectedClient]);

  const isMember  = !!(selectedClient?.activeMembershipId || selectedClient?.subscription);

  const checkoutConsentForm = null;
  const hasPackage = (selectedClient?.activePackages?.length || 0) > 0;

  // Searched on the server as well (hooks/use-clients), so anyone can be found.
  const payerSettled = useDebounced(isGroupCheckout ? '' : clientSearch, 200);
  const { clients: payerFound } = useClientSearch(payerSettled, 20);
  const filteredPayerOptions = useMemo(() => {
    // Group checkout: only show clients from selected appointments
    // Individual checkout: search the full client list
    const listToFilter = isGroupCheckout ? (payerOptions || []) : (clients || []);
    if (!clientSearch.trim()) return listToFilter.slice(0, 8);
    const search = clientSearch.toLowerCase();
    const local = listToFilter.filter((c: Client) =>
      String(c.name || '').toLowerCase().includes(search) ||
      (c.email && c.email.toLowerCase().includes(search)) ||
      (c.phone && c.phone.includes(search)));
    if (isGroupCheckout) return local.slice(0, 20);
    const m = new Map<string, Client>(); [...payerFound, ...local].forEach((c: Client) => m.set(c.id, c)); return [...m.values()].slice(0, 20);
  }, [payerOptions, clients, clientSearch, isGroupCheckout, payerFound]);

  // One more of a product with a barcode, while the register scans (lib/register-scan): the next one is scanned too.
  const [scanMore, setScanMore] = useState<any | null>(null);
  const scanBook = useMemo(() => deskBook(inventory || []), [inventory]);
  const oneMore = (item: any) => {
    const inv = item.type === 'product' ? (inventory || []).find((x: any) => x.id === item.id) : null;
    if (inv && onAddItem && mustScanAtRegister(inv, (selectedTenant as any)?.retailSettings)) { setScanMore({ inv, label: String(item.name || inv.name || 'this item') }); return; }
    handleUpdateQuantity(item.id, item.quantity + 1);
  };
  const handleUpdateQuantity = (itemId: string, newQuantity: number) => {
    if (newQuantity <= 0) onCartChange(cart.filter((item: any) => item.id !== itemId));
    // A comped item from a table's tab is one item: its count doesn't change (api/checkout/complete charges it once). A
    // line from the tab can go down (they didn't have it after all) but never above what the table had.
    else { const line: any = cart.find((item: any) => item.id === itemId);
      if (line?.tabLineId && newQuantity > line.quantity) { toast({ title: 'That’s all the table had', description: 'Add another from the list to sell one more.' }); return; }
      onCartChange(cart.map((item: any) => item.id === itemId && !item.compLineId ? { ...item, quantity: newQuantity } : item)); }
  };

  const cartServiceIds = useMemo(() => {
    const appointmentServiceIds = (appointmentsData || []).map((a: any) => a.appointment.serviceId);
    const cartServices          = (cart || []).filter((item: any) => item.type === 'service').map((item: any) => item.id);
    const appointmentAddOnIds   = (appointmentsData || []).flatMap((a: any) => a.appointment.addOnIds || []);
    return [...new Set([...appointmentServiceIds, ...cartServices, ...appointmentAddOnIds])];
  }, [cart, appointmentsData]);

  const allInvolvedStaff = useMemo(() => {
    const staffIds = new Set<string>();
    (appointmentsData || []).forEach((data: any) => {
      if (data.appointment.staffId) staffIds.add(data.appointment.staffId);
      if (data.appointment.checkoutState?.serviceStaffOverrides) {
        Object.values(data.appointment.checkoutState.serviceStaffOverrides).forEach((id: any) => {
          if (id && typeof id === 'string') staffIds.add(id);
        });
      }
    });
    return (staff || []).filter((s: Staff) => staffIds.has(s.id));
  }, [appointmentsData, staff]);

  // Academy student-salon providers: their program decides tips —
  // 'student' (as normal), 'school' (goes to the school, not the student's pay), 'none'.
  const studentsNoTips = allInvolvedStaff.length > 0 && allInvolvedStaff.every((s: any) => s.isStudent && s.tipPolicy === 'none');
  // WHO SHARES THE TIP — everyone who worked on the visit, weighted by what each did (their services' prices). A student
  // whose program keeps tips is the school's share; their program can also mean no tips at all.
  const tipPeople = useMemo(() => {
    const m = new Map<string, { id: string; name: string; weight: number }>();
    const keyOf = (st: any) => (st?.isStudent && ['school', 'none'].includes(String(st.tipPolicy || 'school')) ? '__school' : st?.id);
    const add = (sid: string, amt: number) => { const st: any = (staff || []).find((x: Staff) => x.id === sid); if (!st) return; const k = keyOf(st);
      const row = m.get(k) || { id: k, name: k === '__school' ? 'The school' : String(st.name || 'Team member'), weight: 0 }; row.weight += Math.max(0, Number(amt) || 0); m.set(k, row); };
    (appointmentsData || []).forEach((d: any) => { const a = d.appointment || {}; const ov = a.checkoutState?.serviceStaffOverrides || {};
      const price = (id: string) => Number((services || []).find((x: any) => x.id === id)?.price) || 0;
      add(ov[a.serviceId] || a.staffId, price(a.serviceId)); for (const ad of (a.addOnIds || [])) add(ov[ad] || a.staffId, price(ad)); });
    for (const st of allInvolvedStaff) if (!m.has(keyOf(st))) add(st.id, 0);
    return [...m.values()];
  }, [appointmentsData, staff, services, allInvolvedStaff]);
  const [tipMode, setTipMode] = useState<'even' | 'value' | 'custom'>('even');
  const handleTotalTipChange = useCallback((value: number, mode?: 'even' | 'value' | 'custom') => {
    let roundedValue = Number(safeNumber(value).toFixed(2));
    if (allInvolvedStaff.length > 0 && allInvolvedStaff.every((s: any) => s.isStudent && s.tipPolicy === 'none')) roundedValue = 0;
    setTipAmount(roundedValue);
    const m = mode || tipMode;
    if (!tipPeople.length) return;
    // custom: keep the proportions they chose; even / value: from scratch
    const people = m === 'custom' && Object.keys(tipAllocations || {}).length ? tipPeople.map((p) => ({ ...p, weight: Number((tipAllocations as any)?.[p.id]) || 0 })) : tipPeople;
    setTipAllocations(splitTip(roundedValue, people, m === 'even' ? 'even' : 'value'));
  }, [allInvolvedStaff, tipPeople, tipMode, tipAllocations, setTipAmount, setTipAllocations]);

  // Re-split the tip across staff only when the staff list changes —
  // NOT when tipAmount changes, since handleTotalTipChange itself sets
  // tipAmount, which would otherwise create an infinite render loop.
  const prevStaffCountRef = useRef(allInvolvedStaff.length);
  useEffect(() => {
    if (allInvolvedStaff.length !== prevStaffCountRef.current) {
      prevStaffCountRef.current = allInvolvedStaff.length;
      if (tipAmount > 0) handleTotalTipChange(tipAmount);
    }
  }, [allInvolvedStaff.length, handleTotalTipChange, tipAmount]);

  const handleApplyDiscount = (code: string) => {
    const codeUpper = code.trim().toUpperCase();
    if (!codeUpper) return;
    const d = discounts.find((d: any) => d.code.toUpperCase() === codeUpper && (d as any).appliesTo !== 'shop');   // shop-only codes don't work at the desk
    if (d) {
      // Same rules as online booking: switched on, within its dates, under its
      // usage limit, not already used by this client, covers these services.
      const problem = offerProblem(d, { clientId: offerClientId, serviceIds: cartServiceIds?.length ? cartServiceIds : offerServiceIds });
      if (problem) return toast({ variant: 'destructive', title: 'Can’t use that code', description: problem });
      if (appliedDiscountCodes.includes(d.code)) return;
      if (!allowStacking) setAppliedDiscountCodes([d.code]);
      else setAppliedDiscountCodes([...appliedDiscountCodes, d.code]);
      setPromoCodeInput('');
    } else toast({ variant: 'destructive', title: 'Invalid Code' });
  };

  const isPerkExhausted = (client: Client, perkId: string, membership: Membership) => {
    if (!client.subscription || client.subscription.status !== 'active') return true;
    const usageCount = safeNumber(client.subscription?.perkUsage?.[perkId]);
    const perkDef    = membership.includedServices?.find(s => s.id === perkId) || membership.includedAddOns?.find(a => a.id === perkId);
    const limit      = safeNumber(perkDef?.quantity || 1);
    if (usageCount >= limit) return true;
    if (!client.subscription?.nextBillingDate) return false;
    const lastUsedStr = client.subscription.perkLastUsed;
    if (!lastUsedStr) return false;
    const lastUsed   = safeDate(lastUsedStr);
    const nextBilling = safeDate(client.subscription.nextBillingDate);
    const cycleStart  = membership.interval === 'yearly' ? subYears(nextBilling, 1) : subMonths(nextBilling, 1);
    if (!isAfter(lastUsed, cycleStart)) return false;
    return usageCount >= limit;
  };

  const availableEntitlements = useMemo(() => {
    if (!selectedClient) return [];
    const items: any[] = [];
    if (selectedClient.activeMembershipId && memberships) {
      const membership = memberships.find((m: any) => m.id === selectedClient.activeMembershipId);
      if (membership) {
        membership.includedServices?.forEach((perk: any) => {
          if (cartServiceIds.includes(perk.id)) {
            const exhausted = isPerkExhausted(selectedClient, perk.id, membership);
            items.push({ type: 'membership', id: membership.id, itemId: perk.id, label: perk.name, subLabel: 'Membership Perk', exhausted, usage: `${safeNumber(selectedClient.subscription?.perkUsage?.[perk.id])}/${perk.quantity}` });
          }
        });
        membership.includedAddOns?.forEach((perk: any) => {
          if (cartServiceIds.includes(perk.id)) {
            const exhausted = isPerkExhausted(selectedClient, perk.id, membership);
            items.push({ type: 'membership', id: membership.id, itemId: perk.id, label: perk.name, subLabel: 'Membership Perk (Add-on)', exhausted, usage: `${safeNumber(selectedClient.subscription?.perkUsage?.[perk.id])}/${perk.quantity}` });
          }
        });
      }
    }
    selectedClient.activePackages?.forEach((p: any) => {
      const pkgDef = packages?.find((pkg: any) => pkg.id === p.packageId);
      if (pkgDef && cartServiceIds.includes(pkgDef.serviceId)) {
        items.push({ type: 'package', id: pkgDef.id, itemId: pkgDef.serviceId, label: pkgDef.name, subLabel: 'Prepaid Bundle', exhausted: p.sessionsRemaining <= 0, usage: `${p.sessionsRemaining} left` });
      }
    });
    return items;
  }, [selectedClient, memberships, packages, cartServiceIds]);

  const handleRedeem = (entitlement: any) => {
    if (entitlement.exhausted) return toast({ variant: 'destructive', title: 'Perk Exhausted', description: 'Usage limit reached for this cycle.' });
    setRedeemedOffer({ type: entitlement.type, id: entitlement.id, itemId: entitlement.itemId });
    toast({ title: 'Entitlement Applied', description: `${entitlement.label} redeemed.` });
  };

  const handleApplyRecoveryPreset = (preset: any) => {
    const amount = preset.type === 'percentage' ? subtotal * (preset.value / 100) : preset.value;
    setRecoveryAmount(Number(amount.toFixed(2)));
    setRecoveryReason(preset.label);
    toast({ title: 'Protocol Active', description: `${preset.label} applied.` });
  };

  const handleWaiveClick = (aptId: string) => {
    setPendingWaiveAptId(aptId);
    setIsPointOfSaleWaiveAuthOpen(true);
  };

  const handleConfirmWaive = (authorizer: Staff, reason: string) => {
    if (pendingWaiveAptId) {
      onWaiveFeeToggle(pendingWaiveAptId, true, authorizer.id, reason, (authorizer as any).approvalToken);
      setIsPointOfSaleWaiveAuthOpen(false);
      setPendingWaiveAptId(null);
      toast({ title: 'Fees Absorbed' });
    }
  };

  const isCartEmpty = appointmentsData.length === 0 && cart.length === 0 && appliedAdjustments.size === 0;
  const totalDiscount     = safeNumber(discount) + safeNumber(membershipDiscount);
  const totalWithRecovery = safeNumber(discount) + safeNumber(membershipDiscount) + safeNumber(recoveryAmount);
  const isFullyComped     = Math.round(recoveryAmount * 100) >= Math.round(subtotal * 100) && subtotal > 0;

  // ── Credit for already-paid deposits ────────────────────────────────────────
  // Only credits deposits whose service hasn't been explicitly marked
  // depositAppliesToBalance: false (e.g. non-refundable booking fees, or
  // deposits that belong to a booth renter rather than the studio). A group's
  // deposit, paid by the organizer, comes off each person's own bill: only the
  // shares of the people on this bill, whoever is checked out first
  // (lib/group-deposit, RX-02 R2).
  const totalPaidDeposits = useMemo(() => depositCredit(appointmentsData || [], groupLeadOf, (id: string) => (services || []).find((x: any) => x.id === id)), [appointmentsData, groupLeadOf, services]);

  // Store credit comes off what's owed (never more than that); it's used when the sale is paid (lib/store-credit).
  const owedBeforeCredit = isFullyComped ? Math.max(0, tipAmount) : Math.max(0, subtotal - totalWithRecovery + (Number(tax) || 0) + tipAmount - totalPaidDeposits);
  const creditUsed = Math.round(Math.min(safeNumber(storeCreditApplied), owedBeforeCredit) * 100) / 100;
  const beforeGiftTotal   = Math.max(0, Math.round((owedBeforeCredit - creditUsed) * 100) / 100);
  // Gift cards on this sale come off what's left to pay (never more than that — and never toward another gift card).
  const giftInCart = (cart || []).filter((i: any) => i.type === 'giftcard').reduce((s2: number, i: any) => s2 + safeNumber(i.price) * safeNumber(i.quantity || 1), 0);
  const giftUsed = Math.round(Math.min(safeNumber(giftCardValue), Math.max(0, beforeGiftTotal - giftInCart)) * 100) / 100;
  const finalTotal = Math.max(0, Math.round((beforeGiftTotal - giftUsed) * 100) / 100);

  // ── Card processing fee passthrough ─────────────────────────────────────────
  // Opt-in per studio via tenant.cardSurchargeEnabled. Rate defaults to 3% if
  // tenant.cardSurchargeRate isn't set. Only applies on the Card tab — cash
  // and "other" payment methods never carry a card processing fee.
  // NOTE: this is a flat estimate, not the exact Stripe fee for this specific
  // card (which varies by card type/region and isn't known until after the
  // charge settles). The estimate is charged to the client; the *actual* fee
  // Stripe takes is recorded separately via the connect-webhook's
  // charge.succeeded handler — the two are reported as separate ledger lines
  // (Card Processing Fee income vs. Processing Fee expense), not netted,
  // since they're each independently relevant for tax reporting.
  const cardSurchargeEnabled = !!selectedTenant?.cardSurchargeEnabled;
  const cardSurchargeRate    = safeNumber(selectedTenant?.cardSurchargeRate) || 0.03;
  const isCardTab             = paymentTab === 'card';
  const cardSurcharge = (cardSurchargeEnabled && isCardTab && finalTotal > 0)
    ? Number((finalTotal * cardSurchargeRate).toFixed(2))
    : 0;
  const amountToCharge = Number((finalTotal + cardSurcharge).toFixed(2));

  const autonomyLimit          = safeNumber(selectedTenant?.maxAutonomousRecoveryAmount) || 0;
  const autonomyPercent        = safeNumber(selectedTenant?.maxAutonomousRecoveryPercent) || 0;
  const currentRecoveryPercent = subtotal > 0 ? (recoveryAmount / subtotal) * 100 : 0;
  const isOverAutonomy         = (autonomyLimit > 0 && recoveryAmount > autonomyLimit) || (autonomyPercent > 0 && currentRecoveryPercent > autonomyPercent);

  // ── Card on file charge ────────────────────────────────────────────────────
  const handleCofCharge = async () => {
    if (!selectedClient || !tenantId) return;
    if (payBlockedNow()) { setCardMode('select'); return; }   // paid already, or a reader payment not confirmed yet
    setIsCofCharging(true);
    try {
      // The sale is saved as its started ticket first, and the charge names it: the server never charges a sale that's
      // already paid (on this screen or another), and the payment is on the ticket the moment it goes through.
      const pendingId = (prepareNow ? await prepareNow({ paymentMethod: 'card_on_file', amountTendered: amountToCharge, cardSurcharge }) : null) || getPendingId?.() || null;
      if (getCreditCut?.()) { setCardMode('select'); return; }   // the store credit was lowered: the new total shows first
      if (prepareNow && !pendingId) { toast({ variant: 'destructive', title: 'The sale couldn’t be started', description: 'Check the internet connection and try again. Nothing was charged.' }); setCardMode('select'); return; }
      if (getTicketPaid?.()) { setCardMode('select'); paidAlready(); return; }
      const res = await fetch('/api/stripe/charge-card', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) },
        body:    JSON.stringify({
          tenantId,
          clientId:    selectedClient.id,
          amountCents: Math.round(amountToCharge * 100),
          surchargeAmountCents: Math.round(cardSurcharge * 100),
          description: 'Studio Services — POS Checkout',
          category:    'Service Revenue',
          noLedger:    true,   // the checkout records the sale itself, line by line (services, products, tax, tip) — not one lump line here
          ...(pendingId ? { pendingId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.code === 'ticket_paid' && data.paidWith) { setTicketPaid?.({ pendingId, ...data.paidWith, paidPayload: data.paidPayload || null }); setCardMode('select'); paidAlready(); return; }
      if (data.code === 'ticket_split') { setCardMode('select'); setSplitActive?.(true); toast({ variant: 'destructive', title: 'Part of this bill is already paid', description: data.error || 'Finish it in Split the bill.' }); return; }
      if (data.code === 'sale_done' || data.code === 'sale_discarded' || data.code === 'no_ticket') { if (prepareNow) await prepareNow(); setCardMode('select'); toast({ variant: 'destructive', title: data.code === 'sale_done' ? 'That sale was already saved' : 'Start the sale again', description: `${data.error || ''} Check the cart, then charge again.`.trim() }); return; }
      if (data.code === 'reader_open' || data.code === 'reader_unknown') { setCardMode('select'); toast({ variant: 'destructive', title: 'Check the card reader payment first', description: data.error }); return; }
      if (data.ok && data.sale === 'paid_twice') {
        // The sale was paid another way while this charge went through: this payment is kept apart for a manager.
        toast({ variant: 'destructive', duration: 20000, title: 'This sale was already paid', description: 'That saved-card payment was taken on top of it, so it’s kept apart for a manager to refund in Needs attention. Save the paid sale.' });
        if (prepareNow) await prepareNow();
        setCardMode('select');
        return;
      }
      if (data.ok) {
        setStripePaymentId(data.paymentIntentId);
        toast({ title: 'Card Charged', description: `$${amountToCharge.toFixed(2)} charged successfully.` });
        // Proceed with the rest of the checkout flow using 'card_on_file' as payment method
        // Save COF payment intent id for after signature
        await onCheckout({ paymentMethod: 'card_on_file', amountTendered: amountToCharge, recoveryAmount, recoveryReason, recoveryApprovalToken, stripePaymentIntentId: data.paymentIntentId, cardSurcharge });
        setCardMode('select');
      } else {
        // No answer from Stripe: the message says to try again in a couple of minutes (the same charge comes back).
        toast({ variant: 'destructive', title: data.unknown ? 'Payment not confirmed' : 'Charge Failed', description: data.reason || 'Could not charge card on file.' });
        setCardMode('select');
      }
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Charge Failed', description: err.message });
      setCardMode('select');
    } finally {
      setIsCofCharging(false);
    }
  };

  // ── Terminal payment ───────────────────────────────────────────────────────
  // The sale is saved as a started ticket before the reader is handed the card, and the payment carries it, so it's
  // accounted for whatever happens to this screen (lib/reader-sale). A payment we couldn't confirm is checked again or
  // cancelled before anything else is taken, and trying again never charges a card twice.
  const [readerPending, setReaderPending] = useState<{ id: string; pendingId: string } | null>(null);
  const [readerBusy, setReaderBusy] = useState<'check' | 'release' | null>(null);
  const lastReaderRef = useRef<{ id: string; pendingId: string } | null>(null);
  const usd = (n: number) => `$${(Math.round(safeNumber(n) * 100) / 100).toFixed(2)}`;
  // Saved for what the card was actually charged. If the sale changed after the charge, it's still saved with that
  // payment, and the receipt is flagged to settle the difference (the server checks too).
  const finishWithReader = async (paymentIntentId: string, already?: boolean, cents?: number) => {
    setReaderPending(null); lastReaderRef.current = null;
    const charged = safeNumber(cents) > 0 ? Math.round(safeNumber(cents)) / 100 : amountToCharge;
    if (already) toast({ title: 'That card payment had already gone through', description: 'The sale is saved with it. Nothing was charged twice.' });
    if (Math.abs(charged - amountToCharge) > 0.009) toast({ variant: 'destructive', duration: 20000, title: 'The total changed after the card was charged', description: `The card was charged ${usd(charged)} and the sale now comes to ${usd(amountToCharge)}. It’s saved with the ${usd(charged)} payment, and the receipt is flagged to settle the difference.` });
    await onCheckout({ paymentMethod: 'terminal', amountTendered: charged, recoveryAmount, recoveryReason, recoveryApprovalToken, stripePaymentIntentId: paymentIntentId, skipLedger: false, cardSurcharge });
    setCardMode('select');
  };
  // A reader payment went through. If the server says the sale was already paid another way, this one is kept apart
  // for a manager to refund, and the sale is saved with the first payment instead (never with this one).
  const afterReaderPaid = async (r: { paymentIntentId?: string; already?: boolean; amountCents?: number; sale?: string }) => {
    if (r.sale === 'paid_twice') {
      setReaderPending(null); lastReaderRef.current = null;
      toast({ variant: 'destructive', duration: 20000, title: 'This sale was already paid', description: 'That card payment was taken on top of it, so it’s kept apart for a manager to refund in Needs attention. Save the sale with the first payment.' });
      if (prepareNow) await prepareNow();   // the ticket says how it was paid, and the screen offers to save it with that
      setCardMode('select');
      return;
    }
    if (r.paymentIntentId) await finishWithReader(r.paymentIntentId, r.already, r.amountCents);
  };
  // The sale is already paid (the screen lost track of it): no other payment is taken for it.
  const paidAlready = () => {
    const tp = getTicketPaid?.() || ticketPaid;
    if (!tp) return false;
    toast({ variant: 'destructive', title: 'This sale is already paid', description: `${tp.cents ? dollars(tp.cents) : 'It'} was paid ${viaWords(tp.via)}. Save the sale with that payment instead of taking another.` });
    return true;
  };
  const handleTerminalPayment = async () => {
    if (!terminal || !readerConnected) {
      setCardMode('reader');
      return;
    }
    if (readerPending) { setCardMode('terminal'); return; }   // the last payment still needs checking first
    if (paidAlready()) return;
    terminal.beginPayment?.();   // the last payment's status never shows (or acts) while this one starts
    setCardMode('terminal');
    const pendingId = (prepareNow ? await prepareNow({ paymentMethod: 'terminal', amountTendered: amountToCharge, cardSurcharge }) : null) || getPendingId?.() || null;
    if (getCreditCut?.()) { setCardMode('select'); return; }
    if (!pendingId) {
      toast({ variant: 'destructive', title: 'The sale couldn’t be started', description: 'Check the internet connection and try again. Nothing was charged.' });
      setCardMode('select');
      return;
    }
    if (getTicketPaid?.()) { setCardMode('select'); paidAlready(); return; }   // it turned out to be paid already
    const last = lastReaderRef.current;
    const previous = last && last.pendingId === pendingId ? last.id : undefined;
    const result = await terminal.collectPayment({
      tenantId,
      clientId:    selectedClient?.id,
      amountCents: Math.round(amountToCharge * 100),
      description: (selectedTenant as any)?.name ? `${(selectedTenant as any).name} — front desk` : 'Front desk',
      saveCard:    saveNewCard && !!selectedClient,
      kind:        'sale',
      pendingId,
      previousPaymentIntentId: previous,
    });
    if (result.paymentIntentId) lastReaderRef.current = { id: result.paymentIntentId, pendingId };
    if (result.ok && result.paymentIntentId) { await afterReaderPaid(result); return; }
    if (result.code === 'ticket_paid' && result.paidWith) { setTicketPaid?.({ pendingId, ...result.paidWith }); setCardMode('select'); paidAlready(); return; }
    if (result.code === 'ticket_split') { setCardMode('select'); setSplitActive?.(true); toast({ variant: 'destructive', title: 'Part of this bill is already paid', description: result.error || 'Finish it in Split the bill.' }); return; }
    if (result.unknown && result.paymentIntentId) setReaderPending({ id: result.paymentIntentId, pendingId });
  };
  // A bar tab with a card held (lib/bar-tab, api/bar 'charge'): the check is taken from that card, no tap needed, never
  // more than what's held. It's the sale's own card reader payment, named on its ticket first, like any reader payment.
  const heldTab: any = (appointmentsData || []).map((d: any) => d.appointment).find((a: any) => a?.barTab && a?.cardHold?.state === 'held' && a?.cardHold?.id) || null;
  const heldCents = Math.round(Number(heldTab?.cardHold?.cents) || 0);
  const [heldBusy, setHeldBusy] = useState(false);
  const chargeHeldCard = async () => {
    if (!heldTab || heldBusy || payBlockedNow()) return;
    setHeldBusy(true);
    try {
      const pendingId = (prepareNow ? await prepareNow({ paymentMethod: 'terminal', amountTendered: amountToCharge, cardSurcharge }) : null) || getPendingId?.() || null;
      if (getCreditCut?.()) return;
      if (!pendingId) { toast({ variant: 'destructive', title: 'The sale couldn’t be started', description: 'Check the internet connection and try again. Nothing was charged.' }); return; }
      if (getTicketPaid?.()) { paidAlready(); return; }
      const res = await fetch('/api/bar', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) },
        body: JSON.stringify({ tenantId, action: 'charge', visitId: heldTab.id, pendingId, amountCents: Math.round(amountToCharge * 100) }) }).catch(() => null);
      const d: any = res ? await res.json().catch(() => ({})) : {};
      if (d?.ok && d.paymentIntentId) { await afterReaderPaid({ paymentIntentId: d.paymentIntentId, amountCents: d.amountCents, already: !!d.already, sale: d.sale }); return; }
      if (d?.code === 'ticket_paid' && d.paidWith) { setTicketPaid?.({ pendingId, ...d.paidWith }); paidAlready(); return; }
      toast({ variant: 'destructive', title: 'The held card wasn’t charged', description: d?.error || 'Check the internet connection and try again, or take the payment another way.' });
    } finally { setHeldBusy(false); }
  };
  const checkReaderAgain = async () => {
    if (!terminal || !readerPending) return;
    setReaderBusy('check');
    try {
      const r = await terminal.confirmPayment({ tenantId, paymentIntentId: readerPending.id, clientId: selectedClient?.id, saveCard: saveNewCard && !!selectedClient });
      if (r.ok) { await afterReaderPaid({ ...r, paymentIntentId: readerPending.id }); return; }
      if (!r.unknown) { setReaderPending(null); toast(r.refunded ? { title: 'That card payment was refunded', description: 'It can’t pay for this sale. Take the payment again, or another way.' } : { title: 'The card wasn’t charged', description: 'Take the payment again, or another way.' }); }
    } finally { setReaderBusy(null); }
  };
  // Cash or another way while a reader payment for the sale isn't confirmed would risk taking it twice: check it first.
  const readerUnsettled = () => {
    if (!readerPending) return false;
    toast({ variant: 'destructive', title: 'Check the card payment first', description: 'A card reader payment for this sale isn’t confirmed yet. Check it again or cancel it, then take the payment another way.' });
    return true;
  };
  // Every other way to pay checks both first: an unconfirmed reader payment, and a sale already paid.
  // (A sale with something sold only to adults waits for their ID check: lib/id-age, AgeGate. A payment link isn't sent
  // for it before then either, since nobody could check it.)
  const ageBlocked = () => Number(ageNeed?.min) > 0 && !ageCheck;
  const payBlockedNow = () => ageBlocked() || readerUnsettled() || paidAlready();
  const cancelReaderPayment = async () => {
    if (!terminal || !readerPending) return;
    setReaderBusy('release');
    try {
      const r = await terminal.releasePayment({ tenantId, paymentIntentId: readerPending.id });
      if (r.charged) {
        if (r.sale === 'paid_twice') { await afterReaderPaid({ ...r, paymentIntentId: readerPending.id, sale: 'paid_twice' }); return; }
        toast({ title: 'That payment had gone through', description: 'Saving the sale with it. Nothing was charged twice.' }); await finishWithReader(readerPending.id, false, r.amountCents); return;
      }
      if (r.ok) { setReaderPending(null); setCardMode('select'); toast(r.refunded ? { title: 'That card payment was refunded', description: 'Nothing is owed on it. Take the payment again, or another way.' } : { title: 'Payment cancelled', description: 'Nothing was charged. Take it again, or another way.' }); return; }
      toast({ variant: 'destructive', title: r.unknown ? 'Still can’t reach payments' : 'Couldn’t cancel it', description: r.error || 'Check the internet connection, then try again.' });
    } finally { setReaderBusy(null); }
  };

  // Reset card mode when payment tab changes
  // ── The client screen (an iPad at the desk): live ticket, tip, card-on-file approval, thank-you ──
  const cs = useClientScreen(tenantId);
  // ── The client's own phone, through their visit link (no iPad needed: a solo provider uses it from their phone) ──
  const vs = useVisitScreen(tenantId);
  // ── What kind of sale is this? (lib/sale-profile) — tip, rebooking, moments and signatures follow it ──
  const profile = useMemo(() => {
    const csS = (selectedTenant as any)?.clientScreen || {};
    const visits = (appointmentsData || []).map((d: any) => ({ clientId: d.appointment?.clientId || null, clientName: d.appointment?.clientName || (clients || []).find((c: any) => c.id === d.appointment?.clientId)?.name || null,
      serviceId: d.service?.id || d.appointment?.serviceId || null, serviceName: d.service?.name || null, staffId: d.appointment?.staffId || null, addOnIds: d.appointment?.addOnIds || [], appointmentId: d.appointment?.id || null,
      amount: safeNumber(getServicePrice(d.service, d.staff)) }));
    const items = (cart || []).map((it: any) => ({ type: it.type || ((it as any).interval ? 'membership' : 'product'), name: it.name, id: it.id, interval: (it as any).interval, price: safeNumber(it.price), amount: safeNumber(it.price) * safeNumber(it.quantity || 1), depositForLabel: (it as any).depositForLabel || null }));
    const fees = Array.from(appliedAdjustments || []).map((id: any) => (clients || []).flatMap((c: any) => c.unpaidFees || []).find((x: any) => x.feeId === id)).filter(Boolean).map((f: any) => ({ name: f.reason, amount: safeNumber(f.feeAmount) }));
    return saleProfileOf({ visits, items, fees, payerId: selectedClientId || null, payerName: selectedClient?.name || null }, { tipScope: (appointmentsData || []).some((d: any) => d.appointment?.isTable) ? 'everything' : ['services_retail', 'everything'].includes(csS.tipScope) ? csS.tipScope : 'services', membershipTerms: csS.membershipTerms || '' });
  }, [appointmentsData, cart, appliedAdjustments, clients, selectedClientId, selectedClient, selectedTenant]);
  const splitLines = useMemo(() => {
    const out: any[] = [];
    for (const d of appointmentsData || []) { const who = d.appointment?.clientId || selectedClientId || null; const nm = d.appointment?.clientName || (clients || []).find((c: any) => c.id === who)?.name || null;
      out.push({ key: `v-${d.appointment?.id}`, label: d.service?.name || 'Service', amount: safeNumber(getServicePrice(d.service, d.staff)), personId: who, personName: nm });
      for (const id of d.appointment?.addOnIds || []) { const ad = (services || []).find((x: any) => x.id === id); if (ad) out.push({ key: `a-${d.appointment?.id}-${id}`, label: `+ ${ad.name}`, amount: safeNumber(getServicePrice(ad, d.staff)), personId: who, personName: nm }); } }
    for (const it of cart || []) out.push({ key: `i-${it.id}`, label: it.name, amount: safeNumber(it.price) * safeNumber(it.quantity || 1), personId: selectedClientId || null, personName: selectedClient?.name || null });
    return out.filter((l) => l.amount > 0);
  }, [appointmentsData, cart, services, clients, selectedClientId, selectedClient]);
  const splitPeople = useMemo(() => { const ids = new Set<string>([selectedClientId, ...splitLines.map((l: any) => l.personId)].filter(Boolean) as string[]);
    return [...ids].map((id) => { const c: any = (clients || []).find((x: any) => x.id === id); return { id, name: c?.name || 'Guest', card: c?.cardOnFile?.paymentMethodId ? `${String(c.cardOnFile.brand || 'card')} ${c.cardOnFile.last4 || ''}`.trim() : null }; }); }, [splitLines, clients, selectedClientId]);
  const lastProfileRef = useRef<any>(null); if (!isCartEmpty) lastProfileRef.current = profile;   // remembered for the thank-you (the cart is empty by then)
  const screenTicket = useMemo(() => {
    const momentLines = (moments || []).map((m: any) => m.screenLine).slice(0, 2);
    if (isCartEmpty) return selectedClient ? { clientFirst: String(selectedClient?.name || '').split(' ')[0], lines: [], moments: momentLines, subtotal: 0, discount: 0, tax: 0, tip: 0, total: 0, paid: 0, due: 0 } : null;
    const lines: any[] = [];
    for (const d of appointmentsData || []) {
      const o = d.appointment?.checkoutState?.serviceStaffOverrides || {};
      const forWho = d.appointment?.clientId && d.appointment.clientId !== selectedClientId ? String((clients || []).find((c: any) => c.id === d.appointment.clientId)?.name || d.appointment.clientName || '').split(' ')[0] : '';
      lines.push({ label: d.service?.name || 'Service', amount: redeemedOffer?.itemId === d.service?.id ? 0 : safeNumber(getServicePrice(d.service, d.staff)), note: forWho ? `for ${forWho}` : null });
      for (const id of d.appointment?.addOnIds || []) { const ad = (services || []).find((x: any) => x.id === id); if (ad) lines.push({ label: `+ ${ad.name}`, amount: redeemedOffer?.itemId === id ? 0 : safeNumber(getServicePrice(ad, (staff || []).find((m: any) => m.id === (o[id] || d.appointment.staffId)))) }); }
    }
    for (const it of cart || []) lines.push({ label: `${it.name}${it.quantity > 1 ? ` ×${it.quantity}` : ''}`, amount: safeNumber(it.price) * safeNumber(it.quantity),
      ...((it as any).type === 'giftcard' && (it as any).gift ? { note: (it as any).gift.sendVia === 'text' ? `texted${(it as any).gift.sendAt ? ` ${new Date((it as any).gift.sendAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}` : (it as any).gift.sendVia === 'email' ? `emailed${(it as any).gift.sendAt ? ` ${new Date((it as any).gift.sendAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}` : (it as any).gift.sendVia === 'print' ? 'printed' : null,
        gift: { design: (it as any).gift.design || null, line: (it as any).gift.line || null, to: (it as any).gift.recipientName || null, amount: safeNumber(it.price) } } : {}) });   // the iPad shows the card being bought
    for (const id of Array.from(appliedAdjustments || [])) { const f = (clients || []).flatMap((c: any) => c.unpaidFees || []).find((x: any) => x.feeId === id); if (f) lines.push({ label: f.reason || 'Owed balance', amount: safeNumber(f.feeAmount) }); }
    return { clientFirst: String(selectedClient?.name || '').split(' ')[0], lines, moments: profile.moments ? momentLines : [], context: profile.context, subtotal: safeNumber(subtotal), discount: safeNumber(totalDiscount) + safeNumber(recoveryAmount), tax: safeNumber(tax), taxLabel: taxLabel || 'Sales tax', tip: safeNumber(tipAmount), giftCard: safeNumber(giftUsed), credit: safeNumber(creditUsed), fee: isCardTab ? safeNumber(cardSurcharge) : 0, total: safeNumber(finalTotal) + safeNumber(totalPaidDeposits), paid: safeNumber(totalPaidDeposits), due: safeNumber(isCardTab ? amountToCharge : finalTotal) };
  }, [profile, moments, isCartEmpty, appointmentsData, cart, appliedAdjustments, clients, services, staff, redeemedOffer, selectedClient, selectedClientId, subtotal, totalDiscount, recoveryAmount, tax, taxLabel, tipAmount, finalTotal, totalPaidDeposits, isCardTab, amountToCharge, giftUsed, creditUsed, cardSurcharge]);
  const screenTicketKey = JSON.stringify(screenTicket);
  useEffect(() => { if (!cs.connected || (lastSale && isCartEmpty)) return; const t = setTimeout(() => { cs.push(screenTicket); }, 500); return () => clearTimeout(t); }, [cs.connected, screenTicketKey, !!lastSale]); // eslint-disable-line react-hooks/exhaustive-deps
  const thankedRef = useRef<string | null>(null);
  const rebookCtxOf = (_ls: any) => { const rb = lastProfileRef.current?.rebook; return rb ? { clientId: rb.clientId, serviceId: rb.serviceId, staffId: rb.staffId, addOnIds: rb.addOnIds || [], appointmentId: rb.appointmentId } : null; };   // retail-only, fees, memberships… → no rebooking
  useEffect(() => { if (cs.connected && lastSale?.receiptId && thankedRef.current !== lastSale.receiptId) { thankedRef.current = lastSale.receiptId; cs.ask('thanks', { receiptId: lastSale.receiptId, total: lastSale.collected ?? lastSale.total, clientFirst: String(lastSale.clientName || '').split(' ')[0], rebook: rebookCtxOf(lastSale) }); } }, [cs.connected, lastSale?.receiptId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tipReq, setTipReq] = useState<string | null>(null);
  const [cofReq, setCofReq] = useState<{ id: string | null; amount: number; status: 'waiting' | 'approved' | 'declined'; consentId?: string | null } | null>(null);
  const [cofSkip, setCofSkip] = useState(false);
  useEffect(() => {
    const r = cs.response; if (!r) return;
    if (tipReq && r.requestId === tipReq && r.kind === 'tip') { handleTotalTipChange(safeNumber(r.tip), 'even'); if (r.tipAllocations && Object.keys(r.tipAllocations).length) { setTipMode('custom'); setTipAllocations(r.tipAllocations); } setTipReq(null); toast({ title: safeNumber(r.tip) > 0 ? `Tip added — $${safeNumber(r.tip).toFixed(2)}` : 'No tip' }); }
    if (r.kind === 'rebook' && r.booked) toast({ title: `${String(lastSale?.clientName || '').split(' ')[0] || 'They'} booked their next visit`, description: r.label });
    if (cofReq?.id && r.requestId === cofReq.id && r.kind === 'approve') setCofReq({ ...cofReq, status: r.approved ? 'approved' : 'declined', consentId: r.consentId || null });
  }, [cs.response?.requestId]); // eslint-disable-line react-hooks/exhaustive-deps
  // ── The automatic flow (Settings → Client screen → "Run it automatically"): the iPad follows the checkout ──
  const csSet = (selectedTenant as any)?.clientScreen || {};
  const autoOn = cs.connected && csSet.auto !== false;
  const autoTipOn = autoOn && csSet.autoTip !== false && !studentsNoTips && profile.tip.ask;   // never on a fee / deposit / membership-only sale
  const ticketKey = `${selectedClientId || ''}|${(appointmentsData || []).map((d: any) => d.appointment?.id).join(',')}|${(cart || []).map((c: any) => `${c.id}x${c.quantity}`).join(',')}`;
  const tipAskedFor = useRef<string | null>(null);
  // Rent and tuition are money owed on an account — a sale of only those is never tipped.
  const accountOnly = (cart || []).length > 0 && (cart || []).every((i: any) => ['rent', 'tuition'].includes(i.type)) && !(appointmentsData || []).length;
  const tipBase = Math.round((profile.tip.base * (csSet.tipOn === 'after_tax' && safeNumber(subtotal) > 0 ? 1 + safeNumber(tax) / safeNumber(subtotal) : 1)) * 100) / 100;   // the tippable lines only
  const askTipAuto = async () => { if (tipAskedFor.current === ticketKey || tipReq) return; tipAskedFor.current = ticketKey; const id = await cs.ask('tip', { providers: tipPeople.length > 1 && (selectedTenant as any)?.tipSharing?.mode !== 'pool' ? tipPeople.map((p) => ({ id: p.id, name: p.name })) : [], base: tipBase }); if (id) setTipReq(id); };
  // Card on file asks for the tip on the iPad first (once per ticket). Cash doesn't: the iPad shows the total, then
  // their change with "Keep it as a tip" / "My change, please" — that's the tip moment for cash.
  useEffect(() => { if (!autoTipOn || isCartEmpty) return; if (paymentTab === 'card' && cardMode === 'cof_tip') askTipAuto(); }, [autoTipOn, paymentTab, cardMode, ticketKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Card on file: when the tip's chosen, move on; then the approval request goes to the iPad by itself.
  useEffect(() => { if (autoOn && paymentTab === 'card' && cardMode === 'cof_tip' && tipAskedFor.current === ticketKey && !tipReq) setCardMode('cof_confirm'); }, [autoOn, tipReq, cardMode, paymentTab, ticketKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const cofAutoSent = useRef<string | null>(null);
  // Cash: the iPad shows what's due, then their change — with "keep it as a tip".
  const cashShown = useRef<string>('');
  const changeDoneFor = useRef<number | null>(null);
  const [changeReq, setChangeReq] = useState<{ id: string; change: number } | null>(null);
  useEffect(() => {
    if (!autoOn || paymentTab !== 'cash' || isCartEmpty || tipReq || lastSale) return;
    const due = Math.round(safeNumber(finalTotal) * 100) / 100; const tendered = Math.round(safeNumber(amountTendered) * 100) / 100; const change = Math.round((tendered - due) * 100) / 100;
    const key = `${due}|${tendered}`; if (cashShown.current === key || (changeDoneFor.current !== null && changeDoneFor.current === tendered)) return;
    const t = setTimeout(async () => { cashShown.current = key;
      if (tendered > 0 && change > 0.009) { const id = await cs.ask('change', { due, tendered, change }); if (id) setChangeReq({ id, change }); }
      else cs.ask('cash', { due }); }, 600);
    return () => clearTimeout(t);
  }, [autoOn, paymentTab, finalTotal, amountTendered, tipReq, isCartEmpty, lastSale]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const r = cs.response; if (!r || !changeReq || r.requestId !== changeReq.id || r.kind !== 'change') return;
    const kept = Math.min(changeReq.change, safeNumber(r.keepAmount ?? (r.keep ? changeReq.change : 0)));
    changeDoneFor.current = Math.round(safeNumber(amountTendered) * 100) / 100;   // the total grows by the tip — don't ask again for the same cash
    if (kept > 0) { handleTotalTipChange(Math.round((safeNumber(tipAmount) + kept) * 100) / 100); const back = Math.round((changeReq.change - kept) * 100) / 100;
      toast({ title: `They kept $${kept.toFixed(2)} as a tip`, description: back > 0 ? `Give them $${back.toFixed(2)} change.` : 'No change to give.' }); }
    else toast({ title: `Give them $${changeReq.change.toFixed(2)} change` });
    setChangeReq(null); }, [cs.response?.requestId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The client pays on the iPad (card form) or their phone (QR). Tip first when automatic; then the sale completes by itself.
  const [payReq, setPayReq] = useState<{ id: string; amount: number } | null>(null);
  const [payAfterTip, setPayAfterTip] = useState(false);
  const payOnIpadOn = cs.connected && csSet.payOnScreen !== false || cs.connected && csSet.payOnPhone !== false;
  // Where the payment being waited for was sent: the iPad, or the client's own phone (their visit link).
  const [payVia, setPayVia] = useState<'screen' | 'visit'>('screen');
  const pt = payVia === 'visit' ? vs : cs;
  // Their visit (the one this sale is for) — the visit link it can be sent to: one that has a link that's on, and isn't a
  // renter's own booking (paid to the renter), with card payments connected.
  const visitAppt: any = ((appointmentsData || []).find((d: any) => d.appointment?.id && (!selectedClientId || d.appointment.clientId === selectedClientId))?.appointment) || null;
  const visitApptId: string | null = visitAppt?.id || null;
  const payOnVisitOn = csSet.payOnVisitLink !== false && !!visitApptId && !!selectedClient && !!(selectedTenant as any)?.stripeAccountId
    && !!visitAppt?.checkInToken && !visitAppt?.linkRevokedAt && !visitAppt?.isRenterBooking && !visitAppt?.renterProviderId;
  // How the link reaches them, said on the row before it's sent.
  const reachBy = selectedClient?.phone && !(selectedClient as any)?.smsOptOut && (selectedClient as any)?.smsConsent !== false ? 'text' : selectedClient?.email ? 'email' : null;
  // One payment asked for at a time: while one is on its way the rows wait (and say so), and a second tap does nothing.
  const sending = useRef(false); const canceling = useRef(false); const [sendingVia, setSendingVia] = useState<'screen' | 'visit' | 'cancel' | null>(null);
  // One request: the iPad runs review → tip → pay by itself (the tip is added to the payment on the server).
  const sendPayToScreen = async (via: 'screen' | 'visit' = 'screen') => { if (sending.current || canceling.current) return; sending.current = true; setSendingVia(via);
    try { await sendPayToScreenNow(via); } finally { sending.current = false; setSendingVia(null); } };
  const sendPayToScreenNow = async (via: 'screen' | 'visit') => { const amount = Math.round(safeNumber(amountToCharge) * 100) / 100;
    // What it was sent for: if the desk moves to another client or changes the sale while it's on its way, the answer is
    // for a sale that's no longer on screen, so it's called off rather than waited for.
    const forKey = ticketKey;
    // The tip is asked for on the screen they pay on (unless one's already set here); never on a sale that isn't tipped.
    const askTip = via === 'visit' ? csSet.autoTip !== false && !studentsNoTips && profile.tip.ask && safeNumber(tipAmount) === 0 : autoTipOn && safeNumber(tipAmount) === 0;
    // The sale is saved as its started ticket first, as it is now, so the payment is never without one.
    const pendingId = (prepareNow ? await prepareNow({ paymentMethod: 'card', amountTendered: amount, cardSurcharge }) : null) || getPendingId?.() || null;
    if (getCreditCut?.()) return;
    if (getTicketPaid?.()) { paidAlready(); return; }
    // Never asked for without its ticket: the payment would have no sale to be recorded on.
    if (!pendingId) { toast({ variant: 'destructive', title: 'The sale couldn’t be saved first', description: 'Check the internet connection and try again. Nothing was charged.' }); return; }
    const payload = { amount, clientId: selectedClient?.id || null, pendingId, askTip, tipBase, providers: tipPeople.length > 1 && (selectedTenant as any)?.tipSharing?.mode !== 'pool' ? tipPeople.map((p) => ({ id: p.id, name: p.name })) : [] };
    let r: any;
    if (via === 'visit') {
      const o: any = visitApptId ? await vs.open(visitApptId) : null;
      if (!o?.ok) { toast({ title: 'It couldn’t be sent to their phone', description: o?.error || 'Check the connection, or take the card another way. Nothing was charged.' }); return; }
      await vs.push(screenTicket, o.screenId);   // the bill they see, line by line
      if (ticketKeyRef.current !== forKey) return;
      r = await vs.askFull('pay', payload, o.screenId);
      if (r?.ok && ticketKeyRef.current !== forKey) { void vs.askFull('idle', {}, o.screenId);
        toast({ title: 'The sale changed while it was being sent', description: `So it was called off on their phone${r.notified ? ' (they may still see the message)' : ''}. Nothing was charged; send it again if it’s still theirs.` }); return; }
    } else r = await (cs.askFull || cs.ask)('pay', payload);
    const id = typeof r === 'string' ? r : r?.ok ? r.requestId : null;
    if (id) { setPayVia(via); setPayReq({ id, amount });
      if (via === 'visit') { const who = firstOf(selectedClient?.name) || 'the client';
        toast(r?.notified === 'text' ? { title: `We texted ${who} their link`, description: 'They choose a tip and pay from their visit link. The sale completes by itself once it’s paid.' }
          : r?.notified === 'email' ? { title: `We emailed ${who} their link`, description: 'They choose a tip and pay from their visit link. The sale completes by itself once it’s paid.' }
          : { title: `It’s on ${who}’s visit link`, description: 'We couldn’t text or email them, so ask them to open their visit link. The sale completes by itself once it’s paid.' }); }
      return; }
    // The server wouldn't start it: the sale is already paid (on another screen), being split, or a card reader payment is still going.
    if (r?.code === 'ticket_paid' && r.paidWith) { setTicketPaid?.({ pendingId, ...r.paidWith, paidPayload: r.paidPayload || null }); paidAlready(); return; }
    if (r?.code === 'ticket_split') { setSplitActive?.(true); toast({ variant: 'destructive', title: 'Part of this bill is already paid', description: r.error || 'Finish it in Split the bill.' }); return; }
    if (r?.code === 'sale_done' || r?.code === 'sale_discarded' || r?.code === 'no_ticket') { if (prepareNow) await prepareNow(); toast({ variant: 'destructive', title: r.code === 'sale_done' ? 'That sale was already saved' : 'Start the sale again', description: `${r.error || ''} Check the cart, then ask for the payment again.`.trim() }); return; }
    if (r?.code === 'reader_open' || r?.code === 'reader_unknown') { toast({ variant: 'destructive', title: 'Check the card reader payment first', description: r.error }); return; }
    if (r?.code === 'screen_processing') { toast({ title: 'A payment is still going through', description: r.error }); return; }
    if (r?.code === 'screen_unknown') { toast({ title: 'Try again in a moment', description: r.error }); return; }
    if (via === 'visit') { toast({ title: 'It couldn’t be sent to their phone', description: r?.error || 'Check the connection, or take the card another way. Nothing was charged.' }); return; }
    toast({ variant: 'destructive', title: 'The client screen couldn’t start the payment', description: r?.error || 'Check Stripe is connected, or take the card another way.' }); };
  const ticketKeyRef = useRef(''); ticketKeyRef.current = ticketKey;
  // Calling off the payment on the iPad or their phone. Only the server saying it's done counts: one going through at the
  // bank, or one that couldn't be reached, is still open, so the desk keeps waiting (and can try again). Nothing new is
  // sent while it's being called off.
  const cancelPayOn = async (via: 'screen' | 'visit', keep: { id: string; amount: number } | null) => {
    canceling.current = true; setSendingVia('cancel');
    try {
      const r: any = via === 'visit' ? await vs.askFull('idle') : await (cs.askFull ? cs.askFull('idle') : cs.ask('idle').then((id: any) => ({ ok: !!id })));
      if (r?.ok) return true;
      if (keep) { setPayVia(via); setPayReq(keep); }
      const where = via === 'visit' ? 'their phone' : cs.name || 'the client screen';
      toast(r?.code === 'screen_processing' ? { title: 'Their payment is still going through', description: 'It can’t be called off now. The sale completes by itself once it’s through.' }
        : { title: 'It couldn’t be called off just now', description: `The payment is still open on ${where}. ${keep ? 'Tap Cancel again in a moment.' : via === 'visit' ? 'It closes by itself within half an hour, and can’t be paid once the sale is saved.' : 'It can’t be paid once the sale is saved.'}` });
      return false;
    } finally { canceling.current = false; setSendingVia(null); } };
  // Leaving checkout while they're paying on their phone calls it off, so it can't be paid after the desk has moved on.
  const leaveRef = useRef<null | (() => void)>(null);
  leaveRef.current = payVia === 'visit' && payReq && vs.screenId ? () => { void vs.askFull('idle'); } : null;
  useEffect(() => () => { leaveRef.current?.(); }, []);
  // Open on their phone for a while (lib/client-screen VISIT_PAY_MINUTES), then called off here as well as on the server.
  useEffect(() => { if (payVia !== 'visit' || !payReq) return; const at = Date.parse(vs.request?.id === payReq.id ? vs.request?.expiresAt || '' : '');
    if (!Number.isFinite(at)) return; const req = payReq;
    // Not called off yet (still going through at the bank, or not reached): asked again every 30 seconds.
    let t: any = null; let live = true;
    const tryClose = async () => { const r: any = await vs.askFull('idle'); if (!live) return;
      if (!r?.ok) { t = setTimeout(tryClose, 30000); return; }
      if (r.paymentClosed === 'paid') return;   // it went through as it closed: the late-payment notice handles it
      setPayReq((p) => (p && p.id === req.id ? null : p)); setPayVia('screen');
      toast({ title: 'The payment on their phone timed out', description: 'Nothing was charged. Send it again, or take the card another way.' }); };
    t = setTimeout(tryClose, Math.max(0, at - Date.now()) + 1500);
    return () => { live = false; clearTimeout(t); }; }, [payVia, payReq?.id, vs.request?.expiresAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const startPayOnIpad = () => { if (payBlockedNow()) return; tipAskedFor.current = ticketKey; sendPayToScreen('screen'); };
  const startPayOnPhone = () => { if (payBlockedNow()) return; tipAskedFor.current = ticketKey; sendPayToScreen('visit'); };
  // ── A payment link after the visit (lib/visit-pay-link): the client has left, so their total goes to their visit link,
  //    open for two days, and this screen moves on. The message opens first where the business wants that. ──
  const mayPayLink = typeof canMe === 'function' ? !!canMe('messages.money') : canDo(selectedTenant, role, 'messages.money');   // by their own role, as the server checks it
  const laterOn = payOnVisitOn && mayPayLink;
  const laterOpens = opensFirstFor(selectedTenant, role);
  const [laterOpen, setLaterOpen] = useState(false);
  const sendLater = async (text?: string, via?: Via[]): Promise<{ ok: boolean; said?: string; error?: string }> => {
    if (sending.current || canceling.current) return { ok: false, error: 'One moment: a payment is already on its way.' };
    if (payBlockedNow()) return { ok: false, error: 'This sale can’t be sent now.' };
    sending.current = true; setSendingVia('visit');
    try {
      const amount = Math.round(safeNumber(amountToCharge) * 100) / 100; const forKey = ticketKey;
      const pendingId = (prepareNow ? await prepareNow({ paymentMethod: 'card', amountTendered: amount, cardSurcharge }) : null) || getPendingId?.() || null;
      if (getCreditCut?.()) return { ok: false, error: 'The store credit changed. Check the new total, then send it again.' };
      if (getTicketPaid?.()) { paidAlready(); return { ok: false, error: 'This sale is already paid.' }; }
      if (!pendingId) return { ok: false, error: getPayLinkOpen?.()?.error || 'The sale couldn’t be saved first. Check the connection and try again. Nothing was charged.' };
      const o: any = visitApptId ? await vs.open(visitApptId) : null;
      if (!o?.ok) return { ok: false, error: o?.error || 'Their visit link couldn’t be reached. Try again, or take the card another way.' };
      await vs.push(screenTicket, o.screenId);
      if (ticketKeyRef.current !== forKey) return { ok: false, error: 'The sale changed while it was being sent. Check it and send it again.' };
      const askTip = csSet.autoTip !== false && !studentsNoTips && profile.tip.ask && safeNumber(tipAmount) === 0;
      const r: any = await vs.askFull('pay', { amount, clientId: selectedClient?.id || null, pendingId, askTip, tipBase, later: true,
        providers: tipPeople.length > 1 && (selectedTenant as any)?.tipSharing?.mode !== 'pool' ? tipPeople.map((p) => ({ id: p.id, name: p.name })) : [],
        ...(typeof text === 'string' ? { text } : {}), ...(via ? { channels: via } : {}) }, o.screenId);
      if (r?.ok) {
        const who = firstOf(selectedClient?.name) || 'They';
        const until = r.until ? new Date(r.until).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
        const said = `${r.notified === 'held' ? `It goes to ${who} when your quiet hours end` : `Sent to ${who} by ${r.notified === 'both' ? 'text and email' : r.notified === 'text' ? 'text' : 'email'}`}. ${who} can pay from their visit link${until ? ` until ${until}` : ''}, and you’ll be told when it’s paid.`;
        moveOnAfterLink?.(); return { ok: true, said };
      }
      if (r?.code === 'ticket_paid' && r.paidWith) { setTicketPaid?.({ pendingId, ...r.paidWith, paidPayload: r.paidPayload || null }); paidAlready(); return { ok: false, error: 'This sale is already paid.' }; }
      return { ok: false, error: r?.error || 'It couldn’t be sent. Nothing was charged.' };
    } finally { sending.current = false; setSendingVia(null); }
  };
  const startLater = () => { if (ageBlocked()) { toast({ variant: 'destructive', title: 'Check their ID first', description: `${(ageNeed?.names || []).join(', ') || 'Something on this sale'} is sold only to people ${ageNeed?.min} or over. Check their ID here before a payment link goes out.` }); return; }
    if (payBlockedNow()) return; if (laterOpens) { setLaterOpen(true); return; }
    void sendLater().then((x) => toast(x.ok ? { title: 'Payment link sent', description: x.said } : { variant: 'destructive', title: 'It wasn’t sent', description: x.error })); };
  // Opened from the visit's "Payment link" tile (?later=1): the card choices, with this one opened once the total is in.
  const laterAsked = useRef(false);
  useEffect(() => { if (laterAsked.current || isCartEmpty || !laterOn || !(amountToCharge > 0)) return;
    try { if (new URLSearchParams(window.location.search).get('later') !== '1') return; } catch { return; }
    laterAsked.current = true; setPaymentTab('card'); setCardMode('select'); startLater(); }, [isCartEmpty, laterOn, amountToCharge]); // eslint-disable-line react-hooks/exhaustive-deps
  // Whether the sale on the screen still comes to what the paid ticket was charged (if not, something was added or
  // changed since: "Save the paid sale" saves it as it was paid, and keeps what was added as a new sale).
  const surchargeAny = cardSurchargeEnabled && finalTotal > 0 ? Number((finalTotal * cardSurchargeRate).toFixed(2)) : 0;
  const ticketDueCents = ticketPaid ? Math.round((finalTotal + surchargeAny + safeNumber(ticketPaid.tip)) * 100) : 0;
  useEffect(() => { const r = pt.response; if (!r || !payReq || r.requestId !== payReq.id || r.kind !== 'pay' || !r.paid) return;
    const amt = payReq.amount; setPayReq(null);
    // A sale is only ever saved with the payment that paid for it: without its reference, the ticket is checked again.
    if (!r.paymentIntentId) { if (prepareNow) void prepareNow(); toast({ variant: 'destructive', duration: 20000, title: 'Check this sale before charging again', description: 'The client screen says it was paid. If the sale shows as paid, save the paid sale; nothing more should be charged.' }); return; }
    if (r.saved) toast({ title: 'Card saved for next time' });
    onCheckout({ paymentMethod: 'card', amountTendered: safeNumber(r.amount) || amt, recoveryAmount, recoveryReason, recoveryApprovalToken, stripePaymentIntentId: r.paymentIntentId, cardSurcharge, tipOverride: Math.round((safeNumber(tipAmount) + safeNumber(r.tip)) * 100) / 100,
      // who the tip goes to: the client's choice on the screen, else the split chosen here (even / by what each did)
      tipAllocationsOverride: (() => { const all = Math.round((safeNumber(tipAmount) + safeNumber(r.tip)) * 100) / 100; if (!(all > 0) || !tipPeople.length) return {};
        const extra = r.tipAllocations && Object.keys(r.tipAllocations).length ? r.tipAllocations : splitTip(safeNumber(r.tip), tipPeople, tipMode === 'even' ? 'even' : 'value');
        const out: Record<string, number> = { ...(tipAllocations || {}) }; for (const [k, v] of Object.entries(extra)) out[k] = Math.round(((out[k] || 0) + Number(v)) * 100) / 100; return out; })() } as any);
  }, [cs.response?.requestId, vs.response?.requestId, vs.response?.paid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCofReq(null); setCofSkip(false); setTipReq(null); setChangeReq(null); setPayReq(null); setPayAfterTip(false); setSignReq(null); cashShown.current = ''; changeDoneFor.current = null; }, [selectedClientId, lastSale?.receiptId]);   // never carry one client's approval to the next
  // ── When things change, nothing is left hanging on the iPad ──
  // Another client → cancel whatever was waiting (a tip, an approval, a payment — cancelled at Stripe).
  const prevClientRef = useRef<string | null>(selectedClientId || null);
  useEffect(() => { const prev = prevClientRef.current; prevClientRef.current = selectedClientId || null;
    if (cs.connected && prev && prev !== (selectedClientId || null) && !lastSale) { if (payReq && payVia === 'screen') void cancelPayOn('screen', null); else cs.ask('idle'); }
    if (payVia === 'visit' && vs.screenId && prev && prev !== (selectedClientId || null) && !lastSale) { void cancelPayOn('visit', null); setPayVia('screen'); } }, [selectedClientId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another payment type while they were paying on the iPad → cancel that payment (cash sends its own screen).
  useEffect(() => { if (!payReq) return; if (paymentTab !== 'card' || cardMode !== 'select') { const keep = payReq; const via = payVia; setPayReq(null); setPayVia('screen'); if (via === 'visit' || paymentTab !== 'cash') void cancelPayOn(via, null).then((ok) => { if (!ok) { setPaymentTab('card'); setCardMode('select'); setPayVia(via); setPayReq(keep); } }); } }, [paymentTab, cardMode]); // eslint-disable-line react-hooks/exhaustive-deps
  // What the iPad reports back: they walked away (cancelled), or a payment went through after the desk moved on.
  useEffect(() => { const r = pt.response; if (!r || r.kind !== 'pay') return;
    if (r.abandoned && payReq && r.requestId === payReq.id) { setPayReq(null); toast({ title: 'They didn’t finish paying', description: payVia === 'visit' ? 'The payment on their phone was canceled. Nothing was charged.' : 'The payment on the iPad was canceled. Nothing was charged.' }); } }, [cs.response?.requestId, cs.response?.abandoned, vs.response?.requestId, vs.response?.abandoned]); // eslint-disable-line react-hooks/exhaustive-deps
  // A payment that went through on the iPad just as it was cancelled or replaced: it's on its sale (a split share is on
  // the split, which Split the bill shows), so it's never taken again. This sale paid that way shows as paid here.
  const prepareRef = useRef(prepareNow); prepareRef.current = prepareNow;
  useEffect(() => { const late = (e: any) => { const d = e?.detail || null; if (d?.share) return;
      if (prepareRef.current) void prepareRef.current();
      toast({ duration: 20000, title: d?.via === 'visit' ? 'A payment went through on their phone' : 'A payment went through on the iPad', description: 'It went through just as it was canceled, so don’t charge again. If this sale now shows as paid, save the paid sale; if it was another client’s, it waits in Needs attention, under Sales not recorded.' }); };
    window.addEventListener('cf:screen-late-payment', late); return () => window.removeEventListener('cf:screen-late-payment', late); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Membership terms: sent to the iPad to sign as soon as a membership is on the ticket.
  const [signReq, setSignReq] = useState<{ id: string | null; ref: string; status: 'waiting' | 'signed' | 'paper' } | null>(null);
  useEffect(() => { const sg = profile.sign; if (!autoOn || !sg || !selectedClient || csSet.signMembership === false || lastSale) return; if (signReq?.ref === sg.ref) return;
    cs.ask('sign', { title: sg.title, text: sg.text, what: sg.what, ref: sg.ref, clientId: selectedClient.id, clientName: selectedClient.name }).then((id: any) => setSignReq({ id: id || null, ref: sg.ref, status: 'waiting' })); }, [autoOn, profile.sign?.ref, selectedClient?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const r = cs.response; if (r?.kind === 'sign' && r.signed && signReq && signReq.id === r.requestId) setSignReq({ id: signReq.id, ref: signReq.ref, status: 'signed' }); }, [cs.response?.requestId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closing checkout (Done, closing the drawer, leaving the page) → the iPad goes back to the logo (unless they're mid-booking).
  const askRef = useRef(cs.ask); askRef.current = cs.ask; const connRef = useRef(cs.connected); connRef.current = cs.connected;
  useEffect(() => () => { if (connRef.current) askRef.current('idle', { soft: true }); }, []);
  // "Still here" — if the desk goes quiet (tablet asleep, browser closed), the iPad returns to the logo by itself.
  useEffect(() => { if (!cs.connected) return; const t = setInterval(() => { cs.alive?.(); }, 45000); return () => clearInterval(t); }, [cs.connected]); // eslint-disable-line react-hooks/exhaustive-deps
  const cofApproved = !cs.connected || cofSkip || (cofReq?.status === 'approved' && Math.abs(cofReq.amount - amountToCharge) < 0.005);
  useEffect(() => { if (!autoOn || paymentTab !== 'card' || cardMode !== 'cof_confirm' || !selectedClient || cofSkip) return;
    const k = `${ticketKey}|${amountToCharge}`; if (cofAutoSent.current === k || (cofReq && Math.abs(cofReq.amount - amountToCharge) < 0.005)) return; cofAutoSent.current = k;
    cs.ask('approve', { amount: amountToCharge, cardLabel: `${String(selectedClient?.cardOnFile?.brand || 'card')} ending ${String(selectedClient?.cardOnFile?.last4 || '••••')}`, clientId: selectedClient.id, clientName: selectedClient.name }).then((id: any) => { if (id) setCofReq({ id, amount: amountToCharge, status: 'waiting' }); });
  }, [autoOn, paymentTab, cardMode, amountToCharge, cofSkip, ticketKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCardMode(readerPending && paymentTab === 'card' ? 'terminal' : 'select'); }, [paymentTab]); // eslint-disable-line react-hooks/exhaustive-deps
  if (lastSale && isCartEmpty) return <div className="desk" style={{ background: 'transparent' }}><style>{DESK_CSS}</style><SaleComplete autoReturnSec={Number((selectedTenant as any)?.clientScreen?.deskReturnAfter ?? 10)} screenName={cs.connected ? cs.name : null} onBookOnScreen={cs.connected ? () => { cs.ask('thanks', { receiptId: lastSale.receiptId, total: lastSale.collected ?? lastSale.total, clientFirst: String(lastSale.clientName || '').split(' ')[0], rebook: rebookCtxOf(lastSale), rebookFirst: true }); toast({ title: `Booking their next visit on ${cs.name}` }); } : undefined} sale={lastSale} tenantId={tenantId} onNewSale={() => { clearLastSale?.(); if (cs.connected) cs.ask('idle', { soft: true }); }} onDone={onDone} /></div>;   // after the last hook



  const coMoney = (n: any) => `$${safeNumber(n).toFixed(2)}`;
  const firstOf = (n: any) => String(n || '').split(' ')[0];
  const sdLimitRaw = (selectedTenant as any)?.approvalRules?.staffDiscountLimitPct;
  const sdLimitPct = Number.isFinite(Number(sdLimitRaw)) && sdLimitRaw !== null && sdLimitRaw !== undefined ? Number(sdLimitRaw) : 10;
  const sdIsManager = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase());
  const sdDraftDollars = !sdValue ? 0 : Math.min(safeNumber(subtotal), sdKind === 'pct' ? safeNumber(subtotal) * (safeNumber(sdValue) / 100) : safeNumber(sdValue));
  const sdDraftPct = safeNumber(subtotal) > 0 ? (sdDraftDollars / safeNumber(subtotal)) * 100 : 0;
  const sdNeedsApproval = !sdIsManager && sdDraftPct > sdLimitPct + 0.001;
  const applyStaffDiscount = async () => {
    if (!sdDraftDollars || !sdReason.trim()) { toast({ variant: 'destructive', title: 'Add an amount and a reason' }); return; }
    let approvalToken: string | null = null; let approvedBy: string | null = null;
    if (sdNeedsApproval) {
      const ap = await approveWithPin(tenantId, sdPin, { kind: 'discount', amount: Number(sdDraftDollars.toFixed(2)), reason: sdReason.trim() });
      if (!ap.ok || !ap.approver) { toast({ variant: 'destructive', title: 'Not approved', description: ap.error || 'A manager needs to approve this discount.' }); return; }
      approvalToken = ap.token || null; approvedBy = ap.approver.name;
    }
    setStaffDiscount?.({ kind: sdKind, value: safeNumber(sdValue), reason: sdReason.trim(), approvalToken, approvedBy });
    setSdOpen(false); setSdPin('');
  };
  const card = 'space-y-3 rounded-3xl p-4';
  const cardStyle = { background: 'var(--card)', border: '1px solid var(--line)' } as React.CSSProperties;
  const h = 'text-[15px] font-semibold';
  const muted = { color: 'var(--muted)' } as React.CSSProperties;
  const inputCls = 'h-11 w-full rounded-xl px-3.5 text-[16px] outline-none';
  const inputStyle = { background: 'var(--paper)', border: '1px solid var(--line)', color: 'var(--ink)' } as React.CSSProperties;
  const pill = (on: boolean) => `rounded-full px-3.5 py-2 text-[13px] font-medium transition ${on ? '' : ''}`;
  const pillStyle = (on: boolean) => (on ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { background: 'var(--soft)', color: 'var(--ink)' }) as React.CSSProperties;
  const rowBtn = 'flex w-full items-center justify-between gap-3 rounded-2xl p-4 text-left transition active:scale-[.99] disabled:opacity-60';
  const dueNow = isCardTab ? amountToCharge : finalTotal;
  const payBlocked = isCartEmpty || (isGroupCheckout && !selectedClientId) || (isOverAutonomy && !isOverrideUnlocked);
  const accentVar = pageAccent(selectedTenant);
  return (
    <div className="desk co" style={{ background: 'transparent', ...deskAccent(accentVar) }}>
      <style>{DESK_CSS}{`.co{container-type:inline-size;container-name:co}.co-grid{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}@container co (min-width:700px){.co-grid{grid-template-columns:minmax(0,1fr) 340px}.co-right{position:sticky;top:0;align-self:start}}`}</style>
      <div className="co-grid">
        <div className="co-left min-w-0 space-y-3">
          <section className={card} style={cardStyle} aria-label="Who's paying">
            <p className={h}>Who’s paying</p>
            {isGroupCheckout && !selectedClientId && !isCartEmpty && <p className="text-[13px]" style={muted}>Anyone can pay — search any client. Each person’s visit still counts for them.</p>}
        <GuestSearch
          clients={clients || []}
          selectedClientId={selectedClientId}
          onSelect={(id) => setSelectedClientId(id)}
          onAddNew={onAddClientClick}
          isGroupCheckout={isGroupCheckout}
          payerOptions={payerOptions || []}
        />
          </section>
          {profile.sign && cs.connected && selectedClient && <section className={card} style={cardStyle} aria-label="Membership terms">
            <p className={h}>Membership terms</p>
            <p className="text-[14px]" style={muted}>{signReq?.status === 'signed' ? `Signed on ${cs.name}` : signReq?.status === 'paper' ? 'Signed on paper.' : signReq ? `Waiting for ${firstOf(selectedClient.name)} to sign on ${cs.name}…` : `Ask ${firstOf(selectedClient.name)} to sign the ${profile.sign.title.replace(/ — terms$/, '')} terms on ${cs.name}.`}</p>
            {signReq?.status !== 'signed' && <div className="flex flex-wrap gap-2">
              <button type="button" onClick={async () => { const sg = profile.sign!; const id = await cs.ask('sign', { title: sg.title, text: sg.text, what: sg.what, ref: sg.ref, clientId: selectedClient.id, clientName: selectedClient.name }); setSignReq({ id: id || null, ref: sg.ref, status: 'waiting' }); }}
                className="h-10 rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>{signReq ? 'Ask again' : 'Send to sign'}</button>
              <button type="button" onClick={() => setSignReq({ id: null, ref: profile.sign!.ref, status: 'paper' })} className="h-10 rounded-full px-4 text-[13px]" style={{ background: 'var(--soft)' }}>Signed on paper</button>
            </div>}
          </section>}
          {selectedClient && tenantId && <CheckoutNudge tenantId={tenantId} client={selectedClient} cart={cart || []} onCartChange={onCartChange} />}
          {(moments || []).map((m: any) => <section key={m.key} className={card} style={{ ...cardStyle, background: 'color-mix(in srgb, var(--accent) 7%, var(--card))' }} aria-label={m.title}>
            <p className={`${h} flex items-center gap-2`}><DIcon name={m.kind === 'birthday' ? 'cake' : m.kind === 'first' ? 'user' : 'sparkle'} size={17} style={{ color: 'var(--accent)' }} />{m.title}</p>
            <p className="text-[14px]" style={muted}>{m.deskLine}{m.rewardPct > 0 && momentReward?.key === m.key ? (safeNumber(momentDiscountValue) > 0 ? ` −${coMoney(momentDiscountValue)} on this ticket.` : ' (A bigger discount is already applied, so this one isn’t.)') : ''}</p>
          </section>)}
          {selectedClient && availableEntitlements.length > 0 && (
            <section className={card} style={cardStyle} aria-label="Benefits">
              <p className={h}>Their benefits</p>
              <div className="grid gap-2">
                {availableEntitlements.map((ent: any, idx: number) => {
                  const on = redeemedOffer?.itemId === ent.itemId;
                  return <button key={idx} type="button" disabled={ent.exhausted || on} onClick={() => handleRedeem(ent)} className={rowBtn} style={{ background: on ? 'color-mix(in srgb, var(--ok) 10%, transparent)' : 'var(--soft)', opacity: ent.exhausted ? 0.55 : 1 }}>
                    <span><span className="block text-[15px] font-semibold">{ent.label}</span><span className="block text-[13px]" style={muted}>{ent.subLabel}{ent.usage ? ` · ${ent.usage}` : ''}</span></span>
                    <span className="text-[13px] font-semibold">{on ? 'Applied' : ent.exhausted ? 'Used up' : 'Use'}</span>
                  </button>;
                })}
              </div>
            </section>
          )}
          <section className={card} style={cardStyle} aria-label="On this ticket">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className={h}>On this ticket</p>
              <div className="flex gap-1.5">
                {onAddItem && <button type="button" aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)} className="h-9 rounded-full px-3.5 text-[13px] font-semibold" style={addOpen ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { background: 'var(--soft)' }}>{addOpen ? 'Done adding' : 'Add to this sale'}</button>}
                {onScanClick && <button type="button" onClick={onScanClick} className="h-9 rounded-full px-3.5 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Scan</button>}
              </div></div>
            {addOpen && onAddItem && <div className="rounded-2xl p-3" style={{ background: 'var(--paper)' }}>
              <PosCatalog compact inventory={inventory || []} services={services || []} memberships={memberships || []} packages={packages || []} cart={cart || []} onAdd={(i: any, ns?: any) => onAddItem(i, 1, ns)} onScan={onPosScan ? (c: string) => onPosScan(c) : undefined} popupLeft={popupLeft} />
            </div>}
            {groupRest && <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3 text-[14px]" style={{ background: 'color-mix(in srgb, var(--accent) 10%, transparent)' }}>
              <span><b>{groupRest.label}</b> · {groupRest.names.join(', ')} {groupRest.names.length === 1 ? 'is' : 'are'} ready to pay too</span>
              <button type="button" onClick={groupRest.add} className="h-9 rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Add them · one bill</button>
            </div>}
            {isCartEmpty ? <p className="text-[14px]" style={muted}>Nothing yet — pick a visit, scan a ticket, or add items from the counter.</p> : <div className="space-y-2">
              {appointmentsData.map((data: any) => {
                const isRedeemed = redeemedOffer?.itemId === data.service.id;
                const addOns = (data.appointment.addOnIds || []).map((id: any) => services.find((s: any) => s.id === id)).filter(Boolean);
                const refreshmentsInSession = data.appointment.checkoutState?.refreshments || [];
                const overrides = data.appointment.checkoutState?.serviceStaffOverrides || {};
                const mainStaffMember = staff.find((s: any) => s.id === (overrides[data.service.id] || data.appointment.staffId));
                const adjustments = data.appointment.checkoutState?.adjustments;
                const additionalCharge = safeNumber(data.appointment.checkoutState?.additionalCharge);
                const isWaived = waivedAppointmentFees.has(data.appointment.id);
                const lateFeesForApt = Array.from(appliedAdjustments).map((id: any) => clients.flatMap((c: any) => c.unpaidFees || []).find((f: any) => f.feeId === id)).filter((fee: any) => fee && fee.appointmentId === data.appointment.id);
                const feeRows: [string, number][] = isWaived ? [] : [['Reschedule fee', safeNumber(adjustments?.rescheduleFee)], [lateFeeLabel(data.appointment), lateFeeDue(data.appointment)], ['Extra time', safeNumber(adjustments?.timeOverage)], ['Extra materials', safeNumber(adjustments?.materialOverage)], ...(!adjustments && additionalCharge > 0 ? [['Adjustment', additionalCharge] as [string, number]] : [])].filter(([, v]) => Number(v) > 0) as [string, number][];
                const forWho = data.appointment.clientId && data.appointment.clientId !== selectedClientId ? (clients.find((c: any) => c.id === data.appointment.clientId)?.name || data.appointment.clientName) : null;
                return <div key={data.appointment.id} className="space-y-1.5 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="text-[15px] font-semibold">{data.service.name}{isRedeemed ? ' · benefit' : ''}</p>
                      <p className="text-[13px]" style={muted}>{firstOf(mainStaffMember?.name) || 'Provider'} · {data.service.duration}m{forWho ? ` · for ${firstOf(forWho)}` : ''}</p></div>
                    <div className="flex shrink-0 items-center gap-1"><p className="text-[15px] font-semibold tabular-nums">{isRedeemed ? <s style={muted}>{coMoney(getServicePrice(data.service, data.staff))}</s> : coMoney(getServicePrice(data.service, data.staff))}</p>
                      <button type="button" onClick={() => onSelectAppointment(data.appointment.id)} aria-label={`Take ${data.service.name} off this ticket`} className="flex h-9 w-9 items-center justify-center rounded-full" style={{ background: 'var(--card)' }}><DIcon name="close" size={15} /></button></div>
                  </div>
                  {addOns.map((addon: any) => { const as = staff.find((s: any) => s.id === (overrides[addon.id] || data.appointment.staffId)); const red = redeemedOffer?.itemId === addon.id;
                    return <div key={addon.id} className="flex justify-between gap-2 text-[14px]"><span>+ {addon.name}{as ? <span style={muted}> · {firstOf(as.name)}</span> : null}</span><span className="tabular-nums">{red ? <s style={muted}>{coMoney(getServicePrice(addon, data.staff))}</s> : coMoney(getServicePrice(addon, data.staff))}</span></div>; })}
                  {refreshmentsInSession.map((r: any, idx: number) => { const q = safeNumber(r.quantity || 1); return <div key={`ref-${idx}`} className="flex justify-between gap-2 text-[14px]"><span>{r.name}{q > 1 ? ` ×${q}` : ''}</span><span className="tabular-nums">{safeNumber(r.price) > 0 ? coMoney(safeNumber(r.price) * q) : 'Free'}</span></div>; })}
                  {!isWaived && lateFeesForApt.map((fee: any) => <div key={fee.feeId} className="flex items-center justify-between gap-2 text-[14px]" style={{ color: 'var(--warn)' }}><span>{fee.reason}</span><span className="flex items-center gap-1 tabular-nums">{coMoney(fee.feeAmount)}<button type="button" onClick={() => onApplyAdjustmentToggle(fee.feeId, false)} aria-label={`Remove ${fee.reason}`} className="h-8 w-8 rounded-full" style={{ background: 'var(--card)' }}><DIcon name="close" size={15} /></button></span></div>)}
                  {feeRows.map(([l, v]) => <div key={l} className="flex justify-between gap-2 text-[14px]" style={{ color: 'var(--warn)' }}><span>{l}</span><span className="tabular-nums">{coMoney(v)}</span></div>)}
                  {!isWaived && (feeRows.length > 0) && <button type="button" onClick={() => handleWaiveClick(data.appointment.id)} className="text-[13px] font-semibold underline underline-offset-4">Waive these fees{isOwnerOrAdmin ? '' : ' (a manager approves)'}</button>}
                  {isWaived && <div className="flex items-center justify-between text-[13px]" style={{ color: 'var(--ok)' }}><span>Fees waived</span><button type="button" onClick={() => onWaiveFeeToggle(data.appointment.id, false)} className="font-semibold underline underline-offset-4">Undo</button></div>}
                </div>;
              })}
              {cart.map((item: any) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
                <div className="min-w-[9rem] flex-1"><p className="text-[15px] font-semibold">{item.name}</p><p className="text-[13px]" style={muted}>{String(item.type || 'item').replace(/^./, (c: string) => c.toUpperCase())} · {coMoney(item.price)} each</p></div>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  {!['rent', 'tuition'].includes(item.type) && <>                  <button type="button" onClick={() => handleUpdateQuantity(item.id, item.quantity - 1)} aria-label={`One fewer ${item.name}`} className="h-9 w-9 rounded-full text-[18px]" style={{ background: 'var(--card)' }}>−</button>
                  <span className="w-6 text-center text-[15px] font-semibold tabular-nums">{item.quantity}</span>
                  <button type="button" onClick={() => oneMore(item)} aria-label={`One more ${item.name}`} className="h-9 w-9 rounded-full text-[18px]" style={{ background: 'var(--card)' }}>+</button></>}
                  <span className="w-16 text-right text-[15px] font-semibold tabular-nums">{coMoney(safeNumber(item.price) * item.quantity)}</span>
                  <button type="button" onClick={() => handleUpdateQuantity(item.id, 0)} aria-label={`Remove ${item.name}`} className="flex h-9 w-9 items-center justify-center rounded-full" style={{ background: 'var(--card)' }}><DIcon name="close" size={15} /></button>
                </div>
              </div>)}
              {scanMore && <RegisterScanSheet tenantId={String((selectedTenant as any)?.id || '')} item={scanMore.inv} label={scanMore.label} book={scanBook} onClose={() => setScanMore(null)}
                onAdd={(a) => { setScanMore(null); onAddItem?.(a.item, 1, a.how === 'approved' && a.token ? { token: a.token, by: a.approver?.name || '', reason: a.reason || '' } : undefined); if (a.note) toast({ title: 'A different item was scanned', description: a.note }); }} />}
              {Array.from(appliedAdjustments).filter((id: any) => { const fee = clients.flatMap((c: any) => c.unpaidFees || []).find((f: any) => f.feeId === id); return !fee || !appointmentsData.some((d: any) => d.appointment.id === fee.appointmentId); }).map((id: any) => {
                const fee = clients.flatMap((c: any) => c.unpaidFees || []).find((f: any) => f.feeId === id);
                return <div key={id} className="flex items-center justify-between gap-2 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
                  <div><p className="text-[15px] font-semibold">{fee?.reason || 'Owed balance'}</p><p className="text-[13px]" style={muted}>Owed from before</p></div>
                  <div className="flex items-center gap-1"><span className="text-[15px] font-semibold tabular-nums">{coMoney(fee?.feeAmount)}</span><button type="button" onClick={() => onApplyAdjustmentToggle(id, false)} aria-label="Leave this balance for later" className="flex h-9 w-9 items-center justify-center rounded-full" style={{ background: 'var(--card)' }}><DIcon name="close" size={15} /></button></div>
                </div>;
              })}
            </div>}
          </section>
          {!isCartEmpty && <section className={card} style={cardStyle} aria-label="Discounts">
            <p className={h}>Discounts</p>
            {walletOffers.filter((w: any) => !appliedDiscountCodes.map((c: string) => c.toUpperCase()).includes(String(w.code).toUpperCase())).map((w: any) => (
              <div key={w.id} className="flex items-center justify-between gap-2 rounded-2xl p-3" style={{ background: 'color-mix(in srgb, var(--accent) 8%, transparent)' }}>
                <p className="text-[14px]"><b>Offer waiting:</b> {w.line}{w.campaignName ? <span style={muted}> · {w.campaignName}</span> : null}</p>
                <button type="button" onClick={() => handleApplyDiscount(String(w.code))} className={pill(true)} style={pillStyle(true)}>Apply</button>
              </div>))}
            <div className="flex gap-2">
              <input value={promoCodeInput} onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === 'Enter') handleApplyDiscount(promoCodeInput); }} placeholder="Discount code" aria-label="Discount code" autoCapitalize="characters" className={inputCls} style={inputStyle} />
              <button type="button" onClick={() => handleApplyDiscount(promoCodeInput)} className="shrink-0 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Apply</button>
              <button type="button" onClick={() => setIsDiscountBrowserOpen(true)} className="shrink-0 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Browse</button>
            </div>
            {appliedDiscountCodes.length > 0 && <div className="flex flex-wrap gap-1.5">{appliedDiscountCodes.map((code: string) => <span key={code} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>{code}<button type="button" aria-label={`Remove code ${code}`} onClick={() => setAppliedDiscountCodes(appliedDiscountCodes.filter((c: string) => c !== code))}><DIcon name="close" size={13} /></button></span>)}</div>}
            {groupInfo && (skipGroupDiscount || safeNumber(groupDiscountRaw) > 0 || groupInfo.remaining === 0) && <div className="flex items-center justify-between gap-2 rounded-2xl p-3" style={{ background: skipGroupDiscount ? 'var(--soft)' : 'color-mix(in srgb, var(--ok) 9%, transparent)' }}>
                <p className="text-[14px]"><b>{groupInfo.label}</b> · {groupInfo.servicesPct}% off services{groupInfo.productsPct ? ` · ${groupInfo.productsPct}% off products` : ''}
                  {skipGroupDiscount ? <span style={muted}> — not applied this time</span> : groupInfo.remaining === 0 ? <span style={muted}> — this month’s limit is used up</span> : safeNumber(groupDiscountValue) > 0 ? <> — <b>−{coMoney(groupDiscountValue)}</b>{Number.isFinite(groupInfo.remaining) ? <span style={muted}> ({coMoney(groupInfo.remaining)} left this month)</span> : null}</> : <span style={muted}> — a bigger discount code applies instead</span>}</p>
                <button type="button" onClick={() => setSkipGroupDiscount?.(!skipGroupDiscount)} className="shrink-0 text-[13px] font-semibold underline underline-offset-4">{skipGroupDiscount ? 'Apply it' : 'Don’t apply this time'}</button>
              </div>}
            {staffDiscount ? <div className="flex items-center justify-between gap-2 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
                <p className="text-[14px]"><b>Staff discount {staffDiscount.kind === 'pct' ? `${staffDiscount.value}%` : coMoney(staffDiscount.value)}</b> (−{coMoney(staffDiscountValue)}) · {staffDiscount.reason}{staffDiscount.approvedBy ? ` · approved by ${firstOf(staffDiscount.approvedBy)}` : ''}</p>
                <button type="button" onClick={() => setStaffDiscount?.(null)} className="shrink-0 text-[13px] font-semibold underline underline-offset-4">Remove</button></div>
              : !sdOpen ? <button type="button" onClick={() => setSdOpen(true)} className="text-[14px] font-semibold underline underline-offset-4">Give a staff discount</button>
              : <div className="space-y-2 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
                <div className="flex gap-2"><div className="flex shrink-0 gap-1 rounded-full p-1" style={{ background: 'var(--card)' }}>{(['pct', 'amt'] as const).map((k) => <button key={k} type="button" aria-pressed={sdKind === k} onClick={() => setSdKind(k)} className={pill(sdKind === k)} style={pillStyle(sdKind === k)}>{k === 'pct' ? '%' : '$'}</button>)}</div>
                  <input value={sdValue || ''} onChange={(e) => setSdValue(parseFloat(e.target.value) || 0)} inputMode="decimal" type="number" placeholder={sdKind === 'pct' ? 'e.g. 10' : 'e.g. 5.00'} aria-label="Discount amount" className={inputCls} style={inputStyle} /></div>
                <input value={sdReason} onChange={(e) => setSdReason(e.target.value)} placeholder="Reason (e.g. redo, loyalty, staff friend)" aria-label="Discount reason" className={inputCls} style={inputStyle} />
                {sdDraftDollars > 0 && <p className="text-[13px]" style={muted}>−{coMoney(sdDraftDollars)} ({sdDraftPct.toFixed(0)}% of the ticket){!sdIsManager ? ` · you can give up to ${sdLimitPct}% yourself` : ''}</p>}
                {sdNeedsApproval && <input value={sdPin} onChange={(e) => setSdPin(e.target.value.replace(/\D/g, '').slice(0, 8))} type="password" inputMode="numeric" placeholder="Manager PIN to approve" aria-label="Manager PIN" className={inputCls} style={inputStyle} />}
                <div className="flex gap-2"><button type="button" onClick={applyStaffDiscount} disabled={!sdDraftDollars || !sdReason.trim() || (sdNeedsApproval && sdPin.length < 4)} className="h-11 flex-1 rounded-full text-[14px] font-semibold disabled:opacity-40" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{sdNeedsApproval ? 'Approve and apply' : 'Apply'}</button>
                  <button type="button" onClick={() => { setSdOpen(false); setSdPin(''); }} className="h-11 rounded-full px-4 text-[14px]" style={{ background: 'var(--card)' }}>Cancel</button></div>
              </div>}
            {!isRecoveryDialogOpen && recoveryAmount === 0 ? <button type="button" onClick={() => setIsRecoveryDialogOpen(true)} className="block text-[14px] font-semibold underline underline-offset-4">Make it right (service recovery)</button>
              : <div className="space-y-2 rounded-2xl p-3" style={{ background: recoveryAmount > 0 ? 'color-mix(in srgb, var(--warn) 8%, transparent)' : 'var(--soft)' }}>
                <p className="text-[14px] font-semibold">Service recovery{(autonomyLimit > 0 || autonomyPercent > 0) ? <span className="font-normal" style={muted}> · you can give up to {autonomyLimit > 0 ? coMoney(autonomyLimit) : ''}{autonomyLimit > 0 && autonomyPercent > 0 ? ' / ' : ''}{autonomyPercent > 0 ? `${autonomyPercent}%` : ''}</span> : null}</p>
                {(selectedTenant?.recoveryPresets || []).length > 0 && <div className="flex flex-wrap gap-1.5">{(selectedTenant?.recoveryPresets || []).map((preset: RecoveryPreset) => <button key={preset.id} type="button" onClick={() => handleApplyRecoveryPreset(preset)} className={pill(false)} style={pillStyle(false)}>{preset.label}</button>)}</div>}
                <input type="number" inputMode="decimal" value={recoveryAmount || ''} onChange={(e) => setRecoveryAmount(parseFloat(e.target.value) || 0)} placeholder="Amount ($)" aria-label="Recovery amount in dollars" className={inputCls} style={inputStyle} />
                <input value={recoveryReason} onChange={(e) => setRecoveryReason(e.target.value)} placeholder="What went wrong?" aria-label="Service issue details" className={inputCls} style={inputStyle} />
                {isOverAutonomy && !isOverrideUnlocked && <div className="space-y-2">
                  <p className="text-[13px] font-semibold" style={{ color: 'var(--warn)' }}>Over your limit — a manager approves.</p>
                  <input type="password" inputMode="numeric" placeholder="Manager PIN" aria-label="Manager PIN" value={overridePin} onChange={(e) => setOverridePin(e.target.value.replace(/\D/g, '').slice(0, 8))} className={inputCls} style={inputStyle} />
                  <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Why (recorded)" aria-label="Justification for this override" className={inputCls} style={inputStyle} />
                  <button type="button" disabled={overridePin.length < 4 || !overrideReason.trim()} onClick={async () => {
                    const finalReason = overrideReason.trim() || recoveryReason.trim() || 'Service Recovery Override';
                    const finalAmount = recoveryAmount > 0 ? recoveryAmount : Number(subtotal.toFixed(2));
                    const ap = await approveWithPin(tenantId, overridePin, { kind: 'recovery', amount: finalAmount, reason: finalReason });
                    if (!ap.ok || !ap.approver) { toast({ variant: 'destructive', title: 'Not approved', description: ap.error || 'PIN not recognized.' }); return; }
                    setRecoveryApprovalToken(ap.token || null); setIsOverrideUnlocked(true); setShowPinEntry(false); setRecoveryReason(finalReason); setRecoveryAmount(finalAmount);
                    toast({ title: 'Approved', description: `${ap.approver.name} approved ${coMoney(finalAmount)}.` });
                  }} className="h-11 w-full rounded-full text-[14px] font-semibold disabled:opacity-40" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Approve</button>
                </div>}
                {isOverrideUnlocked && <p className="text-[13px] font-semibold" style={{ color: 'var(--ok)' }}>Approved — −{coMoney(recoveryAmount)}</p>}
                <div className="flex gap-2"><button type="button" onClick={() => setIsRecoveryDialogOpen(false)} className="h-10 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--card)' }}>Done</button>
                  {recoveryAmount > 0 && <button type="button" onClick={() => { setRecoveryAmount(0); setRecoveryReason(''); setShowPinEntry(false); setOverridePin(''); setOverrideReason(''); setIsOverrideUnlocked(false); setIsRecoveryDialogOpen(false); }} className="h-10 rounded-full px-4 text-[14px]" style={{ background: 'var(--card)' }}>Remove</button>}</div>
              </div>}
          </section>}
       {selectedClient && !isCartEmpty && setLoyaltyReward && loyaltyBill && <LoyaltyPanel tenantId={tenantId} clientId={String((selectedClient as any).id || '')} clientName={(selectedClient as any).name} reward={loyaltyReward} setReward={setLoyaltyReward} bill={loyaltyBill} />}
       {selectedClient && !isCartEmpty && (
         <StoreCreditPanel
           client={selectedClient}
           totalOwed={owedBeforeCredit}
           tenantId={tenantId}
           appointmentId={appointmentsData[0]?.appointment?.id || ''}
           staffId={cashierName ? (staff || []).find((s: any) => s.name === cashierName)?.id || '' : ''}
           appliedAmount={storeCreditApplied}
           servicesDue={servicesDue}
           onCreditApplied={(result: { appliedAmount: number; remainingBalance: number }) => {
             onStoreCreditApplied?.(result);
           }}
         />
       )}
       {setGiftApplied && addGiftCardToCart && <GiftCardPanel tenantId={tenantId} clientId={selectedClient?.id || null} clientName={selectedClient?.name || null} owedBeforeGift={Math.max(0, beforeGiftTotal - giftInCart)} applied={giftApplied} setApplied={setGiftApplied} holdId={giftHoldId} addGiftCardToCart={addGiftCardToCart} brandName={(selectedTenant as any)?.name || null} brandLogo={(selectedTenant as any)?.logoUrl || null} brandAccent={brandAccent(selectedTenant)} screen={{ connected: cs.connected, ask: cs.ask, response: cs.response }} script={deskScript(shopSettings(selectedTenant))} offer={liveOffer((selectedTenant as any)?.giftCardSettings, 'desk', todayIn((selectedTenant as any)?.timezone))} services={shopSettings(selectedTenant).serviceCards ? (services || []).filter((x: any) => x?.id && x.isActive !== false && !x.isPrivate && Number(x.price) > 0).map((x: any) => ({ id: x.id, name: x.name, price: Number(x.price) })) : []} />}
        </div>
        <div className="co-right min-w-0 space-y-3">
          {(appointmentsData || []).map((d: any) => <AgreedPrice key={`ag-${d.appointment?.id}`} tenantId={tenantId} d={d} staff={staff || []} firestore={firestore} />)}
          {automationOn(selectedTenant, 'extra-product-suggest') && (appointmentsData || []).map((d: any) => <ExtraProductSuggestion key={`xp-${d.appointment?.id}`} tenantId={tenantId} appt={d.appointment} serviceName={d.service?.name} firestore={firestore} />)}
          {automationOn(selectedTenant, 'overtime-suggest') && (appointmentsData || []).map((d: any) => {
            const a = d.appointment || {}; const tm = visitTiming(a, services || [], selectedTenant); const adj = a.checkoutState?.adjustments || {};
            if (tm.timedBy !== 'provider' || tm.quality !== 'ok' || tm.overPastGrace <= 0 || !tm.overReason?.clientCaused || Number(adj.timeOverage) > 0 || a.checkoutState?.overtimeWaived) return null;
            const price = overtimePrice(selectedTenant, tm.overPastGrace, Number(d.service?.price) || 0, tm.bookedMinutes); if (!(price > 0)) return null;
            const write = async (patch: any) => { if (!firestore) return; await updateDoc(doc(firestore, 'tenants', tenantId, 'appointments', a.id), patch).catch(() => {}); };
            return (<section key={`ot-${a.id}`} className={card} style={{ ...cardStyle, background: 'color-mix(in srgb, var(--warn) 8%, var(--card))' }} aria-label="Extra time">
              <p className="text-[15px] font-semibold">Ran {tm.overMinutes} min over{tm.grace ? ` (${tm.grace} min grace)` : ''} — {tm.overReason.label.toLowerCase()}</p>
              <p className="text-[14px]" style={muted}>{firstOf(a.clientName) || 'The client'} · {d.service?.name || 'Service'} · {tm.overPastGrace} min to charge · <b>{coMoney(price)} suggested</b></p>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button type="button" onClick={() => void write({ 'checkoutState.adjustments.timeOverage': price, 'checkoutState.extraTimeMinutes': tm.overPastGrace, 'checkoutState.extraTimeReason': tm.overReason.label })} className="h-11 rounded-full text-[14px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Add {coMoney(price)}</button>
                <button type="button" onClick={() => void write({ 'checkoutState.overtimeWaived': true })} className="h-11 rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Waive</button>
              </div>
            </section>);
          })}
          {!isCartEmpty && !studentsNoTips && !accountOnly && !(paymentTab === 'card' && cardMode !== 'select') && <section className={card} style={cardStyle} aria-label="Tip">
            <p className={h}>Tip</p>
            <div className="flex flex-wrap gap-1.5">{[0, 15, 18, 20, 25].map((pct) => { const amt = Number((safeNumber(subtotal) * pct / 100).toFixed(2)); const on = pct === 0 ? tipAmount === 0 : Math.abs(tipAmount - amt) < 0.01;
              return <button key={pct} type="button" aria-pressed={on} onClick={() => handleTotalTipChange(amt)} className={pill(on)} style={pillStyle(on)}>{pct === 0 ? 'No tip' : `${pct}% · ${coMoney(amt)}`}</button>; })}</div>
            <input type="number" inputMode="decimal" value={tipAmount || ''} onChange={(e) => handleTotalTipChange(parseFloat(e.target.value) || 0)} placeholder="Or an amount ($)" aria-label="Tip amount in dollars" className={inputCls} style={inputStyle} />
            {cs.connected && (tipReq ? <div className="flex items-center justify-between gap-2 rounded-2xl p-3 text-[14px]" style={{ background: 'var(--soft)' }}><span>Waiting for {firstOf(selectedClient?.name) || 'the client'} to choose on {cs.name}…</span><button type="button" onClick={() => { setTipReq(null); cs.ask('idle'); }} className="font-semibold underline underline-offset-4">Cancel</button></div>
              : <button type="button" onClick={async () => { const id = await cs.ask('tip', { providers: tipPeople.length > 1 && (selectedTenant as any)?.tipSharing?.mode !== 'pool' ? tipPeople.map((p) => ({ id: p.id, name: p.name })) : [], base: (selectedTenant as any)?.clientScreen?.tipOn === 'after_tax' ? safeNumber(subtotal) - safeNumber(totalDiscount) + safeNumber(tax) : safeNumber(subtotal) - safeNumber(totalDiscount) }); if (id) setTipReq(id); else toast({ variant: 'destructive', title: 'The client screen didn’t respond' }); }}
                className="h-11 w-full rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Ask for a tip on {cs.name}{cs.online ? '' : ' (offline?)'}</button>)}
            {safeNumber(tipAmount) > 0 && tipPeople.length > 1 && (() => {
              const shares: any = tipAllocations || {}; const given = tipPeople.reduce((n, p) => n + (Number(shares[p.id]) || 0), 0); const left = Math.round((safeNumber(tipAmount) - given) * 100) / 100;
              return (<div className="space-y-2 rounded-2xl p-3" style={{ background: 'var(--soft)' }} aria-label="Who the tip goes to">
                <div className="flex flex-wrap gap-1.5">{([['even', 'Split evenly'], ['value', 'By what each did'], ['custom', 'Custom']] as const).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={tipMode === k} onClick={() => { setTipMode(k); if (k !== 'custom') handleTotalTipChange(tipAmount, k); }} className={pill(tipMode === k)} style={pillStyle(tipMode === k)}>{l}</button>))}</div>
                {tipPeople.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 text-[14px]"><span>{p.name}</span>
                    {tipMode === 'custom'
                      ? <input type="number" inputMode="decimal" aria-label={`Tip for ${p.name}`} defaultValue={(Number(shares[p.id]) || 0).toFixed(2)} key={`${p.id}:${tipAmount}`}
                          onBlur={(e) => setTipAllocations({ ...shares, [p.id]: Math.max(0, Math.round((parseFloat(e.target.value) || 0) * 100) / 100) })} className="h-9 w-24 rounded-xl border px-2 text-right" style={{ borderColor: 'var(--line)' }} />
                      : <span className="tabular-nums">{coMoney(Number(shares[p.id]) || 0)}</span>}
                  </div>))}
                {Math.abs(left) >= 0.01 && <p className="text-[12px]" style={{ color: 'var(--warn)' }}>{left > 0 ? `${coMoney(left)} not assigned yet — it goes to ${tipPeople[0]?.name || 'the main provider'} if left.` : `That’s ${coMoney(-left)} more than the tip — lower someone’s share.`}</p>}
              </div>);
            })()}
          </section>}
          <section className={card} style={cardStyle} aria-label="Pay">
            <p className={h}>How they’re paying</p>
            <AgeGate need={ageNeed || { min: 0, names: [] }} check={ageCheck} onCheck={(c) => setAgeCheck?.(c)} />
            <HeldStockGate tenantId={tenantId} held={heldShort || []} approval={heldApproval} manager={['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase())} onApproved={(a) => setHeldApproval?.(a)} />
            {(Number(ageNeed?.min) > 0 && !ageCheck) || ((heldShort || []).length > 0 && !heldApproval && !['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase())) ? null : splitActive && prepareNow ? <SplitBill tenantId={tenantId} owed={safeNumber(finalTotal)} lines={splitLines} people={splitPeople} payerId={selectedClientId || null}
              prepare={async () => prepareNow()} takenShares={() => getTicket?.()?.tenders || []} onCancel={() => setSplitActive?.(false)} onFinish={(paid) => onCheckout({ paymentMethod: 'split', amountTendered: paid, recoveryAmount, recoveryReason, recoveryApprovalToken })}
              screen={cs.connected ? { connected: true, name: cs.name, ask: cs.ask, askFull: cs.askFull, response: cs.response } : null} askTip={autoTipOn} tipBaseFor={(amt: number) => (safeNumber(finalTotal) > 0 ? Math.round(tipBase * (amt / safeNumber(finalTotal)) * 100) / 100 : 0)} />
            : <>
            {payLinkOpen && <div role="status" className="space-y-2.5 rounded-2xl px-4 py-3" style={{ background: 'color-mix(in srgb, var(--warn) 10%, var(--card))' }}>
              <p className="text-[14px]">{payLinkOpen.error}</p>
              {callOffPayLink && payLinkOpen.code === 'link_open' && <button type="button" onClick={() => void callOffPayLink(payLinkOpen.appointmentId)} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--card)' }}>Call off the payment link</button>}
            </div>}
            {laterOpen && visitApptId && tenantId && <OpenFirstSheet title="Send a payment link" onClose={() => setLaterOpen(false)}>
              <OpenFirst load={async () => { const auth = await staffAuthHeader();
                  return fetch('/api/client-screen', { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify({ tenantId, action: 'later_preview', appointmentId: visitApptId, amount: Math.round(safeNumber(amountToCharge) * 100) / 100 }) }).then((x) => x.json()).catch(() => ({ ok: false, error: 'Their message didn’t load. Please try again.' })); }}
                savedName="Your total is ready"
                send={(text: string, via?: Via[]) => sendLater(text, via)}
                noContact={{ text: `We can’t reach ${firstOf(selectedClient?.name) || 'them'} by message. Take the card another way, or let them know their total yourself.`, label: 'Done', run: async () => ({ ok: true }) }}
                note="If you close this, nothing is sent and the sale stays here."
                onDone={(said) => { setLaterOpen(false); if (said) toast({ title: 'Payment link sent', description: said }); }} />
            </OpenFirstSheet>}
            <div role="tablist" aria-label="Payment method" className="grid grid-cols-3 gap-2">
              {([['card', 'Card', 'card'], ['cash', 'Cash', 'cash'], ['other', 'Other', 'receipt']] as const).map(([k, l, ic]) => { const on = paymentTab === k;
                return <button key={k} type="button" role="tab" aria-selected={on} onClick={() => { setPaymentTab(k); setCardMode('select'); }}
                  className="flex h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl text-[14px] font-semibold transition active:scale-[.98]"
                  style={on ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { background: 'var(--soft)', color: 'var(--ink)' }}><DIcon name={ic} size={22} />{l}</button>; })}
            </div>
            {readerPending && !(paymentTab === 'card' && cardMode === 'terminal') && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3" style={{ background: 'color-mix(in srgb, var(--warn) 10%, var(--card))' }}>
              <p className="min-w-0 flex-1 text-[13.5px]">A card reader payment for this sale isn’t confirmed yet. Check it before taking another payment, so the card isn’t charged as well.</p>
              <button type="button" onClick={() => { setPaymentTab('card'); setCardMode('terminal'); }} className="h-10 shrink-0 rounded-full px-4 text-[13.5px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Check it</button>
            </div>}
            {ticketPaid && !readerPending && !(paymentTab === 'card' && cardMode === 'terminal') && (() => { const tp = ticketPaid; const same = !tp.cents || Math.abs(tp.cents - ticketDueCents) <= 1;
              const rung = (Array.isArray(tp.paidPayload?.items) ? tp.paidPayload.items : []).map((x: any) => `${x.name || 'Item'}${Number(x.quantity) > 1 ? ` ×${x.quantity}` : ''}`);
              const visits = Array.isArray(tp.paidPayload?.appointmentIds) ? tp.paidPayload.appointmentIds.length : 0;
              const what = [...(visits ? [`${visits} visit${visits === 1 ? '' : 's'}`] : []), ...rung].join(', ');
              const when = tp.paidPayload?.paidAt ? new Date(tp.paidPayload.paidAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
              return <div role="status" className="space-y-2.5 rounded-2xl px-4 py-3" style={{ background: 'color-mix(in srgb, var(--warn) 10%, var(--card))' }}>
                <p className="text-[15px] font-semibold">This sale is already paid</p>
                <p className="text-[13.5px]">{tp.cents ? dollars(tp.cents) : 'It'} was paid {viaWords(tp.via)}{when ? ` at ${when}` : ''}{what ? ` for ${what}` : ''}, but the sale wasn’t saved. Save it as it was paid, and don’t take another payment for it.{same ? '' : ' Anything added since stays here as a new sale.'}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void savePaidSale?.()} disabled={isSubmitting || !savePaidSale} className="h-10 rounded-full px-4 text-[13.5px] font-semibold disabled:opacity-60" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{isSubmitting ? 'Saving…' : 'Save the paid sale'}</button>
                </div>
              </div>; })()}
            {otherPaid && otherPaid.pendingId !== ticketPaid?.pendingId && (() => { const op = otherPaid; const who = String(op.clientName || '').split(' ')[0] || 'This client';
              const rung = (Array.isArray(op.items) ? op.items : []).map((x: any) => `${x.name || 'Item'}${Number(x.quantity) > 1 ? ` ×${x.quantity}` : ''}`);
              const what = [...(op.visits ? [`${op.visits} visit${op.visits === 1 ? '' : 's'}`] : []), ...rung].join(', ');
              const when = op.paidAt ? new Date(op.paidAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
              return <div role="status" className="space-y-2.5 rounded-2xl px-4 py-3" style={{ background: 'color-mix(in srgb, var(--warn) 10%, var(--card))' }}>
                <p className="text-[15px] font-semibold">{who} has another sale, paid but not saved</p>
                <p className="text-[13.5px]">{op.cents ? dollars(op.cents) : 'It'} was paid {viaWords(op.via)}{when ? ` at ${when}` : ''}{what ? ` for ${what}` : ''}. Save that sale on its own; this one stays here to finish.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void saveOtherPaidSale?.()} disabled={isSubmitting || !saveOtherPaidSale} className="h-10 rounded-full px-4 text-[13.5px] font-semibold disabled:opacity-60" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{isSubmitting ? 'Saving…' : 'Save that sale'}</button>
                </div>
              </div>; })()}
            {isCardTab && cardSurchargeEnabled && cardSurcharge > 0 && <p className="text-[13px]" style={muted}>Card fee {(cardSurchargeRate * 100).toFixed(1)}% · +{coMoney(cardSurcharge)}</p>}
            <AnimatePresence mode="wait">
              {paymentTab === 'card' && cardMode === 'select' && (payReq || payAfterTip) && <div className="space-y-2 rounded-2xl p-4" style={{ background: 'var(--soft)' }}>
                <p className="text-[15px] font-semibold">{payVia === 'visit' ? `${firstOf(selectedClient?.name) || 'The client'} is paying from their visit link…` : `${firstOf(selectedClient?.name) || 'The client'} is paying on ${cs.name}…`}</p>
                <p className="text-[13px]" style={muted}>{payVia === 'visit'
                  ? `They check the total, choose a tip${safeNumber(tipAmount) > 0 ? ' (you’ve already set one, so they won’t be asked)' : ''}, then pay with Apple Pay, Google Pay or a card on their phone. The sale completes by itself once it’s paid.`
                  : `They check the total, choose a tip${safeNumber(tipAmount) > 0 ? ' (you’ve already set one, so they won’t be asked)' : ''}, then pay by card on the iPad or on their phone. The sale completes by itself once it’s paid.`}</p>
                <button type="button" onClick={() => { const keep = payReq; setPayReq(null); setPayAfterTip(false); setTipReq(null); const via = payVia; setPayVia('screen'); void cancelPayOn(via, keep); }} className="h-11 rounded-full px-4 text-[14px]" style={{ background: 'var(--card)' }}>Cancel</button>
              </div>}
              {paymentTab === 'card' && cardMode === 'select' && !payReq && !payAfterTip && <div className="grid gap-2">
                {payOnIpadOn && <button type="button" onClick={startPayOnIpad} disabled={isCartEmpty || amountToCharge <= 0 || !!sendingVia} className={rowBtn} style={{ background: 'color-mix(in srgb, var(--accent) 10%, var(--soft))' }}>
                  <span><span className="block text-[15px] font-semibold">Client pays on {cs.name}</span><span className="block text-[13px]" style={muted}>Card on the iPad, or Apple Pay / Google Pay on their phone{csSet.offerSaveCard !== false && selectedClient ? ' · they can save their card' : ''}</span></span><DIcon name="chevron" size={17} /></button>}
                {payOnVisitOn && <button type="button" onClick={startPayOnPhone} disabled={isCartEmpty || amountToCharge <= 0 || !!sendingVia} aria-busy={sendingVia === 'visit'} className={rowBtn} style={{ background: payOnIpadOn ? 'var(--soft)' : 'color-mix(in srgb, var(--accent) 10%, var(--soft))' }}>
                  <span><span className="block text-[15px] font-semibold">Send to {firstOf(selectedClient?.name) ? `${firstOf(selectedClient?.name)}’s` : 'their'} phone</span><span className="block text-[13px]" style={muted}>{sendingVia === 'visit' ? 'Sending their total…' : sendingVia === 'cancel' ? 'Calling off the open payment…' : `${reachBy === 'text' ? 'We text them their visit link' : reachBy === 'email' ? 'We email them their visit link' : 'It opens on their visit link'}: they add a tip, then pay with Apple Pay, Google Pay or a card${csSet.offerSaveCard !== false ? ' · they can save their card' : ''}`}</span></span><DIcon name="chevron" size={17} /></button>}
                {laterOn && <button type="button" onClick={startLater} disabled={isCartEmpty || amountToCharge <= 0 || !!sendingVia} className={rowBtn} style={{ background: 'var(--soft)' }}>
                  <span><span className="block text-[15px] font-semibold">They’ve left: send a payment link</span><span className="block text-[13px]" style={muted}>Their total on their visit link for two days, with a tip if they like. This screen moves on.</span></span><DIcon name="chevron" size={17} /></button>}
                {hasCardOnFile && <button type="button" onClick={() => { if (!payBlockedNow()) setCardMode('cof_tip'); }} className={rowBtn} style={{ background: 'var(--soft)' }}>
                  <span><span className="block text-[15px] font-semibold">{String(selectedClient?.cardOnFile?.brand || 'Card').replace(/^./, (c: string) => c.toUpperCase())} ending {String(selectedClient?.cardOnFile?.last4 || '••••')}</span><span className="block text-[13px]" style={muted}>Card on file — they choose a tip, then you charge</span></span><DIcon name="chevron" size={17} /></button>}
                {heldTab && <button type="button" onClick={chargeHeldCard} disabled={heldBusy || isCartEmpty || amountToCharge <= 0 || Math.round(amountToCharge * 100) > heldCents} aria-busy={heldBusy} className={rowBtn} style={{ background: 'color-mix(in srgb, var(--accent) 10%, var(--soft))' }}>
                  <span><span className="block text-[15px] font-semibold">{heldBusy ? 'Charging the held card…' : 'Charge the held card'}</span><span className="block text-[13px]" style={muted}>{String(heldTab.cardHold.brand || 'Card').replace(/^./, (c: string) => c.toUpperCase())} ending {String(heldTab.cardHold.last4 || '••••')}, up to {usd(heldCents / 100)}{Math.round(amountToCharge * 100) > heldCents ? '. The check is more than that: take it on the card reader' : '. No tap needed'}</span></span><DIcon name="chevron" size={17} /></button>}
                <button type="button" onClick={readerConnected ? handleTerminalPayment : () => setCardMode('reader')} disabled={!terminal} className={rowBtn} style={{ background: 'var(--soft)', opacity: terminal ? 1 : 0.55 }}>
                  <span><span className="block text-[15px] font-semibold">{readerConnected ? terminal?.connectedReader?.label || 'Card reader' : 'Card reader'}</span><span className="block text-[13px]" style={muted}>{readerConnected ? 'Tap, insert or swipe' : terminal ? 'Connect a reader' : 'Connect your payments account in Settings to use a reader'}</span></span><DIcon name="chevron" size={17} /></button>
                <button type="button" onClick={() => { if (!payBlockedNow()) setCardMode('new_card'); }} className={rowBtn} style={{ background: 'var(--soft)' }}>
                  <span><span className="block text-[15px] font-semibold">Type in a card</span><span className="block text-[13px]" style={muted}>Enter the card details</span></span><DIcon name="chevron" size={17} /></button>
                {selectedClient && <label className="flex items-center gap-2 px-1 text-[14px]"><input type="checkbox" checked={saveNewCard} onChange={() => setSaveNewCard((v: boolean) => !v)} /> Save a typed card to their profile</label>}
              </div>}
            {paymentTab === 'card' && cardMode === 'cof_tip' && selectedClient && autoTipOn && tipReq && <div className="space-y-2 rounded-2xl p-4" style={{ background: 'var(--soft)' }}>
              <p className="text-[15px] font-semibold">{firstOf(selectedClient.name)} is choosing a tip on {cs.name}…</p>
              <div className="flex gap-2"><button type="button" onClick={() => { setTipReq(null); cs.ask('idle'); setCardMode('cof_confirm'); }} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--card)' }}>Skip the tip</button>
                <button type="button" onClick={() => setCardMode('select')} className="h-11 rounded-full px-4 text-[14px]" style={{ background: 'var(--card)' }}>Back</button></div>
            </div>}
            {paymentTab === 'card' && cardMode === 'cof_tip' && selectedClient && !(autoTipOn && tipReq) && (() => {
              const presets = [0, 10, 18, 20, 25];
              const baseForTip = subtotal; // tip on pre-tax subtotal
              return (
                <motion.div key="cof-tip" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="space-y-4">
                  <div className="space-y-1 py-2 text-center">
                    <p className="text-[12px]" style={muted}>Turn the screen toward {firstOf(selectedClient?.name) || 'the client'}</p>
                    <p className="text-[24px] font-light tracking-tight">Add a tip?</p>
                  </div>
                  {studentsNoTips && <p className="rounded-2xl p-3 text-center text-[13px]" style={{ background: 'var(--soft)', color: 'var(--muted)' }}>Student-salon service. This school doesn’t accept tips for students.</p>}
                  <div className="grid grid-cols-2 gap-2">
                    {presets.filter((p) => p > 0).map((pct) => {
                      const tipAmt = Number((baseForTip * (pct / 100)).toFixed(2));
                      const isSelected = Math.abs(tipAmount - tipAmt) < 0.01;
                      return (
                        <button key={pct} type="button" aria-pressed={isSelected} onClick={() => handleTotalTipChange(tipAmt)}
                          className="flex h-20 flex-col items-center justify-center gap-0.5 rounded-2xl transition active:scale-[.98]"
                          style={isSelected ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { background: 'var(--soft)' }}>
                          <span className="text-[24px] font-light">{pct}%</span>
                          <span className="text-[12.5px] tabular-nums" style={{ opacity: 0.75 }}>${tipAmt.toFixed(2)}</span>
                        </button>
                      );
                    })}
                    <button type="button" aria-pressed={tipAmount === 0} onClick={() => handleTotalTipChange(0)} className="col-span-2 h-14 rounded-2xl text-[15px] font-semibold"
                      style={tipAmount === 0 ? { background: 'var(--ink)', color: 'var(--paper)' } : { border: '1px dashed var(--line)', color: 'var(--muted)' }}>No tip</button>
                  </div>
                  <input type="number" inputMode="decimal" aria-label="Custom tip amount in dollars"
                    value={tipAmount > 0 && ![10, 18, 20, 25].map((p) => Number((baseForTip * p / 100).toFixed(2))).includes(tipAmount) ? tipAmount : ''}
                    onChange={(e) => handleTotalTipChange(parseFloat(e.target.value) || 0)} onFocus={(e) => e.currentTarget.select()}
                    placeholder="Or another amount ($)" className={inputCls} style={inputStyle} />
                  <div className="space-y-1.5 rounded-2xl p-4 text-[14px]" style={{ background: 'var(--soft)' }}>
                    <div className="flex justify-between" style={muted}><span>Subtotal</span><span className="tabular-nums">${subtotal.toFixed(2)}</span></div>
                    <div className="flex justify-between" style={muted}><span>{taxLabel || 'Sales tax'}</span><span className="tabular-nums">${(Number(tax) || 0).toFixed(2)}</span></div>
                    {tipAmount > 0 && <div className="flex justify-between"><span>Tip</span><span className="tabular-nums">${tipAmount.toFixed(2)}</span></div>}
                    {cardSurcharge > 0 && <div className="flex justify-between" style={{ color: 'var(--warn)' }}><span>Card fee</span><span className="tabular-nums">${cardSurcharge.toFixed(2)}</span></div>}
                    <div className="flex justify-between pt-1.5 text-[17px] font-semibold" style={{ borderTop: '1px solid var(--line)' }}><span>Total</span><span className="tabular-nums">${amountToCharge.toFixed(2)}</span></div>
                  </div>
                  <button type="button" onClick={() => setCardMode('cof_confirm')} className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-[15px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Continue<DIcon name="arrow" size={17} /></button>
                </motion.div>
              );
            })()}
            {paymentTab === 'card' && cardMode === 'cof_confirm' && selectedClient && !cofApproved && <div className="space-y-2 rounded-2xl p-4" style={{ background: 'var(--soft)' }}>
              <p className="text-[15px] font-semibold">Ask {firstOf(selectedClient.name)} to approve {coMoney(amountToCharge)} on {cs.name}</p>
              {cofReq?.status === 'waiting' && Math.abs(cofReq.amount - amountToCharge) < 0.005 ? <p className="text-[14px]" style={muted}>Waiting for them to approve{(selectedTenant as any)?.clientScreen?.signCardOnFile === false ? '' : ' and sign'}…</p>
                : cofReq?.status === 'declined' ? <p className="text-[14px] font-semibold" style={{ color: 'var(--warn)' }}>They didn’t approve it. Ask how they’d like to pay.</p> : null}
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={async () => { const id = await cs.ask('approve', { amount: amountToCharge, cardLabel: `${String(selectedClient?.cardOnFile?.brand || 'card')} ending ${String(selectedClient?.cardOnFile?.last4 || '••••')}`, clientId: selectedClient.id, clientName: selectedClient.name }); if (id) setCofReq({ id, amount: amountToCharge, status: 'waiting' }); else toast({ variant: 'destructive', title: 'The client screen didn’t respond' }); }}
                  className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{cofReq ? 'Ask again' : 'Send to the client screen'}</button>
                <button type="button" onClick={() => setCofSkip(true)} className="h-11 rounded-full px-4 text-[14px]" style={{ background: 'var(--card)' }}>Charge without the screen</button>
                <button type="button" onClick={() => setCardMode('cof_tip')} className="h-11 rounded-full px-4 text-[14px]" style={{ background: 'var(--card)' }}>Back</button>
              </div>
            </div>}
            {paymentTab === 'card' && cardMode === 'cof_confirm' && selectedClient && cofApproved && (
              <motion.div key="cof-confirm" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="pt-4">
                <CardOnFileConfirm
                  client={selectedClient}
                  amount={amountToCharge}
                  surcharge={cardSurcharge}
                  onConfirm={handleCofCharge}
                  onCancel={() => setCardMode('cof_tip')}
                  isProcessing={isCofCharging}
                />
              </motion.div>
            )}
            {paymentTab === 'card' && cardMode === 'reader' && <div className="space-y-3">
              <ReaderPanel compact tenantId={tenantId} manager={['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase())} onReady={() => setCardMode('select')} />
              <button type="button" onClick={() => setCardMode('select')} className="h-11 w-full rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>{readerConnected ? 'Done' : 'Back'}</button>
            </div>}
            {paymentTab === 'card' && cardMode === 'terminal' && (
              <motion.div key="terminal" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <TerminalPaymentUI
                  amount={amountToCharge}
                  onCancel={() => setCardMode('select')}
                  onSuccess={() => setCardMode('select')}
                  onRetry={handleTerminalPayment}
                  onCheck={checkReaderAgain}
                  onRelease={cancelReaderPayment}
                  busy={readerBusy}
                />
              </motion.div>
            )}
            {paymentTab === 'card' && cardMode === 'new_card' && tenantId && (
              <motion.div key="new-card" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <EmbeddedCardForm
                  tenantId={tenantId}
                  clientId={selectedClient?.id}
                  clientEmail={selectedClient?.email}
                  amount={amountToCharge}
                  saveCard={saveNewCard && !!selectedClient}
                  prepare={prepareNow ? async () => { const id = (await prepareNow({ paymentMethod: 'card', amountTendered: amountToCharge, cardSurcharge })) || getPendingId?.() || null; if (getCreditCut?.()) { setCardMode('select'); return null; } if (getTicketPaid?.()) { setCardMode('select'); paidAlready(); return null; } return id; } : undefined}
                  onRefused={(r, pid) => {
                    if (r.code === 'ticket_paid' && r.paidWith) { setTicketPaid?.({ pendingId: pid, ...r.paidWith, paidPayload: r.paidPayload || null }); setCardMode('select'); paidAlready(); return true; }
                    if (r.code === 'ticket_split') { setCardMode('select'); setSplitActive?.(true); toast({ variant: 'destructive', title: 'Part of this bill is already paid', description: r.error || 'Finish it in Split the bill.' }); return true; }
                    if (['sale_done', 'sale_discarded', 'no_ticket', 'reader_open', 'reader_unknown'].includes(String(r.code))) { setCardMode('select'); if (prepareNow && r.code !== 'reader_open' && r.code !== 'reader_unknown') void prepareNow(); toast({ variant: 'destructive', title: r.code === 'reader_open' || r.code === 'reader_unknown' ? 'Check the card reader payment first' : 'Start the sale again', description: r.error }); return true; }
                    return false;
                  }}
                  onSuccess={async (paymentIntentId) => {
                    toast({ title: 'Card Charged', description: `$${amountToCharge.toFixed(2)} collected.` });
                    await onCheckout({ paymentMethod: 'card', amountTendered: amountToCharge, recoveryAmount, recoveryReason, recoveryApprovalToken, stripePaymentIntentId: paymentIntentId, cardSurcharge });
                    setCardMode('select');
                  }}
                  onCancel={() => setCardMode('select')}
                />
              </motion.div>
            )}
            {paymentTab === 'cash' && (
              <motion.div key="cash" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="pt-4">
                <CashCheckout
                  finalTotal={finalTotal}
                  subtotal={subtotal}
                  tax={(Number(tax) || 0)}
                  taxLabel={taxLabel || 'Sales tax'}
                  amountTendered={amountTendered}
                  setAmountTendered={setAmountTendered}
                  tipAmount={tipAmount}
                  onTipChange={handleTotalTipChange}
                  onCheckout={() => { if (payBlockedNow()) return; onCheckout({ paymentMethod: 'cash', amountTendered, recoveryAmount, recoveryReason, recoveryApprovalToken, isEscalated: isOverrideUnlocked }); }}
                  isSubmitting={isSubmitting}
                  isCartEmpty={isCartEmpty}
                  isGroupCheckout={isGroupCheckout}
                  selectedClientId={selectedClientId}
                  isOverAutonomy={isOverAutonomy}
                  isOverrideUnlocked={isOverrideUnlocked}
                  clientEmail={selectedClient?.email || ''}
                  clientPhone={selectedClient?.phone || ''}
                  clientName={selectedClient?.name || 'Guest'}
                  discountValue={safeNumber(discount) + safeNumber(membershipDiscount)}
                  cashierName={cashierName || ''}
                  recoveryAmount={recoveryAmount}
                  lineItems={[
                    ...appointmentsData.flatMap((data: any) => {
                      const overrides = data.appointment.checkoutState?.serviceStaffOverrides || {};
                      const mainStaffId = overrides[data.service?.id] || data.appointment.staffId;
                      const mainStaff = staff?.find((s: any) => s.id === mainStaffId);
                      const lines = [];
                      if (data.service) {
                        lines.push({
                          label:  data.service.name,
                          amount: getServicePrice(data.service, data.staff),
                          type:   'service' as const,
                          staff:  mainStaff?.name?.split(' ')[0] || undefined,
                        });
                      }
                      (data.appointment.addOnIds || []).forEach((id: string) => {
                        const addon = services?.find((s: any) => s.id === id);
                        if (addon) {
                          const addonStaff = staff?.find((s: any) => s.id === (overrides[id] || data.appointment.staffId));
                          lines.push({ label: `+ ${addon.name}`, amount: getServicePrice(addon, addonStaff), type: 'addon' as const, staff: addonStaff?.name?.split(' ')[0] || undefined });
                        }
                      });
                      (data.appointment.checkoutState?.refreshments || []).forEach((r: any) => {
                        if (safeNumber(r.price) > 0) lines.push({ label: r.name, amount: safeNumber(r.price) * safeNumber(r.quantity || 1), type: 'refreshment' as const });
                      });
                      return lines;
                    }),
                    ...cart.map((item: any) => ({
                      label:  item.name,
                      amount: item.price * item.quantity,
                      type:   (item.type === 'service' ? 'service' : 'retail') as any,
                    })),
                  ]}
                />
              </motion.div>
            )}
            </AnimatePresence>
            {paymentTab === 'other' && <p className="text-[14px]" style={muted}>For payments taken outside the app (a bank transfer, a cheque, a voucher). Record it with the button below.</p>}
            {prepareNow && !isCartEmpty && safeNumber(finalTotal) > 0 && <button type="button" onClick={() => { if (!payBlockedNow()) setSplitActive?.(true); }} className="h-11 w-full rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Split the bill</button>}
            </>}
          </section>
          <section className={card} style={cardStyle} aria-label="Totals">
            <div className="space-y-1.5 text-[14px]">
              <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{coMoney(subtotal)}</span></div>
              {(() => {
                // Every discount by name, each removable for this sale; removed ones stay visible with "Put back".
                const b: any = discountBreakdown || {}; const rows: { key: string; label: string; amount: number; off?: boolean; remove?: () => void; restore?: () => void; note?: string }[] = [];
                if (b.code > 0) rows.push({ key: 'code', label: `Code ${(appliedDiscountCodes || []).join(', ')}`, amount: b.code, remove: () => setAppliedDiscountCodes?.([]) });
                if (b.groupAvailable || skipGroupDiscount) rows.push({ key: 'group', label: b.groupLabel, amount: b.group, off: !!skipGroupDiscount || b.group === 0, remove: () => setSkipGroupDiscount?.(true), restore: skipGroupDiscount ? () => setSkipGroupDiscount?.(false) : undefined,
                  note: !skipGroupDiscount && b.group === 0 && b.moment > 0 ? 'the treat below is bigger' : undefined });
                if (b.momentAvailable) rows.push({ key: 'moment', label: b.momentLabel || 'Thank-you treat', amount: b.moment, off: !!skipMomentReward || b.moment === 0, remove: () => setSkipMomentReward?.(true), restore: skipMomentReward ? () => setSkipMomentReward?.(false) : undefined,
                  note: !skipMomentReward && b.moment === 0 ? 'smaller than the other discounts — they don’t combine' : undefined });
                if (b.memberLabel && (b.member > 0 || skipMemberDiscount)) rows.push({ key: 'member', label: b.memberLabel, amount: b.member, off: !!skipMemberDiscount, remove: () => setSkipMemberDiscount?.(true), restore: skipMemberDiscount ? () => setSkipMemberDiscount?.(false) : undefined });
                if (b.loyalty > 0) rows.push({ key: 'loyalty', label: b.loyaltyLabel || 'Reward', amount: b.loyalty, remove: () => setLoyaltyReward?.(null) });
                if (b.staff > 0) rows.push({ key: 'staff', label: `Staff discount${staffDiscount?.reason ? ` — ${staffDiscount.reason}` : ''}`, amount: b.staff, remove: () => setStaffDiscount?.(null) });
                return (<>
                  {rows.map((r) => (
                    <div key={r.key} className="flex items-baseline justify-between gap-2" style={r.off ? { color: 'var(--muted)' } : undefined}>
                      <span className="min-w-0">{r.label}{r.off ? <span> — {r.restore ? 'removed for this sale' : r.note || 'not applied'}</span> : null}{' '}
                        {r.off && r.restore ? <button type="button" onClick={r.restore} className="text-[12px] font-semibold underline underline-offset-2">Put back</button>
                          : !r.off && r.remove ? <button type="button" onClick={r.remove} className="text-[12px] font-semibold underline underline-offset-2" style={{ color: 'var(--muted)' }} aria-label={`Remove ${r.label}`}>Remove</button> : null}</span>
                      <span className="shrink-0 tabular-nums">{r.off ? '—' : `−${coMoney(r.amount)}`}</span>
                    </div>))}
                  {b.codeLostTo && <p className="text-[12px]" style={{ color: 'var(--warn)' }}>Code {(appliedDiscountCodes || []).join(', ')} ({coMoney(b.codeRaw)}) isn’t used — the {b.codeLostTo === 'moment' ? 'treat' : (b.groupLabel || 'team discount').toLowerCase()} is bigger and they don’t combine.{' '}
                    <button type="button" onClick={() => (b.codeLostTo === 'moment' ? setSkipMomentReward?.(true) : setSkipGroupDiscount?.(true))} className="font-semibold underline underline-offset-2">Use the code instead</button></p>}
                </>);
              })()}
              {recoveryAmount > 0 && <div className="flex justify-between"><span>Service recovery{recoveryReason ? <span style={muted}> · {recoveryReason.slice(0, 28)}{recoveryReason.length > 28 ? '…' : ''}</span> : null}</span><span className="tabular-nums">−{coMoney(recoveryAmount)}</span></div>}
              {finalTotal > 0 && <div className="flex justify-between"><span>{taxLabel || 'Sales tax'}</span><span className="tabular-nums">{coMoney(tax)}</span></div>}
              {finalTotal > 0 && taxUnset && (
                <div className="flex gap-2.5 rounded-2xl p-3" style={{ background: '#fff7ed' }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="mt-0.5 shrink-0"><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
                  <div className="min-w-0"><p className="text-[14px] font-semibold" style={{ color: '#b45309' }}>Sales tax isn’t set up yet</p>
                    <p className="text-[13px]" style={muted}>Nothing is added until your rate is in.</p>
                    {canSetTax && <a href="/settings?tab=payments#sales-tax" target="_blank" rel="noopener" className="inline-flex min-h-[44px] items-center text-[14px] font-semibold underline underline-offset-2">Set up sales tax</a>}</div>
                </div>)}
              {tipAmount > 0 && <div className="flex justify-between"><span>Tip</span><span className="tabular-nums">{coMoney(tipAmount)}</span></div>}
              {totalPaidDeposits > 0 && <div className="flex justify-between" style={{ color: 'var(--ok)' }}><span>Deposit already paid</span><span className="tabular-nums">−{coMoney(totalPaidDeposits)}</span></div>}
              {creditUsed > 0 && <div className="flex justify-between" style={{ color: 'var(--ok)' }}><span>Store credit</span><span className="tabular-nums">−{coMoney(creditUsed)}</span></div>}
              {giftUsed > 0 && <div className="flex justify-between" style={{ color: 'var(--ok)' }}><span>Gift card{giftApplied.length > 1 ? 's' : ''}</span><span className="tabular-nums">−{coMoney(giftUsed)}</span></div>}
              {cardSurcharge > 0 && <div className="flex justify-between"><span>Card fee ({(cardSurchargeRate * 100).toFixed(1)}%)</span><span className="tabular-nums">+{coMoney(cardSurcharge)}</span></div>}
            </div>
          </section>
        </div>
      </div>
      <div className="sticky bottom-0 z-10 -mx-5 mt-3 px-5 pb-1 pt-3" style={{ background: 'var(--paper)', borderTop: '1px solid var(--line)' }}>
        <div className="flex items-center justify-between gap-3">
          <div><p className="text-[12px]" style={muted}>{isCardTab ? 'To charge' : 'Due'}</p><p className="text-[30px] font-light tracking-tight tabular-nums leading-tight">{coMoney(dueNow)}</p></div>
          {splitActive ? <p className="max-w-[55%] text-right text-[13px]" style={muted}>Splitting the bill — finish it above.</p> : paymentTab === 'other' ? <button type="button" onClick={() => { if (payBlockedNow()) return; onCheckout({ paymentMethod: paymentTab, amountTendered, recoveryAmount, recoveryReason, recoveryApprovalToken, isEscalated: isOverrideUnlocked }); }} disabled={isSubmitting || payBlocked}
              className="h-12 rounded-full px-6 text-[15px] font-semibold disabled:opacity-40" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>{isSubmitting ? 'Saving…' : finalTotal <= 0 ? 'Complete (nothing to pay)' : `Record ${coMoney(finalTotal)}`}</button>
            : <p className="max-w-[55%] text-right text-[13px]" style={muted}>{payBlocked ? (isOverAutonomy && !isOverrideUnlocked ? 'A manager needs to approve the recovery first' : isGroupCheckout && !selectedClientId ? 'Choose who’s paying' : 'Add something to the ticket') : paymentTab === 'cash' ? 'Enter the cash given above to finish' : cardMode === 'select' ? 'Choose how they pay by card above' : 'Finish the card payment above'}</p>}
        </div>
      </div>
      <BrowseDiscountsDialog open={isDiscountBrowserOpen} onOpenChange={setIsDiscountBrowserOpen} allDiscounts={discounts || []} onSelect={handleApplyDiscount} cartServiceIds={cartServiceIds} />
      <WaiveFeeDialog open={isWaiveAuthOpen} onOpenChange={setIsPointOfSaleWaiveAuthOpen} staff={staff} onConfirm={handleConfirmWaive} tenantIdForApproval={tenantId} approvalKind="waive" approvalRef={pendingWaiveAptId} title="Waive these fees" description="A manager approves with their PIN. The reason is recorded." />
    </div>
  );

};


/** The agreed "up to" price at checkout: the agreed add-ons (lower the count when less was needed — the price drops on its
 *  own), the work so far against the ceiling, and — when it's over — a record that the client agreed to more in person. */
function AgreedPrice({ tenantId, d, staff, firestore }: { tenantId: string; d: any; staff: any[]; firestore: any }) {
  const a = d?.appointment || {}; const ceiling = ceilingOf(a); const lines = prepAddOnsOf(a).filter((x) => (a.addOnIds || []).includes(x.id)); const fee = dayFeeOf(a);
  if (ceiling === null && !lines.length && !fee) return null;
  const write = async (patch: any) => { if (!firestore || !a.id) return; await updateDoc(doc(firestore, 'tenants', tenantId, 'appointments', a.id), patch).catch(() => {}); };
  const who = (id: string) => staff.find((m: any) => m.id === ((a.checkoutState?.serviceStaffOverrides || {})[id] || a.staffId));
  const adj = a.checkoutState?.adjustments || {};
  const work = Math.round((safeNumber(getServicePrice(d.service, who(d.service?.id))) + (d.addOnServices || []).reduce((n: number, s: any) => n + safeNumber(getServicePrice(s, who(s.id))), 0) + safeNumber(adj.timeOverage) + safeNumber(adj.materialOverage)) * 100) / 100;
  const over = ceiling !== null && work - ceiling > 0.009; const agreedMore = !!a.checkoutState?.overAgreed;
  const name = String(a.clientName || 'The client').split(' ')[0]; const m = (n: number) => `$${n.toFixed(2)}`;
  const nameOf = (id: string) => (d.addOnServices || []).find((s: any) => s.id === id)?.name || 'Add-on';
  return (<section className="space-y-2 rounded-3xl p-4" style={{ background: over && !agreedMore ? 'color-mix(in srgb, var(--warn) 10%, var(--card))' : 'var(--card)', border: '1px solid var(--line)' }} aria-label="What they agreed">
    <div className="flex items-baseline justify-between gap-2"><p className="text-[15px] font-semibold">{a.dayChange?.answer === 'yes' ? 'Agreed today' : !a.prep && a.bookingAnswers ? 'From their answers when booking' : 'Agreed before the visit'}</p>{ceiling !== null && <p className="text-[14px]">up to <b>{m(ceiling)}</b></p>}</div>
    {lines.map((x) => { const used = usedQty(a, x); return (
      <div key={x.id} className="flex items-center justify-between gap-2 text-[14px]"><span>{nameOf(x.id)} · {m(x.priceEach)} each</span>
        <span className="flex items-center gap-1.5" aria-label={`How many ${nameOf(x.id)} were done`}>
          <button type="button" disabled={used <= 0} onClick={() => void write({ [`checkoutState.prepUsed.${x.id}`]: used - 1 })} className="h-9 w-9 rounded-full text-[16px] disabled:opacity-30" style={{ background: 'var(--soft)' }} aria-label="One fewer">−</button>
          <span className="w-14 text-center">{used} of {x.qty}</span>
          <button type="button" disabled={used >= x.qty} onClick={() => void write({ [`checkoutState.prepUsed.${x.id}`]: used + 1 })} className="h-9 w-9 rounded-full text-[16px] disabled:opacity-30" style={{ background: 'var(--soft)' }} aria-label="One more">+</button></span></div>); })}
    {lines.length > 0 && <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>Needed fewer? Lower the count — the price drops on its own.</p>}
    {fee > 0 && <div className="flex items-center justify-between gap-2 text-[14px]"><span>On-the-day change fee · {m(fee)}</span><button type="button" onClick={() => void write({ 'checkoutState.adjustments.dayChangeFee': 0, 'checkoutState.dayChangeFeeWaivedAt': new Date().toISOString() })} className="h-9 rounded-full px-3 text-[13px]" style={{ background: 'var(--soft)' }}>Waive</button></div>}
    {ceiling !== null && (over ? (agreedMore
      ? <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{m(work)} — {m(work - ceiling)} over; {name} agreed to it in person{a.checkoutState.overAgreed.by ? ` (recorded by ${a.checkoutState.overAgreed.by})` : ''}.</p>
      : <div className="space-y-2"><p className="text-[13.5px]" style={{ color: 'var(--warn)' }}><b>{m(work)} is {m(work - ceiling)} over what {name} agreed.</b> Take off what wasn’t done, or ask them first.</p>
        <button type="button" onClick={() => void write({ 'checkoutState.overAgreed': { at: new Date().toISOString(), by: getAuth().currentUser?.displayName || 'Front desk', amount: work } })} className="h-11 w-full rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>{name} agreed to {m(work)} in person</button></div>)
      : <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{m(work)} so far{work < ceiling - 0.009 ? ` — ${m(ceiling - work)} under, so ${name} pays less` : ''}.</p>)}
  </section>);
}

/** "Extra product" at checkout — asks the server what was used beyond the recipe and offers Add / Waive. */
function ExtraProductSuggestion({ tenantId, appt, serviceName, firestore }: { tenantId: string; appt: any; serviceName?: string; firestore: any }) {
  const [x, setX] = useState<any>(null);
  const adj = appt?.checkoutState?.adjustments || {}; const done = Number(adj.materialOverage) > 0 || appt?.checkoutState?.extraProductWaived;
  useEffect(() => { if (!appt?.id || done) return; let on = true;
    (async () => { const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || ''; const r = await fetch('/api/usage', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, action: 'extra', visitId: appt.id }) }).then((q) => q.json()).catch(() => null);
      if (on) setX(r?.ok ? r : null); })(); return () => { on = false; }; }, [tenantId, appt?.id, done]);
  if (done || !x || !(x.total > 0)) return null;
  const write = async (patch: any) => { if (!firestore) return; await updateDoc(doc(firestore, 'tenants', tenantId, 'appointments', appt.id), patch).catch(() => {}); };
  const words = x.items.map((i: any) => `${i.name} +${i.extra} ${i.unit}`).join(', ');
  return (<section className="space-y-2 rounded-3xl p-4" style={{ background: 'color-mix(in srgb, var(--warn) 8%, var(--card))', border: '1px solid var(--line)' }} aria-label="Extra product">
    <p className="text-[15px] font-semibold">Extra product used — {words}</p>
    <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{serviceName || 'Service'} · at {x.rule === 'cost' ? 'cost' : 'retail'} · <b>${Number(x.total).toFixed(2)} suggested</b></p>
    <div className="grid grid-cols-2 gap-2 pt-1">
      <button type="button" onClick={() => void write({ 'checkoutState.adjustments.materialOverage': x.total, 'checkoutState.extraProductNote': words })} className="h-11 rounded-full text-[14px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Add ${Number(x.total).toFixed(2)}</button>
      <button type="button" onClick={() => void write({ 'checkoutState.extraProductWaived': true })} className="h-11 rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Waive</button>
    </div>
  </section>);
}
