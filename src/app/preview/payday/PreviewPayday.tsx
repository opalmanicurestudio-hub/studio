'use client';
// The sample for the steady pay preview (page.tsx): Rae, on her own, booth rent $250 every Friday, $1,640 in this week,
// home $4,000 a month, 25% set aside. The real Payday screen (components/money/PaydayScreen) with the same split the Payday
// tab works out (lib/floor-week steadySplit). ?short=1 shows a slow week.
import * as React from 'react';
import { PaydayScreen } from '@/components/money/PaydayScreen';
import { steadySplit, steadyPay } from '@/lib/floor-week';

const base: any = { business: null, home: { categories: [{ name: 'Housing', bills: [{ id: 'm', title: 'Mortgage', amount: 4000 }] }] }, schedule: null, taxShare: 0.25, runningMonthly: 0, wearMonthly: 0, bookedShare: null, useBooked: false, cameInMonthly: null, bookedHoursMonthly: null };
const sp = steadyPay(base, '2026-12-05', '2026-12-11')!;

export function PreviewPayday() {
  const [short, setShort] = React.useState(false); const [on, setOn] = React.useState(true); const [amt, setAmt] = React.useState(1298);
  React.useEffect(() => { const q = new URLSearchParams(window.location.search); if (q.get('short') === '1') { setShort(true); setAmt(1000); } }, []);
  const s = steadySplit(amt, sp);
  const parts = on ? [{ key: 'tax' as const, pct: 25, amount: s.tax }, { key: 'owner' as const, pct: 0, amount: s.pay }, { key: 'opex' as const, pct: 0, amount: s.cushion }]
    : [{ key: 'profit' as const, pct: 5, amount: amt * 0.05 }, { key: 'owner' as const, pct: 50, amount: amt * 0.5 }, { key: 'tax' as const, pct: 25, amount: amt * 0.25 }, { key: 'opex' as const, pct: 20, amount: amt * 0.2 }];
  const noop = () => {};
  return (
    <div className="min-h-screen bg-[#f5f5f7] p-4 text-[#16171a] md:p-8">
      <div className="mx-auto max-w-2xl">
        <PaydayScreen from={new Date(2026, 11, 5)} to={new Date(2026, 11, 11)} payday={new Date(2026, 11, 11)} cadenceWords="every week" settingsHref="#"
          onEarlier={noop} onLater={noop} custom={false} onPickDates={noop} onFirstDay={noop} onLastDay={noop}
          cameIn={short ? 1342 : 1640} team={[]} teamTotal={0} employerTaxes={0} bills={[{ id: 'r', name: 'Booth rent', amount: 250, due: new Date(2026, 11, 11) }, { id: 's', name: 'Supplies and booking app', amount: 92, due: new Date(2026, 11, 9) }]}
          tax={{ hasState: true, stateName: 'Texas', employerPct: 0, regionLabel: 'State', state: 'TX', states: [{ code: 'TX', label: 'Texas, no income tax' }], onState: noop, canPickState: true, country: 'US', countries: [{ code: 'US', name: 'United States', enabled: true }], onCountry: noop }}
          gusto={{ connected: false }} onConnectGusto={noop} onSendToGusto={noop} sendingToGusto={false} autoDraft={false} onAutoDraft={noop} draft={null} onOpenDraft={noop}
          setAside={amt} onSetAside={setAmt} parts={parts} steady={{ on, onChange: setOn, weekly: sp.weekly, pay: sp.pay, taxPct: sp.taxPct, seasons: [] }}
          onRecord={noop} recording={false} recordedOn={null} statementFor={null} onStatement={noop} statement={() => null} />
      </div>
    </div>
  );
}
