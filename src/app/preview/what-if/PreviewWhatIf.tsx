'use client';
// The sample for the What if preview (page.tsx): Rae, booth rent $250 every Friday, home $4,000, 25% set aside for taxes,
// open four days and booked about 70%, $7,280 coming in a month. The same sums as the live screens (lib/what-if).
import * as React from 'react';
import { WhatIfSection } from '@/components/floor/WhatIfSection';
import { WhatIfEditor } from '@/components/floor/WhatIfEditor';
import { changesOf, numbersOf, nextTwelve, putAside, whatItTakes, yearAhead, type Base, type WhatIf } from '@/lib/what-if';

const day = (on: boolean) => ({ enabled: on, start: '9:00 AM', end: '5:00 PM' });
const schedule = { week: { sunday: day(false), monday: day(false), tuesday: day(true), wednesday: day(true), thursday: day(true), friday: day(true), saturday: day(false) }, timeOff: { vacationDays: 8, holidays: 0 } };
const business = { categories: [{ name: 'Rent & Facility', bills: [{ id: 'rent', title: 'Booth rent', amount: 250, cadence: 'weekly', dueDay: 5 }] }, { name: 'Supplies & Inventory', bills: [{ id: 'sup', title: 'Supplies', amount: 300, cadence: 'monthly', dueDay: 1 }] }, { name: 'Systems & Admin', bills: [{ id: 'ins', title: 'Insurance and booking app', amount: 100, cadence: 'monthly', dueDay: 1 }] }] };
const home = { categories: [{ name: 'Housing', bills: [{ id: 'm', title: 'Mortgage', amount: 1850, cadence: 'monthly', dueDay: 18 }] }, { name: 'Utilities', bills: [{ id: 'u', title: 'Utilities and phone', amount: 790, cadence: 'monthly', dueDay: 20 }] }, { name: 'Food & Essentials', bills: [{ id: 'g', title: 'Groceries', amount: 700, kind: 'budget' }, { id: 'e', title: 'Eating out, gas and fun', amount: 660, kind: 'budget' }] }] };
const base: Base = { business, home, schedule, taxShare: 0.25, runningMonthly: 0, wearMonthly: 0, bookedShare: 0.7, useBooked: true, cameInMonthly: 7280, bookedHoursMonthly: 93.33 };
const add = (p: any, cat: string, b: any) => ({ categories: [...p.categories.filter((c: any) => c.name !== cat), { name: cat, bills: [...(p.categories.find((c: any) => c.name === cat)?.bills || []), b] }] });
const T = '2026-12-06T12:00:00.000Z';
const plans: WhatIf[] = [
  { id: 'up', name: 'Stay, rent goes up', business: { categories: business.categories.map((c) => (c.name === 'Rent & Facility' ? { ...c, bills: [{ ...c.bills[0], amount: 285 }] } : c)) }, home: null, hours: null, bookedShare: null, when: { kind: 'date', from: '2027-01-01' }, createdAt: T, updatedAt: T },
  { id: 'suite', name: 'Move to my own suite', business: { categories: [{ name: 'Rent & Facility', bills: [{ id: 'suite', title: 'Suite rent', amount: 1600, cadence: 'monthly', dueDay: 1 }, { id: 'util', title: 'Utilities for the suite', amount: 120, cadence: 'monthly', dueDay: 1 }] }, ...business.categories.slice(1)] }, home: null, hours: null, bookedShare: null, when: { kind: 'date', from: '2027-01-01' }, createdAt: T, updatedAt: T },
  { id: 'summer', name: 'Summer, kids home', business: null, home: add(home, 'Kids', { id: 'camp', title: 'Summer camp', amount: 600, cadence: 'monthly', dueDay: 1 }), hours: null, bookedShare: 0.6, when: { kind: 'season', months: [6, 7, 8] }, createdAt: T, updatedAt: T },
  { id: 'car', name: 'New car payment', business: null, home: add(home, 'Transportation', { id: 'car', title: 'Car payment', amount: 450, cadence: 'monthly', dueDay: 25 }), hours: null, bookedShare: null, when: { kind: 'looking' }, createdAt: T, updatedAt: T },
];
const today = '2026-12-06'; const months = nextTwelve(today); const seasons = plans.filter((p) => p.when.kind === 'season');
const views = plans.map((w) => ({ id: w.id, name: w.name, when: w.when, numbers: numbersOf(base, w), changes: changesOf(base, w), takes: whatItTakes(base, w), year: yearAhead(base, months, w, seasons), putAside: putAside(base, w, today),
  realizable: w.when.kind !== 'season' && !!(w.business || w.home || w.hours) }));
const services = [{ id: 'g', name: 'Gel manicure', price: 65, minutes: 60 }, { id: 'p', name: 'Pedicure', price: 95, minutes: 75 }, { id: 'b', name: 'Builder gel set', price: 120, minutes: 90 }];

export function PreviewWhatIf() {
  const [editor, setEditor] = React.useState(false);
  const [real, setReal] = React.useState(false);
  React.useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');
    if (q.get('editor') === '1') setEditor(true);
    if (q.get('real') === '1') setReal(true);
  }, []);
  const shown = real ? views.map((v) => (v.id === 'up' ? { ...v, realOn: '2027-01-01' } : v)) : views;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="mx-auto w-full max-w-2xl space-y-8 p-4 md:p-8">
        <WhatIfSection now={{ numbers: numbersOf(base), year: yearAhead(base, months, null, seasons) }} months={months} plans={shown} services={services}
          onTry={() => setEditor(true)} onEdit={() => setEditor(true)} onRemove={() => {}} onMakeReal={() => {}} onTakeBack={() => {}} />
      </main>
      <WhatIfEditor open={editor} onOpenChange={setEditor} base={base} start={null} onSave={() => setEditor(false)} />
    </div>
  );
}
