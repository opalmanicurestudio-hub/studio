'use client';

export const dynamic = 'force-dynamic';

/* ═══════════════════════════════════════════════════════════════════════════
 * THE LOBBY QUEUE DISPLAY
 * repo path: src/app/lobby/[tenantId]/page.tsx
 *
 * v5 — Firestore onSnapshot replaces the polling loop entirely.
 *
 * Previous versions polled GET /api/walkins?view=board every 5 seconds and
 * needed visibility recovery, network-reconnect events, rAF freeze detection,
 * and a hard-reload fallback to stay live. The poll interval itself was the
 * source of up to 5 seconds of lag on the call-forward banner — the most
 * important thing on the screen.
 *
 * v5 subscribes directly to Firestore. Firestore pushes every change the
 * instant it lands in the database. A guest who joins at the kiosk appears
 * on this screen in under 200ms. A guest who is called appears in the green
 * banner in under 200ms. All of the liveness machinery is gone because there
 * is no polling interval to freeze, throttle, or recover from.
 *
 * WHAT THIS PAGE NOW READS DIRECTLY
 *   tenants/{id}/walkIns      — the live queue (48h window, falls back to full)
 *   tenants/{id}/staff        — names, avatars, busy/free status
 *   tenants/{id}/services     — service names for display
 *   tenants/{id}              — studioName, walkInEnabled
 *
 * WAIT ESTIMATES
 * Per-guest estimates are computed locally from the live row data and
 * refreshed every 30 seconds. Queue membership itself is always instant.
 *
 * SECURITY
 * The lobby uses the public Firestore client (getApp / getFirestore) with no
 * auth. The Firestore security rule for tenants/{id}/walkIns must allow read
 * without sign-in. Staff photos are already public on the booking page.
 * Guests get first names only — no phone, no email, no notes.
 * ═══════════════════════════════════════════════════════════════════════════ */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams } from 'next/navigation';
import { cn } from '@/lib/utils';
import {
  Coffee, Wifi, AlertTriangle,
  Moon, SunDim,
} from 'lucide-react';
import { getApp } from 'firebase/app';
import { getFirestore, collection, query, where, onSnapshot } from 'firebase/firestore';
import { isOpenWalkIn, isWorkingWalkIn, lineOrder } from '@/lib/walkin-line';
import { WallScreen, type WallGuest, type WallPerson, type WallPick } from '@/components/walk-in/WallScreen';

/* ── timings ────────────────────────────────────────────────────────────── */
const CLOCK_MS        = 20 * 1000;
const WAIT_REFRESH_MS = 30 * 1000;
const STALE_MS        = 90 * 1000;

