'use client';
// src/components/pos/desk/TurnsOverlay.tsx — THE FULL TURN SHEET, OVER THE DESK (canvas DK-01, round D3). From the turns
// rail's Full sheet, or Turns in the desk's tools: the Turns page itself (components/turns/TurnsView), with every turn of
// the day, tapping a cell for its visit, roll call, printing, and the rules for a manager, over the line instead of
// leaving it. Back to the desk, Escape or a tap outside closes it. Drawn above the desk in the app's own colors, as the
// page is; nothing in it slides, so the sheets it opens stay inside it.
import * as React from 'react';
import { createPortal } from 'react-dom';
import { TurnsView } from '@/components/turns/TurnsView';

export function TurnsOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const box = React.useRef<HTMLDivElement | null>(null);
  // Focus goes in when it opens and back to where it was (Full sheet, the tools) when it closes.
  React.useEffect(() => { if (!open) return; const back = document.activeElement as HTMLElement | null; box.current?.focus();
    return () => { if (back && document.contains(back)) back.focus(); }; }, [open]);
  // (Tab stays inside it while it's open, the sheets it opens included.)
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !box.current) return;
    const f = Array.from(box.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter((x) => x.offsetParent !== null);
    if (!f.length) return; const a = f[0], z = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === a || document.activeElement === box.current)) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  };
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[85]">
      <div aria-hidden="true" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div ref={box} role="dialog" aria-modal="true" aria-label="Turns today" tabIndex={-1} onKeyDown={trap}
        className="cf-settings absolute inset-0 overflow-y-auto overscroll-contain outline-none sm:inset-4 sm:rounded-[28px]" style={{ background: 'var(--paper, #fff)' }}>
        <TurnsView onClose={onClose} scan={false} />
      </div>
    </div>,
    document.body);
}
