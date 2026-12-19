'use client';

// src/app/walk-in/[tenantId]/page.tsx
//
// v14 — WALK-IN KIOSK. Everything a guest standing at the counter needs, in the
// order a person actually needs it.
//
// v13 could do one thing: put a name in the line. It could not print a ticket,
// could not recognise a returning guest, could not let anyone ask for their
// provider by name, and collected consent nowhere — so a guest who needed a
// waiver was assigned a chair first and asked to sign afterwards, which is the
// wrong way round. It also had no way to show a guest their own waiting page.
//
// v14, in the order the screens appear:
//
//   1. NUMBER FIRST. The very first thing asked is the mobile number, because
//      it is the one field that can answer every other question. POST
//      action:'lookup' comes back with their first name, their usual service,
//      the provider they had last time, and — importantly — whether they are
//      ALREADY standing in this line, which is a far better answer than letting
//      them join twice.
//
//   2. "WELCOME BACK, ANN." One tap on "Gel manicure with Maya, same as last
//      time?" carries the service AND the provider forward. If Maya is free the
//      provider screen is skipped entirely: that is the one-tap rebook.
//
//   3. ASK FOR YOUR PROVIDER. Every provider who can do this service, each with
//      their own honest wait. Pick someone who is mid-service and the choice is
//      made explicit on screen, never guessed at:
//         "Wait for Maya — about 40 minutes"  vs  "Next available — about 10"
//      Asking for someone by name does not cost that provider their turn in the
//      rotation; the route handles that, this screen just offers the choice.
//
//   4. CONSENT BEFORE THE CHAIR. Required forms are signed HERE, at the kiosk,
//      before a spot is granted. A guest who cannot finish a waiver no longer
//      holds a chair while they work it out. The forms are rendered with the
//      same FormFieldRenderer the check-in portal uses, so the wording is
//      whatever the studio actually wrote. A service needing a patch test gets
//      its own screen — told plainly, never a countdown, never a dead end.
//
//   5. A REAL TICKET. Joining mints a checkInToken and a short code, so the
//      guest now has exactly what a booked client has: a printable ticket with
//      a scannable code, and a QR that opens their own live waiting page where
//      they can order from the lounge and see what else the studio offers. The
//      QR is drawn on screen too, so a guest can scan it with their phone even
//      if the printer is out of paper.
//
// Waits are always softened — "about 25 minutes", rounded, never a countdown.
// A clock that ticks down in a lobby only ever creates a conversation at the
// desk about why it lied.
//
// Unchanged from v13 because it worked: the kiosk is OFF until the owner turns
// it on (tenants/{id}.walkInKiosk.enabled), the owner controls it from a bar on
// this page, kiosk mode hides that bar on this device and five taps on the
// studio name brings it back, giant touch targets everywhere, and the screen
// resets itself between guests.

import { loadPublicBusiness } from '@/lib/public-business-client';
import { guestLogo } from '@/lib/brand';
import { useToast } from '@/hooks/use-toast';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useParams } from 'next/navigation';
import { getApp } from 'firebase/app';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, getDoc, getDocs, updateDoc, collection } from 'firebase/firestore';
import { cn } from '@/lib/utils';
import { FormFieldRenderer } from '@/components/consents/FormFieldRenderer';
import { printAppointmentTicket } from '@/lib/appointment-ticket';
import { qrSvg, parseScan } from '@/lib/scan-codes';
import { QRScanner } from '@/components/pos/QRScanner';
import {
  Sparkles, ArrowRight, ArrowLeft, Loader, CheckCircle2,
  Phone, User, Clock, Scissors, RotateCcw, Frown, BellRing,
  Users, Power, Lock, Moon, Star, Printer, ShieldCheck, PenLine,
  AlertTriangle, UserCheck, Check, Ticket, Hourglass, ChevronRight, Coffee,
  Mail,
} from 'lucide-react';
import { pageAccent } from '@/lib/studio-page';
import { addOnsFor, isAddOn, seatMinutes, seatPrice } from '@/lib/walkin-party';
import { CounterForms, counterCall, type CounterData } from '@/components/visit/CounterForms';
import { COUNTER_POLL_MS } from '@/lib/counter-forms';

type Step =
  | 'students'
  | 'eventPick'
  | 'welcome'
  | 'phone'
  | 'looking'
  | 'recognize'
  // Left the line earlier today (WK-06): "Welcome back", rejoin in one tap.
  | 'rejoin'
  | 'service'
  | 'options'
  | 'provider'
  | 'details'
  // Who else walked in with them. Only reached when the party stepper says more
  // than one, so a solo guest never sees it.
  | 'party'
  | 'consent'
  | 'patch'
  | 'placing'
  | 'success'
  | 'full'
  // The three screens that make one kiosk serve every reason someone walks in.
  // 'checkin' is a guest who already holds a booking today; 'booth' is a day or
  // hourly renter; 'announced' confirms either one landed.
  | 'checkin'
  | 'booth'
  | 'announced'
  // The front door (K1): 'door' collects what a pickup / renter visit / tour / help needs, 'doorDone' confirms it,
  // 'noBooking' is someone who said they have an appointment but no booking was found for their number today.
  | 'door'
  | 'doorDone'
  | 'noBooking'
  // 'trouble' exists because 'full' was doing two jobs: "nobody is free right
  // now" AND "something broke". Every failure path routed to 'full', so a
  // network hiccup told the guest the studio was full and offered them the
  // notify-me list. Those are different sentences and only one of them is true.
  | 'trouble'
  | 'choosepath';

// The "nobody is free" screen is not a dead end. The guest has already typed
// their name and number seconds earlier, so joining the waitlist is one tap
// with nothing to re-enter.
type WaitState = 'idle' | 'joining' | 'joined' | 'failed';

// One person in the party who is NOT holding the tablet. Contact is a single
// field on purpose: three inputs times five guests is a form nobody finishes
// standing up, and one line split on "does this look like an address" gets the
// same two fields onto the row. Both are optional — a first name is enough to
// print them a ticket and put them on the board.
type PartyGuest = { name: string; contact: string; serviceId?: string; addOnIds?: string[]; preferredStaffId?: string };   // serviceId: their own service (empty = the same as the person checking in); their own add-ons and who they'd like (empty = anyone)

type Floor = {
  enabled: boolean;
  open: boolean;
  acceptingCount: number;
  queueLength: number;
  estWaitMin: number;
};

type ProviderOption = {
  id: string;
  name: string;
  firstName: string;
  avatarUrl: string;
  title: string;
  readyNow: boolean;
  estWaitMin: number;
};

const IDLE_RESET_MS = 90 * 1000;
// The consent screen is the one place a guest is genuinely reading, and reading
// is not typing — an idle timer that cannot tell the difference would wipe a
// half-signed waiver out from under them.
const CONSENT_IDLE_RESET_MS = 6 * 60 * 1000;
const SUCCESS_RESET_MS = 40 * 1000;
const FLOOR_POLL_MS = 30 * 1000;
const GROUP_CHOICES = [1, 2, 3, 4, 5, 6];

const lockKey = (tenantId: string) => `cf-walkin-kiosk-mode-${tenantId}`;

// THE LOOK (board WK-02): the app's own look. White with the app's ink, gray and lines (true black in dark mode),
// pill buttons, fine lines, larger targets, no shadows on buttons. The page's classes read these colors, so every
// screen follows, and the QR codes stay on white so they always scan.
const WK_CSS = String.raw`
.wk{--wk-paper:#fff;--wk-card:#fff;--wk-ink:#16171a;--wk-muted:#64676c;--wk-soft:#f3f3f5;--wk-line:#e6e6e8;--wk-field:#8a8d93;--wk-good:#1f7a4d;--wk-good-soft:#e9f3ed;--wk-warn:#b45309;--wk-warn-soft:#fdf3e7;background:var(--wk-paper);color:var(--wk-ink)}
@media (prefers-color-scheme:dark){.wk{--wk-paper:#000;--wk-card:#0f0f11;--wk-ink:#f5f5f7;--wk-muted:#a1a1aa;--wk-soft:#1c1c1f;--wk-line:#2a2a2e;--wk-field:#6b6e75;--wk-good:#7fd1a5;--wk-good-soft:rgba(127,209,165,.14);--wk-warn:#f5c08a;--wk-warn-soft:rgba(180,83,9,.22);color-scheme:dark;
  --background:0 0% 0%;--foreground:240 8% 96%;--card:240 8% 5%;--card-foreground:240 8% 96%;--popover:240 7% 8%;--popover-foreground:240 8% 96%;--secondary:240 6% 10%;--secondary-foreground:240 8% 96%;
  --muted:240 6% 10%;--muted-foreground:228 4% 62%;--accent:240 6% 10%;--accent-foreground:240 8% 96%;--border:240 6% 22%;--input:240 4% 44%;--primary:240 8% 96%;--primary-foreground:0 0% 0%;--ring:240 8% 96%}}
.wk .bg-white{background-color:var(--wk-card)}
.wk :is(.bg-slate-50,.bg-slate-100,.bg-rose-50,.bg-rose-100,.bg-indigo-50){background-color:var(--wk-soft)}
.wk :is(.text-slate-900,.text-slate-800,.text-slate-700){color:var(--wk-ink)}
.wk :is(.text-slate-600,.text-slate-500,.text-slate-400,.text-slate-300){color:var(--wk-muted)}
.wk :is(.text-rose-500,.text-rose-400,.text-indigo-500){color:var(--wk-ink)}
.wk .bg-slate-900{background-color:var(--wk-ink);color:var(--wk-paper)}
.wk .bg-slate-900 :is(.text-slate-300,.text-slate-400,.text-white\/80,.text-white\/70){color:color-mix(in srgb,var(--wk-paper) 72%,transparent)}
.wk .bg-slate-900 .bg-white\/10{background-color:color-mix(in srgb,var(--wk-paper) 14%,transparent)}
.wk :is(.border-slate-100,.border-slate-200,.border-slate-300,.border-rose-200,.border-dashed){border-color:var(--wk-line)}
.wk :is(.border-slate-400,.border-rose-300,.cf-paper){border-color:var(--wk-field)}
.wk .border-slate-900{border-color:var(--wk-ink)}
.wk .border-2{border-width:1px}
.wk :is(.bg-emerald-50,.bg-emerald-100,.bg-emerald-50\/60){background-color:var(--wk-good-soft)}
.wk :is(.text-emerald-500,.text-emerald-600,.text-emerald-700,.text-emerald-700\/80,.text-emerald-800){color:var(--wk-good)}
.wk :is(.border-emerald-100,.border-emerald-200,.border-emerald-300){border-color:color-mix(in srgb,var(--wk-good) 30%,transparent)}
.wk :is(.bg-amber-50,.bg-amber-50\/60,.bg-amber-50\/70){background-color:var(--wk-warn-soft)}
.wk :is(.text-amber-500,.text-amber-600,.text-amber-700,.text-amber-900,.text-rose-600,.text-red-600){color:var(--wk-warn)}
.wk :is(.border-amber-100,.border-amber-200){border-color:color-mix(in srgb,var(--wk-warn) 30%,transparent)}
.wk :is(input,select,textarea):not(.wk-raw *){background-color:var(--wk-card);color:var(--wk-ink);border-color:var(--wk-field)}
.wk :is(input,select,textarea):not(.wk-raw *):focus{border-color:var(--wk-ink);outline:none}
.wk :is(input,textarea):not(.wk-raw *)::placeholder{color:var(--wk-muted);opacity:.8}
.wk :is(button,a){box-shadow:none}
.wk :is(button,a):is(.h-16,.h-14,.h-12,.min-h-\[64px\],.min-h-\[56px\]):is(.bg-slate-900,.border-2,.border){border-radius:999px}
.wk :is(button,a):not(.wk-raw *):focus-visible{outline:3px solid var(--wk-ink);outline-offset:2px}
.wk :is(input,select,textarea):not(.wk-raw *):focus-visible{outline:none;box-shadow:0 0 0 1px var(--wk-ink)}
.wk .wk-owner{background-color:#16171a;color:#fff}
.wk .wk-owner :is(.text-slate-300,.text-slate-400){color:#b4b6bc}
.wk .wk-owner .text-rose-300{color:#fbc68a}
.wk .wk-owner :is(button,a):focus-visible{outline-color:#fff}
.wk .wk-owner .bg-white{background-color:#fff}.wk .wk-owner .text-slate-900{color:#16171a}
.wk .wk-raw{--background:0 0% 100%;--foreground:225 8% 9%;--card:0 0% 100%;--card-foreground:225 8% 9%}
@media (prefers-color-scheme:dark){.wk :is(.bg-primary,.bg-primary\/90,.bg-primary\/80).text-white{color:hsl(var(--primary-foreground))}}
.wk .wk-qr{background:#fff;color:#16171a;border-radius:16px}
.wk .wk-qr :is(.text-slate-400,.text-slate-500){color:#64676c}
.wk-step{height:4px;border-radius:999px;background:var(--wk-line);transition:background .3s}
.wk-step[data-on=true]{background:var(--wk-ink)}
@media (prefers-reduced-motion:reduce){.wk-step{transition:none}.wk .active\:scale-95:active,.wk .active\:scale-\[0\.99\]:active{transform:none}}
`;

/** How far along a guest is, for the steps across the top (0: not in the flow, so none show). */
const stageOf = (step: string): number =>
  ['phone', 'looking', 'recognize', 'rejoin', 'noBooking', 'choosepath', 'eventPick'].includes(step) ? 1
    : ['service', 'options', 'provider', 'checkin', 'booth'].includes(step) ? 2
      : ['details', 'party'].includes(step) ? 3
        : ['consent', 'patch', 'placing', 'full'].includes(step) ? 4
          : ['success', 'announced'].includes(step) ? 5 : 0;

const fmtPrice = (p: any) => {
  const n = Number(p);
  return Number.isFinite(n) && n > 0 ? `$${n.toFixed(0)}` : '';
};

const firstNameOf = (v: any) => String(v || '').trim().split(/\s+/)[0] || '';

/** A guest's add-ons to choose from (lib/walkin-party addOnsFor), each with its price and time, tapped on or off. */
function AddOnChips({ list, picked, onFlip, label }: { list: any[]; picked: string[]; onFlip: (id: string) => void; label: string }) {
  if (!list.length) return null;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {list.map((a: any) => { const on = picked.includes(String(a.id)); const extra = [fmtPrice(a.price) ? `+${fmtPrice(a.price)}` : '', Number(a.duration) > 0 ? `+${Number(a.duration)} minutes` : ''].filter(Boolean).join(', ');
        return (
          <button key={a.id} type="button" aria-pressed={on} onClick={() => onFlip(String(a.id))}
            className={cn('min-h-[52px] rounded-2xl border-2 px-4 py-2 text-left text-base font-medium transition-all active:scale-95', on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700')}>
            <span className="block">{a.name}</span>{extra && <span className={cn('block text-sm', on ? 'text-white/80' : 'text-slate-500')}>{extra}</span>}
          </button>
        ); })}
    </div>
  );
}

const digitsOf = (v: any) => String(v || '').replace(/\D/g, '');

// Which ticket is which, for "has this person's paper actually come out yet".
// Module level on purpose: the auto-print effect depends on it, and a function
// re-made every render would re-fire the effect.
const ticketKey = (g: any, i: number) =>
  String(g?.checkInToken || g?.walkInId || `seat-${i}`);

/**
 * Is this worth saving as an email address?
 *
 * Deliberately loose — one @, something before it, a dot after it, no spaces.
 * A kiosk is not the place to argue with a guest about their own address, but a
 * half-typed one is worse than none: it lands on the client record and quietly
 * bounces every receipt and reminder after that.
 */
const looksLikeEmail = (v: any): boolean => {
  const s = String(v || '').trim();
  return s.length >= 6 && s.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
};

/**
 * Every wait this page shows, in words.
 *
 * Rounded to the nearest five minutes and prefixed with "about", because the
 * number is an estimate built from an average service length and it should look
 * like one. A guest told "12 minutes" starts watching a clock; a guest told
 * "about 15 minutes" waits.
 */
const softWait = (mins: any): string => {
  const n = Number(mins);
  if (!Number.isFinite(n) || n <= 0) return 'Ready for you now';
  if (n < 5) return 'A few minutes';
  const rounded = Math.round(n / 5) * 5;
  return `About ${rounded} minutes`;
};

/** The short form, for chips and cards where a sentence will not fit. */
const shortWait = (mins: any): string => {
  const n = Number(mins);
  if (!Number.isFinite(n) || n <= 0) return 'Free now';
  if (n < 5) return 'About 5 minutes';
  return `About ${Math.round(n / 5) * 5} minutes`;
};

const lastVisitLabel = (iso: any): string => {
  const ms = Date.parse(String(iso || ''));
  if (!Number.isFinite(ms)) return '';
  const days = Math.floor((Date.now() - ms) / 86400000);
  if (days < 0) return '';
  if (days === 0) return 'earlier today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.max(1, Math.round(days / 30))} months ago`;
};

/** Prettifies a 10-digit number as the guest types, and leaves anything else alone. */
const formatPhone = (raw: string): string => {
  const d = digitsOf(raw).slice(0, 11);
  const n = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  if (n.length <= 3) return n;
  if (n.length <= 6) return `(${n.slice(0, 3)}) ${n.slice(3)}`;
  return `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6, 10)}`;
};

/** A consent field is only blocking when the studio marked it required. */
const isBlank = (v: any): boolean => {
  if (v === undefined || v === null) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'boolean') return v === false;
  return false;
};

