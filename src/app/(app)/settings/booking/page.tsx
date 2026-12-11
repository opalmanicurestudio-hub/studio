'use client';

// ─── /settings/booking ────────────────────────────────────────────────────────
// The face of two engines that already ran headless: resolveBookingPlan (what
// happens when someone books) and resolveDepositOutcome (what happens to their
// money when the visit falls apart). Both were fully policy-driven in code and
// editable only in the database until now.
//
// Every control names its consequence in plain language, because a booking
// rule the owner cannot predict is a rule they will not trust — and an owner
// who does not trust the rule turns the whole feature off.

import { SettingsPage, Section, Row, Toggle, More } from '@/components/settings/settings-ui';
import { doc, updateDoc, type Firestore } from 'firebase/firestore';
import {
  ArrowLeft, CalendarCheck, CreditCard, Loader, ShieldCheck, Sparkles, Timer, UserCheck,
} from 'lucide-react';
import Link from 'next/link';
import React, { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useTenant } from '@/context/TenantContext';
import { useFirebase } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { AppointmentAuthoritySettings } from '@/components/settings/AppointmentAuthoritySettings';
import { BlockPolicySettings } from '@/components/settings/BlockPolicySettings';
import { RulesByKind } from '@/components/settings/RulesByKind';
import { NoDepositList } from '@/components/settings/NoDepositList';
import {
  DEFAULT_BOOKING_MODE, resolveBookingMode, resolveDepositPolicy, resolveRebookDeposit, resolveGuardian,
  type BookingMode, type RebookDepositMode,
} from '@/lib/deposit-policy';
import { cn } from '@/lib/utils';

/* Each mode is described the way an owner decides between them: what the
 * CLIENT experiences, what YOU have to do, and when money moves. The old
 * copy described the mechanism; an owner choosing a setting needs the
 * consequence, and needs it before they tap rather than after. */
const MODES: {
  id: BookingMode; label: string; icon: any;
  clientSees: string; youDo: string; money: string; goodFor: string; watchOut?: string;
}[] = [
  {
    id: 'instant', label: 'They just book', icon: Sparkles,
    clientSees: 'They pick a time and it is theirs. Done in one tap.',
    youDo: 'Nothing. It appears on your calendar.',
    money: 'If the service has a deposit, they pay it now. If not, nothing is taken.',
    goodFor: 'Regulars, repeat services, anything you are happy to have booked without looking.',
  },
  {
    id: 'deposit_required', label: 'They pay to hold it', icon: CreditCard,
    clientSees: 'They’re told how long their time is held: your Hold time, 10 minutes unless you change it. It becomes a real booking once they pay.',
    youDo: 'Nothing. If they never pay, the time goes back on sale by itself.',
    money: 'The deposit is taken straight away. It comes off their total on the day.',
    goodFor: 'Long or expensive services where an empty chair really hurts.',
    watchOut: 'Services with no deposit set just confirm normally — this only bites where a deposit exists.',
  },
  {
    id: 'card_on_file', label: 'They leave a card', icon: ShieldCheck,
    clientSees: 'Booked immediately. They enter a card and are told plainly that nothing is charged today.',
    youDo: 'Nothing.',
    money: 'Nothing now. The card is only used if they no-show or cancel late — and only for the fee you set.',
    goodFor: 'When you want no friction at booking but you are tired of no-shows costing you.',
  },
  {
    id: 'approval', label: 'You say yes or no first', icon: UserCheck,
    clientSees: '"Request sent — this is not booked yet." They are told they will hear back.',
    youDo: 'You get a text and email straight away, and a Requests list with Accept and Decline.',
    money: 'Nothing at request time. If you accept and they have a card on file, the deposit charges itself.',
    goodFor: 'Consultations, new clients, big work you want to see a photo of first.',
    watchOut: 'Someone is holding their day open until you answer. Set an expiry below so your silence never costs them.',
  },
];


