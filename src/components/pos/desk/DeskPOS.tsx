'use client';
import { visitTone, type VisitTone } from '@/lib/visit-state';
import { staffAuthHeader } from '@/lib/staff-fetch';
// src/components/pos/desk/DeskPOS.tsx — THE NEW FRONT DESK.
//
// Runs entirely on usePosEngine (the same state and actions as the classic
// POS) and reuses the classic POS's dialogs — check-in confirmation, provider
// review, "start early?", details, till, scan, quick book — so behaviour is
// identical. What's new is the layout: one guest model, four views
// (Timeline · Lanes · Stations · Mix), the business's tools deciding what shows,
// and checkout/selling in a side drawer.
//
//   Arriving   booked today, not checked in         → Check in (confirmation dialog)
//   Waiting    checked in / walk-in waiting          → Start  (walk-in without a provider → Assign)
//   In service with a provider                       → Finish (provider review → ready to pay)
//   Ready      ready for checkout                    → Check out (checkout drawer)

import { arrivalCall } from '@/lib/arrival-client';
import { HereNow } from '@/components/pos/desk/HereNow';
import { buildHereNow } from '@/lib/here-now';
import { RunningBehind, useDelays } from '@/components/pos/desk/RunningBehind';
import { DeskNeedsYou } from '@/components/pos/desk/DeskNeedsYou';
import { useBeforeTheVisit, BeforeTheVisitList } from '@/components/before/BeforeTheVisit';
import { takesBookings } from '@/lib/business-shape';
import { ScanSheet, useScanSheet } from '@/components/pos/desk/ScanSheet';
import { delaySettings } from '@/lib/delay';
import { extraMinutesFor } from '@/lib/client-timing';
import { TakePayment } from '@/components/pos/desk/TakePayment';
import { AssistQueue, AskForHelp, useAssistQueue } from '@/components/pos/desk/AssistQueue';
import { ReadyToRun, useReadyToRun } from '@/components/kitchen/ReadyToRun';
import { loungeMaker } from '@/lib/kitchen';
import { openCount } from '@/lib/assist';
import { useInventory } from '@/context/InventoryContext';
import { Stations } from '@/components/pos/desk/Stations';
import { Kits } from '@/components/pos/desk/Kits';
import { findKit, kitKey, secondsLeft } from '@/lib/kits';
import { identifyPosScan } from '@/lib/pos-scan';
import { choiceFor, deskPrice, listingsOf } from '@/lib/variants';
import { machineCode } from '@/lib/scan-route';
import { findBundle } from '@/lib/linens';
import { Linens } from '@/components/pos/desk/Linens';
import { Sterilisation } from '@/components/pos/desk/Sterilisation';
import { Disinfection } from '@/components/pos/desk/Disinfection';
import { Housekeeping, useHousekeeping } from '@/components/pos/desk/Housekeeping';
import { stationReadiness, needsAttention } from '@/lib/readiness';
import { CollectTuition } from '@/components/pos/desk/CollectTuition';
import { CollectRent } from '@/components/pos/desk/CollectRent';
import { OrderPickup } from '@/components/pos/desk/OrderPickup';
import { AddWalkIn } from '@/components/pos/desk/AddWalkIn';
import { openVisit, closeVisit, registerVisitActions } from '@/lib/visit-client';
import { LeftOpen, useLeftOpen } from '@/components/ops/LeftOpen';
import { useBarcodeScanner } from '@/hooks/useBarcodeScanner';
import { useClientScreen, ClientScreenPanel } from '@/components/pos/ClientScreen';
import { TodaysSales } from '@/components/pos/desk/TodaysSales';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCompletedVisitCounts } from '@/hooks/use-appointments';
import { getAuth } from 'firebase/auth';
import { LayoutGroup, motion } from 'framer-motion';
import { format, isToday, parseISO } from 'date-fns';
import { moduleEnabled } from '@/lib/modules';
import { CheckoutHub } from '@/components/pos/CheckoutHub';
import { businessLocations, worksAt, atLocation } from '@/lib/business-locations';
import { DeskFrame, Btn, Seg, Pill, GuestCard, Empty, Panel, Drawer, Menu, Icon, Ring, LiveDot, Toggle, ThemeSwitch } from './kit';
import { doc } from 'firebase/firestore';
import { updateDocumentNonBlocking, useCollection, useMemoFirebase } from '@/firebase';
import { logAuditClient } from '@/lib/audit-client';
import { collection } from 'firebase/firestore';
import { resourceDowntime } from '@/lib/availability';
import type { ReactNode } from 'react';
import { Counter } from './Counter';
import { DeskDelay } from './DeskDelay';
import { DeskReschedule } from './DeskReschedule';
import { DeskFollowUp } from './DeskFollowUp';
import { DeskCancel } from './DeskCancel';
import { DeskPayGate } from './DeskPayGate';
import { OpsBoard, opsAttentionCount } from '@/components/ops/OpsBoard';
import { Arrivals } from './Arrivals';
import { ARRIVING, arrivalOf } from '@/lib/arrivals';
import { isRenterVisit } from '@/lib/visit-economics';
import { OverrunPanel } from '@/components/ops/OverrunPanel';
import { placeOf, skipsCheckIn } from '@/lib/service-place';
import { usePendingCallbacks, overdueCallbacks } from '@/components/ops/CallbackQueue';
import { LogCallSheet, useOpenCalls, callsNeedingAttention } from '@/components/ops/CallLog';
import { serviceOverrun, overrunImpact, overrunMode } from '@/lib/appointment-ops';
import { opsStatus, paymentOutstanding } from '@/lib/appointment-ops';
import { resolvePolicy } from '@/lib/booking-policies';
import { query, where } from 'firebase/firestore';
import { pageAccent } from '@/lib/studio-page';
import { turnWords, rulesOf } from '@/lib/turns';
import { atWorkToday, awayOf, callReplyOf, holdEndOf, holdingForOf, holdRulesOf, isOpenWalkIn, isWorkingWalkIn, lineOrder, NEED_MINUTE_MIN, nextOrder, offerOf, passedOn, skipNotesOf } from '@/lib/walkin-line';
import { WalkInMoments, type MomentItem } from '@/components/pos/desk/WalkInMoments';
import { sameGuestOf } from '@/lib/walkin-party';
import { canRejoinOf, leftAtOf, leftHowOf, otherPlaceOf, rejoinRulesOf } from '@/lib/walkin-rejoin';
import { opensFirst, pendingCall } from '@/lib/send-first';
import { quickBlocked } from '@/lib/quick-message';
import { outsideNow, seatsOf } from '@/lib/waiting-area';
import { QuickMessageFirst } from '@/components/visit/QuickMessageFirst';
import { isManagerRole } from '@/lib/permissions';
import { SendFirst, postWalkIns } from './SendFirst';
import { CountUp, TeamNow, teamOrder, type TeamNowPerson } from '@/components/pos/desk/TeamNow';
import { TurnsRail, RAIL_W } from './TurnsRail';
import { HeldToday, heldWords } from './HeldToday';
import { TurnsOverlay } from './TurnsOverlay';
import { heldOf } from '@/lib/held-booking';
import { tenantTimeZone, todayIn } from '@/lib/tenant-time';
import { letGoToday, deskAgainOf } from '@/lib/book-again';

type Stage = 'arriving' | 'waiting' | 'service' | 'ready' | 'done';
type View = 'day' | 'timeline' | 'lanes' | 'stations' | 'mix';
type Guest = { awaitingDeposit?: boolean; held?: boolean; key: string; kind: 'appt' | 'walkin'; appt?: any; walkIn?: any; name: string; service: string; staffId: string | null; staffName: string | null; at: Date | null; stage: Stage; lateMin: number };

const toDate = (v: any): Date | null => { if (!v) return null; try { const d = v?.toDate ? v.toDate() : v instanceof Date ? v : typeof v === 'string' ? parseISO(v) : new Date(v); return isNaN(d.getTime()) ? null : d; } catch { return null; } };
const STAGES: [Exclude<Stage, 'done'>, string][] = [['arriving', 'Arriving'], ['waiting', 'Waiting'], ['service', 'In service'], ['ready', 'Ready to pay']];
const VIEW_KEY = 'cf.desk.view2';   // new key: everyone starts on the Day view once
const first = (n: any) => String(n || '').split(' ')[0];
const initials = (n: string) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase() || '?';
const STEPS: [Stage, string][] = [['arriving', 'Booked'], ['waiting', 'Here'], ['service', 'In service'], ['ready', 'Ready to pay'], ['done', 'Paid']];
const lateLabel = (m: number) => (m >= 90 ? `${Math.round(m / 60)} hr late` : `${m} min late`);