/* ── theme ──────────────────────────────────────────────────────────────── */
type Theme = 'dark' | 'light';
type Tokens = {
  shell:string;panel:string;panelSoft:string;rowPanel:string;chipPanel:string;
  heading:string;strong:string;muted:string;faint:string;dot:string;dotOn:string;
  toggle:string;calledWrap:string;calledCard:string;calledLabel:string;
  calledLead:string;calledSub:string;emptyIcon:string;offIcon:string;
  avatarFallback:string;floorOff:string;floorBusy:string;floorFree:string;
  floorDotOff:string;floorDotBusy:string;floorDotFree:string;invite:string;
};
const THEMES: Record<Theme, Tokens> = {
  dark: {
    shell:'bg-slate-950 text-white',panel:'border-slate-800 bg-slate-900/60',
    panelSoft:'border-slate-800 bg-gradient-to-br from-slate-900 to-slate-900/40',
    rowPanel:'bg-slate-800/60 border-slate-700/60',chipPanel:'bg-slate-900 border-slate-700',
    heading:'text-slate-400',strong:'text-white',muted:'text-slate-400',faint:'text-slate-500',
    dot:'bg-slate-700',dotOn:'bg-slate-300',
    toggle:'border-slate-700 bg-slate-900/70 text-slate-300 hover:bg-slate-800',
    calledWrap:'border-emerald-400/70 bg-emerald-500/10',calledCard:'bg-emerald-500/15 border-emerald-400/40',
    calledLabel:'text-emerald-300',calledLead:'text-emerald-200',calledSub:'text-emerald-300/70',
    emptyIcon:'bg-slate-800',offIcon:'bg-slate-800',
    avatarFallback:'bg-slate-800 text-slate-300 border-slate-700',
    floorOff:'border-slate-700 bg-slate-800/40 text-slate-500',
    floorBusy:'border-amber-400/30 bg-amber-400/10 text-amber-200',
    floorFree:'border-emerald-400/30 bg-emerald-400/10 text-emerald-200',
    floorDotOff:'bg-slate-600',floorDotBusy:'bg-amber-300',floorDotFree:'bg-emerald-300',
    invite:'text-white',
  },
  light: {
    shell:'bg-slate-50 text-slate-900',panel:'border-slate-200 bg-white',
    panelSoft:'border-slate-200 bg-gradient-to-br from-white to-slate-50',
    rowPanel:'bg-slate-50 border-slate-200',chipPanel:'bg-white border-slate-200',
    heading:'text-slate-500',strong:'text-slate-900',muted:'text-slate-500',faint:'text-slate-400',
    dot:'bg-slate-300',dotOn:'bg-slate-700',
    toggle:'border-slate-200 bg-white text-slate-500 hover:bg-slate-100',
    calledWrap:'border-emerald-500 bg-emerald-50',calledCard:'bg-white border-emerald-300',
    calledLabel:'text-emerald-700',calledLead:'text-emerald-700',calledSub:'text-emerald-600',
    emptyIcon:'bg-slate-100',offIcon:'bg-slate-100',
    avatarFallback:'bg-slate-100 text-slate-500 border-slate-200',
    floorOff:'border-slate-200 bg-slate-100 text-slate-400',
    floorBusy:'border-amber-300 bg-amber-50 text-amber-700',
    floorFree:'border-emerald-300 bg-emerald-50 text-emerald-700',
    floorDotOff:'bg-slate-400',floorDotBusy:'bg-amber-500',floorDotFree:'bg-emerald-500',
    invite:'text-slate-900',
  },
};
const THEME_KEY = 'clarityflow.lobbyTheme';
const LOOK_KEY = 'clarityflow.lobbyLook';   // Switch for me, Spotlight or Board, for this screen (components/walk-in/WallScreen)

