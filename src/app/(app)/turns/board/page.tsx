'use client';
// src/app/(app)/turns/board/page.tsx — THE BOARD ON THE WALL (canvas TM-04): for a screen by the stations, who's next
// and the line after, each with their turns and whether they're free, with a client, on a break, or booked next at a
// time; in English or Vietnamese (the choice stays on this screen). First names only, no tickets, nothing private.
// From the server (lib/turns-server readTurnBoard), refreshed every 15 seconds while it's showing.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { useTenant } from '@/context/TenantContext';
import { SettingsStyle } from '@/components/settings/settings-style';
import { TURNS_CSS } from '@/components/turns/TurnSheet';

type Person = { id: string; name: string; turns: number; status: 'free' | 'with' | 'break'; nextAt: string | null };
type Lang = 'en' | 'vi';
const WORDS: Record<Lang, Record<string, string>> = {
  en: { title: 'Turns', next: 'Next up', line: 'Then', free: 'Free', with: 'With a client', break: 'On a break', booked: 'Booked at', turn: 'turn', turns: 'turns', none: 'Nobody is in line yet.', off: 'Turns are off.', updated: 'Updated', back: 'Back' },
  vi: { title: 'Lượt', next: 'Đến lượt', line: 'Tiếp theo', free: 'Đang rảnh', with: 'Đang có khách', break: 'Đang nghỉ', booked: 'Có hẹn lúc', turn: 'lượt', turns: 'lượt', none: 'Chưa có ai trong hàng.', off: 'Chưa bật xếp lượt.', updated: 'Cập nhật lúc', back: 'Quay lại' },
};
const LANG_KEY = 'cf-turns-board-lang';

