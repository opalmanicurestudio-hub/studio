'use client';
// src/components/shared/AppSearch.tsx — "SEARCH PAGES AND SETTINGS" in the header.
// ~60 pages and ~35 settings is too many to hunt through, so owners can just type: "deposit" → Booking policies,
// "tips" → Payments, "planner" → Planner. Keyboard: ⌘K / Ctrl+K to jump in, ↑ ↓ to move, Enter to open, Esc to close.
// With the assistant on (lib/klair: the ClarityFlow Assistant add-on), it's "Ask Klair, or find anything" (design board
// I): the same box also offers to ask her what was typed (first when it reads as a question), and she answers in her
// own panel (components/klair/Klair), from what this person can see, asking first before she changes anything.
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { NAV_AREAS } from '@/components/shared/AppSidebar';
import { visibleGroups } from '@/lib/settings-registry';
import { useRowSearch, announceFind } from '@/components/settings/use-row-search';
import { useTenant } from '@/context/TenantContext';
import { pageVisible } from '@/lib/modules';
import { planShown, sectionLabelOf } from '@/lib/nav';
import { klairSettings } from '@/lib/klair';
import { openKlair } from '@/components/klair/Klair';

type Hit = { title: string; where: string; href: string; hay: string };
const ASK = '#ask';
/** It reads as a question or a request ("who hasn’t confirmed?", "move Ana to 3"), not a page's name. */
export const asksSomething = (q: string) => /\?\s*$/.test(q) || /^(who|what|when|where|why|how|which|is|are|was|were|do|does|did|can|could|should|will|any|tell|book|move|cancel|send|text|remind|show|find me|list|give)\b/i.test(q.trim());

export function AppSearch() {
  const router = useRouter(); const { selectedTenant } = useTenant() as any; const K = klairSettings(selectedTenant || {});
  const [q, setQ] = React.useState(''); const [open, setOpen] = React.useState(false); const [sel, setSel] = React.useState(0);
  const box = React.useRef<HTMLInputElement>(null);
  const { hits: settingHits, loading: settingsLoading } = useRowSearch(selectedTenant, q, 6);
  const all = React.useMemo<Hit[]>(() => {
    // A screen goes by its own page's tool, and how the business runs (lib/screens): `gate` and `when`. A page, by the
    // business's plan (lib/nav planShown): never one it doesn't have, but one the menu leaves out on how it works can
    // still be found by name; beside it, the section the menu shows it in.
    const pages = NAV_AREAS.flatMap((a) => a.items.filter((i) => (i.gate ? pageVisible(selectedTenant, i.gate) : planShown(selectedTenant, i.href)) && (!i.when || i.when(selectedTenant))).map((i) => ({ title: i.label, where: (i.gate ? null : sectionLabelOf(selectedTenant, i.href)) || a.area, href: i.href, hay: `${i.label} ${a.area} ${i.also || ''}`.toLowerCase() })));
    const settings = (selectedTenant ? visibleGroups(selectedTenant) : []).flatMap((g) => g.pages.map((p) => ({ title: p.title, where: `Settings, ${g.title}`, href: p.href, hay: `${p.title} ${p.meaning} ${p.words || ''} ${g.title}`.toLowerCase() })));
    const seen = new Set<string>(); return [...pages, ...settings].filter((h) => (seen.has(h.href + h.title) ? false : (seen.add(h.href + h.title), true)));
  }, [selectedTenant]);
  const hits = React.useMemo(() => { const n = q.trim().toLowerCase(); if (n.length < 2) return [];
    const words = n.split(/\s+/); const pageHits = all.filter((h) => words.every((w) => h.hay.includes(w)))
      .sort((a, b) => Number(!a.title.toLowerCase().startsWith(n)) - Number(!b.title.toLowerCase().startsWith(n))).slice(0, 6);
    // Single settings on a page ("tips at checkout"): open the page on that row.
    const rowHits = settingHits.map((r) => ({ title: r.label, where: `Settings, ${r.page.title}`, href: r.href, hay: '' }));
    const found = [...pageHits, ...rowHits].slice(0, 10);
    // Ask the assistant what was typed: first when it reads as a question, after what was found otherwise.
    if (!K.on || n.length < 3) return found;
    const ask: Hit = { title: `Ask ${K.name}: “${q.trim().slice(0, 80)}”`, where: 'Asks before changing anything', href: ASK, hay: '' };
    return asksSomething(n) ? [ask, ...found] : [...found, ask]; }, [q, all, settingHits, K.on, K.name]);
  React.useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box.current?.focus(); setOpen(true); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  React.useEffect(() => setSel(0), [q]);
  const go = (h: Hit) => { setOpen(false); const asked = q.trim(); setQ(''); box.current?.blur(); if (h.href === ASK) { openKlair({ text: asked }); return; } if (h.href.includes('find=')) announceFind(h.title); router.push(h.href); };
  return (
    <div className="relative w-full max-w-[420px]">
      <label className="flex h-10 items-center gap-2.5 rounded-full px-4" style={{ background: 'hsl(var(--secondary))' }}>
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <input ref={box} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel((v) => Math.min(v + 1, hits.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((v) => Math.max(v - 1, 0)); }
            else if (e.key === 'Enter' && hits[sel]) go(hits[sel]); else if (e.key === 'Escape') { setOpen(false); box.current?.blur(); } }}
          placeholder={K.on ? `Ask ${K.name}, or find anything` : 'Search pages and settings'} aria-label={K.on ? `Ask ${K.name}, or find anything` : 'Search pages and settings'} role="combobox" aria-expanded={open && hits.length > 0} aria-controls="app-search-results"
          className="h-full w-full bg-transparent text-[14px] outline-none placeholder:text-muted-foreground" />
        <kbd className="hidden shrink-0 rounded-md border px-1.5 text-[11px] text-muted-foreground lg:inline">⌘K</kbd>
      </label>
      {open && q.trim().length >= 2 && (
        <div id="app-search-results" role="listbox" className="absolute left-0 right-0 top-12 z-50 overflow-hidden rounded-2xl shadow-[0_12px_40px_rgba(28,25,23,.14)]" style={{ background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))' }}>
          {hits.length ? hits.map((h, i) => (
            <button key={h.href + h.title} type="button" role="option" aria-selected={i === sel} onMouseDown={(e) => { e.preventDefault(); go(h); }} onMouseEnter={() => setSel(i)}
              className={`flex w-full gap-3 px-4 py-2.5 text-left ${h.href === ASK ? 'flex-col gap-0.5' : 'items-center justify-between'}`} style={i === sel ? { background: 'hsl(var(--secondary))' } : undefined}>
              {h.href === ASK
                ? <><span className="line-clamp-2 text-[14.5px] font-medium">{h.title}</span><span className="text-[12px] text-muted-foreground">{h.where}</span></>
                : <><span className="truncate text-[14.5px] font-medium">{h.title}</span><span className="shrink-0 text-[12px] text-muted-foreground">{h.where}</span></>}
            </button>)) : <p className="px-4 py-3 text-[14px] text-muted-foreground">{settingsLoading ? 'Looking…' : <>Nothing matches “{q}”. Try another word.</>}</p>}
        </div>)}
    </div>
  );
}
