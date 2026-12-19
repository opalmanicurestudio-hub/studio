'use client';
// src/components/turns/TurnsView.tsx — TURNS (canvas TM-02): the day's turn sheet for managers and the front desk, through
// api/turns (lib/turns-server). Any day, today by default; refreshed every half minute and when the screen comes back.
// Managers set the turn rules (on or off, one each, by the ticket in bands or by the dollar, and how a client who asked
// for someone by name counts) and change someone's turns by hand with a reason, kept beside the day.
// The Turns page is this; the front desk opens it over the line from its turns rail's Full sheet (canvas DK-01, D3),
// with a way back (onClose) and without listening for the ticket scanner, which the desk already does.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { useTenant } from '@/context/TenantContext';
import { useToast } from '@/hooks/use-toast';
import { SettingsStyle } from '@/components/settings/settings-style';
import { TurnSheet, CellDetail, ActivityFeed, TURNS_CSS, type TurnDay } from '@/components/turns/TurnSheet';
import { TurnPrint, type TurnPrintJob } from '@/components/turns/TurnPrint';
import { VisitTicket } from '@/components/visit/VisitTicket';
import { printVisitTicket } from '@/lib/visit-ticket-print';
import { useWedgeScanner } from '@/lib/use-wedge-scanner';
import { parseScan } from '@/lib/scan-codes';
import { STAFF_LANGS, deviceStaffLang, setDeviceStaffLang, staffLangOf, type StaffLang } from '@/lib/staff-words';
import { DEFAULT_TURN_RULES, bandsFromPrices, turnsFor, turnWords, type TurnBand, type TurnCell, type TurnRow, type TurnRules } from '@/lib/turns';
import { useInventory } from '@/context/InventoryContext';

const muted = { color: 'var(--muted)' } as React.CSSProperties;
const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold disabled:opacity-50';
const solid = { background: 'var(--ink)', color: 'var(--paper)' } as React.CSSProperties;
const soft = { background: 'var(--soft)' } as React.CSSProperties;
const field = 'h-11 rounded-xl px-3 text-[15px] bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]';

function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  React.useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" style={{ background: 'rgba(22,23,26,.38)' }} onClick={onClose}>
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] p-5 sm:rounded-[28px]" style={{ background: 'var(--card)', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }} onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3"><p className="text-[22px] font-semibold tracking-[-0.02em]">{label}</p>
          <button type="button" onClick={onClose} className={btn} style={soft}>Close</button></div>
        {children}
      </div>
    </div>);
}

