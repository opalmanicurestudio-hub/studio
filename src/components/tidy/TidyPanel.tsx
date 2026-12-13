'use client';
// src/components/tidy/TidyPanel.tsx — TIDY MY DAY (design canvas TD1). A provider's gaps waiting on their call, the
// ways to close a gap by moving their own clients up (with no new holes), what's being asked and how it went, and a
// light day that could be cleared. Used on the staff phone (Today — the signed-in provider's own day) and in the main
// app (Tidy my day — any provider, for managers). /api/tidy, lib/tidy-server.
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';
import { offerModeFor, HOLD_ONE_MIN, WAVE_SOLO_MIN, WAVE_FROM_H, FIRST_BATCH } from '@/lib/waitlist-engine';

const INK = 'hsl(var(--foreground))', MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))', GREEN = '#1f7a4d', AMBER = '#b45309', BLUE = '#3d5a99';
const chip = (t: string, c = INK, bg = SOFT) => <span className="inline-flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-semibold" style={{ color: c, background: bg }}>{t}</span>;
const names = (ms: any[]) => (ms.length === 1 ? ms[0].name : ms.length === 2 ? `${ms[0].name} and ${ms[1].name}` : `${ms.length} clients`);

/** Before and after, to scale: who moves (blue), and where the free time ends up (green). */
function Strip({ day, plan, tz }: { day: any[]; plan: any; tz: string }) {
  if (!day?.length) return null;
  const lo = Math.min(...day.map((v) => v.start)), hi = Math.max(...day.map((v) => v.end), plan?.finishFrom || 0); const W = (n: number) => `${((n) / (hi - lo)) * 100}%`;
  const moved = new Map((plan?.moves || []).map((m: any) => [m.id, m]));
  const row = (after: boolean) => <div className="relative h-7 w-full rounded-lg" style={{ background: SOFT }}>
    {day.map((v) => { const m: any = moved.get(v.id); const s = after && m ? m.to : v.start; const len = v.end - v.start;
      return <span key={v.id + String(after)} className="absolute top-0 flex h-7 items-center overflow-hidden rounded-md px-1.5 text-[10.5px] font-semibold" style={{ left: W(s - lo), width: W(len), background: after && m ? '#e6ecf7' : '#fff', color: after && m ? BLUE : INK, border: `1px solid ${after && m ? '#c9d4ea' : LINE}` }}>{v.name}</span>; })}
    {after && plan && plan.freeAt === 'end' && <span className="absolute top-0 flex h-7 items-center rounded-md px-1.5 text-[10.5px] font-semibold" style={{ left: W(plan.finishTo - lo), width: W(plan.finishFrom - plan.finishTo), background: 'color-mix(in srgb, #1f7a4d 11%, transparent)', color: GREEN, border: '1px dashed #bfe0cc' }}>free</span>}
  </div>;
  return <div className="space-y-1.5"><div className="flex items-center gap-2 text-[11px]" style={{ color: MUTED }}><span className="w-10">now</span>{row(false)}</div>{plan && <div className="flex items-center gap-2 text-[11px]" style={{ color: MUTED }}><span className="w-10">after</span>{row(true)}</div>}</div>;
}

