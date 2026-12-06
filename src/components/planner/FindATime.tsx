'use client';
// src/components/planner/FindATime.tsx — FIND A TIME (design canvas UX-03-01). The desk asks what the caller wants — the
// service and any add-ons, who with, the part of the day, a time they have to be done by — and sees six weeks at a glance
// with how many times fit each day. Pick a day: the times that fit everything, then the ones that are close (another
// provider, a few minutes late, a little earlier or later), each with why, and a sentence to read out. Uses the desk's
// open-times route (the same booking engine as online booking: hours, days off, blocks, other bookings, rooms, when a
// service is offered). Tap a time → the booking dialog opens on it. A group is booked together, each with a provider.
// For anyone, today, while the business uses turns (RX-01 S2c): each time is with whoever's next by turns of those free
// then (the same order a booking for anyone goes by), and the day says who's next and why.
import * as React from 'react';
import { format } from 'date-fns';
import { qualifiedFor, minutesWith } from '@/lib/availability';
import { WHEN, DONE, rankOptions, sayLine, lengthWords, type DayTime, type Option } from '@/lib/find-a-time';
import { readOffered, offeredToday } from '@/lib/service-window';

type Day = { date: string; times: DayTime[] };
type Ranked = { date: string; open: number; fits: Option[]; close: Option[] };
const asDate = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); };
const svcLabel = (s: any) => `${s.name}${s.duration ? `, ${s.duration} minutes` : ''}`;

async function ask(body: any) {
  const { getAuth } = await import('firebase/auth');
  const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
  return fetch('/api/appointments/open-times', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) }).then((x) => x.json()).catch(() => null);
}