const STEPS = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];
/** The menu's services with a price, for working out the bands (board RX-03, T1): the business's own, bookable, not add-ons. */
export function pricedServices(services: any[]): { id: string; name: string; price: number }[] {
  return (services || []).filter((x: any) => x && x.isActive !== false && x.status !== 'archived' && x.type !== 'addon' && !x.isAddon && !x.renterProviderId && !x.renterId && x.ownerType !== 'renter' && Number(x.price) > 0)
    .map((x: any) => ({ id: String(x.id), name: String(x.name || 'Service'), price: Math.round(Number(x.price) * 100) / 100 })).sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
}
const usd0 = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export function RulesForm({ start, busy, onSave, services = [] }: { start: TurnRules; busy: boolean; onSave: (r: TurnRules) => void; services?: any[] }) {
  const [r, setR] = React.useState<TurnRules>(start);
  // Bands from the menu's prices (RX-03 T1): filled in to check; nothing is saved until Save the rules.
  const priced = React.useMemo(() => pricedServices(services), [services]);
  const [worked, setWorked] = React.useState<{ base: number; common: boolean } | null>(null);
  const work = () => { const w = bandsFromPrices(priced.map((x) => x.price)); if (!w) return; setR((x) => ({ ...x, method: 'ticket', bands: w.bands })); setWorked({ base: w.base, common: w.common }); };
  const setBand = (i: number, b: Partial<TurnBand>) => setR((x) => ({ ...x, bands: x.bands.map((y, k) => (k === i ? { ...y, ...b } : y)) }));
  const seg = <T extends string | number>(opts: [T, string][], on: T, set: (v: T) => void, label: string) => (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-full p-1" style={soft}>
      {opts.map(([v, l]) => <button key={String(v)} type="button" role="radio" aria-checked={on === v} onClick={() => set(v)} className="min-h-[44px] flex-1 rounded-full px-3 text-[14px] font-semibold" style={on === v ? { background: 'var(--card)', color: 'var(--ink)' } : muted}>{l}</button>)}
    </div>);
  return (
    <div className="flex flex-col gap-4">
      <label className="flex min-h-[56px] items-center justify-between gap-3 rounded-2xl px-4" style={{ border: '1px solid var(--line)' }}>
        <span><span className="block text-[15px] font-semibold">Keep turns</span><span className="block text-[13px]" style={muted}>The day’s sheet from every visit, and anyone available goes to whoever’s next: online, walk-ins and the desk</span></span>
        <input type="checkbox" checked={r.on} onChange={(e) => setR({ ...r, on: e.target.checked })} className="h-6 w-6" />
      </label>
      <div className="flex flex-col gap-2"><p className="text-[13px] font-semibold" style={muted}>How turns are counted</p>
        {seg<TurnRules['method']>([['each', 'One each'], ['ticket', 'By the ticket'], ['dollar', 'By the dollar']], r.method, (v) => setR({ ...r, method: v }), 'How turns are counted')}</div>
      {r.method === 'ticket' && priced.length > 0 && <div className="flex flex-col gap-2 rounded-2xl p-4" style={{ border: '1.5px solid var(--line)' }}>
        <div className="flex items-center justify-between gap-3"><span className="text-[15px] font-semibold">From your prices</span>
          <button type="button" onClick={work} className={btn} style={solid}>{worked ? 'Work them out again' : 'Work them out'}</button></div>
        <p className="text-[13px] leading-snug" style={muted}>{worked
          ? `Your ${worked.common ? 'most common' : 'middle'} price, ${usd0(worked.base)}, is one turn, and each service gets the nearest half turn for its price. Check the bands below, then save.`
          : 'Fills in the bands from your menu: your most common price is one turn, and each service gets the nearest half turn for its price. Nothing changes until you save.'}</p>
      </div>}
      {r.method === 'ticket' && <div className="rounded-2xl px-4 py-1" style={{ border: '1px solid var(--line)' }}>
        {r.bands.map((b, i) => (
          <div key={i} className="flex min-h-[52px] items-center gap-2" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
            {i === r.bands.length - 1
              ? <span className="flex-1 text-[14.5px]">{i === 0 ? 'Any ticket' : `Above $${r.bands[i - 1].upTo}`}</span>
              : <label className="flex flex-1 items-center gap-2 text-[14.5px]">Up to $<input type="number" inputMode="decimal" min={0} step="0.01" value={b.upTo ?? ''} onChange={(e) => setBand(i, { upTo: e.target.value === '' ? 0 : Number(e.target.value) })} className={`${field} w-[96px]`} style={{ border: '1px solid var(--line)' }} aria-label={`Band ${i + 1}, up to`} /></label>}
            <select value={b.turns} onChange={(e) => setBand(i, { turns: Number(e.target.value) })} className={`${field} w-[110px]`} style={{ border: '1px solid var(--line)' }} aria-label={`Band ${i + 1}, turns`}>
              {STEPS.map((s) => <option key={s} value={s}>{turnWords(s)}</option>)}
            </select>
            {r.bands.length > 1 && i < r.bands.length - 1 && <button type="button" onClick={() => setR({ ...r, bands: r.bands.filter((_, k) => k !== i) })} className={btn} style={soft} aria-label={`Take out band ${i + 1}`}>Take out</button>}
          </div>))}
        {r.bands.length < 8 && <button type="button" onClick={() => setR({ ...r, bands: [...r.bands.slice(0, -1), { upTo: Number(r.bands[r.bands.length - 2]?.upTo ?? 0) + 50, turns: 1 }, r.bands[r.bands.length - 1]] })} className={`${btn} my-2`} style={soft}>Add a band</button>}
      </div>}
      {r.method === 'ticket' && worked && <div className="rounded-2xl px-4 py-2" style={{ border: '1px solid var(--line)' }} aria-label="What each service counts">
        <p className="py-1 text-[13px] font-semibold" style={muted}>What each service counts, by these bands</p>
        {priced.map((x, i) => <div key={x.id} className="flex min-h-[44px] items-center gap-3 text-[14.5px]" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
          <span className="min-w-0 flex-1 truncate">{x.name}</span><span className="tabular-nums" style={muted}>{usd0(x.price)}</span>
          <span className="w-[86px] text-right font-semibold">{turnWords(turnsFor(x.price, r))}</span></div>)}
        <p className="py-1 text-[12.5px]" style={muted}>A ticket with add-ons counts its total{r.addOnsCount ? '' : ' without them'}, as now. Prices you change later don’t move the bands.</p>
      </div>}
      {r.method === 'dollar' && <label className="flex items-center gap-2 text-[14.5px]">A turn for every $<input type="number" inputMode="decimal" min={1} value={r.dollarPerTurn} onChange={(e) => setR({ ...r, dollarPerTurn: Number(e.target.value) || 1 })} className={`${field} w-[96px]`} style={{ border: '1px solid var(--line)' }} /></label>}
      <div className="flex flex-col gap-2"><p className="text-[13px] font-semibold" style={muted}>A client who asks for someone by name</p>
        {seg<0 | 0.5 | 1>([[0, 'No turn'], [0.5, 'Half'], [1, 'Full']], r.asked, (v) => setR({ ...r, asked: v }), 'A client who asks for someone by name')}</div>
      <div className="flex flex-col gap-2"><p className="text-[13px] font-semibold" style={muted}>Someone who can’t take a client they’re given (a skip)</p>
        {seg<0 | 0.5 | 1>([[0, 'Keeps their place'], [0.5, 'Half a turn'], [1, 'A full turn']], r.skip, (v) => setR({ ...r, skip: v }), 'Someone who can’t take a client they’re given')}</div>
      <label className="flex min-h-[56px] items-center justify-between gap-3 rounded-2xl px-4" style={{ border: '1px solid var(--line)' }}>
        <span><span className="block text-[15px] font-semibold">Add-ons count toward the ticket</span><span className="block text-[13px]" style={muted}>Art, repairs, removal</span></span>
        <input type="checkbox" checked={r.addOnsCount} onChange={(e) => setR({ ...r, addOnsCount: e.target.checked })} className="h-6 w-6" />
      </label>
      <button type="button" onClick={() => onSave(r)} disabled={busy} className={`${btn} min-h-[48px]`} style={solid}>{busy ? 'Saving' : 'Save the rules'}</button>
    </div>);
}