export default function WalkInKioskPage() {
  const { toast } = useToast();
  const params = useParams();
  const tenantId = params?.tenantId as string;

  const [tenant, setTenant] = useState<any>(null);
  const [services, setServices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [floor, setFloor] = useState<Floor | null>(null);

  const [step, setStep] = useState<Step>('welcome');

  // Identity
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  // A booking made with someone else's number (a parent, a group organiser): find it by its confirmation code instead.
  const [codeMode, setCodeMode] = useState(false); const [bookingCode, setBookingCode] = useState(''); const [codeErr, setCodeErr] = useState('');
  // …or by scanning the QR on their confirmation: it holds the visit's secret check-in link, which proves the booking.
  const [scanning, setScanning] = useState(false); const [scanToken, setScanToken] = useState('');
  const findBooking = async (q: { code?: string; token?: string }) => { setLoading(true); setCodeErr('');
    try { const d = await post({ action: 'code', ...q }); if (d?.ok) { if (q.token) setScanToken(q.token); setLookup({ appointmentToday: d.appointmentToday, firstName: d.firstName }); if (d.firstName) setName(d.firstName); setStep('checkin'); }
      else { setCodeMode(true); setCodeErr(d?.error || 'We couldn’t find that booking.'); } }
    catch { setCodeMode(true); setCodeErr('That didn’t go through — please ask at the desk.'); } finally { setLoading(false); } };
  const onScanned = (raw: string) => { setScanning(false); const p = parseScan(raw);
    if (p.kind === 'token') void findBooking({ token: p.value }); else if (p.kind === 'code') { setBookingCode(p.value.toUpperCase().slice(0, 10)); void findBooking({ code: p.value }); }
    else { setCodeMode(true); setCodeErr('That code didn’t scan — try again, or type the code.'); } };
  // Email. /api/walkins has ALWAYS been able to store this — it dedupes a client
  // on email as well as phone, stamps clientEmail on the check-in record and on
  // bookingCompletions — and this screen never asked for it, so every one of
  // those fields sat empty. A walk-in with no email cannot be sent a receipt, a
  // rebooking reminder, or a review request. It is optional on purpose: nobody
  // should be blocked from a haircut over a typo.
  const [email, setEmail] = useState('');
  const [lookup, setLookup] = useState<any>(null);

  // What they're having, and who with
  const [service, setService] = useState<any>(null);
  const [options, setOptions] = useState<any>(null);
  const [chosen, setChosen] = useState<ProviderOption | null>(null);
  const [preferredStaffId, setPreferredStaffId] = useState('');
  const [waitForPreferred, setWaitForPreferred] = useState(false);
  const [groupSize, setGroupSize] = useState(1);
  // The other people in the party, one entry per chair beyond the first. Kept
  // exactly groupSize - 1 long by chooseGroupSize below, so the names screen
  // never renders a row the stepper does not account for.
  const [guests, setGuests] = useState<PartyGuest[]>([]);
  // What they're having beyond the service (lib/walkin-party): their add-ons, and a second service at the same time,
  // which a second person does side by side (WK-02, WK-04).
  const [addOnCatalog, setAddOnCatalog] = useState<any[]>([]);
  const [addOnIds, setAddOnIds] = useState<string[]>([]);
  const [also, setAlso] = useState<{ serviceId: string; addOnIds: string[] }>({ serviceId: '', addOnIds: [] });

  // Requirements
  const [forms, setForms] = useState<any[]>([]);
  const [answers, setAnswers] = useState<Record<string, Record<string, any>>>({});
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const [guardians, setGuardians] = useState<Record<string, { name: string; relationship: string }>>({});
  const [signature, setSignature] = useState('');
  const [consentError, setConsentError] = useState('');
  const [patchInfo, setPatchInfo] = useState<{ validityMonths: number } | null>(null);

  // Outcome
  const [result, setResult] = useState<any>(null);

  // Copy for the two new terminal screens. `troubleNote` is deliberately
  // allowed to be empty — the trouble screen has a safe generic fallback, and
  // a server error string is only shown when it is actually useful to a guest.
  const [announceNote, setAnnounceNote] = useState('');
  // A class, workshop or event: the guest list is checked by phone; if they're on more than one today, they pick by title.
  const [eventChoices, setEventChoices] = useState<{ eventId: string; title: string; time: string }[]>([]);
  const timeLabel = (t: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); if (!m) return ''; const h = Number(m[1]); return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`; };
  const arriveEvent = async (eventId?: string) => {
    setLoading(true);
    try { const d = await post({ action: 'event', phone, ...(eventId ? { eventId } : {}) });
      if (d?.ok) { const at = timeLabel(d.time); setAnnounceNote(d.alreadyArrived ? `You’re already checked in for ${d.title}.` : `Welcome${d.firstName ? `, ${d.firstName}` : ''} — you’re checked in for ${d.title}${at ? ` at ${at}` : ''}.`); setStep('announced'); return; }
      if (d?.code === 'choose' && Array.isArray(d.choices)) { setEventChoices(d.choices); setStep('eventPick'); return; }
      setStep('noBooking');
    } catch { setStep('noBooking'); } finally { setLoading(false); } };
  const [troubleNote, setTroubleNote] = useState('');
  const [closingWarning, setClosingWarning] = useState<string | null>(null);
  const [failMessage, setFailMessage] = useState('');
  const [waitState, setWaitState] = useState<WaitState>('idle');
  const [waitMessage, setWaitMessage] = useState('');
  const [printError, setPrintError] = useState('');
  const [printed, setPrinted] = useState(false);
  // Whose paper has actually come out. A party's lead auto-prints on arrival, so
  // a button that flipped to "Print again" at that moment would tell a party of
  // four that four tickets exist when one does. Tracked per person instead.
  const [printedKeys, setPrintedKeys] = useState<string[]>([]);

  // Owner controls
  const [isOwner, setIsOwner] = useState(false);
  const [kioskMode, setKioskMode] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState('');
  const tapTimes = useRef<number[]>([]);

  // ── Load tenant + walk-in-able services (the same public reads the booking page uses) ──
  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    (async () => {
      try {
        const db = getFirestore(getApp());
        // (The business's public details come from the server: lib/public-business.)
        const [biz, svSnap] = await Promise.all([
          loadPublicBusiness(tenantId).catch(() => null),
          getDocs(collection(db, `tenants/${tenantId}/services`)),
        ]);
        if (cancelled) return;
        if (biz) setTenant(biz);
        const all = svSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        setServices(all.filter((s: any) => s.isActive !== false && !isAddOn(s) && s.walkInEnabled !== false));
        setAddOnCatalog(all.filter((s: any) => isAddOn(s)));
      } catch { /* the closed/welcome screen still renders; joining surfaces errors */ }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [tenantId]);

  // ── Floor status: is the kiosk on, is anyone accepting, how long is the line ──
  // Public GET, no personal data. Polled so a provider flipping their switch off
  // in the back room is reflected out front within half a minute.
  const freeProviderSet = React.useRef<Set<string>>(new Set()).current;
  const holdingOutMap = React.useRef<Map<string, string>>(new Map());

  const refreshFloor = useCallback(async () => {
    if (!tenantId) return;
    try {
      const res = await fetch(`/api/walkins?tenantId=${encodeURIComponent(tenantId)}`);
      const d = await res.json().catch(() => ({} as any));
      if (d?.ok) {
        setFloor({
          enabled: !!d.enabled,
          open: !!d.open,
          acceptingCount: Number(d.acceptingCount) || 0,
          queueLength: Number(d.queueLength) || 0,
          estWaitMin: Number(d.estWaitMin) || 0,
        });
        const mL = Number(d.minutesUntilClose), sM = Number(d.softCloseMinutes)||60, ct = d.closingTime||'';
        setClosingWarning((mL>0&&mL<=sM&&ct) ? `Heads up — we close at ${ct}. Waits may be longer than usual.` : null);
        const nowFree = new Set<string>(
          (d.floor || []).filter((f: any) => f.accepting !== false && f.busy !== true)
            .map((f: any) => String(f.staffId || f.id || '')).filter(Boolean),
        );
        holdingOutMap.current.forEach((guestName, staffId) => {
          if (freeProviderSet.has(staffId) && !nowFree.has(staffId)) {
            toast({ variant: 'destructive', title: 'Provider unavailable',
              description: `${guestName} is holding out for a provider who just went on break or clocked out.` });
          }
        });
        freeProviderSet.clear();
        nowFree.forEach(id => freeProviderSet.add(id));
      }
    } catch { /* keep the last known status rather than flashing a closed sign */ }
  }, [tenantId, toast, freeProviderSet, holdingOutMap]);

  useEffect(() => {
    refreshFloor();
    const t = setInterval(refreshFloor, FLOOR_POLL_MS);
    return () => clearInterval(t);
  }, [refreshFloor]);

  // ── Is the person holding this iPad the owner? ──
  // Only the owner can flip the switch: firestore.rules lets isOwner(tenantId)
  // update the tenant doc, and an admin is NOT an owner for that rule. Showing
  // an admin a switch that will always fail would be worse than hiding it.
  useEffect(() => {
    if (!tenantId) return;
    let unsub: any = null;
    try {
      const auth = getAuth(getApp());
      unsub = onAuthStateChanged(auth, async (u: any) => {
        if (!u) { setIsOwner(false); return; }
        try {
          const db = getFirestore(getApp());
          // (Signed in: only the business's own team can read its full record, so anyone else falls through.)
          const tSnap = await getDoc(doc(db, 'tenants', tenantId)).catch(() => null); // team only
          if (tSnap?.exists() && (tSnap.data() as any)?.userId === u.uid) { setIsOwner(true); return; }
          const sSnap = await getDoc(doc(db, `tenants/${tenantId}/staff`, u.uid));
          setIsOwner(sSnap.exists() && (sSnap.data() as any)?.role === 'owner');
        } catch { setIsOwner(false); }
      });
    } catch { setIsOwner(false); }
    return () => { try { unsub?.(); } catch { /* noop */ } };
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) return;
    try { setKioskMode(window.localStorage.getItem(lockKey(tenantId)) === '1'); } catch { /* noop */ }
  }, [tenantId]);

  const setKiosk = (on: boolean) => {
    setKioskMode(on);
    try {
      if (on) window.localStorage.setItem(lockKey(tenantId), '1');
      else window.localStorage.removeItem(lockKey(tenantId));
    } catch { /* private browsing — the bar just won't persist its state */ }
  };

  // Five taps on the studio name within three seconds brings the owner bar back
  // on a locked device. A no-op for anyone who isn't signed in as the owner, so
  // a curious guest tapping the header gets nothing.
  const tapStudioName = () => {
    if (!kioskMode) return;
    const now = Date.now();
    tapTimes.current = [...tapTimes.current, now].filter(t => now - t < 3000).slice(-5);
    if (tapTimes.current.length >= 5 && isOwner) {
      tapTimes.current = [];
      setKiosk(false);
    }
  };

  const toggleKioskEnabled = async () => {
    if (toggling) return;
    setToggling(true);
    setToggleError('');
    const next = !(floor?.enabled ?? false);
    try {
      const db = getFirestore(getApp());
      await updateDoc(doc(db, 'tenants', tenantId), { 'walkInKiosk.enabled': next });
      // The write succeeded, so this is the truth — show it immediately and let
      // the 30-second poll reconcile. Deliberately NOT re-fetching here: a
      // read that raced the write, or a poll that failed, would snap the switch
      // back and make the owner think the toggle didn't take.
      setFloor(prev => (prev ? { ...prev, enabled: next, open: next && prev.acceptingCount > 0 } : prev));
    } catch {
      setToggleError('Could not save that. Check you are signed in as the studio owner.');
    } finally {
      setToggling(false);
    }
  };

  // A ref, not just the state flag: two taps inside a single frame would both
  // read the same state snapshot and both fire. A kiosk gets jabbed.
  const joinLock = useRef(false);

  // ── The front door (K1): "What brings you in?" — options in the business's own words ──
  const [doorOptions, setDoorOptions] = useState<any[] | null>(null);
  const [door, setDoor] = useState<any>(null);               // the option the guest picked
  const [doorName, setDoorName] = useState(''); const [doorNote, setDoorNote] = useState('');
  const [doorOrder, setDoorOrder] = useState(''); const [doorLast4, setDoorLast4] = useState('');
  const [doorRenters, setDoorRenters] = useState<any[] | null>(null); const [doorRenterId, setDoorRenterId] = useState('');
  const [doorBusy, setDoorBusy] = useState(false); const [doorErr, setDoorErr] = useState(''); const [doorReply, setDoorReply] = useState('');
  const frontDoor = useCallback(async (payload: any) => { const r = await fetch('/api/front-door', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, ...payload }) }); return r.json().catch(() => ({ ok: false })); }, [tenantId]);
  // One iPad for everything: besides clients, the business can show a discreet "Team" door (staff clock in with their PIN)
  // and a "Students" door (the rotating class sign-in code, on a device a manager has turned on).
  const [doors, setDoors] = useState<{ team: boolean; students: boolean }>({ team: false, students: false });
  useEffect(() => { frontDoor({ action: 'options' }).then((d) => { setDoorOptions(d?.ok ? d.options : []); if (d?.doors) setDoors(d.doors); }).catch(() => setDoorOptions([])); }, [frontDoor]);
  const deviceKeyName = `cf-kiosk-device-${tenantId}`;
  const readDeviceKey = () => { try { return window.localStorage.getItem(deviceKeyName) || ''; } catch { return ''; } };
  const [studentQr, setStudentQr] = useState<{ svg: string; name: string } | null>(null); const [studentErr, setStudentErr] = useState(''); const [needsEnable, setNeedsEnable] = useState(false);
  const [mgrPin, setMgrPin] = useState(''); const [enableErr, setEnableErr] = useState('');
  useEffect(() => {
    if (step !== 'students') return; let alive = true; let t: any = null;
    const refresh = async () => { const key = readDeviceKey(); if (!key) { setNeedsEnable(true); return; }
      const d = await frontDoor({ action: 'student-code', deviceKey: key }).catch(() => null); if (!alive) return;
      if (d?.ok) { setNeedsEnable(false); setStudentErr(''); setStudentQr({ svg: qrSvg(d.url, 420), name: d.name || '' }); t = setTimeout(refresh, Math.max(3, Number(d.refreshInSec) + 1) * 1000); }
      else if (d?.code === 'not_enabled') { setNeedsEnable(true); }
      else { setStudentErr(d?.error || 'The sign-in code couldn’t load.'); t = setTimeout(refresh, 10000); } };
    void refresh(); return () => { alive = false; if (t) clearTimeout(t); };
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const enableDevice = async () => { setEnableErr(''); const d = await frontDoor({ action: 'device-enable', pin: mgrPin, label: 'Front door' }).catch(() => null); setMgrPin('');
    if (d?.ok && d.deviceKey) { try { window.localStorage.setItem(deviceKeyName, d.deviceKey); } catch { /* private mode */ } setNeedsEnable(false); setStep('welcome'); setTimeout(() => setStep('students'), 0); }
    else setEnableErr(d?.error || 'That didn’t work.'); };
  // ── GUESTS' FORMS ON THIS SCREEN (lib/counter-forms) ────────────────────────────────────────────────────────────
  // A screen a manager turned on (the same key as above) asks every few seconds, while it's showing the welcome screen,
  // whether a guest's provider has put their forms on it; they show over everything else until they're finished, put
  // away, or left untouched. The owner turns it on from the bar above with a manager's PIN.
  const [counter, setCounter] = useState<CounterData | null>(null);
  const [screenOn, setScreenOn] = useState<boolean | null>(null);
  const [screenSetup, setScreenSetup] = useState(false); const [screenPin, setScreenPin] = useState(''); const [screenErr, setScreenErr] = useState('');
  useEffect(() => { const key = readDeviceKey(); if (!key) { setScreenOn(false); return; }
    counterCall(tenantId, key, { action: 'device-check' }).then((d) => setScreenOn(!!d?.on)).catch(() => setScreenOn(null)); }, [tenantId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (step !== 'welcome' || counter || screenOn === false) return; const key = readDeviceKey(); if (!key) return;
    let alive = true;
    const ask = async () => { if (document.visibilityState !== 'visible') return; const d = await counterCall(tenantId, key, { action: 'counter-forms' }); if (!alive) return;
      if (d?.code === 'not_enabled') { setScreenOn(false); return; }
      if (d?.ok && !d.none && d.appointmentId) setCounter({ appointmentId: String(d.appointmentId), first: d.first || null, provider: d.provider || null, visit: d.visit, defs: Array.isArray(d.defs) ? d.defs : [], guardianAsk: !!d.guardianAsk, businessName: String(d.businessName || '') }); };
    void ask(); const t = setInterval(() => void ask(), COUNTER_POLL_MS);
    return () => { alive = false; clearInterval(t); };
  }, [step, counter, screenOn, tenantId]); // eslint-disable-line react-hooks/exhaustive-deps
  const enableScreen = async () => { setScreenErr(''); const had = readDeviceKey(); const d = await frontDoor({ action: 'device-enable', pin: screenPin, label: 'Counter screen', forms: true, ...(had ? { deviceKey: had } : {}), ...(kioskLocation ? { locationId: kioskLocation } : {}) }).catch(() => null); setScreenPin('');
    if (!(d?.ok && d.deviceKey)) { setScreenErr(d?.error || 'That didn’t work.'); return; }
    // (A browser that can't keep it, in private browsing say, would show it as on and never get any forms: turned off again.)
    let kept = false; try { window.localStorage.setItem(deviceKeyName, d.deviceKey); kept = window.localStorage.getItem(deviceKeyName) === d.deviceKey; } catch { kept = false; }
    if (!kept && d.deviceKey !== had) { await counterCall(tenantId, d.deviceKey, { action: 'device-off' }); }
    if (!kept) { setScreenErr('This browser can’t keep the setting (private browsing, perhaps). Open the check-in screen in a regular window and try again.'); return; }
    setScreenOn(true); setScreenSetup(false); };
  // (Forms only: the tablet keeps its key for anything else it does, like class sign-in.)
  const disableScreen = async () => { const key = readDeviceKey(); if (key) await counterCall(tenantId, key, { action: 'device-off' }); setScreenOn(false); setCounter(null); };
  const pickDoor = (o: any) => {
    setDoor(o); setDoorErr('');
    if (['appointment', 'walkin', 'class'].includes(o.intent)) { setStep('phone'); return; }
    if (o.intent === 'renter' && !doorRenters) frontDoor({ action: 'renters' }).then((d) => setDoorRenters(d?.ok ? d.renters : []));
    setStep('door');
  };
  const sendDoor = async () => {
    setDoorBusy(true); setDoorErr('');
    const d = await frontDoor({ action: 'arrive', optionId: door?.id, name: doorName, note: doorNote, renterId: doorRenterId, orderNumber: doorOrder, phoneLast4: doorLast4 }).catch(() => null);
    setDoorBusy(false);
    if (d?.ok) { setDoorReply(d.reply || 'Thanks — we’ve let the team know you’re here.'); setStep('doorDone'); } else setDoorErr(d?.error || 'That didn’t go through — please ask at the desk.');
  };

  // ── Idle auto-reset — a kiosk must never be left mid-flow for the next guest ──
  const reset = useCallback(() => {
    setStep('welcome');
    setPhone(''); setName(''); setEmail(''); setLookup(null); setEventChoices([]); setCodeMode(false); setBookingCode(''); setCodeErr(''); setScanning(false); setScanToken('');
    setService(null); setOptions(null); setChosen(null);
    setPreferredStaffId(''); setWaitForPreferred(false); setGroupSize(1); setGuests([]); setAddOnIds([]); setAlso({ serviceId: '', addOnIds: [] });
    setForms([]); setAnswers({}); setAccepted({}); setGuardians({});
    setSignature(''); setConsentError(''); setPatchInfo(null);
    setResult(null); setFailMessage('');
    setAnnounceNote(''); setTroubleNote('');
    setWaitState('idle'); setWaitMessage('');
    setPrintError(''); setPrinted(false); setPrintedKeys([]);
    setDoor(null); setDoorName(''); setDoorNote(''); setDoorOrder(''); setDoorLast4(''); setDoorRenterId(''); setDoorErr(''); setDoorReply('');
    joinLock.current = false;
  }, []);

  const idleTimer = useRef<any>(null);
  useEffect(() => {
    if (step === 'welcome') return;
    // The "full" screen asks the guest to make one more decision, so it keeps
    // the full idle window until they have answered it; once they're on the
    // waitlist it clears itself as quickly as the success screen does.
    // 'announced' is terminal — the guest has checked in or been announced to
    // the desk and has nothing left to decide, so it clears on the short window
    // rather than holding the kiosk for ninety seconds behind them.
    const settled = step === 'success' || step === 'announced' || step === 'doorDone' || (step === 'full' && waitState === 'joined');
    const reading = step === 'consent' || step === 'students' || step === 'patch';
    const ms = settled ? SUCCESS_RESET_MS : reading ? CONSENT_IDLE_RESET_MS : IDLE_RESET_MS;
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(reset, ms);
    // `guests` is in the dependency list for the same reason `name` is: typing
    // four names takes longer than the ninety-second window, and a kiosk that
    // wipes the party half-entered is worse than one that never asked.
    return () => clearTimeout(idleTimer.current);
  }, [step, name, phone, service, groupSize, guests, waitState, chosen, signature, answers, accepted, reset, doorName, doorNote, doorOrder, doorLast4, doorRenterId]);

  // The door this kiosk stands at: set once when the tablet is set up (/walk-in/{business}?location={id}).
  const [kioskLocation] = useState<string | null>(() => { try { return new URLSearchParams(window.location.search).get('location'); } catch { return null; } });
  const post = useCallback(async (payload: any) => {
    const res = await fetch('/api/walkins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId, ...(kioskLocation ? { locationId: kioskLocation } : {}), ...payload }),
    });
    return await res.json().catch(() => ({} as any));
  }, [tenantId, kioskLocation]);

  // ── 1. The number ─────────────────────────────────────────────────────────
  //
  // ONE question, four answers. The phone number already disambiguates every
  // reason a person walks through the door, so there is no need for a screen
  // per purpose at the front of house — the kiosk asks once and the server
  // says which paths exist.
  //
  // The order matters and it is the server's `paths` array, not this file's
  // opinion: already in line beats everything (never let someone take a second
  // spot), then a booking they already hold, then a booth they already rent,
  // then the walk-in flow. A guest who is genuinely here for something else
  // gets an explicit "something else today" out of the check-in screen rather
  // than being forced down a path the system guessed for her.
  const submitPhone = async () => {
    if (digitsOf(phone).length < 7) return;
    setStep('looking');
    try {
      const d = await post({ action: 'lookup', phone });
      setLookup(d?.ok ? d : null);

      if (!d?.ok) {
        // A lookup that fails is NOT a studio that is full. See the note on the
        // trouble screen: routing every error to 'full' told guests nobody was
        // free and pushed them onto the notify-me list, which is very likely a
        // second reason people kept ending up on a waitlist they never chose.
        setTroubleNote('');
        setStep('trouble');
        return;
      }

      if (d.found) setName(d.firstName || '');

      const availPaths = (d?.paths || []).filter((p: string) => p !== 'in-line');
      if (availPaths.length > 1) { setLookup(d); setStep('choosepath'); return; }
      if (d.alreadyInLine?.walkInId) {
        setResult({
          alreadyInLine: true,
          position: Number(d.alreadyInLine.position) || 1,
          estWaitMin: Number(d.alreadyInLine.estWaitMin) || 0,
          checkInToken: d.alreadyInLine.checkInToken || '',
          shortCode: d.alreadyInLine.shortCode || '',
          serviceName: d.alreadyInLine.serviceName || '',
          staffName: '',
          clientName: d.firstName || '',
        });
        setStep('success');
        return;
      }
      // Left the line earlier today: rejoining is one tap, with everything they told us (lib/walkin-rejoin).
      if (d.leftToday?.walkInId && (!door || door.intent === 'walkin')) { setRejoinErr(''); setStep('rejoin'); return; }

      if (d.appointmentToday?.appointmentId) { setStep('checkin'); return; }
      if (d.boothToday?.reservationId) { setStep('booth'); return; }
      // A class or event: look for them on today's guest lists.
      if (door && door.intent === 'class') { await arriveEvent(); return; }
      // They said "I have an appointment" but nothing is booked today under this number.
      if (door && door.intent === 'appointment') { setStep('noBooking'); return; }

      if (d.found) { setStep(d.usual?.serviceId ? 'recognize' : 'service'); return; }
      setStep('service');
    } catch {
      // A network blip is not a failed visit — an unrecognised number carries on
      // as a new guest, which is the overwhelmingly common case.
      setLookup(null);
      setStep('service');
    }
  };

  // ── 1. Back the same day (WK-06) ──────────────────────────────────────────
  //
  // The lookup said they left the line earlier today and where they'd be now, never the service (it answers to a
  // number alone). Rejoining posts the number back with the place; the server matches the pair again, then names the
  // service, and a new ticket prints with its short code. Their link stays the one they already have.
  const [rejoinBusy, setRejoinBusy] = useState(false);
  const [rejoinErr, setRejoinErr] = useState('');
  const rejoinLine = async () => {
    const left = lookup?.leftToday; if (rejoinBusy || !left?.walkInId) return;
    setRejoinBusy(true); setRejoinErr('');
    try {
      const d = await post({ action: 'rejoin', phone, walkInId: left.walkInId });
      if (d?.ok) {
        setResult({ rejoined: true, oldPlace: !!d.oldPlace, walkInId: left.walkInId, position: Number(d.position) || 1, estWaitMin: Number(d.estWaitMin) || 0,
          shortCode: d.shortCode || '', serviceName: d.serviceName || '', staffName: d.staffName || '',
          waitingForRequested: !!d.staffName, clientName: d.clientName || lookup?.firstName || '' });
        if (d.clientName || lookup?.firstName) setName(d.clientName || lookup?.firstName);
        setStep('success');
      } else setRejoinErr(String(d?.error || 'That didn’t go through. Please try again, or ask us.'));
    } catch { setRejoinErr('That didn’t go through. Please check the connection and try again.'); }
    setRejoinBusy(false);
  };

  // ── 1a. The guest who already has a booking ───────────────────────────────
  //
  // Posts the appointmentId back with the phone number. The server re-resolves
  // the number to a client and requires the appointment's own clientId to match
  // before it writes anything — neither half is a credential on its own, which
  // is why the lookup was willing to name a time but not a provider.
  const confirmCheckIn = async (withParty = false) => {
    const apt = lookup?.appointmentToday;
    if (!apt?.appointmentId) return;
    setLoading(true);
    try {
      // (This screen's key, when it takes guests' forms and they used their visit's own code: their provider may have
      // chosen to have them open right here.)
      const screenKey = screenOn && (scanToken || (codeMode && bookingCode)) ? readDeviceKey() : '';
      const d = await post({ action: 'checkin', ...(scanToken ? { token: scanToken } : codeMode && bookingCode ? { code: bookingCode } : { phone }), appointmentId: apt.appointmentId, ...(withParty ? { party: true } : {}), ...(screenKey ? { deviceKey: screenKey } : {}) });
      if (!d?.ok) {
        setTroubleNote(d?.error || '');
        setStep('trouble');
        return;
      }
      const who = d.staffFirstName ? ` ${d.staffFirstName} will be with you shortly.` : '';
      // What still needs doing — told without anything private on the screen: the form link went to their own phone or email.
      const forms = d.formsOnScreen ? ` Your forms are open on this screen.${d.formsSent ? ' The link is on your phone too, if you’d rather finish there.' : ''}` : Number(d.formsDue) > 0 ? (d.formsSent ? ` You have ${Number(d.formsDue) === 1 ? 'a form' : `${d.formsDue} forms`} to complete — we've just sent the link to your phone.` : ` You have ${Number(d.formsDue) === 1 ? 'a form' : 'forms'} to complete — the front desk will help.`) : '';
      const desk = d.seeDesk ? ' Please stop at the front desk before your visit.' : '';
      // The rest of the party: who's checked in, and who still has a form (sent to their phone, or to yours for a guest without one).
      const mates: any[] = Array.isArray(d.party) ? d.party : [];
      const partyLine = mates.length ? ` ${mates.map((m) => m.firstName || 'Your guest').join(', ')} ${mates.length === 1 ? 'is' : 'are'} checked in too.` + (mates.some((m) => Number(m.formsDue) > 0) ? ` ${mates.filter((m) => Number(m.formsDue) > 0).map((m) => m.firstName || 'A guest').join(', ')} still ${mates.filter((m) => Number(m.formsDue) > 0).length === 1 ? 'has a form' : 'have forms'} to complete — we've sent the link${mates.some((m) => Number(m.formsDue) > 0 && !m.formsSent) ? ' where we could; the front desk will help with the rest' : ''}.` : '') : '';
      const deskAny = d.seeDesk || mates.some((m) => m.seeDesk);
      setAnnounceNote(`You're checked in${d.serviceName ? ` for your ${d.serviceName}` : ''}.${who}${forms}${partyLine}${deskAny && !desk ? ' Please stop at the front desk before your visits.' : desk}`);
      setStep('announced');
      if (d.formsOnScreen && screenKey) { const x = await counterCall(tenantId, screenKey, { action: 'counter-forms' });
        if (x?.ok && !x.none && x.appointmentId) setCounter({ appointmentId: String(x.appointmentId), first: x.first || null, provider: x.provider || null, visit: x.visit, defs: Array.isArray(x.defs) ? x.defs : [], guardianAsk: !!x.guardianAsk, businessName: String(x.businessName || '') }); }
    } catch {
      setTroubleNote('');
      setStep('trouble');
    } finally {
      setLoading(false);
    }
  };

  // ── 1b. The renter who booked a chair ─────────────────────────────────────
  //
  // This announces them to the desk; it does NOT start their session. A booth
  // check-in starts a billable clock and can trigger overage and settlement,
  // and this screen has verified nothing beyond possession of a phone number.
  // Starting a paid clock from an unverified tap is the one thing in this system
  // that would cost somebody real money by mistake, so a human closes the loop.
  const confirmBooth = async () => {
    const r = lookup?.boothToday;
    if (!r?.reservationId) return;
    setLoading(true);
    try {
      const d = await post({ action: 'booth-arrived', phone, reservationId: r.reservationId });
      if (!d?.ok) {
        setTroubleNote(d?.error || '');
        setStep('trouble');
        return;
      }
      setAnnounceNote(`The front desk knows you're here for ${r.boothName}. They'll start your session.`);
      setStep('announced');
    } catch {
      setTroubleNote('');
      setStep('trouble');
    } finally {
      setLoading(false);
    }
  };

  // Label helpers for the two new screens. Kept out of the JSX so a bad
  // timestamp cannot throw mid-render on a wall-mounted iPad.
  const aptTimeLabel = (() => {
    const iso = lookup?.appointmentToday?.startTime;
    if (!iso) return 'your booked time';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return 'your booked time';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  })();

  const boothSlotLabel = (() => {
    const r = lookup?.boothToday;
    if (!r) return '';
    if (r.slotLabel) return String(r.slotLabel);
    if (r.startTime && r.endTime) return `${r.startTime}\u2013${r.endTime}`;
    return r.bookingType === 'daily' ? 'All day' : '';
  })();

  // ── 2/3. Service, then who takes them ─────────────────────────────────────
  const chooseService = async (svc: any, preferredId?: string | null) => {
    if (!svc?.id) return;
    setService(svc);
    setOptions(null);
    setChosen(null);
    setPreferredStaffId('');
    setWaitForPreferred(false);
    setStep('options');
    try {
      const d = await post({ action: 'options', serviceId: svc.id, phone });
      if (!d?.ok) {
        setTroubleNote(d?.error || '');
        setStep('trouble');
        return;
      }
      setOptions(d);
      setForms(Array.isArray(d.consent?.forms) ? d.consent.forms : []);

      const list: ProviderOption[] = Array.isArray(d.providers) ? d.providers : [];
      if (!list.length) {
        // No provider clears this service's gates. That is NOT the same as the
        // studio being closed, and treating it as the same is what was pushing
        // kiosk walk-ins onto the waitlist instead of into the walk-in queue.
        //
        // A service saved with a required skill nobody's profile lists, one
        // certification list, or a single rostered shift that happens to exclude
        // everyone else all produce an empty list while three people stand on the
        // floor ready to work. The engine already knows the difference and tells
        // us: `canQueue` is true whenever anybody is taking walk-ins at all.
        //
        // So when the studio is staffed, skip provider selection and take the
        // guest straight to their details. They join the walk-in queue unassigned
        // and flagged for the front desk, and a person decides who takes them. The
        // waitlist is only offered when literally nobody is on the floor.
        if (d.canQueue) {
          setPreferredStaffId('');
          setWaitForPreferred(false);
          setChosen(null);
          setStep('details');
          return;
        }
        setFailMessage('Nobody is taking walk-ins for that service at the moment.');
        setStep('full');
        return;
      }
      // The one-tap rebook: they asked for the provider they had last time and
      // that provider is free right now, so there is nothing left to decide.
      if (preferredId) {
        const p = list.find(x => String(x.id) === String(preferredId)) || null;
        if (p) {
          setChosen(p);
          if (p.readyNow) {
            setPreferredStaffId(p.id);
            setWaitForPreferred(false);
            setStep('details');
            return;
          }
          // Busy — the choice gets made on screen, in words, on the next step.
          setStep('provider');
          return;
        }
      }
      setStep('provider');
    } catch {
      setFailMessage('Something went wrong. Please ask us and we’ll get you in.');
      setStep('full');
    }
  };

  const takeNextAvailable = () => {
    setPreferredStaffId('');
    setWaitForPreferred(false);
    setChosen(null);
    setStep('details');
  };

  const confirmWaitFor = (p: ProviderOption) => {
    setPreferredStaffId(p.id);
    setWaitForPreferred(true);
    setStep('details');
  };

  const pickProvider = (p: ProviderOption) => {
    setChosen(p);
    if (p.readyNow) {
      setPreferredStaffId(p.id);
      setWaitForPreferred(false);
      setStep('details');
    }
    // Not ready: stay on this step and let the two-way choice panel render.
  };

  // ── 4. What still has to happen before a chair ────────────────────────────
  const outstandingFormIds: string[] = useMemo(
    () => (Array.isArray(options?.consent?.formIds) ? options.consent.formIds.map((s: any) => String(s)) : []),
    [options],
  );
  const patchNeeded = !!options?.consent?.patchTestRequired && !options?.consent?.patchTestOnFile;

  // The stepper and the names screen have to agree, so one handler owns both.
  // Tapping 4 gives three blank rows; tapping back down to 2 keeps the first
  // name already typed rather than starting over.
  const chooseGroupSize = (n: number) => {
    setGroupSize(n);
    setGuests(prev => {
      const next = prev.slice(0, Math.max(0, n - 1));
      while (next.length < n - 1) next.push({ name: '', contact: '' });
      return next;
    });
  };

  // (A different service clears their add-ons and who they'd like: both were for the other service, and the people offered
  // are the ones who do the lead's service.)
  const setGuestField = (i: number, field: keyof PartyGuest, v: any) =>
    setGuests(prev => prev.map((g, gi) => (gi === i ? { ...g, [field]: v, ...(field === 'serviceId' ? { addOnIds: [], preferredStaffId: '' } : {}) } : g)));
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  // Everything between "that's us" and a chair. Shared by the details screen and
  // the names screen so the two paths cannot drift apart.
  const requirementsThenJoin = () => {
    if (outstandingFormIds.length) { setStep('consent'); return; }
    if (patchNeeded) { setStep('patch'); return; }
    void join(false);
  };

  const afterDetails = () => {
    // Names come before the consent forms, not after. The person holding the
    // tablet signs for the service they are having; being asked for three more
    // names once they have already signed reads like the flow restarted.
    if (groupSize > 1) { setStep('party'); return; }
    requirementsThenJoin();
  };

  const submitConsent = () => {
    setConsentError('');
    if (!signature.trim() || signature.trim().length < 2) {
      setConsentError('Please type your name to sign.');
      return;
    }
    for (const f of forms) {
      if (!accepted[f.id]) {
        setConsentError('Please agree to each form before continuing.');
        return;
      }
      const missing = (Array.isArray(f.fields) ? f.fields : []).some(
        (fl: any) => fl?.required === true && isBlank(answers[f.id]?.[fl.id]),
      );
      if (missing) {
        setConsentError('Please answer every required question.');
        return;
      }
      if (f.requiresGuardianSignature && !String(guardians[f.id]?.name || '').trim()) {
        setConsentError('A parent or guardian needs to sign this one.');
        return;
      }
    }
    if (patchNeeded) { setStep('patch'); return; }
    void join(false);
  };

  // ── 5. Joining the line ───────────────────────────────────────────────────
  const join = async (acknowledgePatchTest: boolean) => {
    if (!service || !name.trim() || !phone.trim()) return;
    if (joinLock.current) return;
    joinLock.current = true;
    setStep('placing');

    const signedForms = forms.map((f: any) => ({
      formId: f.id,
      formTitle: f.title || '',
      formData: {
        ...(answers[f.id] || {}),
        signedName: signature.trim(),
        signedVia: 'walk-in kiosk',
      },
      ...(f.requiresGuardianSignature
        ? {
            guardianName: String(guardians[f.id]?.name || '').trim(),
            guardianRelationship: String(guardians[f.id]?.relationship || '').trim(),
          }
        : {}),
    }));

    // One contact line each, split the same way the lead's is: an address goes
    // in as an email, anything else as a phone. A guest with neither is still a
    // real row — the front desk fills in the rest at the chair.
    const partyGuests = guests
      .map(g => {
        const contact = g.contact.trim();
        return {
          name: g.name.trim(),
          // Their own service when it differs, their own add-ons, and who they'd like (else whoever's free first).
          ...(g.serviceId && g.serviceId !== service?.id ? { serviceId: g.serviceId } : {}),
          ...(g.addOnIds?.length ? { addOnIds: g.addOnIds } : {}),
          ...(g.preferredStaffId ? { preferredStaffId: g.preferredStaffId, waitForPreferred: true } : {}),
          ...(looksLikeEmail(contact)
            ? { email: contact }
            : contact
              ? { phone: contact }
              : {}),
        };
      })
      .filter(g => g.name.length > 0);

    try {
      const d = await post({
        action: 'join',
        name: name.trim(),
        phone: phone.trim(),
        // Only sent when it looks like an address. An empty string or a typo
        // like "jordan@" would otherwise be written onto the client record and
        // then bounce every receipt from that day forward.
        ...(looksLikeEmail(email) ? { email: email.trim() } : {}),
        serviceId: service.id,
        groupSize,
        // One row per person, all sharing a groupId, so a party of four is four
        // tickets and four chairs instead of one row with a "4" beside it. A
        // blank row is a slot they tapped past on the stepper rather than a
        // person, so it is dropped here — the party size above still tells the
        // board how many walked in.
        // A second service at the same time is a second place for them (lib/walkin-party), sent as its own guest.
        ...(partyGuests.length || also.serviceId ? { guests: [...partyGuests, ...(also.serviceId ? [{ sameGuest: true, serviceId: also.serviceId, ...(also.addOnIds.length ? { addOnIds: also.addOnIds } : {}) }] : [])] } : {}),
        ...(addOnIds.length ? { addOnIds } : {}),
        preferredStaffId,
        waitForPreferred,
        acknowledgePatchTest,
        ...(signedForms.length ? { signedForms } : {}),
      });
      joinLock.current = false;

      // The route re-checks requirements at join time, which is the only check
      // that counts — the options call happened a minute and several taps ago.
      if (d && d.ok === false && d.consentRequired) {
        setForms(Array.isArray(d.forms) ? d.forms : forms);
        setConsentError(d.error || 'Please finish the consent form for this service.');
        setStep('consent');
        return;
      }
      if (d && d.ok === false && d.patchTestRequired) {
        setPatchInfo({ validityMonths: Number(d.validityMonths) || 6 });
        setStep('patch');
        return;
      }
      if (d?.ok) {
        setResult(d);
        setStep('success');
        refreshFloor();
        return;
      }
      if (d?.closed || d?.capacityReason === 'hard_close') {
        setFailMessage(d?.error || 'Walk-ins have just been switched off. Please ask us.');
        setStep('full');
      } else if (d?.capacityReason === 'full') {
        setFailMessage(d?.error || 'The queue is full right now.');
        setStep('full');
      } else {
        setTroubleNote(d?.error || '');
        setStep('trouble');
      }
      refreshFloor();
    } catch {
      joinLock.current = false;
      setFailMessage('Something went wrong. Please ask us and we’ll get you in.');
      setStep('full');
    }
  };

  // ── The ticket ────────────────────────────────────────────────────────────
  // The walk-in row carries a checkInToken and a short code exactly like a
  // booked appointment, so the same printer this studio already uses at the
  // front desk produces the same ticket — a scannable studio copy and a guest
  // stub whose QR opens their own waiting page.
  //
  // The route replies with a `guests` list that has one entry for a solo walk-in
  // and one per person for a party, so this screen loops over it without
  // branching. The fallback below only matters for the seconds after a deploy,
  // when a tab still holds the older reply that had no list at all.
  const ticketPeople = useMemo(() => {
    if (!result) return [] as any[];
    const list = Array.isArray(result.guests) ? result.guests.filter(Boolean) : [];
    if (list.length) return list;
    return [{
      walkInId: result.walkInId || null,
      name: result.clientName || name || '',
      isLead: true,
      guestNumber: 0,
      position: result.position,
      staffName: result.staffName || '',
      assigned: !!result.assigned,
      needsFrontDesk: !!result.needsFrontDesk,
      estWaitMin: result.estWaitMin,
      serviceName: result.serviceName || service?.name || '',
      checkInToken: result.checkInToken || null,
      shortCode: result.shortCode || null,
    }];
  }, [result, name, service]);

  // Whose number is on whose ticket. The lead's came off the phone screen; a
  // guest's came off the names screen, matched back by name because that is the
  // only thing the route echoes for them.
  const contactFor = useCallback((g: any): string => {
    if (g?.isLead) return phone.trim();
    const key = String(g?.name || '').trim().toLowerCase();
    const typed = guests.find(x => x.name.trim().toLowerCase() === key);
    const c = String(typed?.contact || '').trim();
    return looksLikeEmail(c) ? '' : c;
  }, [phone, guests]);

  const printOne = useCallback((g: any, index: number, total: number): boolean => {
    if (!g?.checkInToken && !g?.shortCode) return false;
    const t: any = tenant || {};
    const svcName = g.serviceWords || g.serviceName || service?.name || '';
    // Only the lead's price is known on this screen. A guest on a different
    // service would otherwise print somebody else's number, so the price is left
    // off unless the two services match.
    // (The lead's service and add-ons are known here, so their ticket carries the total: lib/walkin-party seatPrice.)
    const theirs = addOnCatalog.filter((a: any) => (g.addOnIds || []).includes(String(a.id)));
    const sameService = !g.sameGuest && String(g.serviceName || '') === String(service?.name || '');
    const dollars = g.isLead ? seatPrice(service, theirs) : sameService && !theirs.length ? Number(service?.price) : NaN;
    const partyOfN = Number(result?.groupSize) || groupSize || total;
    return printAppointmentTicket(
      {
        id: g.walkInId || null,
        clientName: g.name || null,
        checkInToken: g.checkInToken || null,
        shortCode: g.shortCode || null,
        status: 'confirmed',
        checkInStatus: 'arrived',
      },
      {
        kind: 'walkin',
        queuePosition: Number(g.position) || 0,
        queueWaitMinutes: (g.assigned || g.needsFrontDesk) ? 0 : Number(g.estWaitMin) || 0,
        queueNote: g.assigned
          ? `${firstNameOf(g.staffName) || 'Your provider'} is ready for you now`
          // No tech qualifies for this service on the floor right now, so the
          // ticket must not print a wait time we cannot stand behind. Send them
          // to a human instead.
          : g.needsFrontDesk
            ? 'Please check in at the front desk'
            : g.waitingFor && !g.isLead
            ? `Waiting for ${g.waitingFor}, ${softWait(g.estWaitMin)}`
            : (g.isLead && result?.waitingForRequested)
            ? `Waiting for ${firstNameOf(g.staffName) || 'your provider'} · ${softWait(g.estWaitMin)}`
            : '',
        studioName: t.name || null,
        accent: pageAccent(t) || t.brandColor || null, logoUrl: guestLogo(t),   // the Studio look, in their colours
        studioPhone: t.phone || null,
        studioEmail: t.email || null,
        studioAddress: t.address || null,
        clientName: g.name || null,
        clientPhone: contactFor(g) || null,
        serviceName: svcName || null,
        staffName: g.staffName || null,
        priceCents: Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null,
        origin: typeof window !== 'undefined' ? window.location.origin : null,
        // "Guest 2 of 4" is what stops four near-identical tickets being handed
        // to the wrong four people at the shampoo bowl. When only one ticket
        // exists but more people walked in — nobody typed the other names — the
        // party size is still worth printing for whoever is seating them.
        footerNote: total > 1
          ? `Guest ${index + 1} of ${total} · party of ${partyOfN}`
          : partyOfN > 1
            ? `Party of ${partyOfN}`
            : null,
      },
    );
  }, [result, tenant, service, groupSize, contactFor, addOnCatalog]);

  const handlePrintOne = (g: any, index: number) => {
    let opened = false;
    try { opened = printOne(g, index, ticketPeople.length); } catch { opened = false; }
    if (opened) {
      setPrinted(true);
      const k = ticketKey(g, index);
      setPrintedKeys(prev => (prev.includes(k) ? prev : [...prev, k]));
    }
    setPrintError(
      opened
        ? ''
        : 'Your browser blocked the ticket window. Allow popups for this site, then tap Print again.',
    );
  };

  const handlePrint = () => {
    const total = ticketPeople.length;
    let opened = 0;
    const done: string[] = [];
    ticketPeople.forEach((g: any, i: number) => {
      try {
        if (printOne(g, i, total)) { opened += 1; done.push(ticketKey(g, i)); }
      } catch { /* counted as blocked */ }
    });
    setPrinted(opened > 0);
    if (done.length) setPrintedKeys(prev => Array.from(new Set([...prev, ...done])));
    setPrintError(
      opened === 0
        ? 'Your browser blocked the ticket window. Allow popups for this site, then tap Print again.'
        : opened < total
          ? `Only ${opened} of ${total} tickets opened — your browser blocked the rest. Print the missing ones one at a time below.`
          : '',
    );
  };

  // One quiet automatic attempt, so a kiosk with a printer beside it does the
  // obvious thing. A blocked popup is NOT surfaced here — the guest did not ask
  // for it yet, and a scary red banner on a success screen is worse than no
  // paper. The button below is the one that reports failures.
  const autoPrinted = useRef('');
  useEffect(() => {
    if (step !== 'success') return;
    const token = String(result?.checkInToken || result?.shortCode || '');
    if (!token || autoPrinted.current === token) return;
    autoPrinted.current = token;
    if (result?.alreadyInLine) return;
    // For a party this prints the FIRST ticket only. Four tabs opening on their
    // own is exactly what a popup blocker exists to stop, and it would take the
    // quiet attempt with it — the rest are one tap away on the screen below.
    try {
      const lead = ticketPeople[0];
      if (lead && printOne(lead, 0, ticketPeople.length)) {
        setPrinted(true);
        setPrintedKeys([ticketKey(lead, 0)]);
      }
    } catch { /* the buttons are still there */ }
  }, [step, result, ticketPeople, printOne]);

  // "Print again" is only honest once every name on the list has come out. Until
  // then the button still offers the ones that have not.
  const allTicketsPrinted =
    ticketPeople.length > 0 &&
    ticketPeople.every((g: any, i: number) => printedKeys.includes(ticketKey(g, i)));

  // ── The fallback: a real waitlist row the front desk can act on ──
  // Goes through /api/waitlist (Admin SDK) because the waitlist collection is
  // staff-write-only in the security rules — the browser cannot write it.
  const joinWaitlist = async () => {
    if (joinLock.current || waitState === 'joining' || waitState === 'joined') return;
    joinLock.current = true;
    setWaitState('joining');
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId,
          action: 'join',
          name: name.trim(),
          phone: phone.trim(),
          serviceId: service?.id,
          source: 'walkin-kiosk',
          note: 'Walked in — nobody was free to take them.',
        }),
      });
      const d = await res.json().catch(() => ({} as any));
      if (d?.ok) {
        setWaitMessage(
          d.alreadyOn
            ? 'You were already on the list — you’re all set.'
            : 'You’re on the list. We’ll reach out the moment someone opens up.',
        );
        setWaitState('joined');
      } else {
        joinLock.current = false; // let them try again
        setWaitMessage(d?.error || 'We couldn’t save that. Please ask us.');
        setWaitState('failed');
      }
    } catch {
      joinLock.current = false;
      setWaitMessage('We couldn’t save that. Please ask us.');
      setWaitState('failed');
    }
  };

  const canJoinWaitlist = Boolean(name.trim() && phone.trim());
  const studioName = tenant?.name || 'the studio';

  // Only treat the kiosk as off once we have actually heard from the server —
  // a slow network must not flash a closed sign at a real guest.
  const kioskOff = floor !== null && !floor.enabled;
  const showOwnerBar = isOwner && !kioskMode;

  const providerList: ProviderOption[] = useMemo(
    () => (Array.isArray(options?.providers) ? options.providers : []),
    [options],
  );
  const nextAvail = options?.nextAvailable || null;

  const checkInUrl = useMemo(() => {
    const token = String(result?.checkInToken || '').trim();
    if (!token) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return origin ? `${origin}/check-in/${token}` : '';
  }, [result]);

  const qrMarkup = useMemo(() => {
    if (!checkInUrl) return '';
    try { return qrSvg(checkInUrl, 132) || ''; } catch { return ''; }
  }, [checkInUrl]);

  const waitLine = useMemo(() => {
    if (result?.assigned) return 'Ready for you now';
    // needsFrontDesk means the route put her in the queue but could not find a
    // tech the service rules allow — usually a required skill or certification
    // nobody's profile lists. There is no honest estimate to give, so we do not
    // invent one. "See the desk" is the true answer.
    if (result?.needsFrontDesk) return 'See the desk';
    return softWait(result?.estWaitMin);
  }, [result]);

  const needsName = !lookup?.found;

  return (
    <div className="wk min-h-dvh flex flex-col">
      <style>{WK_CSS}</style>
      {counter && <CounterForms tenantId={tenantId} tenant={tenant} deviceKey={readDeviceKey()} data={counter} onClose={() => setCounter(null)} />}

      {showOwnerBar && (
        <div className="wk-owner w-full">
          <div className="max-w-3xl mx-auto px-4 py-3 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[9rem]">
                <p className="text-[13px] font-semibold text-slate-400">Owner controls</p>
                <p className="text-sm font-semibold">
                  {floor?.enabled ? 'Kiosk is live' : 'Kiosk is off'}
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <Users className="w-4 h-4" />
                <span>{floor?.acceptingCount ?? 0} taking walk-ins</span>
                <span className="text-slate-600">·</span>
                <span>{floor?.queueLength ?? 0} in line</span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                onClick={toggleKioskEnabled}
                disabled={toggling}
                className={cn(
                  'w-full h-11 min-h-[44px] px-3 rounded-xl text-sm font-semibold whitespace-nowrap flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50',
                  floor?.enabled ? 'bg-emerald-700 text-white' : 'bg-white text-slate-900',
                )}
              >
                {toggling ? <Loader className="w-4 h-4 shrink-0 animate-spin" /> : <Power className="w-4 h-4 shrink-0" />}
                {floor?.enabled ? 'Turn walk-ins off' : 'Turn walk-ins on'}
              </button>
              <button
                onClick={() => setKiosk(true)}
                className="w-full h-11 min-h-[44px] px-3 rounded-xl border border-slate-700 text-sm font-semibold whitespace-nowrap flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
              >
                <Lock className="w-4 h-4 shrink-0" /> Start kiosk mode
              </button>
            </div>
            {toggleError && <p className="text-xs text-rose-300">{toggleError}</p>}
            {screenOn ? <div className="flex flex-wrap items-center gap-2"><p className="flex-1 text-[13px] text-slate-300">Guests’ forms can come to this screen: their provider puts them here, or has them open as their guests check in with their booking’s QR code or code.</p>
                <button type="button" onClick={() => void disableScreen()} className="h-11 min-h-[44px] rounded-xl px-3 text-sm text-slate-300">Stop using this screen for forms</button></div>
              : !screenSetup ? <button type="button" onClick={() => { setScreenSetup(true); setScreenErr(''); }} className="w-full h-11 min-h-[44px] px-3 rounded-xl border border-slate-700 text-sm font-semibold">Use this screen for guests’ forms</button>
              : <div className="space-y-2">
                  <p className="text-[13px] text-slate-300">A manager’s PIN turns it on. Then a guest’s provider can put their forms here for them to sign.</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input value={screenPin} onChange={(e) => setScreenPin(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" type="password" aria-label="Manager PIN" placeholder="PIN" className="h-11 w-28 rounded-xl border border-slate-700 bg-transparent px-3 text-center text-lg tracking-widest" />
                    <button type="button" disabled={screenPin.length !== 4} onClick={() => void enableScreen()} className="h-11 min-h-[44px] rounded-xl bg-white px-4 text-sm font-semibold text-slate-900 disabled:opacity-40">Turn on</button>
                    <button type="button" onClick={() => { setScreenSetup(false); setScreenPin(''); setScreenErr(''); }} className="h-11 min-h-[44px] rounded-xl px-3 text-sm text-slate-300">Cancel</button>
                  </div>
                </div>}
            {screenErr && <p role="alert" className="text-xs text-rose-300">{screenErr}</p>}
            <p className="text-[11px] text-slate-400">
              Kiosk mode hides this bar on this device. Tap the studio name five times to bring it back.
            </p>
          </div>
        </div>
      )}

      <header className="mx-auto w-full max-w-lg px-5 pt-6 sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={tapStudioName}
            className="inline-flex min-h-[44px] items-center text-[17px] font-semibold"
          >
            {studioName}
          </button>
          <span className="flex-1" />
          {!kioskOff && floor?.open && step === 'welcome' && (
            <span className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-slate-100 px-3 text-[13px] font-medium text-slate-600">
              <Clock className="h-3.5 w-3.5" />{floor.queueLength > 0 ? `${floor.queueLength} in line` : 'No wait'}
            </span>
          )}
        </div>
        {!kioskOff && stageOf(step) > 0 && (<>
          <div className="mt-3 grid grid-cols-5 gap-1.5" aria-hidden="true">
            {[1, 2, 3, 4, 5].map((i) => <span key={i} className="wk-step" data-on={i <= stageOf(step)} />)}
          </div>
          <p className="sr-only">Step {stageOf(step)} of 5</p>
        </>)}
      </header>

      <main className="flex-1 flex flex-col items-center justify-start px-5 sm:px-6 pt-6 pb-10 w-full max-w-lg mx-auto">

        {kioskOff && (
          <div className="my-auto w-full text-center space-y-6">
            <div className="w-24 h-24 rounded-[2rem] bg-slate-100 flex items-center justify-center mx-auto">
              <Moon className="w-12 h-12 text-slate-400" />
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">Not taking walk-ins</h1>
              <p className="text-slate-500 text-lg">
                {studioName} isn’t accepting walk-ins right now. You can still book a time online.
              </p>
            </div>
            <a
              href={`/book/${tenantId}`}
              className="inline-flex items-center justify-center gap-2 h-16 min-h-[44px] px-10 rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15"
            >
              Book an appointment <ArrowRight className="w-5 h-5" />
            </a>
          </div>
        )}

        {!kioskOff && step === 'welcome' && (doorOptions?.length || 0) > 1 && (
          <div className="my-auto w-full space-y-6 py-6">
            <div className="text-center space-y-2">
              <h1 className="text-4xl font-semibold tracking-tight">What brings you in?</h1>
              {floor && floor.open && <p className="text-slate-500">{floor.queueLength > 0 ? `${floor.queueLength} ahead in line · ${softWait(floor.estWaitMin || 5).toLowerCase()}` : 'No wait right now'}</p>}
              {closingWarning && <p className="text-sm font-medium text-amber-700">{closingWarning}</p>}
            </div>
            <div className="grid gap-3">
              {(doorOptions || []).map((o: any) => (
                <button key={o.id} type="button" onClick={() => pickDoor(o)} className="flex min-h-[72px] w-full items-center justify-between gap-4 rounded-3xl border-2 border-slate-200 bg-white px-6 py-4 text-left active:scale-[0.99] transition-transform">
                  <span><span className="block text-xl font-semibold">{o.label}</span>{o.hint && <span className="block text-sm text-slate-500">{o.hint}</span>}</span>
                  <ArrowRight className="h-6 w-6 shrink-0 text-slate-400" />
                </button>))}
              {doors.students && <button type="button" onClick={() => setStep('students')} className="flex min-h-[72px] w-full items-center justify-between gap-4 rounded-3xl border-2 border-slate-200 bg-white px-6 text-left">
                <span><span className="block text-xl font-semibold">Students: sign in for class</span><span className="block text-sm text-slate-500">Scan with your own phone</span></span><ArrowRight className="h-6 w-6 shrink-0 text-slate-400" /></button>}
            </div>
          </div>
        )}
        {!kioskOff && step === 'welcome' && doors.team && (
          <a href={`/timeclock/${tenantId}?from=kiosk`} className="fixed bottom-4 right-4 z-20 rounded-full px-4 py-2 text-[13px] font-semibold text-slate-400 hover:text-slate-600" aria-label="Team clock-in">Team</a>
        )}
        {step === 'students' && (
          <div className="w-full space-y-5 text-center">
            {needsEnable ? (<>
              <h1 className="text-3xl font-semibold tracking-tight">Student sign-in isn’t on for this device</h1>
              <p className="text-slate-500">A manager can turn it on once with their PIN.</p>
              <input value={mgrPin} onChange={(e) => setMgrPin(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" type="password" aria-label="Manager PIN" placeholder="••••" className="mx-auto block h-16 w-48 rounded-2xl border-2 border-slate-200 text-center text-3xl tracking-[0.5em]" />
              {enableErr && <p className="text-sm text-rose-600">{enableErr}</p>}
              <div className="flex justify-center gap-2"><button type="button" disabled={mgrPin.length !== 4} onClick={() => void enableDevice()} className="h-12 rounded-full bg-slate-900 px-6 text-[15px] font-semibold text-white disabled:opacity-40">Turn on</button>
                <button type="button" onClick={() => { setMgrPin(''); setEnableErr(''); setStep('welcome'); }} className="h-12 rounded-full px-4 text-[15px] text-slate-500">Back</button></div>
            </>) : (<>
              <h1 className="text-3xl font-semibold tracking-tight">{studentQr?.name ? `${studentQr.name} — ` : ''}sign in for class</h1>
              <div className="wk-qr mx-auto w-fit p-5">{studentQr ? <div aria-label="Scan to clock in or out" dangerouslySetInnerHTML={{ __html: studentQr.svg }} /> : <div className="flex h-72 w-72 items-center justify-center text-slate-400">{studentErr || 'Loading…'}</div>}</div>
              <p className="text-lg text-slate-600">Scan with your own phone, signed in with the email you enrolled with. The code changes every 30 seconds.</p>
              <button type="button" onClick={() => setStep('welcome')} className="h-12 rounded-full border-2 border-slate-200 px-6 text-[15px] font-semibold">Done</button>
            </>)}
          </div>
        )}

        {!kioskOff && step === 'welcome' && !((doorOptions?.length || 0) > 1) && (
          <button
            onClick={() => setStep('phone')}
            disabled={loading}
            className="my-auto w-full text-center space-y-8 py-10 active:scale-[0.99] transition-transform"
          >
            <div className="w-24 h-24 rounded-[2rem] bg-rose-100 flex items-center justify-center mx-auto">
              <Sparkles className="w-12 h-12 text-rose-500" />
            </div>
            <div className="space-y-3">
              <h1 className="text-4xl font-semibold tracking-tight">Tap to start</h1>
              <p className="text-slate-500 text-lg">Checking in, renting a space,<br />or just walking in &mdash; start here.</p>
              {closingWarning && (
                <div className="mt-3 flex items-center gap-2.5 bg-amber-50 border-2 border-amber-200 rounded-2xl px-4 py-3 text-left">
                  <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
                  <p className="text-sm text-amber-700 font-medium">{closingWarning}</p>
                </div>
              )}
            </div>
            {floor && floor.open && (
              <div className="flex items-center justify-center gap-2 text-sm text-slate-400">
                <Clock className="w-4 h-4" />
                <span>
                  {floor.queueLength > 0
                    ? `${floor.queueLength} ahead of you · ${softWait(floor.estWaitMin || 5).toLowerCase()}`
                    : 'No wait right now'}
                </span>
              </div>
            )}
            <div className="inline-flex items-center gap-2 h-16 min-h-[44px] px-10 rounded-full bg-slate-900 text-white text-lg font-semibold">
              {loading ? <Loader className="w-5 h-5 animate-spin" /> : <>Tap to start <ArrowRight className="w-5 h-5" /></>}
            </div>
          </button>
        )}

        {!kioskOff && step === 'door' && door && (
          <div className="w-full space-y-5">
            <div className="space-y-1.5">
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">{door.label}</h2>
              {door.hint && <p className="text-sm text-slate-500">{door.hint}</p>}
            </div>
            {door.intent === 'pickup' && (<>
              <input inputMode="numeric" value={doorOrder} onChange={(e) => setDoorOrder(e.target.value.replace(/[^0-9]/g, '').slice(0, 10))} placeholder="Order number" className="h-16 w-full rounded-2xl border-2 border-slate-200 px-5 text-xl" />
              <input inputMode="numeric" value={doorLast4} onChange={(e) => setDoorLast4(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))} placeholder="Last 4 digits of your phone" className="h-16 w-full rounded-2xl border-2 border-slate-200 px-5 text-xl" />
            </>)}
            {door.intent === 'renter' && (
              <div className="grid gap-2">
                {doorRenters === null && <p className="text-center text-slate-500"><Loader className="mr-2 inline h-4 w-4 animate-spin" />Loading…</p>}
                {(doorRenters || []).map((r: any) => (
                  <button key={r.id} type="button" onClick={() => setDoorRenterId(r.id)} aria-pressed={doorRenterId === r.id} className={`min-h-[60px] rounded-2xl border-2 px-5 text-left ${doorRenterId === r.id ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white'}`}>
                    <span className="block text-lg font-semibold">{r.name}</span>{r.business && <span className={`block text-sm ${doorRenterId === r.id ? 'text-white/70' : 'text-slate-500'}`}>{r.business}</span>}
                  </button>))}
                {doorRenters && !doorRenters.length && <p className="text-center text-slate-500">Please ask at the desk.</p>}
              </div>)}
            {door.intent !== 'pickup' && <input value={doorName} onChange={(e) => setDoorName(e.target.value.slice(0, 40))} placeholder="Your first name" autoComplete="off" className="h-16 w-full rounded-2xl border-2 border-slate-200 px-5 text-xl" />}
            {['tour', 'help', 'custom'].includes(door.intent) && <input value={doorNote} onChange={(e) => setDoorNote(e.target.value.slice(0, 200))} placeholder="Anything we should know? (optional)" autoComplete="off" className="h-14 w-full rounded-2xl border-2 border-slate-200 px-5 text-lg" />}
            {doorErr && <p role="alert" className="text-center font-medium text-red-600">{doorErr}</p>}
            <button type="button" disabled={doorBusy || (door.intent === 'pickup' ? !(doorOrder && doorLast4.length === 4) : door.intent === 'renter' ? !doorRenterId : false)} onClick={sendDoor}
              className="flex h-16 w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 text-lg font-semibold text-white disabled:opacity-40">
              {doorBusy ? <Loader className="h-5 w-5 animate-spin" /> : <>I’m here <ArrowRight className="h-5 w-5" /></>}
            </button>
            <button type="button" onClick={reset} className="w-full py-2 text-center text-slate-500">Start over</button>
          </div>
        )}
        {!kioskOff && step === 'doorDone' && (
          <div className="my-auto w-full space-y-6 py-10 text-center">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-[2rem] bg-emerald-100 text-emerald-600"><Check className="h-10 w-10" /></div>
            <p className="text-2xl font-semibold tracking-tight">{doorReply}</p>
            <button type="button" onClick={reset} className="min-h-[44px] px-6 text-slate-500">Done</button>
          </div>
        )}
        {!kioskOff && step === 'noBooking' && (
          <div className="w-full space-y-4 py-6 text-center">
            <h2 className="text-[30px] font-semibold leading-tight tracking-tight">We couldn’t find a booking for today</h2>
            <p className="text-slate-500">It may be under a different number.</p>
            <div className="grid gap-3 pt-2">
              <button type="button" onClick={() => { setPhone(''); setStep('phone'); }} className="h-16 rounded-2xl border-2 border-slate-200 text-lg font-semibold">Try another number</button>
              {(doorOptions || []).some((o: any) => o.intent === 'walkin') && <button type="button" onClick={() => { setDoor((doorOptions || []).find((o: any) => o.intent === 'walkin')); setStep(lookup?.found ? (lookup?.usual?.serviceId ? 'recognize' : 'service') : 'service'); }} className="h-16 rounded-2xl border-2 border-slate-200 text-lg font-semibold">Walk in instead</button>}
              {(doorOptions || []).some((o: any) => o.intent === 'help') && <button type="button" onClick={() => pickDoor((doorOptions || []).find((o: any) => o.intent === 'help'))} className="h-16 rounded-2xl bg-slate-900 text-lg font-semibold text-white">Get help at the desk</button>}
            </div>
          </div>
        )}

        {!kioskOff && step === 'phone' && (
          <div className="w-full space-y-6">
            <div className="space-y-1.5">
              <div className="w-16 h-16 rounded-2xl bg-rose-50 flex items-center justify-center mb-3">
                <Phone className="w-8 h-8 text-rose-500" />
              </div>
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">What’s your mobile number?</h2>
              <p className="text-sm text-slate-400">
                Been here before? We’ll pull up your usual. New here? This is how we’ll reach you when it’s your turn.
              </p>
            </div>
            {door?.intent === 'appointment' && (
              <div className="space-y-3 rounded-3xl bg-slate-50 p-4 text-center">
                <button type="button" onClick={() => { setCodeErr(''); setScanning(true); }} disabled={loading} className="h-12 w-full rounded-full border-2 border-slate-300 bg-white text-[16px] font-semibold text-slate-800">Scan the QR on your confirmation</button>
                {!codeMode ? (
                  <button type="button" onClick={() => { setCodeMode(true); setCodeErr(''); }} className="text-[15px] font-semibold text-slate-700 underline underline-offset-4">Booked with a different number? Use your confirmation code</button>
                ) : (<>
                  <p className="text-[15px] text-slate-600">Enter the code from your booking confirmation.</p>
                  <input value={bookingCode} onChange={(e) => setBookingCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))} inputMode="text" autoCapitalize="characters" aria-label="Confirmation code" placeholder="e.g. 7KQ4MP"
                    className="h-14 w-full rounded-2xl border-2 border-slate-200 bg-white text-center text-2xl font-semibold tracking-[0.3em]" />
                  {codeErr && <p className="text-sm text-rose-600">{codeErr}</p>}
                  <div className="flex justify-center gap-2">
                    <button type="button" disabled={loading || bookingCode.length < 4} onClick={() => void findBooking({ code: bookingCode })}
                      className="h-12 rounded-full bg-slate-900 px-6 text-[15px] font-semibold text-white disabled:opacity-40">Find my booking</button>
                    <button type="button" onClick={() => { setCodeMode(false); setBookingCode(''); setCodeErr(''); }} className="h-12 rounded-full px-4 text-[15px] text-slate-500">Use my number</button>
                  </div>
                </>)}
              </div>
            )}
            <div className="relative">
              <input
                value={phone}
                onChange={e => setPhone(formatPhone(e.target.value))}
                onKeyDown={e => { if (e.key === 'Enter') submitPhone(); }}
                placeholder="(555) 123-4567"
                inputMode="tel"
                autoComplete="off"
                autoFocus
                className="w-full h-20 min-h-[44px] px-5 rounded-2xl border-2 border-slate-200 bg-white text-center text-3xl font-semibold tracking-wide focus:border-rose-300 focus:outline-none"
              />
            </div>
            <button
              onClick={submitPhone}
              disabled={digitsOf(phone).length < 7}
              className="w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15 disabled:opacity-30 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
            >
              Continue <ArrowRight className="w-5 h-5" />
            </button>
            <button onClick={reset} className="w-full min-h-[44px] text-sm text-slate-400 py-1 flex items-center justify-center gap-1.5">
              <ArrowLeft className="w-4 h-4" /> Start over
            </button>
          </div>
        )}

        {!kioskOff && (step === 'looking' || step === 'options') && (
          <div className="my-auto text-center space-y-5 py-16">
            <Loader className="w-10 h-10 animate-spin text-rose-400 mx-auto" />
            <p className="text-lg font-medium text-slate-500">
              {step === 'looking' ? 'One moment…' : 'Checking who’s free…'}
            </p>
          </div>
        )}

        {!kioskOff && step === 'rejoin' && lookup?.leftToday && (
          <div className="w-full space-y-6">
            <div className="space-y-1.5">
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 flex items-center justify-center mb-3">
                <UserCheck className="w-8 h-8 text-emerald-600" />
              </div>
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">Welcome back{lookup.firstName ? `, ${lookup.firstName}` : ''}</h2>
              <p className="text-base text-slate-500">You were in line earlier today. Rejoin and everything you told us comes back with you.</p>
            </div>
            <div className="rounded-2xl border-2 border-slate-200 px-5 py-4 text-center">
              <p className="text-xl font-semibold">
                {lookup.leftToday.place ? `You’d be number ${lookup.leftToday.place}` : 'You’d be at the end of the line'}
                {Number(lookup.leftToday.waitMin) > 0 ? `, about ${lookup.leftToday.waitMin} minutes` : ''}.
              </p>
            </div>
            {rejoinErr && <p role="alert" className="text-sm text-amber-700 bg-amber-50 border-2 border-amber-100 rounded-xl px-4 py-3">{rejoinErr}</p>}
            <button type="button" onClick={rejoinLine} disabled={rejoinBusy}
              className="w-full min-h-[64px] rounded-2xl bg-slate-900 text-white text-lg font-semibold disabled:opacity-60">
              {rejoinBusy ? 'Rejoining' : 'Rejoin the line'}
            </button>
            <button type="button" onClick={() => setStep(lookup.usual?.serviceId ? 'recognize' : 'service')} disabled={rejoinBusy}
              className="w-full min-h-[56px] rounded-2xl border-2 border-slate-200 text-base font-semibold text-slate-700">
              Something’s different
            </button>
          </div>
        )}

        {!kioskOff && step === 'recognize' && lookup?.usual && (
          <div className="w-full space-y-6">
            <div className="space-y-1.5">
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 flex items-center justify-center mb-3">
                <UserCheck className="w-8 h-8 text-emerald-600" />
              </div>
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">
                Welcome back{lookup.firstName ? `, ${lookup.firstName}` : ''}
              </h2>
              <p className="text-sm text-slate-400">
                {lookup.usual.lastVisit
                  ? `You were in ${lastVisitLabel(lookup.usual.lastVisit)}.`
                  : 'Good to see you again.'}
              </p>
            </div>

            <button
              onClick={() => {
                const svc = services.find((s: any) => s.id === lookup.usual.serviceId)
                  || { id: lookup.usual.serviceId, name: lookup.usual.serviceName, duration: lookup.usual.durationMin };
                chooseService(svc, lookup.usual.staffAvailableToday ? lookup.usual.staffId : null);
              }}
              className="w-full text-left p-5 rounded-2xl border-2 border-slate-900 bg-slate-900 text-white active:scale-[0.99] transition-all"
            >
              <p className="text-[13px] font-semibold text-slate-400">Same as last time</p>
              <p className="text-xl font-semibold mt-1.5">{lookup.usual.serviceName || 'Your usual'}</p>
              {lookup.usual.staffFirstName && (
                <p className="text-sm text-slate-300 mt-1 flex items-center gap-1.5">
                  <Star className="w-3.5 h-3.5" />
                  with {lookup.usual.staffFirstName}
                  {lookup.usual.staffAvailableToday === false && ' — not in today, we’ll find you someone'}
                </p>
              )}
              <span className="mt-4 inline-flex items-center gap-2 text-sm font-semibold">
                Yes, that please <ArrowRight className="w-4 h-4" />
              </span>
            </button>

            <button
              onClick={() => setStep('service')}
              className="w-full min-h-[44px] h-14 rounded-2xl border-2 border-slate-200 bg-white text-base font-semibold text-slate-700 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
            >
              Something else today <ChevronRight className="w-4 h-4" />
            </button>
            <button onClick={reset} className="w-full min-h-[44px] text-sm text-slate-400 py-1 flex items-center justify-center gap-1.5">
              <ArrowLeft className="w-4 h-4" /> Not you? Start over
            </button>
          </div>
        )}

        {!kioskOff && step === 'service' && (
          <div className="w-full space-y-5">
            <div className="space-y-1">
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">What are we doing today?</h2>
              <p className="text-sm text-slate-400">Tap a service</p>
            </div>
            <div className="space-y-2.5 max-h-[55dvh] overflow-y-auto pr-1">
              {services.length === 0 && (
                <p className="text-center text-sm text-slate-400 py-10 border border-dashed rounded-2xl">
                  No walk-in services are set up yet. Please ask us.
                </p>
              )}
              {services.map((s: any) => (
                <button
                  key={s.id}
                  onClick={() => chooseService(s, null)}
                  className="w-full min-h-[44px] flex items-center gap-4 p-5 rounded-2xl border-2 border-slate-100 bg-white text-left hover:border-rose-200 active:scale-[0.99] transition-all"
                >
                  <div className="w-11 h-11 rounded-xl bg-rose-50 text-rose-500 flex items-center justify-center shrink-0">
                    <Scissors className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-lg truncate">{s.name}</p>
                    <p className="text-sm text-slate-400">{s.duration ? `${s.duration} minutes` : ''}</p>
                  </div>
                  <span className="text-xl font-semibold text-slate-700 shrink-0">{fmtPrice(s.price)}</span>
                </button>
              ))}
            </div>
            <button onClick={reset} className="w-full min-h-[44px] text-sm text-slate-400 py-2 flex items-center justify-center gap-1.5">
              <ArrowLeft className="w-4 h-4" /> Start over
            </button>
          </div>
        )}

        {!kioskOff && step === 'provider' && (
          <div className="w-full space-y-5">
            <div className="space-y-1">
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">Anyone in mind?</h2>
              <p className="text-sm text-slate-400">
                {options?.serviceName || service?.name}
                {options?.durationMin ? ` · about ${options.durationMin} minutes` : ''}
              </p>
            </div>

            {chosen && !chosen.readyNow && (
              <div className="w-full rounded-2xl border-2 border-amber-200 bg-amber-50/70 p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <Hourglass className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {chosen.firstName} is with someone right now
                    </p>
                    <p className="text-sm text-slate-600 mt-0.5">
                      You can wait for {chosen.firstName}, or take whoever is free first. Either way you keep your place in line.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => confirmWaitFor(chosen)}
                  className="w-full min-h-[44px] h-16 rounded-2xl bg-slate-900 text-white font-semibold active:scale-[0.99] transition-all flex items-center justify-between px-5"
                >
                  <span className="flex items-center gap-2"><Star className="w-4 h-4" /> Wait for {chosen.firstName}</span>
                  <span className="text-sm font-medium text-slate-300">{softWait(chosen.estWaitMin)}</span>
                </button>
                <button
                  onClick={takeNextAvailable}
                  className="w-full min-h-[44px] h-16 rounded-2xl border-2 border-slate-300 bg-white font-semibold text-slate-800 active:scale-[0.99] transition-all flex items-center justify-between px-5"
                >
                  <span className="flex items-center gap-2"><Sparkles className="w-4 h-4 text-rose-500" /> Next available</span>
                  <span className="text-sm font-medium text-slate-400">
                    {nextAvail?.readyNow ? 'Ready now' : softWait(nextAvail?.estWaitMin)}
                  </span>
                </button>
                <button
                  onClick={() => setChosen(null)}
                  className="w-full min-h-[44px] text-sm text-slate-500 py-1 flex items-center justify-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" /> Pick someone else
                </button>
              </div>
            )}

            {!chosen && (
              <>
                <button
                  onClick={takeNextAvailable}
                  className="w-full flex items-center gap-4 p-5 rounded-2xl border-2 border-slate-900 bg-slate-900 text-white text-left active:scale-[0.99] transition-all min-h-[44px]"
                >
                  <div className="w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-lg">Next available</p>
                    <p className="text-sm text-slate-300">
                      {nextAvail?.readyNow
                        ? `${nextAvail.providerFirstName || 'Someone'} can take you now`
                        : softWait(nextAvail?.estWaitMin)}
                    </p>
                  </div>
                  <ArrowRight className="w-5 h-5 shrink-0" />
                </button>

                {providerList.length > 0 && (
                  <p className="text-center text-sm font-medium text-slate-400 pt-1">
                    Or ask for someone
                  </p>
                )}

                <div className="space-y-2.5 max-h-[42dvh] overflow-y-auto pr-1">
                  {providerList.map((p: ProviderOption) => {
                    const isUsual = !!lookup?.usual?.staffId && String(lookup.usual.staffId) === String(p.id);
                    return (
                      <button
                        key={p.id}
                        onClick={() => pickProvider(p)}
                        className="w-full min-h-[44px] flex items-center gap-4 p-4 rounded-2xl border-2 border-slate-100 bg-white text-left hover:border-rose-200 active:scale-[0.99] transition-all"
                      >
                        <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 overflow-hidden">
                          {p.avatarUrl
                            ? <img src={p.avatarUrl} alt="" className="w-full h-full object-cover" />
                            : <span className="text-base font-semibold">{(p.firstName || '?').slice(0, 1)}</span>}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-lg truncate flex items-center gap-1.5">
                            {p.firstName || p.name}
                            {isUsual && <Star className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                          </p>
                          <p className="text-sm text-slate-400 truncate">
                            {p.readyNow ? 'Free now' : 'With someone now'}
                            {p.title ? ` · ${p.title}` : ''}
                          </p>
                        </div>
                        {p.readyNow
                          ? <span className="text-[13px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1 shrink-0">Free</span>
                          : <span className="text-sm font-medium text-slate-400 shrink-0">{shortWait(p.estWaitMin)}</span>}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <button onClick={() => setStep('service')} className="w-full min-h-[44px] text-sm text-slate-400 py-1 flex items-center justify-center gap-1.5">
              <ArrowLeft className="w-4 h-4" /> Back
            </button>
          </div>
        )}

        {!kioskOff && step === 'details' && service && (
          <div className="w-full space-y-6">
            <div className="space-y-1">
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">Almost there</h2>
              <p className="text-sm text-slate-400">
                {options?.serviceName || service.name}
                {chosen?.firstName ? ` · with ${chosen.firstName}` : ''}
              </p>
            </div>

            {options?.needsFrontDesk && (
              <div className="rounded-2xl border-2 border-amber-100 bg-amber-50/60 px-5 py-4 flex items-start gap-3">
                <UserCheck className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-sm text-amber-900">
                  You&rsquo;re joining the walk-in queue now. Our front desk will match you with the right person for this service.
                </p>
              </div>
            )}

            {!needsName && (
              <div className="rounded-2xl border-2 border-emerald-100 bg-emerald-50/60 px-5 py-4 flex items-center gap-3">
                <UserCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                <p className="text-sm text-emerald-800">
                  We have you as <span className="font-semibold">{name || 'a returning guest'}</span>.
                </p>
              </div>
            )}

            <div className="space-y-4">
              {needsName && (
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-slate-500 px-1">Your first &amp; last name</label>
                  <div className="relative">
                    <User className="w-5 h-5 text-slate-300 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
                      value={name}
                      onChange={e => setName(e.target.value)}
                      placeholder="Jordan Lee"
                      autoComplete="off"
                      className="w-full h-16 min-h-[44px] pl-12 pr-4 rounded-2xl border-2 border-slate-200 bg-white text-xl font-medium focus:border-rose-300 focus:outline-none"
                    />
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-500 px-1">
                  Email <span className="text-slate-300 font-normal">— optional, for your receipt</span>
                </label>
                <div className="relative">
                  <Mail className="w-5 h-5 text-slate-300 absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="you@email.com"
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    className="w-full h-16 min-h-[44px] pl-12 pr-12 rounded-2xl border-2 border-slate-200 bg-white text-lg font-medium focus:border-rose-300 focus:outline-none"
                  />
                  {looksLikeEmail(email) && (
                    <Check className="w-5 h-5 text-emerald-500 absolute right-4 top-1/2 -translate-y-1/2" />
                  )}
                </div>
              </div>
              {addOnsFor(service, addOnCatalog).length > 0 && (
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-500 px-1">Add to your {String(service.name || 'service').toLowerCase()}</label>
                  <AddOnChips label="Add-ons" list={addOnsFor(service, addOnCatalog)} picked={addOnIds} onFlip={(id) => setAddOnIds((l) => flip(l, id))} />
                  {addOnIds.length > 0 && (() => { const picked = addOnCatalog.filter((a: any) => addOnIds.includes(String(a.id))); const price = seatPrice(service, picked);
                    return <p className="px-1 text-sm text-slate-500">All together, about {seatMinutes(service, picked)} minutes{price > 0 ? `, ${fmtPrice(price)}` : ''}.</p>; })()}
                </div>
              )}
              {services.length > 1 && (
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-500 px-1">Another service at the same time?</label>
                  <select value={also.serviceId} onChange={(e) => setAlso({ serviceId: e.target.value, addOnIds: [] })} aria-label="Another service at the same time"
                    className="w-full h-14 min-h-[44px] px-4 rounded-2xl border-2 border-slate-200 bg-white text-base font-medium focus:border-rose-300 focus:outline-none">
                    <option value="">No, just this</option>
                    {services.filter((sv: any) => sv.id !== service.id).map((sv: any) => <option key={sv.id} value={sv.id}>{sv.name}</option>)}
                  </select>
                  {also.serviceId && (() => { const sv = services.find((x: any) => x.id === also.serviceId);
                    return <>
                      <p className="px-1 text-sm text-slate-500">A second person does it side by side, so each part has its own place in line. The team sees both are yours.</p>
                      <AddOnChips label="Add-ons for your second service" list={addOnsFor(sv, addOnCatalog)} picked={also.addOnIds} onFlip={(id) => setAlso((a) => ({ ...a, addOnIds: flip(a.addOnIds, id) }))} />
                    </>; })()}
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-500 px-1">How many in your party?</label>
                <div className="grid grid-cols-6 gap-1.5">
                  {GROUP_CHOICES.map(n => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => chooseGroupSize(n)}
                      className={cn(
                        'h-14 min-h-[44px] rounded-2xl border-2 text-lg font-semibold transition-all active:scale-95',
                        groupSize === n
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-600',
                      )}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {outstandingFormIds.length > 0 ? (
              <div className="rounded-2xl border-2 border-slate-100 bg-slate-50 px-5 py-4 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" />
                <p className="text-sm text-slate-600">
                  {groupSize > 1
                    ? 'Who’s with you next, then one quick form to sign — and then you’re in line.'
                    : 'One quick form to sign next — it takes a moment and then you’re in line.'}
                </p>
              </div>
            ) : groupSize > 1 ? (
              /* Without this the button just says "Next" and nothing says next
                 to what. A party expects to be put in line on this tap. */
              <div className="rounded-2xl border-2 border-slate-100 bg-slate-50 px-5 py-4 flex items-start gap-3">
                <Users className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" />
                <p className="text-sm text-slate-600">
                  Who’s with you next, so everyone gets their own ticket — and then you’re in line.
                </p>
              </div>
            ) : null}

            <button
              onClick={afterDetails}
              disabled={!name.trim()}
              className="w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15 disabled:opacity-30 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
            >
              {groupSize > 1 ? 'Next' : outstandingFormIds.length > 0 ? 'Next' : 'Put me in line'} <ArrowRight className="w-5 h-5" />
            </button>
            <button
              onClick={() => setStep('provider')}
              className="w-full min-h-[44px] text-sm text-slate-400 py-1 flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" /> Back
            </button>
          </div>
        )}

        {!kioskOff && step === 'party' && (
          <div className="w-full space-y-6">
            <div className="space-y-1">
              <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mb-2">
                <Users className="w-8 h-8 text-slate-600" />
              </div>
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">Who’s with you?</h2>
              <p className="text-sm text-slate-400">
                Party of {groupSize}: you plus {groupSize - 1}. Each person picks their own service, add-ons and who they’d like, or whoever’s free first.
              </p>
            </div>

            <div className="space-y-5">
              {guests.map((g, i) => (
                <div key={i} className="space-y-2">
                  <label className="text-sm font-medium text-slate-500 px-1">
                    Guest {i + 2} of {groupSize}
                  </label>
                  <div className="relative">
                    <User className="w-5 h-5 text-slate-300 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
                      value={g.name}
                      onChange={e => setGuestField(i, 'name', e.target.value)}
                      placeholder="First and last name"
                      autoComplete="off"
                      className="w-full h-16 min-h-[44px] pl-12 pr-4 rounded-2xl border-2 border-slate-200 bg-white text-xl font-medium focus:border-rose-300 focus:outline-none"
                    />
                  </div>
                  <input
                    value={g.contact}
                    onChange={e => setGuestField(i, 'contact', e.target.value)}
                    placeholder="Mobile or email — optional"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    className="w-full h-14 min-h-[44px] px-4 rounded-2xl border-2 border-slate-200 bg-white text-base font-medium focus:border-rose-300 focus:outline-none"
                  />
                  <select value={g.serviceId || ''} onChange={e => setGuestField(i, 'serviceId', e.target.value)} aria-label={`Guest ${i + 2}'s service`}
                    className="w-full h-14 min-h-[44px] px-4 rounded-2xl border-2 border-slate-200 bg-white text-base font-medium focus:border-rose-300 focus:outline-none">
                    <option value="">{service?.name ? `Same as you — ${service.name}` : 'Same as you'}</option>
                    {services.filter((sv: any) => sv.id !== service?.id).map((sv: any) => <option key={sv.id} value={sv.id}>{sv.name}</option>)}
                  </select>
                  {(() => { const gs = services.find((sv: any) => sv.id === (g.serviceId || service?.id)) || service;
                    return <AddOnChips label={`Guest ${i + 2}’s add-ons`} list={addOnsFor(gs, addOnCatalog)} picked={g.addOnIds || []} onFlip={(id) => setGuestField(i, 'addOnIds', flip(g.addOnIds || [], id))} />; })()}
                  {providerList.length > 0 && (!g.serviceId || g.serviceId === service?.id) && (
                    <select value={g.preferredStaffId || ''} onChange={e => setGuestField(i, 'preferredStaffId', e.target.value)} aria-label={`Who guest ${i + 2} would like`}
                      className="w-full h-14 min-h-[44px] px-4 rounded-2xl border-2 border-slate-200 bg-white text-base font-medium focus:border-rose-300 focus:outline-none">
                      <option value="">Anyone who’s free first</option>
                      {providerList.map((p) => <option key={p.id} value={p.id}>{p.readyNow ? `${p.firstName}, free now` : `${p.firstName}, about ${Math.max(5, Number(p.estWaitMin) || 0)} minutes`}</option>)}
                    </select>
                  )}
                </div>
              ))}
            </div>

            <div className="rounded-2xl border-2 border-slate-100 bg-slate-50 px-5 py-4 flex items-start gap-3">
              <Ticket className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" />
              <p className="text-sm text-slate-600">
                A ticket prints for each name you give us. Leave a row blank if
                they’d rather give their details at the desk — you’ll still be
                down as a party of {groupSize}.
              </p>
            </div>

            <button
              onClick={requirementsThenJoin}
              className="w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
            >
              {outstandingFormIds.length > 0 ? 'Next' : 'Put us in line'} <ArrowRight className="w-5 h-5" />
            </button>
            <button
              onClick={() => setStep('details')}
              className="w-full min-h-[44px] text-sm text-slate-400 py-1 flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" /> Back
            </button>
          </div>
        )}

        {!kioskOff && step === 'consent' && (
          <div className="w-full space-y-5">
            <div className="space-y-1.5">
              <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mb-2">
                <ShieldCheck className="w-8 h-8 text-slate-600" />
              </div>
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">
                {forms.length > 1 ? 'A couple of quick forms' : 'One quick form'}
              </h2>
              <p className="text-sm text-slate-400">
                {options?.serviceName || service?.name} needs this on file before we start.
              </p>
            </div>

            <div className="space-y-4 max-h-[52dvh] overflow-y-auto pr-1">
              {forms.map((f: any) => (
                <div key={f.id} className="rounded-2xl border-2 border-slate-100 bg-white p-5 space-y-4">
                  <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                    <PenLine className="w-4 h-4 text-rose-500 shrink-0" />
                    <h3 className="text-base font-semibold leading-tight">{f.title}</h3>
                  </div>

                  {(Array.isArray(f.fields) ? f.fields : []).map((fl: any) => (
                    <FormFieldRenderer
                      key={fl.id}
                      field={fl}
                      value={answers[f.id]?.[fl.id]}
                      onChange={(val: any) =>
                        setAnswers(prev => ({ ...prev, [f.id]: { ...(prev[f.id] || {}), [fl.id]: val } }))
                      }
                    />
                  ))}

                  {f.requiresGuardianSignature && (
                    <div className="pt-3 border-t border-dashed border-slate-200 space-y-2.5">
                      <p className="text-[13px] font-semibold text-amber-700">
                        Parent or guardian
                      </p>
                      <input
                        value={guardians[f.id]?.name || ''}
                        onChange={e =>
                          setGuardians(prev => ({
                            ...prev,
                            [f.id]: { name: e.target.value, relationship: prev[f.id]?.relationship || '' },
                          }))
                        }
                        placeholder="Guardian full name"
                        className="w-full h-14 min-h-[44px] px-4 rounded-xl border-2 border-slate-200 bg-white text-base focus:border-rose-300 focus:outline-none"
                      />
                      <input
                        value={guardians[f.id]?.relationship || ''}
                        onChange={e =>
                          setGuardians(prev => ({
                            ...prev,
                            [f.id]: { name: prev[f.id]?.name || '', relationship: e.target.value },
                          }))
                        }
                        placeholder="Relationship to guest"
                        className="w-full h-14 min-h-[44px] px-4 rounded-xl border-2 border-slate-200 bg-white text-base focus:border-rose-300 focus:outline-none"
                      />
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setAccepted(prev => ({ ...prev, [f.id]: !prev[f.id] }))}
                    className={cn(
                      'w-full min-h-[44px] flex items-start gap-3 p-4 rounded-xl border-2 text-left transition-all active:scale-[0.99]',
                      accepted[f.id] ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-white',
                    )}
                  >
                    <span
                      className={cn(
                        'w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 mt-0.5',
                        accepted[f.id] ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-400',
                      )}
                    >
                      {accepted[f.id] && <Check className="w-4 h-4" />}
                    </span>
                    <span className="text-sm font-medium text-slate-700">
                      I have read and agree to {f.title}.
                    </span>
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-slate-500 px-1">Type your name to sign</label>
              <input
                value={signature}
                onChange={e => setSignature(e.target.value)}
                placeholder={name || 'Your full name'}
                autoComplete="off"
                className="w-full h-16 min-h-[44px] px-4 rounded-2xl border-2 border-slate-200 bg-white text-xl focus:border-rose-300 focus:outline-none"
                style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
              />
              <p className="text-[11px] text-slate-400 px-1">
                Signed today at the kiosk. Valid for 18 months, so you won’t be asked again next time.
              </p>
            </div>

            {consentError && (
              <p className="text-sm text-rose-600 flex items-center gap-1.5 px-1">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {consentError}
              </p>
            )}

            <button
              onClick={submitConsent}
              className="w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
            >
              Sign and get in line <ArrowRight className="w-5 h-5" />
            </button>
            <button onClick={() => setStep('details')} className="w-full min-h-[44px] text-sm text-slate-400 py-1 flex items-center justify-center gap-1.5">
              <ArrowLeft className="w-4 h-4" /> Back
            </button>
          </div>
        )}

        {!kioskOff && step === 'patch' && (
          <div className="w-full space-y-6">
            <div className="text-center space-y-2">
              <div className="w-20 h-20 rounded-[1.75rem] bg-amber-50 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-10 h-10 text-amber-500" />
              </div>
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">This one needs a patch test</h2>
              <p className="text-slate-500">
                {options?.serviceName || service?.name} needs a patch test at least 24 hours beforehand, and we don’t
                have a recent one on file for you.
              </p>
              <p className="text-sm text-slate-400">
                If you’ve had one done here in the last {patchInfo?.validityMonths || 6} months, the front desk can
                confirm it and we’ll get you straight in.
              </p>
            </div>

            <button
              onClick={() => join(true)}
              className="w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
            >
              I’ve had one — get in line <ArrowRight className="w-5 h-5" />
            </button>
            <p className="text-center text-[11px] text-slate-400 px-4">
              Your provider will confirm this with you before starting.
            </p>
            <button onClick={() => setStep('service')} className="w-full min-h-[44px] h-14 rounded-2xl border-2 border-slate-200 bg-white text-base font-semibold text-slate-700 flex items-center justify-center gap-2 active:scale-[0.99] transition-all">
              Pick a different service
            </button>
            <button onClick={reset} className="w-full min-h-[44px] text-sm text-slate-400 py-1 flex items-center justify-center gap-1.5">
              <ArrowLeft className="w-4 h-4" /> Start over
            </button>
          </div>
        )}

        {!kioskOff && step === 'placing' && (
          <div className="my-auto text-center space-y-5 py-16">
            <Loader className="w-10 h-10 animate-spin text-rose-400 mx-auto" />
            <p className="text-lg font-medium text-slate-500">Adding you to the line…</p>
          </div>
        )}

        {!kioskOff && step === 'success' && result && (
          <div className="w-full text-center space-y-6">
            <div className="w-24 h-24 rounded-[2rem] bg-emerald-50 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-12 h-12 text-emerald-500" />
            </div>
            <div className="space-y-2">
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">
                You’re in line{firstNameOf(name) ? `, ${firstNameOf(name)}` : ''}
              </h2>
              <p className="text-lg text-slate-500">
                {result.rejoined
                  ? (result.oldPlace ? 'Welcome back. You’re in your old place, with everything as it was.' : 'Welcome back. You’re at the end of the line, with everything as it was.')
                  : result.alreadyInLine
                  ? 'You were already on the list — you’re all set.'
                  : result.needsFrontDesk
                  ? 'You’re on the list. Please say hello at the front desk so we can match you with the right provider.'
                  : result.waitingForRequested
                    ? <><span className="font-semibold text-slate-800">{firstNameOf(result.staffName)}</span> will come get you as soon as they’re free.</>
                    : result.staffName
                      ? <><span className="font-semibold text-slate-800">{firstNameOf(result.staffName)}</span> has you — have a seat and they’ll come get you.</>
                      : 'Have a seat — the next provider free will come get you.'}
              </p>
            </div>

            {result.needsFrontDesk && (
              <p className="text-sm text-slate-700 bg-slate-50 border-2 border-slate-200 rounded-xl px-4 py-3 flex items-start gap-2 text-left">
                <User className="w-4 h-4 shrink-0 mt-0.5" />
                You’re in the queue. A team member will assign your provider in person, so we
                haven’t put a time on this one yet.
              </p>
            )}
            {result.preferredUnavailable && (
              <p className="text-sm text-amber-700 bg-amber-50 border-2 border-amber-100 rounded-xl px-4 py-3">
                The provider you asked for isn’t taking walk-ins right now, so we’ve put you with the next available.
              </p>
            )}
            {result.patchTestWarning && (
              <p className="text-sm text-amber-700 bg-amber-50 border-2 border-amber-100 rounded-xl px-4 py-3 flex items-start gap-2 text-left">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                Your provider will check the patch test with you before starting.
              </p>
            )}
            {result.capacityWarning && (
              <p className="text-sm text-amber-700 bg-amber-50 border-2 border-amber-100 rounded-xl px-4 py-3 flex items-start gap-2 text-left">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                {result.capacityWarning}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border-2 border-slate-100 bg-white px-4 py-5">
                <p className="text-[13px] font-medium text-slate-400">Your spot</p>
                <p className="text-3xl font-semibold mt-1">#{Number(result.position) || 1}</p>
                <p className="text-xs text-slate-400 mt-0.5">in line</p>
              </div>
              <div className="rounded-2xl border-2 border-slate-100 bg-white px-4 py-5">
                <p className="text-[13px] font-medium text-slate-400">Wait</p>
                <p className="text-xl font-semibold mt-1 leading-tight">{waitLine}</p>
                {waitLine !== 'Ready for you now' && (
                  <p className="text-xs text-slate-400 mt-0.5">roughly</p>
                )}
              </div>
            </div>

            {(result.shortCode || qrMarkup) && (
              <div className="rounded-2xl border-2 border-slate-900 bg-white p-5 space-y-4">
                {result.shortCode && (
                  <div>
                    <p className="text-[13px] font-medium text-slate-400">Your code</p>
                    <p className="text-3xl font-semibold tracking-[0.2em] mt-1 font-mono">
                      {String(result.shortCode).toUpperCase()}
                    </p>
                  </div>
                )}
                {qrMarkup && (
                  <>
                    <div
                      className="wk-qr mx-auto flex w-fit items-center justify-center p-2.5"
                      aria-hidden="true"
                      dangerouslySetInnerHTML={{ __html: qrMarkup }}
                    />
                    <p className="text-sm text-slate-500 flex items-center justify-center gap-2 flex-wrap">
                      <Coffee className="w-4 h-4 text-rose-500 shrink-0" />
                      Scan to follow your visit and order from the lounge
                    </p>
                  </>
                )}
              </div>
            )}

            {result.messageSent && (
              <p className="text-sm text-slate-500 flex items-center justify-center gap-2">
                {result.messageChannel === 'email'
                  ? <Mail className="w-4 h-4 text-slate-400 shrink-0" />
                  : <BellRing className="w-4 h-4 text-slate-400 shrink-0" />}
                {result.messageChannel === 'email'
                  ? 'We’ve emailed you your place in line'
                  : 'We’ve texted you your place in line'}
              </p>
            )}

            {ticketPeople.length > 1 && (
              <div className="rounded-2xl border-2 border-slate-100 bg-white text-left divide-y divide-slate-100">
                <div className="px-4 py-3 flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-500 shrink-0" />
                  <p className="text-sm font-semibold text-slate-700">Your party — a ticket each</p>
                </div>
                {ticketPeople.map((g: any, i: number) => (
                  <div key={String(g.checkInToken || g.walkInId || i)} className="px-4 py-3 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-slate-800 truncate">
                          {firstNameOf(g.name) || `Guest ${i + 1}`}{g.sameGuest ? ', second service' : ''}
                        </p>
                        {printedKeys.includes(ticketKey(g, i)) && (
                          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-600 shrink-0">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />Printed
                          </span>
                        )}
                      </div>
                      {g.serviceWords && <p className="text-xs text-slate-600 truncate">{g.serviceWords}</p>}
                      <p className="text-xs text-slate-500 truncate">
                        {g.assigned
                          ? `${firstNameOf(g.staffName) || 'A provider'} is ready now`
                          : g.needsFrontDesk
                            ? 'The desk will match them with a provider'
                            : g.waitingFor
                              ? `Number ${Number(g.position) || i + 1}, waiting for ${g.waitingFor}, ${softWait(g.estWaitMin)}`
                              : `#${Number(g.position) || i + 1} in line · ${softWait(g.estWaitMin)}`}
                      </p>
                      {g.shortCode && (
                        <p className="text-xs font-mono tracking-[0.18em] text-slate-400 mt-0.5">
                          {String(g.shortCode).toUpperCase()}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => handlePrintOne(g, i)}
                      className="h-11 min-h-[44px] px-3 rounded-xl border-2 border-slate-200 text-xs font-semibold text-slate-600 active:scale-95 transition-all flex items-center gap-1.5 shrink-0"
                    >
                      <Printer className="w-4 h-4" /> Ticket
                    </button>
                  </div>
                ))}
              </div>
            )}

            {Number(result.guestsSkipped) > 0 && (
              <p className="text-sm text-amber-700 bg-amber-50 border-2 border-amber-100 rounded-xl px-4 py-3 flex items-start gap-2 text-left">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                {Number(result.guestsSkipped) === 1
                  ? 'One name we couldn’t add — they may already be in line. Please check with the front desk.'
                  : `${Number(result.guestsSkipped)} names we couldn’t add — they may already be in line. Please check with the front desk.`}
              </p>
            )}

            <button
              onClick={handlePrint}
              className="w-full h-16 min-h-[44px] rounded-2xl border-2 border-slate-900 bg-white text-lg font-semibold text-slate-900 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
            >
              <Printer className="w-5 h-5" />
              {allTicketsPrinted
                ? 'Print again'
                : ticketPeople.length > 1
                  ? `Print all ${ticketPeople.length} tickets`
                  : 'Print my ticket'}
            </button>
            {printError && (
              <p className="text-sm text-rose-600 flex items-start gap-1.5 text-left px-1">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {printError}
              </p>
            )}
            {checkInUrl && (
              <a
                href={checkInUrl}
                className="w-full h-14 min-h-[44px] rounded-2xl bg-slate-900 text-white font-semibold flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
              >
                <Ticket className="w-5 h-5" /> Open my waiting screen
              </a>
            )}

            {groupSize > 1 && (
              <p className="text-sm text-slate-400">
                Party of {Number(result.groupSize) || groupSize} — let the front desk know if that changes.
              </p>
            )}

            <div className="flex items-center justify-center gap-1.5 text-sm text-slate-400">
              <Clock className="w-4 h-4" />
              <span>This screen resets itself for the next guest</span>
            </div>
            <button onClick={reset} className="mx-auto flex items-center gap-2 h-12 min-h-[44px] px-6 rounded-xl border-2 border-slate-200 text-sm font-medium text-slate-500 active:scale-95 transition-all">
              <RotateCcw className="w-4 h-4" /> Done — next guest
            </button>
          </div>
        )}

        {!kioskOff && step === 'checkin' && lookup?.appointmentToday && (
          <div className="w-full text-center space-y-6">
            <div className="w-24 h-24 rounded-[2rem] bg-emerald-50 flex items-center justify-center mx-auto">
              <UserCheck className="w-12 h-12 text-emerald-500" />
            </div>
            <div className="space-y-3">
              <h1 className="text-3xl font-semibold tracking-tight">
                {name ? `Hi ${name}` : 'Welcome back'}
              </h1>
              <p className="text-slate-500 text-lg">
                You have a booking today at{' '}
                <span className="font-semibold text-slate-900">{aptTimeLabel}</span>.
              </p>
              {lookup.appointmentToday.alreadyArrived && (
                <p className="text-emerald-600 text-base font-medium">You&rsquo;re already checked in — have a seat.</p>
              )}
              {!lookup.appointmentToday.checkInOpen && lookup.appointmentToday.earlyByMin > 0 && (
                <p className="text-slate-400 text-base">
                  You&rsquo;re a little early. Check-in opens 45 minutes before.
                </p>
              )}
            </div>

            {lookup.appointmentToday.checkInOpen && !lookup.appointmentToday.alreadyArrived && (
              <>{Number(lookup.appointmentToday.partyOthers) > 0 && (
              <button onClick={() => void confirmCheckIn(true)} disabled={loading}
                className="w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15">
                Check in all {Number(lookup.appointmentToday.partyOthers) + 1} of us
              </button>)}
              <button
                onClick={() => void confirmCheckIn(false)}
                disabled={loading}
                className={Number(lookup.appointmentToday.partyOthers) > 0 ? "w-full h-14 min-h-[44px] rounded-2xl border-2 border-slate-200 bg-white text-base font-semibold text-slate-700 flex items-center justify-center gap-2" : "w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15 flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-60"}
              >
                {loading ? <Loader className="w-5 h-5 animate-spin" /> : <>{Number(lookup.appointmentToday.partyOthers) > 0 ? 'Just me' : 'Check in'} <ArrowRight className="w-5 h-5" /></>}
              </button></>
            )}

            <button
              onClick={() => setStep('service')}
              className="w-full min-h-[44px] h-14 rounded-2xl border-2 border-slate-200 bg-white text-base font-semibold text-slate-700 flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
            >
              <Sparkles className="w-4 h-4" /> Something else today
            </button>

            <button onClick={reset} className="w-full min-h-[44px] text-sm text-slate-400 py-1">
              Not you? Start over
            </button>
          </div>
        )}

        {!kioskOff && step === 'booth' && lookup?.boothToday && (
          <div className="w-full text-center space-y-6">
            <div className="w-24 h-24 rounded-[2rem] bg-indigo-50 flex items-center justify-center mx-auto">
              <Ticket className="w-12 h-12 text-indigo-500" />
            </div>
            <div className="space-y-3">
              <h1 className="text-3xl font-semibold tracking-tight">
                {name ? `Hi ${name}` : 'Welcome'}
              </h1>
              <p className="text-slate-500 text-lg">
                <span className="font-semibold text-slate-900">{lookup.boothToday.boothName}</span>
                {boothSlotLabel ? <> &middot; {boothSlotLabel}</> : null}
              </p>
              {lookup.boothToday.checkedIn && (
                <p className="text-emerald-600 text-base font-medium">Your session is already running.</p>
              )}
            </div>

            {!lookup.boothToday.checkedIn && (
              <button
                onClick={confirmBooth}
                disabled={loading}
                className="w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15 flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-60"
              >
                {loading ? <Loader className="w-5 h-5 animate-spin" /> : <>I&rsquo;m here <ArrowRight className="w-5 h-5" /></>}
              </button>
            )}

            <button onClick={reset} className="w-full min-h-[44px] text-sm text-slate-400 py-1">
              Not you? Start over
            </button>
          </div>
        )}

        {!kioskOff && step === 'eventPick' && (
          <div className="w-full space-y-6 text-center">
            <h1 className="text-3xl font-semibold tracking-tight">Which are you here for?</h1>
            <div className="grid gap-3">{eventChoices.map((c) => (
              <button key={c.eventId} type="button" disabled={loading} onClick={() => void arriveEvent(c.eventId)} className="flex min-h-[72px] w-full items-center justify-between gap-4 rounded-3xl border-2 border-slate-200 bg-white px-6 text-left disabled:opacity-50">
                <span className="text-xl font-semibold">{c.title}</span><span className="text-slate-500">{timeLabel(c.time)}</span></button>))}</div>
          </div>
        )}

        {!kioskOff && step === 'announced' && (
          <div className="my-auto w-full text-center space-y-6">
            <div className="w-24 h-24 rounded-[2rem] bg-emerald-50 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-12 h-12 text-emerald-500" />
            </div>
            <div className="space-y-3">
              <h1 className="text-3xl font-semibold tracking-tight">You&rsquo;re all set</h1>
              <p className="text-slate-500 text-lg">{announceNote}</p>
            </div>
          </div>
        )}

        {!kioskOff && step === 'choosepath' && lookup && (
          <div className="w-full text-center space-y-6">
            <div className="w-16 h-16 rounded-2xl bg-rose-50 flex items-center justify-center mx-auto">
              <Users className="w-8 h-8 text-rose-500" />
            </div>
            <div className="space-y-2">
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">
                {name ? `Hi ${name}` : 'Welcome back'}
              </h2>
              <p className="text-slate-500">What brings you in today?</p>
            </div>
            <div className="space-y-3">
              {lookup.appointmentToday && (
                <button onClick={() => setStep('checkin')}
                  className="w-full h-14 min-h-[44px] rounded-2xl border-2 border-slate-200 bg-white text-base font-semibold flex items-center gap-3 px-5 active:scale-[0.99] transition-all">
                  <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                  Check in for my appointment
                </button>
              )}
              {lookup.boothToday && (
                <button onClick={() => setStep('booth')}
                  className="w-full h-14 min-h-[44px] rounded-2xl border-2 border-slate-200 bg-white text-base font-semibold flex items-center gap-3 px-5 active:scale-[0.99] transition-all">
                  <Ticket className="w-5 h-5 text-indigo-500 shrink-0" />
                  Start my booth rental
                </button>
              )}
              {(lookup.paths || []).includes('walk-in') && (
                <button onClick={() => setStep(lookup.usual?.serviceId ? 'recognize' : 'service')}
                  className="w-full h-14 min-h-[44px] rounded-2xl border-2 border-slate-200 bg-white text-base font-semibold flex items-center gap-3 px-5 active:scale-[0.99] transition-all">
                  <Sparkles className="w-5 h-5 text-rose-400 shrink-0" />
                  Get a service today
                </button>
              )}
            </div>
            <button onClick={reset} className="w-full min-h-[44px] text-sm text-slate-400 py-1">Not you? Start over</button>
          </div>
        )}

        {!kioskOff && step === 'trouble' && (
          <div className="my-auto w-full text-center space-y-6">
            <div className="w-24 h-24 rounded-[2rem] bg-slate-100 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-12 h-12 text-slate-400" />
            </div>
            <div className="space-y-3">
              <h1 className="text-3xl font-semibold tracking-tight">Let&rsquo;s get someone to help</h1>
              <p className="text-slate-500 text-lg">
                {troubleNote || 'Something went wrong on our end. Please ask us and we’ll get you in.'}
              </p>
            </div>
            <button
              onClick={reset}
              className="w-full min-h-[44px] h-14 rounded-2xl border-2 border-slate-200 bg-white text-base font-semibold text-slate-700 flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
            >
              <RotateCcw className="w-4 h-4" /> Start over
            </button>
          </div>
        )}

        {!kioskOff && step === 'full' && (
          <div className="w-full text-center space-y-6">
            <div className="w-24 h-24 rounded-[2rem] bg-amber-50 flex items-center justify-center mx-auto">
              <Frown className="w-12 h-12 text-amber-500" />
            </div>
            <div className="space-y-2">
              <h2 className="text-[30px] font-semibold leading-tight tracking-tight">We’re slammed right now</h2>
              <p className="text-slate-500">{failMessage}</p>
              {waitState !== 'joined' && (
                <p className="text-sm text-slate-400">
                  {canJoinWaitlist
                    ? 'Want us to call you the moment someone opens up?'
                    : 'The front desk can add you to the waitlist or book you for later.'}
                </p>
              )}
            </div>

            {canJoinWaitlist && waitState !== 'joined' && (
              <button
                onClick={joinWaitlist}
                disabled={waitState === 'joining'}
                className="w-full h-16 min-h-[44px] rounded-2xl bg-slate-900 text-white text-lg font-semibold shadow-xl shadow-slate-900/15 disabled:opacity-40 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
              >
                {waitState === 'joining'
                  ? <><Loader className="w-5 h-5 animate-spin" /> Adding you…</>
                  : <><BellRing className="w-5 h-5" /> Call me when you open up</>}
              </button>
            )}

            {waitState === 'joined' && (
              <div className="w-full rounded-2xl border-2 border-emerald-100 bg-emerald-50/60 px-6 py-5 space-y-1.5">
                <div className="flex items-center justify-center gap-2 text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-5 h-5" /> You’re on the waitlist
                </div>
                <p className="text-sm text-emerald-700/80">{waitMessage}</p>
              </div>
            )}

            {waitState === 'failed' && (
              <p className="text-sm text-amber-600 px-4">{waitMessage}</p>
            )}

            <button
              onClick={reset}
              className={cn(
                'mx-auto flex items-center gap-2 min-h-[44px] transition-all active:scale-95',
                waitState === 'joined' || (canJoinWaitlist && waitState !== 'failed')
                  ? 'h-12 px-6 rounded-xl border-2 border-slate-200 text-sm font-medium text-slate-500'
                  : 'h-14 px-8 rounded-2xl bg-slate-900 text-white font-semibold',
              )}
            >
              <RotateCcw className="w-4 h-4" /> {waitState === 'joined' ? 'Done — next guest' : 'Start over'}
            </button>
          </div>
        )}
      </main>

      <footer className="pb-6 text-center">
        <p className="text-[10px] text-slate-300">Walk-in kiosk · powered by ClarityFlow</p>
      </footer>
    {scanning && <div className="wk-raw"><QRScanner onScan={onScanned} onClose={() => setScanning(false)} /></div>}
      </div>
  );
}
