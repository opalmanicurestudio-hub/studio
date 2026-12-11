'use client';
// src/components/settings/RulesByKind.tsx — WHAT IT TAKES TO CONFIRM, BY KIND OF CLIENT (RX-01 S3c, Settings › Booking).
// One table of the business's rules as new clients, returning clients and extra caution meet them (lib/booking-rules),
// worked out from the settings that decide each one, so it always says what a booking will really do. Two choices live
// here: whether returning clients pay the deposit, and whether extra caution pays the whole price. The rest say where
// they're changed. The same rules for online, the desk, the planner, the staff app and the phone assistant. The fourth
// column is your no-deposit list (RX-02 R1, settings/NoDepositList), kept just below.
import * as React from 'react';
import { doc, updateDoc, type Firestore } from 'firebase/firestore';
import { KINDS, bookingRulesOf, rulesByKind } from '@/lib/booking-rules';
import { resolveBookingMode, resolveGuardian } from '@/lib/deposit-policy';
import { unpaidFeeRuleOf } from '@/lib/booking-policies';
import { Section } from '@/components/settings/settings-ui';

const MUTED = { color: 'var(--muted, #6d7075)' } as React.CSSProperties;
const LINE = 'var(--line, #ececee)';

function Choice<T extends string>({ label, value, options, onPick, disabled }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([k, l]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} disabled={disabled} onClick={() => onPick(k)}
          className="min-h-[44px] rounded-full px-4 text-[14px] font-medium disabled:opacity-40"
          style={value === k ? { background: 'var(--ink, #16171a)', color: 'var(--paper, #fff)' } : { background: 'var(--soft, #f5f5f7)', color: 'var(--ink, #16171a)' }}>{l}</button>))}
    </div>);
}

export function RulesByKind({ tenant, firestore, isMgr, onSaved }: { tenant: any; firestore: Firestore | null; isMgr: boolean; onSaved?: (ok: boolean, what: string) => void }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const bm = resolveBookingMode(tenant); const gp = resolveGuardian(tenant); const rules = bookingRulesOf(tenant);
  const depositsLive = tenant?.depositsLive === true; const guardianOn = tenant?.guardianProtocolEnabled !== false;
  const rows = rulesByKind({ mode: bm.mode, cardFor: bm.cardFor, depositsLive, guardianOn, guardianPercent: gp.percent,
    remotePayInFull: tenant?.bookingPolicies?.remotePayInFull !== false, holdMinutes: bm.holdMinutes, unpaidFeeRule: unpaidFeeRuleOf(tenant), rules,
    autoApproveAfter: bm.autoApproveAfterVisits, groupsOnline: tenant?.groupBooking?.enabled === true });
  const save = async (field: string, value: any, what: string) => {
    if (!firestore || !tenant?.id || !isMgr || busy) return;
    setBusy(field);
    try { await updateDoc(doc(firestore, 'tenants', String(tenant.id)), { [field]: value }); onSaved?.(true, what); }
    catch { onSaved?.(false, what); }
    finally { setBusy(null); }
  };
  return (
    <Section id="by-kind" title="What it takes to confirm, by kind of client"
      help="Your rules as each kind of client meets them, wherever they book. A service can always ask for more.">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] border-collapse text-left">
          <caption className="sr-only">What each kind of client needs to confirm a booking</caption>
          <thead><tr>
            <th scope="col" className="px-5 py-3 text-[13px] font-semibold" style={MUTED}><span className="sr-only">Rule</span></th>
            {KINDS.map(([k, l]) => <th key={k} scope="col" className="px-3 py-3 text-[13px] font-semibold" style={MUTED}>{l}</th>)}
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} style={{ borderTop: `1px solid ${LINE}` }}>
                <th scope="row" className="px-5 py-3 text-[14.5px] font-medium">{r.label}</th>
                {KINDS.map(([k]) => <td key={k} className="px-3 py-3 text-[14px]">{r.values[k]}</td>)}
              </tr>))}
          </tbody>
        </table>
      </div>
      <div className="space-y-2.5 px-5 py-4" style={{ borderTop: `1px solid ${LINE}` }}>
        <p className="text-[15px] font-medium">A returning client’s deposit</p>
        <p className="text-[13.5px] leading-snug" style={MUTED}>Someone who’s been in before. Online, that’s known from the phone number or email they give. A client whose history asks for caution, a video or phone visit, a service paid in full when booked, and a service set to “They pay to hold it” still take theirs.</p>
        <Choice label="A returning client’s deposit" value={rules.returningDeposit} disabled={!isMgr || !!busy || !depositsLive}
          options={[['same', 'The same as new clients'], ['none', 'No deposit']]} onPick={(v) => void save('bookingRules.returningDeposit', v, 'A returning client’s deposit')} />
      </div>
      <div className="space-y-2.5 px-5 py-4" style={{ borderTop: `1px solid ${LINE}` }}>
        <p className="text-[15px] font-medium">What extra caution pays</p>
        <p className="text-[13.5px] leading-snug" style={MUTED}>
          {`Extra caution is a client with more than ${gp.riskThreshold} no-shows and cancellations, or one a manager added. `}
          {guardianOn ? 'They can pay a deposit, as now, or the whole price when they book.' : 'Turn on the deposit for clients who often cancel or don’t show, below, to choose.'}
        </p>
        <Choice label="What extra caution pays" value={rules.cautionPaysInFull ? 'full' : 'deposit'} disabled={!isMgr || !!busy || !depositsLive || !guardianOn}
          options={[['deposit', 'A deposit'], ['full', 'The whole price']]} onPick={(v) => void save('bookingRules.cautionPaysInFull', v === 'full', 'What extra caution pays')} />
      </div>
      <p className="px-5 pb-4 text-[13px] leading-snug" style={MUTED}>
        {depositsLive ? 'The card and Guardian’s percent are set on this page; the hold time, paid in full, policies and an unpaid fee in Booking policies; questions and forms in Forms.'
          : 'Online payments are off, so no deposit is taken from anyone. Turn them on above to choose these.'}
      </p>
    </Section>);
}