function RowDetail({ row, canManage, closed, busy, onAdjust, onStatement }: { row: TurnRow; canManage: boolean; closed: boolean; busy: boolean; onAdjust: (delta: number, reason: string) => void; onStatement: () => void }) {
  const [delta, setDelta] = React.useState(0.5); const [reason, setReason] = React.useState('');
  const t = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[15px]">{t(row.turns)} {row.turns === 1 ? 'turn' : 'turns'} today: {t(row.finished)} finished{row.going ? `, ${t(row.going)} going` : ''}.</p>
      {row.adjustments.length > 0 && <div className="rounded-2xl px-4 py-1" style={{ border: '1px solid var(--line)' }}>
        {row.adjustments.map((a) => <div key={a.id} className="py-2 text-[14px]" style={{ borderTop: '1px solid var(--line)' }}><span className="font-semibold">{a.delta > 0 ? '+' : '−'}{t(Math.abs(a.delta))}</span> by {a.by}: {a.reason}</div>)}
      </div>}
      <button type="button" onClick={onStatement} className={btn} style={{ background: 'var(--soft)' }}>Print {row.name.split(' ')[0]}’s statement</button>
      {canManage && closed && <p className="rounded-2xl px-4 py-3 text-[14px]" style={soft}>This day is closed. Reopen it to change turns.</p>}
      {canManage && !closed && <div className="flex flex-col gap-2 rounded-2xl p-4" style={soft}>
        <p className="text-[15px] font-semibold">Change their turns</p>
        <div className="flex flex-wrap gap-2">{[-1, -0.5, 0.5, 1].map((v) => <button key={v} type="button" aria-pressed={delta === v} onClick={() => setDelta(v)} className={btn} style={delta === v ? solid : { background: 'var(--card)' }}>{v > 0 ? `Add ${t(v)}` : `Take off ${t(-v)}`}</button>)}</div>
        <label className="flex flex-col gap-1 text-[13px]" style={muted}>Why<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Added a repair at checkout" className={field} style={{ border: '1px solid var(--line)', color: 'var(--ink)', background: 'var(--card)' }} /></label>
        <button type="button" onClick={() => onAdjust(delta, reason)} disabled={busy || reason.trim().length < 3} className={btn} style={solid}>{busy ? 'Saving' : 'Save the change'}</button>
        <p className="text-[12.5px]" style={muted}>Kept on the day’s record with your name and why. The visits themselves don’t change.</p>
      </div>}
    </div>);
}