/* ── helpers ─────────────────────────────────────────────────────────────── */
const clockLabel = (d: Date): string => {
  try { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { return ''; }
};
const firstNameOf = (name: any): string => String(name||''). trim().split(/\s+/)[0] || '';
const safePhoto = (url: any): string => {
  const s = String(url||''). trim();
  return (s && /^https?:\/\//i.test(s) && s.length <= 500) ? s : '';
};
const safeMs = (val: any): number => {
  if (!val) return 0;
  if (val instanceof Date) return isNaN(val.getTime()) ? 0 : val.getTime();
  if (typeof val?.toDate === 'function') { try { const d=val.toDate(); return isNaN(d.getTime())?0:d.getTime(); } catch { return 0; } }
  const d = new Date(typeof val==='number'?val:String(val));
  return isNaN(d.getTime()) ? 0 : d.getTime();
};
const estimateWaitMin = (aheadCount: number, workingCount: number, freeCount: number, avgMin: number): number => {
  const providers = Math.max(1, freeCount + workingCount);
  return Math.round((workingCount * avgMin * 0.5 + aheadCount * avgMin) / providers);
};

/* ── Firestore status constants ─────────────────────────────────────────── */
// Who's in line and who's with a client: the one list every screen reads (lib/walkin-line), held included.
const STALE_FLOOR_MS   = 90 * 60 * 1000;
const STALE_MULTIPLE   = 2;
const isStale = (row: any, nowMs: number): boolean => {
  if (!isWorkingWalkIn(row?.status)) return false;
  const started = Math.max(safeMs(row?.serviceStartTime), safeMs(row?.notifiedAt), safeMs(row?.checkInTime));
  if (!started) return false;
  return nowMs - started > Math.max(STALE_FLOOR_MS, (Number(row?.estimatedDuration)||30)*60000*STALE_MULTIPLE);
};

/* ══════════════════════════════════════════════════════════════════════════ */

export default function LobbyBoardPage() {
  const params   = useParams();
  const tenantId = String((params as any)?.tenantId || '');

  const [walkInRows, setWalkInRows] = useState<any[]>([]);
  const [staffRows,  setStaffRows]  = useState<any[]>([]);
  const [services,   setServices]   = useState<any[]>([]);
  const [tenantDoc,  setTenantDoc]  = useState<any>(null);
  const [ready,      setReady]      = useState(false);
  const [connError,  setConnError]  = useState(false);
  const [lastSnapAt, setLastSnapAt] = useState<number>(0);
  const [now,        setNow]        = useState<Date | null>(null);
  const [theme,      setTheme]      = useState<Theme>('dark');
  const [tick,       setTick]       = useState(0);

  /* ── Firestore listeners ─────────────────────────────────────────────── */
  useEffect(() => {
    if (!tenantId) return;
    let db: any;
    try { db = getFirestore(getApp()); } catch { setConnError(true); return; }

    // The lobby screen is a PUBLIC display (a TV with nobody signed in). It reads the server's board feed — guests' first
    // names only, no phone / email / notes — every 3 seconds. (v5 read the database directly: that only worked signed in as
    // staff, retried forever when refused, watched every business's record, and never finished loading on a public TV.)
    let stop = false; let timer: any = null;
    const poll = async () => {
      try {
        const r = await fetch(`/api/walkins?tenantId=${encodeURIComponent(tenantId)}&view=board`, { cache: 'no-store' });
        const d: any = await r.json();
        if (!stop && d?.ok && d.raw) { setWalkInRows(d.raw.rows || []); setStaffRows(d.raw.staff || []); setServices(d.raw.services || []); setTenantDoc(d.raw.tenant || null); setLastSnapAt(Date.now()); setConnError(false); setReady(true); }
        else if (!stop) setConnError(true);
      } catch { if (!stop) setConnError(true); }
      if (!stop) timer = setTimeout(poll, document.visibilityState === 'hidden' ? 15000 : 3000);
    };
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [tenantId]);

  /* ── timers ─────────────────────────────────────────────────────────── */
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(()=>setNow(new Date()), CLOCK_MS);
    return ()=>clearInterval(id);
  }, []);
  useEffect(() => {
    const id = setInterval(()=>setTick(n=>n+1), WAIT_REFRESH_MS);
    return ()=>clearInterval(id);
  }, []);

  /* ── derived data ───────────────────────────────────────────────────── */
  const staffById = useMemo(()=>{ const m=new Map<string,any>(); staffRows.forEach(s=>{if(s?.id)m.set(String(s.id),s);}); return m; }, [staffRows]);
  const serviceById = useMemo(()=>{ const m=new Map<string,any>(); services.forEach(s=>{if(s?.id)m.set(String(s.id),s);}); return m; }, [services]);

  const { queue, working, floor, inServiceCount, studioName, enabled, closingTime } = useMemo(() => {
    const nowMs2 = Date.now();
    const live = walkInRows.filter(r=>!isStale(r,nowMs2));
    const queue = lineOrder(live.filter(r=>isOpenWalkIn(r?.status)));   // (the server's order: held first, then arrival, a party together)
    const working = live.filter(r=>isWorkingWalkIn(r?.status));
    // Who's on the floor: at work today, the same test the kiosk, the desk and the staff app use (the server sends it).
    const floor = staffRows
      .filter(s=>s?.isActive!==false&&(typeof s?.atWork==='boolean'?s.atWork:s?.active!==false))
      .map(s=>({
        id: String(s.id||''), firstName: firstNameOf(s.name), avatarUrl: safePhoto(s.avatarUrl),
        accepting: s.acceptingWalkIns!==false, onBreak: s.onBreak===true, station: s.station||null,
        busy: String(s.status||'')=='busy'||working.some(w=>String(w.staffId||'')==String(s.id)),
      }));
    const ct = (() => { const raw=String(tenantDoc?.walkInCloseTime||'').trim(); if(!raw) return null; const [hh,mm]=raw.split(':').map(Number); if(!Number.isFinite(hh)) return null; try { const d2=new Date(); d2.setHours(hh,mm,0,0); return d2.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}); } catch { return null; } })();
    return { queue, working, floor, inServiceCount: working.length,
      studioName: String(tenantDoc?.name||tenantDoc?.businessName||''),
      enabled: tenantDoc?.walkInEnabled!==false, closingTime: ct };
  }, [walkInRows, staffRows, tenantDoc, tick]);

  const boardQueue = useMemo(() => {
    const nowMs2 = Date.now();
    const freeCount = floor.filter(f=>f.accepting&&!f.busy).length;
    const avgMin = 45;
    const groupCounts = new Map<string,number>();
    queue.forEach(r=>{ const g=String(r?.groupId||''); if(g) groupCounts.set(g,(groupCounts.get(g)||0)+1); });
    const seenGroups = new Set<string>();
    // groupLeadName: the first-name of whoever led this group's join.
    // Non-lead members (same groupId but sorted after the lead) show
    // as '[LeadName]'s party' so the connection is visible on the wall.
    const groupLeadName = new Map<string, string>();
    const rows: any[] = [];
    let openSeq = 0;   // (how many are still waiting ahead, for the time estimate only)
    let upNext = 0;    // (the first and second still waiting, not called or held, get "You’re next" and "Almost your turn")
    for (let idx = 0; idx < queue.length; idx++) { const r = queue[idx];
      const g = String(r?.groupId||'');
      const isNonLead = g && seenGroups.has(g);
      if (g && seenGroups.has(g)) {
        // Non-lead member: add a slim sub-row so the wall shows them.
        // Don't increment openSeq — they share the lead's position slot.
        const lead = groupLeadName.get(g) || 'Group';
        const isNotified2 = String(r.status)==='notified';
        const staffId2 = String(r.staffId||r.assignedStaffId||'');
        const provider2 = staffById.get(staffId2);
        rows.push({
          key: String(r.id||idx), station: r.station||null, staffId: staffId2, groupId: g, held: String(r.status)==='held', twin: !!r?.sameGuestAs,
          position: null, // no position number for group members
          firstName: firstNameOf(r.customerName||r.clientName)||'Guest',
          groupMemberOf: lead,
          partySize: 1,
          serviceName: String(serviceById.get(String(r.serviceIds?.[0]||r.serviceId||''))?.name||r.serviceName||''),
          providerFirstName: firstNameOf(provider2?.name||r.staffName),
          providerAvatar: safePhoto(provider2?.avatarUrl),
          requested: false,
          notified: isNotified2 || String(r.status)==='arrived' || String(r.checkInStatus||'')==='arrived',
          waitedMin: Math.max(0, Math.round((nowMs2-safeMs(r.checkInTime))/60000)),
          estWaitMin: isNotified2 ? 0 : estimateWaitMin(Math.max(0,openSeq-1), working.length, freeCount, avgMin),
        });
        continue;
      }
      if (g) seenGroups.add(g);
      const isNotified = String(r.status)==='notified';
      openSeq += isNotified ? 0 : 1;
      if (g) groupLeadName.set(g, firstNameOf(r.customerName||r.clientName)||'Guest');
      const staffId  = String(r.staffId||r.assignedStaffId||'');
      const provider = staffById.get(staffId);
      const svcId    = r.serviceIds?.[0] || r.serviceId || '';
      const svc      = serviceById.get(String(svcId));
      const waitedMin = Math.max(0, Math.round((nowMs2-safeMs(r.checkInTime))/60000));
      const waitingNow = !isNotified && String(r.status) !== 'arrived' && String(r.checkInStatus||'') !== 'arrived' && String(r.status) !== 'held';
      rows.push({
        key: String(r.id||idx), station: r.station||null, staffId, groupId: g, twin: !!r?.sameGuestAs,
        nextRank: waitingNow ? ++upNext : 0,
        // Their place in the one line, each guest counted, called guests included: the number the kiosk quoted them and
        // the desk shows (lib/walkin-line), the same the server's board uses.
        position: idx + 1,
        firstName: firstNameOf(r.customerName||r.clientName)||'Guest',
        partySize: g ? (groupCounts.get(g)||1) : 1,
        serviceName: String(svc?.name||r.serviceName||''),
        providerFirstName: firstNameOf(provider?.name||r.staffName),
        providerAvatar: safePhoto(provider?.avatarUrl),
        requested: r.isRequested===true,
        notified: isNotified || String(r.status)==='arrived' || String(r.checkInStatus||'')==='arrived',
        held: String(r.status)==='held',
        waitedMin,
        estWaitMin: isNotified ? 0 : estimateWaitMin(Math.max(0,openSeq-1), working.length, freeCount, avgMin),
      });
    }
    return rows;
  }, [queue, working, floor, staffById, serviceById, tick]);

  const stale   = lastSnapAt > 0 && Date.now() - lastSnapAt > STALE_MS;

  useEffect(() => {
    try { const s=localStorage.getItem(THEME_KEY) as Theme|null; if(s==='light'||s==='dark') setTheme(s); } catch {}
  }, []);
  const toggleTheme = () => setTheme(prev=>{ const n=prev==='dark'?'light':'dark'; try{localStorage.setItem(THEME_KEY,n);}catch{} return n; });
  const t = THEMES[theme];

  // The wall (components/walk-in/WallScreen): Spotlight or the arrivals board, picked on this screen or switched by the
  // line; light or dark as this screen is set. Each guest with who they're with, their photo and their station.
  const [pick, setPick] = useState<WallPick>('auto');
  useEffect(() => { try { const s=localStorage.getItem(LOOK_KEY); if(s==='auto'||s==='spotlight'||s==='board') setPick(s); } catch {} }, []);
  const choosePick = (p: WallPick) => { setPick(p); try { localStorage.setItem(LOOK_KEY, p); } catch {} };
  const chooseTheme = (n: Theme) => { setTheme(n); try { localStorage.setItem(THEME_KEY, n); } catch {} };
  const wallGuests = useMemo(() => {
    const toWall = (q: any): WallGuest => ({ key: String(q.key || q.position || q.firstName), name: q.firstName || 'Guest', party: Number(q.partySize) || 1,
      place: Number(q.position) || null, withName: q.providerFirstName || null, withPhoto: q.providerAvatar || null, asked: q.requested === true,
      station: q.station || null, called: !!q.notified, held: !!q.held, waitMin: Number.isFinite(Number(q.estWaitMin)) ? Number(q.estWaitMin) : null });
    // Each called guest on their own, a party's too: each goes to their own provider and station. Still waiting, a party
    // shows once, as its first guest still waiting, with how many of them are still waiting.
    const called = boardQueue.filter((q: any) => q.notified).map((q: any) => ({ ...toWall(q), party: 1 }));
    const waitingRows = boardQueue.filter((q: any) => !q.notified); const seen = new Set<string>(); const waiting: WallGuest[] = [];
    // (A guest who was called and didn't come up stands apart from the rest of their party, who are still just waiting.)
    const partyKey = (q: any) => (q.groupId ? `${q.groupId}:${q.held ? 'held' : 'waiting'}` : '');
    for (const q of waitingRows) { const g = partyKey(q);
      if (g && seen.has(g)) continue; if (g) seen.add(g);
      // (A second service at the same time is the same guest, so it isn't one more in their party.)
      waiting.push({ ...toWall(q), party: g ? Math.max(1, waitingRows.filter((x: any) => partyKey(x) === g && !x.twin).length) : 1 }); }
    return { called, waiting };
  }, [boardQueue]);
  const wallTeam = useMemo((): WallPerson[] => floor.filter((f: any) => f.accepting).map((f: any) => ({ id: f.id, name: f.firstName || 'Team', photo: f.avatarUrl || null, station: f.station || null,
    state: f.onBreak ? 'break' : f.busy ? 'with' : 'free' })), [floor]);

  /* ── guards ─────────────────────────────────────────────────────────── */
  if (!tenantId) return (
    <Shell t={THEMES.dark}>
      <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 text-center">
        <AlertTriangle className="w-12 h-12 text-amber-400" />
        <p className="text-2xl font-semibold">No studio found</p>
      </div>
    </Shell>
  );
  if (connError) return (
    <Shell t={t}>
      <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 text-center">
        <Wifi className="w-12 h-12 text-amber-400" />
        <p className="text-2xl font-semibold">Connecting…</p>
        <p className={cn('text-base', t.muted)}>Check the network on this device.</p>
      </div>
    </Shell>
  );
  if (!ready) return (
    <Shell t={t}>
      <div className="flex-1 flex items-center justify-center">
        <div className="w-10 h-10 rounded-full border-4 border-slate-700 border-t-slate-300 animate-spin" />
      </div>
    </Shell>
  );
  if (!enabled) return (
    <Shell t={t}>
      <Header t={t} studioName={studioName} now={now} stale={stale} subtitle="Walk-ins are closed right now" theme={theme} onToggleTheme={toggleTheme} />
      <div className="flex-1 flex flex-col items-center justify-center text-center px-6 gap-5">
        <div className={cn('w-20 h-20 rounded-3xl flex items-center justify-center', t.offIcon)}>
          <Coffee className={cn('w-9 h-9', t.muted)} />
        </div>
        <p className="text-2xl sm:text-4xl font-semibold">We are by appointment today</p>
        <p className={cn('text-base sm:text-lg max-w-md', t.muted)}>Come see us at the front desk and we will find you a time.</p>
      </div>
    </Shell>
  );

  /* ── the wall ──────────────────────────────────────────────────────── */
  return <WallScreen called={wallGuests.called} waiting={wallGuests.waiting} team={wallTeam} business={studioName} clock={now ? clockLabel(now) : ''} stale={stale}
    theme={theme} onTheme={chooseTheme} pick={pick} onPick={choosePick} now={(now || new Date()).getTime()} />;
}

