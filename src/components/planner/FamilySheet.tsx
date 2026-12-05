'use client';
// src/components/planner/FamilySheet.tsx — FAMILY, IN ONE PLACE (canvas PL-09): the people in your life and the calendars
// that keep their plans, under the planner's More menu.
//
// Linking a calendar: paste the link from the team, league or school app, see what it found, say whose it is and whether
// it holds your booking time (with drive time), and add it. It keeps itself up to date from then on (api/life). Private
// by default: your team sees "Away" and when you're back, clients just see fewer times.
import React, { useEffect, useMemo, useState } from 'react';
import { getAuth } from 'firebase/auth';
import { collection, query, orderBy, limit } from 'firebase/firestore';
import { formatDistanceToNowStrict, format, parseISO } from 'date-fns';
import { ChevronRight, ChevronLeft, Plus, Repeat, Loader2 } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { useFirebase, useCollection, useMemoFirebase } from '@/firebase';
import { useIsMobile } from '@/hooks/use-mobile';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { pushState } from '@/lib/push-client';
import { PushPrompt } from '@/components/shared/PushPrompt';
import { ME, LIFE_TONES, LEAVE_CHOICES, readSettings, type LifePerson, type LifeCalendar, type LifeTone, type LifeCalendarKind, type ReminderSettings } from '@/lib/life';

/** A person's color, in light and dark. */
export const TONE: Record<LifeTone, string> = {
  green: 'bg-[#eaf6ef] text-[#1f7a4d] dark:bg-[rgb(127_209_165_/_0.14)] dark:text-[#7fd1a5]',
  blue: 'bg-[#eef2fa] text-[#3d5a99] dark:bg-[rgb(157_180_232_/_0.14)] dark:text-[#9db4e8]',
  amber: 'bg-[#fff7ed] text-[#b45309] dark:bg-[rgb(240_179_90_/_0.14)] dark:text-[#f0b35a]',
  soft: 'bg-[var(--soft,#f5f5f7)] text-[var(--ink,#16171a)]',
};
const TONE_NAMES: Record<LifeTone, string> = { green: 'Green', blue: 'Blue', amber: 'Amber', soft: 'Gray' };
const KIND_NAMES: [LifeCalendarKind, string][] = [['team', 'Team or league'], ['school', 'School'], ['other', 'Something else']];

export function Initial({ name, tone, size = 40 }: { name: string; tone: LifeTone; size?: number }) {
  return <span aria-hidden="true" className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold', TONE[tone] || TONE.soft)} style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}>{(name.trim()[0] || '?').toUpperCase()}</span>;
}

