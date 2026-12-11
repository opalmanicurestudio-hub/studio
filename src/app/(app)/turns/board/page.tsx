'use client';
// src/app/(app)/turns/board/page.tsx — THE BOARD ON THE WALL (canvas TM-04): for a screen by the stations, who's next
// and the line after, each with their turns and whether they're free, with a client, on a break, or booked next at a
// time; in English, Spanish, Vietnamese, Korean or Chinese (lib/staff-words; the choice stays on this screen). First
// names only, no tickets, nothing private.
// From the server (lib/turns-server readTurnBoard), refreshed every 15 seconds while it's showing.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { useTenant } from '@/context/TenantContext';
import { SettingsStyle } from '@/components/settings/settings-style';
import { TURNS_CSS } from '@/components/turns/TurnSheet';
import { STAFF_LANGS, staffLangOf, staffWords, type StaffLang } from '@/lib/staff-words';
import { Face, elapsed, useFlip, useReducedMotion, useServerNow } from '@/components/turns/TurnLive';

type Person = { id: string; name: string; turns: number; status: 'free' | 'with' | 'break'; nextAt: string | null; photo?: string | null; since?: string | null; until?: string | null;
  station?: { short: string; word: string | null; name: string } | null };   // (where they are today: roll call's, else their usual, lib/where-to-go)
const LANG_KEY = 'cf-turns-board-lang';