/** Anything that texts a client asks once more first, saying who is texted and what happens next. */
function AskFirst({ label, says, yes, busy, onYes, solid = true }: { label: string; says: string; yes: string; busy: boolean; onYes: () => void; solid?: boolean }) {
  const [open, setOpen] = React.useState(false); const words = React.useRef<HTMLParagraphElement>(null); const btn = React.useRef<HTMLButtonElement>(null); const back = React.useRef(false);
  React.useEffect(() => { if (open) words.current?.focus(); else if (back.current) { back.current = false; btn.current?.focus(); } }, [open]);
  if (!open) return <button ref={btn} type="button" disabled={busy} onClick={() => setOpen(true)} className={solid ? 'h-11 rounded-full px-5 text-[14px] font-semibold disabled:opacity-40' : 'h-11 rounded-full border bg-card px-4 text-[13.5px] font-semibold'} style={solid ? { background: INK, color: 'hsl(var(--background))' } : { borderColor: LINE }}>{label}</button>;
  return (
    <div role="group" aria-label={label} className="basis-full space-y-2 rounded-2xl p-3" style={{ background: SOFT }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.preventDefault(); e.stopPropagation(); back.current = true; setOpen(false); } }}>
      <p ref={words} tabIndex={-1} className="text-[13.5px] leading-relaxed outline-none">{says}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => { setOpen(false); onYes(); }} className="h-11 rounded-full px-5 text-[14px] font-semibold disabled:opacity-40" style={{ background: INK, color: 'hsl(var(--background))' }}>{yes}</button>
        <button type="button" disabled={busy} onClick={() => { back.current = true; setOpen(false); }} className="h-11 rounded-full border bg-card px-4 text-[13.5px] font-semibold" style={{ borderColor: LINE }}>Cancel</button>
      </div>
    </div>);
}
/** What offering an opening to the waitlist really does, by how far away it is (lib/waitlist-engine). */
const waitlistWords = (when: string, startIso: string, now = Date.now()) => {
  const start = Date.parse(String(startIso || '')); const lead = start - now; const mode = Number.isFinite(start) ? offerModeFor(start, now) : 'first';
  if (mode === 'desk') return { says: `${when} is too close for texts. It goes on the waitlist for the front desk to fill with someone who is here or nearby.`, yes: 'Put it on the waitlist', done: 'It’s on the waitlist for the front desk.' };
  if (mode === 'one') return { says: `Offer ${when} to your waitlist? The best match is texted first, and it’s theirs for ${HOLD_ONE_MIN} minutes before it goes to the next person.`, yes: 'Offer it', done: 'Offered to the waitlist.' };
  if (lead >= WAVE_FROM_H * 3600e3) return { says: `Offer ${when} to your waitlist? The best match is texted first and has ${WAVE_SOLO_MIN} minutes to take it. Then it goes to two people, then three, and the first to tap gets it.`, yes: 'Offer it', done: 'Offered to the waitlist.' };
  return { says: `Offer ${when} to your waitlist? Up to ${['no', 'one', 'two', 'three', 'four'][FIRST_BATCH] || FIRST_BATCH} people who fit are texted at once, and the first to tap gets it.`, yes: 'Offer it', done: 'Offered to the waitlist.' };
};
const askWords = (moves: any[]) => {
  const one = (m: any) => `${m.name} to ask if they can come at ${m.toLabel} instead of ${m.fromLabel}`;
  return moves.length === 1
    ? `Text ${one(moves[0])}? The new time is held while they decide. The text has a link to say yes or keep their time, and a yes is final.`
    : `Ask ${names(moves)}, one at a time: ${moves.map((m: any) => `${m.name} for ${m.toLabel} instead of ${m.fromLabel}`).join(', ')}? Each is texted only after the one before says yes. Each new time is held while they decide, and each yes is final.`;
};

