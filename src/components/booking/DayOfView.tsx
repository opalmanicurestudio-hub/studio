'use client';
// src/components/booking/DayOfView.tsx — the client's visit link, ON THE DAY (ClientVisit board, "On the day").
// "Hi Dana — See you at 3:30", what and with whom, the four steps of the visit (on the way, here, with their provider,
// done; board VS-01), then the one thing to do next: "I'm on my way" (or "I'm here" once they're close), with "Running a
// few minutes late" beside it. Once they've said they're coming, a card says who knows and when they're expected (the
// car drives in once). Getting here (the address, parking, the way in, a video) from the business's own notes, the
// pass for the desk, and changing or canceling with until when it's free.
// Everything that can come up on the day is answered right here: running past the grace time (an adjusted service, another
// provider, a new time), the provider running behind, another provider offered, a disruption, a message from the
// business, sharing the trip (components/visit/ShareTrip: by road, or told; ends at check-in), online and phone
// appointments, and visits at home.
import type { ServicePlace } from '@/lib/service-place';
import { inPerson, type PublicShape } from '@/lib/business-shape';
import type { VisitNotes } from '@/lib/studio-page';
import { whereInside, type GettingHere } from '@/lib/arrival-profile';
import { stepsOf, HELP_SHOWS_MS } from '@/lib/arrival-steps';
import { WayInSheet } from '@/components/visit/WayIn';
import React, { useState } from 'react';
import { format } from 'date-fns';
import { wallDate } from '@/lib/tenant-time';
import { MessageSquare, Bell, User } from 'lucide-react';
import { DisruptionCard } from '@/components/booking/DisruptionCard';
import { VisitShell, VisitRows, VisitButton, VisitGettingHere, VisitChange, type VisitBrand } from '@/components/booking/VisitShell';
import { PubIcon, PubRule, PubWhy, PubPill } from '@/components/teach/Teach';
import { Guide, primeVoice } from '@/components/visit/Guide';
import { GraceDial, LateTimeline } from '@/components/booking/LateVisuals';
import { LateOptionsCard, lateWhyWords, type LateChoicesView } from '@/components/booking/LateOptionsCard';
import { VisitSteps, OnTheWayCard } from '@/components/visit/VisitHere';
import { QuickUpdateCard } from '@/components/visit/QuickUpdate';
import { ShareTrip } from '@/components/visit/ShareTrip';
import { Directions } from '@/components/visit/Directions';
import { distanceWords, type TripSummary } from '@/lib/trip';
import { quickUpdateOf, expectedStart } from '@/lib/new-time';

const safeDate = (v: any): Date => { try { const d = v?.toDate ? v.toDate() : new Date(v); return isNaN(d.getTime()) ? new Date() : d; } catch { return new Date(); } };
const LATE_CHOICES = [5, 10, 15, 20, 30, 45];
/** "in 2 hours", "in 25 minutes", "now" — how soon, said simply. */
const soonWords = (m: number | null) => {
    if (m === null || !Number.isFinite(m)) return '';
    if (m < -5) return '';
    if (m <= 0) return 'starting now';
    if (m < 60) return `in ${m} minute${m === 1 ? '' : 's'}`;
    if (m >= 180) return '';
    const h = Math.round(m / 30) / 2; return h === 1 ? 'in an hour' : `in ${h} hours`;
};

/** When the full visit isn't offered: the headline and the reason. By policy it's simply a new time. */
const wontFit = (why: string | null | undefined, who: string) => why === 'policy'
    ? { title: 'We’ll find you a new time', why: 'That way, the clients after you aren’t kept waiting' } : { title: 'Your full visit won’t fit today', why: lateWhyWords(why, who) };
const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
type LateAnswer = { kind: 'grace' | 'fits' | 'choices' | 'desk' | 'stands'; sent?: boolean; stands?: string; mins: number; grace: number; graceSet: boolean; etaAt: string | null; lateFee: number; why: string | null; wontFit: boolean };

/** "Don't show this on this phone": the arrival welcome (lib/zones) isn't shown again on this phone; "I'm parked" stays. */
const PROMPT_OFF_KEY = 'cf_arrival_prompt_off';