type RollPerson = { id: string; name: string; clockedIn: boolean; working: boolean; roll: { here: boolean; at: string; by: string } | null; stationId?: string | null; usualId?: string | null };
type Room = { id: string; name: string };
function RollCall({ team, zone, busy, onMark, rooms = [], onStation }: { team: RollPerson[]; zone: string; busy: boolean; onMark: (id: string, here: boolean) => void; rooms?: Room[]; onStation?: (id: string, stationId: string | null) => void }) {
  const roomName = (id: string | null | undefined) => rooms.find((r) => r.id === id)?.name || '';
  const tm = (iso: string) => { try { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone }); } catch { return ''; } };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14px]" style={muted}>Who’s here today, for anyone who doesn’t clock in. Marked here, they’re in line from then, so the order follows who came in first. Clocking in or out still decides for anyone who does.{rooms.length > 0 && onStation ? ' And where each person is today: their usual station unless you pick another; the lobby wall says the one that applies.' : ''}</p>
      {team.length === 0 && <p className="text-[14px]" style={muted}>Nobody on the team takes walk-ins yet.</p>}
      {team.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-2xl px-4 py-3" style={{ border: '1px solid var(--line)' }}>
          <div className="mr-auto min-w-0"><p className="text-[15px] font-semibold">{p.name}</p>
            <p className="text-[13px]" style={muted}>{p.clockedIn ? 'Clocked in, the time clock decides' : p.roll ? `${p.roll.here ? 'Here' : 'Out today'}, marked by ${p.roll.by.split(' ')[0]} at ${tm(p.roll.at)}` : p.working ? 'On today’s schedule' : 'Not on today’s schedule'}</p></div>
          {!p.clockedIn && <div role="radiogroup" aria-label={`${p.name} today`} className="flex gap-1.5">
            {([[true, 'Here'], [false, 'Out today']] as const).map(([v, l]) => <button key={l} type="button" role="radio" aria-checked={p.roll?.here === v} disabled={busy} onClick={() => onMark(p.id, v)}
              className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold disabled:opacity-50" style={p.roll?.here === v ? solid : { background: 'var(--soft)', color: 'var(--ink)' }}>{l}</button>)}
          </div>}
          {rooms.length > 0 && onStation && (p.clockedIn || p.roll?.here !== false) && <div role="radiogroup" aria-label={`${p.name}’s station today`} className="flex w-full flex-wrap items-center gap-1.5 pt-1">
            <span className="mr-1 text-[13px]" style={muted}>Station today</span>
            {(() => { const today = p.stationId && roomName(p.stationId) ? p.stationId : null; const usual = p.usualId && roomName(p.usualId) ? p.usualId : null;
              const chips: [string | null, string][] = [[null, usual ? `Usual, ${roomName(usual)}` : 'None'], ...rooms.filter((r) => r.id !== usual).map((r) => [r.id, r.name] as [string, string])];
              return chips.map(([id, label]) => { const on = (today || null) === id;
                return <button key={id || 'usual'} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => onStation(p.id, id)}
                  className="min-h-[44px] min-w-[44px] rounded-full px-3 text-[14px] font-semibold disabled:opacity-50" style={on ? solid : { background: 'var(--soft)', color: 'var(--ink)' }}>{label}</button>; }); })()}
          </div>}
        </div>))}
    </div>);
}