export default function TurnBoardPage() {
  const { selectedTenant } = useTenant() as any;
  const tenantId: string | null = selectedTenant?.id || null;
  const [lang, setLang] = React.useState<StaffLang>('en');
  const [data, setData] = React.useState<{ on: boolean; zone: string; now?: string; people: Person[] } | null>(null);
  const [err, setErr] = React.useState(''); const [at, setAt] = React.useState<Date | null>(null);
  React.useEffect(() => { try { setLang(staffLangOf(window.localStorage.getItem(LANG_KEY))); } catch { /* this screen only */ } }, []);
  const pick = (l: StaffLang) => { setLang(l); try { window.localStorage.setItem(LANG_KEY, l); } catch { /* this screen only */ } };
  React.useEffect(() => {
    if (!tenantId) return; let live = true;
    const load = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
        const r = await fetch('/api/turns', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, action: 'board' }) });
        const j: any = await r.json().catch(() => null);
        if (!live) return;
        if (j?.ok) { setData({ on: !!j.on, zone: j.zone, now: j.now, people: j.people || [] }); setErr(''); setAt(new Date()); } else setErr(j?.error || 'The board didn’t load.');
      } catch { if (live) setErr('No connection. Trying again.'); }
    };
    void load(); const t = window.setInterval(load, 15000); const v = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', v);
    return () => { live = false; window.clearInterval(t); document.removeEventListener('visibilitychange', v); };
  }, [tenantId]);
  const W = staffWords(lang);
  // (Live: timers by the server's clock; the line slides when the order changes.)
  const now = useServerNow(data?.now); const reduced = useReducedMotion(); const listRef = React.useRef<HTMLOListElement | null>(null);
  const prog = (p: Person) => { if (p.status !== 'with' || !p.since || !p.until) return null; const a = new Date(p.since).getTime(), b = new Date(p.until).getTime(); return b > a ? Math.max(0, Math.min(1, (now - a) / (b - a))) : null; };
  const tm = (iso: string | Date) => { try { return new Date(iso).toLocaleTimeString(W.locale, { hour: 'numeric', minute: '2-digit', ...(data?.zone ? { timeZone: data.zone } : {}) }); } catch { return ''; } };
  const tw = (n: number) => W.turns(n);
  const status = (p: Person) => (p.status === 'with' ? `${W.withClient}${p.since ? `, ${elapsed(p.since, now)}` : ''}` : p.status === 'break' ? `${W.onBreak}${p.since ? `, ${elapsed(p.since, now)}` : ''}` : p.nextAt ? `${W.free}, ${W.bookedAt} ${tm(p.nextAt)}` : W.free);
  const freeAt = (p: Person) => (p.status === 'with' && p.until && new Date(p.until).getTime() > now ? W.freeAbout(tm(p.until)) : '');
  const tone = (p: Person) => (p.status === 'with' ? { background: 'var(--blue-bg)', color: 'var(--blue)' } : p.status === 'break' ? { background: 'var(--soft)', color: 'var(--muted)' } : { background: 'var(--ok-bg)', color: 'var(--ok)' });
  const free = (data?.people || []).filter((p) => p.status === 'free'); const first = free[0] || null;
  const rest = (data?.people || []).filter((p) => p !== first);
  useFlip(listRef, rest.map((p) => p.id).join(','), reduced);
  return (
    <div lang={W.lang} className="cf-settings cf-turns fixed inset-0 z-[60] flex flex-col overflow-auto" style={{ background: 'var(--paper)', color: 'var(--ink)' }}>
      <SettingsStyle /><style>{TURNS_CSS}</style>
      <header className="flex flex-wrap items-center gap-3 px-6 py-5 md:px-10">
        <div className="mr-auto min-w-0"><p className="text-[16px]" style={{ color: 'var(--muted)' }}>{selectedTenant?.name || ''}</p><h1 className="text-[40px] font-semibold leading-none tracking-[-0.02em]">{W.turnsTitle}</h1></div>
        <div role="radiogroup" aria-label="Language" className="flex flex-wrap gap-1 rounded-[28px] p-1" style={{ background: 'var(--soft)' }}>
          {STAFF_LANGS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={lang === k} onClick={() => pick(k)} lang={k}
            className="min-h-[44px] rounded-full px-5 text-[16px] font-semibold" style={lang === k ? { background: 'var(--card)', color: 'var(--ink)' } : { color: 'var(--muted)' }}>{l}</button>)}
        </div>
        <a href="/turns" className="inline-flex min-h-[44px] items-center rounded-full px-5 text-[16px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>{W.back}</a>
      </header>
      <main className="flex flex-1 flex-col gap-6 px-6 pb-8 md:px-10">
        {err && <p role="alert" className="rounded-2xl px-5 py-4 text-[18px]" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>{err}</p>}
        {data && !data.on && <p className="text-[24px]" style={{ color: 'var(--muted)' }}>{W.off}</p>}
        {data?.on && data.people.length === 0 && <p className="text-[24px]" style={{ color: 'var(--muted)' }}>{W.nobody}</p>}
        {first && <section key={first.id} aria-label={W.next} className="cf-hero flex flex-wrap items-center gap-6 rounded-[32px] px-8 py-8" style={{ background: 'var(--ok-bg)' }}>
          <Face name={first.name} photo={first.photo} size={112} tone="ok" reduced={reduced} />
          <div className="mr-auto min-w-0"><p className="text-[22px] font-semibold" style={{ color: 'var(--ok)' }}>{W.next}</p>
            <p className="text-[88px] font-semibold leading-none tracking-[-0.03em]">{first.name}</p>
            {first.station && <p className="mt-2 text-[30px] font-semibold" style={{ color: 'var(--ok)' }}>{first.station.name}</p>}</div>
          <p className="text-[32px] font-semibold tabular-nums" style={{ color: 'var(--ok)' }}>{tw(first.turns)}</p>
        </section>}
        {rest.length > 0 && <section aria-label={W.then} className="flex flex-col gap-3">
          <p className="text-[20px] font-semibold" style={{ color: 'var(--muted)' }}>{W.then}</p>
          <ol ref={listRef} className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' }}>
            {rest.map((p, i) => (
              <li key={p.id} data-flip={p.id} className="flex items-center gap-4 rounded-[24px] px-6 py-5" style={{ border: '1px solid var(--line)', background: 'var(--card)' }}>
                <span className="text-[28px] font-semibold tabular-nums" style={{ color: 'var(--muted)' }}>{i + (first ? 2 : 1)}</span>
                <Face name={p.name} photo={p.photo} size={64} progress={prog(p)} tone={p.status === 'with' ? 'blue' : p.status === 'free' ? 'ok' : 'muted'} reduced={reduced} />
                <div className="min-w-0 flex-1"><p className="truncate text-[34px] font-semibold leading-tight tracking-[-0.02em]">{p.name}</p>
                  <span className="mt-1 inline-flex min-h-[32px] items-center rounded-full px-3 text-[16px] font-semibold tabular-nums" style={tone(p)}>{status(p)}</span>
                  {p.station && <span className="ml-2 mt-1 inline-flex min-h-[32px] items-center rounded-full px-3 text-[16px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>{p.station.name}</span>}
                  {freeAt(p) && <span className="mt-1 block text-[15px]" style={{ color: 'var(--muted)' }}>{freeAt(p)}</span>}</div>
                <span className="text-[22px] font-semibold tabular-nums">{tw(p.turns)}</span>
              </li>))}
          </ol>
        </section>}
        {at && <p className="mt-auto text-[15px]" style={{ color: 'var(--muted)' }}>{W.updated} {tm(at)}</p>}
      </main>
    </div>);
}
