'use client';
// src/components/today/ArrangeToday.tsx — ARRANGE YOUR TODAY PAGE (design board I; lib/today-arrange). A sheet that lists
// the parts of Today that apply to you, across the top and beside your list: move each up or down, and show or hide it.
// Done saves it for you only (api/today 'arrange'); Put it back the usual way clears it. What's waiting on you isn't
// listed: it always shows. Escape or Cancel leaves it as it was. The sheet keeps the keyboard inside it while it's open
// and gives focus back to the button that opened it.
import * as React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { PARTS, sequenceOf, moved, shownAs, isUsual, USUAL, type Arrange, type ArrangeGroup, type PartId } from '@/lib/today-arrange';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', green = '#1f7a4d';
const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14.5px] font-semibold disabled:opacity-40';
const icon = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border disabled:opacity-30';

const GROUPS: { id: ArrangeGroup; title: string }[] = [{ id: 'top', title: 'Across the top' }, { id: 'side', title: 'Beside your list' }];

export function ArrangeToday({ shown, value, onSave, onClose, back }: { shown: PartId[]; value: Arrange | null; onSave: (a: Arrange | null) => void; onClose: () => void; /** The button that opened it (focus goes back there). */ back?: React.RefObject<HTMLElement | null> }) {
  const [draft, setDraft] = React.useState<Arrange>(() => value || USUAL);
  const [said, setSaid] = React.useState('');
  const box = React.useRef<HTMLDivElement>(null); const closeRef = React.useRef(onClose); closeRef.current = onClose; const backRef = React.useRef(back); backRef.current = back;
  // Focus into the sheet once, keep Tab inside it, Escape closes it, and focus goes back where it came from.
  React.useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('h2')?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const f = Array.from(box.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled])'));
      if (!f.length) return; const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current.querySelector('h2'))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('keydown', k); (backRef.current?.current || opener)?.focus?.(); };
  }, []);
  const name = (id: PartId) => PARTS.find((p) => p.id === id)!.name;
  const move = (id: PartId, by: -1 | 1, pos: number, of: number) => {
    setDraft((d) => moved(d, id, by, shown));
    setSaid(`${name(id)} is ${by < 0 ? (pos - 1 === 0 ? 'first' : `number ${pos}`) : pos + 1 === of - 1 ? 'last' : `number ${pos + 2}`} now.`);
    // (The button pressed may now be gone at the top or bottom: focus stays on the part.)
    setTimeout(() => { const el = document.getElementById(`arrange-${id}-${by < 0 ? 'up' : 'down'}`) as HTMLButtonElement | null; if (el && !el.disabled) el.focus(); else document.getElementById(`arrange-${id}-${by < 0 ? 'down' : 'up'}`)?.focus(); }, 0);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center sm:p-6" style={{ background: 'rgba(22,23,26,.42)' }} onClick={() => onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="arrange-h" className="max-h-[92dvh] w-full max-w-[560px] overflow-y-auto rounded-[26px] p-5 md:p-6" style={{ color: ink, background: '#fff' }} onClick={(e) => e.stopPropagation()}>
        <h2 id="arrange-h" tabIndex={-1} className="m-0 text-[21px] font-semibold tracking-[-0.01em] outline-none">Arrange your Today page</h2>
        <p className="m-0 mt-1 text-[14.5px] leading-snug" style={{ color: muted }}>Move what matters to the top, and hide what you don’t use. It’s saved for you only. Everyone else’s Today page keeps its own.</p>
        <p role="status" aria-live="polite" className="sr-only">{said}</p>
        {GROUPS.map((g) => {
          const seq = sequenceOf(g.id, draft, shown); if (!seq.length) return null;
          return (
            <section key={g.id} aria-labelledby={`arrange-${g.id}`} className="mt-5">
              <h3 id={`arrange-${g.id}`} className="m-0 mb-2 text-[13.5px] font-semibold" style={{ color: muted }}>{g.title}</h3>
              <ul className="m-0 list-none space-y-2 p-0">
                {seq.map((id, i) => {
                  const p = PARTS.find((x) => x.id === id)!; const on = !draft.hidden.includes(id);
                  return (
                    <li key={id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[18px] border px-3 py-2.5" style={{ borderColor: line, background: on ? '#fff' : soft }}>
                      <div className="min-w-0 flex-1 basis-[220px]">
                        <p className="m-0 text-[15px] font-semibold" style={{ color: on ? ink : muted }}>{p.name}</p>
                        <p className="m-0 text-[13px] leading-snug" style={{ color: muted }}>{on ? p.note : 'Hidden from your Today page.'}</p>
                      </div>
                      <div className="ml-auto flex items-center gap-2">
                      <button id={`arrange-${id}-up`} type="button" disabled={i === 0} onClick={() => move(id, -1, i, seq.length)} aria-label={`Move ${p.name} up`} className={icon} style={{ borderColor: line, background: '#fff' }}><ChevronUp className="h-5 w-5" aria-hidden /></button>
                      <button id={`arrange-${id}-down`} type="button" disabled={i === seq.length - 1} onClick={() => move(id, 1, i, seq.length)} aria-label={`Move ${p.name} down`} className={icon} style={{ borderColor: line, background: '#fff' }}><ChevronDown className="h-5 w-5" aria-hidden /></button>
                      <button type="button" role="switch" aria-checked={on} aria-label={`Show ${p.name}`} onClick={() => { setDraft((d) => shownAs(d, id, !on)); setSaid(`${p.name} is ${on ? 'hidden' : 'shown'}.`); }}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-full px-2 text-[13.5px] font-semibold" style={{ color: on ? green : muted }}>
                        <span aria-hidden className="relative inline-block h-6 w-10 rounded-full transition-colors" style={{ background: on ? green : '#d4d5d8' }}>
                          <span className="absolute top-0.5 h-5 w-5 rounded-full shadow transition-[left]" style={{ left: on ? 18 : 2, background: '#fff' }} />
                        </span>
                        <span className="w-[3.6em] text-left">{on ? 'Shown' : 'Hidden'}</span>
                      </button>
                      </div>
                    </li>);
                })}
              </ul>
            </section>);
        })}
        <p className="m-0 mt-4 text-[13.5px]" style={{ color: muted }}>What’s waiting on you always shows, so nothing that needs you is missed.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => onSave(isUsual(draft) ? null : draft)} className={`${btn} text-white`} style={{ background: ink }}>Done</button>
          <button type="button" onClick={() => onSave(null)} className={`${btn} border`} style={{ borderColor: line, color: ink, background: '#fff' }}>Put it back the usual way</button>
          <button type="button" onClick={() => onClose()} className={btn} style={{ color: ink }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