export default function BookingSettingsPage() {
  const { firestore } = useFirebase();
  const { selectedTenant, role: myRole } = useTenant();
  const tenantId = selectedTenant?.id || '';
  const { toast } = useToast();

  const bm = useMemo(() => resolveBookingMode(selectedTenant), [selectedTenant]);
  const dp = useMemo(() => resolveDepositPolicy(selectedTenant), [selectedTenant]);
  const rb = useMemo(() => resolveRebookDeposit(selectedTenant), [selectedTenant]);
  const [rbPct, setRbPct] = useState<string>('');
  const gp = useMemo(() => resolveGuardian(selectedTenant), [selectedTenant]);
  const [gDraft, setGDraft] = useState<Record<string, string>>({});
  const staffRole = String(myRole || 'staff').toLowerCase();   // the signed-in person's role (never assumed to be the owner)
  const isMgr = ['owner', 'admin', 'manager'].includes(staffRole);
  const depositsLive = (selectedTenant as any)?.depositsLive === true;

  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const initial: Record<string, string> = {
    holdMinutes: String(bm.holdMinutes),
    approvalExpiryHours: String(bm.approvalExpiryHours),
    autoApproveAfterVisits: String(bm.autoApproveAfterVisits),
    refundWindowHours: String(dp.refundWindowHours),
    rolloverExpiryDays: dp.rolloverExpiryDays === null ? '0' : String(dp.rolloverExpiryDays),
  };
  const val = (k: string) => (draft[k] !== undefined ? draft[k] : initial[k]);

  const save = async (key: string, field: string, value: any, label: string) => {
    if (!firestore || !tenantId || !isMgr || busy) return;
    setBusy(key);
    try {
      await updateDoc(doc(firestore as Firestore, 'tenants', tenantId), { [field]: value });
      toast({ title: `${label} saved` });
    } catch (e: any) {
      toast({ variant: 'destructive', title: `Could not save ${label.toLowerCase()}`, description: e?.message });
    } finally { setBusy(null); }
  };

  // Who's asked for a card (RX-01 S3a): kept with the older on/off switch, which still means everyone.
  const saveCardFor = async (v: 'everyone' | 'new' | 'off') => {
    if (!firestore || !tenantId || !isMgr || busy) return;
    setBusy('card');
    try { await updateDoc(doc(firestore as Firestore, 'tenants', tenantId), { 'bookingMode.cardFor': v, 'bookingMode.requireCardOnFile': v === 'everyone' }); toast({ title: 'Card on file saved' }); }
    catch (e: any) { toast({ variant: 'destructive', title: 'Could not save card on file', description: e?.message }); }
    finally { setBusy(null); }
  };

  const NumRow = ({ k, field, unit, label, note, zeroMeans, transform }: {
    k: string; field: string; unit: string; label: string; note: string; zeroMeans: string;
    transform?: (n: number) => any;
  }) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-black">{label}</p>
        <span className="flex items-center gap-1.5">
          <input inputMode="numeric" aria-label={label} value={val(k)} disabled={!isMgr}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, [k]: e.target.value.replace(/[^0-9]/g, '') }))}
            className="h-9 w-20 rounded-xl border-2 bg-card px-2 text-center font-mono text-sm font-bold outline-none focus:border-foreground/60 disabled:opacity-50" />
          <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">{unit}</span>
          <Button size="sm" variant="outline" disabled={!isMgr || busy === k || val(k) === initial[k]}
            onClick={() => void save(k, field, transform ? transform(Number(val(k)) || 0) : Math.max(0, Number(val(k)) || 0), label)}
            className="h-9 rounded-xl border-2 px-2.5 font-black uppercase text-[8px] tracking-widest">
            {busy === k ? <Loader className="h-3 w-3 animate-spin" /> : 'Set'}
          </Button>
        </span>
      </div>
      <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
        {note} <span className="text-muted-foreground/70">0 = {zeroMeans}.</span>
      </p>
    </div>
  );


  return (
    <SettingsPage title="How bookings come in" help={`What happens when someone books online.${isMgr ? '' : ' (View only.)'}`}>
      <div className="space-y-6">
        <Card id="rules" className="scroll-mt-20 border-2 rounded-[2rem] bg-card">
          <CardContent className="p-5 space-y-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">How online bookings arrive</p>
            {MODES.map((m) => {
              const active = bm.mode === m.id;
              const Icon = m.icon;
              return (
                <button key={m.id} type="button" disabled={!isMgr || busy === 'mode'}
                  onClick={() => void save('mode', 'bookingMode.mode', m.id, 'Booking mode')}
                  className={cn('w-full rounded-2xl border-2 p-3.5 text-left transition-all disabled:opacity-60',
                    active ? 'border-foreground bg-foreground/[0.04]' : 'bg-card hover:border-primary/40')}>
                  <span className="flex items-start gap-3">
                    <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', active ? 'text-foreground' : 'text-muted-foreground')} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="text-sm font-black">{m.label}</span>
                        {active && <span className="rounded-full bg-foreground px-2 py-0.5 text-[8px] font-black uppercase tracking-widest text-background">On</span>}
                      </span>
                      <span className="mt-0.5 block text-[11px] font-bold leading-relaxed text-muted-foreground">
                        Good for {m.goodFor}
                      </span>

                      {active && (
                        <span className="mt-2.5 block space-y-1.5 rounded-2xl bg-background/60 p-3">
                          {([
                            ['They see', m.clientSees],
                            ['You do', m.youDo],
                            ['Money', m.money],
                          ] as [string, string][]).map(([k, v]) => (
                            <span key={k} className="block text-[11px] font-bold leading-relaxed">
                              <span className="mr-1.5 inline-block min-w-[52px] text-[9px] font-black uppercase tracking-widest text-muted-foreground">{k}</span>
                              {v}
                            </span>
                          ))}
                          {m.watchOut && (
                            <span className="block pt-1 text-[11px] font-bold leading-relaxed text-amber-700">
                              <span className="mr-1.5 inline-block min-w-[52px] text-[9px] font-black uppercase tracking-widest">Note</span>
                              {m.watchOut}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
            {bm.mode !== 'card_on_file' && (
              <div className="space-y-2.5 rounded-2xl border p-3.5" style={{ borderColor: 'var(--line, #ececee)' }}>
                <div className="min-w-0">
                  <p id="card-for-label" className="text-[15px] font-semibold">A card on file, for incidentals</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
                    Asked for whatever you picked above, even when a deposit is paid. Nothing is charged when they book; it’s only used for what your
                    policies name, like a no-show or a late cancellation. A service can ask for one even when this is off.
                  </p>
                </div>
                <div role="radiogroup" aria-labelledby="card-for-label" className="flex flex-wrap gap-2">
                  {([['everyone', 'Everyone'], ['new', 'New clients only'], ['off', 'Off']] as const).map(([k, l]) => (
                    <button key={k} type="button" role="radio" aria-checked={bm.cardFor === k} disabled={!isMgr || busy === 'card'}
                      onClick={() => void saveCardFor(k)} className="min-h-[44px] rounded-full px-4 text-[14px] font-medium disabled:opacity-40"
                      style={bm.cardFor === k ? { background: 'var(--ink, #16171a)', color: 'var(--paper, #fff)' } : { background: 'var(--soft, #f5f5f7)', color: 'var(--ink, #16171a)' }}>{l}</button>))}
                </div>
                {bm.cardFor === 'new' && <p className="text-[13px] text-muted-foreground">Someone who’s been in before isn’t asked; a client the booking can’t place yet is asked, as anyone new is.</p>}
              </div>
            )}

            <label className={cn('flex items-center justify-between gap-3 rounded-xl border-2 px-3 py-2.5', depositsLive ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-300 bg-amber-50')}>
              <span className="text-sm"><b>{depositsLive ? 'Collecting deposits' : 'Deposits are switched off'}</b>
                <span className="block text-xs text-muted-foreground">{depositsLive ? 'Services with a deposit ask for it when clients book.' : 'No deposit is collected anywhere, whatever each service says — turn on when you’re ready.'}</span></span>
              <input type="checkbox" className="h-5 w-5" checked={depositsLive} disabled={!isMgr || busy === 'depositsLive'} onChange={(e) => save('depositsLive', 'depositsLive', e.target.checked, 'Deposits')} aria-label="Collect deposits" />
            </label>
            <p className="text-[10px] font-bold leading-relaxed text-muted-foreground">
              Individual services can override this, and a client marked trusted always books instantly — except when their own no-show history says otherwise.
            </p>
          </CardContent>
        </Card>

        <RulesByKind tenant={selectedTenant} firestore={(firestore as Firestore) || null} isMgr={isMgr}
          onSaved={(ok, what) => toast(ok ? { title: 'Saved', description: what } : { variant: 'destructive', title: 'That didn’t save', description: `${what}. Check your connection and try again.` })} />

        <NoDepositList tenant={selectedTenant} firestore={(firestore as Firestore) || null} isMgr={isMgr}
          onSaved={(ok, what, error) => toast(ok ? { title: 'Saved', description: what } : { variant: 'destructive', title: 'That didn’t save', description: error || `${what}. Check your connection and try again.` })} />

        <Section title="Booking rules" help="How online booking fills your day.">
          <Row label="Ask for a deposit from clients who often cancel or don’t show" help="On by default. Even on services that don’t usually take one." inline><Toggle checked={(selectedTenant as any)?.guardianProtocolEnabled !== false} disabled={!isMgr || busy === 'guardianProtocolEnabled'} onChange={(v) => void save('guardianProtocolEnabled', 'guardianProtocolEnabled', v, 'Ask for a deposit from clients who often cancel or don’t show')} label="Ask for a deposit from clients who often cancel or don’t show" /></Row>
          <Row label="Start an empty day at opening time" help="The first booking of a day with nothing booked starts when you open." inline><Toggle checked={!!(selectedTenant as any)?.morningAnchorEnabled} disabled={!isMgr || busy === 'morningAnchorEnabled'} onChange={(v) => void save('morningAnchorEnabled', 'morningAnchorEnabled', v, 'Start an empty day at opening time')} label="Start an empty day at opening time" /></Row>
          <Row label="Book appointments back to back" help="Clients can only pick times right next to existing bookings, so there are no gaps." inline><Toggle checked={!!(selectedTenant as any)?.tightSchedulingEnabled} disabled={!isMgr || busy === 'tightSchedulingEnabled'} onChange={(v) => void save('tightSchedulingEnabled', 'tightSchedulingEnabled', v, 'Book appointments back to back')} label="Book appointments back to back" /></Row>
          <Row label="Fill late cancellations quickly" help="A slot freed within 48 hours is open to everyone, even past your usual rules." inline><Toggle checked={!!(selectedTenant as any)?.flashYieldEnabled} disabled={!isMgr || busy === 'flashYieldEnabled'} onChange={(v) => void save('flashYieldEnabled', 'flashYieldEnabled', v, 'Fill late cancellations quickly')} label="Fill late cancellations quickly" /></Row>
        </Section>


        <More help="No-show limits, rebooking at the counter, who can move appointments, blocked time, and when plans change.">

        <Card className="border-2 rounded-[2rem] bg-card">
          <CardContent className="p-5 space-y-4">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Guardian — clients who let you down</p>
              <p className="mt-1 text-[10px] font-bold leading-relaxed text-muted-foreground">
                When someone's own record of no-shows and cancellations passes your limit, a deposit is held even on services that normally ask for none — and no other setting can waive it.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="min-w-[7.5rem] text-[9px] font-black uppercase tracking-widest text-muted-foreground">Strikes allowed</span>
              <input inputMode="numeric" aria-label="Strikes allowed before Guardian holds a deposit"
                value={gDraft.riskThreshold !== undefined ? gDraft.riskThreshold : String(gp.riskThreshold)}
                onChange={(e) => setGDraft((d) => ({ ...d, riskThreshold: e.target.value.replace(/[^0-9]/g, '') }))}
                disabled={!isMgr}
                className="h-8 w-16 rounded-lg border-2 bg-card px-2 text-center font-mono text-sm font-bold outline-none focus:border-foreground/60" />
              <Button size="sm" variant="outline" disabled={!isMgr || busy === 'guardian-thr'}
                onClick={() => {
                  const n = Number(gDraft.riskThreshold ?? String(gp.riskThreshold));
                  void save('guardian-thr', 'guardianPolicy',
                    { ...gp, riskThreshold: Number.isFinite(n) && n >= 0 && n <= 20 ? n : gp.riskThreshold },
                    'Guardian');
                }}
                className="h-8 rounded-lg border-2 px-2.5 font-black uppercase text-[8px] tracking-widest">Set</Button>
            </div>
            <p className="text-[10px] font-bold leading-relaxed text-muted-foreground">
              No-shows and cancellations counted together. At {gp.riskThreshold}, someone is protected against on their {gp.riskThreshold + 1}
              {gp.riskThreshold + 1 === 1 ? 'st' : gp.riskThreshold + 1 === 2 ? 'nd' : gp.riskThreshold + 1 === 3 ? 'rd' : 'th'}. Zero means the very first one counts.
            </p>

            <div className="flex items-center gap-2">
              <span className="min-w-[7.5rem] text-[9px] font-black uppercase tracking-widest text-muted-foreground">Percent held</span>
              <input inputMode="numeric" aria-label="Percent of the price Guardian holds"
                value={gDraft.percent !== undefined ? gDraft.percent : String(gp.percent)}
                onChange={(e) => setGDraft((d) => ({ ...d, percent: e.target.value.replace(/[^0-9]/g, '') }))}
                disabled={!isMgr}
                className="h-8 w-16 rounded-lg border-2 bg-card px-2 text-center font-mono text-sm font-bold outline-none focus:border-foreground/60" />
              <Button size="sm" variant="outline" disabled={!isMgr || busy === 'guardian-pct'}
                onClick={() => {
                  const n = Number(gDraft.percent ?? String(gp.percent));
                  void save('guardian-pct', 'guardianPolicy',
                    { ...gp, percent: n > 0 && n <= 100 ? n : gp.percent },
                    'Guardian');
                }}
                className="h-8 rounded-lg border-2 px-2.5 font-black uppercase text-[8px] tracking-widest">Set</Button>
              <span className="text-[10px] font-bold text-muted-foreground">of the service price.</span>
            </div>
          </CardContent>
        </Card>

        <Card className="border-2 rounded-[2rem] bg-card">
          <CardContent className="p-5 space-y-4">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Rebooking at the counter</p>
              <p className="mt-1 text-[10px] font-bold leading-relaxed text-muted-foreground">
                When you rebook someone who has just been in, taking the deposit there and then is easy — or you may want no friction at all for a regular.
              </p>
            </div>

            <div className="grid gap-1.5">
              {([
                ['same', 'Treat it like any booking', "Whatever the service normally asks for. Nothing changes."],
                ['always', 'Always take a deposit', 'Even for services that ask for none — a percentage of the price.'],
                ['never', 'Never take one', 'No deposit on a counter rebook.'],
              ] as [RebookDepositMode, string, string][]).map(([mode, label, note]) => (
                <button key={mode} type="button" disabled={!isMgr || busy === 'rebook'}
                  aria-pressed={rb.mode === mode}
                  onClick={() => void save('rebook', 'rebookDeposit', { ...rb, mode }, 'Rebooking deposits')}
                  className={cn('rounded-2xl border-2 px-3 py-2.5 text-left transition-colors disabled:opacity-40',
                    rb.mode === mode ? 'border-foreground bg-foreground text-background' : 'bg-card hover:border-primary/40')}>
                  <span className="block text-[11px] font-black uppercase tracking-widest">{label}</span>
                  <span className={cn('block text-[10px] font-bold', rb.mode === mode ? 'opacity-70' : 'text-muted-foreground')}>{note}</span>
                </button>
              ))}
            </div>

            {rb.mode === 'always' && (
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Percent of price</span>
                <input inputMode="numeric" aria-label="Percent of the price to take on a rebook"
                  value={rbPct !== '' ? rbPct : String(rb.fallbackPercent)}
                  onChange={(e) => setRbPct(e.target.value.replace(/[^0-9]/g, ''))}
                  disabled={!isMgr}
                  className="h-8 w-16 rounded-lg border-2 bg-card px-2 text-center font-mono text-sm font-bold outline-none focus:border-foreground/60" />
                <Button size="sm" variant="outline" disabled={!isMgr || busy === 'rebook-pct'}
                  onClick={() => {
                    const n = Number(rbPct !== '' ? rbPct : rb.fallbackPercent);
                    void save('rebook-pct', 'rebookDeposit',
                      { ...rb, fallbackPercent: n > 0 && n <= 100 ? n : rb.fallbackPercent },
                      'Rebooking deposits');
                  }}
                  className="h-8 rounded-lg border-2 px-2.5 font-black uppercase text-[8px] tracking-widest">
                  Set
                </Button>
                <span className="text-[10px] font-bold text-muted-foreground">
                  Only when the service asks for nothing itself.
                </span>
              </div>
            )}

            {rb.mode === 'never' && (
              <p className="rounded-xl border-2 border-amber-300 bg-amber-50 px-3 py-2 text-[10px] font-bold leading-relaxed text-amber-800">
                Guardian still overrides this. A client whose own no-show history has triggered the shield is asked for a deposit anyway — otherwise the protection would quietly disappear for the people it exists for.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-2 rounded-[2rem] bg-card">
          <CardContent className="p-5 space-y-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">What happens when</p>
            <p className="text-xs text-muted-foreground">All your policies — cancellations, no-shows, rescheduling, late arrivals and what clients are told — are together in <a href="/settings/policies" className="underline">Booking policies</a>.</p>
            <div className="space-y-2 border-t pt-4">
              <p className="text-sm font-bold">You book someone’s next visit at the desk</p>
              <p className="text-xs text-muted-foreground">If the service needs a deposit, this is what the desk offers first. Staff can pick another option when it suits — it never becomes a request.</p>
              <div className="grid gap-2 sm:grid-cols-2">{([
                ['bill', 'Add it to today’s bill', 'Held until the end of today; confirmed when they pay.'],
                ['card', 'Charge their saved card', 'Confirmed straight away when a card is on file.'],
                ['link', 'Send them a pay link', `Held for your ${Number((selectedTenant as any)?.bookingMode?.paymentGraceHours || 0) || 'grace'}-hour window, then released.`],
                ['regulars', 'No deposit for members & regulars', 'Others: added to today’s bill.'],
              ] as [string, string, string][]).map(([v, l, n]) => { const on = ((selectedTenant as any)?.deskDepositDefault || 'bill') === v; return (
                <button key={v} type="button" disabled={!isMgr || busy === 'deskDepositDefault'} onClick={() => save('deskDepositDefault', 'deskDepositDefault', v, 'Desk deposits')}
                  className={`rounded-2xl border p-3 text-left transition disabled:opacity-60 ${on ? 'border-primary bg-primary/10 ring-2 ring-primary' : 'hover:bg-muted/30'}`} aria-pressed={on}>
                  <p className="text-sm font-bold">{l}</p><p className="text-xs text-muted-foreground">{n}</p></button>); })}</div>
            </div>
            {bm.mode === 'approval' && (
              <>
                <NumRow k="approvalExpiryHours" field="bookingMode.approvalExpiryHours" unit="hours" label="You do not answer a request"
                  note="After this long it declines itself, the time goes back on sale, and the client is told rather than left waiting."
                  zeroMeans="it waits forever, and so do they" />
                <NumRow k="autoApproveAfterVisits" field="bookingMode.autoApproveAfterVisits" unit="visits" label="A proven regular requests a time"
                  note="Once someone has this many completed visits and a clean record, their requests skip you entirely and just book."
                  zeroMeans="everyone waits for you, every time" />
              </>
            )}
            {bm.mode !== 'approval' && (
              <p className="rounded-xl border-2 border-dashed px-3 py-2 text-[10px] font-bold leading-relaxed text-muted-foreground">
                Request expiry and auto-accepting regulars only apply when you are approving each booking. Switch to
                &ldquo;You say yes or no first&rdquo; above and they appear here.
              </p>
            )}
          </CardContent>
        </Card>

        <AppointmentAuthoritySettings
          policy={(selectedTenant as any)?.appointmentAuthority || null}
          canEdit={isMgr}
          busy={busy}
          onSave={save}
        />

        <BlockPolicySettings
          policy={(selectedTenant as any)?.blockPolicy || null}
          canEdit={isMgr}
          busy={busy}
          onSave={save}
        />

        <Card className="border-2 rounded-[2rem] bg-card">
          <CardContent className="p-5 space-y-2">
            <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
              <Timer className="h-3 w-3" /> When plans change
            </p>
            <p className="text-[11px] font-bold leading-relaxed text-muted-foreground">
              What happens to a deposit on an early cancel, a late cancel, a no-show, or a cancellation of your own —
              plus the notice window and how long rolled-over credit lasts — is set in Studio Settings, alongside your
              cancellation fee.
            </p>
            <Button asChild variant="outline"
              className="h-10 rounded-2xl border-2 font-black uppercase text-[9px] tracking-widest">
              <Link href="/settings">Open Studio Settings</Link>
            </Button>
          </CardContent>
        </Card>

        <p className="px-2 text-[10px] font-bold leading-relaxed text-muted-foreground">
          Deposit amounts themselves live on each service — flat, percentage, your product cost, or the full price. This page decides
          when they are asked for and what happens to them afterwards.
        </p>
        </More>
      </div>
    </SettingsPage>
  );
}
