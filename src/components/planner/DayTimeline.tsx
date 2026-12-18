'use client';

import { format, differenceInMinutes, isSameDay, isToday, subMinutes, areIntervalsOverlapping, setHours, startOfDay, parseISO, addMinutes } from 'date-fns';
import { type Staff, type Appointment, type Service, type Resource, type Event } from '@/lib/data';
import { type Transaction, type BillInstance } from '@/lib/financial-data';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { cn } from '@/lib/utils';
import { AppointmentCard } from '@/components/planner/AppointmentCard';
import { clashesOf, fixFirst } from '@/lib/visit-overlap';
import { visitTone, TONE } from '@/lib/visit-state';
import { partyKeyOf } from '@/lib/visit-together';
import { visitEconomics, signed } from '@/lib/visit-economics';
import { snapEnd, slotUnder, whatsInTheWay } from '@/lib/planner-drag';
import { weekFor } from '@/lib/time-off';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { delayChain, delaySettings } from '@/lib/delay';
import { EventCard } from '@/components/planner/EventCard';
import { FamilyPlanBlock } from '@/components/planner/FamilyPlanCard';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Building, HardHat, Lock, Landmark, Briefcase, Eye, DollarSign, ChevronsUpDown, Phone, MessageSquare } from 'lucide-react';

// Live elapsed timer for a checked-in reservation — ticks itself so only the
// timer re-renders, not the whole timeline. Turns red + "OVER" past booked end.
const LiveTimer = ({ startIso, bookedEndIso, overageRateCentsPerHour }: { startIso?: string | null; bookedEndIso?: string | null; overageRateCentsPerHour?: number }) => {
    const [now, setNow] = React.useState<number>(() => new Date().getTime());
    React.useEffect(() => {
        const id = setInterval(() => setNow(new Date().getTime()), 1000);
        return () => clearInterval(id);
    }, []);
    if (!startIso) return null;
    const start = new Date(startIso).getTime();
    if (isNaN(start)) return null;
    const fmt = (ms: number) => {
        const s = Math.max(0, Math.floor(ms / 1000));
        const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
        return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
    };
    const endMs = bookedEndIso ? new Date(bookedEndIso).getTime() : NaN;
    if (!isNaN(endMs) && now - endMs > 0) {
        // Running overage total — mirrors the booth rule (10-min grace, 15-min
        // increments). Live estimate; the authoritative charge is at checkout.
        const overMin = (now - endMs) / 60000;
        let est = 0;
        if (overageRateCentsPerHour && overMin > 10) est = overageRateCentsPerHour * (Math.ceil(overMin / 15) * 15) / 60;
        return <span className="tabular-nums font-semibold" style={{ color: 'var(--warn-ink)' }}>Over by {fmt(now - endMs)}{est > 0 ? `, about $${(est / 100).toFixed(0)}` : ''}</span>;
    }
    return <span className="tabular-nums font-semibold">{fmt(now - start)}</span>;
};
import { Card, CardContent } from '../ui/card';
import { Badge } from '@/components/ui/badge';
const mins = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;

// React #130 tripwire — if either card import resolves to undefined (a
// named-vs-default export mismatch inside AppointmentCard.tsx / EventCard.tsx),
// name the culprit on screen instead of letting React take down the planner.
const _CARD_IMPORTS: Array<[string, any]> = [
    ['AppointmentCard (src/components/planner/AppointmentCard.tsx)', AppointmentCard],
    ['EventCard (src/components/planner/EventCard.tsx)', EventCard],
];
const _MISSING_CARDS = _CARD_IMPORTS.filter(([, c]) => !c).map(([n]) => n);

const safeDate = (val: any): Date => {
    if (!val) return new Date();
    if (val instanceof Date) return val;
    if (typeof val?.toDate === 'function') return val.toDate();
    if (typeof val === 'string') return parseISO(val);
    if (typeof val === 'object' && 'seconds' in val) return new Date(val.seconds * 1000);
    return new Date(val);
};