export const DayOfView = ({ brand, visit, here, freeUntil, pass, minutesAway, place, callNumber, lateChoices, onLateChoice, first, serviceName, startTime, endTime, provider, address, graceMinutes, onArrived, onMyWay, onLate, onReschedule, onCancel, portalHref, onNotifications, trip, reply, status, lateMinutes, etaAt, selfCheckIn = true, providerDelay, onProviderReply, providerOffer, onOfferReply, disruption, hasDeposit, onDisruptionCancel, onMessage, openLate, notice, shape, timeChange, changeRequestedAt, creditOfferCents = 0, clientTrip = null, renterVisit = false , arrivalSteps, onParked, onHelp, formsLeft}: {
    /** The business's header, color and mood. */
    brand: VisitBrand;
    /** Getting here, in the business's own words (Settings › Booking page › Visit us). */
    visit?: VisitNotes | null;
    /** Getting here for the visit's location: the way in, parking, the suite, its name and pin (lib/arrival-profile). */
    here?: GettingHere | null;
    /** Beside Change or cancel: "free until Thu 3:30 PM", 'late', or ''. */
    freeUntil?: string;
    /** The pass the desk scans. */
    pass?: React.ReactNode;
    /** Minutes until it starts (negative once it has). */
    minutesAway?: number | null;
    /** Where it happens — online (with a link) or at the client's place skip check-in, directions and trips. */
    place?: ServicePlace | null;
    /** How the business works (lib/business-shape): with no front desk, things are said to the person they'll see. */
    shape?: PublicShape | null;
    /** The studio's number, for phone appointments where the client calls. */
    callNumber?: string | null;
    /** Running late past the grace time — the options we sent them. */
    lateChoices?: LateChoicesView | null;
    onLateChoice?: (choice: 'full' | 'condense' | 'switch' | 'reschedule', o?: { useWaiver?: boolean }) => Promise<any>;
    first: string; serviceName?: string; startTime?: string; endTime?: string; provider?: { name?: string; avatarUrl?: string } | null; address?: string | null; graceMinutes: number;
    onArrived: () => Promise<any>; onMyWay: () => Promise<any>; onLate: (mins: number, note: string) => Promise<any>;
    onReschedule?: () => void; onCancel?: () => void; portalHref?: string | null; onNotifications?: () => void;
    trip: { tenantId: string; token: string; appointmentId: string } | null;
    /** What the studio decided after they said they're running late — shown live. */
    reply?: { kind: string; message: string; at?: string } | null;
    /** What they've already told us (from the live booking) — so the screen remembers. */
    status?: string | null; lateMinutes?: number | null; etaAt?: string | null;
    /** The business allows online self check-in (Booking policies). Off → front desk. */
    selfCheckIn?: boolean;
    /** Their provider is running late — they choose: keep, reschedule or cancel (no fee). */
    providerDelay?: { minutes: number; newStartAt: string; reply?: string | null } | null;
    /** Their answer to a proposed time: keep (accept the time their screen showed) or cancel. */
    onProviderReply?: (choice: 'keep' | 'cancel', proposal?: string) => Promise<any>;
    /** A new time agreed (lib/new-time-server): saved, or being confirmed by the business. */
    timeChange?: { from?: string; to?: string; status?: string; creditCents?: number; at?: string } | null;
    /** They asked the business for another time. */
    changeRequestedAt?: string | null;
    /** The thank-you credit the business's policy gives for accepting a later time (none on a renter's visit). */
    creditOfferCents?: number;
    /** Their trip as shared or told (lib/trip: how far, how long, when; never where they are). */
    clientTrip?: TripSummary | null;
    /** A renter's own client: the trip is for the renter only, not the host's desk. */
    renterVisit?: boolean;
    /** We offered another provider — they accept or decline. */
    providerOffer?: { toStaffName?: string | null; fromStaffName?: string | null; startAt: string; status: string } | null;
    onOfferReply?: (choice: 'accept' | 'decline') => Promise<any>;
    /** A provider callout / business interruption — they choose a new time or cancel (no fee). */
    disruption?: { kind: string; reasonLabel?: string | null; status?: string } | null; hasDeposit?: boolean;
    onDisruptionCancel?: (deposit: 'refund' | 'credit' | 'keep' | null, extra?: any) => Promise<any>;
    /** "Message us" — opens the visit link's messages. */
    onMessage?: () => void;
    /** Open the running-late section straight away (a "?do=late" link). */
    openLate?: boolean;
    /** A short notice under the greeting (e.g. "you're confirmed"). */
    notice?: React.ReactNode;
    /** What they told us as they arrived (lib/arrival-steps): parked, asked for help finding the way in. */
    arrivalSteps?: { for?: string | null; parkedAt?: string | null; helpAt?: string | null } | null;
    /** "I'm parked" and "I need help finding you" (api/checkins arrival): never a check-in. */
    onParked?: () => Promise<any>; onHelp?: () => Promise<any>;
    /** Forms still to finish before the visit, and opening them (while they're parked is a good time). */
    formsLeft?: { n: number; open: () => void } | null;
}) => {
    // Every time shown is the business's own clock (when it has set its zone).
    const at = (v: any) => wallDate(safeDate(v), brand.zone);
    const [lateOpen, setLateOpen] = useState(!!openLate); const [mins, setMins] = useState<number | null>(null); const [note, setNote] = useState('');
    const [answer, setAnswer] = useState<LateAnswer | null>(null); const [busy, setBusy] = useState(false);
    // Their trip (components/visit/ShareTrip): miles by road while it's live, for "you look a way off, check in anyway?".
    const [miles, setMiles] = useState<number | null>(null); const [confirmHere, setConfirmHere] = useState(false); const [tripNudge, setTripNudge] = useState(false);
    const [hereNow, setHereNow] = useState(false); const [nearLater, setNearLater] = useState(false); const [nearMine, setNearMine] = useState<string | null>(null); const [guiding, setGuiding] = useState(false);
    const [stepsNow, setStepsNow] = useState<{ parkedAt: string | null; helpAt: string | null } | null>(null); const [promptOff, setPromptOff] = useState(false); const [wayOpen, setWayOpen] = useState(false);
    React.useEffect(() => { try { if (localStorage.getItem(PROMPT_OFF_KEY) === '1') setPromptOff(true); } catch { /* fine */ } }, []);
    React.useEffect(() => { if (openLate) setLateOpen(true); }, [openLate]);
    const askedToMove = reply?.kind === 'move' || disruption?.status === 'pending';
    const isStudio = !place || place.kind === 'studio';
    const who = provider?.name ? String(provider.name).split(' ')[0] : '';
    const lcOpen = lateChoices?.status === 'sent' && !lateChoices.choice;
    const [poBusy, setPoBusy] = useState<string | null>(null); const [poMsg, setPoMsg] = useState<string | null>(null);
    const poOpen = providerOffer?.status === 'pending';
    const poTime = providerOffer?.startAt ? format(at(providerOffer.startAt), 'h:mm a') : '';
    const poWho = String(providerOffer?.toStaffName || 'Another of our team').split(' ')[0];
    const poSend = async (c: 'accept' | 'decline') => { if (!onOfferReply) return; setPoBusy(c); const d = await onOfferReply(c); setPoBusy(null);
        setPoMsg(d?.ok ? (c === 'accept' ? `Done. ${poWho} will see you at ${poTime}.` : 'No problem. We’ll be in touch with what happens next.') : (d?.error || 'That didn’t send. Please try again.')); };
    // The quick update card (lib/new-time): a new time proposed, their yes being confirmed, the new time saved, running a
    // little behind, a message, another time asked for. "Saved" only ever comes from the saved booking.
    const update = quickUpdateOf({ startTime, providerDelay, lateReply: reply, timeChange, changeRequestedAt, studioAskedToMove: reply?.kind === 'move', checkInStatus: status, lateTimeMinutes: lateMinutes, etaAt }, Date.now(), { creditOfferCents });

    const clock = (ms: number) => format(at(ms), 'h:mm');
    const startMs = startTime ? safeDate(startTime).getTime() : NaN; const endMs = endTime ? safeDate(endTime).getTime() : NaN;
    const canDraw = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;
    const time = startTime ? format(at(startTime), 'h:mm') : '';
    const ampm = startTime ? format(at(startTime), 'a') : '';
    // Running behind (no answer needed): the countdown and the line under the title go by when it now starts, beside the
    // booked time. A proposed time they haven't accepted changes neither: their booked time stands until it's saved.
    const expMs = startTime ? expectedStart({ startTime, lateReply: reply }) : NaN;
    const later = Number.isFinite(expMs) && Number.isFinite(startMs) && expMs > startMs;
    const away = later ? Math.round((expMs - Date.now()) / 60000) : minutesAway;
    const expTime = later ? format(at(expMs), 'h:mm') : '';
    // Never a time that's already gone by: a few minutes past it, it's "starting now"; after that the title says "See you
    // soon" and the booked time is said as that.
    const pastStart = away !== null && away !== undefined && away < -5;
    const told = status === 'on_my_way' || status === 'running_late';
    // The next thing to do: on the way first, then "I'm here" once they've said so or it's nearly time.
    const [toldNow, setToldNow] = useState(false);
    // (Sharing their trip, or having told us when they'll get here, is being on the way: the steps say so.)
    const tripOn = !!clientTrip?.status && clientTrip.status !== 'ended';
    const hereFirst = told || toldNow || (away !== null && away !== undefined && away <= 20);
    // Anything that didn't go through is said here, in amber, beside the buttons (no pop-ups).
    const [actErr, setActErr] = useState('');
    const failed = (d: any) => !d || d.ok === false;
    // Who to tell in person: the front desk, or (with none) the person they're seeing. Online and phone visits: try again.
    const told2 = inPerson(shape, provider?.name);
    const DIDNT = place?.kind === 'online' || place?.kind === 'phone' ? 'That didn’t send. Please try again.' : `That didn’t send. Please try again, or let ${told2} know when you arrive.`;
    // Trip sharing ends once they're checked in (not before: if check-in doesn't go through, it keeps going).
    const arrive = async () => { setBusy(true); setActErr(''); const d: any = await onArrived(); setBusy(false); if (failed(d)) { setActErr(d?.error || DIDNT); return; } setConfirmHere(false); setHereNow(true); };
    const checkIn = async () => { if (miles != null && miles > 0.6) { setConfirmHere(true); return; } await arrive(); };
    const sayOnWay = async () => { setBusy(true); setActErr(''); const d: any = await onMyWay(); setBusy(false); if (failed(d)) { setActErr(d?.error || DIDNT); return; } { setToldNow(true); if (trip) setTripNudge(true); } };
    const accentCard = { boxShadow: 'inset 0 0 0 2px var(--accent-text, var(--accent))' };
    // Their phone has stayed in the arrival circle (lib/zones) and the business welcomes guests: the welcome takes the
    // place of the usual buttons until they check in, or say not yet. (Sharing only their arrival time, only their own
    // phone knows: ShareTrip's onNear.)
    // What they've told us as they arrive (for this booked time): parked, asked for help. Parked takes the place of the
    // welcome; neither checks them in.
    // (What this page just sent counts until the visit catches up; the visit has the rest, like who's coming to help.)
    const sp = stepsOf({ arrivalSteps, startTime });
    const newer = (x?: string | null, y?: string | null) => (!x ? y || null : !y ? x : Date.parse(x) >= Date.parse(y) ? x : y);
    const steps = { parkedAt: newer(sp.parkedAt, stepsNow?.parkedAt), helpAt: newer(sp.helpAt, stepsNow?.helpAt),
        helpBy: sp.helpBy && (!stepsNow?.helpAt || Date.parse(sp.helpBy.at) >= Date.parse(stepsNow.helpAt)) ? sp.helpBy : null };
    const parkedOn = isStudio && !askedToMove && !hereNow && status !== 'arrived' && !!steps.parkedAt;
    const helpOn = !!steps.helpAt && Date.now() - Date.parse(steps.helpAt) < HELP_SHOWS_MS && !hereNow && status !== 'arrived';
    const welcomeOn = isStudio && !askedToMove && !hereNow && !nearLater && !parkedOn && !promptOff && status !== 'arrived' && clientTrip?.status === 'sharing' && !!(clientTrip?.nearAt || nearMine) && clientTrip?.welcome !== false;
    // (The welcome buzzes once where the phone can, a short pattern, once per visit on this phone. Never asks for a tap
    // while they drive: it only comes once they've stayed put near the business for a while.)
    React.useEffect(() => { if (!welcomeOn || !trip) return; try { const k = `cf_welcome_${trip.appointmentId}`; if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, '1'); (navigator as any).vibrate?.([40, 60, 40]); } catch { /* fine */ } }, [welcomeOn]); // eslint-disable-line react-hooks/exhaustive-deps
    const step = async (fn: (() => Promise<any>) | undefined) => { if (!fn) return; setBusy(true); setActErr(''); const d: any = await fn(); setBusy(false); if (failed(d)) { setActErr(d?.error || DIDNT); return; } if (d?.steps) setStepsNow({ parkedAt: d.steps.parkedAt || null, helpAt: d.steps.helpAt || null }); };
    const park = () => step(onParked); const askHelp = () => step(onHelp);
    const stopPrompts = () => { try { localStorage.setItem(PROMPT_OFF_KEY, '1'); } catch { /* fine */ } setPromptOff(true); };
    // Manual, always: once they're on their way, "I'm parked" is a button (the welcome needs a sure signal; this doesn't).
    const canPark = isStudio && !!onParked && !askedToMove && !parkedOn && !welcomeOn && (told || toldNow || tripOn);
    const arr = here?.arrival || null; const inside = arr ? whereInside(arr) : null;
    const wayRows = arr && (arr.entrance || arr.inside || inside) ? <div className="space-y-2.5">
        {inside && <PubRule icon="pin" tone="soft" title="Where we are">{inside}</PubRule>}
        {arr.entrance && <PubRule icon="info" tone="soft" title="The entrance">{arr.entrance}</PubRule>}
        {arr.inside && <PubRule icon="info" tone="soft" title="Once you’re inside">{arr.inside}</PubRule>}
    </div> : null;
    const helpBtn = onHelp && !helpOn ? <button type="button" disabled={busy} onClick={askHelp} className="inline-flex min-h-11 items-center text-[14.5px] font-semibold pub-accent-text">I need help finding you</button> : null;
    const chip = askedToMove ? 'Needs you' : status === 'running_late' ? 'Running late' : status === 'on_my_way' ? 'On the way' : 'Today';

    return (
        <VisitShell brand={brand} chip={chip} kicker={`Hi ${first}`}
            title={status === 'running_late' ? <>On your <b>way</b></> : time && pastStart ? <>See you <b>soon</b></> : later ? <>See you at about <b>{expTime}</b><span className="text-[20px]" style={{ fontWeight: 400 }}> {format(at(expMs), 'a')}</span></> : time ? <>See you at <b>{time}</b><span className="text-[20px]" style={{ fontWeight: 400 }}> {ampm}</span></> : <>See you <b>today</b></>}
            subtitle={[serviceName, who ? `with ${who}` : '', (pastStart || later) && time ? `booked for ${time} ${ampm}` : soonWords(away ?? null)].filter(Boolean).join(' · ')}>
            {isStudio && !askedToMove && <VisitSteps at={told || toldNow || tripOn ? 'way' : null} who={who} />}
            {notice}
            {welcomeOn && <section className="pub-card space-y-3 p-5" aria-live="polite" aria-label="Welcome" style={accentCard}>
                <div className="flex items-center gap-3"><PubIcon name="pin" tone="accent" size={40} motion /><p className="text-[19px] font-semibold">Welcome!</p></div>
                <p className="text-[15px]">It looks like you’re here. {selfCheckIn ? 'Once you’ve parked, let us know you’re here.' : shape?.desk === false ? `Once you’ve parked, please let ${told2} know you’re here.` : 'Once you’re inside, please check in at the front desk.'}</p>
                {arr && arr.parking.length > 0 && <div className="space-y-2.5">{arr.parking.slice(0, 2).map((x) => <PubRule key={x.key} icon="pin" tone="soft" title={x.label}>{x.text}</PubRule>)}</div>}
                {selfCheckIn ? <div className="grid grid-cols-2 gap-2"><VisitButton good disabled={busy} onClick={arrive}>{busy ? 'Checking you in…' : 'I’m here'}</VisitButton>{onParked ? <VisitButton quiet disabled={busy} onClick={park}>I’m parked</VisitButton> : <VisitButton quiet onClick={() => setNearLater(true)}>Not yet</VisitButton>}</div>
                    : onParked ? <VisitButton quiet disabled={busy} onClick={park}>I’m parked</VisitButton> : null}
                <div className="flex flex-wrap items-center gap-x-5">{helpBtn}
                    <button type="button" onClick={() => setNearLater(true)} className="inline-flex min-h-11 items-center text-[14px] underline underline-offset-2" style={{ color: 'var(--muted)' }}>Not here yet</button>
                    <button type="button" onClick={stopPrompts} className="inline-flex min-h-11 items-center text-[14px] underline underline-offset-2" style={{ color: 'var(--muted)' }}>Don’t show this on this phone</button></div>
                {actErr && <p className="px-1 text-[14px]" role="alert" style={{ color: 'var(--warn)' }}>{actErr}</p>}
            </section>}
            {parkedOn && <section className="pub-card space-y-3.5 p-5" aria-live="polite" aria-label="You’re parked" style={accentCard}>
                <div className="flex items-center gap-3"><PubIcon name="pin" tone="accent" size={40} motion /><p className="text-[19px] font-semibold">You’re parked</p></div>
                <p className="text-[15px]">{selfCheckIn ? 'Take your time. When you walk in, tap I’m here.' : shape?.desk === false ? `Take your time. When you walk in, please let ${told2} know you’re here.` : 'Take your time. When you walk in, please check in at the front desk.'}</p>
                {wayRows}
                {arr && (arr.videos.length > 0 || arr.photos.length > 0) && <button type="button" onClick={() => setWayOpen(true)} className="inline-flex min-h-11 items-center text-[14.5px] font-semibold pub-accent-text">{arr.videos.length ? 'Watch the way in' : 'See the way in'}</button>}
                {formsLeft && formsLeft.n > 0 && <div className="space-y-2 rounded-2xl p-3.5" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
                    <PubRule icon="receipt" tone="soft" title="While you’re parked">{formsLeft.n === 1 ? 'One thing' : `${formsLeft.n} things`} to finish before your visit. Now is a good time.</PubRule>
                    <VisitButton quiet onClick={formsLeft.open}>Finish {formsLeft.n === 1 ? 'it' : 'them'} now</VisitButton></div>}
                {selfCheckIn && <VisitButton good disabled={busy} onClick={arrive}>{busy ? 'Checking you in…' : 'I’m here'}</VisitButton>}
                {helpBtn}
                {actErr && <p className="px-1 text-[14px]" role="alert" style={{ color: 'var(--warn)' }}>{actErr}</p>}
            </section>}
            {helpOn && <section className="pub-card space-y-3 p-5" aria-live="polite" aria-label="Help is on the way">
                {steps.helpBy ? <PubRule icon="person" tone="good" title={`${steps.helpBy.name} is coming to help you`}>Stay where you are if you can. They’ll find you.</PubRule>
                    : <PubRule icon="person" tone="good" title="We’ve let them know">{shape?.desk === false ? `${who || 'Your provider'} will help you find the way in as soon as they can.` : 'Someone will help you find the way in as soon as they can.'}</PubRule>}
                {wayRows && !parkedOn ? wayRows : null}
                {callNumber && <VisitButton quiet href={`tel:${callNumber.replace(/[^\d+]/g, '')}`}>Call {brand.studioName || 'us'}</VisitButton>}
            </section>}
            {wayOpen && arr && <WayInSheet arrival={arr} title={inside} onClose={() => setWayOpen(false)} />}
            <LateOptionsCard lateChoices={lateChoices} onLateChoice={onLateChoice} onReschedule={onReschedule} who={who} startTime={startTime} endTime={endTime} zone={brand.zone} />
            {onDisruptionCancel && <DisruptionCard disruption={disruption} hasDeposit={!!hasDeposit} onReschedule={onReschedule} onCancel={onDisruptionCancel} />}
            {providerOffer && (poOpen || poMsg) && <section className="pub-card space-y-3 p-5" style={accentCard} aria-live="polite">
                <p className="pub-accent-text text-[13px] font-semibold">Another option for today</p>
                {poMsg ? <p className="text-[15px]">{poMsg}</p> : <>
                    <p className="text-[15px]">To fit you in, <b>{poWho}</b> can see you at <b>{poTime}</b>{providerOffer.fromStaffName ? <> instead of {String(providerOffer.fromStaffName).split(' ')[0]}</> : null}. Would that work?</p>
                    <div className="grid grid-cols-2 gap-2">
                        <VisitButton disabled={!!poBusy} onClick={() => poSend('accept')}>{poBusy === 'accept' ? 'Saving…' : 'Accept'}</VisitButton>
                        <VisitButton quiet disabled={!!poBusy} onClick={() => poSend('decline')}>{poBusy === 'decline' ? 'Sending…' : 'No thanks'}</VisitButton>
                    </div>
                </>}
            </section>}
            <QuickUpdateCard update={update} zone={brand.zone} who={who} studio={brand.studioName || ''} onReschedule={onReschedule}
                onAccept={onProviderReply ? (key) => onProviderReply('keep', key) : undefined} onCancel={onProviderReply ? () => onProviderReply('cancel') : undefined} />
            {reply?.message && reply.kind === 'move' && <section className="pub-card space-y-3 p-5" style={accentCard} aria-live="polite">
                <p className="pub-accent-text text-[13px] font-semibold">Let’s find a new time</p>
                <p className="text-[15px]">{reply.message}</p>
                {onReschedule && <VisitButton onClick={onReschedule}>Choose a new time</VisitButton>}
            </section>}
            {!askedToMove && status === 'running_late' && !answer && <OnTheWayCard late who={who} lateMinutes={Number(lateMinutes) || null} eta={etaAt && safeDate(etaAt).getTime() > Date.now() ? format(at(etaAt), 'h:mm a') : null} />}
            {!askedToMove && status !== 'running_late' && (status === 'on_my_way' || toldNow) && <OnTheWayCard who={who} hint={isStudio && selfCheckIn ? 'Tap I’m here when you arrive.' : null} />}

            {!askedToMove && !welcomeOn && !parkedOn && <section className="space-y-2.5">
                {place?.kind === 'online' ? (place.meetingLink
                    ? <VisitButton href={place.meetingLink} target="_blank">Join your appointment</VisitButton>
                    : <p className="v-note">This is an online appointment. Your link will be here before it starts.</p>)
                : place?.kind === 'phone' ? (place.phoneWho === 'they_call'
                    ? (callNumber ? <VisitButton href={`tel:${callNumber.replace(/[^\d+]/g, '')}`}>Call {callNumber}</VisitButton> : <p className="v-note">This is a phone appointment. Please call at your appointment time.</p>)
                    : <p className="v-note">This is a phone call. We’ll call you at your appointment time, so keep your phone nearby.</p>)
                : place?.kind === 'client' ? <p className="v-note">We’ll come to you{who ? `. ${who} will let you know when they’re on the way` : ''}.</p>
                : confirmHere ? <div className="pub-card space-y-3 p-4"><p className="text-[15px]">Looks like you’re about {distanceWords((miles || 0) * 1609.344)} away by road. Check in anyway?</p>
                    <div className="grid grid-cols-2 gap-2"><VisitButton good disabled={busy} onClick={arrive}>Yes, I’m here</VisitButton>
                        <VisitButton quiet onClick={() => setConfirmHere(false)}>Not yet</VisitButton></div></div>
                : !selfCheckIn ? <>
                    {!told && !toldNow && <VisitButton disabled={busy} onClick={sayOnWay}>I’m on my way</VisitButton>}
                    <p className="v-note">{shape?.desk === false ? `Please let ${told2} know you’re here when you arrive.` : 'Please check in at the front desk when you arrive.'}</p>
                </> : hereFirst ? <VisitButton good disabled={busy} onClick={checkIn}>{busy ? 'Checking you in…' : 'I’m here'}</VisitButton>
                : <VisitButton disabled={busy} onClick={sayOnWay}>{busy ? 'Sending…' : 'I’m on my way'}</VisitButton>}
                {<VisitButton quiet expanded={lateOpen} onClick={() => { setActErr(''); setLateOpen((v) => !v); }}>{status === 'running_late' ? 'Update how late I’ll be' : 'Running a few minutes late'}</VisitButton>}
                {canPark && <VisitButton quiet disabled={busy} onClick={park}>I’m parked</VisitButton>}
                {actErr && !lateOpen && <p className="px-1 text-[14px]" role="alert" style={{ color: 'var(--warn)' }}>{actErr}</p>}
                {isStudio && selfCheckIn && !hereFirst && !confirmHere && <button type="button" disabled={busy} onClick={checkIn} className="inline-flex min-h-11 w-full items-center justify-center text-[14.5px] font-semibold pub-accent-text">Already here? Check in</button>}
            </section>}

            {lateOpen && !askedToMove && <section className="pub-card space-y-4 p-5" aria-label="Running late">
                <div className="space-y-1"><p className="text-[17px] font-semibold">About how late?</p>
                    <p className="text-[14px]" style={{ color: 'var(--muted)' }}>Tap about how late you’ll be, and you’ll see straight away what it means for your visit.</p></div>
                {graceMinutes > 0 && <>
                    <GraceDial grace={graceMinutes} minutes={mins} />
                    <p key={mins === null ? 'none' : mins <= graceMinutes ? 'in' : 'out'} className="teach-fade text-center text-[14.5px] font-semibold" style={{ color: mins === null ? 'var(--muted)' : mins <= graceMinutes ? 'var(--good)' : 'var(--warn)' }}>
                        {mins === null ? `Our grace time is ${graceMinutes} minutes` : mins <= graceMinutes ? `Within our ${graceMinutes}-minute grace time` : `Past our ${graceMinutes}-minute grace time`}</p>
                </>}
                <div className="space-y-1.5"><div className="grid grid-cols-3 gap-1.5 min-[360px]:grid-cols-6">{LATE_CHOICES.map((m) => <button key={m} type="button" aria-pressed={mins === m} aria-label={m === 45 ? '45 minutes or more' : `${m} minutes`} onClick={() => setMins(m)} className="v-pill pub-press min-w-0 justify-center px-0">{m === 45 ? '45+' : m}</button>)}</div>
                    <p className="px-1 text-[13px]" style={{ color: 'var(--muted)' }}>Minutes</p></div>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Anything we should know? (optional)" aria-label="A note about running late" className="v-field h-12" />
                <VisitButton disabled={!mins || busy || (status === 'running_late' && mins === Number(lateMinutes))} onClick={async () => {
                    if (!mins) return; setBusy(true); setActErr(''); setAnswer(null); const d = await onLate(mins, note.trim()); setBusy(false);
                    if (failed(d)) { setActErr(d?.error || DIDNT); return; }
                    setLateOpen(false);
                    // The answer, straight away: inside the grace time, or past it and whether their full visit still fits.
                    const g = Number(d?.graceMinutes ?? graceMinutes) || 0; const over = mins > g;
                    setAnswer({ kind: d?.choiceStands ? 'stands' : !over ? 'grace' : d?.choicesSent && d?.fits !== true ? 'choices' : d?.fits === true ? 'fits' : 'desk', sent: d?.choicesSent === true, stands: d?.choiceStands || undefined, mins, grace: g, graceSet: d?.graceSet === true, etaAt: d?.etaAt || null, lateFee: Number(d?.lateFee) || 0, why: d?.why || null, wontFit: d?.fits === false });
                }}>Let them know</VisitButton>
                {actErr && <p className="text-[14px]" role="alert" style={{ color: 'var(--warn)' }}>{actErr}</p>}
            </section>}
            {answer && !reply?.message && <section className="pub-card space-y-4 p-5" aria-live="polite">
                {answer.kind === 'stands' ? <PubRule icon={answer.stands === 'switch' ? 'person' : answer.stands === 'full' ? 'clock' : 'scissors'} tone="accent" title="Your earlier choice stands">
                    {answer.stands === 'switch' ? `Seeing ${String(lateChoices?.toStaffName || 'another of our team').split(' ')[0]} instead, as you chose.` : answer.stands === 'full' ? `Your full visit, as ${who || 'we'} offered.` : 'Your adjusted service today, as you chose.'} If anything needs to change, {who || 'we'} will let you know.</PubRule>
                : answer.kind === 'grace' ? <>
                    {answer.graceSet ? <PubRule icon="clock" tone="good" motion title="You’re within our grace time">Nothing changes: your full visit, no fee.{answer.etaAt ? ` See you at about ${format(at(answer.etaAt), 'h:mm a')}, ${first}.` : ''}</PubRule>
                        : <PubRule icon="clock" tone="good" motion title="Thanks for letting us know">We can usually hold your time for up to {answer.grace} minutes.{answer.etaAt ? ` See you at about ${format(at(answer.etaAt), 'h:mm a')}, ${first}.` : ''}</PubRule>}
                    {answer.grace > 0 && <PubWhy title="Why we have a grace time" icon="clock">A few minutes happen to everyone, so we hold every appointment for {answer.grace} minutes. After that, {who || 'your provider'} starts later than planned for everyone after you.</PubWhy>}
                </> : <>
                    {answer.grace > 0 && <PubPill icon="hourglass">Past our {answer.grace}-minute grace time</PubPill>}
                    {canDraw && answer.etaAt && (answer.kind === 'fits' || (answer.kind === 'desk' && answer.wontFit)) && answer.why !== 'policy' && <LateTimeline startMs={startMs} endMs={endMs} etaMs={safeDate(answer.etaAt).getTime()} fits={answer.kind === 'fits'} time={clock} />}
                    {answer.kind === 'fits' && <>
                        <PubRule icon="clock" tone="good" motion title="Your full visit still fits">We can still see you for all of it{answer.etaAt ? `, from about ${format(at(answer.etaAt), 'h:mm a')}` : ''}.</PubRule>
                        {answer.sent ? <>
                            <PubRule icon="receipt" tone="warn" title={`A ${money(Number(lateChoices?.amounts?.full?.total) || answer.lateFee)} late fee applies`}>Because it’s past our grace time. {lcOpen ? 'Keep your full visit, or choose another option, at the top of this page.' : 'Your options will show at the top of this page in a moment.'}</PubRule>
                            {lcOpen && <VisitButton onClick={() => { if (typeof document !== 'undefined') document.getElementById('late-options')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>See my options</VisitButton>}
                        </> : <>
                            {answer.lateFee > 0 && <PubRule icon="receipt" tone="warn" title={`A ${money(answer.lateFee)} late fee may apply`}>Because it’s past our grace time.</PubRule>}
                            {answer.lateFee > 0 && <PubWhy title="Why there’s a late fee" icon="receipt">Your time was held for you, and it went unused while we waited. The fee covers that time.</PubWhy>}
                        </>}
                    </>}
                    {answer.kind === 'choices' && <>
                        <PubRule icon="hourglass" tone="warn" title={wontFit(lateChoices?.why ?? answer.why, who).title}>{wontFit(lateChoices?.why ?? answer.why, who).why}. {lcOpen ? 'Your options are ready at the top of this page.' : 'Your options will show at the top of this page in a moment.'}</PubRule>
                        {lcOpen && <VisitButton onClick={() => { if (typeof document !== 'undefined') document.getElementById('late-options')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>See my options</VisitButton>}
                    </>}
                    {answer.kind === 'desk' && <>
                        <PubRule icon="hourglass" tone="warn" title={answer.wontFit ? wontFit(answer.why, who).title : 'We may need to adjust your visit'}>{answer.wontFit ? `${wontFit(answer.why, who).why}. ` : ''}{who || 'We'} will let you know what happens next, and nothing changes until you agree.</PubRule>
                        {onReschedule && <VisitButton quiet onClick={onReschedule}>Choose a new time instead</VisitButton>}
                    </>}
                </>}
                <PubRule icon="bell">{who || 'The team'} can already see you’re on your way, so there’s no need to call.</PubRule>
            </section>}

            {isStudio && !askedToMove && !hereNow && !welcomeOn && !parkedOn && status !== 'arrived' && (status === 'on_my_way' || status === 'running_late' || toldNow || tripOn) && <Directions dest={{ at: here?.to || null, address }} studio={brand.studioName || ''} nudge={toldNow}
                onGuide={trip && here?.to ? () => { primeVoice(); setGuiding(true); } : undefined} />}
            {guiding && trip && <Guide ids={trip} studio={brand.studioName || ''} zone={brand.zone} arrival={here?.arrival || null} selfCheckIn={!!selfCheckIn}
                deskWords={shape?.desk === false ? `Please let ${told2} know you’re here.` : 'Please check in at the front desk.'} onHere={selfCheckIn ? arrive : undefined} onClose={() => setGuiding(false)} />}

            {pass && isStudio && <div className="v-grp"><div className="v-row"><span className="min-w-0 flex-1 py-3"><span className="block text-[15.5px] font-semibold">Your pass</span><span className="block text-[13px]" style={{ color: 'var(--muted)' }}>{shape?.desk === false ? `Show it to ${told2}, or tap it to make it big.` : 'Show it at the desk, or tap it to make it big.'}</span></span>{pass}</div></div>}

            {isStudio && <VisitGettingHere address={address} notes={visit} here={here} />}

            {trip && isStudio && selfCheckIn && <ShareTrip ids={trip} summary={clientTrip} startTime={startTime} zone={brand.zone} studio={brand.studioName || ''} who={who}
                nudge={tripNudge} active={!askedToMove && !hereNow && status !== 'arrived'} onMiles={setMiles} onNear={setNearMine} held={here?.held?.when || null}
                onWay={status === 'on_my_way' || status === 'running_late' || !!told || toldNow}
                sayOnWay={async () => { const d: any = await onMyWay(); if (failed(d)) return false; setToldNow(true); return true; }} />}

            <VisitChange freeUntil={freeUntil} onReschedule={onReschedule} onCancel={onCancel} />
            <VisitRows rows={[
                onMessage && { key: 'm', icon: <MessageSquare className="h-[18px] w-[18px]" />, text: 'Message us', onClick: onMessage },
                onNotifications && { key: 'n', icon: <Bell className="h-[18px] w-[18px]" />, text: 'How we reach you', onClick: onNotifications },
                portalHref && { key: 'y', icon: <User className="h-[18px] w-[18px]" />, text: 'Your account', href: portalHref },
            ]} />
        </VisitShell>
    );
};