function CloseDay({ d, busy, onClose }: { d: any; busy: boolean; onClose: () => void }) {
  const c = d.check || { open: 0, withClient: 0, names: [], turns: 0, people: 0 };
  const t = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[15px]">{t(c.turns)} {c.turns === 1 ? 'turn' : 'turns'} for {c.people} {c.people === 1 ? 'person' : 'people'}.</p>
      {c.open > 0 ? <p className="rounded-2xl px-4 py-3 text-[14px]" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>{c.open} {c.open === 1 ? 'visit isn’t' : 'visits aren’t'} finished yet ({c.names.join(', ')}). Check them out first if they happened, or close anyway and they stay as they are on the sheet.</p>
        : <p className="rounded-2xl px-4 py-3 text-[14px]" style={soft}>Every visit is finished.</p>}
      <p className="text-[13.5px]" style={muted}>Closing keeps the sheet, the rules and the activity as they are now. Changes to visits afterward don’t move it, and turns can’t be changed by hand until a manager reopens it.</p>
      <button type="button" onClick={onClose} disabled={busy} className={`${btn} min-h-[48px]`} style={solid}>{busy ? 'Closing' : 'Close the day'}</button>
    </div>);
}

function Reopen({ busy, onReopen }: { busy: boolean; onReopen: (reason: string) => void }) {
  const [reason, setReason] = React.useState('');
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14px]" style={muted}>The sheet is worked out from the visits again, and turns can be changed by hand. Kept on the day’s record with why.</p>
      <label className="flex flex-col gap-1 text-[13px]" style={muted}>Why<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="A visit was checked out late" className={field} style={{ border: '1px solid var(--line)', color: 'var(--ink)', background: 'var(--card)' }} /></label>
      <button type="button" onClick={() => onReopen(reason)} disabled={busy || reason.trim().length < 3} className={btn} style={solid}>{busy ? 'Reopening' : 'Reopen the day'}</button>
    </div>);
}