// Colour by provider: a calm palette, one per column in order.
const PROVIDER_COLOURS = ['#2e6f6a', '#7c5a3c', '#5b5bd6', '#b45309', '#be185d', '#0f766e', '#6d28d9', '#a16207'];
export const DayTimeline = ({ 
    date, 
    columns,
    itemsByColumn,
    showColumnHeader,
    onCompleteClick, 
    onUpdateStatus, 
    onDeleteAppointment, 
    onPrintReceipt, 
    onPrintTicket,
    onEditAppointment,
    onEditEvent,
    onChecklistItemToggle,
    onUpdateEvent,
    dailyTransactions,
    allTransactions,
    onReschedule,
    onRebook,
    onStartService,
    onFinishService,
    onBookNewForClient,
    onDeleteEvent,
    onViewDetails,
    onApproveRequest,
    onDeclineRequest,
    onReportIssue,
    onResolveIssue,
    canDeclineDirectly,
    canResolveIssues,
    focusId,
    onFocusSettled,
    walkIns,
    clients,
    services,
    resources,
    isMobile,
    activeView,
    allStaff,
    mobileSelectedColumnId,
    onMobileColumnChange,
    mobileAll,         // a phone showing everyone: each team member's column side by side, scrolling sideways
    proHead,           // (column, { compact, sub }) — a team member's name in their header, opening their numbers (ProInsights)
    onBookAt,        // (columnId, Date) — "Book here" on a gap
    onBlockAt,       // (columnId, Date, minutes) — "Block" on a gap
    onMoveAppointment,   // (appointment, columnId, 'HH:mm') — a card dropped on a new time; the page checks with the server first
    density = 'roomy',   // 'roomy' | 'compact'
    startHour = null,    // a person's "start my day at" (earlier visits still show)
    colourBy = 'state',  // 'state' | 'provider'
    tenant = null,       // for the business's delay margin
    onOpenFamily,        // (item) — a family plan of yours, opened (canvas PL-09)
    spots = null,        // { 'yyyy-MM-dd': { min, left } } — where you left each day (the planner keeps them for the tab)
    onPlace,             // ({ date, min, left }) — as you scroll
    placeAgain = 0,      // changes when the day was hidden and is shown again (the phone's visit page closing)
    focusGroup = null,   // a group lit up (lib/visit-together partyKeyOf): its visits stand out, the rest step back
    onShowGroup,         // (visit) — light up the group a visit is in
    slotMinutes = 15,    // the business's booking interval: a moved or resized visit snaps to it
    pendingMove = null,  // { id, columnId, startMs, lenMin, label, saving } — a move waiting out its Undo, shown where it's going
    onResizeAppointment, // (visit, newEnd: Date) — the end dragged to a new time; the page asks first
    onChangeLength,      // (visit) — change the length without dragging (the card's menu)
    onDuplicate,         // (visit) — book this again, for them or someone else
    onUndoMove,          // () — keep a waiting move's visit where it was
    moneyLayer = false,  // the owner's money layer: a move or new length shows what it does to the visit's profit
    inventory = [],
    canSeePay = false,   // whether this person may see the team's pay (else a profit that depends on it stays pending)
}: any) => {
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const safeColumns = columns || [];
    const [showFullDay, setShowFullDay] = useState(false);

    const PX_PER_HOUR = isMobile ? 96 : density === 'compact' ? 100 : 160;
    const PX_PER_MIN = PX_PER_HOUR / 60;

    const dayWindow = useMemo(() => {
        const dayZero = startOfDay(date);
        let firstMin = 9 * 60;
        let lastMin = 19 * 60;
        const consider = (v: any, isEnd: boolean) => {
            const d = safeDate(v);
            if (!(d instanceof Date) || Number.isNaN(d.getTime())) return;
            const m = differenceInMinutes(d, dayZero);
            if (m < 0) return;
            if (isEnd) lastMin = Math.max(lastMin, m);
            else firstMin = Math.min(firstMin, m);
        };
        if (itemsByColumn) {
            for (const items of Array.from(itemsByColumn.values()) as any[]) {
                for (const it of (items || [])) {
                    if (!it || (it.itemType === 'life' && it.allDay)) continue;   // an all-day family plan sits at the top, whatever the hours
                    consider(it.startTime || it.dueDate, false);
                    consider(it.endTime || it.startTime || it.dueDate, true);
                }
            }
        }
        if (isToday(date)) {
            const nowMin = differenceInMinutes(new Date(), startOfDay(new Date()));
            firstMin = Math.min(firstMin, nowMin);
            lastMin = Math.max(lastMin, nowMin);
        }
        firstMin = Math.min(Math.max(firstMin, 0), 1439);
        lastMin = Math.min(Math.max(lastMin, firstMin + 60), 1440);
        const start = Math.max(0, Math.floor(firstMin / 60) - 1);
        const end = Math.min(24, Math.max(Math.ceil(lastMin / 60) + 1, start + 4));
        return { start, end };
    }, [itemsByColumn, date]);

    const START_HOUR = showFullDay ? 0 : (Number.isFinite(startHour) && startHour !== null ? Math.min(dayWindow.start, Number(startHour)) : dayWindow.start);
    const END_HOUR = showFullDay ? 24 : dayWindow.end;
    const hours = useMemo(
        () => Array.from({ length: Math.max(1, END_HOUR - START_HOUR) }, (_, i) => START_HOUR + i),
        [START_HOUR, END_HOUR],
    );
    const hoursHidden = 24 - (END_HOUR - START_HOUR);

    // WORKING HOURS for a provider column on this day (from their availability), as minutes from the window start.
    const dayKey = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][date.getDay()];
    const hoursFor = (column: any): { start: number; end: number } | null => {
        const d = (weekFor(column, format(date, 'yyyy-MM-dd')) as any)?.[dayKey]; if (!d || d.enabled === false || !d.start || !d.end) return null;
        const toMin = (t: string) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
        return { start: toMin(d.start), end: toMin(d.end) };
    };
    // Drag to move: the card being dragged, and where it would land (snapped to 5 min).
    const [drag, setDrag] = useState<{ id: string; mins: number; columnId: string | null; top: number; note: string | null; money: string | null } | null>(null);
    // Resizing: the visit's end follows the grip, snapped to the interval; nothing is saved until the page confirms.
    const [resize, setResize] = useState<{ id: string; endMin: number; note: string | null; money: string | null } | null>(null);
    const resizeRef = useRef<any>(null);
    const dragRef = useRef<any>(null);
    const swipeRef = useRef<{ x: number; y: number } | null>(null);
    const displayedColumns = useMemo(() => {
        if (!isMobile) return safeColumns;
        // Everyone on a phone: the team side by side (two at a time, the rest a sideways scroll away), so a visit can be
        // pressed and moved straight across to someone else.
        if (mobileAll) { const team = safeColumns.filter((c: any) => 'role' in c); if (team.length > 1) return team; }
        const selected = safeColumns.find((c:any) => c.id === mobileSelectedColumnId);
        return selected ? [selected] : (safeColumns.length > 0 ? [safeColumns[0]] : []);
    }, [isMobile, safeColumns, mobileSelectedColumnId, mobileAll]);

    const positionedItemsByColumn = useMemo(() => {
        const map = new Map<string, any[]>();
        if (!itemsByColumn) return map;
        
        for (const column of safeColumns) {
            const columnId = column.id;
            /* ── DROP UNDATEABLE ITEMS BEFORE ANY DATE MATHS ──────────────
             * date-fns throws a RangeError on an Invalid Date, and the
             * overlap test below is called for every pair of items in a
             * column. One appointment with a malformed or missing start time
             * therefore throws inside this useMemo and takes the entire
             * timeline down — which is felt as the planner freezing the
             * moment you switch to the provider who happens to own that
             * appointment.
             *
             * An item we cannot place in time cannot be drawn on a time grid,
             * so it is left out rather than allowed to kill the grid. */
            const rawItems = itemsByColumn.get(columnId) || [];
            const items = rawItems.filter((it: any) => {
                const st = safeDate(it.startTime || it.dueDate);
                return st instanceof Date && !Number.isNaN(st.getTime());
            });
            let layoutInfo = items.map(item => ({ ...item, layout: { width: '100%', left: '0', cols: 1, col: 0 } }));
            
            function positionCluster(cluster: any[]) {
                cluster.sort((a,b) => safeDate(a.startTime || a.dueDate).getTime() - safeDate(b.startTime || b.dueDate).getTime());
                const cols: any[][] = [];
                for(const item of cluster) {
                    const start = safeDate(item.startTime || item.dueDate);
                    const end = safeDate(item.endTime || (item.itemType === 'bill' ? addMinutes(start, 60) : item.endTime));
                    let placed = false;
                    for (let i = 0; i < cols.length; i++) {
                        if (!cols[i].some(ex => {
                            const exStart = safeDate(ex.startTime || ex.dueDate);
                            const exEnd = safeDate(ex.endTime || (ex.itemType === 'bill' ? addMinutes(exStart, 60) : ex.endTime));
                            /* Belt and braces: an end date can still be
                             * invalid even when the start is fine (a missing
                             * endTime on a non-bill). Treat anything we cannot
                             * compare as "not overlapping" rather than letting
                             * date-fns throw. */
                            const ok = [start, end, exStart, exEnd].every(
                                (d) => d instanceof Date && !Number.isNaN(d.getTime()),
                            );
                            if (!ok) return false;
                            return areIntervalsOverlapping({ start, end }, { start: exStart, end: exEnd }, { inclusive: false });
                        })) {
                            cols[i].push(item); item.layout.col = i; placed = true; break;
                        }
                    }
                    if (!placed) { cols.push([item]); item.layout.col = cols.length - 1; }
                }
                cluster.forEach(item => { item.layout.cols = cols.length; });
                clusters.push({ items: cluster, cols });
            }
            const clusters: { items: any[]; cols: any[][] }[] = [];

            let lastEventEnd: Date | null = null;
            let currentCluster: any[] = [];
            for (const item of layoutInfo) {
                const start = safeDate(item.startTime || item.dueDate);
                let end = safeDate(item.endTime || (item.itemType === 'bill' ? addMinutes(start, 60) : item.endTime));
                // A missing end is survivable — assume a nominal hour — where
                // a NaN in the cluster maths is not.
                if (!(end instanceof Date) || Number.isNaN(end.getTime())) end = addMinutes(start, 60);
                if (lastEventEnd !== null && start.getTime() >= lastEventEnd.getTime()) { 
                    positionCluster(currentCluster); 
                    currentCluster = []; 
                }
                currentCluster.push(item);
                lastEventEnd = new Date(Math.max(lastEventEnd?.getTime() || 0, end.getTime()));
            }
            if (currentCluster.length > 0) positionCluster(currentCluster);
            // Overlapping visits (design canvas VS-01): two side by side share the width only for the minutes they overlap,
            // so the first keeps its full width with a notch where the second sits. Never more than two on show at once:
            // the longest visits stay on show, and any that would make a third go into a stack ("+2") pinned at the side
            // where they start, that opens the list. Nothing else is hidden, and rows keep clear of the stack.
            const msOf = (v: any) => safeDate(v).getTime();
            const endOf = (it: any) => { const e = msOf(it.endTime); return Number.isFinite(e) ? e : msOf(it.startTime) + 3600000; };
            const visualTop = (it: any) => { const sv = (services || []).find((x: any) => x.id === it.serviceId); const walk = it.isWalkIn === true || it.source === 'walk-in';
                return msOf(it.startTime) - (walk ? 0 : Number(sv?.padBefore) || 0) * 60000; };
            const isVisit = (it: any) => !it.itemType || it.itemType === 'appointment';
            const overlaps = (x: any, y: any) => msOf(x.startTime) < endOf(y) && msOf(y.startTime) < endOf(x);
            const assign = (list: any[]) => { const cols: any[][] = [];
                for (const it of list.slice().sort((x, y) => msOf(x.startTime) - msOf(y.startTime))) {
                    const i = cols.findIndex((col) => !col.some((o) => overlaps(o, it)));
                    if (i >= 0) cols[i].push(it); else cols.push([it]);
                }
                return cols; };
            // Most at once among a set, checked at each start (where the count can rise).
            const peak = (list: any[]) => Math.max(0, ...list.map((x) => list.filter((y) => msOf(y.startTime) <= msOf(x.startTime) && endOf(y) > msOf(x.startTime)).length));
            for (const c of clusters) {
                if (c.cols.length < 2 || !c.items.every(isVisit)) continue;
                const shown: any[] = []; const over: any[] = [];
                if (c.cols.length >= 3) {
                    const byLength = c.items.slice().sort((x: any, y: any) => (endOf(y) - msOf(y.startTime)) - (endOf(x) - msOf(x.startTime)) || msOf(x.startTime) - msOf(y.startTime));
                    for (const it of byLength) (peak([...shown, it]) <= 2 ? shown : over).push(it);
                } else shown.push(...c.items);
                // The hidden ones, a stack for each run of them that overlap one another (or start too close below the last
                // stack for a second button to fit), at the first one's start.
                const stacks: { items: any[]; at: Date; topMs: number }[] = [];
                for (const it of over.slice().sort((x, y) => msOf(x.startTime) - msOf(y.startTime))) {
                    const last = stacks[stacks.length - 1];
                    if (last && (last.items.some((o) => overlaps(o, it)) || (visualTop(it) - last.topMs) / 60000 * PX_PER_MIN < 48)) last.items.push(it);
                    else stacks.push({ items: [it], at: safeDate(it.startTime), topMs: visualTop(it) });
                    it.layout.stacked = true;
                }
                const vcols = assign(shown);
                for (const it of vcols[1] || []) { it.layout.cols = 2; it.layout.col = 1; it.layout.runStacks = stacks; }
                // The first column keeps its full width with a notch wherever the second column (or a stack) sits. The
                // notches are worked out where the cards are drawn (a visit pushed back by a running-over one moves down).
                for (const it of vcols[0]) { it.layout.cols = 1; it.layout.col = 0; it.layout.notchWith = { items: vcols[1] || [] }; it.layout.runStacks = stacks; }
                if (stacks.length) vcols[0][0].layout.stacks = stacks;
            }
            map.set(columnId, layoutInfo.map(item => ({ ...item, layout: item.layout.stacked ? { width: '0%', left: '0%', stacked: true }
                : item.layout.notchWith ? { width: '100%', half: '50%', left: '0%', notchWith: item.layout.notchWith, stacks: item.layout.stacks || null, runStacks: item.layout.runStacks || [] }
                : { width: `${100 / item.layout.cols}%`, left: `${(100 / item.layout.cols) * item.layout.col}%`, runStacks: item.layout.runStacks || [] } })));
        }
        return map;
    }, [itemsByColumn, safeColumns, services, PX_PER_MIN]);

    const stackedIds = useMemo(() => { const out = new Set<string>(); positionedItemsByColumn.forEach((list) => list.forEach((it: any) => { if (it.layout?.stacked) out.add(it.id); })); return out; }, [positionedItemsByColumn]);

    // ── Moving and resizing (board PL-04) ──────────────────────────────────────────────────────────────────────────────
    const SLOT = Math.max(5, Math.min(60, Number(slotMinutes) || 15));   // (the page reads it with lib/planner-drag slotOf)
    const dayZero = () => setHours(startOfDay(date), START_HOUR).getTime();
    // A proposed start, in minutes from the top of the grid: the slot under the pointer, on the clock's interval, with
    // room for the visit below it.
    const snapStart = (rawMin: number, lenMin = dragRef.current?.lenMin || SLOT) => slotUnder(rawMin, START_HOUR, SLOT, lenMin, (END_HOUR - START_HOUR) * 60);
    // What's in the way of [fromMs, toMs) in a column: another visit or a block, or the provider's hours.
    const inTheWay = (columnId: string, fromMs: number, toMs: number, selfId: string): string | null =>
        whatsInTheWay((positionedItemsByColumn.get(columnId) || []) as any[], safeColumns.find((c: any) => c.id === columnId), date, fromMs, toMs, selfId);
    // What a move or a new length does to the visit's profit (the owner's money layer only).
    const profitChange = (a: any, change: { staffId?: string; minutes?: number }): string | null => {
        if (!moneyLayer) return null;
        const svc = (services || []).find((x: any) => x.id === a.serviceId); const addOns = (a.addOnIds || []).map((id: string) => (services || []).find((x: any) => x.id === id)).filter(Boolean);
        const st = (id: string) => (allStaff || []).find((m: any) => m.id === id);
        const before = visitEconomics({ appointment: a, service: svc, addOns, staffMember: st(a.staffId), inventory, tenant, canSeePay });
        const after = visitEconomics({ appointment: { ...a, ...(change.staffId ? { staffId: change.staffId } : {}), ...(change.minutes ? { durationMinutes: change.minutes, customLength: true } : {}) }, service: svc, addOns, staffMember: st(change.staffId || a.staffId), inventory, tenant, canSeePay });
        if (before.renter || after.renter || before.contribution === null || after.contribution === null || Math.round(before.contribution) === Math.round(after.contribution)) return null;
        return `Profit ${signed(before.contribution)} to ${signed(after.contribution)}`;
    };
    // Where the visit would go: the proposal the preview shows (and the one a drop or "Move here" uses).
    const propose = (columnId: string, mins: number) => {
        const d0 = dragRef.current; if (!d0) return; const col = safeColumns.find((c: any) => c.id === columnId);
        const from = dayZero() + mins * 60000; const to = from + d0.lenMin * 60000;
        setDrag({ id: d0.id, mins, columnId, top: mins * PX_PER_MIN, note: inTheWay(columnId, from, to, d0.id), money: col && 'role' in col && columnId !== d0.appointment.staffId ? profitChange(d0.appointment, { staffId: columnId }) : null });
    };

    // ── Moving by touch, or without dragging at all (board PL-04, phones and tablets) ──────────────────────────────────
    // "Pick up and move" in a visit's menu (a long press on a phone) lifts it: drag the card, or tap a time; tap someone's
    // face below (or hold the card at the screen's edge on a phone) to take it to them, keeping the time. Nothing moves
    // until "Move here", which goes through the same checks, confirmation and Undo as a drop on a computer. Arrow keys,
    // Enter and Escape do the same from a keyboard.
    const [carry, setCarry] = useState<{ id: string } | null>(null);
    const carryRef = useRef<{ grab: number; edgeTimer: any; edgeSide: number } | null>(null);
    const faces = safeColumns.filter((c: any) => 'role' in c && !(c.isRenter === true || c.role === 'renter'));
    // Where a visit can be moved: a team member's column (a new time, or someone new), or a room's (a new time, keeping
    // its provider). A renter's book is their own: their visit moves only within it, and nobody else's moves into it.
    const canTake = (col: any, a: any): boolean => {
        if (!col || 'isBusiness' in col) return false;
        const renterCol = col.isRenter === true || col.role === 'renter';
        const own = (allStaff || []).find((m: any) => m.id === a?.staffId); const renterVisit = !!own && (own.isRenter === true || own.role === 'renter');
        // A room's column changes only the time: the rooms the visit already uses (another room isn't a move made here).
        const roomOk = !('role' in col) && ((Array.isArray(a?.requiredResourceIds) && a.requiredResourceIds.includes(col.id)) || a?.resourceId === col.id || dragRef.current?.from?.columnId === col.id);
        if (!('role' in col)) return roomOk;
        if (renterVisit) return col.id === a?.staffId;
        return !renterCol;
    };
    const sideBySide = isMobile && displayedColumns.length > 1;
    const showColumn = (columnId: string) => {
        if (sideBySide) { const i = displayedColumns.findIndex((c: any) => c.id === columnId); const el = colEls.current[i]; const box = scrollContainerRef.current;
            if (el && box) { const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(); if (r.left < b.left + 40 || r.right > b.right) box.scrollBy({ left: r.left - b.left - 40, behavior: 'smooth' }); } return; }
        if (isMobile && onMobileColumnChange && columnId !== mobileSelectedColumnId) onMobileColumnChange(columnId); };
    const carryTo = (columnId: string, mins?: number) => { const d = dragNow.current; if (!dragRef.current || !canTake(safeColumns.find((c: any) => c.id === columnId), dragRef.current.appointment)) return; propose(columnId, mins ?? (d ? d.mins : 0)); showColumn(columnId); };
    const pickUp = (item: any, columnId: string) => {
        const st = safeDate(item.startTime), en = safeDate(item.endTime);
        // (Its own start, exactly: nothing has moved until a new time is chosen.)
        const mins0 = Math.max(0, differenceInMinutes(st, setHours(startOfDay(date), START_HOUR)));
        dragRef.current = { id: item.id, appointment: item, grabOffset: 0, padBeforePx: 0, lenMin: Math.max(SLOT, differenceInMinutes(en, st)), carry: true, from: { columnId, mins: mins0 } };
        setCarry({ id: item.id }); propose(columnId, mins0);
    };
    const dropCarry = () => { unhook.current?.(); const c = carryRef.current; if (c?.edgeTimer) clearTimeout(c.edgeTimer); const id = dragRef.current?.id; carryRef.current = null; dragRef.current = null; setDrag(null); setCarry(null);
        // Back to the visit it started from, for keyboard and screen reader users.
        if (id && typeof document !== 'undefined') setTimeout(() => { (document.querySelector(`[data-apt-id="${id}"] [data-visit-card]`) as HTMLElement | null)?.focus?.(); }, 0); };
    // The latest proposal, for timers that fire later.
    const dragNow = useRef(drag); dragNow.current = drag;
    // Focus goes to the bar when it's picked up (after the menu hands focus back): arrows move it, Enter moves it there.
    const carryBar = useRef<HTMLDivElement | null>(null);
    useEffect(() => { if (!carry) return; const t = setTimeout(() => carryBar.current?.focus(), 50); return () => clearTimeout(t); }, [carry]);
    // Another day shown: what was picked up is put down (it never moves to a day it wasn't shown on).
    useEffect(() => { if (carry) dropCarry(); }, [date.getTime()]);   // eslint-disable-line react-hooks/exhaustive-deps
    const moveHere = () => { const d0 = dragRef.current; if (!d0 || !drag || !drag.columnId || !onMoveAppointment) return;
        if (d0.from && d0.from.columnId === drag.columnId && d0.from.mins === drag.mins) return;   // (nowhere new yet)
        const when = new Date(dayZero() + drag.mins * 60000);
        onMoveAppointment(d0.appointment, drag.columnId, format(when, 'HH:mm')); dropCarry(); };
    // The column under a point (the card being carried sits on top, so look underneath it).
    const columnAt = (x: number, y: number): { id: string; el: HTMLElement } | null => {
        if (typeof document === 'undefined' || !document.elementsFromPoint) return null;
        for (const el of document.elementsFromPoint(x, y) as HTMLElement[]) { const c = el.closest?.('[data-col-index]') as HTMLElement | null; if (c) { const col = displayedColumns[Number(c.dataset.colIndex)] as any; if (col) return { id: col.id, el: c }; } }
        return null;
    };
    const carryMove = (e: { clientX: number; clientY: number }) => {
        const c = carryRef.current; if (!c || !drag) return;
        const under = typeof document !== 'undefined' && document.elementsFromPoint ? (document.elementsFromPoint(e.clientX, e.clientY) as HTMLElement[]) : [];
        const face = under.map((el) => el.closest?.('[data-carry-face]') as HTMLElement | null).find(Boolean);
        if (face) { const id = String(face.dataset.carryFace); if (id !== drag.columnId) carryTo(id); return; }
        if (under.some((el) => el.closest?.('[data-carry-bar]'))) return;   // over the bar: the time stays
        // On a phone, held at the screen's edge: the next person over, one at a time.
        const side = e.clientX < 24 ? -1 : typeof window !== 'undefined' && e.clientX > window.innerWidth - 24 ? 1 : 0;
        if (isMobile && !sideBySide && side !== c.edgeSide) { if (c.edgeTimer) clearTimeout(c.edgeTimer); c.edgeSide = side; c.edgeTimer = side ? setTimeout(() => {
            const i = faces.findIndex((f: any) => f.id === (dragRef.current && dragNow.current ? dragNow.current.columnId : '')); const next = faces[i + side];
            if (next) carryTo(next.id); if (carryRef.current) { carryRef.current.edgeSide = 0; carryRef.current.edgeTimer = null; } }, 550) : null; }
        lastPt.current = { x: e.clientX, y: e.clientY };
        const col = columnAt(e.clientX, e.clientY); if (!col || !canTake(displayedColumns.find((c: any) => c.id === col.id), dragRef.current?.appointment)) return;
        const mins = snapStart((e.clientY - col.el.getBoundingClientRect().top) / PX_PER_MIN);
        if (mins !== drag.mins || col.id !== drag.columnId) propose(col.id, mins);
    };
    useEffect(() => {
        if (!carry) return;
        const k = (e: KeyboardEvent) => {
            if (!dragRef.current) return; const d = drag; if (!d || !d.columnId) return;
            const t = e.target as HTMLElement | null; const here = !t || t === document.body || !!t.closest?.('[data-carry-bar], [data-planner-grid]');
            if (!here || t?.closest?.('input, select, textarea, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dropCarry(); }
            else if (e.key === 'Enter') { if ((e.target as HTMLElement)?.closest?.('button, a, input, select, textarea')) return; e.preventDefault(); e.stopPropagation(); moveHere(); }
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); const last = (END_HOUR - START_HOUR) * 60 - (dragRef.current.lenMin || SLOT); propose(d.columnId, Math.max(0, Math.min(last, d.mins + (e.key === 'ArrowDown' ? SLOT : -SLOT)))); }
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); const i = faces.findIndex((f: any) => f.id === d.columnId); const next = faces[i + (e.key === 'ArrowRight' ? 1 : -1)]; if (next) carryTo(next.id); }
        };
        window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
    });   // (each render: it reads the latest proposal)
    // A computer's mouse drags natively; a touch screen moves with "Pick up and move" instead (a long press there opens
    // the menu, never the browser's own drag).
    const carryMoveRef = useRef(carryMove); carryMoveRef.current = carryMove;
    const colEls = useRef<(HTMLElement | null)[]>([]);
    const grabCarried = (e: React.PointerEvent) => {
        if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
        carryRef.current = { grab: 0, edgeTimer: null, edgeSide: 0 }; lastPt.current = { x: e.clientX, y: e.clientY }; setScrolling(true);
        const move = (ev: PointerEvent) => carryMoveRef.current(ev as any);
        const up = () => { const c = carryRef.current; if (c?.edgeTimer) clearTimeout(c.edgeTimer); carryRef.current = null; lastPt.current = null; setScrolling(false); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); unhook.current = null; };
        unhook.current?.(); unhook.current = up;
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    };
    // (Leaving the planner mid-drag lets go of the finger too.)
    const unhook = useRef<(() => void) | null>(null);
    useEffect(() => () => { unhook.current?.(); }, []);

    // ── Press and move (the planner brief, moving a visit) ─────────────────────────────────────────────────────────────
    // A mouse moves a visit once it's pressed and moved a few pixels (a plain click still opens it). A finger holds it
    // for a moment first (moving straight away scrolls the day, as always); let go without moving and its quick menu
    // opens. While it moves, the preview sits on the time slot under the pointer, whoever's column it's in, with the
    // new time, its length, who it'd be with and anything in the way; the visit itself stays where it was, faded, until
    // it's let go. Letting go asks the page to move it to exactly what the preview showed (the same check, review and
    // Undo as everywhere). Escape, or a call or a second finger taking over, puts it back.
    const HOLD_MS_TOUCH = 350, MOVE_PX = 6, TOUCH_SLOP = 8;
    const [live, setLive] = useState<{ id: string; touch: boolean } | null>(null);
    const [lifted, setLifted] = useState<string | null>(null);
    const [menuAsk, setMenuAsk] = useState<{ id: string; n: number } | null>(null);
    const [scrolling, setScrolling] = useState(false);   // (the edge-scrolling loop runs while something moves)
    const lastPt = useRef<{ x: number; y: number } | null>(null);
    const pressRef = useRef<{ item: any; columnId: string; x: number; y: number; touch: boolean; armed: boolean; timer: any; off: () => void } | null>(null);
    const swallowClick = useRef(false);
    const liveStart = (item: any, columnId: string, touch: boolean) => {
        const st = safeDate(item.startTime), en = safeDate(item.endTime);
        const mins0 = Math.max(0, differenceInMinutes(st, setHours(startOfDay(date), START_HOUR)));
        dragRef.current = { id: item.id, appointment: item, lenMin: Math.max(SLOT, differenceInMinutes(en, st)), live: true, from: { columnId, mins: mins0 } };
        swallowClick.current = true; setLifted(null); setLive({ id: item.id, touch }); setScrolling(true); propose(columnId, mins0);
        try { if (typeof document !== 'undefined') { document.body.style.userSelect = 'none'; if (!touch) document.body.style.cursor = 'grabbing'; } } catch { /* fine */ }
    };
    // Where the pointer is: the slot under it, in the column under it (a team member's), or a face in the phone bar.
    const liveAt = (x: number, y: number) => {
        lastPt.current = { x, y }; const d0 = dragRef.current; const d = dragNow.current; if (!d0 || !d0.live) return;
        const under = typeof document !== 'undefined' && document.elementsFromPoint ? (document.elementsFromPoint(x, y) as HTMLElement[]) : [];
        const face = under.map((el) => el.closest?.('[data-carry-face]') as HTMLElement | null).find(Boolean);
        // (Switching the person shown would take away the card the finger is on, and with it the finger's moves: the
        // chosen person is kept, and shown once it's let go.)
        const choose = (id: string) => { if (!canTake(safeColumns.find((c: any) => c.id === id), d0.appointment)) return; if (!sideBySide && isMobile) { d0.faceLock = id; propose(id, dragNow.current ? dragNow.current.mins : 0); } else carryTo(id); };
        if (face) { const id = String(face.dataset.carryFace); if (!d || id !== d.columnId) choose(id); return; }
        if (under.some((el) => el.closest?.('[data-carry-bar]'))) return;
        const c = carryRef.current || (carryRef.current = { grab: 0, edgeTimer: null, edgeSide: 0 });
        const side = x < 24 ? -1 : typeof window !== 'undefined' && x > window.innerWidth - 24 ? 1 : 0;
        if (isMobile && !sideBySide && side !== c.edgeSide) { if (c.edgeTimer) clearTimeout(c.edgeTimer); c.edgeSide = side; c.edgeTimer = side ? setTimeout(() => {
            const i = faces.findIndex((f: any) => f.id === (dragNow.current ? dragNow.current.columnId : '')); const next = faces[i + side];
            if (next) choose(next.id); if (carryRef.current) { carryRef.current.edgeSide = 0; carryRef.current.edgeTimer = null; } }, 550) : null; }
        const col = columnAt(x, y); if (!col) return;
        // A phone showing one person: the face chosen below keeps the visit with them while the finger picks the time.
        const target = !sideBySide && isMobile && d0.faceLock ? d0.faceLock : col.id;
        if (target === col.id && !canTake(displayedColumns.find((c: any) => c.id === col.id), d0.appointment)) return;
        const mins = snapStart((y - col.el.getBoundingClientRect().top) / PX_PER_MIN, d0.lenMin);
        if (!d || mins !== d.mins || target !== d.columnId) propose(target, mins);
    };
    const liveAtRef = useRef(liveAt); liveAtRef.current = liveAt;
    const pressOff = () => { const p = pressRef.current; if (!p) return; clearTimeout(p.timer); p.off(); pressRef.current = null; };
    // Let go (drop) or put back.
    const liveEnd = (drop: boolean) => {
        const d0 = dragRef.current; const d = dragNow.current; pressOff();
        const c = carryRef.current; if (c?.edgeTimer) clearTimeout(c.edgeTimer); carryRef.current = null;
        lastPt.current = null; setLive(null); setLifted(null); setScrolling(false);
        try { if (typeof document !== 'undefined') { document.body.style.userSelect = ''; document.body.style.cursor = ''; } } catch { /* fine */ }
        if (drop && d0?.live && d && d.columnId && onMoveAppointment && !(d0.from && d0.from.columnId === d.columnId && d0.from.mins === d.mins)) {
            onMoveAppointment(d0.appointment, d.columnId, format(new Date(dayZero() + d.mins * 60000), 'HH:mm'));
            if (d0.faceLock) showColumn(d0.faceLock); }
        if (d0?.live) { dragRef.current = null; setDrag(null); }
        setTimeout(() => { swallowClick.current = false; }, 0);
    };
    const liveEndRef = useRef(liveEnd); liveEndRef.current = liveEnd;
    const pressStart = (e: React.PointerEvent, item: any, columnId: string) => {
        if (!onMoveAppointment || carry || live || resizeRef.current || pressRef.current) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const t = e.target as HTMLElement | null;
        if (t?.closest?.('button, a, input, select, textarea, [role="menuitem"], [role="menu"], [data-resize-grip], [data-no-drag]')) return;
        const touch = e.pointerType === 'touch'; const x0 = e.clientX, y0 = e.clientY;
        const move = (ev: PointerEvent) => { const p = pressRef.current; if (!p || touch) return;
            if (!dragRef.current?.live) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > MOVE_PX) liveStart(p.item, p.columnId, false); else return; }
            liveAtRef.current(ev.clientX, ev.clientY); };
        const up = () => { if (touch) return; if (dragRef.current?.live) liveEndRef.current(true); else pressOff(); };
        const cancel = () => { if (dragRef.current?.live) liveEndRef.current(false); else { pressOff(); setLifted(null); } };
        const tmove = (ev: TouchEvent) => { const p = pressRef.current; const f = ev.touches[0]; if (!p || !f) return;
            if (ev.touches.length > 1) { cancel(); return; }
            if (!p.armed) { if (Math.hypot(f.clientX - x0, f.clientY - y0) > TOUCH_SLOP) pressOff(); return; }   // (a scroll)
            if (ev.cancelable) ev.preventDefault();
            if (!dragRef.current?.live) { if (Math.hypot(f.clientX - x0, f.clientY - y0) > MOVE_PX) liveStart(p.item, p.columnId, true); else return; }
            liveAtRef.current(f.clientX, f.clientY); };
        const tend = (ev: TouchEvent) => { const p = pressRef.current; if (!p) return;
            // (A hold isn't a tap: no click or focus follows it, so the menu it opens stays open.)
            if ((p.armed || dragRef.current?.live) && ev.cancelable) ev.preventDefault();
            if (dragRef.current?.live) { liveEndRef.current(true); return; }
            if (p.armed) { swallowClick.current = true; setLifted(null); setMenuAsk((m) => ({ id: p.item.id, n: (m?.n || 0) + 1 })); setTimeout(() => { swallowClick.current = false; setMenuAsk(null); }, 400); }
            pressOff(); };
        const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && dragRef.current?.live) { ev.preventDefault(); ev.stopPropagation(); liveEndRef.current(false); } };
        const ctx = (ev: MouseEvent) => { if (pressRef.current?.armed || dragRef.current?.live) ev.preventDefault(); };
        const off = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel);
            window.removeEventListener('touchmove', tmove); window.removeEventListener('touchend', tend); window.removeEventListener('touchcancel', cancel);
            window.removeEventListener('keydown', key, true); window.removeEventListener('contextmenu', ctx, true); };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel);
        if (touch) { window.addEventListener('touchmove', tmove, { passive: false }); window.addEventListener('touchend', tend, { passive: false }); window.addEventListener('touchcancel', cancel); }
        window.addEventListener('keydown', key, true); window.addEventListener('contextmenu', ctx, true);
        const timer = touch ? setTimeout(() => { const p = pressRef.current; if (!p) return; p.armed = true; setLifted(item.id);
            try { (navigator as any).vibrate?.(12); } catch { /* fine */ } }, HOLD_MS_TOUCH) : null;
        pressRef.current = { item, columnId, x: x0, y: y0, touch, armed: false, timer, off };
    };
    // (Leaving the planner, or another day shown, mid-move puts it back.)
    useEffect(() => () => { const p = pressRef.current; if (p) { clearTimeout(p.timer); p.off(); }
        try { document.body.style.userSelect = ''; document.body.style.cursor = ''; } catch { /* fine */ } }, []);
    // (A phone only lets a touch stop the page scrolling if a listener that can was there before the touch began: this
    // one does nothing itself, so the hold above can keep the day still while a visit moves.)
    useEffect(() => { if (!onMoveAppointment || typeof window === 'undefined') return; const none = () => {};
        window.addEventListener('touchmove', none, { passive: false }); return () => window.removeEventListener('touchmove', none); }, [!!onMoveAppointment]);   // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (dragRef.current?.live) liveEnd(false); else pressOff(); }, [date.getTime()]);   // eslint-disable-line react-hooks/exhaustive-deps
    // Near the edge of the day while something moves, the day scrolls by itself, and the preview stays on the slot under
    // the pointer as it does.
    useEffect(() => {
        if (!scrolling) return; let raf = 0;
        const tick = () => { const p = lastPt.current; const box = scrollContainerRef.current;
            if (p && box) { const r = box.getBoundingClientRect(); const bar = typeof document !== 'undefined' ? document.querySelector('[data-carry-bar]') as HTMLElement | null : null;
                const bottom = Math.min(r.bottom, bar ? bar.getBoundingClientRect().top : r.bottom); const edge = 56;
                const speed = (inside: number) => Math.min(22, Math.ceil(((edge - inside) / edge) * 16));
                // (Over the phone's bar below the day, it stays put: that's for choosing someone.)
                const dy = p.y < r.top + edge ? -speed(p.y - r.top) : p.y > bottom - edge && !(bar && p.y > bottom) ? speed(bottom - p.y) : 0;
                const gut = isMobile ? 40 : 64; const dx = isMobile && !sideBySide ? 0 : p.x < r.left + edge + gut && p.x > r.left ? -speed(p.x - r.left - gut) : p.x > r.right - edge ? speed(r.right - p.x) : 0;
                if (dx || dy) { const t0 = box.scrollTop, l0 = box.scrollLeft; box.scrollBy(dx, dy);
                    if (box.scrollTop !== t0 || box.scrollLeft !== l0) { if (dragRef.current?.live) liveAtRef.current(p.x, p.y); else if (carryRef.current) carryMoveRef.current({ clientX: p.x, clientY: p.y }); } } }
            raf = requestAnimationFrame(tick); };
        raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
    }, [scrolling]);   // eslint-disable-line react-hooks/exhaustive-deps
    // Resizing with the grip: Escape puts it back.
    useEffect(() => { if (!resize) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { resizeRef.current = null; setResize(null); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [resize]);

    // Arrow keys move between visits on a card: up and down through a column by time, left and right to the nearest
    // one in the next column with any. Enter opens it, as before.
    const arrowBetweenVisits = (e: React.KeyboardEvent) => {
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.metaKey || e.ctrlKey) return;
        const from = e.target as HTMLElement; if (!from?.matches?.('[data-visit-card]')) return;
        const box = scrollContainerRef.current; if (!box) return;
        const all = Array.from(box.querySelectorAll<HTMLElement>('[data-visit-card]')).map((el) => ({ el, col: Number(el.closest('[data-col-index]')?.getAttribute('data-col-index') ?? -1), top: el.getBoundingClientRect().top }));
        const me = all.find((x) => x.el === from); if (!me) return;
        let to: typeof me | undefined;
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            // By time, then left to right (two that start together are both reached).
            const col = all.filter((x) => x.col === me.col).sort((a, b) => a.top - b.top || a.el.getBoundingClientRect().left - b.el.getBoundingClientRect().left);
            to = col[col.indexOf(me) + (e.key === 'ArrowDown' ? 1 : -1)];
        } else {
            const step = e.key === 'ArrowRight' ? 1 : -1;
            for (let c = me.col + step; c >= 0 && c < displayedColumns.length && !to; c += step) {
                to = all.filter((x) => x.col === c).sort((a, b) => Math.abs(a.top - me.top) - Math.abs(b.top - me.top))[0];
            }
        }
        if (!to) return;
        e.preventDefault(); to.el.focus(); to.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };

    const renderBill = (item: any) => {
        const dayStart = setHours(startOfDay(date), START_HOUR);
        const dueDate = safeDate(item.dueDate);
        const top = differenceInMinutes(dueDate, dayStart) * PX_PER_MIN;
        const height = 60 * PX_PER_MIN;
        const style = { top: `${top}px`, height: `${height}px`, width: `calc(${item.layout.width} - 0.5rem)`, left: item.layout.left };
        
        return (
            <div key={item.id} className="absolute pr-2 z-10" style={style}>
                <Card className="h-full border border-amber-600/40 bg-amber-500/[0.07] hover:bg-amber-500/[0.12] transition-colors cursor-pointer overflow-hidden shadow-none rounded-xl sm:rounded-2xl">
                    <CardContent className="p-2 sm:p-3 flex flex-col justify-center h-full gap-0.5 sm:gap-1 text-left">
                        <div className="flex items-center gap-1.5 sm:gap-2">
                            <Landmark className="w-3 h-3 sm:w-4 sm:h-4 text-amber-700" />
                            <p className="text-[12px] sm:text-[12px] font-semibold text-amber-800 truncate">{item.definition?.name || 'Bill'}</p>
                        </div>
                        <p className="font-semibold text-sm sm:text-lg text-amber-900">${item.definition?.amount?.toFixed(2) || '0.00'}</p>
                        <Badge variant="outline" className="w-fit h-4 sm:h-5 px-1 sm:px-1.5 text-[12px] sm:text-[12px] border-amber-600/30 text-amber-800 font-semibold">Due Today</Badge>
                    </CardContent>
                </Card>
            </div>
        );
    }

    // ── WHICH CARDS BELONG TOGETHER ─────────────────────────────────────────
    // A party of five and a three-provider visit both land on the board as
    // separate cards in separate columns, which read as five and three
    // unrelated strangers. Front desk then greeted them one at a time and
    // moved one card when the whole booking shifted. This indexes every visit
    // once so each card can say what it is part of and where it sits in it.
    const visitIndex = useMemo(() => {
        const groups = new Map<string, { kind: 'party' | 'chain'; ids: string[] }>();
        const all: any[] = [];
        if (itemsByColumn) {
            const seen = new Set<string>();
            for (const items of Array.from(itemsByColumn.values()) as any[]) {
                for (const it of (items || [])) {
                    if (it?.itemType && it.itemType !== 'appointment') continue;
                    if (!it?.id || it.isSecondary || seen.has(it.id)) continue;
                    seen.add(it.id);
                    all.push(it);
                }
            }
        }
        for (const it of all) {
            const key = it.groupBookingId || it.groupId
                ? `party:${it.groupBookingId || it.groupId}`
                : it.multiProviderGroupId
                ? `chain:${it.multiProviderGroupId}`
                : null;
            if (!key) continue;
            const g = groups.get(key) || { kind: (it.groupBookingId || it.groupId ? 'party' : 'chain') as 'party' | 'chain', ids: [] };
            g.ids.push(it.id);
            groups.set(key, g);
        }
        // Order within a visit is chronological, so "2 of 3" means the second
        // thing that happens — not the second row Firestore handed back.
        const byId = new Map(all.map((it) => [it.id, it]));
        const out = new Map<string, { kind: 'party' | 'chain'; position: number; total: number; label: string; names: string[] }>();
        for (const g of groups.values()) {
            if (g.ids.length < 2) continue;
            const ordered = [...g.ids].sort((a, b) => {
                const av = safeDate(byId.get(a)?.startTime).getTime();
                const bv = safeDate(byId.get(b)?.startTime).getTime();
                return av - bv;
            });
            // Each person's name, so a party's cards show their faces side by side.
            const names = ordered.map((id) => { const it = byId.get(id); return String(it?.clientName || (clients || []).find((c: any) => c.id === it?.clientId)?.name || 'Guest'); });
            ordered.forEach((id, i) => {
                out.set(id, {
                    kind: g.kind,
                    position: i + 1,
                    total: ordered.length,
                    names,
                    label: g.kind === 'party'
                        ? `Party of ${ordered.length}, guest ${i + 1}`
                        : `One visit, stop ${i + 1} of ${ordered.length}`,
                });
            });
        }
        return out;
    }, [itemsByColumn, clients]);

    // Running behind, live: a visit in service that is over stretches past its booked end, and every visit it pushes
    // back is drawn at its new expected start (with a faint outline where it was booked). Booking times are not changed.
    const [liveNow, setLiveNow] = useState(() => Date.now());
    useEffect(() => { if (!isToday(date)) return; const t = setInterval(() => setLiveNow(Date.now()), 30000); return () => clearInterval(t); }, [date]);
    const delayView = useMemo(() => {
        if (!isToday(date)) return null;
        const seen = new Set<string>(); const appts: any[] = [];
        for (const list of (itemsByColumn instanceof Map ? Array.from(itemsByColumn.values()) : Object.values(itemsByColumn || {})) as any[][]) for (const it of list || []) if (it && (!it.itemType || it.itemType === 'appointment') && it.startTime && !seen.has(it.id)) { seen.add(it.id); appts.push(it); }
        const chain = delayChain({ appts, services: services || [], now: liveNow, settings: delaySettings(tenant) });
        if (!chain.length) return null;
        const late = new Map<string, { min: number; endMs: number }>(); const pushed = new Map<string, { min: number; expectedMs: number; byName: string }>();
        for (const d of chain) { late.set(d.visitId, { min: d.delayMin, endMs: d.clientEndMs });
            for (const k of d.next) { const cur = pushed.get(k.id); if (!cur || k.lateMin > cur.min) pushed.set(k.id, { min: k.lateMin, expectedMs: k.expectedMs, byName: String(d.clientName).split(' ')[0] }); } }
        return { late, pushed };
    }, [date, itemsByColumn, services, tenant, liveNow]);

    // Real double bookings on each person's day (lib/visit-overlap): both visits need hands at the same time. A visit inside
    // another's processing time was planned and stays quiet.
    const clashById = useMemo(() => {
        const out = new Map<string, { fromMs: number; toMs: number; other: any; first: boolean }>();
        // By provider, across every column: in the rooms or chairs view a provider's visits sit in different columns, and
        // two clients in one room during one's processing time aren't a double booking.
        const byStaff = new Map<string, any[]>(); const seen = new Set<string>();
        for (const column of safeColumns) for (const it of (itemsByColumn?.get(column.id) || []) as any[]) {
            if (!(!it.itemType || it.itemType === 'appointment') || !it.startTime || !it.endTime || it.isSecondary || seen.has(it.id)) continue;
            seen.add(it.id); const k = String(it.staffId || `column-${column.id}`); byStaff.set(k, [...(byStaff.get(k) || []), it]);
        }
        for (const visits of Array.from(byStaff.values())) {
            for (const c of clashesOf(visits, (a: any) => (services || []).find((x: any) => x.id === a.serviceId))) {
                const x = visits.find((v: any) => v.id === c.a), y = visits.find((v: any) => v.id === c.b);
                const xTop = safeDate(x.startTime).getTime(), yTop = safeDate(y.startTime).getTime();
                out.set(c.a, { fromMs: c.fromMs, toMs: c.toMs, other: y, first: xTop <= yTop });
                out.set(c.b, { fromMs: c.fromMs, toMs: c.toMs, other: x, first: yTop < xTop });
            }
        }
        return out;
    }, [itemsByColumn, safeColumns, services]);

    // More than two at once: a stack in the gutter where the hidden ones start, that opens the list of them, each a row
    // that opens its visit. A found visit inside it lights the stack.
    const renderStack = (item: any) => {
        const stacks = item.layout?.stacks; if (!stacks?.length) return null;
        return stacks.map((st: any) => {
        const top = stackTopPx(st);
        const label = `+${st.items.length}`;
        const found = (!!focusId && st.items.some((v: any) => v.id === focusId)) || (!!focusGroup && st.items.some((v: any) => partyKeyOf(v) === focusGroup));
        return (
            <Popover key={`${item.id}-stack-${st.topMs}`}>
                <PopoverTrigger asChild>
                    <button type="button" data-stack-of={st.items.map((v: any) => v.id).join(' ')} aria-label={`${st.items.length} more ${st.items.length === 1 ? 'visit' : 'visits'} from ${format(st.at, 'h:mm a')}. Open the list.`}
                        className={cn("absolute z-[12] flex h-11 min-w-11 items-center justify-center rounded-xl border px-2 text-[14px] font-semibold tabular-nums active:scale-95 transition-transform", found && "outline outline-4 outline-primary/60")}
                        style={{ top: `${top}px`, right: 4, background: 'var(--vs-card)', borderColor: 'var(--vs-line-strong)', color: 'var(--vs-ink)' }}>
                        {label}
                    </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 rounded-2xl p-1.5">
                    <p className="px-2.5 pb-1 pt-1.5 text-[13px] font-semibold">Also on from {format(st.at, 'h:mm')}</p>
                    {st.items.map((v: any) => { const cl = (clients || []).find((c: any) => c.id === v.clientId); const sv = (services || []).find((x: any) => x.id === v.serviceId); const edge = TONE[visitTone(v)].edge;
                        return (
                            <button key={v.id} type="button" onClick={() => onViewDetails?.(v)} className="flex min-h-12 w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-secondary">
                                <span aria-hidden className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: edge }} />
                                <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-semibold">{cl?.name || v.clientName || 'Guest'}</span>
                                    <span className="block truncate text-[12.5px] text-muted-foreground">{sv?.name || v.serviceName || 'Service'}, {format(safeDate(v.startTime), 'h:mm')} to {format(safeDate(v.endTime), 'h:mm a')}</span></span>
                            </button>); })}
                </PopoverContent>
            </Popover>); });
    };

    // Where a visit's card is drawn, in pixels down the grid: its setup band on top (not for a walk-in, whose pads are
    // inside its times), moved down while a running-over visit pushes it back.
    const boxOf = (it: any) => {
        const dayStart = setHours(startOfDay(date), START_HOUR);
        const sv = (services || []).find((x: any) => x.id === it.serviceId);
        const walk = it.isWalkIn === true || it.source === 'walk-in' || String(it.id || '').startsWith('apt-walkin-');
        const pb = walk ? 0 : Number(sv?.padBefore) || 0, pa = walk ? 0 : Number(sv?.padAfter) || 0;
        const st = safeDate(it.startTime), en = safeDate(it.endTime);
        const pushed = delayView?.pushed.get(it.id); const shift = pushed && pushed.min >= 1 ? pushed.min * PX_PER_MIN : 0;
        const top = differenceInMinutes(subMinutes(st, pb), dayStart) * PX_PER_MIN + shift;
        return { top, height: Math.max(44, Math.max(10, differenceInMinutes(en, st) + pb + pa) * PX_PER_MIN) };
    };
    // The notches in a first-column card where the second column sits, from where each is drawn; merged
    // where they touch. Null when its own name rows would be cut (it then keeps to half the width).
    const STACK_PX = 44;
    const stackTopPx = (st: any) => Math.max(0, differenceInMinutes(new Date(st.topMs), setHours(startOfDay(date), START_HOUR)) * PX_PER_MIN);
    const notchesOf = (item: any, top: number, height: number): [number, number][] | null => {
        const nw = item.layout?.notchWith; if (!nw) return null;
        const spans: [number, number][] = (nw.items || []).map((o: any) => { const b = boxOf(o); return [b.top - top, b.top + b.height - top] as [number, number]; });
        for (const st of item.layout.runStacks || []) { const t = stackTopPx(st) - top; spans.push([t, t + STACK_PX]); }
        const inside = spans.map(([a, b]) => [Math.max(0, a), Math.min(height, b)] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
        const merged: [number, number][] = [];
        for (const sp of inside) { const last = merged[merged.length - 1]; if (last && sp[0] <= last[1] + 4) last[1] = Math.max(last[1], sp[1]); else merged.push([sp[0], sp[1]]); }
        if (!merged.length) return [];
        return merged.every(([y1]) => y1 >= 46) ? merged : null;
    };

    const renderAppointment = (item: any, columnId?: string) => {
        if (item.layout?.stacked) return null;
        const dayStart = setHours(startOfDay(date), START_HOUR);
        const startTime = safeDate(item.startTime);
        const endTime = safeDate(item.endTime);

        // A walk-in is not a booked reservation and must not be measured like one.
        // Both writers of a walk-in's card (/api/walkins and the Terminal's
        // assign-by-hand) already bake the pad minutes INTO endTime, and its start
        // is literally "now". See the pad maths below for why that matters.
        const isWalkIn = item.isWalkIn === true
            || item.source === 'walk-in'
            || String(item.id || '').startsWith('apt-walkin-');

        let service: any = (services || []).find(s => s.id === item.serviceId);
        // Same rescue the client gets on the next line. A walk-in for a service
        // that was renamed, archived, or never resolved used to return null here,
        // so the card VANISHED from the planner — the guest was in the building,
        // sitting in a chair, and invisible to whoever was running the floor.
        // Better a card that says "Service" than no card at all.
        if (!service) {
            const mins = Math.max(15, differenceInMinutes(endTime, startTime) || Number(item.estimatedDuration) || 30);
            service = {
                id: item.serviceId || `unknown-${item.id}`,
                name: item.serviceName || 'Service',
                duration: mins, price: 0, category: '', description: '',
                padBefore: 0, padAfter: 0, isActive: true,
            } as any;
        }
        let client = (clients || []).find(c => c.id === item.clientId);
        if (!client && item.clientName) client = { id: item.clientId, name: item.clientName, email: '', phone: '', avatarUrl: '', lifetimeValue: 0, lastAppointment: '' } as any;
        if (!client) return null;

        // Pads are drawn for a booked appointment because the tech needs setup and
        // turnaround time reserved around it. For a walk-in they are already inside
        // endTime, so adding them again made the card too tall by 2x(pad) AND
        // shifted it UP by padBefore — which is how a guest who checked in at 2:05
        // ended up floating ABOVE the red now-line, looking like a 1:50 booking.
        /* Optional-chained for the same reason as AppointmentCard: `service`
         * is a lookup by id and comes back undefined whenever the service was
         * renamed, deleted, or never matched. Throwing here kills the whole
         * timeline render, which the user experiences as cards that cannot be
         * tapped at all. */
        const padBefore = isWalkIn ? 0 : (service?.padBefore || 0);
        const padAfter = isWalkIn ? 0 : (service?.padAfter || 0);
        const cardStart = subMinutes(startTime, padBefore);
        const minsFromTop = differenceInMinutes(cardStart, dayStart);
        // renderEvent and renderBooking have both had this guard for ages;
        // renderAppointment did not. A bad or missing date produced a negative
        // top and the card was drawn off the top edge of the grid, unreachable.
        if (minsFromTop < 0) return null;
        // Never draw a zero-height card. 10 minutes is the floor, which is still
        // tall enough to click.
        const totalDuration = Math.max(10, differenceInMinutes(endTime, startTime) + padBefore + padAfter);
        const MIN_CARD_PX = 44;
        const pushedBy = delayView?.pushed.get(item.id); const shiftPx = pushedBy && pushedBy.min >= 1 ? pushedBy.min * PX_PER_MIN : 0;
        const bookedTop = minsFromTop * PX_PER_MIN; const top = bookedTop + shiftPx;
        const resizing = resize && resize.id === item.id && !item.isSecondary ? resize : null;
        const startMin = differenceInMinutes(startTime, dayStart);
        const height = Math.max(MIN_CARD_PX, (resizing ? resizing.endMin - startMin + padBefore + padAfter : totalDuration) * PX_PER_MIN);
        const movable = !!onMoveAppointment && !item.isSecondary && !['completed', 'cancelled', 'declined', 'servicing', 'no_show', 'expired'].includes(String(item.status));
        const sizable = movable && !!onResizeAppointment && !isMobile && !item.bookedEndTime && !isWalkIn && !(pushedBy && pushedBy.min >= 1);
        const endMinNow = differenceInMinutes(endTime, dayStart);
        // The end follows the grip, snapped to the interval; never shorter than one interval.
        const endFromPointer = (el: HTMLElement, clientY: number) => {
            const colTop = (el.parentElement as HTMLElement).getBoundingClientRect().top - top;
            return snapEnd((clientY - colTop) / PX_PER_MIN - padAfter, startMin, START_HOUR, SLOT);
        };
        const sizeTo = (endMin: number) => {
            const r0 = resizeRef.current; if (!r0) return;
            const from = startTime.getTime(), to = dayZero() + endMin * 60000;
            setResize({ id: item.id, endMin, note: inTheWay(r0.columnId, from, to, item.id), money: profitChange(item, { minutes: endMin - startMin }) });
        };
        const sizeDone = (save: boolean) => {
            const r0 = resizeRef.current; resizeRef.current = null; const r = resize; setResize(null);
            if (save && r0 && r && r.id === item.id && r.endMin !== r0.origEndMin) onResizeAppointment?.(item, new Date(dayZero() + r.endMin * 60000));
        };
        // A first-column card is full width with notches where the second column sits; half width when a notch would cut
        // its name rows, and plain full width when nothing sits beside it after all.
        const notches = notchesOf(item, top, height);
        const lay = item.layout.notchWith ? (notches === null ? { width: item.layout.half, left: '0%' } : { width: item.layout.width, left: '0%' }) : item.layout;
        const style = { top: `${top}px`, height: `${height}px`, width: `calc(${lay.width} - 0.25rem)`, left: lay.left };
        const notched = !!notches && notches.length > 0;
        // In the second column, the rows a stack is pinned beside keep clear of it.
        const keepClear: [number, number][] = item.layout.notchWith ? [] : (item.layout.runStacks || []).map((st: any) => [stackTopPx(st) - top, stackTopPx(st) - top + STACK_PX] as [number, number]).filter(([a, b]: [number, number]) => b > 0 && a < height);

        const group = visitIndex.get(item.id);

        const clash = clashById.get(item.id) || null;
        // Drawn by the earlier of the two, or by this one when the earlier is tucked in a stack.
        const clashTop = clash && (clash.first || stackedIds.has(clash.other?.id)) ? differenceInMinutes(new Date(clash.fromMs), dayStart) * PX_PER_MIN : null;
        const lateBy = delayView?.late.get(item.id);
        const overPx = lateBy ? Math.max(0, (lateBy.endMs - endTime.getTime()) / 60000) * PX_PER_MIN : 0;
        const overTop = top + height - padAfter * PX_PER_MIN;
        return (
            <React.Fragment key={`${item.id}-${item.isSecondary ? 'sec' : 'pri'}-f`}>
            {shiftPx > 0 && <div aria-hidden className="pointer-events-none absolute z-[4] rounded-xl" style={{ top: `${bookedTop}px`, height: `${height}px`, width: `calc(${notched ? item.layout.half : lay.width} - 0.25rem)`, left: lay.left, border: '1.5px dashed color-mix(in srgb, #b42318 45%, transparent)', background: 'color-mix(in srgb, #b42318 4%, transparent)' }}>
                {shiftPx >= 18 && <span className="absolute left-2 top-0.5 text-[11px] font-[600]" style={{ color: 'var(--bad-ink)' }}>Booked {format(startTime, 'h:mm')}</span>}</div>}
            {clashTop !== null && <div aria-hidden className="pointer-events-none absolute left-0 right-1 z-[13] h-0.5 rounded-full" style={{ top: `${clashTop}px`, background: 'var(--vs-late)' }} />}
            {overPx > 2 && <div aria-hidden className="pointer-events-none absolute z-[11] flex items-end rounded-b-xl px-2 pb-1" style={{ top: `${overTop}px`, height: `${overPx}px`, width: `calc(${notched ? item.layout.half : lay.width} - 0.25rem)`, left: lay.left, background: 'repeating-linear-gradient(-45deg, color-mix(in srgb, #b42318 22%, transparent) 0 5px, color-mix(in srgb, #b42318 8%, transparent) 5px 10px)', borderLeft: '3px solid #b42318' }}>
                {overPx > 14 && <span className="rounded-full bg-card/90 px-1.5 text-[11px] font-[700] tabular-nums" style={{ color: 'var(--bad-ink)' }}>{mins(lateBy!.min)} over, done about {format(new Date(lateBy!.endMs), 'h:mm')}</span>}</div>}
            <div
                key={`${item.id}-${item.isSecondary ? 'sec' : 'pri'}`}
                data-apt-id={item.id}
                className={cn(
                    "group absolute pr-1 z-10 overflow-hidden rounded-xl transition-[top] duration-700 ease-out",
                    item.isSecondary && "opacity-80",
                    // Drawn inside the card (an outline sits above it), so a notched card's cut-out never hides it.
                    focusId === item.id && "z-20 outline outline-4 -outline-offset-4 outline-primary/60",
                    focusGroup && (partyKeyOf(item) === focusGroup ? "z-20 outline outline-[3px] -outline-offset-[3px] outline-[color:var(--vs-ink)]" : "opacity-35 motion-safe:transition-opacity"),
                    // (Where it was, while it moves: faded, outlined.)
                    drag?.id === item.id && "opacity-40 outline-dashed outline-2 -outline-offset-2 outline-[color:var(--vs-ink)]",
                    resizing && "z-[25] overflow-visible",
                )}
                style={notched ? { ...style, clipPath: `polygon(0 0, 100% 0, ${notches!.map(([y1, y2]) => `100% ${y1}px, calc(50% - 3px) ${y1}px, calc(50% - 3px) ${y2}px, 100% ${y2}px`).join(', ')}, 100% 100%, 0 100%)` } : style}
                onPointerDown={movable && !resizing ? (e) => pressStart(e, item, columnId || item.staffId) : undefined}
                onClickCapture={(e) => { if (swallowClick.current) { e.preventDefault(); e.stopPropagation(); } }}
                onDragStart={(e) => e.preventDefault()}
            >
                <AppointmentCard
                    appointment={item} client={client} service={service} style={{ height: '100%'}} heightPx={height} isPhone={isMobile} party={group} notched={notched} narrowFromPx={notched ? Math.min(...notches!.map((n) => n[0])) : undefined} keepClear={keepClear.length ? keepClear : undefined}
                    clash={clash ? { fromMs: clash.fromMs, toMs: clash.toMs, onFix: () => onViewDetails?.(fixFirst(item, clash.other)) } : null} expectedStartMs={pushedBy && pushedBy.min >= 1 ? pushedBy.expectedMs : undefined}
                    edgeColor={colourBy === 'provider' ? PROVIDER_COLOURS[Math.max(0, safeColumns.findIndex((c: any) => c.id === item.staffId)) % PROVIDER_COLOURS.length] : undefined}
                    onUpdateStatus={onUpdateStatus} onDelete={onDeleteAppointment}
                    onCompleteClick={onCompleteClick} onPrintReceipt={onPrintReceipt} onPrintTicket={onPrintTicket}
                    onEdit={onEditAppointment} onReschedule={onReschedule} onRebook={onRebook}
                    onStartService={onStartService} onFinishService={onFinishService}
                    onBookNewForClient={onBookNewForClient} onViewDetails={onViewDetails} onShowGroup={onShowGroup && partyKeyOf(item) ? () => onShowGroup(item) : undefined}
                    onApproveRequest={onApproveRequest} onDeclineRequest={onDeclineRequest}
                    onReportIssue={onReportIssue} canDeclineDirectly={canDeclineDirectly}
                    allServices={services}
                    onResolveIssue={onResolveIssue} canResolveIssues={canResolveIssues}
                    resources={resources} transactions={allTransactions}
                    onChangeLength={movable && onChangeLength && !item.bookedEndTime && !isWalkIn && !(pushedBy && pushedBy.min >= 1) ? onChangeLength : undefined} onDuplicate={!item.isSecondary && onDuplicate ? onDuplicate : undefined}
                    onPickUp={movable && !carry ? () => pickUp(item, columnId || item.staffId) : undefined}
                    holdToMove={movable && !!onMoveAppointment} menuSignal={menuAsk && menuAsk.id === item.id ? menuAsk.n : 0} lifted={lifted === item.id}
                />
                {sizable && (() => { const endMin = resizing ? resizing.endMin : endMinNow; const len = endMin - startMin; const endsAt = format(new Date(dayZero() + endMin * 60000), 'h:mm a');
                    return <>
                    {resizing && <div aria-hidden className="pointer-events-none absolute bottom-5 left-1 z-[4] max-w-[calc(100%-0.5rem)] rounded-lg px-2 py-1 text-[12.5px] shadow-none" style={{ background: 'var(--vs-card)', color: 'var(--vs-ink)', border: `1.5px solid ${resizing.note ? 'var(--vs-late)' : 'var(--accent)'}` }}>
                        <span className="block font-semibold tabular-nums">Ends {endsAt}, {len} minutes</span>
                        {resizing.note && <span className="block font-semibold" style={{ color: 'var(--vs-late-ink)' }}>{resizing.note}</span>}
                        {resizing.money && <span className="block" style={{ color: 'var(--vs-muted-strong)' }}>{resizing.money}</span>}
                    </div>}
                    <div role="slider" tabIndex={0} aria-label={`Length of ${String(item.clientName || 'this').split(' ')[0]}’s visit`} aria-valuemin={SLOT} aria-valuemax={24 * 60} aria-valuenow={len} aria-valuetext={`${len} minutes, ends ${endsAt}`}
                        data-resize-grip
                        className="group/grip absolute inset-x-0 bottom-0 z-[3] flex h-4 cursor-ns-resize touch-none items-end justify-center pb-1 outline-none [@media(pointer:coarse)]:hidden"
                        onPointerDown={(e) => { if (e.button !== 0 || e.pointerType === 'touch') return; e.preventDefault(); e.stopPropagation(); try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* fine */ } resizeRef.current = { id: item.id, columnId: columnId || item.staffId, origEndMin: endMinNow }; sizeTo(endMinNow); }}
                        onPointerMove={(e) => { if (resizeRef.current?.id !== item.id) return; sizeTo(endFromPointer(e.currentTarget as HTMLElement, e.clientY)); }}
                        onPointerUp={() => { if (resizeRef.current?.id === item.id) sizeDone(true); }} onPointerCancel={() => sizeDone(false)}
                        onClick={(e) => e.stopPropagation()} onBlur={() => { if (resizeRef.current?.id === item.id) sizeDone(false); }}
                        onKeyDown={(e) => {
                            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); if (!resizeRef.current) resizeRef.current = { id: item.id, columnId: columnId || item.staffId, origEndMin: endMinNow };
                                sizeTo(Math.max(startMin + SLOT, Math.min(24 * 60 - START_HOUR * 60, endMin + (e.key === 'ArrowDown' ? SLOT : -SLOT)))); }
                            else if (e.key === 'Enter' && resizeRef.current) { e.preventDefault(); e.stopPropagation(); sizeDone(true); }
                            else if (e.key === 'Escape' && resizeRef.current) { e.preventDefault(); e.stopPropagation(); sizeDone(false); } }}>
                        <span aria-hidden className="h-1 w-8 rounded-full opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible/grip:opacity-100" style={{ background: 'var(--vs-muted-strong)' }} />
                    </div></>; })()}
            </div>
            </React.Fragment>
        );
    };

    const renderEvent = (item: any) => {
        const dayStart = setHours(startOfDay(date), START_HOUR);
        const startTime = safeDate(item.startTime);
        const endTime = safeDate(item.endTime);
        const mins = differenceInMinutes(startTime, dayStart);
        if (mins < 0) return null;
        const style = { top: `${mins * PX_PER_MIN}px`, height: `${differenceInMinutes(endTime, startTime) * PX_PER_MIN}px`, width: `calc(${item.layout.width} - 0.5rem)`, left: item.layout.left };
        return (
             <div key={item.id} className="absolute pr-2 z-10" style={style}>
                <EventCard event={item} transactions={dailyTransactions?.filter(t => t.relatedEventId === item.id) || []} onChecklistItemToggle={onChecklistItemToggle} onEditEvent={onEditEvent} />
            </div>
        )
    };

    // Standout card for booth tours & paid reservations on the Studio lane.
    const renderBooking = (item: any) => {
        const dayStart = setHours(startOfDay(date), START_HOUR);
        const startTime = safeDate(item.startTime);
        const endTime = safeDate(item.endTime);
        const mins = differenceInMinutes(startTime, dayStart);
        if (mins < 0) return null;
        const height = Math.max(30, differenceInMinutes(endTime, startTime) * PX_PER_MIN);
        const style = { top: `${mins * PX_PER_MIN}px`, height: `${height}px`, width: `calc(${item.layout.width} - 0.5rem)`, left: item.layout.left };
        const fmtT = (d: Date) => { try { return format(d, 'h:mma').toLowerCase(); } catch { return ''; } };
        const isTour = item.type === 'tour';
        const live = item.status === 'checked_in';
        const overageDue = item.overageStatus === 'due' || (item.overageDueCents || 0) > 0;
        const balanceDue = (item.balanceDueCents || 0) > 0;
        const med = height > 58;
        const tall = height > 104;
        const scheme = live
            ? { bg: 'bg-emerald-500/[0.07]', border: 'border-emerald-600/50', text: 'text-emerald-900', badge: 'bg-emerald-600' }
            : isTour
            ? { bg: 'bg-card', border: 'border-foreground/30 border-dashed', text: 'text-foreground', badge: 'bg-foreground/70' }
            : { bg: 'bg-card', border: 'border-border', text: 'text-foreground', badge: 'bg-foreground/70' };
        const label = isTour ? 'Tour' : (item.bookingType === 'hourly' ? 'Hourly' : 'Day rental');
        return (
            <div key={item.id} className="absolute pr-2 z-10" style={style}>
                <div className={cn('relative h-full rounded-xl sm:rounded-2xl border overflow-hidden shadow-none transition-colors p-1.5 sm:p-2', scheme.bg, scheme.border)}>
                    <a
                        href={isTour
                            ? `/pipeline?lead=${encodeURIComponent(String(item.id).replace(/^tour-/, ''))}`
                            : ((item.phone || item.email) ? `/booths?contact=${encodeURIComponent(item.phone || item.email)}` : '/booths')}
                        aria-label={`Open ${label.toLowerCase()} for ${item.guestName || item.name || 'guest'}`}
                        className="absolute inset-0 z-0"
                    />
                    <div className="relative z-10 flex items-center justify-between gap-1 pointer-events-none">
                        <span className={cn('inline-flex items-center gap-0.5 text-[12px] sm:text-[12px] font-semibold  text-white rounded-full px-1.5 py-0.5', scheme.badge)}>
                            {isTour ? <Eye className="w-2 h-2" /> : <DollarSign className="w-2 h-2" />}{label}
                        </span>
                        {live ? (
                            <span className="inline-flex items-center gap-1 text-[12px] sm:text-[12px] text-emerald-800"><span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" /><LiveTimer startIso={item.checkedInAt} bookedEndIso={item.bookedEndIso} overageRateCentsPerHour={item.overageRateCentsPerHour} /></span>
                        ) : (
                            <span className={cn('text-[12px] sm:text-[12px] font-semibold ', scheme.text)}>{item.tourTimeTBD ? 'Time TBD' : fmtT(startTime)}</span>
                        )}
                    </div>
                    <p className={cn('relative z-10 pointer-events-none font-semibold text-[11px] sm:text-sm tracking-tight truncate mt-0.5', scheme.text)}>{item.guestName || item.name || 'Guest'}</p>
                    {med && <p className="relative z-10 pointer-events-none text-[12px] sm:text-[12px] font-bold text-muted-foreground truncate">{item.boothName || item.location || ''}{!live && !isTour ? `, ${fmtT(startTime)} to ${fmtT(endTime)}` : ''}</p>}
                    {(overageDue || balanceDue) && (
                        <div className="relative z-10 pointer-events-none flex flex-wrap gap-1 mt-1">
                            {overageDue && <span className="text-[12px] font-semibold bg-destructive text-white rounded-full px-1.5 py-0.5">Overage due</span>}
                            {balanceDue && <span className="text-[12px] font-semibold bg-amber-700 text-white rounded-full px-1.5 py-0.5">Balance ${(item.balanceDueCents / 100).toFixed(0)}</span>}
                        </div>
                    )}
                    {tall && item.phone && (
                        <div className="relative z-20 flex gap-1 mt-1.5">
                            <a href={`tel:${item.phone}`} aria-label={`Call ${item.guestName || item.name || 'guest'}`} className="flex-1 inline-flex min-h-9 items-center justify-center gap-1 text-[12.5px] font-semibold rounded-full bg-card/80 border py-1 active:scale-95"><Phone className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />Call</a>
                            <a href={`sms:${item.phone}`} aria-label={`Text ${item.guestName || item.name || 'guest'}`} className="flex-1 inline-flex min-h-9 items-center justify-center gap-1 text-[12.5px] font-semibold rounded-full bg-card/80 border py-1 active:scale-95"><MessageSquare className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />Text</a>
                        </div>
                    )}
                </div>
            </div>
        );
    };

    useEffect(() => {
        if (!focusId || !scrollContainerRef.current) return;
        const el = (scrollContainerRef.current.querySelector(`[data-apt-id="${focusId}"]`) || scrollContainerRef.current.querySelector(`[data-stack-of~="${focusId}"]`)) as HTMLElement | null;
        if (!el) return;
        const top = el.offsetTop - (scrollContainerRef.current.clientHeight / 3);
        scrollContainerRef.current.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        const timer = setTimeout(() => { if (typeof onFocusSettled === 'function') onFocusSettled(); }, 2200);
        return () => clearTimeout(timer);
    }, [focusId, date, columns, onFocusSettled]);

    // Where the day opens: where you left it (spots, in minutes from midnight), else today at now. It's placed again
    // while the day's first hour or the density settles, until you move it yourself; a visit changing never throws you
    // back to now. placeAgain re-places it after the page was hidden (the phone's visit page).
    const placedFor = useRef<string | null>(null); const userMoved = useRef(false); const againSeen = useRef(placeAgain);
    const spotDay = format(date, 'yyyy-MM-dd');
    const moved = () => { userMoved.current = true; };
    useEffect(() => {
        const el = scrollContainerRef.current; if (!el || !displayedColumns.length) return;
        const again = againSeen.current !== placeAgain; againSeen.current = placeAgain;
        if (placedFor.current !== spotDay) { placedFor.current = spotDay; userMoved.current = false; }
        else if (userMoved.current && !again) return;
        const sp = spots?.[spotDay];
        if (sp) { el.scrollTo({ top: Math.max(0, (sp.min - START_HOUR * 60) * PX_PER_MIN), left: sp.left }); return; }
        if (isToday(date)) {
            const pos = (differenceInMinutes(new Date(), setHours(startOfDay(new Date()), START_HOUR)) * PX_PER_MIN) - (el.clientHeight / 3);
            el.scrollTo({ top: Math.max(0, pos) });
        }
    }, [spotDay, displayedColumns.length, START_HOUR, PX_PER_MIN, placeAgain]); // eslint-disable-line react-hooks/exhaustive-deps

    const gridStyle = { gridTemplateColumns: `repeat(${displayedColumns.length}, minmax(${isMobile ? (displayedColumns.length > 1 ? '44vw' : '0') : '280px'}, 1fr))` };

    // A GROUP, JOINED: one soft band behind a party's (or a multi-provider visit's) cards, from its first column to its
    // last and over the time they share, so it reads as one booking instead of strangers in separate columns.
    const groupBands = (() => {
        const n = displayedColumns.length; if (n < 2) return [];
        const by = new Map<string, { kind: 'party' | 'chain'; name: string | null; cols: Set<number>; start: number; end: number; ids: string[] }>();
        displayedColumns.forEach((column: any, ci: number) => {
            for (const it of (positionedItemsByColumn.get(column.id) || []) as any[]) {
                if (it?.itemType && it.itemType !== 'appointment') continue;
                const gid = it.groupBookingId || it.groupId || it.multiProviderGroupId; if (!gid || ['cancelled', 'canceled', 'no_show'].includes(String(it.status || ''))) continue;
                const key = `${it.multiProviderGroupId && !it.groupBookingId && !it.groupId ? 'chain' : 'party'}:${gid}`;
                const st = safeDate(it.startTime).getTime(), en = safeDate(it.endTime).getTime(); if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
                const g = by.get(key) || { kind: key.startsWith('chain') ? 'chain' : 'party', name: (it.groupName || null) as string | null, cols: new Set<number>(), start: st, end: en, ids: [] as string[] };
                g.cols.add(ci); g.start = Math.min(g.start, st); g.end = Math.max(g.end, en); if (!g.ids.includes(it.id)) g.ids.push(it.id); if (!g.name && it.groupName) g.name = it.groupName;
                by.set(key, g);
            }
        });
        const dayStart = setHours(startOfDay(date), START_HOUR).getTime();
        return Array.from(by.entries()).filter(([, g]) => g.cols.size > 1).map(([key, g]) => {
            const lo = Math.min(...Array.from(g.cols)), hi = Math.max(...Array.from(g.cols));
            const top = Math.max(0, (g.start - dayStart) / 60000 * PX_PER_MIN) - 6, height = Math.max(28, (g.end - g.start) / 60000 * PX_PER_MIN) + 12;
            const label = g.kind === 'party' ? `${g.name ? `${g.name}, ` : ''}party of ${g.ids.length}` : `One visit, ${g.ids.length} providers`;
            return { key, top, height, left: `calc(${(lo / n) * 100}% + 2px)`, width: `calc(${((hi - lo + 1) / n) * 100}% - 4px)`, label };
        });
    })();

    if (_MISSING_CARDS.length > 0) {
        return (
            <div className="m-4 p-4 rounded-xl border border-red-300 bg-red-50 text-sm text-red-800">
                <p className="font-semibold text-[12px] mb-2">Planner import problem</p>
                {_MISSING_CARDS.map(n => (
                    <p key={n} className="font-semibold">{n} resolved to <code>undefined</code> — that file likely uses <code>export default</code> instead of a named export (or the export name doesn't match).</p>
                ))}
            </div>
        );
    }

    return (
        <div className={cn("flex-1 relative overflow-auto", live && "[&_[data-apt-id]]:pointer-events-none")} ref={scrollContainerRef} data-planner-grid style={carry || (live && isMobile && !sideBySide) ? { paddingBottom: 280 } : undefined}
             onScroll={onPlace ? (e) => { const t = e.currentTarget; if (!userMoved.current) return; onPlace({ date: spotDay, min: START_HOUR * 60 + t.scrollTop / PX_PER_MIN, left: t.scrollLeft }); } : undefined}
             onWheel={moved} onPointerDown={moved}
             onKeyDown={(e) => { moved(); arrowBetweenVisits(e); }}
             // Phone: swipe left / right to move between providers (one column at a time).
             onTouchStart={(e) => { moved(); if (!isMobile) return; const t = e.touches[0]; swipeRef.current = { x: t.clientX, y: t.clientY }; }}
             onTouchEnd={(e) => { if (!isMobile || sideBySide || carry || live || !swipeRef.current || !onMobileColumnChange || safeColumns.length < 2) return; const t = e.changedTouches[0]; const dx = t.clientX - swipeRef.current.x, dy = t.clientY - swipeRef.current.y; swipeRef.current = null;
               if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return; const i = Math.max(0, safeColumns.findIndex((c: any) => c.id === (displayedColumns[0] as any)?.id)); const j = dx < 0 ? Math.min(safeColumns.length - 1, i + 1) : Math.max(0, i - 1); if (j !== i) onMobileColumnChange(safeColumns[j].id); }}>
            <div className="grid grid-cols-[auto,1fr] min-w-max md:min-w-full">
                <button
                    type="button"
                    onClick={() => setShowFullDay(v => !v)}
                    title={showFullDay ? 'Show working hours only' : 'Show the full 24 hours'}
                    aria-label={showFullDay ? 'Show working hours only' : `Show the full 24 hours (${hoursHidden} hidden)`}
                    aria-pressed={showFullDay}
                    className="sticky top-0 left-0 z-30 bg-background/90 backdrop-blur-md h-12 sm:h-16 border-b border-r flex flex-col items-center justify-center gap-0.5 hover:bg-muted transition-colors"
                    style={{ width: isMobile ? '40px' : '64px' }}
                >
                    <ChevronsUpDown className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                    {hoursHidden > 0 && !showFullDay && (
                        <span className="text-[12px] font-semibold tabular-nums text-muted-foreground leading-none">+{hoursHidden}</span>
                    )}
                </button>
                <div className="sticky top-0 z-20 grid col-start-2 bg-background/80 backdrop-blur-md" style={gridStyle}>
                    {displayedColumns.map(column => (
                        <div key={column.id} className="p-2 sm:p-3 h-12 sm:h-16 border-b border-r text-center flex items-center justify-center">
                            {sideBySide && proHead && 'role' in column ? proHead(column, { compact: true, sub: null }) : sideBySide ? (
                                <button type="button" onClick={() => onMobileColumnChange?.(column.id)} aria-label={`Show just ${column.name || 'this person'}`} className="flex h-full min-h-11 w-full items-center justify-center gap-1.5">
                                    <Avatar className="h-7 w-7"><AvatarImage src={(column as Staff).avatarUrl} /><AvatarFallback className="text-[12px] font-semibold bg-primary/10 text-primary">{(column.name || '?').charAt(0)}</AvatarFallback></Avatar>
                                    <span className="truncate text-[13px] font-semibold">{String(column.name || 'Team member').split(' ')[0]}</span>
                                </button>
                            ) : isMobile ? (
                                <div className="flex h-full w-full items-center justify-center gap-1">
                                {proHead && 'role' in column && proHead(column, { compact: false, sub: null })}
                                <Select value={mobileSelectedColumnId} onValueChange={onMobileColumnChange}>
                                    <SelectTrigger aria-label="Choose which column to show" className={cn("border-none h-full p-0 focus:ring-0 bg-transparent", proHead && 'role' in column ? "w-11 shrink-0 justify-center [&>div]:hidden" : "w-full")}>
                                        <div className="flex items-center justify-center gap-1.5 h-full w-full">
                                            <SelectValue />
                                        </div>
                                    </SelectTrigger>
                                    <SelectContent className="rounded-2xl border shadow-2xl">
                                        {safeColumns.map((c: any) => (
                                            <SelectItem key={c.id} value={c.id}>
                                                <div className="flex items-center gap-2">
                                                    {'isBusiness' in c ? <Briefcase className="w-3.5 h-3.5 text-primary" /> : 'role' in c ? <Avatar className="w-5 h-5"><AvatarImage src={(c as Staff).avatarUrl} /><AvatarFallback className="font-semibold text-[12px] bg-primary/10 text-primary">{(c.name || '?').charAt(0)}</AvatarFallback></Avatar> : ((c as Resource).type === 'room' ? <Building className="w-3.5 h-3.5" /> : <HardHat className="w-3.5 h-3.5" />)}
                                                    <span className="font-semibold text-[12px]">{c.name || 'Unnamed'}</span>
                                                </div>
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                </div>
                            ) : (
                                <div className="flex items-center justify-center gap-3 h-full">
                                    {proHead && 'role' in column ? proHead(column, { compact: false, sub: (() => { const its = (positionedItemsByColumn.get(column.id) || []).filter((it: any) => it.itemType !== 'bill' && it.itemType !== 'block' && it.itemType !== 'event'); const live = its.find((it: any) => it.status === 'servicing');
                                        const over = live?.actualStartTime ? Math.max(0, differenceInMinutes(new Date(), safeDate(live.actualStartTime)) - (Number(services?.find((sv: any) => sv.id === live.serviceId)?.duration) || 0)) : 0;
                                        return <span className="text-[12px] font-normal" style={{ color: over > 0 ? 'var(--warn, #b45309)' : 'hsl(var(--muted-foreground))' }}>{its.length} visit{its.length === 1 ? '' : 's'}{over > 0 ? `, ${mins(over)} behind` : live ? ', on time' : ''}</span>; })() }) : <>
                                    {'isBusiness' in column ? (
                                        <Briefcase className="w-5 h-5 text-primary" />
                                    ) : 'role' in column ? (
                                        <Avatar className="w-9 h-9 border border-background shadow-md rounded-xl">
                                            <AvatarImage src={(column as Staff).avatarUrl} className="object-cover" />
                                            <AvatarFallback className="font-semibold text-xs bg-primary/10 text-primary">{(column.name || '?').charAt(0)}</AvatarFallback>
                                        </Avatar>
                                    ) : (
                                        (column as Resource).type === 'room' ? <Building className="w-5 h-5 text-muted-foreground" /> : <HardHat className="w-5 h-5 text-muted-foreground" />
                                    )}
                                    <p className="font-semibold tracking-tight text-xs truncate max-w-[180px]">{column.name || 'Unnamed'}</p>
                                    {'role' in column && (() => { const its = (positionedItemsByColumn.get(column.id) || []).filter((it: any) => it.itemType !== 'bill' && it.itemType !== 'block' && it.itemType !== 'event'); const live = its.find((it: any) => it.status === 'servicing');
                                        const over = live?.actualStartTime ? Math.max(0, differenceInMinutes(new Date(), safeDate(live.actualStartTime)) - (Number(services?.find((sv: any) => sv.id === live.serviceId)?.duration) || 0)) : 0;
                                        return <p className="text-[12px] truncate" style={{ color: over > 0 ? 'var(--warn, #b45309)' : 'hsl(var(--muted-foreground))' }}>{its.length} visit{its.length === 1 ? '' : 's'}{over > 0 ? `, ${mins(over)} behind` : live ? ', on time' : ''}</p>; })()}
                                    </>}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
                <div className={cn("sticky left-0 z-10 bg-background", isMobile ? "w-10" : "w-16")}>
                    {hours.map(hour => (
                        <div key={hour} className="border-r border-b border-border text-right pr-1.5 sm:pr-3 pt-1 flex justify-end items-start" style={{ height: `${PX_PER_HOUR}px` }}>
                            <span className="text-[12px] font-semibold text-muted-foreground -mt-2 sm:-mt-2.5 opacity-60">{format(new Date(0, 0, 0, hour), 'ha')}</span>
                        </div>
                    ))}
                </div>
                <div className="col-start-2 grid relative bg-card/30" style={gridStyle}>
                    {groupBands.map((b) => (
                        <div key={b.key} aria-hidden className="pointer-events-none absolute z-[3] rounded-2xl" style={{ top: `${b.top}px`, height: `${b.height}px`, left: b.left, width: b.width, background: 'color-mix(in srgb, var(--accent, hsl(var(--primary))) 7%, transparent)', border: '1.5px dashed color-mix(in srgb, var(--accent, hsl(var(--primary))) 45%, transparent)' }}>
                            <span className="absolute -top-2.5 left-3 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: 'var(--surface)', color: 'var(--accent, hsl(var(--primary)))', border: '1px solid color-mix(in srgb, var(--accent, hsl(var(--primary))) 35%, transparent)' }}>{b.label}</span>
                        </div>
                    ))}
                    {displayedColumns.map((column, colIndex: number) => (
                        <div key={column.id} data-col-index={colIndex} ref={(el) => { colEls.current[colIndex] = el; }} className="relative border-r border-border">
                            {(() => { const h = hoursFor(column); if (!h) return null; const s0 = START_HOUR * 60, e0 = END_HOUR * 60; const dim = 'absolute left-0 right-0 z-[1] pointer-events-none bg-stone-900/[0.04]';
                                return <>{h.start > s0 && <div className={dim} style={{ top: 0, height: `${(h.start - s0) * PX_PER_MIN}px` }} />}{h.end < e0 && <div className={dim} style={{ top: `${(h.end - s0) * PX_PER_MIN}px`, height: `${(e0 - h.end) * PX_PER_MIN}px` }} />}</>; })()}
                            {onBookAt && 'role' in column && (() => { const h = hoursFor(column); if (!h) return null; const s0 = START_HOUR * 60;
                                const busy = (positionedItemsByColumn.get(column.id) || []).filter((it: any) => it.itemType !== 'bill').map((it: any) => { const a = safeDate(it.startTime), b = safeDate(it.endTime); return [differenceInMinutes(a, startOfDay(date)), differenceInMinutes(b, startOfDay(date))]; }).sort((x: number[], y: number[]) => x[0] - y[0]);
                                const nowMin = isToday(date) ? differenceInMinutes(new Date(), startOfDay(new Date())) : -1; const gaps: number[][] = []; let cursor = Math.max(h.start, nowMin > 0 ? Math.ceil(nowMin / 5) * 5 : h.start);
                                for (const [a, b] of busy) { if (a - cursor >= 20) gaps.push([cursor, a]); cursor = Math.max(cursor, b); } if (h.end - cursor >= 20) gaps.push([cursor, h.end]);
                                return gaps.map(([a, b]) => { const when = new Date(startOfDay(date).getTime() + a * 60000); const top = (a - s0) * PX_PER_MIN + 2, h = Math.max(22, (b - a) * PX_PER_MIN - 4);
                                    return (<div key={`gap-${a}`} className={cn('absolute left-1 right-1 z-[4] flex items-center justify-between gap-2 rounded-lg border border-dashed px-2 text-[12px]', !isMobile && 'opacity-0 transition-opacity hover:opacity-100 focus-within:opacity-100')} style={{ top: `${top}px`, height: `${h}px`, borderColor: 'hsl(var(--border))', color: 'hsl(var(--muted-foreground))' }}>
                                        <span>{mins(b - a)} open</span>
                                        <span className="flex gap-2">{onBlockAt && <button type="button" onClick={() => onBlockAt(column.id, when, b - a)} className="font-semibold underline-offset-2 hover:underline" aria-label={`Block ${b - a} minutes at ${format(when, 'h:mm a')}`}>Block</button>}
                                        <button type="button" onClick={() => onBookAt(column.id, when)} className="font-semibold" style={{ color: 'var(--accent)' }} aria-label={`${b - a} minute gap at ${format(when, 'h:mm a')}, book here`}>Book here</button></span>
                                    </div>); }); })()}
                            {carry && <div aria-hidden className="absolute inset-0 z-[28] cursor-copy" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); carryTo(column.id, snapStart((e.clientY - r.top) / PX_PER_MIN)); }} />}
                            {drag && !carry && (drag.columnId === column.id || (!!live && isMobile && !sideBySide && displayedColumns.length === 1)) && (() => { const a = dragRef.current?.appointment; const len = dragRef.current?.lenMin || 30; const from = new Date(dayZero() + drag.mins * 60000);
                                const toCol: any = safeColumns.find((c: any) => c.id === drag.columnId) || column;
                                const other = !!a && 'role' in toCol && toCol.id !== a.staffId; const svc = (services || []).find((x: any) => x.id === a?.serviceId);
                                const words = `${format(from, 'h:mm')} to ${format(addMinutes(from, len), 'h:mm a')}, ${len} minutes${other ? `, with ${String(toCol.name || 'them').split(' ')[0]}` : ''}`;
                                return <>
                                    <div aria-hidden className="pointer-events-none absolute left-0 right-0 z-[29]" style={{ top: `${drag.top}px`, height: `${Math.max(4, SLOT * PX_PER_MIN)}px`, background: `color-mix(in srgb, ${drag.note ? 'var(--vs-late)' : 'var(--vs-ink)'} 8%, transparent)`, borderTop: `2px solid ${drag.note ? 'var(--vs-late)' : 'var(--vs-ink)'}` }} />
                                    <div role="status" aria-live="polite" className="pointer-events-none absolute left-1 right-1 z-[30] overflow-hidden rounded-[14px] border-2 px-2.5 py-1.5 text-[12.5px]" style={{ top: `${drag.top}px`, height: `${Math.max(48, len * PX_PER_MIN)}px`, borderColor: drag.note ? 'var(--vs-late)' : 'var(--vs-ink)', background: 'var(--vs-card)', color: 'var(--vs-ink)' }}>
                                        <span className="block truncate text-[13.5px] font-semibold">{String(a?.clientName || 'Visit')}{svc?.name ? <span className="font-normal" style={{ color: 'var(--vs-muted-strong)' }}>, {svc.name}</span> : null}</span>
                                        <span className="block font-semibold tabular-nums">{words}</span>
                                        {drag.note ? <span className="block font-semibold" style={{ color: 'var(--vs-late-ink)' }}>{drag.note}</span> : <span className="block" style={{ color: 'var(--vs-muted-strong)' }}>Nothing in the way</span>}
                                        {drag.money && <span className="block" style={{ color: 'var(--vs-muted-strong)' }}>{drag.money}</span>}
                                    </div></>; })()}
                            {pendingMove && pendingMove.columnId === column.id && isSameDay(new Date(pendingMove.startMs), date) && <div className="pointer-events-none absolute left-1 right-1 z-[29] flex items-start justify-between gap-2 rounded-lg border-2 border-dashed px-2 py-1 text-[12.5px] font-semibold" style={{ top: `${((pendingMove.startMs - dayZero()) / 60000) * PX_PER_MIN}px`, height: `${Math.max(48, pendingMove.lenMin * PX_PER_MIN)}px`, borderColor: 'var(--accent)', background: 'color-mix(in srgb, var(--accent) 8%, var(--vs-card))', color: 'var(--vs-ink)' }}><span className="min-w-0 truncate pt-0.5">{pendingMove.label}</span>{onUndoMove && !pendingMove.saving && <button type="button" onClick={onUndoMove} className="pointer-events-auto -mr-1 -mt-0.5 min-h-11 shrink-0 rounded-full px-3 text-[13px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--vs-ink)' }}>Undo</button>}</div>}
                            {hours.map(hour => (
                                <div key={hour} className="border-b border-border" style={{ height: `${PX_PER_HOUR}px` }}>
                                    <div className="h-1/2 border-b border-dashed border-border/50" />
                                </div>
                            ))}
                            {(positionedItemsByColumn.get(column.id) || []).map(item => {
                                if (item.itemType === 'bill') return renderBill(item);
                                if (item.itemType === 'life') {
                                    // A family plan of yours: drive time and Leave by before it; all day, a band at the top.
                                    const dayStart = setHours(startOfDay(date), START_HOUR);
                                    const st = safeDate(item.startTime); const en = safeDate(item.endTime);
                                    const style = item.allDay
                                        ? { top: '2px', height: '30px', width: `calc(${item.layout.width} - 0.5rem)`, left: item.layout.left }
                                        : { top: `${differenceInMinutes(st, dayStart) * PX_PER_MIN}px`, height: `${Math.max(26, differenceInMinutes(en, st) * PX_PER_MIN)}px`, width: `calc(${item.layout.width} - 0.5rem)`, left: item.layout.left };
                                    return <FamilyPlanBlock key={item.id} item={item} pxPerMin={PX_PER_MIN} style={style} onOpen={() => onOpenFamily?.(item)} />;
                                }
                                if (item.itemType === 'block') {
                                    const startTime = safeDate(item.startTime);
                                    const endTime = safeDate(item.endTime);
                                    const mins = differenceInMinutes(startTime, setHours(startOfDay(startTime), START_HOUR));
                                    const height = Math.max(22, differenceInMinutes(endTime, startTime) * PX_PER_MIN);
                                    const style = { top: `${mins * PX_PER_MIN}px`, height: `${height}px`, width: `calc(${item.layout.width} - 0.5rem)`, left: item.layout.left };
                                    return (
                                        <div key={item.id} style={{ ...style, background: 'repeating-linear-gradient(135deg, var(--surface-soft) 0 7px, var(--surface) 7px 13px)' }} title={`${item.label || item.reason || 'Blocked'}, ${item.source === 'renter_portal' ? 'set by the renter' : 'blocked'}`}
                                             className="absolute z-[5] overflow-hidden rounded-xl border border-[var(--line,#ececee)] px-3 py-1.5 text-left">
                                            <p className="truncate text-[13.5px] font-semibold text-[var(--ink,#16171a)]">{item.label || item.reason || 'Blocked'}</p>
                                            {height > 34 && <p className="truncate text-[12.5px] text-[var(--muted,#6d7075)]">{item.source === 'renter_portal' ? 'Set by the renter' : 'Nobody can book this'}</p>}
                                        </div>
                                    );
                                }
                                if (item.itemType === 'event') {
                                    if (item.type === 'tour' || item.type === 'reservation') return renderBooking(item);
                                    return renderEvent(item);
                                }
                                return <React.Fragment key={`${item.id}-w`}>{renderAppointment(item, column.id)}{renderStack(item)}</React.Fragment>;
                            })}
                        </div>
                    ))}
                    {carry && drag && (() => { const idx = displayedColumns.findIndex((c: any) => c.id === drag.columnId); const el = colEls.current[idx]; if (idx < 0 || !el) return null;
                        const a = dragRef.current?.appointment; const len = dragRef.current?.lenMin || 30; const from = new Date(dayZero() + drag.mins * 60000);
                        const col: any = displayedColumns[idx]; const other = !!a && 'role' in col && col.id !== a.staffId;
                        return <div role="img" aria-label={`${String(a?.clientName || 'Visit').split(' ')[0]}, ${format(from, 'h:mm')} to ${format(addMinutes(from, len), 'h:mm a')}`} onPointerDown={grabCarried}
                            className="absolute z-[31] cursor-grab touch-none select-none rounded-xl border-2 px-2.5 py-1.5 text-[13px] active:cursor-grabbing"
                            style={{ top: `${drag.top}px`, left: `${el.offsetLeft + 4}px`, width: `${Math.max(60, el.offsetWidth - 8)}px`, height: `${Math.max(48, len * PX_PER_MIN)}px`, borderColor: drag.note ? 'var(--vs-late)' : 'var(--vs-ink)', background: 'var(--vs-card)', color: 'var(--vs-ink)' }}>
                            <span className="block truncate font-semibold">{String(a?.clientName || 'Visit')}</span>
                            <span className="block font-semibold tabular-nums">{format(from, 'h:mm')} to {format(addMinutes(from, len), 'h:mm a')}{other ? `, with ${String(col.name || 'them').split(' ')[0]}` : ''}</span>
                            {drag.note && <span className="block font-semibold" style={{ color: 'var(--vs-late-ink)' }}>{drag.note}</span>}
                        </div>; })()}
                    {isToday(date) && (
                        <div 
                            className="absolute w-full flex items-center z-20 pointer-events-none" 
                            style={{ top: `${(differenceInMinutes(new Date(), setHours(startOfDay(new Date()), START_HOUR)) * PX_PER_MIN)}px` }}
                        >
                            <span className="-ml-1 shrink-0 rounded-full bg-red-500 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums leading-none text-white shadow-[0_0_12px_rgba(239,68,68,0.45)]">{format(new Date(), 'h:mm')}</span>
                            <div className="h-0.5 w-full bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.3)]"></div>
                        </div>
                    )}
                </div>
            </div>
            {carry && drag && dragRef.current && (() => { const a = dragRef.current.appointment; const len = dragRef.current.lenMin || 30; const from = new Date(dayZero() + drag.mins * 60000);
                const first = String(a?.clientName || 'This visit').split(' ')[0]; const col: any = safeColumns.find((c: any) => c.id === drag.columnId);
                const other = !!col && 'role' in col && col.id !== a?.staffId; const same = !other && Math.abs(from.getTime() - safeDate(a?.startTime).getTime()) < 60000;
                return <div ref={carryBar} tabIndex={-1} data-carry-bar role="region" aria-label={`Moving ${first}. Use the arrow keys to choose a time and who it’s with, Enter to move it, Escape to put it back.`} className="fixed inset-x-0 bottom-0 z-[45] border-t px-4 pt-3 outline-none"
                    style={{ background: 'var(--vs-card)', borderColor: 'var(--vs-line)', color: 'var(--vs-ink)', paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }}>
                    <div className="mx-auto max-w-2xl space-y-2">
                        <p className="text-[15px] font-semibold tabular-nums" aria-live="polite">{first}: {format(from, 'h:mm')} to {format(addMinutes(from, len), 'h:mm a')}{other ? `, with ${String(col.name || 'them').split(' ')[0]}` : ''}</p>
                        {drag.note ? <p className="text-[14px] font-semibold" style={{ color: 'var(--vs-late-ink)' }}>{drag.note}</p>
                            : <p className="text-[13.5px]" style={{ color: 'var(--vs-muted-strong)' }}>Drag the card or tap a time. Tap someone to move it to them.</p>}
                        {drag.money && <p className="text-[13.5px]" style={{ color: 'var(--vs-muted-strong)' }}>{drag.money}</p>}
                        {faces.length > 1 && <div role="group" aria-label="Who it’s with" className="-mx-1 flex gap-1 overflow-x-auto pb-1">
                            {faces.map((f: any) => { const on = f.id === drag.columnId; const nm = String(f.name || 'Team member');
                                return <button key={f.id} type="button" data-carry-face={f.id} aria-pressed={on} aria-label={`With ${nm}`} onClick={() => carryTo(f.id)} className="flex min-w-[60px] shrink-0 flex-col items-center gap-1 rounded-xl px-1 py-1">
                                    <Avatar className="h-11 w-11" style={{ outline: on ? '2.5px solid var(--vs-ink)' : 'none', outlineOffset: 2 }}><AvatarImage src={f.avatarUrl} alt="" /><AvatarFallback className="text-[14px] font-semibold">{nm.split(' ').map((w) => w[0]).join('').slice(0, 2)}</AvatarFallback></Avatar>
                                    <span className={cn('max-w-[64px] truncate text-[12px]', on && 'font-semibold')}>{nm.split(' ')[0]}</span>
                                </button>; })}
                        </div>}
                        <div className="flex gap-2">
                            <button type="button" disabled={same} onClick={moveHere} className="h-11 flex-1 rounded-full text-[15px] font-semibold disabled:opacity-40" style={{ background: 'var(--vs-ink)', color: 'var(--vs-card)' }}>Move here</button>
                            <button type="button" onClick={dropCarry} className="h-11 rounded-full px-5 text-[15px] font-semibold" style={{ background: 'var(--vs-soft)', color: 'var(--vs-ink)' }}>Cancel</button>
                        </div>
                    </div>
                </div>; })()}
            {live && isMobile && !sideBySide && faces.length > 1 && drag && dragRef.current && (() => { const a = dragRef.current.appointment; const len = dragRef.current.lenMin || 30; const from = new Date(dayZero() + drag.mins * 60000);
                const first = String(a?.clientName || 'This visit').split(' ')[0]; const col: any = safeColumns.find((c: any) => c.id === drag.columnId); const other = !!col && 'role' in col && col.id !== a?.staffId;
                return <div data-carry-bar aria-hidden className="pointer-events-auto fixed inset-x-0 bottom-0 z-[45] border-t px-4 pt-3" style={{ background: 'var(--vs-card)', borderColor: 'var(--vs-line)', color: 'var(--vs-ink)', paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }}>
                    <div className="mx-auto max-w-2xl space-y-2">
                        <p className="text-[15px] font-semibold tabular-nums">{first}: {format(from, 'h:mm')} to {format(addMinutes(from, len), 'h:mm a')}{other ? `, with ${String(col.name || 'them').split(' ')[0]}` : ''}</p>
                        {drag.note ? <p className="text-[14px] font-semibold" style={{ color: 'var(--vs-late-ink)' }}>{drag.note}</p>
                            : <p className="text-[13.5px]" style={{ color: 'var(--vs-muted-strong)' }}>Let go to move it. Slide onto someone to move it to them.</p>}
                        <div className="-mx-1 flex gap-1 overflow-x-hidden pb-1">
                            {faces.map((f: any) => { const on = f.id === drag.columnId; const nm = String(f.name || 'Team member');
                                return <div key={f.id} data-carry-face={f.id} className="flex min-w-[60px] shrink-0 flex-col items-center gap-1 rounded-xl px-1 py-1">
                                    <Avatar className="h-11 w-11" style={{ outline: on ? '2.5px solid var(--vs-ink)' : 'none', outlineOffset: 2 }}><AvatarImage src={f.avatarUrl} alt="" /><AvatarFallback className="text-[14px] font-semibold">{nm.split(' ').map((w) => w[0]).join('').slice(0, 2)}</AvatarFallback></Avatar>
                                    <span className={cn('max-w-[64px] truncate text-[12px]', on && 'font-semibold')}>{nm.split(' ')[0]}</span>
                                </div>; })}
                        </div>
                    </div>
                </div>; })()}
        </div>
    );
};