export default function TurnBoardPage() {
  const { selectedTenant } = useTenant() as any;
  const tenantId: string | null = selectedTenant?.id || null;
  const [lang, setLang] = React.useState<Lang>('en');
  const [data, setData] = React.useState<{ on: boolean; zone: string; people: Person[] } | null>(null);
  const [err, setErr] = React.useState(''); const [at, setAt] = React.useState<Date | null>(null);
  React.useEffect(() => { try { const v = window.localStorage.getItem(LANG_KEY); if (v === 'vi' || v === 'en') setLang(v); } catch { /* this screen only */ } }, []);
  const pick = (l: Lang) => { setLang(l); try { window.localStorage.setItem(LANG_KEY, l); } catch { /* this screen only */ } };
  React.useEffect(() => {
    if (!tenantId) return; let live = true;
    const load = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
        const r = await fetch('/api/turns', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, action: 'board' }) });
        const j: any = await r.json().catch(() => null);
        if (!live) return;
        if (j?.ok) { setData({ on: !!j.on, zone: j.zone, people: j.people || [] }); setErr(''); setAt(new Date()); } else setErr(j?.error || 'The board didn’t load.');
      } catch { if (live) setErr('No connection. Trying again.'); }
    };
    void load(); const t = window.setInterval(load, 15000); const v = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', v);
    return () => { live = false; window.clearInterval(t); document.removeEventListener('visibilitychange', v); };
  }, [tenantId]);
  const W = WORDS[lang];
  const tm = (iso: string | Date) => { try { return new Date(iso).toLocaleTimeString(lang === 'vi' ? 'vi-VN' : 'en-US', { hour: 'numeric', minute: '2-digit', ...(data?.zone ? { timeZone: data.zone } : {}) }); } catch { return ''; } };
  const tw = (n: number) => `${n.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 2 })} ${n === 1 ? W.turn : W.turns}`;
  const status = (p: Person) => (p.status === 'with' ? W.with : p.status === 'break' ? W.break : p.nextAt ? `${W.free}, ${W.booked.toLowerCase()} ${tm(p.nextAt)}` : W.free);
  const tone = (p: Person) => (p.status === 'with' ? { background: 'var(--blue-bg)', color: 'var(--blue)' } : p.status === 'break' ? { background: 'var(--soft)', color: 'var(--muted)' } : { background: 'var(--ok-bg)', color: 'var(--ok)' });
  const free = (data?.people || []).filter((p) => p.status === 'free'); const first = free[0] || null;
  const rest = (data?.people || []).filter((p) => p !== first);
  return (
    <div className="cf-settings cf-turns fixed inset-0 z-[60] flex flex-col overflow-auto" style={{ background: 'var(--paper)', color: 'var(--ink)' }}>
      <SettingsStyle /><style>{TURNS_CSS}</style>
      <header className="flex flex-wrap items-center gap-3 px-6 py-5 md:px-10">
        <div className="mr-auto min-w-0"><p className="text-[16px]" style={{ color: 'var(--muted)' }}>{selectedTenant?.name || ''}</p><h1 className="text-[40px] font-semibold leading-none tracking-[-0.02em]">{W.title}</h1></div>
        <div role="radiogroup" aria-label="Language" className="flex gap-1 rounded-full p-1" style={{ background: 'var(--soft)' }}>
          {([['en', 'English'], ['vi', 'Tiếng Việt']] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={lang === k} onClick={() => pick(k)}
            className="min-h-[44px] rounded-full px-5 text-[16px] font-semibold" style={lang === k ? { background: 'var(--card)', color: 'var(--ink)' } : { color: 'var(--muted)' }}>{l}</button>)}
        </div>
        <a href="/turns" className="inline-flex min-h-[44px] items-center rounded-full px-5 text-[16px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>{W.back}</a>
      </header>
      <main className="flex flex-1 flex-col gap-6 px-6 pb-8 md:px-10">
        {err && <p role="alert" className="rounded-2xl px-5 py-4 text-[18px]" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>{err}</p>}
        {data && !data.on && <p className="text-[24px]" style={{ color: 'var(--muted)' }}>{W.off}</p>}
        {data?.on && data.people.length === 0 && <p className="text-[24px]" style={{ color: 'var(--muted)' }}>{W.none}</p>}
        {first && <section aria-label={W.next} className="flex flex-wrap items-end gap-6 rounded-[32px] px-8 py-8" style={{ background: 'var(--ok-bg)' }}>
          <div className="mr-auto min-w-0"><p className="text-[22px] font-semibold" style={{ color: 'var(--ok)' }}>{W.next}</p>
            <p className="text-[88px] font-semibold leading-none tracking-[-0.03em]">{first.name}</p></div>
          <p className="text-[32px] font-semibold tabular-nums" style={{ color: 'var(--ok)' }}>{tw(first.turns)}</p>
        </section>}
        {rest.length > 0 && <section aria-label={W.line} className="flex flex-col gap-3">
          <p className="text-[20px] font-semibold" style={{ color: 'var(--muted)' }}>{W.line}</p>
          <ol className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
            {rest.map((p, i) => (
              <li key={p.id} className="flex items-center gap-4 rounded-[24px] px-6 py-5" style={{ border: '1px solid var(--line)', background: 'var(--card)' }}>
                <span className="text-[28px] font-semibold tabular-nums" style={{ color: 'var(--muted)' }}>{i + (first ? 2 : 1)}</span>
                <div className="min-w-0 flex-1"><p className="truncate text-[36px] font-semibold leading-tight tracking-[-0.02em]">{p.name}</p>
                  <span className="mt-1 inline-flex min-h-[32px] items-center rounded-full px-3 text-[16px] font-semibold" style={tone(p)}>{status(p)}</span></div>
                <span className="text-[22px] font-semibold tabular-nums">{tw(p.turns)}</span>
              </li>))}
          </ol>
        </section>}
        {at && <p className="mt-auto text-[15px]" style={{ color: 'var(--muted)' }}>{W.updated} {tm(at)}</p>}
      </main>
    </div>);
}
