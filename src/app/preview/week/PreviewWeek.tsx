'use client';
// The sample for the week's one number preview (page.tsx): Rae, booth rent $250 every Friday, supplies and other costs
// $400 a month, home $4,000, 25% set aside, on Wednesday, December 9. The same sums as the planner (lib/floor-week,
// lib/week-numbers) and the planner's own header and This week sheet.
import * as React from 'react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { SettingsStyle } from '@/components/settings/settings-style';
import { PhoneHeader } from '@/components/planner/PhonePlanner';
import { PlannerHeader } from '@/components/planner/PlannerHeader';
import { WeekToCover, type CoverView } from '@/components/planner/WeekToCover';
import { ThisWeekSheet } from '@/components/planner/ThisWeekSheet';
import { weekCover } from '@/lib/floor-week';
import { dayTotals, weekNumbers } from '@/lib/week-numbers';

const day = (on: boolean) => ({ enabled: on, start: '9:00 AM', end: '5:00 PM' });
const schedule = { week: { sunday: day(false), monday: day(false), tuesday: day(true), wednesday: day(true), thursday: day(true), friday: day(true), saturday: day(false) }, timeOff: { vacationDays: 10, holidays: 0 } };
const business = { categories: [{ name: 'Rent & Facility', bills: [{ id: 'rent', title: 'Booth rent', amount: 250, cadence: 'weekly', dueDay: 5 }] }, { name: 'Supplies & Inventory', bills: [{ id: 'sup', title: 'Supplies', amount: 300 }] }, { name: 'Systems & Admin', bills: [{ id: 'ins', title: 'Insurance and booking app', amount: 100 }] }] };
const home = { categories: [{ name: 'Housing', bills: [{ id: 'm', title: 'Mortgage', amount: 1850 }] }, { name: 'Utilities', bills: [{ id: 'u', title: 'Utilities and phone', amount: 790 }] }, { name: 'Food & Essentials', bills: [{ id: 'g', title: 'Groceries', amount: 700, kind: 'budget' }, { id: 'e', title: 'Eating out, gas and fun', amount: 660, kind: 'budget' }] }] };
const base: any = { business, home, schedule, taxShare: 0.25, runningMonthly: 0, wearMonthly: 0, bookedShare: null, useBooked: false, cameInMonthly: null, bookedHoursMonthly: null };
const WS = new Date(2026, 11, 6); const NOW = new Date(2026, 11, 9, 9, 30);
const at = (d: number, h: number, m = 0) => new Date(2026, 11, 6 + d, h, m).toISOString();
const staff = [{ id: 'rae', name: 'Rae Morgan', role: 'owner', schedule: { week: schedule.week } }];
const v = (id: string, d: number, h: number, m: number, mins: number, price: number, status = 'booked', name = 'Gel manicure') => ({ id, staffId: 'rae', clientName: 'Client', serviceName: name, startTime: at(d, h, m), endTime: new Date(Date.parse(at(d, h, m)) + mins * 6e4).toISOString(), duration: mins, price, status });
const appointments = [v('t1', 2, 10, 0, 60, 65, 'completed'), v('t2', 2, 12, 0, 90, 120, 'completed', 'Builder gel set'), v('t3', 2, 14, 30, 75, 95, 'completed', 'Pedicure'), v('t4', 2, 16, 0, 60, 140, 'completed', 'Gel manicure and art'),
  v('w1', 3, 10, 0, 60, 65), v('w2', 3, 12, 0, 90, 120, 'booked', 'Builder gel set'), v('w3', 3, 14, 0, 75, 125, 'booked', 'Pedicure and polish'), v('h1', 4, 11, 0, 90, 120, 'booked', 'Builder gel set'), v('h2', 4, 14, 0, 75, 130, 'booked', 'Pedicure')];
const transactions = appointments.filter((a) => a.status === 'completed').map((a, i) => ({ id: `x${i}`, type: 'income', category: 'Service Revenue', amount: a.price, date: a.endTime, staffId: 'rae' }));
const cover = weekCover(base)!;
const n = weekNumbers({ weekStart: WS, now: NOW.getTime(), transactions, appointments, services: [], billDefinitions: [], tenant: {}, openDays: 0 });
const days = dayTotals({ weekStart: WS, now: NOW.getTime(), transactions, appointments, services: [] }).map((amount, i) => ({ date: new Date(2026, 11, 6 + i), amount, bills: i === 5 ? ['Booth rent'] : [] }));
const view: CoverView = { cover, booked: n.projected, taken: n.taken, days, onlyMine: false };

export function PreviewWeek() {
  const [sheet, setSheet] = React.useState(false); const [wide, setWide] = React.useState(false);
  React.useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');
    if (q.get('sheet') === '1') setSheet(true);
    if (q.get('wide') === '1') setWide(true);
  }, []);
  const card = <WeekToCover v={view} onOpen={() => setSheet(true)} />;
  return (
    <SidebarProvider>
      <div className="cf-settings cf-legacy min-h-screen w-full text-foreground" style={{ background: 'var(--paper)' }}>
        <SettingsStyle />
        {wide
          ? <PlannerHeader date={NOW} onDate={() => {}} appointments={appointments} staff={staff} figures={{ visits: 3, booked: 310, goal: null }} onFigures={() => setSheet(true)} needsYou={[]} onBook={() => {}} onScan={() => {}} onWaitlist={() => {}} waitlistCount={0} moreItems={[]} weekCard={<WeekToCover v={view} onOpen={() => setSheet(true)} shared />} />
          : <PhoneHeader date={NOW} onDate={() => {}} visits={3} booked={310} providers={staff} provider="all" onProvider={() => {}} appointments={appointments} staff={staff} strip week={card} dayNotes={days} />}
        {sheet && <ThisWeekSheet n={n} label="Dec 6 – Dec 12" cover={view} onClose={() => setSheet(false)} />}
      </div>
    </SidebarProvider>
  );
}