export function DeskPOS({ e, tools }: { e: any; tools?: { team?: ReactNode; waitlist?: ReactNode; spaces?: ReactNode } }) {
  const tenant = e.selectedTenant;
  const accent = pageAccent(tenant) || null;
  // Which location this desk is looking at (multi-location businesses; remembered per device). '' = every location.
  const { locations: allLocations } = useInventory() as any;
  const places = businessLocations(allLocations);
  const [deskLoc, setDeskLoc] = useState<string>('');
  useEffect(() => { try { const v = localStorage.getItem('cf.desk.location') || ''; if (v && places.some((p: any) => p.id === v)) setDeskLoc(v); } catch { /* per-device nicety */ } }, [places.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickLoc = (v: string) => { setDeskLoc(v); try { localStorage.setItem('cf.desk.location', v); } catch { /* ignore */ } };
  const loc = places.length > 1 ? deskLoc : '';
  const staffList: any[] = (e.staff || []).filter((s: any) => s.isActive !== false && !s.isStudent && worksAt(s, loc));
  const solo = staffList.length <= 1;
  const recommended: View = 'day';
  const [view, setView] = useState<View>(recommended);
  useEffect(() => { try { const v = localStorage.getItem(VIEW_KEY) as View | null; if (v && ['day', 'timeline', 'lanes', 'stations', 'mix'].includes(v)) setView(v); } catch { /* per-device memory is a nicety */ } }, []);
  const pickView = (v: View) => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [payFor, setPayFor] = useState<any>(null); // arrived — payment required
  // Left today (WK-06): the list under Walk-ins, and a rejoin in progress (or why it didn't go through).
  const [leftListOpen, setLeftListOpen] = useState(false);
  const [rejoining, setRejoining] = useState<string | null>(null);
  const [rejoinSaid, setRejoinSaid] = useState<{ id: string; text: string } | null>(null);
  // Calling a walk-in up opens their message first (board MS-01, lib/send-first), and what happened after.
  const [sendFor, setSendFor] = useState<{ walkInId: string; staffId: string | null } | null>(null);
  const [sentNote, setSentNote] = useState('');
  // Asking a guest to wait outside while the waiting area is full (lib/waiting-area): the visit it's for, opened first.
  const [outsideFor, setOutsideFor] = useState<{ id: string; name: string } | null>(null);
  // Operations lives here: today's cases that need attention (late, overdue, payment, provider delays, offers).
  // Its cases and follow-ups are cards in Waiting on you (lib/desk-attention); a card's button opens it here, at that
  // case. /pos?attention=1 opens it, and /pos?case=<visit> opens it at one case (from Today).
  const [attnOpen, setAttnOpen] = useState(false);
  const [focusCase, setFocusCase] = useState<string | null>(null);
  const openAttention = useCallback((caseId: string | null) => { setFocusCase(caseId); setAttnOpen(true); }, []);
  useEffect(() => { try { const q = new URLSearchParams(window.location.search); const c = q.get('case');
    if (q.get('attention') === '1' || c) { openAttention(c || null); q.delete('attention'); q.delete('case'); const rest = q.toString(); window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`); } } catch { /* ignore */ } }, [openAttention]);
  const todaysAppts = useMemo(() => { const d = new Date().toDateString(); return (e.appointmentsFromInventory || []).filter((a: any) => { const t = toDate(a.startTime); return t && t.toDateString() === d; }); }, [e.appointmentsFromInventory]);
  const opsBase = opsAttentionCount(todaysAppts, e.selectedTenant);
  const callbacks = usePendingCallbacks(e.tenantId);                       // overdue call-backs count too
  const openCalls = useOpenCalls(e.tenantId);                              // urgent / overdue / unacknowledged calls count too
  const leftOpen = useLeftOpen(e.firestore, e.tenantId);
  const opsCount = { ...opsBase, attention: opsBase.attention + overdueCallbacks(callbacks) + callsNeedingAttention(openCalls.calls) + leftOpen.length };
  const [logCallOpen, setLogCallOpen] = useState(false);
  const [salesOpen, setSalesOpen] = useState(false);
  const [screenOpen, setScreenOpen] = useState(false);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);   // Take a payment — anyone, everything they owe
  // Now, and Coming up: the next 8 days of visits checked before they happen (Before the visit), with how many need a
  // decision (design board L). /pos?tab=coming opens it, as the old Before the visit page and its notes do.
  const books = takesBookings(e.selectedTenant);
  const [deskTab, setDeskTab] = useState<'now' | 'coming' | 'arrivals'>('now');
  const btv = useBeforeTheVisit(books);   // read only where the tab shows (a business that takes bookings)
  useEffect(() => { try { const q = new URLSearchParams(window.location.search); if (q.get('tab') === 'coming') { setDeskTab('coming'); q.delete('tab'); const rest = q.toString(); window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`); } } catch { /* Now */ } }, []);
  // Opened from Today's quick actions: /pos?open=walkin adds a walk-in, /pos?open=pay takes a payment.
  useEffect(() => { try { const q = new URLSearchParams(window.location.search); const o = q.get('open');
    if (o === 'walkin') setWalkInOpen(true); else if (o === 'pay') setPayOpen(true);
    if (o === 'walkin' || o === 'pay') { q.delete('open'); const rest = q.toString(); window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`); } } catch { /* ignore */ } }, []);
  const [takeFor, setTakeFor] = useState<{ clientId?: string; renterId?: string; planId?: string } | null>(null);
  // Any screen can open it for a person: window.dispatchEvent(new CustomEvent('cf:take-payment', { detail: { clientId } }))
  useEffect(() => { const on = (ev: any) => { setTakeFor(ev?.detail || null); setPayOpen(true); }; window.addEventListener('cf:take-payment', on); return () => window.removeEventListener('cf:take-payment', on); }, []);
  const [rentOpen, setRentOpen] = useState(false); const [tuitionOpen, setTuitionOpen] = useState(false);
  const [stationsOpen, setStationsOpen] = useState(false); const [kitsOpen, setKitsOpen] = useState(false); const [hkOpen, setHkOpen] = useState(false); const [assistOpen, setAssistOpen] = useState(false);
  const [askFor, setAskFor] = useState<any>(null);   // "Ask for help" from a busy station
  const { resources: allResources, inventory: allInventory } = useInventory() as any;
  const [pickupOpen, setPickupOpen] = useState(false); const [pickupScan, setPickupScan] = useState<string | null>(null);
  useEffect(() => { const on = (ev: any) => { setPickupScan(String(ev?.detail?.value || '') || null); setPickupOpen(true); }; window.addEventListener('cf:order-pickup', on); return () => window.removeEventListener('cf:order-pickup', on); }, []);
  // The full turn sheet over the desk (D3). Anything the desk opens itself (a visit, the checkout, a cancel, booking the
  // next visit, a scan) closes it first, so nothing opens underneath it.
  const [turnsOpen, setTurnsOpen] = useState(false);
  useEffect(() => { const shut = () => setTurnsOpen(false); window.addEventListener('cf:open-visit', shut); return () => window.removeEventListener('cf:open-visit', shut); }, []);
  useEffect(() => { const open = () => { setTurnsOpen(false); setMode('desk'); setCheckoutOpen(true); }; window.addEventListener('cf:open-checkout', open); return () => window.removeEventListener('cf:open-checkout', open); }, []);
  const clientScreen = useClientScreen(e.tenantId);
  // The visit ticket can use the POS's own actions while you're here.
  const actRef = useRef<any>(null);
  const railRef = useRef(false);   // (the turns rail is showing, for a visit opened from here to sit beside it)
  actRef.current = {
    checkout: (id: string) => { if (!e.selectedAppointmentIds?.has?.(id)) e.handleSelectAppointment?.(id); setMode('desk'); setCheckoutOpen(true); },
    cancel: (id: string) => e.handleCancelAction?.(id, false),
    // Finished, from a visit opened here: the provider's review on this page, then ready to pay (as the line's Finish).
    // (False for a visit the desk hasn't loaded, opened from a client's history: that one goes to the planner.)
    finish: (id: string) => { const a = (e.appointmentsFromInventory || []).find((x: any) => x.id === id); if (!a) return false; e.setAppointmentToReview(a); e.setIsTechnicianReviewOpen(true); return true; },
    details: (id: string) => { const a = (e.appointmentsFromInventory || []).find((x: any) => x.id === id); if (a) { e.setSelectedAppointment(a); e.setIsDetailsOpen(true); } },
    bookNext: (_id: string, clientId?: string | null, serviceId?: string | null) => window.dispatchEvent(new CustomEvent('cf:resume-callback', { detail: { fromCheckout: true, snapshotKind: 'staff_book_sheet', snapshot: { clientId: clientId || undefined, serviceId: serviceId || undefined } } })),
  };
  useEffect(() => registerVisitActions({ checkout: (id) => { setTurnsOpen(false); actRef.current.checkout(id); }, cancel: (id) => { setTurnsOpen(false); actRef.current.cancel(id); },
    details: (id) => { setTurnsOpen(false); actRef.current.details(id); }, bookNext: (id, c, sv) => { setTurnsOpen(false); actRef.current.bookNext(id, c, sv); },
    finish: (id) => { setTurnsOpen(false); return actRef.current.finish(id); }, inset: () => (railRef.current ? RAIL_W : 0) }), []);
  // Opened from another page ("Take payment" on a ticket elsewhere) → /pos?checkout=<visit>
  useEffect(() => { try { const q = new URLSearchParams(window.location.search); const id = q.get('checkout') || q.get('checkout_id'); const vid = q.get('visit');
    if (id) { const withTab = q.get('tab') === '1'; window.history.replaceState(null, '', window.location.pathname);
      // A table's tab (Host Stand → Check out): wait for the visit to load, then put it and its tab lines in checkout.
      let tries = 0; let t: any = null;
      const go = () => { const a = (e.appointmentsFromInventory || []).find((x: any) => x.id === id);
        if (!a && tries++ < 16) { t = setTimeout(go, 500); return; }
        const missed: string[] = [];
        if (withTab && a && Array.isArray(a.tab)) for (const l of a.tab) { const src = l.itemType === 'service' ? (e.services || []) : (e.inventory || []); const item = src.find((x: any) => x.id === l.itemId);
          if (item) {
            // Each of the table's food and drink lines is rung up as its own line, with its choices (lib/menu-choices):
            // priced from the menu, and read from this line at checkout.
            const it2 = l.itemType !== 'service' ? { ...item, __tabLine: { lineId: String(l.lineId), visitId: id, picks: l.picks || null, choices: Array.isArray(l.choices) ? l.choices : [], happy: l.happy === true, at: l.at || null } } : item;
            let added = true;
            if (l.comp && Number(l.comp.amount) > 0) added = e.handleAddToCart?.(it2, 1, undefined, { lineId: String(l.lineId), visitId: id, cents: Math.round(Number(l.comp.amount) * 100) }) !== false;
            else for (let n = 0; n < Math.max(1, Number(l.quantity) || 1); n++) if (e.handleAddToCart?.(it2) === false) added = false;
            if (!added) missed.push(String(l.name || 'An item'));
          } else missed.push(String(l.name || 'An item')); }
        // A check that would ring up short isn't opened: the desk says what's missing instead.
        if (missed.length) { setTabMissed(missed); return; }
        actRef.current.checkout(id); };
      t = setTimeout(go, 600); return () => clearTimeout(t); }
    if (vid) { const t = setTimeout(() => openVisit(vid), 500); window.history.replaceState(null, '', window.location.pathname); return () => clearTimeout(t); } } catch { /* */ } }, []);
  const hadTill = useRef<boolean>(!!e.activeTill);   // closing the till → the client screen goes back to the logo
  useEffect(() => { if (hadTill.current && !e.activeTill && clientScreen.connected) clientScreen.ask('idle'); hadTill.current = !!e.activeTill; }, [e.activeTill]); // eslint-disable-line react-hooks/exhaustive-deps   // USB / Bluetooth scanners, anywhere on the desk
  const [overFor, setOverFor] = useState<any>(null); // a service running over → tell the next guests
  const [tabMissed, setTabMissed] = useState<string[] | null>(null);   // a table's lines that couldn't be rung up
  const [mode, setMode] = useState<'desk' | 'counter'>('desk');
  const [about, setAbout] = useState<Guest | null>(null);
  const [lateFor, setLateFor] = useState<Guest | null>(null);
  const [moveAppt, setMoveAppt] = useState<any | null>(null);
  const [followFor, setFollowFor] = useState<any | null>(null);
  // "Also today" — interviews and tours, each only if the business uses that tool.
  const hiringOn = moduleEnabled(tenant, 'team'), rentalsOn = moduleEnabled(tenant, 'booth_rental'), academyOn = moduleEnabled(tenant, 'academy');
  const ivQ = useMemoFirebase(() => (hiringOn && e.firestore && e.tenantId ? query(collection(e.firestore, 'tenants', e.tenantId, 'interviewInvites'), where('status', '==', 'accepted')) : null), [hiringOn, e.firestore, e.tenantId]);
  const toursQ = useMemoFirebase(() => ((rentalsOn || academyOn) && e.firestore && e.tenantId ? query(collection(e.firestore, 'tenants', e.tenantId, 'tours'), where('date', '==', format(new Date(), 'yyyy-MM-dd'))) : null), [rentalsOn, academyOn, e.firestore, e.tenantId]);
  // Front door (K7): arrivals from the kiosk that aren't appointments or walk-ins — pickups, renter visits, tours, "I need help".
  const doorQ = useMemoFirebase(() => (e.firestore && e.tenantId ? query(collection(e.firestore, 'tenants', e.tenantId, 'frontDoor'), where('status', '==', 'waiting')) : null), [e.firestore, e.tenantId]);
  const { data: doorWaiting } = useCollection<any>(doorQ);
  const protoQ = useMemoFirebase(() => (e.firestore && e.tenantId ? collection(e.firestore, 'tenants', e.tenantId, 'protocols') : null), [e.firestore, e.tenantId]);
  const { data: protocols } = useCollection<any>(protoQ);   // cleaning protocols (O7) — turnover checklists + quarantine
  const kitsQ = useMemoFirebase(() => (e.firestore && e.tenantId ? collection(e.firestore, 'tenants', e.tenantId, 'kits') : null), [e.firestore, e.tenantId]);
  const { data: kits } = useCollection<any>(kitsQ);   // kits (O5)
  const bundlesQ = useMemoFirebase(() => (e.firestore && e.tenantId ? collection(e.firestore, 'tenants', e.tenantId, 'linenBundles') : null), [e.firestore, e.tenantId]);
  const { data: bundles } = useCollection<any>(bundlesQ);   // linen bundles, so a bundle's tag scanned at the desk opens the scanner sheet
  const isMgr = ['owner', 'admin', 'manager'].includes(String(e.role || ''));
  // Housekeeping for stations, kits and linens (reminders, closing out finished visits) — asked for by this open desk
  // every few minutes, so it happens even where the scheduled job runs rarely. The server ignores repeats.
  useEffect(() => { if (!e.tenantId) return; const run = () => { staffAuthHeader().then((h) => fetch('/api/desk/tick', { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify({ tenantId: e.tenantId }) })).catch(() => undefined); };
    const first = setTimeout(run, 8000); const every = setInterval(run, 5 * 60000); return () => { clearTimeout(first); clearInterval(every); }; }, [e.tenantId]);
  const hk = useHousekeeping(e.tenantId || null, todaysAppts, e.services || [], e.staff || [], e.selectedTenant, e.appointmentsFromInventory || []);   // the housekeeping queue (badge)
  const kitsToClean = (kits || []).filter((k: any) => k.status === 'dirty' || k.status === 'out' || (k.status === 'cleaning' && Number(e.selectedTenant?.kitCapacity?.[kitKey(k.name)]?.cleanMinutes) > 0 && secondsLeft(k.at, Number(e.selectedTenant.kitCapacity[kitKey(k.name)].cleanMinutes), Date.now()) <= 0)).length;   // to clean, pulled out, or cleaning time is up
  const loungeByDesk = loungeMaker(e.selectedTenant) === 'desk';   // lounge orders are made here, or on the kitchen screen
  const assistItems = useAssistQueue(e.firestore, e.tenantId || null, loungeByDesk);   // Station Assist (O4): station requests + lounge orders + restocks
  const readyToRun = useReadyToRun(e.firestore, e.tenantId || null);   // "Order up": what the kitchen has ready to carry out
  const { data: interviews } = useCollection<any>(ivQ); const { data: tours } = useCollection<any>(toursQ);
  const [moreOpen, setMoreOpen] = useState(false); const [moreTab, setMoreTab] = useState<'team' | 'waitlist' | 'spaces'>('waitlist');
  // Maintenance & disruptions — only for businesses with the maintenance tool.
  const maintOn = moduleEnabled(tenant, 'maintenance');
  const ticketsQ = useMemoFirebase(() => (maintOn && e.firestore && e.tenantId ? collection(e.firestore, 'tenants', e.tenantId, 'tickets') : null), [maintOn, e.firestore, e.tenantId]);
  const plansQ = useMemoFirebase(() => (maintOn && e.firestore && e.tenantId ? collection(e.firestore, 'tenants', e.tenantId, 'maintenancePlans') : null), [maintOn, e.firestore, e.tenantId]);
  const interQ = useMemoFirebase(() => (e.firestore && e.tenantId ? collection(e.firestore, 'tenants', e.tenantId, 'interruptions') : null), [e.firestore, e.tenantId]);
  const { data: tickets } = useCollection<any>(ticketsQ); const { data: plans } = useCollection<any>(plansQ); const { data: interruptions } = useCollection<any>(interQ);
  const [todayOpen, setTodayOpen] = useState(true);
  useEffect(() => { try { if (localStorage.getItem('cf.desk.today') === 'closed') setTodayOpen(false); } catch { /* ignore */ } }, []);
  const toggleToday = () => { const v = !todayOpen; setTodayOpen(v); try { localStorage.setItem('cf.desk.today', v ? 'open' : 'closed'); } catch { /* ignore */ } };
  const [assigning, setAssigning] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | Exclude<Stage, 'done'>>('all');
  // The Day view: the selected guest's ticket on the right (a drawer on phones), one search-and-scan box.
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [wide, setWide] = useState(true);
  // The turns rail (canvas DK-01, D1): 'denied' when this person can't see the turn sheet, and the desk keeps its strip.
  const [railState, setRailState] = useState<'ok' | 'denied'>('ok');
  // On a phone or a small tablet, which part of the desk is showing (D3).
  const [pane, setPane] = useState<'line' | 'turns' | 'needs'>('line'); const [needsN, setNeedsN] = useState(0);
  const [phone, setPhone] = useState(false);
  useEffect(() => { const mq = window.matchMedia('(min-width: 1024px)'), mp = window.matchMedia('(max-width: 639px)');
    const f = () => { setWide(mq.matches); setPhone(mp.matches); }; f(); mq.addEventListener?.('change', f); mp.addEventListener?.('change', f);
    return () => { mq.removeEventListener?.('change', f); mp.removeEventListener?.('change', f); }; }, []);
  const [now, setNow] = useState(() => new Date());
  const stationRows = useMemo(() => stationReadiness(allResources || [], todaysAppts, e.services || [], now.getTime(), e.staff || [], protocols || []), [allResources, todaysAppts, e.services, now]);   // the desk's clock keeps the count fresh
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  // While a guest's message is open here, their call keeps waiting for it. Closed without sending, the saved wording goes
  // about 2 minutes after it was last open, sent from here or by the wall's board, whichever is first (the server sends
  // it once), so it never depends on a wall screen being on (lib/send-first).
  useEffect(() => { if (!sendFor || !e.firestore || !e.tenantId) return; const id = sendFor.walkInId;
    const t = setInterval(() => updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId, 'walkIns', id), { guestMessagePending: new Date().toISOString() }), 60000);
    return () => clearInterval(t); }, [sendFor, e.firestore, e.tenantId]);   // eslint-disable-line react-hooks/exhaustive-deps
  const dueSent = useRef<Set<string>>(new Set());
  useEffect(() => { if (!e.tenantId) return; const at = now.getTime();
    for (const w of (e.walkIns || []) as any[]) { const key = `${w?.id}:${w?.guestMessagePending}`;
      if (!w?.id || String(w.status || '') !== 'notified' || w.guestNotifiedAt || !w.guestMessagePending || pendingCall(w, at) || at - Date.parse(String(w.guestMessagePending)) > 60 * 60 * 1000
        || sendFor?.walkInId === w.id || dueSent.current.has(key)) continue;
      dueSent.current.add(key); void postWalkIns({ tenantId: e.tenantId, action: 'call_send', walkInId: w.id, saved: true }).catch(() => {}); }
  }, [e.walkIns, now, e.tenantId, sendFor]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Time-based text ("now", minutes late) is drawn in the browser only — the
  // server's clock and the browser's can differ by a minute (hydration mismatch).
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const retailOn = moduleEnabled(tenant, 'retail'), kioskOn = moduleEnabled(tenant, 'kiosk'), membershipsOn = moduleEnabled(tenant, 'memberships');
  const tz = tenantTimeZone(tenant);
  const canSell = retailOn || membershipsOn;

  const svcName = (id: string) => (e.services || []).find((s: any) => s.id === id)?.name || '';
  const staffName = (id: string | null) => (id ? (e.staff || []).find((s: any) => s.id === id)?.name || null : null);

  // ── One guest model for every view ─────────────────────────────────────
  const guests: Guest[] = useMemo(() => {
    const out: Guest[] = [];
    // Only real guests: not calendar blocks, holds, placeholders or drafts, and
    // not expired/declined bookings. Requests awaiting approval are counted
    // separately (they aren't booked yet). Unpaid holds show until their deadline.
    const NOT_GUEST = ['cancelled', 'canceled', 'no_show', 'expired', 'declined', 'draft', 'held', 'requested', 'skipped'];
    const appts = (e.appointmentsFromInventory || []).filter((a: any) => {
      const d = toDate(a.startTime); if (!d || !isToday(d)) return false;
      if (a.isBlock || a.blockType || a.isHold || a.isPlaceholder || ['blocked', 'personal'].includes(String(a.type || ''))) return false;
      const st = String(a.status || ''); if (NOT_GUEST.includes(st)) return false;
      // A late deposit the system kept for the desk to decide (lib/deposit-release) stays on the list all day.
      if ((st === 'pending_payment' || st === 'deposit_pending') && a.paymentDueAt && Date.parse(a.paymentDueAt) < now.getTime() && a.depositDeskHold !== true) return false;
      return true;
    });
    const mirrors = new Set(appts.map((a: any) => a.id));
    // T3: walk-ins are visits from arrival. While they're still waiting, the queue entry leads (assign, skip, remove,
    // notify) with the visit attached; once service starts, the visit leads like any other.
    const PRE = ['waiting', 'notified', 'arrived', 'held'];
    const rowOf = (a: any) => (a?.isWalkIn && a?.walkInId ? (e.walkIns || []).find((w: any) => w.id === a.walkInId) : null);
    const queued = (a: any) => { const w: any = rowOf(a); return !!w && PRE.includes(String(w.status || '')) && !['servicing', 'in_service', 'ready_for_checkout', 'completed'].includes(String(a.status || '')); };
    const apptById = new Map<string, any>(appts.map((a: any) => [a.id, a]));
    for (const a of appts) {
      if (queued(a)) continue;   // shown below as a walk-in, with this visit attached
      const st = String(a.status || ''), ci = String(a.checkInStatus || '');
      const stage: Stage = st === 'completed' ? 'done' : st === 'ready_for_checkout' ? 'ready' : st === 'servicing' || st === 'in_service' ? 'service' : ci === 'arrived' || st === 'waiting' ? 'waiting' : 'arriving';
      const at = toDate(a.startTime); const late = stage === 'arriving' && at ? Math.max(0, Math.round((now.getTime() - at.getTime()) / 60000)) : 0;
      out.push({ awaitingDeposit: st === 'pending_payment' || st === 'deposit_pending', key: `a:${a.id}`, kind: 'appt', appt: a, name: a.clientName || 'Guest', service: svcName(a.serviceId) || a.serviceName || 'Service', staffId: a.staffId || null, staffName: staffName(a.staffId || null), at, stage, lateMin: ci === 'running_late' ? Math.max(late, 1) : late > 10 ? late : 0 });
    }
    for (const w of e.walkIns || []) {
      const st = String(w.status || '');
      const mirror = apptById.get(`apt-walkin-${w.id}`);
      // Everyone in the one line (lib/walkin-line), called-with-no-answer (held) included, so the desk's places match
      // the kiosk's and the wall's; and anyone with a client.
      if (!(isOpenWalkIn(st) || isWorkingWalkIn(st)) || (mirror && !queued(mirror))) continue;
      const wd = toDate(w.checkInTime || w.createdAt); if (!wd || !isToday(wd)) continue; // yesterday's walk-ins aren't here today
      const sid = w.staffId || w.assignedStaffId || null;
      out.push({ key: `w:${w.id}`, kind: 'walkin', walkIn: w, held: st === 'held', ...(mirror ? { appt: mirror } : {}), name: w.clientName || w.customerName || 'Walk-in', service: (w.serviceIds || []).map(svcName).filter(Boolean).join(' + ') || 'Walk-in', staffId: sid, staffName: staffName(sid), at: toDate(w.createdAt || w.checkInTime), stage: isWorkingWalkIn(st) ? 'service' : 'waiting', lateMin: 0 });
    }
    return out.filter((g) => atLocation(g.walkIn || g.appt, e.staff || [], allLocations || [], loc)).sort((x, y) => (x.at?.getTime() || 0) - (y.at?.getTime() || 0));
  }, [e.appointmentsFromInventory, e.walkIns, e.services, e.staff, now, loc, allLocations]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = guests.filter((g) => g.stage !== 'done');
  // What a walk-in said from their link (lib/walkin-line): on their way, a few more minutes, or stepped out until a time.
  // Someone who stepped out keeps their place, but isn't given to anyone until they're back.
  const awayNow = (g: Guest) => !!awayOf(g.walkIn, now.getTime());
  const answerOf = (g: Guest): { label: string; tone: 'ok' | 'warn' | 'soft' } | null => { const w = g.walkIn; if (!w) return null;
    // (Offered on after someone couldn't take them: the next person has a minute to take it.)
    const o = offerOf(w, now.getTime()); if (o) return { label: `Offered to ${first(staffName(o.to)) || 'the next person'}${o.live ? '' : ', no answer yet'}`, tone: o.live ? 'soft' : 'warn' };
    const r = String(w.status) === 'notified' || g.held ? callReplyOf(w) : null;
    if (r) return r.kind === 'on_my_way' ? { label: 'On their way', tone: 'ok' } : { label: `Needs ${NEED_MINUTE_MIN} minutes, until ${format(new Date(r.until), 'h:mm')}`, tone: 'warn' };
    const a = awayOf(w, now.getTime()); if (!a) return null;
    // (Their hold, by the business's rules, Settings, Check-in kiosk: until when, then what; once it's run out, until when they're kept.)
    const after = holdRulesOf(tenant).after; const end = holdEndOf(w); const hm = (ms: number) => format(new Date(ms), 'h:mm');
    return { label: !a.over ? `Stepped out until ${hm(a.until)}, then ${after === 'off' ? 'off the line' : after === 'end' ? 'to the end' : 'behind the next guest'}`
      : end ? (end.keepUntil ? `Not back, in line until ${hm(end.keepUntil)}` : 'Not back, in line until close') : `Stepped out, due back ${hm(a.until)}`, tone: 'warn' }; };
  const selectedGuest = sel ? guests.find((g) => g.key === sel) || null : null;
  // K7: who's here and what's outstanding — checked-in guests not yet started + people at the front door, one list.
  const scanner = useScanSheet(false);   // one scanner for kits, bundles, sterilisers and stations
  // Which listing sells each variant, for the price a variant sells for (lib/variants).
  const deskListings = useMemo(() => listingsOf(e.inventory || []), [e.inventory]);
  // A USB or Bluetooth scanner at the desk does one thing per scan: a product, an online order or one of today's
  // tickets goes to the desk; a kit's, bundle's, steriliser's or station's code opens the scanner sheet; anything else
  // is looked up as a ticket.
  const routeScan = (code: string) => {
    setTurnsOpen(false);
    const hit = identifyPosScan(code, { inventory: e.inventory || [], appointments: e.appointmentsFromInventory || [], walkIns: (e.walkIns as any[]) || [] });
    if (hit.kind !== 'lookup' && hit.kind !== 'empty' && hit.kind !== 'unsold') { e.handlePosScan?.(code); return; }
    const t = String(code).trim().toUpperCase().split(/[/=#]/).pop() || '';
    const sterilisers: string[] = Array.isArray(e.selectedTenant?.ops?.sterilisers) && e.selectedTenant.ops.sterilisers.length ? e.selectedTenant.ops.sterilisers : ['Autoclave'];
    if (/^[KL][A-Z0-9]{4}$/.test(t) || sterilisers.some((m) => machineCode(m) === t) || /(?:^|[/=#])S:[A-Za-z0-9_-]{3,}$/.test(String(code).trim()) || !!findKit(kits || [], code) || !!findBundle(bundles || [], code)) { scanner.openWith(code); return; }
    e.handlePosScan?.(code);
  };
  useBarcodeScanner(routeScan, !!e.handlePosScan);
  // The desk's camera (the Scan drawer) routes a scan the same way, so a kit's label opens the kit scanner there too.
  const routeRef = useRef(routeScan); routeRef.current = routeScan;
  useEffect(() => {
    const on = (ev: Event) => { const code = String((ev as CustomEvent).detail?.code || ''); if (!code) return; ev.preventDefault(); routeRef.current(code); };
    window.addEventListener('cf:desk-scan', on);
    return () => window.removeEventListener('cf:desk-scan', on);
  }, []);
  const delays = useDelays(todaysAppts, e.services || [], e.selectedTenant || tenant);
  const delayMargin = delaySettings(e.selectedTenant || tenant).marginMin;
  const pushedBack = (id: string) => { let m = 0; for (const d of delays) for (const k of d.next) if (k.id === id && k.lateMin > m) m = k.lateMin; return m >= delayMargin ? m : 0; };
  // (Held walk-ins, called with no answer, aren't here: they stay in the line, not in Here now.)
  const hereNow = useMemo(() => buildHereNow({ guests: guests.filter((g: Guest) => !g.held), door: doorWaiting || [], clients: e.clients || [], services: e.services || [], now, tenant: e.selectedTenant, extraMinutesFor, kits: kits || [], lateFor: pushedBack, setAsideFor: (id: string) => { const v = hk.plan?.visits.find((x: any) => x.visitId === id); const codes = (v?.items || []).filter((i: any) => i.code && (i.state === 'ready' || i.state === 'in_time')).map((i: any) => i.code); return codes.length ? `Set aside: ${codes.join(' · ')}` : null; } }), [hk.plan, delays, guests, doorWaiting, e.clients, e.services, now, kits, e.selectedTenant]); // eslint-disable-line react-hooks/exhaustive-deps
  const requests = (e.appointmentsFromInventory || []).filter((a: any) => a.status === 'requested').length;
  // ── At-a-glance facts ────────────────────────────────────────────────
  const staffOf = (id: string | null) => (id ? (e.staff || []).find((s: any) => s.id === id) : null);
  const minsOf = (g: Guest) => { const a = g.appt || {}; const svc = (e.services || []).find((x: any) => x.id === a.serviceId); const add = (a.addOnIds || []).map((id: string) => (e.services || []).find((x: any) => x.id === id)?.duration || 0).reduce((x: number, y: number) => x + y, 0);
    const end = toDate(a.endTime), st = toDate(a.startTime); return Number(svc?.duration || 0) + add || (end && st ? Math.round((end.getTime() - st.getTime()) / 60000) : 60); };
  const startedAt = (g: Guest) => toDate(g.appt?.actualStartTime || g.appt?.serviceStartTime || g.walkIn?.serviceStartTime);
  const arrivedAt = (g: Guest) => toDate(g.appt?.checkInStatusTimestamp || g.walkIn?.checkInTime || g.walkIn?.createdAt);
  const endsAt = (g: Guest) => { const s0 = startedAt(g); return s0 ? new Date(s0.getTime() + minsOf(g) * 60000) : null; };
  /** When each provider is next free: now, or when their current guest finishes. */
  const freeAt = (sid: string): Date | null => { const cur = active.filter((g) => g.staffId === sid && g.stage === 'service').map(endsAt).filter(Boolean) as Date[]; return cur.length ? new Date(Math.max(...cur.map((d) => d.getTime()))) : null; };
  const estWait = () => { const t = staffList.map((s) => freeAt(s.id)); if (t.some((x) => !x)) return 0; const soonest = Math.min(...(t as Date[]).map((d) => d.getTime())); return Math.max(0, Math.round((soonest - now.getTime()) / 60000)); };
  // Completed visits for the people on the floor, counted on the server (the shared list only reaches six weeks back).
  const guestClientIds = useMemo(() => guests.map((g: any) => String(g.appt?.clientId || g.walkIn?.clientId || '')).filter(Boolean), [guests]);
  const visitCounts = useCompletedVisitCounts(guestClientIds);
  const flagsFor = (g: Guest) => {
    const a = g.appt || {}; const c = (e.clients || []).find((x: any) => x.id === (a.clientId || g.walkIn?.clientId));
    const recent = c ? (e.appointmentsFromInventory || []).filter((x: any) => x.clientId === c.id && x.status === 'completed').length : 0;
    const visits = !c ? 0 : c.id in visitCounts ? Math.max(visitCounts[c.id], recent) : (recent || -1);   // -1: still counting, so not "new" yet
    const bd = c?.birthday ? String(c.birthday).slice(5, 10) : null; const soon = bd ? [0, 1, 2, 3, 4, 5, 6].some((i) => { const d = new Date(now.getTime() + i * 864e5); return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === bd; }) : false;
    const out: [string, 'soft' | 'warn' | 'ok' | 'accent'][] = [];
    // What the client told us from their visit link — first, while they're on their way.
    // Asked to wait outside while the waiting area is full, and not told it's their turn yet (lib/waiting-area).
    if (g.stage === 'waiting' && (g.kind === 'walkin' ? outsideNow(g.walkIn, 'walkin') : outsideNow(g.appt, 'visit'))) out.push(['Waiting outside', 'soft']);
    if (g.stage === 'arriving' || g.stage === 'waiting') {
      // The shared real-time status (same words as the planner, portal and Operations).
      const ops = opsStatus(a, now, { graceMinutes: Number(resolvePolicy(e.selectedTenant).late.graceMinutes.value) || 0 });
      if (!['on_time', 'finished', 'in_service', 'checked_in', 'payment_required'].includes(ops.status)) out.push([ops.label, ops.tone === 'alert' || ops.tone === 'warn' ? 'warn' : ops.tone === 'info' ? 'soft' : 'ok']);
    }
    if (g.stage === 'service' && g.appt) {
      const ov = serviceOverrun(g.appt, minsOf(g), now);
      if (ov && ov.overMin >= 1) { const hit = overrunImpact(todaysAppts, g.appt, Math.max(10, ov.overMin), now)[0];
        if (hit) out.push([`Running over · affects ${String(hit.appt.clientName || 'next guest').split(' ')[0]} ${isNaN(Date.parse(String(hit.appt.startTime))) ? '' : format(new Date(hit.appt.startTime), 'h:mm')}`, 'warn']); }
    }
    if (!c || visits === 0) out.push(['New client', 'accent']);
    if (a.completionStatus && !['complete', 'completed'].includes(String(a.completionStatus))) out.push(['Forms not done', 'warn']);
    if ((c?.unpaidFees || []).length) out.push(['Owes', 'warn']);
    if (c?.activeMembershipId) out.push(['Member', 'ok']);
    if (c?.managerPresent) out.push(['Manager on site', 'warn']);
    if (a.sensoryNeeds || a.notes || c?.alertNote) out.push(['Note', 'soft']);
    if ((a.inspirationPhotos || []).length || a.inspirationPhotoUrl) out.push(['Photos', 'soft']);
    if (soon) out.push(['Birthday this week', 'accent']);
    return out;
  };
  // Automatic mode (Booking policies): once a service is 10+ min over and a later guest is affected, tell them — once.
  const autoSent = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (overrunMode(e.selectedTenant) !== 'auto' || !e.tenantId) return;
    for (const a of todaysAppts) {
      const ov = serviceOverrun(a, minsOf({ appt: a } as any), now);
      if (!ov || ov.overMin < 10 || a.overrunNotifiedAt || autoSent.current.has(a.id) || !overrunImpact(todaysAppts, a, 10, now).length) continue;
      autoSent.current.add(a.id);
      (async () => { const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
        await fetch('/api/appointments/provider-late', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
          body: JSON.stringify({ tenantId: e.tenantId, staffId: a.staffId, minutes: 10, reason: 'overrun', inServiceId: a.id }) }).catch(() => {}); })();
    }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  const timerFor = (g: Guest): { text: string; tone?: 'warn'; sub?: string } | null => {
    if (g.stage === 'arriving' && g.at) { const m = Math.round((g.at.getTime() - now.getTime()) / 60000); return m > 0 ? { text: m < 90 ? `in ${m} min` : `at ${format(g.at, 'h:mm a')}` } : g.lateMin ? { text: lateLabel(g.lateMin), tone: 'warn' } : { text: 'due now' }; }
    if (g.stage === 'waiting') { const a0 = arrivedAt(g); const w = a0 ? Math.max(0, Math.round((now.getTime() - a0.getTime()) / 60000)) : null; if (g.kind === 'walkin' && !g.staffId) return { text: w !== null ? `waiting ${w} min` : 'waiting', tone: w !== null && w > 15 ? 'warn' : undefined, sub: (() => { const est = estWait(); return est ? `About ${est} min until someone’s free` : 'Someone’s free now'; })() }; return w !== null ? { text: `waiting ${w} min`, tone: w > 15 ? 'warn' : undefined } : null; }
    if (g.stage === 'service') { const s0 = startedAt(g); const tot = minsOf(g); if (!s0) return { text: `${tot} min` }; const done = Math.round((now.getTime() - s0.getTime()) / 60000); const e0 = endsAt(g)!; return { text: done > tot ? `${done - tot} min over` : `done ~${format(e0, 'h:mm')}`, tone: done > tot + 5 ? 'warn' : undefined }; }
    if (g.stage === 'ready') { const r = toDate(g.appt?.actualEndTime); return r ? { text: `ready ${Math.max(0, Math.round((now.getTime() - r.getTime()) / 60000))} min` } : { text: 'ready to pay' }; }
    return null;
  };
  // Stations/rooms out of service today (same rule the booking engine uses) + business disruptions.
  const todayStr = format(now, 'yyyy-MM-dd');
  const down = maintOn ? resourceDowntime(todayStr, tickets || [], plans || []) : {};
  const outages = Object.entries(down).map(([rid, why]) => { const r = (e.resources || []).find((x: any) => x.id === rid); const affected = active.filter((g) => (g.appt?.requiredResourceIds || []).includes(rid) || g.appt?.resourceId === rid).length; return { rid, name: r?.name || 'A station', why: String(why).replace(/\s+/g, ' '), affected }; });
  const disruptions = (interruptions || []).filter((r: any) => r.status !== 'resolved' && r.status !== 'closed' && String(r.startDate || '').slice(0, 10) <= todayStr && (!r.endDate || String(r.endDate).slice(0, 10) >= todayStr));
  const moreTabs = ([['waitlist', 'Waitlist', tools?.waitlist], ['team', 'Team', !solo && moduleEnabled(tenant, 'team') ? tools?.team : null], ['spaces', 'Spaces', moduleEnabled(tenant, 'booth_rental') ? tools?.spaces : null]] as [string, string, ReactNode][]).filter(([, , n]) => !!n);
  const doneCount = guests.length - active.length;
  const takings = useMemo(() => (e.transactions || []).filter((t: any) => t.type === 'income' && !t.voided && toDate(t.date) && isToday(toDate(t.date)!)).reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0), [e.transactions]);
  const next = active.find((g) => g.stage === 'arriving');
  // "Today" — everyone, booked and walk-in (the classic tiles counted walk-ins only).
  const today = useMemo(() => {
    const waits: number[] = [];
    for (const g of guests) {
      const a = g.appt; if (!a) continue;
      const arrived = toDate(a.checkInStatusTimestamp), started = toDate(a.actualStartTime || a.serviceStartTime);
      if (arrived && started && started > arrived) waits.push((started.getTime() - arrived.getTime()) / 60000);
    }
    const walk = e.kpiData?.avgWaitTime || 0; const walkN = (e.walkIns || []).filter((w: any) => w.serviceStartTime && toDate(w.checkInTime) && isToday(toDate(w.checkInTime)!)).length;
    const all = [...waits, ...Array(walkN).fill(walk)];
    const avgWait = all.length ? all.reduce((x, y) => x + y, 0) / all.length : null;
    return { avgWait, avgTicket: doneCount ? takings / doneCount : null, walkinsServed: e.kpiData?.totalWalkIns ? Math.round(e.kpiData.conversionRate) : null };
  }, [guests, e.kpiData, e.walkIns, doneCount, takings]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Actions: the classic POS's own ─────────────────────────────────────
  const open = (g: Guest) => { if (g.appt?.id) { openVisit(g.appt.id); return; }   // any visit record (booked, or a walk-in once it has one) opens its ticket
    if (g.appt) { e.setSelectedAppointment(g.appt); e.setIsDetailsOpen(true); } };   // a booked visit opens its ticket
  const checkIn = (g: Guest) => e.setPendingCheckInItem(g.appt);
  const start = (g: Guest) => e.handleStartService(g.kind === 'appt' ? g.appt.id : g.walkIn.id);
  const finish = (g: Guest) => { e.setAppointmentToReview(g.appt); e.setIsTechnicianReviewOpen(true); };
  // A visit holding its time for a deposit says how, as the planner card does (lib/held-booking): held while paying,
  // with the minutes left; the hold ran out; deposit due; or the desk is holding it.
  const heldLabel = (g: Guest) => (g.appt && heldWords(g.appt, tenant, now.getTime(), tz)) || (g.appt?.depositDeskHold ? 'Deposit not paid, your call' : 'Awaiting deposit');
  const checkout = (g: Guest) => { if (!e.selectedAppointmentIds?.has?.(g.appt.id)) e.handleSelectAppointment(g.appt.id); setCheckoutOpen(true); };
  // (Their message opens first when the business has it on and they can be reached: lib/send-first. With changes kept to
  // managers, the business's own manager test decides, the owner included.)
  const mayEdit = isManagerRole(tenant, e.role) || (!!tenant?.userId && tenant.userId === e.currentUser?.uid);
  // Timing messages are the owner's choice for each role (lib/permissions): without them, the saved wording goes as it is.
  const mayTiming = typeof e.can === 'function' ? !!e.can('messages.timing') : true;
  const firstFor = (w: any) => !!w && mayTiming && opensFirst(tenant, mayEdit) && !!(w.phone || w.email || w.clientPhone || w.clientEmail || sameGuestOf(w));
  // Ask them to wait outside: with the waiting area's seats set (Settings, Guest comforts), for a guest who's here, can get a
  // message and hasn't been asked; a walk-in while waiting in line and not stepped out (the server checks again).
  const outsideItem = (g: Guest) => {
    if (!mayTiming || seatsOf(tenant) == null || g.stage !== 'waiting') return null;
    const w = g.walkIn; const id = g.kind === 'walkin' ? (w?.id ? `apt-walkin-${w.id}` : '') : String(g.appt?.id || '');
    const ok = g.kind === 'walkin' ? !!w && String(w.status || 'waiting') === 'waiting' && !awayOf(w, now.getTime()) && !w.waitOutside?.at && !!w.checkInToken && !!(w.phone || w.email)
      : !!g.appt && !!g.appt.checkInToken && !!(g.appt.clientPhone || g.appt.clientEmail || g.appt.clientId) && !quickBlocked('wait_outside', g.appt, now.getTime(), tz)
        && !todaysAppts.some((x: any) => x.id !== g.appt.id && !!x.clientId && x.clientId === g.appt.clientId && !!x.waitOutside?.at);   // (one client, two visits: asked once)
    return id && ok ? { label: 'Ask them to wait outside', hint: 'When the waiting area is full: they keep their place and are told when it’s their turn', onSelect: () => setOutsideFor({ id, name: g.name }) } : null;
  };
  const assign = (g: Guest, staffId: string) => { const open = firstFor(g.walkIn);
    e.handleAssignStaff(g.walkIn, staffId, open ? { guestMessagePending: new Date().toISOString() } : undefined); setAssigning(null);
    if (open) { setSentNote(''); setSendFor({ walkInId: String(g.walkIn.id), staffId }); } };
  const callUp = (g: Guest) => { const t = new Date().toISOString(); const open = firstFor(g.walkIn);
    // (Called up by hand: any offer to take them is over, so a later hold that runs out never passes them on.)
    // (Waiting outside, lib/waiting-area: called in now, so going back to waiting later doesn't send them out again.)
    setWalkIn(g, { status: 'notified', notifiedAt: t, notifiedTimestamp: t, guestNotifiedAt: null, offerTo: null, offerUntil: null, ...(open ? { guestMessagePending: t } : {}),
      ...(g.walkIn?.waitOutside?.at && !g.walkIn?.waitOutside?.inAt ? { 'waitOutside.inAt': t } : {}), updatedAt: t });
    if (open) { setSentNote(''); setSendFor({ walkInId: String(g.walkIn.id), staffId: g.staffId || null }); } };

  const actionFor = (g: Guest) => {
    if (g.stage === 'arriving') {
      // Video, phone and at-home visits never arrive at your door — start them directly.
      if (g.kind === 'appt' && skipsCheckIn(placeOf((e.services || []).find((x: any) => x.id === g.appt?.serviceId), g.appt).kind)) return <Btn quiet onClick={() => start(g)}>Start</Btn>;
      return <Btn quiet onClick={() => checkIn(g)}>Check in</Btn>;
    }
    if (g.stage === 'waiting') {
      if (g.kind === 'walkin' && !g.staffId) return assigning === g.key
        ? <div className="flex flex-wrap justify-end gap-1">{staffList.map((s) => <Btn key={s.id} quiet onClick={() => assign(g, s.id)}>{String(s.name).split(' ')[0]}</Btn>)}<Btn quiet onClick={() => setAssigning(null)} label="Cancel"><Icon name="close" size={14} /></Btn></div>
        : <Btn quiet onClick={() => setAssigning(g.key)}>Assign</Btn>;
      if (g.kind === 'appt' && paymentOutstanding(g.appt)) return <Btn onClick={() => setPayFor(g.appt)}>Payment required</Btn>;
      return <Btn quiet onClick={() => start(g)}>Start</Btn>;
    }
    if (g.stage === 'service') return g.appt ? <Btn quiet onClick={() => finish(g)}>Finish</Btn> : null;
    if (g.stage === 'ready') return <Btn onClick={() => checkout(g)}>Check out</Btn>;
    return null;
  };
  const phoneOf = (g: Guest) => { const c = (e.clients || []).find((x: any) => x.id === (g.appt?.clientId || g.walkIn?.clientId)); return (c?.phone || g.walkIn?.phone || g.appt?.clientPhone || '').replace(/[^\d+]/g, ''); };
  const setWalkIn = (g: Guest, patch: any) => { if (e.firestore && e.tenantId) updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId, 'walkIns', g.walkIn.id), patch); };
  const menuFor = (g: Guest) => { const ph = phoneOf(g); const aboutItem = { label: 'About this entry…', hint: 'What it is, where it came from — and remove it', onSelect: () => setAbout(g) }; return g.kind === 'appt' ? [
      aboutItem,
      g.stage === 'service' && g.appt && (serviceOverrun(g.appt, minsOf(g), now)?.overMin || 0) >= 1 && { label: 'Running over — tell next guests…', hint: 'See who’s affected and what they’ll be told', onSelect: () => setOverFor(g) },
      (g.stage === 'service' || g.stage === 'ready') && { label: 'Book next visit…', hint: 'Same service & time — 2, 4, 6 or 8 weeks on', onSelect: () => setFollowFor(g.appt) },
      g.stage !== 'service' && g.stage !== 'ready' && { label: 'Reschedule…', onSelect: () => setMoveAppt(g.appt) },
      { label: 'Details', onSelect: () => open(g) },
      (() => { const pl = placeOf((e.services || []).find((x: any) => x.id === g.appt?.serviceId), g.appt);   // online visit → join from here
        return pl.meetingLink ? { label: 'Join the call', hint: pl.ownLink ? 'This booking’s own link' : 'The service’s shared link', onSelect: () => { window.open(pl.meetingLink!, '_blank', 'noopener'); } } : null; })(),
      g.stage === 'waiting' && g.appt?.studioAskedToMove && { label: 'Decide — arrived after reschedule offer…', hint: 'Keep it, shorten it, switch or reschedule — they’re told', onSelect: () => setLateFor(g) },
      g.stage === 'arriving' && { label: 'Running late…', hint: 'See what it affects and choose — nothing is charged automatically', onSelect: () => setLateFor(g) },
      ph && { label: 'Call', onSelect: () => { window.location.href = `tel:${ph}`; } },
      ph && { label: 'Text', onSelect: () => { window.location.href = `sms:${ph}`; } },
      outsideItem(g),
      (g.stage === 'arriving' || g.stage === 'waiting') && { label: 'Cancel or no-show…', tone: 'danger' as const, onSelect: () => e.handleCancelAction(g.appt.id, false) },
    ] : [
      aboutItem,
      // Called with no answer (held): they keep their place at the front of the line until they're back.
      g.held && { label: 'They’re here', hint: 'Their provider can start', onSelect: () => setWalkIn(g, { status: 'arrived', arrivedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }) },
      awayNow(g) && { label: 'They’re back', hint: 'Ends their hold, so they can be given to someone', onSelect: () => { const t = new Date().toISOString(); const back = { steppedOutAt: null, awayUntil: null, lineUntil: null, backAt: t, updatedAt: t };
        // (Their second service at the same time comes back with them, as their own "I'm back" does: lib/walkin-party.)
        const id = String(g.walkIn?.id || ''); const lead = sameGuestOf(g.walkIn) || id;
        for (const x of active) { const w = x.walkIn; if (!w || !awayNow(x)) continue; if (String(w.id) === lead || sameGuestOf(w) === lead) setWalkIn(x, back); } } },
      // Rejoined at the end while the business lets the desk decide (Settings, Check-in kiosk, Coming back): back where they were.
      rejoinRulesOf(tenant).place === 'desk' && g.walkIn?.rejoinWasAt && String(g.walkIn?.status || 'waiting') === 'waiting' && (toDate(g.walkIn?.lineAt)?.getTime() || 0) > (toDate(g.walkIn.rejoinWasAt)?.getTime() || 0)
        && { label: 'Put them back where they were', hint: 'They rejoined at the end; this gives them their old place', onSelect: () => { const t = new Date().toISOString(); const was = g.walkIn.rejoinWasAt;
          // (Their second service at the same time moves back with them: lib/walkin-party.)
          const id = String(g.walkIn.id); const lead = sameGuestOf(g.walkIn) || id;
          for (const x of active) { const w = x.walkIn; if (!w || String(w.status || 'waiting') !== 'waiting') continue; if (String(w.id) === lead || sameGuestOf(w) === lead) setWalkIn(x, { lineAt: was, rejoinWasAt: null, movedBackAt: t, updatedAt: t }); } } },
      g.held && { label: 'Call them again', hint: 'Gives them the full time to come up again', onSelect: () => callUp(g) },
      outsideItem(g),
      ph && { label: 'Text', onSelect: () => { window.location.href = `sms:${ph}`; } },
      { label: 'Skip for now', hint: 'Leaves the queue; they can be returned later', onSelect: () => setWalkIn(g, { status: 'skipped' }) },
      { label: 'Remove from the queue…', tone: 'danger' as const, onSelect: () => e.handleCancelAction(g.walkIn.id, true) },
    ]; };
  const Face = ({ sid, size = 22 }: { sid: string | null; size?: number }) => { const s0 = staffOf(sid); if (!s0) return <span className="inline-flex shrink-0 items-center justify-center rounded-full text-[10px]" style={{ width: size, height: size, background: 'var(--soft)', color: 'var(--muted)' }}>?</span>;
    return s0.avatarUrl || s0.photoUrl ? <img src={s0.avatarUrl || s0.photoUrl} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} /> : <span className="inline-flex shrink-0 items-center justify-center rounded-full text-[10px] font-semibold" style={{ width: size, height: size, background: 'var(--soft)' }}>{String(s0.name || '?').charAt(0)}</span>; };
  // The guest's card in the same look as the planner's (lib/visit-state, canvas VS-01): a booked visit by its own state; a
  // walk-in by where they are in the line (waiting is here, called is in progress once started, then ready to pay).
  const toneFor = (g: Guest): VisitTone => g.appt && !(g.kind === 'walkin' && (g.stage === 'arriving' || g.stage === 'waiting'))
    ? visitTone(g.appt, now.getTime())
    : g.stage === 'service' ? 'live' : g.stage === 'ready' ? 'pay' : g.stage === 'done' ? 'done' : awayNow(g) ? 'booked' : 'here';
  const card = (g: Guest, compact = false, hideTime = false) => { const tm = timerFor(g); const fl = flagsFor(g); return (
    <GuestCard key={g.key} id={g.key} compact={compact} name={g.name} onOpen={() => open(g)} tone={toneFor(g)}
      line={<span className="inline-flex max-w-full items-center gap-1.5"><Face sid={g.staffId} size={18} /><span className="truncate">{g.service}{g.staffName ? ` · ${String(g.staffName).split(' ')[0]}` : g.kind === 'walkin' ? ' · anyone' : ''}</span></span>}
      time={tm ? tm.text : (!hideTime && g.at ? format(g.at, 'h:mm a') : undefined)} timeTone={tm?.tone}
      progress={g.stage === 'service' && startedAt(g) ? (now.getTime() - startedAt(g)!.getTime()) / 60000 / Math.max(1, minsOf(g)) : null}
      meta={tm?.sub}
      flags={[...(g.kind === 'walkin' ? [{ label: 'Walk-in' }] : []), ...(g.held ? [{ label: 'Called, no answer', tone: 'warn' as const }] : []), ...(answerOf(g) ? [answerOf(g)!] : []), ...(g.awaitingDeposit ? [{ label: heldLabel(g), tone: 'warn' as const }] : []), ...fl.map(([label, tone]) => ({ label, tone }))]}
      badge={<Menu items={menuFor(g)} label={`More for ${g.name}`} />} action={actionFor(g)} />
  ); };

  // ── Views ──────────────────────────────────────────────────────────────
  const timeline = (
    <div className="space-y-3">
      <Seg label="Show" value={filter} onChange={setFilter} options={[['all', 'Everyone'], ['arriving', 'Arriving'], ['waiting', 'Waiting'], ['service', 'In service'], ['ready', 'Ready to pay']]} />
      {(() => {
        const list = active.filter((g) => filter === 'all' || g.stage === filter); if (!list.length) return <Empty>{filter === 'all' ? 'No one else today — a quiet moment.' : 'No one here right now.'}</Empty>;
        let placed = false;
        return <div className="space-y-2">{list.map((g) => { const showNow = !placed && g.at && g.at > now && g.stage === 'arriving'; if (showNow) placed = true;
          return <div key={g.key}>{showNow && <div className="my-2 flex items-center gap-2 text-[12px] font-semibold" style={{ color: 'var(--accent)' }}><span>now · {format(now, 'h:mm a')}</span><span className="h-0.5 flex-1 rounded" style={{ background: 'var(--accent)' }} /></div>}
            <div className="flex items-start gap-3"><span className="w-16 shrink-0 pt-3.5 text-right text-[12px]" style={{ color: 'var(--muted)' }}>{g.at ? format(g.at, 'h:mm a') : ''}</span><div className="min-w-0 flex-1">{card(g, false, true)}</div></div></div>; })}</div>;
      })()}
    </div>
  );
  const lanes = (
    <div className="grid snap-x grid-flow-col gap-3 overflow-x-auto pb-2 lg:grid-flow-row lg:grid-cols-4" style={{ gridAutoColumns: 'minmax(240px, 1fr)' }}>
      {STAGES.map(([k, l]) => { const list = active.filter((g) => g.stage === k); return <Panel key={k} title={l} count={list.length} className="min-h-[320px] snap-start">{list.length ? list.map((g) => card(g, true)) : <Empty>No one here</Empty>}</Panel>; })}
    </div>
  );
  const stations = (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{staffList.map((s) => {
        const withThem = active.filter((g) => g.staffId === s.id && (g.stage === 'service' || g.stage === 'ready')).sort((a, b) => (a.stage === 'service' ? -1 : 1) - (b.stage === 'service' ? -1 : 1));
        const cur = withThem[0];
        const nxt = active.filter((g) => g.staffId === s.id && (g.stage === 'waiting' || g.stage === 'arriving'))[0];
        const seat = !cur ? (active.find((g) => g.kind === 'walkin' && g.stage === 'waiting' && !g.staffId) || null) : null;
        return (
          <section key={s.id} aria-label={s.name} className="space-y-3 rounded-3xl p-4" style={{ background: 'var(--card)' }}>
            <header className="flex items-center gap-2.5"><span className="flex h-9 w-9 items-center justify-center rounded-full text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>{String(s.name || '?').charAt(0)}</span>
              <div className="min-w-0"><p className="truncate font-semibold">{s.name}</p><p className="text-[12px]" style={{ color: 'var(--muted)' }}>{cur ? (cur.stage === 'service' ? 'With a guest' : 'Ready to pay') : 'Free now'}</p></div></header>
            {cur ? <div className="space-y-2">{withThem.map((g) => card(g, true))}</div> : <div className="rounded-2xl p-4 text-center text-[13px]" style={{ border: '2px dashed var(--line)', color: 'var(--muted)' }}>Free now{seat && <div className="mt-2"><Btn onClick={() => assign(seat, s.id)}>Seat {seat.name.split(' ')[0]}</Btn></div>}</div>}
            <p className="border-t pt-2 text-[13px]" style={{ borderColor: 'var(--line)' }}>{nxt ? <>Next: <b>{nxt.name}</b>{nxt.at ? ` · ${format(nxt.at, 'h:mm a')}` : ''}</> : <span style={{ color: 'var(--muted)' }}>Nothing else booked today</span>}</p>
          </section>
        );
      })}</div>
      {(() => { const waiting = active.filter((g) => g.stage === 'arriving' || (g.stage === 'waiting' && !g.staffId)); return waiting.length > 0 && <Panel title="Arriving & unassigned" count={waiting.length}><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{waiting.map((g) => card(g, true))}</div></Panel>; })()}
    </div>
  );


  // ── The Day view ───────────────────────────────────────────────────────
  // Who's next for walk-ins, the one rule (lib/walkin-line) the engine's "assign next", the kiosk, the wall and the
  // staff app all use: by turns when they're on; else longest since their last walk-in.
  // (By turns, only people working now are in line: someone off today never comes up as next.)
  // Who can be given one: by turns, whoever the turn sheet says is working; else whoever's at work today (lib/walkin-line:
  // clocked in when you use the time clock, else today's roster, else everyone), as the kiosk and the staff app offer.
  const atWork = atWorkToday(e.staff || [], e.shiftsToday || [], { day: e.shiftDay || todayIn(tz), tz, now: now.getTime(), autoOutHours: Number(tenant?.autoClockOutHours) || 12 });
  const onToday = (s: any) => (e.turnStanding ? e.turnStanding[String(s.id)]?.working === true : atWork.has(String(s.id)));
  const rotation = staffList.filter((s) => s.acceptingWalkIns !== false && onToday(s))
    .sort(nextOrder({ ranks: e.turnStanding, rows: e.walkIns || [] }));
  const turnOf = (sid: string) => rotation.findIndex((s) => s.id === sid) + 1;
  const busyNow = (sid: string) => active.some((g) => g.staffId === sid && g.stage === 'service');
  // The line in the server's order (lib/walkin-line): a party together, then arrival.
  const walkQueue = lineOrder(active.filter((g) => g.kind === 'walkin' && g.stage === 'waiting'), (g) => g.walkIn);
  // Walk-ins that need the desk (WK-04): called with no answer, and passed twice (components/pos/desk/WalkInMoments).
  const momentItems: MomentItem[] = [
    ...walkQueue.filter((g) => g.held).map((g): MomentItem => { const w = g.walkIn || {}; const r = callReplyOf(w); const a = awayOf(w, now.getTime());
      return { kind: 'noanswer', key: g.key, name: g.name, staffFirst: g.staffName ? first(g.staffName) : null, calledMs: toDate(w.notifiedAt || w.notifiedTimestamp)?.getTime() || now.getTime(),
        sent: w.guestNotifyFailedAt ? 'failed' : (w.phone || w.email || w.clientPhone || w.clientEmail) ? 'sent' : 'none',
        answer: r ? (r.kind === 'on_my_way' ? 'Said they’re on their way' : `Asked for ${NEED_MINUTE_MIN} more minutes, until ${format(new Date(r.until), 'h:mm')}`) : null,
        away: a ? `Stepped out until ${format(new Date(a.until), 'h:mm')}` : null }; }),
    ...walkQueue.filter((g) => { const w = g.walkIn || {}; return !g.held && String(w.status || 'waiting') === 'waiting' && !offerOf(w, now.getTime())?.live && !(w.waitingForRequested && g.staffId)
      && (Array.isArray(w.skippedBy) ? w.skippedBy.length : 0) >= 2; }).map((g): MomentItem => { const w = g.walkIn || {}; const notes = skipNotesOf(w);
      return { kind: 'passed', key: g.key, name: g.name, times: w.skippedBy.length, notes: notes.length ? notes : w.skippedBy.map((id: string) => ({ by: first(staffName(id)) || 'Someone', reason: 'Couldn’t take them' })) }; }),
  ];
  const callAgain = (key: string) => { const g = active.find((x) => x.key === key); if (g) callUp(g); };
  // Their provider takes the next guest who's here; they stay at the front with nobody, so they're next when they come up.
  const takeNext = (key: string): string | null => { const g = active.find((x) => x.key === key); if (!g) return null; const sid = g.staffId;
    if (!sid) return 'Nobody was given them yet, so there’s no one to hand the next guest to.';
    const nx = walkQueue.find((x) => { const w = x.walkIn || {}; if (x.key === key || x.held || awayNow(x) || String(w.status || 'waiting') !== 'waiting') return false;
      if (x.staffId && x.staffId !== sid) return false; const req = w.requestedStaffId || w.preferredStaffId;
      if (req && String(req) !== String(sid) && (w.waitingForRequested || w.waitForPreferred)) return false;
      return !passedOn(w).includes(String(sid)); });
    if (!nx) return `Nobody else is waiting who ${first(staffName(sid)) || 'they'} can take.`;
    const t = new Date().toISOString(); setWalkIn(g, { staffId: null, staffName: null, assignedStaffId: null, updatedAt: t }); assign(nx, sid); return null; };
  // Called and gone: marked left (walk-ins are never charged); their link says they're off today's line.
  const markLeft = (key: string) => { const g = active.find((x) => x.key === key); if (!g || !e.firestore || !e.tenantId) return; const t = new Date().toISOString();
    setWalkIn(g, { status: 'no_show', noShowAt: t, leftAt: t, leftBy: 'desk', updatedAt: t });
    if (g.appt?.id) updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId, 'appointments', g.appt.id), { status: 'no_show', updatedAt: t }); };
  const kioskTaking = tenant?.walkInKiosk?.enabled === true;
  // Who each unassigned walk-in would go to: first free provider in turn, else whoever frees up first.
  // A guest who chose to wait for one provider is only ever suggested that provider.
  const suggested = new Map<string, { staff: any; when: Date | null }>();
  { const taken = new Set<string>();
    for (const g of walkQueue) {
      if (g.staffId || awayNow(g)) continue;
      const w = g.walkIn || {}; const req = w.requestedStaffId || w.preferredStaffId || null; const hold = !!req && (w.waitForPreferred === true || w.waitingForRequested === true);
      const skipped: string[] = passedOn(w);   // (who said they can't take this guest, or let an offer of them go by)
      let pool = rotation.filter((s) => !s.onBreak && !taken.has(s.id) && !skipped.includes(String(s.id))); if (hold) pool = pool.filter((s) => String(s.id) === String(req));
      if (!pool.length) continue;
      const free = pool.find((s) => !busyNow(s.id));
      const pk = free || [...pool].sort((a, b) => (freeAt(a.id)?.getTime() || 0) - (freeAt(b.id)?.getTime() || 0))[0];
      taken.add(pk.id); suggested.set(g.key, { staff: pk, when: free ? null : freeAt(pk.id) });
    } }
  const nextUp = rotation.find((s) => !s.onBreak && !busyNow(s.id)) || null;
  // On a wide screen with turns on, who's next and what just happened stay in view at the right (TurnsRail), and the
  // team strip, the right-hand panel and its day summary fold away: the ticket opens over the line beside it instead.
  const railOn = wide && mode === 'desk' && !solo && kioskOn && rulesOf(tenant?.turns).on && railState !== 'denied';
  railRef.current = railOn;
  const railTeam = staffList.map((s: any) => ({ id: String(s.id), name: String(s.name || ''), taking: s.acceptingWalkIns !== false, serving: active.filter((g) => g.staffId === s.id && g.stage === 'service').length }));
  // Narrower than that (a phone, a tablet held upright), the desk is three tabs instead of one long page: the line,
  // turns (the rail, the whole width, while turns are on) and what needs you, with how many.
  const tabsOn = !wide && mode === 'desk' && books;
  const turnsTab = tabsOn && !solo && kioskOn && rulesOf(tenant?.turns).on && railState !== 'denied';
  // (Someone at the front door shows on the Line tab's name, so it's seen from the other tabs too.)
  const doorN = hereNow.filter((r: any) => r.kind === 'door').length;
  // Opening the full sheet closes a ticket or a visit open beside the rail, so one Escape closes one thing.
  const openTurns = () => { setSel(null); e.setIsDetailsOpen?.(false); closeVisit(); setTurnsOpen(true); };
  const heldRows = active.filter((g) => g.awaitingDeposit && g.appt).map((g) => ({ appt: g.appt, name: g.name, service: g.service, staffName: g.staffName, at: g.at }));
  // Let go today because the deposit didn't come (RX-02 R3, lib/book-again): kept in view for the rest of the day, with
  // Book again (the booking sheet, filled in).
  const letGoRows = useMemo(() => { const tzz = tz || tenantTimeZone(tenant);
    // (This desk's location only, as the line is, and never a renter's booking: their money is their own.)
    return letGoToday((e.appointmentsFromInventory || []) as any[], todayIn(tzz), tzz).filter((a: any) => a.isRenterBooking !== true && atLocation(a, e.staff || [], allLocations || [], loc)).slice(0, 12).map((a: any) => ({ appt: a, name: String(a.clientName || 'A client'),
      service: String(a.serviceName || (e.services || []).find((x: any) => x.id === a.serviceId)?.name || 'Visit'), staffName: (e.staff || []).find((m: any) => m.id === a.staffId)?.name || null,
      at: toDate(a.startTime), letGoAt: toDate(a.releasedAt || a.cancelledAt) })); }, [e.appointmentsFromInventory, e.services, e.staff, tz, tenant, now, allLocations, loc]);   // eslint-disable-line react-hooks/exhaustive-deps
  const bookAgain = (a: any) => { const tzz = tz || tenantTimeZone(tenant); window.dispatchEvent(new CustomEvent('cf:book-again', { detail: deskAgainOf(a, tzz) })); };
  const needsTotal = needsN + momentItems.length + heldRows.filter((r) => heldOf(r.appt, tenant, null, now.getTime(), tz)).length + letGoRows.length + delays.length + (outages.length || disruptions.length ? 1 : 0);
  const paneNow = !tabsOn ? 'all' : pane === 'turns' && !turnsTab ? 'line' : pane;
  const lineOn = paneNow === 'all' || paneNow === 'line', needsOn = paneNow === 'all' || paneNow === 'needs';
  // (Needs you's cards are counted even while its place isn't on screen, on the Turns tab or under Coming up: one
  // copy of it at a time, hidden there, so the tab's number stays live.)
  // Who's on the way right now (shared trip, told us, running late), for the Arrivals tab's name. Renters' visits are theirs.
  // Only for whoever sees every visit (the list itself shows a provider just their own).
  const seesAllVisits = typeof e.can === 'function' ? !!e.can('bookings.all') : true;
  const arrivingN = useMemo(() => !seesAllVisits ? 0 : todaysAppts.filter((a: any) => !isRenterVisit(a, (e.staff || []).find((m: any) => m.id === a.staffId))
    && ARRIVING.includes(arrivalOf(a, now.getTime(), () => '').state)).length, [todaysAppts, now, seesAllVisits, e.staff]);
  const nyPlaced = paneNow !== 'turns' && !(lineOn && mode === 'desk' && books && (deskTab === 'coming' || deskTab === 'arrivals'));
  const progressOf = (g: Guest) => { const s0 = startedAt(g); return s0 ? (now.getTime() - s0.getTime()) / 60000 / Math.max(1, minsOf(g)) : 0; };
  const setTaking = (s: any, v: boolean) => { if (e.firestore && e.tenantId) updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId, 'staff', s.id), { acceptingWalkIns: v }); };
  const setKioskTaking = (v: boolean) => { if (e.firestore && e.tenantId) updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId), { walkInKiosk: { ...(tenant?.walkInKiosk || {}), enabled: v } }); };
  // NOW FIRST (solo): the one guest who needs you now leads the day — with you, ready to pay, here, or next to arrive.
  const heroGuest: Guest | null = solo ? (active.find((g) => g.stage === 'service') || active.find((g) => g.stage === 'ready') || active.find((g) => g.stage === 'waiting' && !g.held && !awayNow(g)) || active.find((g) => g.stage === 'arriving') || active.find((g) => g.stage === 'waiting') || null) : null;
  const matches = (g: Guest) => { const t = q.trim().toLowerCase(); if (!t && heroGuest && g.key === heroGuest.key) return false; return !t || `${g.name} ${g.service} ${g.staffName || ''} ${g.walkIn?.shortCode || ''}`.toLowerCase().includes(t); };
  const pick = (g: Guest) => setSel((cur) => (cur === g.key && wide ? null : g.key));
  const lead = (g: Guest, size = 40) => g.stage === 'service'
    ? <Ring progress={progressOf(g)} size={size} stroke={size > 44 ? 4 : 3}><span className="font-semibold" style={{ fontSize: size > 44 ? 15 : 12 }}>{initials(g.name)}</span></Ring>
    : <span className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold" style={{ width: size, height: size, fontSize: size > 44 ? 15 : 12, background: g.stage === 'ready' ? 'color-mix(in srgb, var(--ok) 14%, transparent)' : 'var(--soft)', color: g.stage === 'ready' ? 'var(--ok)' : 'var(--ink)' }}>
        {g.stage === 'ready' ? <Icon name="check" size={size > 44 ? 22 : 18} /> : g.kind === 'walkin' && !g.walkIn?.clientName && !g.walkIn?.customerName ? <Icon name="walk" size={size > 44 ? 22 : 18} /> : initials(g.name)}</span>;
  const stop = (ev: any) => ev.stopPropagation();
  // What's still outstanding for a guest who's here (forms, deposit, balance, kit, set-aside items) — the Here-now rules.
  const owedOf = (g: Guest) => (hereNow.find((r) => r.kind === 'guest' && (r.key === `g:${g.appt?.id || g.walkIn?.id}` || (!!g.appt?.id && r.appointmentId === g.appt.id)))?.outstanding || []).filter((o) => o.key !== 'provider');
  // Their place in the one line, and the line under a walk-in's name: service, party, and who they asked for (WK-03).
  const lineSpot = (g: Guest) => walkQueue.findIndex((x) => x.key === g.key) + 1;
  const walkLine = (g: Guest) => { const w = g.walkIn || {}; const asked = w.requestedStaffId || w.preferredStaffId || null;
    // (A second service at the same time is the same guest, not one more in the party: lib/walkin-party.)
    const party = w.groupId ? walkQueue.filter((x) => x.walkIn?.groupId === w.groupId && !sameGuestOf(x.walkIn)).length : 1;
    const back = w.rejoinedAt && toDate(w.rejoinedAt) ? `rejoined at ${format(toDate(w.rejoinedAt)!, 'h:mm')}${toDate(w.lastLeftAt) ? `, left at ${format(toDate(w.lastLeftAt)!, 'h:mm')}` : ''}` : '';
    // (Changed from their link while waiting, round W2i: when, and what it was.)
    const was = String(w.changedFrom?.serviceName || ''); const changed = w.changedAt && toDate(w.changedAt)
      ? `changed at ${format(toDate(w.changedAt)!, 'h:mm')}${was && was !== String(w.serviceName || '') ? `, was ${was.charAt(0).toLowerCase()}${was.slice(1)}` : ''}` : '';
    return [g.service, sameGuestOf(w) ? 'their second service, at the same time' : party > 1 ? `party of ${party}` : '', g.staffName ? `with ${first(g.staffName)}` : asked ? `asked for ${first(staffName(asked)) || 'someone'}` : 'anyone', back, changed].filter(Boolean).join(', '); };
  const row = (g: Guest, i: number) => { const tm = timerFor(g); const on = sel === g.key; const sug = suggested.get(g.key); const w = g.walkIn || {};
    const code = w.shortCode || w.ticketCode || null; const queued = g.kind === 'walkin' && g.stage === 'waiting';
    return (
      <motion.div layout="position" key={g.key} transition={{ type: 'spring', stiffness: 420, damping: 38 }}
        role="button" tabIndex={0} aria-pressed={on} aria-label={queued ? `Open ${g.name}, number ${lineSpot(g)} in line${g.held ? ', called, no answer' : ''}${answerOf(g) ? `, ${answerOf(g)!.label.toLowerCase()}` : ''}` : `Open ${g.name}`} onClick={() => pick(g)} onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(g); } }}
        className="d-row d-rise flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5"
        style={{ animationDelay: `${Math.min(i, 8) * 35}ms`, background: on ? 'var(--soft)' : undefined, border: `1px ${queued ? 'dashed' : 'solid'} ${on ? 'var(--ink)' : queued ? 'color-mix(in srgb, var(--ok) 50%, transparent)' : 'transparent'}` }}>
        {queued && <span aria-label={`Number ${lineSpot(g)} in line`} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold tabular-nums" style={{ background: lineSpot(g) === 1 ? 'var(--ink)' : 'var(--soft)', color: lineSpot(g) === 1 ? 'var(--card)' : 'var(--ink)' }}>{lineSpot(g)}</span>}
        {lead(g)}
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-2 text-[14.5px] font-semibold"><span className="truncate">{g.name}</span>
            {code && <span className="shrink-0 rounded-md px-1.5 text-[11px] font-semibold tabular-nums" style={{ background: 'var(--soft)', color: 'var(--muted)' }}>{code}</span>}
            {g.held && <Pill tone="warn">Called, no answer</Pill>}
            {queued && !g.held && !answerOf(g) && (w.rejoinedAt || w.changedAt) && ((toDate(w.changedAt)?.getTime() || 0) > (toDate(w.rejoinedAt)?.getTime() || 0) ? <Pill>Changed</Pill> : <Pill tone="ok">Back</Pill>)}
            {(() => { const a = answerOf(g); return a ? <Pill tone={a.tone}>{a.label}</Pill> : null; })()}
            {g.awaitingDeposit && <Pill tone="warn">{(g.appt && heldOf(g.appt, tenant, null, now.getTime(), tz)?.cardText) || 'Deposit'}</Pill>}
            {(() => { const o = owedOf(g).find((x) => x.tone !== 'info'); return o && !g.awaitingDeposit ? <Pill tone="warn">{o.label}</Pill> : null; })()}</p>
          {queued ? <p className="truncate text-[12.5px]" style={{ color: 'var(--muted)' }}>{walkLine(g)}</p>
            : <p className="truncate text-[12.5px]" style={{ color: 'var(--muted)' }}>{g.service}{solo ? '' : g.staffName ? ` · ${first(g.staffName)}` : g.kind === 'walkin' ? ' · anyone' : ''}</p>}
          {sug && <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--ok)' }}><Face sid={sug.staff.id} size={18} />
            <span className="truncate">{first(sug.staff.name)}, {sug.when ? (() => { const m = Math.max(1, Math.round((sug.when.getTime() - now.getTime()) / 60000)); return `about ${m} ${m === 1 ? 'minute' : 'minutes'}`; })() : 'free now'}, {e.turnStanding ? 'next by turns' : 'next in line'}</span></p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          {queued ? <CountUp since={arrivedAt(g)} /> : tm && <span className="text-[12px] tabular-nums" style={tm.tone === 'warn' ? { color: 'var(--warn)', fontWeight: 600 } : { color: 'var(--muted)' }}>{tm.text}</span>}
          {sug ? <span onClick={stop}><Btn onClick={() => assign(g, sug.staff.id)}>Assign</Btn></span>
            : g.stage === 'ready' ? <span onClick={stop}><Btn onClick={() => checkout(g)}>Check out</Btn></span> : null}
        </div>
      </motion.div>
    ); };
  // Left today (WK-06): everyone who came off the line today and can come back, newest first, each with "Rejoin" for a
  // guest standing at the counter. Their old place or the end, by the business's rules (lib/walkin-rejoin-server).
  const leftToday = (e.walkIns || []).filter((w: any) => !!w && canRejoinOf(w, now.getTime(), tz, rejoinRulesOf(tenant), 'desk') && !otherPlaceOf(w, e.walkIns || []) && atLocation(w, e.staff || [], allLocations || [], loc))
    .sort((a: any, b: any) => leftAtOf(b) - leftAtOf(a));
  const leftLine = (w: any) => { const how = leftHowOf(w); const ms = leftAtOf(w); const at = format(new Date(ms), 'h:mm');
    const waited = Math.max(0, Math.round((ms - (toDate(w.checkInTime)?.getTime() || ms)) / 60000)); const asked = holdingForOf(w);
    const head = how === 'hold' ? `Off the line at ${at}, not back in time` : how === 'desk' ? `Marked left at ${at}` : `Left at ${at} after waiting ${waited} ${waited === 1 ? 'minute' : 'minutes'}`;
    return `${head}. ${w.serviceName || (w.serviceIds || []).map(svcName).filter(Boolean).join(' + ') || 'Walk-in'}, ${asked ? first(staffName(asked)) || 'someone' : 'anyone'}.`; };
  const rejoinAtDesk = async (id: string) => {
    if (!e.tenantId || rejoining) return; setRejoining(id); setRejoinSaid(null);
    try { const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
      const r = await fetch('/api/walkins', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
        body: JSON.stringify({ tenantId: e.tenantId, action: 'rejoin', source: 'desk', walkInId: id }) });
      const d = await r.json().catch(() => null);
      if (!d?.ok) setRejoinSaid({ id, text: String(d?.error || 'That didn’t go through. Please try again.') });
    } catch { setRejoinSaid({ id, text: 'That didn’t go through. Please check the connection and try again.' }); }
    setRejoining(null); };
  const leftList = leftToday.length ? (
    <div className="mt-2">
      <button type="button" onClick={() => setLeftListOpen((o) => !o)} aria-expanded={leftListOpen} className="flex min-h-[44px] w-full items-center gap-2 rounded-2xl px-1 text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>
        <span style={{ color: 'var(--ink)' }}>Left today</span><span className="tabular-nums">{leftToday.length}</span><span className="ml-auto font-normal">{leftListOpen ? 'Hide' : 'Show'}</span>
      </button>
      {leftListOpen && <div className="space-y-1">{leftToday.map((w: any) => (
        <div key={w.id} className="flex items-center gap-3 rounded-2xl px-3 py-2.5" style={{ border: '1px solid var(--line)' }}>
          <div className="min-w-0 flex-1"><p className="truncate text-[14.5px] font-semibold">{w.clientName || w.customerName || 'Walk-in'}</p>
            <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>{leftLine(w)}</p>
            {rejoinSaid && rejoinSaid.id === w.id && <p role="alert" className="text-[12.5px]" style={{ color: 'var(--warn)' }}>{rejoinSaid.text}</p>}</div>
          <Btn big onClick={() => rejoinAtDesk(String(w.id))} disabled={!!rejoining} label={`Rejoin ${w.clientName || w.customerName || 'this guest'}`}>{rejoining === w.id ? 'Rejoining' : 'Rejoin'}</Btn>
        </div>))}</div>}
    </div>) : null;
  const dayGroups: { key: string; title: string; icon: string; list: Guest[]; note?: ReactNode; always?: boolean; empty?: string; foot?: ReactNode }[] = [
    { key: 'ready', title: 'Ready to pay', icon: 'card', list: active.filter((g) => g.stage === 'ready' && matches(g)) },
    { key: 'walkins', title: 'Walk-ins', icon: 'walk', list: walkQueue.filter(matches), always: kioskOn || walkQueue.length > 0 || (e.walkIns || []).length > 0,
      note: walkQueue.length ? (() => { const est = estWait(); return est ? `about ${est} min wait` : 'someone is free now'; })() : kioskOn && !kioskTaking ? 'Kiosk paused' : null,
      empty: nextUp ? `No one waiting. The next walk-in goes to ${first(nextUp.name)}.` : 'No one waiting.', foot: leftList },
    { key: 'service', title: 'In service', icon: 'clock', list: active.filter((g) => g.stage === 'service' && matches(g)) },
    { key: 'here', title: 'Here', icon: 'user', list: active.filter((g) => g.stage === 'waiting' && g.kind !== 'walkin' && matches(g)) },
    { key: 'arriving', title: 'Arriving', icon: 'calendar', list: active.filter((g) => g.stage === 'arriving' && matches(g)) },
  ];
  const anyShown = dayGroups.some((gr) => gr.list.length);
  const dayList = (
    <div className="space-y-6">
      {dayGroups.filter((gr) => gr.list.length || (gr.always && !q)).map((gr) => (
        <section key={gr.key} aria-label={gr.title}>
          <h3 className="mb-1.5 flex items-center gap-2 px-1 text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>
            <Icon name={gr.icon} size={16} /><span style={{ color: 'var(--ink)' }}>{gr.title}</span><span className="tabular-nums">{gr.list.length}</span>
            {gr.key === 'service' && gr.list.length > 0 && <LiveDot />}
            {gr.note && <span className="ml-auto truncate text-[12px] font-normal">{gr.note}</span>}
          </h3>
          {gr.list.length ? <div className="space-y-1">{gr.list.map(row)}</div>
            : <p className="rounded-2xl px-4 py-3 text-[13px]" style={{ border: '1px dashed var(--line)', color: 'var(--muted)' }}>{gr.empty}</p>}
          {gr.foot}
        </section>
      ))}
      {!anyShown && <Empty>{q ? `No one today matches “${q}”. Press Enter to look it up as a code.` : 'No one else today. A quiet moment.'}</Empty>}
    </div>
  );
  const bigAction = (g: Guest): { label: string; icon: string; run: () => void } | null => {
    if (g.stage === 'arriving') return g.kind === 'appt' && skipsCheckIn(placeOf((e.services || []).find((x: any) => x.id === g.appt?.serviceId), g.appt).kind) ? { label: 'Start', icon: 'arrow', run: () => start(g) } : { label: 'Check in', icon: 'check', run: () => checkIn(g) };
    if (g.stage === 'waiting') { if (g.kind === 'walkin' && !g.staffId) return null; if (g.kind === 'appt' && paymentOutstanding(g.appt)) return { label: 'Payment required', icon: 'card', run: () => setPayFor(g.appt) }; return { label: 'Start service', icon: 'arrow', run: () => start(g) }; }
    if (g.stage === 'service') return g.appt ? { label: 'Finish service', icon: 'check', run: () => finish(g) } : null;
    if (g.stage === 'ready') return { label: 'Check out', icon: 'card', run: () => checkout(g) };
    return null;
  };
  const ticket = (g: Guest) => { const tm = timerFor(g); const fl = flagsFor(g); const w = g.walkIn || {}; const sug = suggested.get(g.key); const act = bigAction(g);
    const idx = STEPS.findIndex(([k]) => k === g.stage); const ph = phoneOf(g); const asked = w.requestedStaffId || w.preferredStaffId || null;
    const flags: { label: string; tone?: 'soft' | 'warn' | 'ok' | 'accent' }[] = [...(g.kind === 'walkin' ? [{ label: 'Walk-in' }] : []), ...(g.held ? [{ label: 'Called, no answer', tone: 'warn' as const }] : []), ...(answerOf(g) ? [answerOf(g)!] : []), ...(g.awaitingDeposit ? [{ label: heldLabel(g), tone: 'warn' as const }] : []), ...fl.map(([label, tone]) => ({ label, tone }))];
    const facts: [string, ReactNode][] = [];
    if (g.at) facts.push([g.kind === 'walkin' ? 'Came in' : 'Booked for', format(g.at, 'h:mm a')]);
    if (tm) facts.push(['Now', <span key="t" style={tm.tone === 'warn' ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>{tm.text}</span>]);
    facts.push(['With', g.staffName || (g.kind === 'walkin' ? 'Anyone, next in turn' : 'Not set')]);
    if (w.shortCode || w.ticketCode) facts.push(['Ticket', w.shortCode || w.ticketCode]);
    if (g.kind === 'walkin' && g.stage === 'waiting') facts.push(['In line', `${walkQueue.findIndex((x) => x.key === g.key) + 1} of ${walkQueue.length}`]);
    if (asked) facts.push(['Asked for', `${first(staffName(asked)) || 'a provider'}${w.waitForPreferred || w.waitingForRequested ? ', will wait' : ''}`]);
    if (ph) { const d = ph.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); facts.push(['Phone', d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : ph]); }
    return (
      <div key={g.key} className="d-rise space-y-5">
        <header className="flex items-start gap-3.5">
          {lead(g, 56)}
          <div className="min-w-0 flex-1 pt-0.5"><p className="truncate text-[24px] font-light leading-tight tracking-tight">{g.name}</p><p className="truncate text-[13px]" style={{ color: 'var(--muted)' }}>{g.service}</p></div>
          <Menu items={menuFor(g)} label={`More for ${g.name}`} />
        </header>
        {flags.length > 0 && <div className="flex flex-wrap gap-1.5">{flags.map((f) => <Pill key={f.label} tone={f.tone}>{f.label}</Pill>)}</div>}
        {owedOf(g).length > 0 && <section aria-label="Before they start" className="space-y-1.5 rounded-2xl p-3.5" style={{ background: 'color-mix(in srgb, var(--warn) 8%, transparent)' }}>
          <p className="text-[12px] font-semibold" style={{ color: 'var(--warn)' }}>Still to do</p>
          {owedOf(g).map((o) => <p key={o.key + o.label} className="flex items-center gap-2 text-[13.5px]"><Icon name={o.tone === 'info' ? 'clock' : 'alert'} size={15} style={{ color: o.tone === 'info' ? 'var(--muted)' : 'var(--warn)' }} />{o.label}</p>)}</section>}
        <ol className="flex gap-1.5" aria-label="Where they are">{STEPS.map(([k, l], i) => (
          <li key={k} className="flex min-w-0 flex-1 flex-col gap-1.5" aria-current={i === idx ? 'step' : undefined}>
            <span className={`h-1 rounded-full ${i === idx ? 'd-breathe' : ''}`} style={{ background: i <= idx ? 'var(--ok)' : 'var(--line)' }} />
            <span className="truncate text-[11px]" style={{ color: i === idx ? 'var(--ink)' : 'var(--muted)', fontWeight: i === idx ? 600 : 400 }}>{l}</span></li>))}</ol>
        <dl className="overflow-hidden rounded-2xl" style={{ border: '1px solid var(--line)' }}>{facts.map(([k, v], i) => (
          <div key={k} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[14px]" style={i ? { borderTop: '1px solid var(--line)' } : undefined}><dt style={{ color: 'var(--muted)' }}>{k}</dt><dd className="truncate text-right font-medium">{v}</dd></div>))}</dl>
        {g.kind === 'walkin' && g.stage === 'waiting' && !g.staffId && <section aria-label="Assign" className="space-y-3 rounded-2xl p-4" style={{ border: '1px dashed color-mix(in srgb, var(--ok) 50%, transparent)' }}>
          <p className="flex items-center gap-2 text-[14px] font-semibold"><Icon name="walk" size={18} style={{ color: 'var(--ok)' }} />
            {sug ? (sug.when ? `Next free: ${first(sug.staff.name)}, about ${format(sug.when, 'h:mm')}` : `Next in turn: ${first(sug.staff.name)}, free now`) : 'No one on the floor is taking walk-ins'}</p>
          {sug && <Btn big className="w-full" onClick={() => assign(g, sug.staff.id)}>Assign to {first(sug.staff.name)}</Btn>}
          <div className="flex flex-wrap gap-1.5">{staffList.filter((s) => !sug || s.id !== sug.staff.id).map((s) => (
            <Btn key={s.id} quiet onClick={() => assign(g, s.id)}>{first(s.name)}{turnOf(s.id) ? `, ${turnOf(s.id) === 1 ? 'first in line' : `number ${turnOf(s.id)} in line`}` : ''}{busyNow(s.id) ? ', busy' : ''}</Btn>))}</div>
        </section>}
        {act && <Btn big className="w-full" onClick={act.run}><Icon name={act.icon} size={18} />{act.label}</Btn>}
        {g.appt?.id && <button type="button" onClick={() => open(g)} className="d-row flex w-full items-center justify-between rounded-2xl px-4 py-3 text-[14px] font-medium" style={{ border: '1px solid var(--line)' }}>Open the full visit ticket<Icon name="chevron" size={16} /></button>}
      </div>
    ); };
  const alsoItems = [
    ...((interviews || []).filter((iv: any) => { const d = toDate(iv.chosenSlot); return d && isToday(d); }).map((iv: any) => ({ id: `iv-${iv.id}`, at: toDate(iv.chosenSlot)!, kind: 'Interview', icon: 'users', who: iv.applicantName || iv.name || 'Applicant', what: iv.listingTitle || iv.roleTitle || iv.role || 'Job interview', href: '/applicants', phone: iv.applicantPhone || iv.phone || '' }))),
    ...((tours || []).filter((t: any) => !['cancelled', 'canceled', 'declined'].includes(String(t.status)) && (t.purpose === 'school' ? academyOn : rentalsOn)).map((t: any) => ({ id: `t-${t.id}`, at: new Date(`${t.date}T${t.time || '00:00'}`), kind: t.purpose === 'school' ? 'Academy tour' : 'Rental tour', icon: t.purpose === 'school' ? 'school' : 'home', who: t.name || 'Visitor', what: t.status === 'requested' ? 'Requested, needs confirming' : `${t.durationMins || 30} min visit`, href: t.purpose === 'school' ? '/academy?section=admissions' : '/pipeline', phone: t.phone || '' }))),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const alsoToday = (narrow: boolean) => alsoItems.length > 0 && <section aria-label="Also today" className={narrow ? '' : 'mt-8'}><p className="mb-2 text-[14px] font-semibold">Also today</p>
    <div className={narrow ? 'space-y-2' : 'grid gap-2 sm:grid-cols-2 xl:grid-cols-3'}>{alsoItems.map((x) => <div key={x.id} className="flex items-center justify-between gap-3 rounded-2xl p-3" style={{ border: '1px solid var(--line)' }}>
      <a href={x.href} className="flex min-w-0 items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full" style={{ background: 'var(--soft)' }}><Icon name={x.icon} size={17} /></span>
        <span className="min-w-0"><span className="block truncate text-[14px] font-semibold">{x.who}</span><span className="block truncate text-[12px]" style={{ color: 'var(--muted)' }}>{x.kind} · {format(x.at, 'h:mm a')} · {x.what}</span></span></a>
      {x.phone && <Btn quiet onClick={() => { window.location.href = `tel:${String(x.phone).replace(/[^\d+]/g, '')}`; }} label={`Call ${x.who}`}><Icon name="phone" size={16} /></Btn>}</div>)}</div></section>;
  const tiles: [string, string][] = [
    ['Guests', `${doneCount} of ${guests.length} done`],
    ['Average wait', today.avgWait === null ? '—' : `${Math.round(today.avgWait)} minutes`],
    ['Average ticket', today.avgTicket === null ? '—' : `$${Math.round(today.avgTicket)}`],
    ['Walk-ins served', today.walkinsServed === null ? '—' : `${today.walkinsServed}%`],
  ];
  const daySummary = (
    <div className="d-rise space-y-5">
      <div><p className="text-[13px]" style={{ color: 'var(--muted)' }}>Taken today</p><p className="text-[44px] font-light leading-none tracking-tight tabular-nums">${Math.round(takings).toLocaleString()}</p></div>
      <div className="grid grid-cols-2 gap-2">{tiles.map(([l, v]) => <div key={l} className="rounded-2xl px-4 py-3" style={{ background: 'var(--soft)' }}><p className="text-[12px]" style={{ color: 'var(--muted)' }}>{l}</p><p className="text-[18px] font-light tracking-tight">{v}</p></div>)}</div>
      {next && <button type="button" onClick={() => setSel(next.key)} className="d-row flex w-full items-center gap-3 rounded-2xl p-3 text-left" style={{ border: '1px solid var(--line)' }}>
        {lead(next)}<span className="min-w-0 flex-1"><span className="block text-[12px]" style={{ color: 'var(--muted)' }}>Next to arrive</span><span className="block truncate text-[14px] font-semibold">{next.name}{next.at ? ` · ${format(next.at, 'h:mm a')}` : ''}</span></span><Icon name="chevron" size={16} /></button>}
      {alsoToday(true)}
      <p className="text-center text-[12px]" style={{ color: 'var(--muted)' }}>Select a guest to see their ticket here.</p>
    </div>
  );
  const views: [View, string][] = solo ? [['day', 'Day'], ['timeline', 'Timeline'], ['lanes', 'Lanes']] : [['day', 'Day'], ['lanes', 'Lanes'], ['stations', 'Team'], ['timeline', 'Timeline'], ['mix', 'Mix']];
  const shown: View = solo && (view === 'stations' || view === 'mix') ? 'day' : view;
  const heroLabel: Record<string, string> = { service: 'With you now', ready: 'Ready to pay', waiting: 'Here and waiting', arriving: 'Next to arrive' };
  const heroAct = (g: Guest): { label: string; icon: string; run: () => void } | null => {
    if (g.kind === 'walkin' && g.stage === 'waiting' && !g.staffId && staffList[0]) return { label: 'Take them now', icon: 'arrow', run: () => assign(g, staffList[0].id) };
    return bigAction(g);
  };
  const heroCard = solo && mode === 'desk' && shown === 'day' && !q && (() => {
    const g = heroGuest;
    const then = g ? active.find((x) => x.key !== g.key && (x.stage === 'arriving' || x.stage === 'waiting')) : null;
    if (!g) return (
      <section aria-label="Now" className="d-rise mb-6 rounded-[28px] p-6" style={{ background: 'var(--panel)', border: '1px solid var(--line)', boxShadow: 'var(--shade)' }}>
        <p className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--ok)' }}><LiveDot />Free now</p>
        <p className="mt-1 text-[28px] font-light tracking-tight">No one else today.</p>
        <p className="text-[14px]" style={{ color: 'var(--muted)' }}>Take a walk-in, book someone in, or sell from the shelf.</p>
        <div className="mt-4 flex flex-wrap gap-2"><Btn big onClick={() => setWalkInOpen(true)}><Icon name="plus" size={18} />Walk-in</Btn><Btn big quiet onClick={() => e.setIsQuickBookOpen(true)}><Icon name="calendar" size={18} />Book</Btn></div>
      </section>);
    const e0 = g.stage === 'service' ? endsAt(g) : null; const left = e0 ? Math.round((e0.getTime() - now.getTime()) / 60000) : null;
    const tm = timerFor(g); const act = heroAct(g);
    return (
      <section aria-label="Now" className="d-rise mb-6 overflow-hidden rounded-[28px] p-5 sm:p-6" style={{ background: 'var(--panel)', border: '1px solid var(--line)', boxShadow: 'var(--shade)' }}>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <button type="button" onClick={() => setSel(g.key)} className="flex min-w-0 flex-1 items-center gap-4 text-left" aria-label={`Open ${g.name}’s ticket`}>
            {g.stage === 'service'
              ? <Ring progress={progressOf(g)} size={phone ? 84 : 104} stroke={5}><span className="block text-center"><span className="block text-[26px] font-light leading-none tabular-nums" style={left !== null && left < 0 ? { color: 'var(--warn)' } : undefined}>{left === null ? minsOf(g) : Math.abs(left)}</span><span className="block text-[11px]" style={{ color: 'var(--muted)' }}>{left !== null && left < 0 ? 'min over' : 'min left'}</span></span></Ring>
              : lead(g, phone ? 64 : 76)}
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-[13px]" style={{ color: g.stage === 'ready' || g.stage === 'service' ? 'var(--ok)' : tm?.tone === 'warn' ? 'var(--warn)' : 'var(--muted)' }}>{(g.stage === 'service' || g.stage === 'waiting') && <LiveDot tone={g.stage === 'waiting' ? 'warn' : 'ok'} />}{g.held ? 'Called, no answer' : heroLabel[g.stage]}{tm ? ` · ${tm.text}` : ''}</span>
              <span className="block truncate text-[30px] font-light leading-tight tracking-tight">{g.name}</span>
              <span className="block truncate text-[14px]" style={{ color: 'var(--muted)' }}>{g.service}{g.at && g.stage === 'arriving' ? ` · ${format(g.at, 'h:mm a')}` : ''}</span>
            </span>
          </button>
          <div className="flex gap-2 sm:w-56 sm:flex-col">
            {act && <Btn big className="flex-1 sm:w-full sm:flex-none" onClick={act.run}><Icon name={act.icon} size={18} />{act.label}</Btn>}
            <Btn big quiet className="sm:w-full" onClick={() => setSel(g.key)} label="Open the ticket"><Icon name="ticket" size={18} /><span className={act ? 'hidden sm:inline' : ''}>Ticket</span></Btn>
          </div>
        </div>
        {then && <button type="button" onClick={() => setSel(then.key)} className="d-row mt-5 flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left" style={{ background: 'var(--soft)' }}>
          <span className="text-[12px] font-semibold" style={{ color: 'var(--muted)' }}>Then</span>
          <span className="min-w-0 flex-1 truncate text-[14px]"><b className="font-semibold">{then.name}</b> · {then.service}</span>
          <span className="shrink-0 text-[12.5px] tabular-nums" style={{ color: 'var(--muted)' }}>{timerFor(then)?.text || (then.at ? format(then.at, 'h:mm a') : '')}</span></button>}
      </section>);
  })();
  const dayView = (
    <div className={railOn ? 'grid gap-6' : 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_430px]'}>
      <div className="min-w-0">{heroCard}{dayList}</div>
      {wide && !railOn && <aside aria-label={selectedGuest ? `${selectedGuest.name}’s ticket` : 'Today'} className="sticky top-0 self-start rounded-[28px] p-5" style={{ background: 'var(--panel)', border: '1px solid var(--line)', boxShadow: 'var(--shade)' }}>
        {selectedGuest ? ticket(selectedGuest) : daySummary}</aside>}
    </div>
  );
  // The team, now (WK-03): photo, what they're doing with a live timer, when they'll be free, in the order walk-ins go
  // to them (components/pos/desk/TeamNow).
  const teamPeople = useMemo(() => { if (solo) return [];
    // (A visit finished on the staff board, by a stage move or by the long-service sweep only says serviceEndedAt; a
    // finished walk-in's row is found through its visit.)
    const rowOf = (g: Guest) => g.walkIn || (g.appt?.walkInId ? (e.walkIns || []).find((w: any) => w.id === g.appt.walkInId) : null);
    const endOf = (g: Guest) => { const w = rowOf(g) || {}; return toDate(g.appt?.actualEndTime || g.appt?.serviceEndedAt || w.serviceEndTime || w.completedAt); };
    const today = (d: Date | null) => (d && isToday(d) ? d : null);
    const people: TeamNowPerson[] = staffList.map((s: any) => { const id = String(s.id);
      const busy = active.filter((g) => g.staffId === s.id && g.stage === 'service');
      const started = busy.map(startedAt).filter(Boolean) as Date[];
      const ends = [...guests.filter((g) => g.staffId === s.id && (g.stage === 'ready' || g.stage === 'done')).map(endOf), toDate(s.lastWalkInCompletedAt), toDate(s.clockInTime), toDate(s.lastBreakEnd)].map(today).filter(Boolean) as Date[];
      const booked = active.filter((g) => g.staffId === s.id && g.stage === 'arriving' && g.at && g.at.getTime() > now.getTime()).map((g) => g.at!).sort((a, b) => a.getTime() - b.getTime())[0] || null;
      const t = turnOf(s.id);
      return { id, name: String(s.name || ''), photo: s.avatarUrl || s.photoUrl || null,
        state: busy.length ? 'busy' : s.onBreak ? 'break' : !onToday(s) ? 'off' : 'free', nextUp: !!nextUp && String(nextUp.id) === id && !s.onBreak && !busy.length,
        withName: busy[0] ? first(busy[0].name) : null, guests: busy.length,
        startedAt: started.length ? new Date(Math.min(...started.map((d) => d.getTime()))) : null, progress: busy[0] ? progressOf(busy[0]) : 0,
        freeAt: busy.length ? freeAt(s.id) : null, freeSince: busy.length || s.onBreak || !onToday(s) ? null : (ends.length ? new Date(Math.max(...ends.map((d) => d.getTime()))) : null),
        breakSince: s.onBreak ? toDate(s.breakStartTime || s.lastBreakStart) : null, bookedNext: booked,
        turnsLabel: t > 0 ? (e.turnStanding ? turnWords(e.turnStanding[id]?.turns ?? 0).toLowerCase() : `turn ${t}`) : null,
        turnsTitle: t > 0 ? (e.turnStanding ? `Number ${t} in line by turns, ${turnWords(e.turnStanding[id]?.turns ?? 0).toLowerCase()} today` : 'Walk-in turn') : null,
        taking: s.acceptingWalkIns !== false } as TeamNowPerson; });
    return teamOrder(people, rotation.map((s: any) => String(s.id)));
  }, [solo, staffList, active, guests, now, nextUp, rotation, e.turnStanding, e.walkIns, atWork]);   // eslint-disable-line react-hooks/exhaustive-deps
  const teamStrip = !solo && <TeamNow people={teamPeople} kiosk={kioskOn ? { shown: true, taking: kioskTaking, onChange: setKioskTaking } : null} canManage={isMgr}
    onTaking={(id, v) => setTaking({ id }, v)} />;
  const toolItems = [
    // Needs attention moved here from the top bar: what it lists that waits on someone is in Waiting on you (board L).
    { label: 'Needs attention', icon: 'alert', count: opsCount.attention, hint: opsCount.decisions ? `${opsCount.decisions} to decide, with today’s refunds, calls and call-backs` : 'Today’s cases, refunds, calls and call-backs', onSelect: () => openAttention(null) },
    // The waitlist opens from here now that Appointments is just the Calendar and the Front desk (design board L).
    books && { label: 'Waitlist', icon: 'clock', hint: 'Who is waiting for a time, and adding someone', onSelect: () => { window.location.href = '/waitlist'; } },
    // Turns are part of Front desk & walk-ins: the day's turn sheet and who's next open from here (app/(app)/turns).
    books && kioskOn && { label: 'Turns', icon: 'list', hint: 'Who’s next and today’s turn sheet, over the desk', onSelect: openTurns },
    { label: 'Log a call', icon: 'phone', onSelect: () => setLogCallOpen(true) },
    { label: 'Take a payment', icon: 'card', hint: 'Anyone, for anything they owe', onSelect: () => { setTakeFor(null); setPayOpen(true); } },
    kioskOn && { label: 'Find a client', icon: 'search', onSelect: () => e.setIsScanLookupOpen?.(true) },
    retailOn && { label: 'Order pickups', icon: 'box', onSelect: () => { setPickupScan(null); setPickupOpen(true); } },
    rentalsOn && { label: 'Collect rent', icon: 'home', onSelect: () => setRentOpen(true) },
    academyOn && { label: 'Tuition', icon: 'school', onSelect: () => setTuitionOpen(true) },
    { label: 'Assist', icon: 'bell', count: (Number(openCount(assistItems)) || 0) + readyToRun.length, hint: 'Ready to run, station requests, lounge orders, restocks', onSelect: () => setAssistOpen(true) },
    { label: 'Housekeeping', icon: 'broom', count: hk.tasks.length, onSelect: () => setHkOpen(true) },
    (allResources || []).length > 0 && { label: 'Stations', icon: 'station', count: needsAttention(stationRows), onSelect: () => setStationsOpen(true) },
    { label: 'Kits & linens', icon: 'box', count: kitsToClean, onSelect: () => setKitsOpen(true) },
    { label: 'Today’s sales', icon: 'receipt', onSelect: () => setSalesOpen(true) },
    { label: 'Client screen', icon: 'screen', hint: clientScreen.connected ? (clientScreen.online ? 'Connected' : 'Connected, offline') : 'Not connected', onSelect: () => setScreenOpen(true) },
    { label: 'Till', icon: 'till', onSelect: () => e.setIsTillManagementOpen(true) },
    ...moreTabs.map(([k, l]) => ({ label: l, icon: k === 'team' ? 'users' : k === 'spaces' ? 'home' : 'list', onSelect: () => { setMoreTab(k as any); setMoreOpen(true); } })),
  ];
  const toolCount = (Number(opsCount.attention) || 0) + (Number(openCount(assistItems)) || 0) + readyToRun.length + hk.tasks.length + kitsToClean + ((allResources || []).length ? Number(needsAttention(stationRows)) || 0 : 0);
  const readyIds: string[] = Array.from(e.selectedAppointmentIds || []);
  // Phones: the view switch lives in Tools, and Walk-in / Book / Sell / Scan sit in a bar at the bottom, in thumb reach.
  const menuItems = phone && mode === 'desk' ? [...views.filter(([k]) => k !== shown).map(([k, l]) => ({ label: `Show as ${l}`, icon: k === 'day' ? 'list' : k === 'lanes' ? 'columns' : k === 'stations' ? 'users' : k === 'mix' ? 'grid' : 'clock', onSelect: () => pickView(k) })), ...toolItems] : toolItems;

  if (!mounted) return <DeskFrame accent={accent}><div className="p-8 text-[14px]" style={{ color: 'var(--muted)' }}>Opening the front desk…</div></DeskFrame>;

  return (
    <DeskFrame accent={accent}>
      <header className="space-y-3 px-4 pb-4 pt-4 md:px-8">
        {e.popup && <div role="status" className="flex flex-wrap items-center justify-between gap-x-3 rounded-2xl px-4 py-1.5 text-[14.5px]" style={{ background: 'var(--soft, #f5f5f7)' }}>
          <span>Selling at <span className="font-semibold">{e.popup.name}</span>. Each sale counts against what the table brought.</span>
          <button type="button" onClick={e.stopPopup} className="h-11 font-semibold underline underline-offset-4">Stop</button></div>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0"><p className="text-[22px] font-light tracking-tight sm:text-[26px]">Front desk <span className="tabular-nums" style={{ color: 'var(--muted)' }}>{format(now, 'h:mm a')}</span></p>
            <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{active.length} today{doneCount ? ` · ${doneCount} done` : ''} · ${Math.round(takings).toLocaleString()} taken{next ? ` · next: ${first(next.name)} at ${next.at ? format(next.at, 'h:mm a') : '—'}` : ''}{requests > 0 && <> · <a href="/appointments/requests" className="font-semibold underline underline-offset-2" style={{ color: 'var(--ink)' }}>{requests} request{requests === 1 ? '' : 's'} to answer</a></>}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            {places.length > 1 && <Menu label="Location" width={240} trigger={<><Icon name="home" size={16} />{loc ? (places.find((p: any) => p.id === loc)?.name || 'Location') : 'All locations'}</>}
              items={[{ label: 'All locations', icon: loc ? 'grid' : 'check', onSelect: () => pickLoc('') }, ...places.map((p: any) => ({ label: p.name || 'Location', icon: loc === p.id ? 'check' : 'home', onSelect: () => pickLoc(p.id) }))]} />}
            {mode === 'desk' && !phone && <Seg label="View" value={shown} onChange={pickView} options={views} />}
            {mode === 'desk' && readyIds.length > 0 && <Btn onClick={() => setCheckoutOpen(true)}><Icon name="card" size={16} />Checkout · {readyIds.length}</Btn>}
            <ThemeSwitch />
            <Menu label="More tools" width={290} items={menuItems} trigger={<><Icon name="grid" size={16} />{phone ? null : 'Tools'}{toolCount > 0 && <span className="rounded-full px-1.5 text-[11px] tabular-nums" style={{ background: 'color-mix(in srgb, var(--warn) 14%, transparent)', color: 'var(--warn)' }}>{toolCount}</span>}</>} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'counter' && <Btn quiet big className="!h-11 !px-4" onClick={() => setMode('desk')}><Icon name="back" size={18} /><span className="hidden sm:inline">Desk</span></Btn>}
          <label className="flex h-11 min-w-0 flex-[1_1_100%] items-center gap-2.5 rounded-full px-4 sm:flex-[1_1_0%]" style={{ background: 'var(--soft)', border: '1px solid var(--line)' }}>
            <Icon name="search" size={18} style={{ color: 'var(--muted)' }} />
            <input value={q} placeholder="Find a guest, or scan a code" aria-label="Find a guest, or scan a code" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none"
              onChange={(ev) => { setQ(ev.target.value); if (mode !== 'desk') setMode('desk'); if (shown !== 'day') setView('day'); setPane('line'); }}
              onKeyDown={(ev) => { if (ev.key === 'Escape') setQ('');
                if (ev.key === 'Enter' && q.trim()) { const hit = active.filter(matches); if (hit.length === 1) setSel(hit[0].key); else if (!hit.length) { e.handlePosScan?.(q.trim()); setQ(''); } } }} />
            {q && <button type="button" aria-label="Clear the search" onClick={() => setQ('')} style={{ color: 'var(--muted)' }}><Icon name="close" size={16} /></button>}
          </label>
          {!phone && <>
          <button type="button" aria-label="Scan kits, stations and bundles" title="Scan kits, stations and bundles" onClick={scanner.show} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full" style={{ background: 'var(--soft)', border: '1px solid var(--line)' }}><Icon name="scan" size={18} /></button>
          <Btn big className="!h-11 !px-4" onClick={() => setWalkInOpen(true)} label="Add a walk-in"><Icon name="plus" size={18} />Walk-in</Btn>
          <Btn big quiet className="!h-11 !px-4" onClick={() => e.setIsQuickBookOpen(true)} label="Book"><Icon name="calendar" size={18} />Book</Btn>
          <Btn big quiet className="!h-11 !px-4" onClick={() => setMode(mode === 'counter' ? 'desk' : 'counter')} label="Sell"><Icon name="bag" size={18} />Sell</Btn></>}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 md:px-8" style={{ paddingBottom: phone ? 'calc(env(safe-area-inset-bottom,0px) + 104px)' : 40 }}>
        {tabsOn && <div role="tablist" aria-label="Front desk" className="mb-4 flex gap-1 rounded-full p-1" style={{ background: 'var(--soft)' }}>
          {([['line', doorN ? `Line, ${doorN}` : 'Line'], ...(turnsTab ? [['turns', 'Turns']] : []), ['needs', needsTotal ? `Needs you, ${needsTotal}` : 'Needs you']] as ['line' | 'turns' | 'needs', string][]).map(([k, l]) => (
            <button key={k} role="tab" type="button" aria-selected={paneNow === k} onClick={() => setPane(k)} className="min-h-[44px] flex-1 whitespace-nowrap rounded-full px-3 text-[14px] font-semibold"
              style={paneNow === k ? { background: 'var(--ink)', color: 'var(--paper)' } : { color: 'var(--ink)' }}>{l}</button>))}
        </div>}
        {tabsOn && !nyPlaced && <div hidden><DeskNeedsYou openAttention={openAttention} onCount={setNeedsN} /></div>}
        {paneNow === 'turns' && <TurnsRail full tenantId={e.tenantId} isMgr={isMgr} team={railTeam} onTaking={(id, v) => setTaking({ id }, v)} kiosk={{ shown: kioskOn, taking: kioskTaking, onChange: setKioskTaking }}
          onFullSheet={openTurns} onOpenVisit={(id) => openVisit(id)} onState={setRailState} />}
        {paneNow !== 'turns' && <>
        {lineOn && mode === 'desk' && books && <div className="mb-4"><Seg label="Front desk" value={deskTab} onChange={setDeskTab} options={[['now', 'Now'], ['coming', btv.need.length ? `Coming up, ${btv.need.length}` : 'Coming up'], ['arrivals', arrivingN ? `Arrivals, ${arrivingN}` : 'Arrivals']]} /></div>}
        {lineOn && mode === 'desk' && books && deskTab === 'arrivals' ? <Arrivals tenantId={e.tenantId} tz={tz} onOpenVisit={(id: string) => openVisit(id)} mayMessage={mayTiming} opens={opensFirst(tenant, mayEdit)} onSaid={(said: string) => setSentNote(said)}
          onPlanLate={(id: string) => { const a = todaysAppts.find((x: any) => x.id === id); if (a) setLateFor({ key: `a:${id}`, kind: 'appt', appt: a } as Guest); }} />
        : lineOn && mode === 'desk' && books && deskTab === 'coming' ? <BeforeTheVisitList d={btv} /> : <>
        {needsOn && <WalkInMoments items={momentItems} now={now.getTime()} onCallAgain={callAgain} onTakeNext={takeNext} onLeft={markLeft} onOpen={(k) => setSel(k)} />}
        {needsOn && mayTiming && <RunningBehind tenantId={e.tenantId} margin={delayMargin} delays={delays} appts={todaysAppts} staff={e.staff || []} onOpenVisit={(id: string) => openVisit(id)} tenant={tenant} mayEdit={mayEdit} accent={accent} />}
        {lineOn && <HereNow rows={mode === 'desk' && shown === 'day' ? hereNow.filter((r) => r.kind === 'door') : hereNow} onOpenVisit={(id: string) => openVisit(id)} onOpenPickups={() => { setPickupScan(null); setPickupOpen(true); }}
          onDoorDone={(id: string) => updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId, 'frontDoor', id), { status: 'handled', handledAt: new Date().toISOString(), handledBy: (e as any).currentUserName || (e as any).currentStaffName || 'Front desk' })}
          onNudge={async (id: string) => { const r = await arrivalCall({ tenantId: e.tenantId, appointmentId: id, action: 'again' }); return r.ok ? null : r.error || 'That didn’t go through. Try again.'; }} />}
        {mode === 'desk' && <div hidden={!needsOn}><DeskNeedsYou openAttention={openAttention} onCount={setNeedsN} /></div>}
        {mode === 'desk' && needsOn && <HeldToday rows={heldRows} tenant={tenant} now={now.getTime()} tz={tz} onOpen={(id) => openVisit(id)} letGo={letGoRows} onBookAgain={bookAgain} />}
        {paneNow === 'needs' && needsTotal === 0 && <p className="rounded-2xl px-4 py-5 text-[14px]" style={{ background: 'var(--soft)', color: 'var(--muted)' }}>Nothing is waiting on you.</p>}
        {lineOn && mode === 'desk' && (shown !== 'day' || railOn) && <section aria-label="Today" className="mb-4">
          <button type="button" onClick={toggleToday} aria-expanded={todayOpen} className="mb-2 text-[13px] font-semibold" style={{ color: 'var(--muted)' }}><span className="inline-flex items-center gap-1">Today<Icon name="chevron" size={14} className={`transition-transform ${todayOpen ? '-rotate-90' : 'rotate-90'}`} /></span></button>
          {todayOpen && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">{([
            ['Taken today', `$${Math.round(takings).toLocaleString()}`],
            ['Guests', `${doneCount} of ${guests.length} done`],
            ['Average wait', today.avgWait === null ? '—' : `${Math.round(today.avgWait)} minutes`],
            ['Average ticket', today.avgTicket === null ? '—' : `$${Math.round(today.avgTicket)}`],
            ['Walk-ins served', today.walkinsServed === null ? '—' : `${today.walkinsServed}%`],
          ] as [string, string][]).map(([l, v]) => <div key={l} className="rounded-2xl px-4 py-3" style={{ border: '1px solid var(--line)' }}><p className="text-[12px]" style={{ color: 'var(--muted)' }}>{l}</p><p className="text-[20px] font-light tracking-tight">{v}</p></div>)}</div>}
        </section>}
        {needsOn && mode === 'desk' && (outages.length > 0 || disruptions.length > 0) && <section aria-label="Disruptions" className="mb-4 space-y-2 rounded-3xl p-4" style={{ background: 'color-mix(in srgb, var(--warn) 9%, var(--card))' }}>
          <p className="text-[14px] font-semibold" style={{ color: 'var(--warn)' }}>Heads up today</p>
          {disruptions.map((d: any) => <p key={d.id} className="text-[14px]"><b>{String(d.type || 'Disruption').replace(/_/g, ' ')}</b>{d.title || d.reason ? ` — ${d.title || d.reason}` : ''}{d.endDate ? ` · until ${String(d.endDate).slice(0, 10)}` : ''}</p>)}
          {outages.map((o) => <p key={o.rid} className="text-[14px]"><b>{o.name}</b> — {o.why}{o.affected ? <> · <span style={{ color: 'var(--warn)', fontWeight: 600 }}>{o.affected} booking{o.affected === 1 ? '' : 's'} today use it</span></> : ' · nothing booked on it today'}</p>)}
          {maintOn && <a href="/maintenance" className="inline-block text-[13px] underline underline-offset-2">Open maintenance</a>}
        </section>}
        {lineOn && mode === 'desk' && !railOn && !turnsTab && teamStrip}
        {!lineOn ? null : mode === 'counter' ? <Counter e={e} onFollowUp={(v: any) => setFollowFor(v)} /> : <LayoutGroup>
          {shown === 'day' && dayView}
          {shown === 'timeline' && timeline}
          {shown === 'lanes' && lanes}
          {shown === 'stations' && stations}
          {shown === 'mix' && <div className="space-y-6">{stations}<div><p className="mb-2 text-[14px] font-semibold">The day</p>{timeline}</div></div>}
        </LayoutGroup>}
        {lineOn && mode === 'desk' && (shown !== 'day' || !wide || railOn) && alsoToday(false)}
        </>}
        </>}
      </main>
      {railOn && <TurnsRail tenantId={e.tenantId} isMgr={isMgr} team={railTeam}
        onTaking={(id, v) => setTaking({ id }, v)} kiosk={{ shown: kioskOn, taking: kioskTaking, onChange: setKioskTaking }}
        onFullSheet={openTurns} onOpenVisit={(id) => openVisit(id)} onState={setRailState} />}
      </div>
      {phone && <nav aria-label="Front desk actions" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 gap-1.5 px-3 pt-2"
        style={{ background: 'color-mix(in srgb, var(--paper) 90%, transparent)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)', borderTop: '1px solid var(--line)', paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 8px)' }}>
        {([['Walk-in', 'plus', () => setWalkInOpen(true), true], ['Book', 'calendar', () => e.setIsQuickBookOpen(true), false], [mode === 'counter' ? 'Desk' : 'Sell', mode === 'counter' ? 'back' : 'bag', () => setMode(mode === 'counter' ? 'desk' : 'counter'), false], ['Scan', 'scan', scanner.show, false]] as [string, string, () => void, boolean][]).map(([l, ic, run, primary]) => (
          <button key={l} type="button" onClick={run} className="flex h-14 flex-col items-center justify-center gap-1 rounded-2xl text-[11.5px] font-semibold transition active:scale-[.96]"
            style={primary ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { color: 'var(--ink)' }}><Icon name={ic} size={20} />{l}</button>))}
      </nav>}
      <TurnsOverlay open={turnsOpen} onClose={() => setTurnsOpen(false)} />
      <Drawer accent={accent} open={(!wide || railOn) && mode === 'desk' && shown === 'day' && !!selectedGuest} inset={railOn ? RAIL_W : 0} onClose={() => setSel(null)} title="Ticket">{selectedGuest && ticket(selectedGuest)}</Drawer>
      <DeskDelay e={e} appt={lateFor?.appt || null} accent={accent} onClose={() => setLateFor(null)} onReschedule={(a) => setMoveAppt(a)} />
      <DeskReschedule e={e} appt={moveAppt} accent={accent} onClose={() => setMoveAppt(null)} />
      <DeskFollowUp e={e} visit={followFor} accent={accent} onClose={() => setFollowFor(null)} />
      <DeskPayGate e={e} appt={payFor} accent={accent} onClose={() => setPayFor(null)} />
      <Drawer accent={accent} open={!!tabMissed} onClose={() => setTabMissed(null)} title="This check isn’t ready">
        {tabMissed && <div className="space-y-3 text-[15px]"><p>{tabMissed.length === 1 ? 'One line on the table’s tab' : `${tabMissed.length} lines on the table’s tab`} couldn’t be rung up here: {tabMissed.slice(0, 6).join(', ')}{tabMissed.length > 6 ? ` and ${tabMissed.length - 6} more` : ''}.</p>
          <p style={{ color: 'var(--muted)' }}>So the check isn’t opened short. Void {tabMissed.length === 1 ? 'it' : 'them'} on the table’s tab, or check {tabMissed.length === 1 ? 'the item' : 'the items'} in Inventory, then check out the table again.</p>
          <button type="button" onClick={() => setTabMissed(null)} className="min-h-[44px] w-full rounded-full text-[15px] font-semibold" style={{ background: 'var(--soft)' }}>OK</button></div>}
      </Drawer>
      <Drawer accent={accent} open={!!sendFor} onClose={() => setSendFor(null)} title="Their message">
        {sendFor && e.tenantId && <SendFirst tenantId={e.tenantId} walkInId={sendFor.walkInId} staffId={sendFor.staffId} onDone={(said) => { setSendFor(null); setSentNote(said || ''); }} />}
      </Drawer>
      {outsideFor && e.tenantId && <QuickMessageFirst tenantId={e.tenantId} appointmentId={outsideFor.id} clientName={outsideFor.name} kind="wait_outside"
        opens={opensFirst(tenant, mayEdit)} onClose={() => setOutsideFor(null)} onSaid={(_ok, said) => setSentNote(said)} />}
      {sentNote && <div role="status" className="fixed bottom-6 left-1/2 z-50 flex min-h-[48px] -translate-x-1/2 items-center gap-3 rounded-full px-5 text-[14.5px]" style={{ background: 'var(--ink)', color: 'var(--card)' }}>
        {sentNote}<button type="button" onClick={() => setSentNote('')} className="min-h-[44px] px-2 font-semibold">Close</button></div>}
      <Drawer accent={accent} open={!!overFor} onClose={() => setOverFor(null)} title="Running over">
        {overFor && (() => { const ov = serviceOverrun(overFor.appt, minsOf(overFor), now); return <OverrunPanel tenant={e.selectedTenant} tenantId={e.tenantId} role={e.role} inService={overFor.appt} today={todaysAppts} overMin={ov?.overMin || 0} plannedEnd={ov?.plannedEnd || null} providerName={staffName(overFor.appt.staffId || null)} />; })()}
      </Drawer>
      <TodaysSales open={salesOpen} onClose={() => setSalesOpen(false)} tenantId={e.tenantId} tenant={e.selectedTenant} transactions={e.transactions || []} staff={e.staff || []} role={(e as any).role || null} />
      <LogCallSheet open={logCallOpen} onClose={() => setLogCallOpen(false)} tenantId={e.tenantId} tenant={e.selectedTenant} clients={e.clients || []} staff={e.staff || []} appointments={e.appointmentsFromInventory || []} uid={e.currentUser?.uid || null} />
      <Drawer accent={accent} open={!!e.variantChoice} onClose={() => e.setVariantChoice?.(null)} title={e.variantChoice?.clash ? 'Which product is it?' : `Which ${e.variantChoice?.parent?.name || 'one'}?`}>
        {e.variantChoice?.clash && <p className="mb-3 text-[14px]" style={{ color: 'var(--muted)' }}>This code is on more than one product. Choose which keeps it in Inventory, Codes and listings.</p>}
        <div className="grid grid-cols-2 gap-2">{(e.variantChoice?.variants || []).map((v: any) => <button key={v.id} type="button" onClick={() => { e.addProductChecked?.(v); e.setVariantChoice?.(null); }} className="rounded-2xl p-4 text-left" style={{ background: 'var(--card)', border: '1px solid var(--line)' }}>
          <span className="block text-[15px] font-semibold">{(!e.variantChoice?.clash && choiceFor(e.variantChoice?.parent, String(v.id))?.choice.label) || v.name}</span><span className="block text-[14px] tabular-nums">{deskPrice(v, deskListings) > 0 ? `$${deskPrice(v, deskListings).toFixed(2)}` : 'No price yet'}</span>
          <span className="block text-[12px]" style={{ color: 'var(--muted)' }}>{Math.max(0, (Number(v.totalStock) || 0) - (Number(v.stockReserved) || 0))} on the shelf</span></button>)}</div>
      </Drawer>
      <Drawer accent={accent} open={!!e.packChoice} onClose={() => e.setPackChoice?.(null)} title={e.packChoice ? `${e.packChoice.packKind === 'pallet' ? 'A pallet' : 'A case'} of ${e.packChoice.pack}` : ''}>
        {e.packChoice && <div className="space-y-3">
          <p className="text-[15px]"><b>{e.packChoice.item?.name}</b>. That’s the {e.packChoice.packKind === 'pallet' ? 'pallet’s' : 'case’s'} own code, so it counts as {e.packChoice.pack}.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => { const c = e.packChoice; e.setPackChoice?.(null); if (c) e.addProductChecked?.(c.item, c.pack); }} className="h-12 flex-1 rounded-full text-[15px] font-semibold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>Add {e.packChoice.pack}</button>
            <button type="button" onClick={() => { const c = e.packChoice; e.setPackChoice?.(null); if (c) e.addProductChecked?.(c.item, 1); }} className="h-12 flex-1 rounded-full text-[15px] font-semibold" style={{ background: 'var(--soft)' }}>Just one</button>
          </div></div>}
      </Drawer>
      <Drawer accent={accent} open={pickupOpen} onClose={() => setPickupOpen(false)} title="Order pickup"><OrderPickup firestore={e.firestore} tenantId={e.tenantId} actor={{ id: getAuth().currentUser?.uid || 'desk', name: getAuth().currentUser?.displayName || 'Front desk' }} scanned={pickupScan}
        screen={clientScreen.connected ? { connected: true, name: clientScreen.name, ask: clientScreen.ask, response: clientScreen.response } : null} /></Drawer>
      <Drawer accent={accent} open={tuitionOpen} onClose={() => setTuitionOpen(false)} title="Tuition"><CollectTuition tenantId={e.tenantId} onTake={(x) => { e.setSelectedClientId?.(x.clientId); e.addTuitionToCart?.({ planId: x.planId, name: x.name, program: x.program, amount: x.amount }); setTuitionOpen(false); setMode('desk'); setCheckoutOpen(true); }} /></Drawer>
      <Drawer accent={accent} open={stationsOpen} onClose={() => setStationsOpen(false)} title="Stations"><Stations firestore={e.firestore} tenantId={e.tenantId} resources={allResources || []} appts={todaysAppts} services={e.services || []} staff={e.staff || []} protocols={protocols || []} onAsk={(ctx: any) => { setStationsOpen(false); setAskFor(ctx); }} /></Drawer>
      <Drawer accent={accent} open={kitsOpen} onClose={() => setKitsOpen(false)} title="Kits & linens"><div className="space-y-8"><Kits firestore={e.firestore} tenantId={e.tenantId} kits={kits || []} services={e.services || []} manager={isMgr} appts={todaysAppts} inventory={allInventory || []} staff={e.staff || []} resources={allResources || []} /><section><p className="mb-2 text-[15px] font-semibold">Sterilization records</p><Sterilisation tenantId={e.tenantId} tenant={e.selectedTenant} kits={(kits || []) as any} manager={isMgr} /></section><section><p className="mb-2 text-[15px] font-semibold">Disinfection guide</p><Disinfection tenantId={e.tenantId} tenant={e.selectedTenant} manager={isMgr} /></section><section><p className="mb-2 text-[15px] font-semibold">Linens & laundry</p><Linens tenantId={e.tenantId} services={e.services || []} appts={todaysAppts} inventory={allInventory || []} manager={isMgr} staff={e.staff || []} /></section></div></Drawer>
      <ScanSheet open={scanner.open} onClose={scanner.hide} pending={scanner.pending} tenantId={e.tenantId} tenant={e.selectedTenant || tenant} appts={todaysAppts} services={e.services || []} staff={e.staff || []} manager={isMgr} inventory={e.inventory || []} />
      <Drawer accent={accent} open={hkOpen} onClose={() => setHkOpen(false)} title="Housekeeping"><Housekeeping tenantId={e.tenantId} tenant={e.selectedTenant} appts={todaysAppts} services={e.services || []} staff={e.staff || []} manager={isMgr} allAppts={e.appointmentsFromInventory || []} onGo={(w) => { setHkOpen(false); if (w === 'stations') setStationsOpen(true); else if (w === 'assist') setAssistOpen(true); else setKitsOpen(true); }} /></Drawer>
      <Drawer accent={accent} open={assistOpen} onClose={() => setAssistOpen(false)} title="Assist"><div className="space-y-5">{readyToRun.length > 0 && <ReadyToRun tenantId={e.tenantId} list={readyToRun} />}<AssistQueue firestore={e.firestore} tenantId={e.tenantId} user={getAuth().currentUser} loungeByDesk={loungeByDesk} /></div></Drawer>
      <Drawer accent={accent} open={!!askFor} onClose={() => setAskFor(null)} title="Ask for help">{askFor && <AskForHelp tenantId={e.tenantId} context={askFor} onDone={() => setAskFor(null)} />}</Drawer>
      <Drawer accent={accent} open={payOpen} onClose={() => setPayOpen(false)} title="Take a payment">{payOpen && <TakePayment e={e} preselect={takeFor} onDone={() => { setPayOpen(false); setTakeFor(null); }} />}</Drawer>
      <Drawer accent={accent} open={rentOpen} onClose={() => setRentOpen(false)} title="Collect rent"><CollectRent tenantId={e.tenantId} onTake={(x) => { e.setSelectedClientId?.(x.clientId); e.addRentToCart?.({ renterId: x.renterId, name: x.name, amount: x.amount }); setRentOpen(false); setMode('desk'); setCheckoutOpen(true); }} /></Drawer>
      <Drawer accent={accent} open={walkInOpen} onClose={() => setWalkInOpen(false)} title="Add a walk-in"><AddWalkIn tenantId={e.tenantId} tenant={tenant} services={e.services || []} staff={staffList} locationId={loc || null} onDone={() => setWalkInOpen(false)} /></Drawer>
      <Drawer accent={accent} open={screenOpen} onClose={() => setScreenOpen(false)} title="Client screen"><ClientScreenPanel tenantId={e.tenantId} /></Drawer>
      <Drawer accent={accent} open={attnOpen} onClose={() => { setAttnOpen(false); setFocusCase(null); }} title="Needs attention">
        {attnOpen && leftOpen.length > 0 && <section aria-label="Left open from earlier days" className="mb-5 space-y-2"><p className="text-[16px] font-bold">Left open from earlier days, {leftOpen.length}</p><LeftOpen firestore={e.firestore} tenantId={e.tenantId} items={leftOpen} staff={e.staff || []} who={e.currentUser?.displayName || 'Front desk'} /></section>}
        {attnOpen && <OpsBoard mayTiming={mayTiming} appts={todaysAppts} staff={(e.staff || []).filter((s: any) => s.isActive !== false)} tenant={e.selectedTenant} tenantId={e.tenantId} role={e.role} uid={e.currentUser?.uid} focusId={focusCase} />}
      </Drawer>
      <DeskCancel e={e} accent={accent} onReschedule={(a: any) => setMoveAppt(a)} onOfferSlot={() => { setMoreTab('waitlist'); setMoreOpen(true); }} />
      <Drawer accent={accent} open={!!about} onClose={() => setAbout(null)} title="About this entry">
        {about && (() => { const r = about.appt || about.walkIn || {}; const created = toDate(r.createdAt || r.checkInTime); const paid = r.depositStatus === 'paid' || Number(r.amountPaid) > 0;
          const rows: [string, string][] = [['What it is', about.kind === 'appt' ? 'A booking' : 'A walk-in'], ['Name on it', r.clientName || r.customerName || '— none —'], ['Service', about.service], ['With', about.staffName || '— anyone —'],
            ['Status', `${r.status || '—'}${r.checkInStatus ? ` · check-in: ${r.checkInStatus}` : ''}`], ['Came from', r.source || r.createdVia || (about.kind === 'walkin' ? 'kiosk / front desk' : '—')], ['Created', created ? format(created, 'MMM d, h:mm a') : '—'], ['Reference', r.id || '—']];
          const remove = async () => {
            if (!window.confirm(`Remove ${r.clientName || r.customerName || 'this entry'} from today? It will be marked ${about.kind === 'appt' ? 'cancelled (removed at the desk)' : 'removed'} and recorded in the activity log.`)) return;
            const nowIso = new Date().toISOString();
            if (about.kind === 'appt') updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId, 'appointments', r.id), { status: 'cancelled', cancellationReason: 'removed_at_desk', cancelledAt: nowIso });
            else { updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId, 'walkIns', r.id), { status: 'removed', removedAt: nowIso });
              const mv = (e.appointmentsFromInventory || []).find((a: any) => a.id === `apt-walkin-${r.id}`);   // THE VISIT (T3): leaving the queue cancels it
              if (mv) updateDocumentNonBlocking(doc(e.firestore, 'tenants', e.tenantId, 'appointments', mv.id), { status: 'cancelled', stage: 'cancelled', cancelledAt: nowIso, cancelReason: 'Left the queue', timeline: [...(Array.isArray(mv.timeline) ? mv.timeline : []), { at: nowIso, kind: 'stage', stage: 'cancelled', text: 'Left the queue — removed at the desk', by: 'Desk', via: 'walk-in' }].slice(-60) }); }
            await logAuditClient(e.firestore, e.tenantId, { action: about.kind === 'appt' ? 'appointment.removed_at_desk' : 'walkin.removed', targetType: about.kind === 'appt' ? 'appointment' : 'walkIn', targetId: r.id, summary: `Removed ${r.clientName || r.customerName || 'an unnamed entry'} from today at the front desk`, actor: { type: 'user', id: e.currentUser?.uid || null, name: e.currentUser?.displayName || 'Front desk', role: e.role || 'staff', via: 'front desk' } } as any);
            setAbout(null);
          };
          return <div className="space-y-4">
            <dl className="grid grid-cols-[7.5rem_1fr] gap-y-2 text-[14px]">{rows.flatMap(([k, v]) => [<dt key={`k-${k}`} style={{ color: 'var(--muted)' }}>{k}</dt>, <dd key={`v-${k}`} className="break-all">{v}</dd>])}</dl>
            {paid ? <p className="rounded-2xl p-3 text-[13px]" style={{ background: 'var(--soft)' }}>Money has been paid on this entry, so it can’t be removed here — use <b>Cancel or no-show</b> so any refund or credit is handled.</p>
              : <div className="space-y-2"><Btn onClick={remove}>Remove from today</Btn><p className="text-[12px]" style={{ color: 'var(--muted)' }}>For test entries, duplicates and anything that shouldn’t be on the desk. Nothing is deleted — it’s marked removed and noted in the activity log.</p></div>}
          </div>; })()}
      </Drawer>
      <Drawer accent={accent} wide open={moreOpen} onClose={() => setMoreOpen(false)} title="More">
        {moreTabs.length > 1 && <div className="mb-4"><Seg label="More" value={(moreTabs.some(([k]) => k === moreTab) ? moreTab : moreTabs[0][0]) as any} onChange={(v) => setMoreTab(v as any)} options={moreTabs.map(([k, l]) => [k, l]) as any} /></div>}
        {(moreTabs.find(([k]) => k === moreTab) || moreTabs[0])?.[2]}
      </Drawer>
      <Drawer accent={accent} wide open={checkoutOpen} onClose={() => setCheckoutOpen(false)} title="Checkout">
        {(() => { const ids: string[] = Array.from(e.selectedAppointmentIds || []); const v = ids.length === 1 ? (e.appointmentsFromInventory || []).find((a: any) => a.id === ids[0]) : null;
          return v ? <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl p-3" style={{ background: 'var(--card)' }}><span className="text-[14px]">Before they go — <b>book their next visit?</b></span><Btn quiet onClick={() => setFollowFor(v)}>Book next visit</Btn></div> : null; })()}
        <CheckoutHub {...e.checkoutHubProps} onDone={() => setCheckoutOpen(false)} /></Drawer>

    </DeskFrame>
  );
}
