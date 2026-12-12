'use client';
// WalkInLine — A WALK-IN'S OWN LINK while they're in line (W2d, WK-05 and WK-07), in the business's own look.
//
// What the desk and the wall see, on their phone, updating on its own (lib/walkin-guest-server):
//   waiting   → their place and about how long; who they're with and their station once they're given to someone, or
//               who they asked for with "See whoever's free first"; I'm stepping out; Leave the line
//             → someone couldn't take them: "we're finding someone for you"; if it was the person they asked for, they
//               choose: wait for them, or whoever's free first (W2e)
//             → running behind: how far, their wait now, and keep my place, step out, whoever's free first (W2e)
//   out       → their place is held until a time, with how long is left; I'm back; I need 10 more minutes (once)
//   called    → "It's your turn": who's ready, their station big in a green block, how to find it; I'm on my way;
//               I need 5 more minutes (once a call)
//   held      → called with no answer: still near the front; I'm on my way
//   left      → off the line, and welcome back (LeftLineView, also shown once the visit is canceled)
// Rejoining and changing the visit come with W2h; hold rules in Settings, Walk-ins with W2f.

import React, { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { VisitShell, VisitCard, VisitButton, VisitMuted, VisitSaid, type VisitBrand } from '@/components/booking/VisitShell';
import { visitDevice } from '@/components/visit/VerifyCard';
import { wallDate } from '@/lib/tenant-time';

type Person = { first: string; photo: string | null };
type Station = { short: string; word: string | null; name: string; findIt: string };
export type LineView = {
  ok: true; state: 'waiting' | 'called' | 'held' | 'with' | 'done' | 'left'; inLine: boolean; byGuest: boolean; see: string; first: string; service: string | null;
  place: number | null; ahead: number; waitMin: number | null; party: number; with: Person | null; asked: Person | null; station: Station | null;
  here: boolean; reply: { kind: 'on_my_way' | 'need_minute'; until: string } | null; canNeedMinute: boolean;
  away: { until: string; extended: boolean; over: boolean } | null; canStepOut: boolean; canAnyone: boolean;
  holdMin: number; moreMin: number; needMin: number;
  /** Someone couldn't take them and it's being offered on (or nobody's free yet). */
  finding: boolean;
  /** The person they asked for couldn't take them: they choose. */
  askedPassed: Person | null;
  /** Told they're running behind: how far, and their wait now. */
  behind: { late: number; waitMin: number | null } | null;
  /** The business's hold rules, as one sentence; whether they can still ask for more time; where a hold that ran out left them. */
  holdLine: string; canMore: boolean; holdEnd: { keepUntil: string | null } | null;
  /** Their second service at the same time: the part that's called, when it's that one; and that part while they wait. */
  part: string | null; alsoPart: string | null;
};
type Op = 'on_my_way' | 'need_minute' | 'step_out' | 'more_time' | 'back' | 'anyone' | 'wait_for' | 'keep' | 'leave';

/** Their line, read every 15 seconds while the page is in view and whenever it comes back into view. `tried` turns true after the first
 *  answer (or none), so the page can fall through to the visit screens when this isn't a walk-in in line. */
export function useWalkInLine(token: string, on: boolean) {
  const [view, setView] = useState<LineView | null>(null);
  const [tried, setTried] = useState(false);
  const call = useCallback(async (op: 'view' | Op = 'view'): Promise<{ ok: boolean; error?: string }> => {
    try {
      const r = await fetch('/api/checkin/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ action: 'line', token, op, device: visitDevice() }) });
      const d = await r.json().catch(() => null);
      if (d?.ok) { setView(d as LineView); return { ok: true }; }
      return { ok: false, error: String(d?.error || 'That didn’t go through. Please try again.') };
    } catch { return { ok: false, error: 'That didn’t go through. Please check your connection and try again.' }; }
  }, [token]);
  // Once they're with someone or have left, the visit screens take over and this stops asking. Set aside by the desk
  // ("Skip for now"), it asks once a minute, so being put back in line shows without a reload.
  const stopped = view ? view.state === 'with' || view.state === 'left' : false;
  const every = view && !view.inLine ? 60000 : 15000;
  useEffect(() => {
    if (!on || !token || stopped) return;
    let live = true;
    const pull = () => { call('view').finally(() => { if (live) setTried(true); }); };
    pull();
    const t = setInterval(() => { if (document.visibilityState !== 'hidden') pull(); }, every);   // (not while the page is hidden)
    const back = () => { if (document.visibilityState === 'visible') pull(); };
    document.addEventListener('visibilitychange', back);
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, [on, token, call, stopped, every]);
  return { view, tried, act: call };
}

const LINE_CSS = `.v-good-block{background:var(--good);color:#fff}.pub[data-mood=night] .v-good-block{color:#16171a}`;
const minutes = (n: number) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;
/** "5 more minutes". */
const more = (n: number) => `${n} more ${n === 1 ? 'minute' : 'minutes'}`;
const clock = (iso: string | Date, zone?: string | null) => { const d = typeof iso === 'string' ? new Date(iso) : iso; return isNaN(d.getTime()) ? '' : format(wallDate(d, zone || null), 'h:mm a'); };
/** "let the front desk know" / "let Jessica know" / "let us know". */
const letKnow = (see: string) => `let ${see || 'us'} know`;

function Face({ p, size = 52 }: { p: Person | null; size?: number }) {
  if (p?.photo) return <img src={p.photo} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />;
  return <span aria-hidden className="inline-grid shrink-0 place-items-center rounded-full font-semibold" style={{ width: size, height: size, fontSize: Math.round(size * 0.4), background: 'var(--soft)', color: 'var(--ink)' }}>
    {(Array.from(p?.first || '')[0] || '?').toUpperCase()}</span>;
}

/** Their station, as big as the phone allows, in a green block: the number with the word above it, or its whole name. */
function StationBlock({ s }: { s: Station }) {
  return (
    <div className="v-good-block rounded-[22px] px-5 py-5 text-center" role="group" aria-label={`Your station: ${s.name}`}>
      {s.word && <p className="text-[16px] font-semibold" aria-hidden>{s.word}</p>}
      <p className="font-semibold leading-none tabular-nums" aria-hidden style={{ fontSize: s.word ? 84 : 34, marginTop: s.word ? 4 : 0 }}>{s.short}</p>
    </div>
  );
}

/** Who they're with (and where), who they asked for, or whoever's free first. */
function WhoCard({ v, onAnyone, onWait, busy }: { v: LineView; onAnyone?: () => void; onWait?: () => void; busy: boolean }) {
  return (
    <VisitCard>
      {v.askedPassed ? <>
        <div className="flex items-center gap-3">
          <Face p={v.askedPassed} />
          <div className="min-w-0 flex-1"><p className="text-[16px] font-semibold">{v.askedPassed.first} can’t take you right now</p>
            <p className="text-[14px]" style={{ color: 'var(--muted)' }}>You keep your place. Would you rather wait for {v.askedPassed.first}, or see whoever’s free first?</p></div>
        </div>
        {onWait && <VisitButton quiet onClick={onWait} disabled={busy}>Wait for {v.askedPassed.first}</VisitButton>}
        {onAnyone && <VisitButton quiet onClick={onAnyone} disabled={busy}>See whoever’s free first</VisitButton>}
      </> : v.finding ? <p className="text-[15px]">We’re finding someone for you. You keep your place.</p>
      : v.with ? <div className="flex items-center gap-3">
        <Face p={v.with} />
        <div className="min-w-0 flex-1"><p className="text-[16px] font-semibold">You’re with {v.with.first}</p>
          {v.station ? <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{v.station.name}{v.station.findIt ? `, ${v.station.findIt.charAt(0).toLowerCase()}${v.station.findIt.slice(1)}` : ''}</p>
            : <p className="text-[14px]" style={{ color: 'var(--muted)' }}>We’ll show you where to go when it’s your turn.</p>}</div>
      </div> : v.asked ? <>
        <div className="flex items-center gap-3">
          <Face p={v.asked} />
          <div className="min-w-0 flex-1"><p className="text-[16px] font-semibold">You asked for {v.asked.first}</p>
            <p className="text-[14px]" style={{ color: 'var(--muted)' }}>You’re waiting for {v.asked.first} to be free.</p></div>
        </div>
        {v.canAnyone && onAnyone && <VisitButton quiet onClick={onAnyone} disabled={busy}>See whoever’s free first</VisitButton>}
      </> : <p className="text-[15px]">You’ll be with whoever’s free first.</p>}
      {(v.service || v.party > 1) && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{[v.service, v.party > 1 ? `with your party of ${v.party}` : ''].filter(Boolean).join(', ')}</p>}
      {v.alsoPart && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>And your {v.alsoPart.charAt(0).toLowerCase()}{v.alsoPart.slice(1)} at the same time, in its own place in line.</p>}
    </VisitCard>
  );
}

export function WalkInLine({ brand, view: v, act, finish }: { brand: VisitBrand; view: LineView; act: (op: Op) => Promise<{ ok: boolean; error?: string }>; finish?: (() => void) | null }) {
  const [mode, setMode] = useState<'line' | 'stepout' | 'leave'>('line');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; ok: boolean } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 15000); return () => clearInterval(t); }, []);
  // A step-out or leave screen closes on its own if they're called meanwhile.
  useEffect(() => { if (v.state !== 'waiting' && mode === 'stepout') setMode('line'); }, [v.state, mode]);
  const go = async (op: Op, ok?: string) => {
    if (busy) return; setBusy(true); setSaid(null);
    const r = await act(op); setBusy(false);
    if (!r.ok) { setSaid({ text: r.error || 'That didn’t go through. Please try again.', ok: false }); return; }
    setMode('line'); if (ok) setSaid({ text: ok, ok: true });
  };
  const zone = brand.zone || null;
  const who = v.with?.first || 'The team';
  const live = v.state === 'called' ? `It’s your turn. ${v.with ? `${v.with.first} is ready for you.` : ''}${v.station ? ` ${v.station.name}.` : ''}`
    : v.state === 'held' ? 'We called you. Please come up when you can.' : v.place ? `You’re number ${v.place} in line.` : '';
  const shell = (props: { chip: string; title: React.ReactNode; subtitle?: React.ReactNode }, body: React.ReactNode) => (
    <VisitShell brand={brand} chip={props.chip} title={props.title} subtitle={props.subtitle}>
      <style>{LINE_CSS}</style>
      <p className="sr-only" aria-live="polite">{live}</p>
      {body}
      <VisitSaid text={said?.text} ok={said?.ok} />
    </VisitShell>
  );
  const leaveBtn = <VisitButton danger onClick={() => { setSaid(null); setMode('leave'); }} disabled={busy}>Leave the line</VisitButton>;

  if (mode === 'leave') return shell({ chip: 'In line', title: <>Leave <b>the line</b>?</>, subtitle: v.place ? `You’re number ${v.place} now.` : undefined }, <>
    <VisitCard><p className="text-[15px]">We’ll let the team know you’ve gone, and the next guest will go ahead.</p></VisitCard>
    <VisitButton onClick={() => setMode('line')} disabled={busy}>Stay in line</VisitButton>
    <VisitButton danger onClick={() => go('leave')} disabled={busy}>{busy ? 'Leaving' : 'Leave the line'}</VisitButton>
  </>);

  if (v.state === 'called' || v.state === 'held') {
    const held = v.state === 'held'; const reply = v.reply;
    const answered = reply?.kind === 'on_my_way' ? `${who} knows you’re on your way.`
      : reply?.kind === 'need_minute' ? `${who} knows you need ${more(v.needMin)}. Please come up by ${clock(reply.until, zone)}.` : '';
    return shell({ chip: held ? 'Called' : 'Your turn', title: held ? <>We <b>called you</b></> : <>It’s your turn{v.first ? <>, <b>{v.first}</b></> : ''}</>,
      subtitle: held ? 'We couldn’t find you when it was your turn. You’re still near the front of the line.' : undefined }, <>
      <VisitCard>
        <div className="flex items-center gap-3">
          <Face p={v.with} size={60} />
          <p className="min-w-0 flex-1 text-[19px] font-semibold leading-snug">{v.with ? `${v.with.first} is ready for you` : 'We’re ready for you'}
            {v.part && <span className="block text-[14.5px] font-normal" style={{ color: 'var(--muted)' }}>For your {v.part.charAt(0).toLowerCase()}{v.part.slice(1)}</span>}</p>
        </div>
        {v.station ? <>
          <StationBlock s={v.station} />
          {v.station.findIt && <p className="text-center text-[15.5px]">{v.station.findIt}</p>}
        </> : <p className="text-[15.5px]">Please come to {v.see || 'us'}.</p>}
      </VisitCard>
      {v.away && !v.here && <VisitSaid text="You stepped out. Please head back now." />}
      {v.here ? <VisitMuted>The team knows you’re here.</VisitMuted> : answered ? <VisitSaid text={answered} ok /> : null}
      {!v.here && reply?.kind !== 'on_my_way' && <VisitButton good onClick={() => go('on_my_way')} disabled={busy}>I’m on my way</VisitButton>}
      {!v.here && v.canNeedMinute && <VisitButton quiet onClick={() => go('need_minute')} disabled={busy}>I need {more(v.needMin)}</VisitButton>}
      {v.away && !v.here && <VisitButton quiet onClick={() => go('back', 'Thanks. The team knows you’re back.')} disabled={busy}>I’m back</VisitButton>}
      {leaveBtn}
    </>);
  }

  const place = v.place ? (v.place === 1 ? <>You’re <b>next</b></> : <>You’re <b>number {v.place}</b></>) : <>You’re <b>in line</b></>;
  const wait = v.waitMin === null ? 'We’ll let you know when it’s your turn.' : v.waitMin === 0 ? 'Any moment now.' : `About ${minutes(v.waitMin)}.`;

  if (mode === 'stepout' && v.canStepOut) {
    const until = clock(new Date(Date.now() + v.holdMin * 60000), zone);
    return shell({ chip: 'In line', title: <>Stepping <b>out</b></>, subtitle: `${v.place ? `Number ${v.place}${v.with ? ` with ${v.with.first}` : ''}. ` : ''}${wait}` }, <>
      <VisitCard>
        <p className="text-[17px] font-semibold">We’ll hold your place for {minutes(v.holdMin)}</p>
        <p className="text-[15px]" style={{ color: 'var(--muted)' }}>Until {until}</p>
        <p className="text-[15px]">If it’s your turn while you’re out, the next guest goes first and you keep your place. {v.holdLine.replace(/^We’ll hold your place for [^.]*\. /, '').replace('If you aren’t back by then', `If you aren’t back by ${until}`)}</p>
      </VisitCard>
      <VisitButton onClick={() => go('step_out')} disabled={busy}>Step out until {until}</VisitButton>
      <VisitButton quiet onClick={() => setMode('line')} disabled={busy}>Back</VisitButton>
    </>);
  }

  if (v.away) {
    const left = Math.max(0, Math.ceil((new Date(v.away.until).getTime() - Date.now()) / 60000));
    const t = clock(v.away.until, zone);
    return shell({ chip: 'Stepped out', title: <>Your place is <b>held</b></>, subtitle: v.away.over ? `We held your place until ${t}.` : `Until ${t}, ${minutes(left)} left.` }, <>
      {v.away.over && <VisitCard tone="warn"><p className="text-[15px]">Your hold ended at {t}. {v.holdEnd ? `We’ll keep you in line ${v.holdEnd.keepUntil ? `until ${clock(v.holdEnd.keepUntil, zone)}` : 'until we close'}, so please head back and ${letKnow(v.see)} you’re here.` : `You’re still in line, so please head back and ${letKnow(v.see)} you’re here.`}</p></VisitCard>}
      <VisitCard>
        <p className="text-[17px] font-semibold">{v.place === 1 ? 'You’re next' : v.place ? `You’re number ${v.place}` : 'You’re in line'}</p>
        <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{v.with ? `With ${v.with.first}${v.station ? `, ${v.station.name}` : ''}` : v.asked ? `Waiting for ${v.asked.first}` : 'Whoever’s free first'}{v.service ? `, ${v.service.charAt(0).toLowerCase()}${v.service.slice(1)}` : ''}</p>
      </VisitCard>
      <VisitButton good onClick={() => go('back', 'Welcome back. The team knows you’re here.')} disabled={busy}>I’m back</VisitButton>
      {v.canMore && <VisitButton quiet onClick={() => go('more_time', `Done. Your place is held ${v.moreMin} minutes longer.`)} disabled={busy}>I need {more(v.moreMin)}</VisitButton>}
      {leaveBtn}
      <VisitMuted>We never mark you back on our own. Only you or the team can.</VisitMuted>
    </>);
  }

  return shell({ chip: 'In line', title: place, subtitle: `${wait}${v.ahead > 0 && v.place !== 1 ? ` ${v.ahead === 1 ? 'One guest is' : `${v.ahead} guests are`} ahead of you.` : ''}` }, <>
    {v.behind && <VisitCard tone="warn">
      <p className="text-[16px] font-semibold">We’re running behind</p>
      <p className="text-[15px]">About {minutes(v.behind.late)} later than we said, and we’re sorry for the wait. {v.place ? `You’re still number ${v.place}${v.behind.waitMin ? `, now about ${minutes(v.behind.waitMin)}` : ''}.` : ''}</p>
      <VisitButton onClick={() => go('keep', 'Thank you. You keep your place, and we’ll let you know when it’s your turn.')} disabled={busy}>Keep my place</VisitButton>
      {v.canStepOut && <VisitButton quiet onClick={() => { setSaid(null); setMode('stepout'); }} disabled={busy}>Step out for a bit</VisitButton>}
      {v.canAnyone && !v.askedPassed && <VisitButton quiet onClick={() => go('anyone', 'Done. You’ll be with whoever’s free first.')} disabled={busy}>See whoever’s free first</VisitButton>}
    </VisitCard>}
    <WhoCard v={v} busy={busy} onAnyone={() => go('anyone', 'Done. You’ll be with whoever’s free first.')}
      onWait={() => go('wait_for', v.askedPassed ? `Done. You’re waiting for ${v.askedPassed.first}, and you keep your place.` : undefined)} />
    {finish && <VisitCard tone="warn"><p className="text-[15px]">There’s something to finish for your visit. You can do it here while you wait.</p>
      <VisitButton onClick={finish}>Finish it now</VisitButton></VisitCard>}
    {v.canStepOut && <VisitButton quiet onClick={() => { setSaid(null); setMode('stepout'); }} disabled={busy}>I’m stepping out</VisitButton>}
    {leaveBtn}
    <VisitMuted>This page updates on its own, so you can keep it open.</VisitMuted>
  </>);
}

/** Off the line: after they left from their link, or the team took them off. */
export function LeftLineView({ brand, first, see, byGuest }: { brand: VisitBrand; first?: string | null; see: string; byGuest: boolean }) {
  return (
    <VisitShell brand={brand} chip="Off the line" title={byGuest ? <>You’ve left <b>the line</b></> : <>You’re off <b>today’s line</b></>}
      subtitle={byGuest ? `Thank you for letting us know${first ? `, ${first}` : ''}. We hope to see you again soon.` : 'You’re no longer on today’s line.'}>
      <VisitCard><p className="text-[15px]">You’re always welcome back. If you come in again today, just {letKnow(see)} when you arrive.</p></VisitCard>
    </VisitShell>
  );
}

/** For the page: is this visit a walk-in (its check-in copy says so, or it's the walk-in's own visit)? */
export const isWalkInVisit = (a: any): boolean => !!a && (a.isWalkIn === true || String(a.id || '').startsWith('apt-walkin-') || !!a.walkInId);

