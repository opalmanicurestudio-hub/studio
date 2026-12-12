'use client';

/**
 * StoreCreditHistory
 *
 * Surface 3: Client Profile — Credits tab/card
 *
 * Full history: issued, used, expired. Shows source appointment,
 * amount, status, expiry. Owners/admins can manually issue credit here.
 */

import React, { useState } from 'react';
import {
  Wallet, CheckCircle2, Clock, XCircle, Plus, Loader,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useStoreCredit, formatCreditExpiry, type StoreCredit, isCreditExpiringSoon} from '@/hooks/useStoreCredit';
import { format, parseISO } from 'date-fns';
import { motion, AnimatePresence } from 'framer-motion';
import { useToast } from '@/hooks/use-toast';
import { useFirebase } from '@/firebase';
import { useTenant } from '@/context/TenantContext';
import { doc, arrayUnion, increment, collection, query, where, limit, getDocs, getDoc } from 'firebase/firestore';
import { isDepositCredit, spendable, creditLeftCents } from '@/lib/credit-pools';
import { updateDocumentNonBlocking } from '@/firebase';
import { nanoid } from 'nanoid';
import { payPost } from '@/components/pay/pay-client';
import { ClientWallet, type HeldDeposit } from '@/components/clients/ClientWallet';
import type { Client } from '@/lib/data';

interface Props {
  client: Client;
  isOwnerOrAdmin: boolean;
}

const STATUS_CONFIG = {
  available: { label: 'Available', icon: CheckCircle2, color: 'bg-green-500 text-white' },
  used:      { label: 'Used',      icon: CheckCircle2, color: 'bg-slate-400 text-white' },
  expired:   { label: 'Expired',   icon: XCircle,      color: 'bg-red-400 text-white'   },
  voided:    { label: 'Taken back', icon: XCircle,     color: 'bg-slate-400 text-white' },
  refunded:  { label: 'Refunded',   icon: CheckCircle2, color: 'bg-slate-400 text-white' },
  refunding: { label: 'Refunding',  icon: Clock,       color: 'bg-slate-400 text-white' },
} as const;
// Why a credit was taken back, in plain words (lib/released-credit-server sets voidedWhy).
const takenBackWords = (c: any) => c?.voidedWhy === 'refund' ? 'the payment it came from was refunded' : c?.voidedWhy === 'void' ? 'the sale it came from was voided' : String(c?.voidReason || '').replace(/\.$/, '').slice(0, 160);