export function TidyPanel({ tenantId, staffId, date, compact = false, onChanged, frameClassName, frameStyle, whose = null }: { tenantId: string; staffId?: string | null; date?: string | null; compact?: boolean; onChanged?: () => void;
  /** Someone else's day (a manager tidying it from the Calendar): their first name, so it says "Jo finishes", not "You finish". */ whose?: string | null;
  /** Where it sits on another page (Today's card): the frame goes around it only when there is something to show. */ frameClassName?: string; frameStyle?: React.CSSProperties }) {
  const [d, setD] = React.useState<any>(null); const [busy, setBusy] = React.useState(''); const [msg, setMsg] = React.useState<{ ok: boolean; t: string } | null>(null); const [more, setMore] = React.useState(false);
  const load = React.useCallback(async () => {
    if (!tenantId) return;
    if (!staffId) { setD(await payPost('/api/tidy', { tenantId, action: 'mine' })); return; }
    const [p, c, a] = await Promise.all([payPost('/api/tidy', { tenantId, action: 'plans', staffId, date }), payPost('/api/tidy', { tenantId, action: 'clear', staffId }), payPost('/api/tidy', { tenantId, action: 'asks' })]);
    setD({ ok: p.ok !== false, error: p.error, days: p.gap || p.asking?.length ? [p] : [], dayAll: p, clear: (c.days || []).slice(0, 3), asks: (a.asks || []).filter((x: any) => x.staffId === staffId), gaps: (a.gaps || []).filter((g: any) => g.staffId === staffId) });
  }, [tenantId, staffId, date]);
  React.useEffect(() => { void load(); const t = setInterval(() => void load(), 30000); return () => clearInterval(t); }, [load]);
  const act = async (body: any, ok: string) => { setBusy(JSON.stringify(body)); setMsg(null); const r = await payPost('/api/tidy', { tenantId, ...body }); setBusy(''); setMsg(r.ok ? { ok: true, t: ok } : { ok: false, t: r.error || 'That didn’t work.' }); await load(); onChanged?.(); };
  if (!d) return compact ? null : <p className="mt-4 text-[14px]" style={{ color: MUTED }}>Loading…</p>;
  if (!d.ok) return compact ? null : <p className="mt-4 text-[14px]" style={{ color: AMBER }}>{d.error}</p>;
  const live = (d.asks || []).filter((a: any) => a.status === 'asking'); const recent = (d.asks || []).filter((a: any) => a.status !== 'asking').slice(0, 3);
  const days = (d.days || []).filter((x: any) => x.gap && !(x.asking || []).length);
  const nothing = !d.gaps?.length && !days.length && !live.length && !recent.length && !d.clear?.length;
  if (compact && nothing) return null;
  const card = 'rounded-[18px] border bg-card p-4 space-y-3';
  return (
    <section className={`space-y-3 ${frameClassName || ''}`} style={{ color: INK, ...(frameStyle || {}) }} aria-label="Tidy my day">
      {compact && <div className="px-1"><h2 className="m-0 text-[18px] font-semibold">Tidy my day</h2><p className="text-[12.5px]" style={{ color: MUTED }}>Close a gap by moving your own clients up, without leaving a new one.</p></div>}
      {msg && <p className="px-1 text-[13.5px] font-semibold" style={{ color: msg.ok ? GREEN : AMBER }}>{msg.t}</p>}

      {(d.gaps || []).map((g: any) => <div key={g.id} className={card} style={{ borderColor: '#fde7cf', background: '#fff7ed' }}>
        <div><p className="text-[16px] font-bold">{g.when} is free</p><p className="text-[12.5px]" style={{ color: MUTED }}>A cancellation left {g.minutes} minutes free. It goes to the waitlist at {g.until} unless you choose.</p></div>
        <div className="flex flex-wrap gap-2">
          <AskFirst label="Offer it to the waitlist" solid={false} yes={waitlistWords(g.when, g.date).yes} busy={!!busy} onYes={() => act({ action: 'decide', openingId: g.id, choice: 'waitlist' }, waitlistWords(g.when, g.date).done)}
            says={waitlistWords(g.when, g.date).says} />
          <button type="button" disabled={!!busy} onClick={() => act({ action: 'decide', openingId: g.id, choice: 'leave' }, 'Left free.')} className="h-11 px-2 text-[13px] underline" style={{ color: MUTED }}>Leave it free</button></div>
        {g.plans ? <p className="text-[12.5px]" style={{ color: GREEN }}>{whose ? `Or tidy ${whose}’s day below, and ${whose} finishes at ${g.finish}.` : `Or tidy your day below and finish at ${g.finish}.`}</p> : <p className="text-[12.5px]" style={{ color: MUTED }}>Nobody can move up to close it without leaving another gap.</p>}
      </div>)}

      {live.map((a: any) => <div key={a.id} className={card} style={{ borderColor: '#f1d6b0', background: '#fffaf3' }}>
        <div className="flex items-start justify-between gap-2"><div><p className="text-[15px] font-bold">{a.oneAtATime ? `Asking ${a.moves.find((m: any) => m.asking)?.name || names(a.moves)}, waiting for an answer` : `Asked ${names(a.moves)}, waiting`}</p><p className="text-[12.5px]" style={{ color: MUTED }}>Answer by {new Date(a.deadline).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(a.tz ? { timeZone: a.tz } : {}) })}. {a.oneAtATime ? 'Their new time is held, so nobody else can book it.' : 'Their new times are held, so nobody else can book them.'}</p></div>
          <button type="button" disabled={!!busy} onClick={() => act({ action: 'cancel', askId: a.id }, a.moves.some((m: any) => m.moved) ? 'Stopped. Anyone who already moved keeps the new time.' : 'Canceled. Nobody was moved.')} className="min-h-[44px] px-1 text-[12.5px] underline" style={{ color: MUTED }}>Cancel</button></div>
        {a.moves.map((m: any, i: number) => <p key={i} className="flex items-center justify-between gap-2 text-[13.5px]"><span><b>{m.name}</b> {m.fromLabel} → {m.toLabel}</span>{m.moved ? chip('moved', GREEN, '#e7f3ec') : m.answer === 'yes' ? chip('said yes', GREEN, '#e7f3ec') : m.answer === 'no' ? chip('keeping their time', MUTED, '#f0f0f2') : m.asking ? chip('asked', AMBER, '#fdf3e6') : chip('next', MUTED, '#f0f0f2')}</p>)}
        <p className="text-[12px]" style={{ color: MUTED }}>{a.oneAtATime ? 'One at a time. Each yes is final, and the next person is asked only after it.' : 'Nobody moves until everyone says yes.'}</p>
      </div>)}

      {days.map((x: any) => <div key={x.date} className={card} style={{ borderColor: LINE }}>
        <div><p className="text-[16px] font-bold">Close the gap at {x.gap.label}</p><p className="text-[12.5px]" style={{ color: MUTED }}>{x.gap.minutes} minutes free on {new Date(`${x.date}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' })}</p></div>
        {x.plans.length ? <>
          {x.plans.slice(0, more ? 3 : 1).map((p: any, i: number) => <div key={p.key} className="space-y-2.5 rounded-2xl border p-3" style={{ borderColor: i === 0 ? '#bfe0cc' : LINE }}>
            {p.moves.map((m: any) => <p key={m.id} className="text-[14.5px]">Ask <b>{m.name}</b> to come at <b>{m.toLabel}</b> instead of {m.fromLabel}{m.keen ? <span className="ml-1">{chip('asked to come in sooner', BLUE, '#e6ecf7')}</span> : null}</p>)}
            <Strip day={x.day} plan={p} tz={x.tz} />
            <div className="flex flex-wrap items-center justify-between gap-2">{chip(p.freeAt === 'end' ? `${whose ? `${whose} finishes` : 'You finish'} at ${p.finishLabel} instead of ${p.fromLabel}` : whose ? `The gap joins ${whose}’s break` : 'The gap joins your break', GREEN, '#e7f3ec')}
              <AskFirst label={`Ask ${names(p.moves)}`} yes={p.moves.length === 1 ? 'Send the text' : 'Start asking'} busy={!!busy} says={askWords(p.moves)}
                onYes={() => act({ action: 'ask', staffId: staffId || undefined, date: x.date, key: p.key }, `Asked ${names(p.moves)}. You’ll hear as they answer.`)} /></div>
          </div>)}
          {x.plans.length > 1 && <button type="button" onClick={() => setMore(!more)} className="min-h-[44px] text-[12.5px] font-semibold" style={{ color: MUTED }}>{more ? 'Fewer' : `Other ways (${x.plans.length - 1})`}</button>}
        </> : <><Strip day={x.day} plan={null} tz={x.tz} /><p className="text-[13.5px]" style={{ color: MUTED }}>Nobody later can move up to close it without leaving another gap{x.day.some((v: any) => v.fixed) ? ` (${x.day.filter((v: any) => v.fixed).map((v: any) => `${v.name}: ${v.fixed}`).join(', ')})` : ''}.</p></>}
        <p className="text-[12px]" style={{ color: MUTED }}>Only earlier, never later. With more than one person, they’re asked one at a time, and each yes is final.</p>
      </div>)}

      {(d.clear || []).map((c: any) => <div key={c.key} className={card} style={{ borderColor: LINE }}>
        <div><p className="text-[16px] font-bold">Clear {c.dayLabel}?</p><p className="text-[12.5px]" style={{ color: MUTED }}>{c.moves.length === 1 ? 'It has one visit' : `It has ${c.moves.length} visits`}, and {c.moves.length === 1 ? 'it fits' : 'they fit'} into gaps on {whose ? `${whose}’s` : 'your'} other days.</p></div>
        {c.moves.map((m: any) => <p key={m.id} className="text-[14px]">Ask <b>{m.name}</b> to move from {m.fromLabel} to <b>{m.toLabel}</b>{m.exact ? <span className="ml-1">{chip('fills a gap exactly', GREEN, '#e7f3ec')}</span> : null}</p>)}
        <AskFirst label={`Ask ${names(c.moves)}`} yes={c.moves.length === 1 ? 'Send the text' : 'Start asking'} busy={!!busy} says={askWords(c.moves)}
          onYes={() => act({ action: 'ask', staffId: staffId || undefined, key: c.key, kind: 'clear' }, `Asked ${names(c.moves)}.`)} />
      </div>)}

      {recent.map((a: any) => <div key={a.id} className={card} style={{ borderColor: a.status === 'done' ? '#bfe0cc' : LINE, background: a.status === 'done' ? '#f6fbf8' : '#fff' }}>
        {a.status === 'done' ? <><p className="text-[15px] font-bold" style={{ color: GREEN }}>{a.kind === 'clear' ? `${a.dayFreed} is clear` : a.kind === 'earlier' ? `${a.moves[0]?.name || 'They'} is coming in earlier` : 'Tidied'}</p>
          <p className="text-[13px]">{a.moves.map((m: any) => `${m.name} to ${m.toLabel}`).join(', ')}.{a.finishLabel ? ` ${whose ? `${whose} finishes` : 'You finish'} at ${a.finishLabel}.` : ''}</p>
          {a.kind === 'clear' && !a.blocked && <button type="button" disabled={!!busy} onClick={() => act({ action: 'block_day', askId: a.id }, `${a.dayFreed} is blocked, so nobody can book it.`)} className="h-11 rounded-full border bg-card px-4 text-[13.5px] font-semibold" style={{ borderColor: LINE }}>Block {a.dayFreed} off</button>}</>
          : a.movedCount ? <><p className="text-[15px] font-bold">Partly tidied</p><p className="text-[13px]">{a.moves.filter((m: any) => m.moved).map((m: any) => `${m.name} to ${m.toLabel}`).join(', ')}.</p><p className="text-[13px]" style={{ color: MUTED }}>It stopped there because {a.why || 'not everyone said yes'}.</p></>
          : <><p className="text-[15px] font-bold">Nobody was moved</p><p className="text-[13px]" style={{ color: MUTED }}>{a.why ? `${a.why.charAt(0).toUpperCase()}${a.why.slice(1)}.` : 'Not everyone said yes.'}</p></>}
      </div>)}

      {!compact && nothing && <div className={card} style={{ borderColor: LINE }}><p className="text-[14px]" style={{ color: MUTED }}>{d.dayAll?.why === 'no gap to close' || !d.dayAll ? 'No gaps to close on this day.' : d.dayAll.why}</p></div>}
    </section>);
}
