'use client';
// src/components/visit/WayIn.tsx — THE WAY IN, on a guest's visit page (lib/arrival-profile): the business's own short
// videos and photos of how to find the building, the entrance and the room. A big picture to tap ("Watch the way in"),
// then a full screen with each video to play right there (never sent off to another site) and the photos with their
// captions. Closes with the button, Escape, or the phone's back gesture (which leaves the sheet, not the visit page);
// while it's open, focus stays inside it.
import React from 'react';
import { Play, X } from 'lucide-react';
import type { ResolvedArrival } from '@/lib/arrival-profile';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What there is to see, in a few words: "2 videos and 3 photos". */
export function wayInWords(a: Pick<ResolvedArrival, 'videos' | 'photos'>): string {
  const bits = [a.videos.length ? count(a.videos.length, 'video', 'videos') : '', a.photos.length ? count(a.photos.length, 'photo', 'photos') : ''].filter(Boolean);
  return bits.join(' and ');
}

/** The picture to tap: the first video's opening frame (or the first photo), with a play button. */
export function WayInCard({ arrival, onOpen }: { arrival: ResolvedArrival; onOpen: () => void }) {
  const v = arrival.videos[0]; const p = arrival.photos[0];
  if (!v && !p) return null;
  const label = v ? 'Watch the way in' : 'See the way in';
  return (
    <button type="button" onClick={onOpen} className="v-wayin pub-press" aria-label={`${label}, ${wayInWords(arrival)}`}>
      <span className="v-wayin-pic" aria-hidden>
        {v ? <video src={`${v.url}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} /> : <img src={p!.url} alt="" />}
      </span>
      <span className="v-wayin-shade" aria-hidden />
      <span className="v-wayin-play" aria-hidden><Play className="h-6 w-6" fill="currentColor" /></span>
      <span className="v-wayin-cap" aria-hidden><span className="block text-[17px] font-semibold">{label}</span><span className="block text-[13.5px] opacity-90">{wayInWords(arrival)}</span></span>
    </button>
  );
}

/** Every video and photo of the way in, full screen. */
export function WayInSheet({ arrival, title, onClose }: { arrival: ResolvedArrival; title?: string | null; onClose: () => void }) {
  const close = React.useRef<HTMLButtonElement | null>(null); const back = React.useRef<HTMLElement | null>(null);
  const done = React.useRef(onClose); done.current = onClose; const box = React.useRef<HTMLDivElement | null>(null);
  // (A step in the page's history while it's open: back closes the sheet. Closing it any other way takes that step back.)
  const pushed = React.useRef(false); const alive = React.useRef(false);
  const shut = React.useCallback(() => { if (pushed.current && window.history.state?.wayIn) window.history.back(); else done.current(); }, []);
  React.useEffect(() => {
    alive.current = true; back.current = document.activeElement as HTMLElement | null; close.current?.focus();
    if (!pushed.current) try { window.history.pushState({ ...(window.history.state || {}), wayIn: true }, ''); pushed.current = true; } catch { /* closes by button and Escape */ }
    const pop = () => { pushed.current = false; done.current(); };
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); shut(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const f = Array.from(box.current.querySelectorAll<HTMLElement>('button, [href], video[controls], [tabindex]:not([tabindex="-1"])')).filter((x) => !x.hasAttribute('disabled'));
      if (!f.length) return; const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || !box.current.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !box.current.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('popstate', pop); document.addEventListener('keydown', keys);
    const was = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('popstate', pop); document.removeEventListener('keydown', keys); document.body.style.overflow = was; back.current?.focus?.();
      // (Gone some other way, the page moving on: its step in the history goes too, so back still means back. Checked a
      // moment later, so a screen drawn twice in development doesn't count as gone.)
      alive.current = false; setTimeout(() => { if (!alive.current && pushed.current && window.history.state?.wayIn) { pushed.current = false; try { window.history.back(); } catch { /* fine */ } } }, 0); };
  }, [shut]);
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-labelledby="wayin-title" className="v-wayin-sheet">
      <div className="mx-auto flex w-full max-w-[560px] items-center gap-3 px-4 pb-2 pt-4">
        <h2 id="wayin-title" className="min-w-0 flex-1 text-[20px] font-semibold tracking-[-0.01em]">The way in{title ? <span className="block text-[14px] font-normal" style={{ color: 'var(--muted)' }}>{title}</span> : null}</h2>
        <button ref={close} type="button" onClick={shut} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-full" style={{ background: 'var(--soft)', color: 'var(--ink)' }}><X className="h-5 w-5" /></button>
      </div>
      <div className="mx-auto w-full max-w-[560px] space-y-6 px-4 pb-10 pt-2">
        {arrival.videos.map((v, i) => (
          <figure key={v.path} className="space-y-2">
            <figcaption className="text-[15.5px] font-semibold">{arrival.videos.length > 1 ? `${i + 1}. ` : ''}{v.title}</figcaption>
            <video src={v.url} controls playsInline preload="metadata" className="w-full rounded-[16px]" style={{ background: '#000', maxHeight: '70vh' }} />
          </figure>))}
        {arrival.photos.length > 0 && <div className="space-y-3">
          {arrival.videos.length > 0 && <p className="text-[15.5px] font-semibold">Photos</p>}
          {arrival.photos.map((p) => (
            <figure key={p.path} className="space-y-1.5">
              <img src={p.url} alt={p.caption || 'A photo of the way in'} className="w-full rounded-[16px] object-cover" loading="lazy" />
              {p.caption && <figcaption className="text-[14px]" style={{ color: 'var(--muted)' }}>{p.caption}</figcaption>}
            </figure>))}
        </div>}
      </div>
    </div>
  );
}

/** Its look, added to the visit page's own (components/booking/VisitShell VISIT_CSS). */
export const WAYIN_CSS = `.v-wayin{position:relative;display:block;width:100%;aspect-ratio:16/10;border-radius:18px;overflow:hidden;background:var(--soft);color:#fff;text-align:left;box-shadow:0 0 0 1px var(--line)}
.pub[data-mood=crisp] .v-wayin{border-radius:12px}
.v-wayin-pic,.v-wayin-pic>*{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.v-wayin-shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) 40%,rgba(0,0,0,.62))}
.v-wayin-play{position:absolute;left:50%;top:44%;width:60px;height:60px;margin:-30px 0 0 -30px;border-radius:999px;display:grid;place-items:center;background:#fff;color:#16171a;padding-left:3px;animation:vPop .5s .15s cubic-bezier(.2,.8,.2,1) both}
.v-wayin-cap{position:absolute;left:16px;right:16px;bottom:14px;text-shadow:0 1px 2px rgba(0,0,0,.35)}
.v-wayin-sheet{position:fixed;inset:0;z-index:90;overflow-y:auto;background:var(--paper,#fff);color:var(--ink);animation:vUp .28s cubic-bezier(.2,.8,.2,1) both}
@keyframes vUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.v-wayin-play,.v-wayin-sheet{animation:none}}`;