export function TurnsView({ onClose, scan = true }: { onClose?: () => void; scan?: boolean } = {}) {
  const { selectedTenant } = useTenant() as any;
  const inv: any = useInventory(); const invServices: any[] = inv?.services || [];   // (the menu, for working out turn bands)
  const tenantId: string | null = selectedTenant?.id || null;
  const { toast } = useToast();
  const [day, setDay] = React.useState('');
  const [d, setD] = React.useState<TurnDay | null>(null); const [err, setErr] = React.useState('');
  const [cell, setCell] = React.useState<{ row: TurnRow; c: TurnCell } | null>(null); const [row, setRow] = React.useState<TurnRow | null>(null);
  const [printJob, setPrintJob] = React.useState<TurnPrintJob | null>(null);
  const [rules, setRules] = React.useState(false); const [busy, setBusy] = React.useState(false);
  const [sheet, setSheet] = React.useState<'' | 'roll' | 'close' | 'reopen'>('');
  // (The language this device prints tickets and the day in, kept on the device; a statement prints in its person's.)
  const [lang, setLang] = React.useState<StaffLang>('en'); React.useEffect(() => { setLang(deviceStaffLang()); }, []);
  const [visit, setVisit] = React.useState<{ id: string; row: TurnRow; c: TurnCell } | null>(null); const [code, setCode] = React.useState('');
  const [hi, setHi] = React.useState<string | null>(null); const [updatedAt, setUpdatedAt] = React.useState<Date | null>(null);
  const call = React.useCallback(async (body: any) => {
    const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
    return fetch('/api/turns', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, ...body }) })
      .then((r) => r.json()).catch(() => ({ ok: false, error: 'No connection. Try again.' }));
  }, [tenantId]);
  const load = React.useCallback(async () => {
    if (!tenantId) return; const r = await call({ action: 'day', date: day || undefined });
    if (r?.ok) { setD(r); setErr(''); setUpdatedAt(new Date()); if (!day) setDay(r.day); } else setErr(r?.error || 'The turn sheet didn’t load. Try again.');
  }, [tenantId, day, call]);
  React.useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30000);
    const v = () => { if (document.visibilityState === 'visible') void load(); }; document.addEventListener('visibilitychange', v);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); }; }, [load]);
  const canManage = !!d?.canManage;
  // (Opened from Settings, Your tools, Turns: the rules open by themselves, once, for someone who can change them.)
  const askedRules = React.useRef(false);
  React.useEffect(() => { if (askedRules.current || !canManage || typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('rules') === '1') { askedRules.current = true; setRules(true); } }, [canManage]);
  const saveRules = async (r: TurnRules) => { setBusy(true); const x = await call({ action: 'rules', rules: r }); setBusy(false);
    if (!x?.ok) { toast({ variant: 'destructive', title: x?.error || 'The rules didn’t save. Try again.' }); return; }
    toast({ title: x.rules.on ? 'Turn rules saved' : 'Turns are off' }); setRules(false); await load(); };
  const adjust = async (delta: number, reason: string) => { if (!row || !d) return; setBusy(true); const x = await call({ action: 'adjust', date: d.day, staffId: row.staffId, delta, reason }); setBusy(false);
    if (!x?.ok) { toast({ variant: 'destructive', title: x?.error || 'That didn’t save. Try again.' }); return; }
    toast({ title: 'Turns changed', description: 'Kept on the day’s record with why.' }); setRow(null); await load(); };
  const act = async (body: any, done: string) => { setBusy(true); const x = await call(body); setBusy(false);
    if (!x?.ok) { toast({ variant: 'destructive', title: x?.error || 'That didn’t save. Try again.' }); return false; }
    toast({ title: done }); await load(); return true; };
  const dd: any = d;
  const visitId = (c: TurnCell) => String(c.id).split(':')[0];
  const printTicket = (c: TurnCell) => { void printVisitTicket(String(tenantId), visitId(c), { size: 'studio', lang }).then((e) => { if (e) toast({ variant: 'destructive', title: e }); }); };
  // (A ticket's code, scanned or typed: that visit opens, with whose turn it was.)
  const find = (raw: string) => {
    if (!d) return false; const p = parseScan(raw); const v = p.kind === 'code' ? p.value.toUpperCase() : '';
    const hit = v ? d.rows.flatMap((r) => r.cells.filter((c) => !c.addOn && c.code === v).map((c) => ({ row: r, c }))) [0] : null;
    if (hit) { setCell(null); setRow(null); setVisit({ id: visitId(hit.c), row: hit.row, c: hit.c }); setCode(''); return true; }
    toast({ variant: 'destructive', title: 'That ticket isn’t on this day’s turns', description: 'Pick its day above, or open it from the desk.' }); return false;
  };
  useWedgeScanner((v) => { find(v); }, scan && !!d && d.rules.on && !rules && !sheet, { layer: 'background' });
  // (Over the desk: Escape goes back to the line, unless one of this view's own sheets is open; that closes first.)
  React.useEffect(() => { if (!onClose) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !cell && !visit && !row && !sheet && !rules) onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose, cell, visit, row, sheet, rules]);
  const deskTools = d && d.rules.on && (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {dd.closed ? <span className="mr-auto min-w-0 text-[14px]">Closed by {String(dd.closed.by).split(' ')[0]} at {new Date(dd.closed.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: d.zone })}. The sheet is kept as it was{d.day === d.today ? '. The line keeps going, and visits after that show once it’s reopened.' : '.'}</span>
        : <span className="mr-auto" />}
      {d.day === d.today && <button type="button" onClick={() => setSheet('roll')} className={btn} style={{ background: 'var(--soft)' }}>Roll call</button>}
      {d.day === d.today && <a href="/turns/board" target="_blank" rel="noreferrer" className={btn} style={{ background: 'var(--soft)', color: 'var(--ink)' }}>Wall board</a>}
      <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) find(code); }} className="flex items-center gap-1">
        <input value={code} onChange={(e) => setCode(e.target.value.slice(0, 40))} data-scan-field placeholder="Ticket code" aria-label="Find a visit by its ticket code" className="min-h-[44px] w-[132px] rounded-full px-4 text-[14px]" style={{ border: '1px solid var(--line)', background: 'var(--card)', color: 'var(--ink)' }} />
      </form>
      <label className="flex items-center gap-2 text-[13px]" style={muted}>Prints in
        <select value={lang} onChange={(e) => { const l = staffLangOf(e.target.value); setLang(l); setDeviceStaffLang(l); }} className="min-h-[44px] rounded-full px-3 text-[14px] font-semibold" style={{ border: '1px solid var(--line)', background: 'var(--card)', color: 'var(--ink)' }}>
          {STAFF_LANGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select></label>
      {canManage && !dd.closed && d.day <= d.today && <button type="button" onClick={() => setSheet('close')} className={btn} style={{ background: 'var(--soft)' }}>Close the day</button>}
      {canManage && dd.closed && <button type="button" onClick={() => setSheet('reopen')} className={btn} style={{ background: 'var(--soft)' }}>Reopen</button>}
    </div>);
  return (
    <div className="cf-settings cf-turns min-h-full w-full" style={{ background: 'var(--paper)' }}>
      <SettingsStyle /><style>{TURNS_CSS}</style>
      <div className="mx-auto w-full max-w-[1800px] p-4 md:p-6">
        {onClose && <div className="mb-3 flex items-center gap-2"><span className="mr-auto text-[13px]" style={muted}>Over the front desk</span>
          <button type="button" onClick={onClose} className={btn} style={solid}>Back to the desk</button></div>}
        {err && !d && <p role="alert" className="rounded-2xl px-4 py-4 text-[14px]" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>{err}</p>}
        {!d && !err && <p className="text-[14px]" style={muted}>Opening the turn sheet…</p>}
        {d && !d.rules.on && <div className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3" style={soft}>
          <span className="min-w-0 flex-1 text-[14px]">Turns are off. Turn them on to keep the day’s sheet from every visit, and to send each client who didn’t ask for anyone to whoever’s next: booked online, walking in or at the desk.</span>
          {canManage && <button type="button" onClick={() => setRules(true)} className={btn} style={solid}>Set up turns</button>}
        </div>}
        {deskTools}
        {d && <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0"><TurnSheet d={d} canManage={canManage} hi={hi} onDay={(x) => { setDay(x); setD(null); }} onOpenCell={(r, c) => setCell({ row: r, c })} onOpenRow={(r) => setRow(r)} onRules={canManage ? () => setRules(true) : undefined}
            onPrint={() => setPrintJob({ kind: 'day', lang })} onPrintSlip={() => setPrintJob({ kind: 'dayslip', lang })} /></div>
          <ActivityFeed d={d} updatedAt={updatedAt} className="xl:sticky xl:top-4" onPoint={setHi}
            onOpenCell={(id) => { const r = d.rows.find((x) => x.cells.some((c) => c.id === id)); const c = r?.cells.find((x) => x.id === id); if (r && c) setCell({ row: r, c }); }} />
        </div>}
      </div>
      {cell && d && <Sheet label="Turn" onClose={() => setCell(null)}><CellDetail c={cell.c} rules={d.rules} money={d.money} name={cell.row.name} zone={d.zone} onPrint={() => printTicket(cell.c)} onOpen={() => { setVisit({ id: visitId(cell.c), row: cell.row, c: cell.c }); setCell(null); }} /></Sheet>}
      {visit && d && tenantId && <Sheet label={visit.c.client || 'Visit'} onClose={() => setVisit(null)}>
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl px-4 py-3" style={visit.c.asked ? { border: '1.5px solid var(--ink)' } : { background: 'var(--ok-bg)' }}>
          <span className="mr-auto text-[15px] font-semibold">{visit.row.name.split(' ')[0]}, turn {visit.row.cells.findIndex((x) => x.id === visit.c.id) + 1}</span>
          <span className="text-[14px]">{turnWords(visit.c.turns)}, {visit.c.asked ? 'asked for by name' : 'given as a turn'}</span>
          <button type="button" onClick={() => printTicket(visit.c)} className={btn} style={{ background: 'var(--card)' }}>Print ticket</button>
        </div>
        <VisitTicket tenantId={tenantId} appointmentId={visit.id} onClose={() => setVisit(null)} />
      </Sheet>}
      {row && d && <Sheet label={row.name} onClose={() => setRow(null)}><RowDetail row={row} canManage={canManage && d.day <= d.today} closed={!!dd.closed} busy={busy} onAdjust={(dl, rs) => void adjust(dl, rs)}
        onStatement={() => setPrintJob({ kind: 'person', row, skips: (dd.skips || []).filter((s: any) => s.staffId === row.staffId), lang: dd.langs?.[row.staffId] || lang })} /></Sheet>}
      <TurnPrint job={printJob} d={d} business={String(selectedTenant?.name || selectedTenant?.businessName || 'Turns')} />
      {sheet === 'roll' && d && <Sheet label="Roll call" onClose={() => setSheet('')}><RollCall team={dd.rollTeam || []} zone={d.zone} busy={busy} onMark={(id, here) => void act({ action: 'roll', staffId: id, here }, here ? 'Marked here' : 'Marked out today')}
        rooms={dd.rooms || []} onStation={(id, stationId) => void act({ action: 'station', staffId: id, stationId }, 'Station set for today')} /></Sheet>}
      {sheet === 'close' && d && <Sheet label="Close the day" onClose={() => setSheet('')}><CloseDay d={dd} busy={busy} onClose={() => void act({ action: 'close', date: d.day }, 'The day is closed').then((ok) => ok && setSheet(''))} /></Sheet>}
      {sheet === 'reopen' && d && <Sheet label="Reopen the day" onClose={() => setSheet('')}><Reopen busy={busy} onReopen={(reason) => void act({ action: 'reopen', date: d.day, reason }, 'The day is open again').then((ok) => ok && setSheet(''))} /></Sheet>}
      {rules && d && <Sheet label="Turn rules" onClose={() => setRules(false)}><RulesForm start={d.rules.on ? d.rules : { ...(d.rules || DEFAULT_TURN_RULES), on: true }} busy={busy} onSave={(r) => void saveRules(r)} services={invServices} /></Sheet>}
    </div>);
}