export function FindATime({ tenantId, services, staff, from, isMobile, onBook, onBookGroup, onClose }: {
  tenantId: string; services: any[]; staff: any[]; from: Date; isMobile?: boolean;
  onBook: (x: { serviceId: string; staffId?: string; date: Date; time: string; addOnIds?: string[] }) => void;
  onBookGroup?: (x: { date: Date; time: string; people: { serviceId: string; staffId: string }[] }) => void;   // a group time → the Book sheet in group mode
  onClose: () => void;
}) {
  const [who, setWho] = React.useState<'one' | 'group'>('one'); const [people, setPeople] = React.useState<string[]>([]);
  const bookable = React.useMemo(() => services.filter((s) => s.status !== 'archived' && s.type !== 'addon' && !s.isAddon).sort((a, b) => String(a.name).localeCompare(String(b.name))), [services]);
  const [serviceId, setServiceId] = React.useState(bookable[0]?.id || ''); const [staffId, setStaffId] = React.useState('any'); const [start, setStart] = React.useState(format(from, 'yyyy-MM-dd'));
  const [adds, setAdds] = React.useState<string[]>([]); const [when, setWhen] = React.useState('any'); const [done, setDone] = React.useState('none');
  const svc = bookable.find((x) => x.id === serviceId);
  // Add-ons that can be booked now or soon (a seasonal one out of its dates isn't offered: lib/service-window).
  const addOns = React.useMemo(() => (svc?.compatibleAddOnIds || []).map((id: string) => services.find((x) => x.id === id)).filter((x: any) => x && x.status !== 'archived' && offeredToday(readOffered(x), new Date()).bookable), [svc, services]);
  React.useEffect(() => { setAdds([]); }, [serviceId]);
  const qualified = React.useMemo(() => { try { return svc ? qualifiedFor(svc, staff) : staff; } catch { return staff; } }, [svc, staff]);   // the engine's own rule
  const names = React.useMemo(() => Object.fromEntries(staff.map((s: any) => [s.id, s.name || ''])), [staff]);
  const w = WHEN.find((x) => x[0] === when) || WHEN[0]; const dn = DONE.find((x) => x[0] === done) || DONE[0];
  const baseLength = (Number(svc?.duration) || 60) + adds.reduce((m, id) => m + (Number(services.find((x) => x.id === id)?.duration) || 0), 0);
  // With a named provider, their own length for this service (lib/availability minutesWith); otherwise the service's.
  const length = staffId !== 'any' ? minutesWith(staff.find((m: any) => m.id === staffId), svc, baseLength) : baseLength;

  // Six weeks of open times, everyone free at each with their own length — asked once per service, add-ons and start;
  // who, when and done by are sorted here (lib/find-a-time), so trying a chip never waits on the server.
  const [span, setSpan] = React.useState<Day[] | null>(null); const [sel, setSel] = React.useState<string | null>(null); const [more, setMore] = React.useState(false);
  const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState<string | null>(null);
  const [turns, setTurns] = React.useState<{ day: string; next: { staffId: string; name: string; turns: number; why: string }[] } | null>(null);
  React.useEffect(() => { if (who !== 'one' || !serviceId) return; let live = true; setBusy(true); setError(null); setSpan(null);
    void ask({ tenantId, serviceId, staffId: 'any', addOnIds: adds, date: start, spanDays: 42 }).then((r: any) => {
      if (!live) return; setBusy(false);
      if (!r?.ok) { setError(r?.error || 'Couldn’t look that up. Try again.'); return; }
      setSpan(r.days || []); setTurns(r.turns && typeof r.turns.day === 'string' ? { day: r.turns.day, next: Array.isArray(r.turns.next) ? r.turns.next : [] } : null);
    }); return () => { live = false; }; }, [who, serviceId, adds.join('|'), start]); // eslint-disable-line react-hooks/exhaustive-deps
  const days: Ranked[] | null = React.useMemo(() => (span ? span.map((d) => ({ date: d.date, open: d.times.length, ...rankOptions(d.times, { staffId, startFrom: w[2], startBefore: w[3], doneBy: dn[2], length: baseLength, byTurns: !!turns && turns.day === d.date }, names) })) : null),
    [span, staffId, when, done, baseLength, names, turns]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep the picked day while it has anything to offer; otherwise the first that fits, or the first that's close.
  React.useEffect(() => { if (!days) return; setMore(false);
    setSel((cur) => (cur && days.some((d) => d.date === cur && (d.fits.length || d.close.length)) ? cur : days.find((d) => d.fits.length)?.date || days.find((d) => d.close.length)?.date || null)); }, [days]);
  const ranked = days?.find((d) => d.date === sel) || null;

  // A group (unchanged): times when everyone can start together, each with a different provider.
  const [groupResult, setGroupResult] = React.useState<any[] | null>(null);
  React.useEffect(() => { if (who !== 'group') return; if (people.length < 1) { setGroupResult(null); return; } let live = true; setBusy(true); setError(null); setGroupResult(null);
    void ask({ tenantId, serviceId, staffId: 'any', date: start, scanDays: 42, party: [serviceId, ...people].filter(Boolean) }).then((r: any) => {
      if (!live) return; setBusy(false); if (!r?.ok) setError(r?.error || 'Couldn’t look that up. Try again.'); else setGroupResult(r.openings || []); });
    return () => { live = false; }; }, [who, serviceId, start, people.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const groupByDay = (groupResult || []).reduce((m: Map<string, any[]>, o: any) => { m.set(o.date, [...(m.get(o.date) || []), o]); return m; }, new Map<string, any[]>());

  const muted = { color: 'hsl(var(--muted-foreground))' } as React.CSSProperties; const field = 'h-11 w-full rounded-xl border px-3 text-[15px]'; const line = { borderColor: 'hsl(var(--border))', background: 'var(--surface)' } as React.CSSProperties;
  const chip = (on: boolean): React.CSSProperties => (on ? { background: 'hsl(var(--foreground))', color: 'hsl(var(--background))' } : { background: 'hsl(var(--secondary))' });
  const chipCls = 'h-11 rounded-full px-4 text-[14px] font-semibold';
  const lead = days?.length ? (asDate(days[0].date).getDay() + 6) % 7 : 0;   // the grid starts on a Monday
  const book = (o: { time: string; staffId: string }) => sel && onBook({ serviceId, staffId: o.staffId, date: asDate(sel), time: o.time, addOnIds: adds });
  const TAG: Record<string, string> = { other: 'Another provider', late: 'Ends a little late', early: 'A little earlier', later: 'A little later' };

  return (
    <div role="dialog" aria-label="Find a time" className={`fixed inset-0 z-50 flex ${isMobile ? 'items-end' : 'items-center justify-center p-4'}`} style={{ background: 'rgba(28,25,23,.38)' }} onClick={onClose}>
      <div className={isMobile ? 'max-h-[90dvh] w-full overflow-auto rounded-t-[28px] p-4 pb-8' : 'max-h-[90dvh] w-full max-w-2xl overflow-auto rounded-[26px] p-5'} style={{ background: 'var(--surface)' }} onClick={(e) => e.stopPropagation()}>
        {isMobile && <div className="mx-auto mb-3 h-1 w-10 rounded-full" style={{ background: 'hsl(var(--border))' }} />}
        <div className="mb-3 flex items-baseline justify-between"><h2 className="text-[20px] font-light">Find a time</h2><button type="button" onClick={onClose} className="min-h-11 px-2 text-[14px] font-semibold" style={muted}>Close</button></div>
        <div className="mb-3 inline-flex gap-1 rounded-full p-1" style={{ background: 'hsl(var(--secondary))' }} role="tablist" aria-label="Who for">{([['one', 'One person'], ['group', 'A group']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={who === k} onClick={() => { setWho(k); if (k === 'group' && !people.length) setPeople([serviceId]); }} className="min-h-11 rounded-full px-4 text-[13px] font-semibold" style={who === k ? { background: 'hsl(var(--foreground))', color: 'hsl(var(--background))' } : {}}>{l}</button>)}</div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-[12px] font-semibold sm:col-span-2">{who === 'group' ? 'Person 1' : 'Service'}<select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={field} style={line}>{bookable.map((s) => <option key={s.id} value={s.id}>{svcLabel(s)}</option>)}</select></label>
          <label className="space-y-1 text-[12px] font-semibold">From<input type="date" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} className={`${field} block min-w-0 appearance-none text-left`} style={line} /></label>
          {who === 'one' && <label className="space-y-1 text-[12px] font-semibold sm:col-span-3">With<select value={staffId} onChange={(e) => setStaffId(e.target.value)} className={field} style={line}><option value="any">Anyone who does it</option>{qualified.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        </div>

        {who === 'one' && <div className="mt-3 space-y-3">
          {addOns.length > 0 && <div className="space-y-1.5"><p className="text-[12px] font-semibold">Add-ons</p><div className="flex flex-wrap gap-2">{addOns.map((a: any) => { const on = adds.includes(a.id); return <button key={a.id} type="button" aria-pressed={on} onClick={() => setAdds(on ? adds.filter((x) => x !== a.id) : [...adds, a.id])} className={chipCls} style={chip(on)}>{a.name}{a.duration ? `, ${a.duration} minutes` : ''}</button>; })}</div></div>}
          <div className="space-y-1.5"><p className="text-[12px] font-semibold">When</p><div className="flex flex-wrap gap-2" role="group" aria-label="When">{WHEN.map(([k, l]) => <button key={k} type="button" aria-pressed={when === k} onClick={() => setWhen(k)} className={chipCls} style={chip(when === k)}>{l}</button>)}</div></div>
          <div className="space-y-1.5"><p className="text-[12px] font-semibold">Done by</p><div className="flex flex-wrap gap-2" role="group" aria-label="Done by">{DONE.map(([k, l]) => <button key={k} type="button" aria-pressed={done === k} onClick={() => setDone(k)} className={chipCls} style={chip(done === k)}>{l}</button>)}</div></div>
          <p className="text-[13px]" style={muted}>About {lengthWords(length)}{staffId !== 'any' && names[staffId] ? `, with ${String(names[staffId]).split(' ')[0]}` : ''}.</p>
        </div>}

        <div className="mt-4 space-y-3" aria-live="polite">
          {busy && <p className="text-[14px]" style={muted}>Looking ahead…</p>}
          {error && <p className="text-[14px]" style={{ color: 'var(--warn, #b45309)' }}>{error}</p>}

          {who === 'one' && days && !busy && <>
            {!days.some((d) => d.fits.length) && <p className="text-[14px]" style={muted}>Nothing fits everything in the next six weeks{days.some((d) => d.close.length) ? '. The days marked Close have a time with one thing different.' : `${staffId !== 'any' ? '. Try anyone who does it' : ''}${when !== 'any' || done !== 'none' ? ', or loosen when and done by' : ''}.`}</p>}
            <div className="grid grid-cols-7 gap-1.5" aria-label="Six weeks">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d} className="text-center text-[12px] font-semibold" style={muted}>{d}</span>)}
              {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
              {days.map((d) => { const on = sel === d.date; const off = !d.fits.length && !d.close.length; const word = d.open === 0 ? 'None' : d.fits.length ? `${d.fits.length} fit` : d.close.length ? 'Close' : 'No fit'; return (
                <button key={d.date} type="button" aria-pressed={on} disabled={off} onClick={() => setSel(d.date)}
                  aria-label={`${format(asDate(d.date), 'EEEE, MMMM d')}: ${d.open === 0 ? 'closed or full' : d.fits.length ? `${d.fits.length} fit` : d.close.length ? 'close options only' : 'nothing fits'}`}
                  className="flex min-h-[52px] flex-col items-center justify-center rounded-xl text-[13px]"
                  style={on ? { background: 'hsl(var(--foreground))', color: 'hsl(var(--background))' } : off ? { color: 'hsl(var(--muted-foreground))', opacity: 0.55 } : d.fits.length ? { background: 'hsl(var(--secondary))' } : { border: '1px dashed hsl(var(--border))' }}>
                  <span className="font-semibold">{asDate(d.date).getDate()}</span><span className="text-[12px]">{word}</span></button>); })}
            </div>

            {sel && <div className="space-y-3 rounded-2xl p-3" style={{ background: 'hsl(var(--secondary))' }}>
              <p className="text-[15px] font-semibold">{format(asDate(sel), 'EEEE, MMMM d')}</p>
              {staffId === 'any' && turns && turns.day === sel && <p className="text-[13.5px] leading-snug" role="note">{turns.next[0]
                ? <>Today goes by turns. <b>{String(turns.next[0].name).split(' ')[0]}</b> is next: {turns.next[0].why.charAt(0).toLowerCase() + turns.next[0].why.slice(1)}{turns.next[1] ? `, then ${String(turns.next[1].name).split(' ')[0]}` : ''}. Each time is with whoever’s next of those free then.</>
                : <>Today goes by turns. No one is free right now; each time is with whoever’s next of those free then.</>}</p>}
              {ranked && <>
                <div className="rounded-xl p-3 text-[14px] leading-relaxed" style={{ background: 'var(--surface-soft)' }}><span className="block text-[12px] font-semibold" style={muted}>What to say</span>{sayLine(asDate(sel), ranked.fits, length)}</div>
                {ranked.fits.length > 0 && <div className="space-y-2">{(more ? ranked.fits : ranked.fits.slice(0, 6)).map((o) => (
                  <button key={o.time + o.staffId} type="button" onClick={() => book(o)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left" style={{ background: 'var(--surface-soft)' }}>
                    <span className="flex flex-col"><span className="text-[15px] font-semibold">{o.label} to {o.end}</span><span className="text-[13px]" style={muted}>{o.why}{o.others > 0 ? `, or ${o.others} more` : ''}</span></span>
                    <span className="shrink-0 text-[14px] font-semibold">Book</span></button>))}
                  {ranked.fits.length > 6 && !more && <button type="button" onClick={() => setMore(true)} className="min-h-11 px-1 text-[14px] font-semibold" style={muted}>Show all {ranked.fits.length}</button>}
                </div>}
                {ranked.close.length > 0 && <div className="space-y-2"><p className="text-[12px] font-semibold" style={muted}>Close, one thing different</p>{ranked.close.map((o) => (
                  <button key={o.time + o.staffId} type="button" onClick={() => book(o)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left" style={{ background: 'var(--surface-soft)', border: '1px dashed hsl(var(--border))' }}>
                    <span className="flex flex-col"><span className="flex flex-wrap items-center gap-2"><span className="text-[15px] font-semibold">{o.label} to {o.end}</span><span className="rounded-full px-2 py-0.5 text-[12px] font-semibold" style={{ background: 'hsl(var(--secondary))' }}>{TAG[o.kind]}</span></span><span className="text-[13px]" style={muted}>{o.why}</span></span>
                    <span className="shrink-0 text-[14px] font-semibold">Book</span></button>))}</div>}
              </>}
            </div>}
          </>}

          {who === 'group' && <div className="space-y-2">{people.map((sid, i) => (
            <div key={i} className="flex items-end gap-2"><label className="flex-1 space-y-1 text-[12px] font-semibold">Person {i + 2}<select value={sid} onChange={(e) => setPeople(people.map((x, j) => (j === i ? e.target.value : x)))} className={field} style={line}>{bookable.map((s) => <option key={s.id} value={s.id}>{svcLabel(s)}</option>)}</select></label>
              <button type="button" onClick={() => setPeople(people.filter((_, j) => j !== i))} aria-label={`Remove person ${i + 2}`} className="h-11 rounded-full px-3 text-[13px]" style={muted}>Remove</button></div>))}
            {people.length < 11 && <button type="button" onClick={() => setPeople([...people, serviceId])} className="h-11 rounded-full px-4 text-[13px] font-semibold" style={{ background: 'hsl(var(--secondary))' }}>Add a person</button>}
            <p className="text-[12px]" style={muted}>Everyone starts together, each with a different provider.</p>
            {groupResult && !busy && !groupResult.length && <p className="text-[14px]" style={muted}>No time in the next six weeks when everyone can start together. Try fewer people, or book them back to back.</p>}
            {[...groupByDay.entries()].map(([d, list]) => (
              <div key={d}><p className="mb-1.5 text-[13px] font-semibold">{format(asDate(d), 'EEEE, MMMM d')}</p>
                <div className="space-y-2">{list.map((o: any) => (
                  <button key={o.time} type="button" onClick={() => onBookGroup?.({ date: asDate(d), time: o.time, people: o.assignment.map((a: any) => ({ serviceId: a.serviceId, staffId: a.staffId })) })} className="block min-h-11 w-full rounded-2xl p-3 text-left text-[14px]" style={{ background: 'hsl(var(--secondary))' }}>
                    <b>{o.label || o.time}</b> <span style={muted}>{o.assignment.map((a: any) => `${bookable.find((s) => s.id === a.serviceId)?.name || 'Service'} with ${String(a.staffName || 'someone').split(' ')[0]}`).join(', ')}</span></button>))}</div></div>))}
          </div>}
        </div>
      </div>
    </div>);
}
