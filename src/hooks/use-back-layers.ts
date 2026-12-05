'use client';
// The phone's own Back (the Android back button, a swipe on an iPhone) closes the top layer of a screen, such as a visit
// shown as its own page and then its More, instead of leaving the page. Each open layer adds a history entry at the same
// address. A layer closed by an on-screen button takes its entry back off quietly. If another page was opened from
// inside (a link), its history is left alone, and coming back later steps over the layers left behind
// (useSkipStaleLayers), so Back never seems to do nothing.
import { useEffect, useRef } from 'react';

const live = new Set<string>();
let skipping = false;
let installed = false;

function skipStale() {
  if (skipping) return;
  try {
    const st = window.history.state || {}; const d = Number(st.cfDepth) || 0;
    if (st.cfLayer && !live.has(st.cfLayer) && d > 0) { skipping = true; window.history.go(-d); }
  } catch { skipping = false; }
}
function install() {
  if (installed || typeof window === 'undefined') return; installed = true;
  window.addEventListener('popstate', () => { if (skipping) { skipping = false; return; } setTimeout(skipStale, 0); });
}

/** For the page that hosts layers: on arrival, step back over any left from an earlier visit to it. */
export function useSkipStaleLayers() {
  useEffect(() => { install(); skipStale(); }, []);
}

export function useBackLayers(depth: number, onBack: () => void) {
  const pushed = useRef(0);
  const quiet = useRef(false);
  const token = useRef(`layer-${Math.random().toString(36).slice(2)}`);
  const back = useRef(onBack);
  back.current = onBack;
  const ours = () => { try { return (window.history.state || {}).cfLayer === token.current; } catch { return false; } };

  useEffect(() => {
    install(); live.add(token.current);
    const pop = () => {
      if (quiet.current) { quiet.current = false; return; }
      if (pushed.current > 0) { pushed.current -= 1; back.current(); }
    };
    window.addEventListener('popstate', pop);
    return () => {
      window.removeEventListener('popstate', pop); live.delete(token.current);
      // Wait a tick: in development React runs effects twice, and the rerun puts the same layer back (nothing to undo).
      // A real unmount, closed by a button, takes this layer's entries back off, unless another page was opened.
      const t = token.current;
      setTimeout(() => {
        if (live.has(t)) return;
        if (pushed.current > 0 && ours()) { const n = pushed.current; pushed.current = 0; skipping = true; try { window.history.go(-n); } catch { skipping = false; } }
      }, 0);
    };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (depth > pushed.current) {
      for (let i = pushed.current; i < depth; i++) { try { window.history.pushState({ ...(window.history.state || {}), cfLayer: token.current, cfDepth: i + 1 }, ''); } catch { /* fine */ } }
      pushed.current = depth;
    } else if (depth < pushed.current) {
      const n = pushed.current - depth; pushed.current = depth;
      if (ours()) { quiet.current = true; try { window.history.go(-n); } catch { quiet.current = false; } }
    }
  }, [depth]);   // eslint-disable-line react-hooks/exhaustive-deps
}