/* ── chrome ─────────────────────────────────────────────────────────────── */

function Shell({ t, children }: { t: Tokens; children: React.ReactNode }) {
  return <div className={cn('min-h-dvh flex flex-col antialiased transition-colors duration-300', t.shell)}>{children}</div>;
}


function Header({ t, studioName, subtitle, now, stale, theme, onToggleTheme }:
  { t: Tokens; studioName: string; subtitle: string; now: Date|null; stale: boolean; theme: Theme; onToggleTheme: ()=>void; }) {
  return (
    <header className="px-4 sm:px-6 pt-5 pb-1">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {studioName ? <p className={cn('text-[10px] sm:text-xs uppercase tracking-[0.3em] truncate', t.faint)}>{studioName}</p> : null}
          <h1 className="mt-1 text-2xl sm:text-4xl lg:text-5xl font-bold leading-tight">{subtitle}</h1>
        </div>
        <div className="shrink-0 flex items-start gap-2 sm:gap-3">
          <div className="text-right">
            <p className="text-xl sm:text-3xl font-semibold tabular-nums">{now ? clockLabel(now) : ''}</p>
            {stale ? <p className="text-[10px] sm:text-xs text-amber-500 mt-0.5">not live</p> : null}
          </div>
          <button type="button" onClick={onToggleTheme}
            aria-label={theme==='dark'?'Switch to light mode':'Switch to dark mode'}
            className={cn('w-11 h-11 min-w-[44px] min-h-[44px] rounded-2xl border flex items-center justify-center transition-colors', t.toggle)}>
            {theme==='dark' ? <SunDim className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
        </div>
      </div>
    </header>
  );
}