const fieldCls = 'h-11 w-full rounded-xl border border-[var(--line,#ececee)] bg-[var(--surface,#fff)] px-3 text-[15px] text-[var(--ink,#16171a)] outline-none focus:border-[var(--ink,#16171a)]';
const Label = ({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) => <label htmlFor={htmlFor} className="block text-[13px] font-medium text-[var(--ink,#16171a)]">{children}</label>;
const Section = ({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) => (
  <section className="space-y-2">
    <h3 className="flex items-baseline justify-between text-[13px] font-semibold text-[var(--muted,#6d7075)]"><span>{title}</span>{aside && <span className="font-medium">{aside}</span>}</h3>
    {children}
  </section>
);
const Card = ({ children }: { children: React.ReactNode }) => <div className="divide-y divide-[var(--line,#ececee)] rounded-2xl border border-[var(--line,#ececee)] px-4">{children}</div>;
const Note = ({ tone = 'soft', children }: { tone?: 'soft' | 'green' | 'amber'; children: React.ReactNode }) => (
  <p className={cn('rounded-2xl px-4 py-3 text-[14px] leading-relaxed', tone === 'green' ? TONE.green : tone === 'amber' ? TONE.amber : 'bg-[var(--soft,#f5f5f7)] text-[var(--ink,#16171a)]')}>{children}</p>
);
function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className="flex min-h-14 w-full items-center justify-between gap-3 text-left disabled:opacity-60">
      <span className="min-w-0"><span className="block text-[15px] font-semibold text-[var(--ink,#16171a)]">{label}</span>{hint && <span className="block text-[13px] text-[var(--muted,#6d7075)]">{hint}</span>}</span>
      <span className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', checked ? 'bg-[var(--ink,#16171a)]' : 'bg-[var(--toggle-off,#d9d9de)]')}>
        <span className={cn('absolute top-0.5 h-6 w-6 rounded-full bg-[var(--paper,#fff)] shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  );
}
const Chip = ({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: React.ReactNode; label?: string }) => (
  <button type="button" role="radio" aria-checked={on} aria-label={label} onClick={onClick}
    className={cn('inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[14.5px] font-semibold', on ? 'bg-[var(--ink,#16171a)] text-[var(--paper,#fff)]' : 'bg-[var(--soft,#f5f5f7)] text-[var(--ink,#16171a)]')}>{children}</button>
);
const Row = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} className="flex min-h-[60px] w-full items-center gap-3 text-left">{children}<ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted,#6d7075)]" aria-hidden="true" /></button>
);
const MainButton = ({ children, disabled, onClick, busy }: { children: React.ReactNode; disabled?: boolean; onClick: () => void; busy?: boolean }) => (
  <button type="button" disabled={disabled || busy} onClick={onClick} className="inline-flex h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[var(--ink,#16171a)] text-[15px] font-semibold text-[var(--paper,#fff)] disabled:opacity-40">
    {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{children}
  </button>
);
const QuietButton = ({ children, onClick, danger, disabled }: { children: React.ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) => (
  <button type="button" disabled={disabled} onClick={onClick} className={cn('h-[50px] w-full rounded-full border text-[15px] font-semibold disabled:opacity-40', danger ? 'border-[#b42318] text-[#b42318] dark:border-[#ff8a80] dark:text-[#ff8a80]' : 'border-[var(--line,#ececee)] text-[var(--ink,#16171a)]')}>{children}</button>
);
function Minutes({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <input id={id} inputMode="numeric" value={value ? String(value) : ''} placeholder="0" onChange={(e) => onChange(Math.max(0, Math.min(180, Number(e.target.value.replace(/\D/g, '')) || 0)))} className={cn(fieldCls, 'pr-[76px]')} />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[14px] text-[var(--muted,#6d7075)]">minutes</span>
      </div>
    </div>
  );
}

async function callLife(body: Record<string, unknown>): Promise<any> {
  const tk = await getAuth().currentUser?.getIdToken().catch(() => '');
  return fetch('/api/life', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) })
    .then((r) => r.json()).catch(() => ({ ok: false, error: 'No connection. Try again.' }));
}

/** "Updated 12 minutes ago, holds your time" and the like. */
function calendarLine(c: LifeCalendar): string {
  if (c.status === 'error') return c.lastError ? `Couldn’t read it: ${c.lastError.replace(/\.$/, '')}` : 'Couldn’t read it. Try again.';
  const when = c.lastReadAt ? `Updated ${formatDistanceToNowStrict(parseISO(c.lastReadAt), { addSuffix: true })}` : 'Reading it now';
  const holds = !c.hold ? 'shows here only' : c.kind === 'school' ? 'days off hold the whole day' : 'holds your time';
  return `${when}, ${holds}`;
}

type View = { at: 'home' } | { at: 'person'; id?: string } | { at: 'add' } | { at: 'calendar'; id: string };

export function FamilySheet({ open, onOpenChange, tenantId, uid, myName }: { open: boolean; onOpenChange: (v: boolean) => void; tenantId: string | null | undefined; uid: string | null | undefined; myName?: string }) {
  const isMobile = useIsMobile();
  const { firestore } = useFirebase();
  const { toast } = useToast();
  const { data: peopleDocs } = useCollection<LifePerson>(useMemoFirebase(() => (open && firestore && uid ? collection(firestore, `users/${uid}/lifePeople`) : null), [open, firestore, uid]));
  const { data: calDocs } = useCollection<LifeCalendar>(useMemoFirebase(() => (open && firestore && uid ? collection(firestore, `users/${uid}/lifeCalendars`) : null), [open, firestore, uid]));
  const { data: settingDocs } = useCollection<any>(useMemoFirebase(() => (open && firestore && uid ? collection(firestore, `users/${uid}/lifeSettings`) : null), [open, firestore, uid]));
  const { data: noteDocs } = useCollection<any>(useMemoFirebase(() => (open && firestore && uid ? query(collection(firestore, `users/${uid}/lifeNotes`), orderBy('at', 'desc'), limit(5)) : null), [open, firestore, uid]));
  const settings = useMemo(() => readSettings((settingDocs || []).find((d: any) => d.id === 'reminders') || null), [settingDocs]);
  const people = useMemo(() => [...(peopleDocs || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), [peopleDocs]);
  const calendars = useMemo(() => [...(calDocs || [])].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))), [calDocs]);
  const [view, setView] = useState<View>({ at: 'home' });
  useEffect(() => { if (!open) setView({ at: 'home' }); }, [open]);
  const meName = myName?.trim() || 'Me';

  const title = view.at === 'home' ? 'Family' : view.at === 'add' ? 'Link a calendar' : view.at === 'person' ? (view.id ? 'Change this person' : 'Add someone') : 'This calendar';
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={isMobile ? 'bottom' : 'right'} className={cn(isMobile ? 'h-[92vh] rounded-t-[22px]' : 'sm:max-w-md', 'cf-settings cf-legacy flex flex-col gap-0 border-none bg-background p-0')}>
        <SheetHeader className="flex-shrink-0 space-y-1 border-b border-[var(--line,#ececee)] px-5 pb-4 pt-5 text-left">
          {view.at !== 'home' && <button type="button" onClick={() => setView({ at: 'home' })} className="-ml-2 mb-1 inline-flex h-11 items-center gap-1 self-start rounded-full px-2 text-[14px] font-medium text-[var(--muted,#6d7075)]"><ChevronLeft className="h-4 w-4" aria-hidden="true" />Family</button>}
          <SheetTitle className="text-[24px] font-semibold tracking-[-0.02em] text-[var(--ink,#16171a)]">{title}</SheetTitle>
          <SheetDescription className="text-[14px] text-[var(--muted,#6d7075)]">{view.at === 'home' ? 'Your family’s plans on your planner. Only you see what they are.' : view.at === 'add' ? 'Paste the calendar link from the team, league or school app once.' : ' '}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-5 py-5 text-[var(--ink,#16171a)]">
          {view.at === 'home' && <Home people={people} calendars={calendars} meName={meName} settings={settings} notes={noteDocs || []} onPerson={(id) => setView({ at: 'person', id })} onAddPerson={() => setView({ at: 'person' })} onCalendar={(id) => setView({ at: 'calendar', id })} onAdd={() => setView({ at: 'add' })} tenantId={tenantId} toast={toast} />}
          {view.at === 'person' && <PersonForm key={view.id || 'new'} person={people.find((p) => p.id === view.id)} calendars={calendars} tenantId={tenantId} onDone={() => setView({ at: 'home' })} toast={toast} />}
          {view.at === 'add' && <CalendarForm people={people} meName={meName} tenantId={tenantId} onDone={() => setView({ at: 'home' })} toast={toast} />}
          {view.at === 'calendar' && <CalendarForm key={view.id} people={people} meName={meName} tenantId={tenantId} calendar={calendars.find((c) => c.id === view.id)} onDone={() => setView({ at: 'home' })} toast={toast} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Home({ people, calendars, meName, settings, notes, onPerson, onAddPerson, onCalendar, onAdd, tenantId, toast }: {
  people: LifePerson[]; calendars: LifeCalendar[]; meName: string; settings: ReminderSettings; notes: any[]; onPerson: (id: string) => void; onAddPerson: () => void;
  onCalendar: (id: string) => void; onAdd: () => void; tenantId: string | null | undefined; toast: any;
}) {
  const [busy, setBusy] = useState(false);
  const calsOf = (id: string) => calendars.filter((c) => c.personId === id).map((c) => c.name).join(', ');
  const troubled = calendars.filter((c) => c.status === 'error').length;
  const refresh = async () => {
    setBusy(true);
    const r = await callLife({ tenantId, action: 'calendar.refresh' });
    setBusy(false);
    if (!r.ok) toast({ variant: 'destructive', title: 'Not read', description: r.error || 'That didn’t work.' });
    else toast({ title: r.failed ? `Read ${r.read}, ${r.failed} couldn’t be read` : 'Up to date' });
  };
  return (
    <div className="space-y-6">
      <Section title="People">
        <Card>
          <div className="flex min-h-[60px] items-center gap-3"><Initial name={meName} tone="soft" /><span className="min-w-0 flex-1"><span className="block text-[15.5px] font-semibold">Me</span><span className="block truncate text-[13px] text-[var(--muted,#6d7075)]">{calsOf(ME) || 'Your own plans'}</span></span></div>
          {people.map((p) => (
            <Row key={p.id} onClick={() => onPerson(p.id)}><Initial name={p.name} tone={p.tone} /><span className="min-w-0 flex-1"><span className="block text-[15.5px] font-semibold">{p.name}</span><span className="block truncate text-[13px] text-[var(--muted,#6d7075)]">{calsOf(p.id) || 'No calendars yet'}</span></span></Row>
          ))}
          <button type="button" onClick={onAddPerson} className="flex min-h-[56px] w-full items-center gap-3 text-left text-[15px] font-semibold"><span className="inline-flex items-center justify-center rounded-full border border-dashed border-[var(--line,#ececee)]" style={{ width: 40, height: 40 }}><Plus className="h-4 w-4" aria-hidden="true" /></span>Add someone</button>
        </Card>
      </Section>
      <Section title="Linked calendars" aside={calendars.length ? (troubled ? `${troubled} need${troubled === 1 ? 's' : ''} a look` : 'All up to date') : undefined}>
        {calendars.length > 0 ? (
          <Card>
            {calendars.map((c) => (
              <Row key={c.id} onClick={() => onCalendar(c.id)}>
                <Repeat className="h-5 w-5 shrink-0 text-[var(--muted,#6d7075)]" aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block text-[15.5px] font-semibold">{c.name}</span><span className={cn('block text-[13px]', c.status === 'error' ? 'text-[var(--warn,#b45309)]' : 'text-[var(--muted,#6d7075)]')}>{calendarLine(c)}</span></span>
              </Row>
            ))}
          </Card>
        ) : <Note>Most team, league and school apps have a calendar link, often under “Subscribe”, “Sync” or “Add to calendar”. Paste it once and games, practices and days off arrive on their own.</Note>}
        <div className={cn('grid gap-2', calendars.length ? 'grid-cols-2' : 'grid-cols-1')}>
          <button type="button" onClick={onAdd} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[var(--soft,#f5f5f7)] px-4 text-[14.5px] font-semibold"><Plus className="h-4 w-4" aria-hidden="true" />Link a calendar</button>
          {calendars.length > 0 && <button type="button" onClick={refresh} disabled={busy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[var(--soft,#f5f5f7)] px-4 text-[14.5px] font-semibold disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Repeat className="h-4 w-4" aria-hidden="true" />}Read them now</button>}
        </div>
      </Section>
      {calendars.length > 0 && <Reminders settings={settings} tenantId={tenantId} toast={toast} />}
      {notes.length > 0 && <Section title="Recent reminders">
        <Card>
          {notes.map((n) => (
            <div key={n.id} className="space-y-0.5 py-3">
              <p className="flex items-baseline justify-between gap-3"><span className="text-[15px] font-semibold">{n.title}</span><span className="shrink-0 text-[12.5px] text-[var(--muted,#6d7075)]">{n.at ? formatDistanceToNowStrict(parseISO(n.at), { addSuffix: true }) : ''}</span></p>
              <p className="text-[14px] leading-relaxed text-[var(--muted,#6d7075)]">{n.body}</p>
            </div>
          ))}
        </Card>
      </Section>}
      <Note>Private by default. Your team sees “Away” and when you’re back. Clients just see fewer times. Only you see what it is.</Note>
    </div>
  );
}

/** What this device is called on the list ("iPhone", "Mac"), from what the browser says it is. */
function deviceLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows computer' : 'This device';
}

/** The phones family reminders go to, chosen one by one. A tablet at the front desk signed in as you still isn't your
 *  phone, so nothing is added without this switch. */
function Phones({ tenantId, toast }: { tenantId: string | null | undefined; toast: any }) {
  const [list, setList] = useState<{ id: string; label: string; at: string }[]>([]);
  const [thisId, setThisId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState('');
  const token = () => { try { return localStorage.getItem('cf_push_token') || ''; } catch { return ''; } };
  const [canHere, setCanHere] = useState(false);
  const load = React.useCallback(async () => {
    const t = pushState() === 'on' ? token() : '';
    setCanHere(!!t);
    const r = await callLife({ tenantId, action: 'devices.list', ...(t ? { token: t } : {}) });
    if (r.ok) { setList(r.devices || []); setThisId(r.thisId || null); }
    setReady(true);
  }, [tenantId]);
  useEffect(() => { void load(); }, [load]);
  // While notifications are off here, look again now and then: turning them on below makes the switch available.
  useEffect(() => { if (canHere || !ready) return; const t = setInterval(() => { if (pushState() === 'on' && token()) void load(); }, 2500); return () => clearInterval(t); }, [canHere, ready, load]);
  const hereOn = !!thisId && list.some((d) => d.id === thisId);
  const flip = async (v: boolean) => {
    setBusy('here');
    const r = v ? await callLife({ tenantId, action: 'device.on', token: token(), label: deviceLabel() }) : await callLife({ tenantId, action: 'device.off', id: thisId });
    setBusy('');
    if (!r.ok) toast({ variant: 'destructive', title: 'Not saved', description: r.error }); else void load();
  };
  const remove = async (id: string) => {
    setBusy(id); const r = await callLife({ tenantId, action: 'device.off', id }); setBusy('');
    if (!r.ok) toast({ variant: 'destructive', title: 'Not removed', description: r.error }); else void load();
  };
  if (!ready) return null;
  return (
    <div className="space-y-2">
      <div className="rounded-2xl border border-[var(--line,#ececee)] px-4">
        <Switch checked={hereOn} disabled={!canHere || busy === 'here'} onChange={flip} label="Send family reminders to this phone"
          hint={canHere ? 'Only turn this on for a phone that’s yours, not a shared one.' : 'Turn on notifications on this phone first.'} />
      </div>
      {!canHere && tenantId && <PushPrompt tenantId={tenantId} />}
      {list.length > 0 && <Card>
        {list.map((d) => (
          <div key={d.id} className="flex min-h-14 items-center gap-3">
            <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{d.label}{d.id === thisId ? ', this one' : ''}</span>
              {d.at && <span className="block text-[13px] text-[var(--muted,#6d7075)]">Added {format(parseISO(d.at), 'MMMM d')}</span>}</span>
            <button type="button" disabled={busy === d.id} onClick={() => remove(d.id)} className="h-11 shrink-0 rounded-full border border-[var(--line,#ececee)] px-4 text-[14px] font-semibold disabled:opacity-40">Remove</button>
          </div>
        ))}
      </Card>}
    </div>
  );
}

/** Reminders: one note in the morning, one the night before, a buzz when it's time to go, and one when a plan moves.
 *  Each saves the moment it's changed. */
function Reminders({ settings, tenantId, toast }: { settings: ReminderSettings; tenantId: string | null | undefined; toast: any }) {
  const [s, setS] = useState<ReminderSettings>(settings);
  useEffect(() => { setS(settings); }, [settings]);
  const save = async (patch: Partial<ReminderSettings>) => {
    const before = s; setS({ ...s, ...patch });
    const r = await callLife({ tenantId, action: 'reminders.save', ...patch });
    if (!r.ok) { setS(before); toast({ variant: 'destructive', title: 'Not saved', description: r.error }); }
  };
  const time = (id: string, value: string | null, on: (v: string) => void) => (
    <input id={id} type="time" value={value || ''} onChange={(e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) on(e.target.value); }} className={cn(fieldCls, 'block w-[132px] appearance-none text-left')} aria-label="Time" />
  );
  return (
    <Section title="Reminders">
      <div className="divide-y divide-[var(--line,#ececee)] rounded-2xl border border-[var(--line,#ececee)] px-4">
        <div className="py-1">
          <Switch checked={!!s.morningAt} onChange={(v) => save({ morningAt: v ? '07:30' : null })} label="Morning note" hint="Your day in one note: visits, family plans and when to leave." />
          {s.morningAt && <div className="flex items-center justify-between gap-3 pb-3"><Label htmlFor="life-morning">At</Label>{time('life-morning', s.morningAt, (v) => save({ morningAt: v }))}</div>}
        </div>
        <div className="py-1">
          <Switch checked={!!s.eveningAt} onChange={(v) => save({ eveningAt: v ? '19:30' : null })} label="The night before" hint="Tomorrow’s family plans and what to pack." />
          {s.eveningAt && <div className="flex items-center justify-between gap-3 pb-3"><Label htmlFor="life-evening">At</Label>{time('life-evening', s.eveningAt, (v) => save({ eveningAt: v }))}</div>}
        </div>
        <div className="py-1">
          <Switch checked={s.leaveBefore > 0} onChange={(v) => save({ leaveBefore: v ? 10 : 0 })} label="Time to go" hint="A buzz before Leave by, for plans with drive time." />
          {s.leaveBefore > 0 && <div className="space-y-2 pb-3">
            <p className="text-[13px] font-medium text-[var(--ink,#16171a)]">Before Leave by</p>
            <div role="radiogroup" aria-label="Before Leave by" className="flex flex-wrap gap-2">
              {LEAVE_CHOICES.filter((n) => n > 0).map((n) => <Chip key={n} on={s.leaveBefore === n} onClick={() => save({ leaveBefore: n })}>{n} minutes</Chip>)}
            </div>
          </div>}
        </div>
        <div className="py-1">
          <Switch checked={s.changes} onChange={(v) => save({ changes: v })} label="When plans change" hint="A buzz when a calendar moves a plan in the next two weeks, and whether it runs into a visit." />
        </div>
      </div>
      <Phones tenantId={tenantId} toast={toast} />
      <p className="text-[13px] leading-relaxed text-[var(--muted,#6d7075)]">They come only to the phones you choose here, never to your team, and your quiet hours apply. On an iPhone, add the app to your Home Screen first.</p>
    </Section>
  );
}

function PersonForm({ person, calendars, tenantId, onDone, toast }: { person?: LifePerson; calendars: LifeCalendar[]; tenantId: string | null | undefined; onDone: () => void; toast: any }) {
  const [name, setName] = useState(person?.name || '');
  const [tone, setTone] = useState<LifeTone>(person?.tone || 'green');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const theirs = person ? calendars.filter((c) => c.personId === person.id).length : 0;
  const save = async () => {
    setBusy(true); const r = await callLife({ tenantId, action: 'person.save', id: person?.id, name, tone }); setBusy(false);
    if (!r.ok) { toast({ variant: 'destructive', title: 'Not saved', description: r.error }); return; }
    toast({ title: person ? 'Saved' : `${name.trim()} added` }); onDone();
  };
  const remove = async () => {
    setBusy(true); const r = await callLife({ tenantId, action: 'person.remove', id: person!.id }); setBusy(false);
    if (!r.ok) { toast({ variant: 'destructive', title: 'Not removed', description: r.error }); return; }
    toast({ title: `${person!.name} removed` }); onDone();
  };
  return (
    <div className="space-y-6">
      <div className="space-y-1.5"><Label htmlFor="life-name">Name</Label><input id="life-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Maya" className={fieldCls} /></div>
      <div className="space-y-2">
        <Label>Color on the planner</Label>
        <div role="radiogroup" aria-label="Color" className="flex flex-wrap gap-2">
          {LIFE_TONES.map((t) => <Chip key={t} on={tone === t} onClick={() => setTone(t)}><Initial name={name || '?'} tone={t} size={24} />{TONE_NAMES[t]}</Chip>)}
        </div>
      </div>
      <MainButton disabled={!name.trim()} busy={busy} onClick={save}>{person ? 'Save' : `Add ${name.trim() || 'them'}`}</MainButton>
      {person && (confirm ? (
        <div className="space-y-3">
          <Note tone="amber">{theirs ? `${person.name}’s ${theirs === 1 ? 'calendar stays' : `${theirs} calendars stay`}, as yours. Nothing is lost.` : `${person.name} comes off your planner.`}</Note>
          <QuietButton danger disabled={busy} onClick={remove}>Remove {person.name}</QuietButton>
          <QuietButton onClick={() => setConfirm(false)}>Keep {person.name}</QuietButton>
        </div>
      ) : <QuietButton onClick={() => setConfirm(true)}>Remove {person.name}</QuietButton>)}
    </div>
  );
}

function CalendarForm({ people, meName, tenantId, calendar, onDone, toast }: { people: LifePerson[]; meName: string; tenantId: string | null | undefined; calendar?: LifeCalendar; onDone: () => void; toast: any }) {
  const editing = !!calendar;
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<null | { ok: true; found: number; first?: string; last?: string; name?: string; holdsAllowed: boolean } | { ok: false; error: string }>(null);
  const [name, setName] = useState(calendar?.name || '');
  const [personId, setPersonId] = useState(calendar?.personId || (people[0]?.id ?? ME));
  const [kind, setKind] = useState<LifeCalendarKind>(calendar?.kind || 'team');
  const [hold, setHold] = useState(calendar ? !!calendar.hold : true);
  const [there, setThere] = useState(calendar?.driveThere ?? 0);
  const [back, setBack] = useState(calendar?.driveBack ?? 0);
  const [bring, setBring] = useState((calendar?.bring || []).join(', '));
  const [busy, setBusy] = useState<'' | 'check' | 'save' | 'read' | 'remove'>('');
  const [confirm, setConfirm] = useState(false);
  const holdsAllowed = editing ? true : preview?.ok ? preview.holdsAllowed : true;

  const check = async () => {
    setBusy('check'); const r = await callLife({ tenantId, action: 'calendar.preview', url }); setBusy('');
    setPreview(r.ok ? { ok: true, found: r.found, first: r.first, last: r.last, name: r.name, holdsAllowed: r.holdsAllowed !== false } : { ok: false, error: r.error || 'That didn’t work.' });
    if (r.ok && !name.trim() && r.name) setName(String(r.name).slice(0, 60));
    if (r.ok && r.holdsAllowed === false) setHold(false);
  };
  const save = async () => {
    setBusy('save');
    const r = editing
      ? await callLife({ tenantId, action: 'calendar.update', calendarId: calendar!.id, name, personId, kind, hold, driveThere: there, driveBack: back, bring })
      : await callLife({ tenantId, action: 'calendar.add', url, name, personId, kind, hold, driveThere: there, driveBack: back, bring });
    setBusy('');
    if (!r.ok) { toast({ variant: 'destructive', title: editing ? 'Not saved' : 'Not added', description: r.error }); return; }
    if (editing) toast({ title: 'Saved' });
    else toast({ title: `${name.trim()} added`, description: [`${r.found} ${r.found === 1 ? 'plan' : 'plans'} on your planner.`, r.overlaps ? `${r.overlaps} ${r.overlaps === 1 ? 'runs' : 'run'} into visits already booked. Those visits stay booked, so you can move them from the planner.` : ''].filter(Boolean).join(' ') });
    onDone();
  };
  const readNow = async () => {
    setBusy('read'); const r = await callLife({ tenantId, action: 'calendar.refresh', calendarId: calendar!.id }); setBusy('');
    toast(r.ok ? { title: 'Up to date', description: r.moved?.length ? `${r.moved.length} ${r.moved.length === 1 ? 'plan' : 'plans'} changed.` : undefined } : { variant: 'destructive', title: 'Not read', description: r.error });
  };
  const remove = async () => {
    setBusy('remove'); const r = await callLife({ tenantId, action: 'calendar.remove', calendarId: calendar!.id }); setBusy('');
    if (!r.ok) { toast({ variant: 'destructive', title: 'Not removed', description: r.error }); return; }
    toast({ title: `${calendar!.name} removed` }); onDone();
  };
  const range = preview?.ok && preview.first && preview.last ? `${format(parseISO(preview.first), 'MMM d')} to ${format(parseISO(preview.last), 'MMM d')}` : '';
  const ready = !!name.trim() && (editing || (preview?.ok === true));
  const choosers: [string, string, LifeTone][] = [...people.map((p) => [p.id, p.name, p.tone] as [string, string, LifeTone]), [ME, 'Me', 'soft']];

  return (
    <div className="space-y-6">
      {!editing && (
        <div className="space-y-2">
          <Label htmlFor="life-url">Calendar link from the team or school app</Label>
          <input id="life-url" value={url} onChange={(e) => { setUrl(e.target.value); setPreview(null); }} placeholder="webcal:// or https://" autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="url" className={fieldCls} />
          {!preview && <button type="button" disabled={!url.trim() || busy === 'check'} onClick={check} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--soft,#f5f5f7)] px-4 text-[14.5px] font-semibold disabled:opacity-50">{busy === 'check' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}Check the link</button>}
          {preview?.ok === true && <Note tone="green"><b className="font-semibold">Found {preview.found} {preview.found === 1 ? 'plan' : 'plans'}{range ? `, ${range}` : ''}.</b> It keeps itself up to date: when the coach changes a time, it changes here.</Note>}
          {preview?.ok === false && <Note tone="amber">{preview.error}</Note>}
        </div>
      )}
      {(editing || preview?.ok) && <>
        <div className="space-y-1.5"><Label htmlFor="life-cal-name">Name</Label><input id="life-cal-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Maya’s soccer" className={fieldCls} /></div>
        <div className="space-y-2">
          <Label>Whose</Label>
          <div role="radiogroup" aria-label="Whose" className="flex flex-wrap gap-2">
            {choosers.map(([id, n, t]) => <Chip key={id} on={personId === id} onClick={() => setPersonId(id)}><Initial name={id === ME ? meName : n} tone={t} size={26} />{n}</Chip>)}
          </div>
        </div>
        <div className="space-y-2">
          <Label>What kind</Label>
          <div role="radiogroup" aria-label="What kind" className="flex flex-wrap gap-2">
            {KIND_NAMES.map(([k, n]) => <Chip key={k} on={kind === k} onClick={() => setKind(k)}>{n}</Chip>)}
          </div>
        </div>
        <div className="divide-y divide-[var(--line,#ececee)] border-y border-[var(--line,#ececee)]">
          <Switch checked={hold && holdsAllowed} onChange={setHold} disabled={!holdsAllowed} label="Hold my booking time"
            hint={!holdsAllowed ? 'Your business asks for a yes on personal time, so these show on your planner without holding your time.' : kind === 'school' ? 'Days off and early pickups hold the whole day. Clients can’t book you then.' : 'Clients can’t book you during these.'} />
        </div>
        {hold && holdsAllowed && kind !== 'school' && (
          <div className="grid grid-cols-2 gap-3">
            <Minutes id="life-there" label="Drive there" value={there} onChange={setThere} />
            <Minutes id="life-back" label="Drive back" value={back} onChange={setBack} />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="life-bring">What to bring each time</Label>
          <input id="life-bring" value={bring} onChange={(e) => setBring(e.target.value)} placeholder="Shin guards, water bottle" className={fieldCls} />
          <p className="text-[12px] leading-snug text-[var(--muted,#6d7075)]">For the night-before note. Separate them with commas.</p>
        </div>
      </>}
      {(editing || preview?.ok) && <MainButton disabled={!ready} busy={busy === 'save'} onClick={save}>{editing ? 'Save' : `Add ${name.trim() || 'this calendar'}`}</MainButton>}
      {editing && <>
        <QuietButton disabled={busy === 'read'} onClick={readNow}>{busy === 'read' ? 'Reading it…' : 'Read it again now'}</QuietButton>
        {confirm ? (
          <div className="space-y-3">
            <Note tone="amber">Its plans come off your planner, and the time they held opens back up for booking.</Note>
            <QuietButton danger disabled={busy === 'remove'} onClick={remove}>Remove {calendar!.name}</QuietButton>
            <QuietButton onClick={() => setConfirm(false)}>Keep it</QuietButton>
          </div>
        ) : <QuietButton onClick={() => setConfirm(true)}>Remove this calendar</QuietButton>}
      </>}
    </div>
  );
}