export const StoreCreditHistory: React.FC<Props> = ({ client, isOwnerOrAdmin }) => {
  const { credits } = useStoreCredit(client);
  const { toast }    = useToast();
  // Turning a service credit for rebooked time into a refund to their card (api/credits/refund-to-card): which one is
  // open, its reason, and whether it's being sent.
  const [cashing, setCashing] = useState<string | null>(null); const [cashWhy, setCashWhy] = useState(''); const [cashBusy, setCashBusy] = useState(false);
  const { firestore } = useFirebase();
  const { selectedTenant } = useTenant();
  const tenantId = selectedTenant?.id;
  // Deposits still held for their bookings (depositCredits, lib/credit-pools), with when each visit is.
  const [held, setHeld] = useState<HeldDeposit[]>([]);
  React.useEffect(() => {
    let live = true; if (!firestore || !tenantId || !client.id) { setHeld([]); return; }
    (async () => {
      const snap = await getDocs(query(collection(firestore, `tenants/${tenantId}/depositCredits`), where('clientId', '==', client.id), where('status', '==', 'available'), limit(10)));
      const deps = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })).filter((c: any) => isDepositCredit(c) && spendable(c)).slice(0, 5);
      const out: HeldDeposit[] = [];
      for (const c of deps) {
        const a: any = c.sourceAppointmentId ? (await getDoc(doc(firestore, `tenants/${tenantId}/appointments/${String(c.sourceAppointmentId)}`)).catch(() => null))?.data() || null : null;
        // Held while its booking isn't finished (the desk's own list) and is today or still to come.
        const start = a?.startTime ? String(a.startTime) : null; const st = String(a?.status || '').toLowerCase();
        const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
        out.push({ id: c.id, cents: creditLeftCents(c), start, createdAt: c.createdAt || null, service: c.serviceName || a?.serviceName || null,
          upcoming: !!start && (Date.parse(start) || 0) >= dayStart.getTime() && !['cancelled', 'canceled', 'completed', 'no_show', 'noshow', 'rescheduled'].includes(st) });
      }
      if (live) setHeld(out);
    })().catch(() => { if (live) setHeld([]); });
    return () => { live = false; };
  }, [firestore, tenantId, client.id]);

  const [isIssuing,    setIsIssuing]    = useState(false);
  const [issueAmount,  setIssueAmount]  = useState('');
  const [issueReason,  setIssueReason]  = useState('');
  const [isSaving,     setIsSaving]     = useState(false);

  const handleIssueCredit = async () => {
    if (!firestore || !tenantId || !client.id) return;
    const amount = parseFloat(issueAmount);
    if (isNaN(amount) || amount <= 0) { toast({ variant: 'destructive', title: 'Enter a valid amount' }); return; }
    if (!issueReason.trim()) { toast({ variant: 'destructive', title: 'Reason required' }); return; }

    setIsSaving(true);
    const now = new Date().toISOString();
    const creditEntry: StoreCredit = {
      id:                    `credit_manual_${nanoid()}`,
      tenantId,
      clientId:              client.id,
      appointmentId:         'manual',
      amount,
      amountCents:           Math.round(amount * 100),
      reason:                issueReason.trim(),
      expiresAt:             selectedTenant?.storeCreditExpiryDays
        ? new Date(Date.now() + selectedTenant.storeCreditExpiryDays * 24 * 3600 * 1000).toISOString()
        : null,
      createdAt:             now,
      usedAt:                null,
      usedOnAppointmentId:   null,
      status:                'available',
    };

    try {
      await updateDocumentNonBlocking(
        doc(firestore, `tenants/${tenantId}/clients`, client.id),
        {
          storeCredits:     arrayUnion(creditEntry),
          totalStoreCredit: increment(amount),
        },
      );
      toast({ title: 'Credit Issued', description: `$${amount.toFixed(2)} added to ${client.name}'s account.` });
      setIsIssuing(false);
      setIssueAmount('');
      setIssueReason('');
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Failed to issue credit', description: e?.message });
    } finally {
      setIsSaving(false);
    }
  };

  const refundToCard = async (credit: any) => {
    if (!tenantId || !client.id || !cashWhy.trim()) return;
    setCashBusy(true);
    const r: any = await payPost('/api/credits/refund-to-card', { tenantId, clientId: client.id, creditId: credit.id, reason: cashWhy.trim() }).catch(() => null);
    setCashBusy(false);
    if (r?.ok) { toast({ title: `$${((Number(r.cents) || 0) / 100).toFixed(2)} is going back to their card`, description: 'The credit is off their account. Card refunds usually show in 5 to 10 business days.' }); setCashing(null); setCashWhy(''); }
    else toast({ variant: 'destructive', title: 'Not refunded', description: String(r?.error || 'That didn’t go through. Try again in a moment: it won’t refund twice.') });
  };

  const safeDate = (val: any) => {
    if (!val) return new Date();
    if (typeof val === 'string') return parseISO(val);
    return new Date(val);
  };

  return (
    <div className="space-y-6">

      <ClientWallet client={client} held={held} />

      {isOwnerOrAdmin && (
        <div className="space-y-3">
          {!isIssuing ? (
            <Button
              variant="outline"
              onClick={() => setIsIssuing(true)}
              className="w-full h-11 rounded-2xl border-2 border-primary/20 bg-primary/5 text-primary font-black uppercase text-[10px] tracking-widest hover:bg-primary/10"
            >
              <Plus className="w-3.5 h-3.5 mr-2" /> Issue Manual Credit
            </Button>
          ) : (
            <AnimatePresence>
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="space-y-3 p-4 rounded-2xl border-2 border-primary/20 bg-primary/5"
              >
                <p className="text-[10px] font-black uppercase tracking-widest text-primary">Issue Store Credit</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Amount ($)</Label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] font-black text-primary opacity-40">$</span>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={issueAmount}
                        onChange={e => setIssueAmount(e.target.value)}
                        placeholder="0.00"
                        className="h-10 pl-6 rounded-xl border-2 font-black text-center bg-card"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Reason</Label>
                    <Input
                      value={issueReason}
                      onChange={e => setIssueReason(e.target.value)}
                      placeholder="e.g. Service recovery"
                      className="h-10 rounded-xl border-2 bg-card"
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => setIsIssuing(false)} className="flex-1 h-10 rounded-xl font-black uppercase text-[9px]">Cancel</Button>
                  <Button
                    onClick={handleIssueCredit}
                    disabled={isSaving || !issueAmount || !issueReason.trim()}
                    className="flex-[2] h-10 rounded-xl font-black uppercase text-[9px] shadow-lg shadow-primary/20"
                  >
                    {isSaving ? <Loader className="w-4 h-4 animate-spin" /> : 'Issue Credit'}
                  </Button>
                </div>
              </motion.div>
            </AnimatePresence>
          )}
        </div>
      )}

      <div className="space-y-3">
        <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground opacity-60 ml-1">
          Credit History
        </p>

        {credits.length === 0 && (
          <div className="py-8 text-center">
            <Wallet className="w-8 h-8 text-muted-foreground opacity-20 mx-auto mb-2" />
            <p className="text-[10px] font-bold text-muted-foreground uppercase opacity-40">No credits on record</p>
          </div>
        )}

        {[...credits]
          .sort((a, b) => safeDate(b.createdAt).getTime() - safeDate(a.createdAt).getTime())
          .map(credit => {
            const now = new Date();
            const isExpired = credit.expiresAt && new Date(credit.expiresAt) < now;
            const st0 = String((credit as any).status || ''); const status = st0 === 'voided' || st0 === 'refunded' || st0 === 'refunding' ? st0 : credit.usedAt ? 'used' : isExpired ? 'expired' : 'available';
            const cfg    = STATUS_CONFIG[status as keyof typeof STATUS_CONFIG] || STATUS_CONFIG.available;
            const Icon   = cfg.icon;
            const expiringSoon = !credit.usedAt && !isExpired && isCreditExpiringSoon(credit.expiresAt ?? null, 14);

            return (
              <div
                key={credit.id}
                className={cn(
                  'p-4 rounded-2xl border-2 space-y-2 transition-all',
                  status === 'available' && !expiringSoon ? 'bg-card border-border'         : '',
                  status === 'available' && expiringSoon   ? 'bg-amber-50 border-amber-200'  : '',
                  status === 'used'                        ? 'bg-muted/20 border-muted/30 opacity-60' : '',
                  status === 'expired'                     ? 'bg-red-50/30 border-red-100 opacity-40' : '',
                  status === 'voided'                      ? 'bg-muted/20 border-muted/30 opacity-70' : '',
                  status === 'refunded' || status === 'refunding' ? 'bg-muted/20 border-muted/30 opacity-70' : '',
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-tight text-foreground truncate">
                      {credit.reason}
                    </p>
                    <p className="text-[8px] font-bold text-muted-foreground uppercase opacity-60">
                      {format(safeDate(credit.createdAt), 'MMM d, yyyy')}
                      {credit.usedAt && ` · Used ${format(safeDate(credit.usedAt), 'MMM d')}`}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <p className={cn(
                      'font-black font-mono text-sm',
                      status === 'available' ? (expiringSoon ? 'text-amber-700' : 'text-green-700') : 'text-muted-foreground',
                    )}>
                      ${credit.amount.toFixed(2)}
                    </p>
                    <span className={cn('inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[7px] font-black uppercase', cfg.color)}>
                      <Icon className="w-2 h-2" /> {cfg.label}
                    </span>
                  </div>
                </div>
                {status === 'used' && String((credit as any).usedOnCheckout || '').startsWith('order_') && <p className="text-[12px] text-muted-foreground">Used on an online shop order.</p>}
                {status === 'refunded' && <p className="text-[12px] text-muted-foreground">Refunded to their card{(credit as any).refundedAt ? ` on ${format(safeDate((credit as any).refundedAt), 'MMM d')}` : ''}{(credit as any).refundReason ? `: ${String((credit as any).refundReason)}` : ''}.</p>}
                {status === 'refunding' && <p className="text-[12px] text-muted-foreground">Going back to their card. If the card’s bank is slow to answer, the app finishes it on its own.</p>}
                {status === 'available' && isOwnerOrAdmin && (credit as any).source === 'released_time' && (cashing === credit.id ? (
                  <div className="space-y-2 pt-1">
                    <Input value={cashWhy} onChange={(e) => setCashWhy(e.target.value.slice(0, 300))} placeholder="Reason, for your records" aria-label="Reason for the refund" className="h-11" />
                    <div className="flex gap-2">
                      <Button type="button" className="h-11 shadow-none" disabled={cashBusy || !cashWhy.trim()} onClick={() => refundToCard(credit)}>{cashBusy ? 'Sending…' : `Refund $${credit.amount.toFixed(2)} to their card`}</Button>
                      <Button type="button" variant="ghost" className="h-11 shadow-none" disabled={cashBusy} onClick={() => { setCashing(null); setCashWhy(''); }}>Cancel</Button>
                    </div>
                    <p className="text-[12px] text-muted-foreground">It goes back to the card they paid for that time with, and the credit comes off their account.</p>
                  </div>
                ) : <button type="button" className="inline-flex min-h-11 items-center text-[13px] underline underline-offset-2 text-muted-foreground" onClick={() => { setCashing(credit.id); setCashWhy(''); }}>Refund it to their card instead</button>)}
                {status === 'voided' && <p className="text-[12px] text-muted-foreground">Taken back{(credit as any).voidedAt ? ` on ${format(safeDate((credit as any).voidedAt), 'MMM d')}` : ''}{takenBackWords(credit) ? `: ${takenBackWords(credit)}` : ''}. It wasn’t used, so nothing is owed.</p>}

                {status === 'available' && credit.expiresAt && (
                  <p className={cn(
                    'text-[8px] font-bold uppercase tracking-widest flex items-center gap-1',
                    expiringSoon ? 'text-amber-600' : 'text-muted-foreground opacity-50',
                  )}>
                    <Clock className="w-2.5 h-2.5" />
                    {formatCreditExpiry(credit.expiresAt)}
                  </p>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
};

