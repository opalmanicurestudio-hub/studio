'use client';
// src/components/pos/desk/StaffBookSheet.tsx — BOOKING AT THE DESK, THROUGH THE ENGINE.
// Everything the old quick-book form did that mattered, saved by the shared
// booking engine (never written from the browser):
//   client search · add a client (duplicate warning) · owes-money stop (charge, or book anyway with a reason)
//   service · add-ons · the service's questions, asked as online (RX-01 S2) · custom length · price · real open times ·
//   any time (managers may book over a clash, with a reason) · on the phone or in person
//   repeat · group · several providers · deposit (link / charge / paid / waive) · package · promo · how to meet · notes
//   save for a call-back at any point · resume one · confirmation: copy link, resend, share, print
// ONE BOOK BUTTON (canvas PL-07): nothing is picked first. Add someone makes it a group, Add a service makes it several
// services (with other people, on a team), Repeat is a switch. On the solo plan there are no provider choices and a
// group is booked one after another. The planner shows Booking, Block time and Event tabs across the top (onSwitch).
import { extraMinutesFor, extraChargeCents, minutesLabel } from '@/lib/client-timing';
import * as React from 'react';
import { useClient, useClientSearch, useDebounced } from '@/hooks/use-clients';
import { getAuth } from 'firebase/auth';
import { DESK_CSS, Btn, Seg, deskAccent } from '@/components/pos/desk/kit';
import { placeOptionsOf, PLACE_LABEL } from '@/lib/service-place';
import { useClientIntelligence } from '@/hooks/useClientIntelligence';
import { ClientIntelligencePanel } from '@/components/pos/ClientIntelligencePanel';
import { unpaidFeeRuleOf, seriesDepositOf, seriesDepositDaysOf } from '@/lib/booking-policies';
import { resolveBookingPlan, bookingRulesOf } from '@/lib/deposit-policy';
import { hasRealCard } from '@/lib/card-on-file';
import { callbackReasonsFor, callbackReason } from '@/lib/callback-reasons';
import { pageAccent } from '@/lib/studio-page';
import { onTeam } from '@/lib/team-member';
import { soloBusiness } from '@/lib/solo-business';
import { NewTabs } from '@/components/planner/NewTabs';
import { byRank, rulesOf } from '@/lib/turns';
import { useTurnStanding } from '@/components/turns/useTurnStanding';
import { moduleEnabled } from '@/lib/modules';
import { checkOf, stageCheck, questionsFor, quoteFor, keptFor, withKept, type Answers } from '@/lib/prep-questions';
import { canSeeCareNoteContents } from '@/lib/privacy';
import { HEARD_FROM, referralSettingsOf } from '@/lib/referrals';
import { bringsClients } from '@/lib/partners';
import { logHealthOpen } from '@/lib/health-view-client';
import { tenantTimeZone } from '@/lib/tenant-time';
import { DeskQuestions } from '@/components/pos/desk/DeskQuestions';
import { useFirebase } from '@/firebase';
import { doc, writeBatch } from 'firebase/firestore';
import { joinPatch, afterJoinPatches, clampCompanions, MAX_COMPANIONS, type JoinGroup } from '@/lib/visit-together';

export type Mode = 'one' | 'repeat' | 'group' | 'steps';
type Guest = { name: string; phone: string; serviceId: string; staffId: string };
type Step = { serviceId: string; staffId: string };

// Layout pieces live OUTSIDE the sheet so typing never remounts the inputs inside them.
const H = ({ children }: { children: React.ReactNode }) => <p className="text-[13px] font-semibold">{children}</p>;
const Chip = ({ on, children, onClick }: { on: boolean; children: React.ReactNode; onClick: () => void }) =>
  <button type="button" aria-pressed={on} onClick={onClick} className="rounded-full px-3 py-1.5 text-[13px] font-medium transition" style={on ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>{children}</button>;
// One of the three things a booking can grow into (Add someone, Add a service, Repeat), as a row; Repeat is a switch.
const Extra = ({ title, sub, onClick, on }: { title: string; sub: string; onClick: () => void; on?: boolean }) => (
  <button type="button" onClick={onClick} role={on === undefined ? undefined : 'switch'} aria-checked={on === undefined ? undefined : on} className="flex min-h-14 w-full items-center gap-3 rounded-2xl py-2 text-left">
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={on === undefined ? { border: '1.5px dashed var(--line)', color: 'var(--muted)' } : { background: 'var(--soft)' }}>
      {on === undefined ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 11a6 6 0 0 1 10.5-4l2 2M19 13a6 6 0 0 1-10.5 4l-2-2" /><path d="M17.5 5v4h-4M6.5 19v-4h4" /></svg>}
    </span>
    <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{title}</span><span className="block text-[13px]" style={{ color: 'var(--muted)' }}>{sub}</span></span>
    {on !== undefined && <span aria-hidden="true" className="relative h-[30px] w-[50px] shrink-0 rounded-full" style={{ background: on ? 'var(--ink)' : 'var(--line)' }}><span className="absolute top-[3px] h-6 w-6 rounded-full" style={{ background: 'var(--paper)', left: on ? 23 : 3 }} /></span>}
  </button>
);
const Card = ({ children }: { children: React.ReactNode }) => <section className="space-y-3 rounded-3xl p-4" style={{ background: 'var(--card)', boxShadow: '0 1px 2px rgba(0,0,0,.05)' }}>{children}</section>;

async function staffJson(url: string, body: any) {
  const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) })).catch(() => ({ status: 0, ok: false, error: 'We couldn’t reach the server — check your connection.' }));
}
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const digits = (v: string) => String(v || '').replace(/\D/g, '');
const money = (n: number) => `$${Number(n || 0).toFixed(2)}`;
const addMinutes = (date: string, time: string, min: number) => new Date(new Date(`${date}T${time}:00`).getTime() + min * 60000);

export type BookPrefill = { clientId?: string | null; serviceId?: string | null; staffId?: string | null; date?: string | null; time?: string | null; addOnIds?: string[]; mode?: Mode; guests?: { serviceId: string; staffId: string }[];
  /** Book again (RX-02 R3, lib/book-again): the booking that was let go (it leaves Not confirmed yet once this is booked), and
   *  who it was for when they have no client record yet. */
  againOf?: string | null; newClient?: { name: string; phone: string; email: string } | null;
  /** Booking someone new into a group from a visit (board PL-08, lib/visit-together): the group, its size, and the visit it
   *  starts from when that one wasn't in a group yet. The new visit gets its own time, checked like any booking. */
  joinGroup?: JoinGroup | null };
export function StaffBookSheet({ open, onClose, tenantId, tenant, clients, services, staff, appointments, role, uid, resume, prefill, onSwitch, onFindTime, away }: {
  open: boolean; onClose: () => void; tenantId: string; tenant: any; clients: any[]; services: any[]; staff: any[];
  appointments?: any[]; role?: string | null; uid?: string | null; resume?: any | null;
  prefill?: BookPrefill | null;   // where the sheet starts: a client (book again), a provider and time (a gap, Find a time), or a mode (group, several providers)
  /** Show Booking, Block time and Event tabs; picking Block time or Event hands over to the planner's event page, with
   *  the day, time and person picked so far. */
  onSwitch?: (to: 'block' | 'event', at: { date: string; time: string | null; staffId: string | null }) => void;
  /** Hidden while the event page is up, keeping everything picked for when Booking is tapped again. */
  away?: boolean;
  /** Show “See six weeks” beside the times, opening Find a time. */
  onFindTime?: () => void;
}) {
  const isManager = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase());
  // ── client ──
  const [q, setQ] = React.useState(''); const [client, setClient] = React.useState<any>(null);
  const [isNew, setIsNew] = React.useState(false); const [nName, setNName] = React.useState(''); const [nPhone, setNPhone] = React.useState(''); const [nEmail, setNEmail] = React.useState('');
  const [owesOk, setOwesOk] = React.useState(false); const [owesReason, setOwesReason] = React.useState(''); const [owesMsg, setOwesMsg] = React.useState<string | null>(null);
  const [owesOpen, setOwesOpen] = React.useState(false); const [owesVia, setOwesVia] = React.useState<'cash' | 'terminal' | 'other'>('cash'); const [owesBusy, setOwesBusy] = React.useState(false);
  const [allNow, setAllNow] = React.useState(false);   // repeat: take every visit's deposit now (instead of the business setting)
  // ── service ──
  const [serviceId, setServiceId] = React.useState(''); const [addOnIds, setAddOnIds] = React.useState<string[]>([]);
  const [lenAdj, setLenAdj] = React.useState(0); const [price, setPrice] = React.useState('');
  // The service's questions (RX-01 S2): their answers, and the service they were asked for (an answer can make it another).
  const [answers, setAnswers] = React.useState<Answers>({}); const [askedSvcId, setAskedSvcId] = React.useState<string | null>(null);
  // Answers on file the client says have changed (RX-01 S2b), as "client|service|question", so a different client or
  // service starts with what's on file.
  const [keptChanged, setKeptChanged] = React.useState<string[]>([]);
  // Answers the phone assistant took on the call (RX-01 S2e), by question: each is recorded as told to it until the desk
  // changes that one.
  const [fromAssistant, setFromAssistant] = React.useState<string[]>([]);
  // HOW A NEW CLIENT HEARD ABOUT YOU (RX-01 S2d), and the friend when it was one: found on the client list, or their first
  // name and mobile (matched on the server as online, or kept for the team to confirm).
  const [heard, setHeard] = React.useState(''); const [friend, setFriend] = React.useState<{ id: string; name: string } | null>(null);
  const [fq, setFq] = React.useState(''); const [fFirst, setFFirst] = React.useState(''); const [fPhone, setFPhone] = React.useState(''); const [fByName, setFByName] = React.useState(false);
  // "A partner" (RX-03 F1): the business's partners, fetched the first time it's picked.
  const [partner, setPartner] = React.useState<{ id: string; name: string } | null>(null); const [partners, setPartners] = React.useState<{ id: string; name: string }[] | null>(null);
  const [partnersErr, setPartnersErr] = React.useState(false);
  // "Someone on the team" (F2): picked from the team the desk already has; renters' clients are their own.
  const [mate, setMate] = React.useState<{ id: string; name: string } | null>(null);
  const mates = React.useMemo(() => (staff || []).filter((m: any) => bringsClients(m)).map((m: any) => ({ id: String(m.id), name: String(m.name || 'Someone') })).sort((a: any, b: any) => a.name.localeCompare(b.name)), [staff]);
  React.useEffect(() => { if (heard !== 'partner' || partners !== null || partnersErr || !tenantId) return; let live = true;
    void staffJson('/api/partners', { tenantId, action: 'list' }).then((r: any) => { if (!live) return; if (r?.ok && Array.isArray(r.partners)) setPartners(r.partners); else setPartnersErr(true); });
    return () => { live = false; }; }, [heard, partners, partnersErr, tenantId]);
  // How they're booking: a phone call or in person (saved with the booking and its answers).
  const [bookBy, setBookBy] = React.useState<'phone' | 'in_person' | ''>('');   // not chosen: “at the desk”
  // ── when ──
  const [staffId, setStaffId] = React.useState('any'); const [date, setDate] = React.useState(todayStr()); const [time, setTime] = React.useState('');
  const [times, setTimes] = React.useState<any[] | null>(null); const [timesErr, setTimesErr] = React.useState<string | null>(null); const [ownTime, setOwnTime] = React.useState(false);
  const [clash, setClash] = React.useState<string | null>(null); const [overrideReason, setOverrideReason] = React.useState('');
  // Turns (lib/turns): whether the client asked for this person by name, so it uses no turn (or what the rules say).
  const [askedFor, setAskedFor] = React.useState(false);
  // ── extras ──
  const [mode, setMode] = React.useState<Mode>('one');
  const [every, setEvery] = React.useState('2'); const [count, setCount] = React.useState('4');
  const [groupName, setGroupName] = React.useState(''); const [guests, setGuests] = React.useState<Guest[]>([]);
  const [againOf, setAgainOf] = React.useState<string | null>(null);   // booking again a time that was let go (RX-02 R3)
  const [steps, setSteps] = React.useState<Step[]>([]);
  const [groupAfter, setGroupAfter] = React.useState(false);   // a group: everyone together, or one after another
  // ── payment & notes ──
  const [deposit, setDeposit] = React.useState<'link' | 'charge' | 'paid' | 'waive'>('link');
  // How a deposit paid at the desk came in (cash, or a card machine that isn't connected here), for the books.
  const [depVia, setDepVia] = React.useState<'terminal' | 'cash' | 'other'>('terminal');
  // The deposit choice before a group, several services or "take every deposit now" forced a charge, to put back when
  // that's taken back. A choice made by hand wins and clears it.
  const depBefore = React.useRef<'link' | 'charge' | 'paid' | 'waive' | null>(null);
  const [pkg, setPkg] = React.useState(''); const [promo, setPromo] = React.useState(''); const [place, setPlace] = React.useState('');
  const [notes, setNotes] = React.useState(''); const [privateNotes, setPrivateNotes] = React.useState('');
  // Who's here together (board PL-08): the group this booking joins, and anyone coming along who isn't booked.
  const [joinGroup, setJoinGroup] = React.useState<BookPrefill['joinGroup']>(null); const [companions, setCompanions] = React.useState(0);
  const { firestore } = useFirebase();
  const [reminder, setReminder] = React.useState('');   // '' = the business's usual reminder
  // ── flow ──
  const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<any>(null);
  const [cbOpen, setCbOpen] = React.useState(false);
  const [cb, setCb] = React.useState({ reason: 'book', promise: 'none' as 'none' | 'pick', dueAt: '', contactBy: 'call' as 'call' | 'text' | 'email', ownerId: uid || '', promised: '', note: '', tell: true });
  const [draftId, setDraftId] = React.useState<string | null>(null);
  // A PHONE CALL SAVES ITSELF (RX-01 S2c, board TM-05): once it's a phone call and there's a number, the sheet is saved as
  // a call-back on its own and kept up to date, so a dropped call loses nothing. Booking closes it; so does Not needed.
  const draftRef = React.useRef<string | null>(null); React.useEffect(() => { draftRef.current = draftId; }, [draftId]);
  const autoP = React.useRef<Promise<string | null> | null>(null);
  const [autoAt, setAutoAt] = React.useState<string | null>(null); const [autoMade, setAutoMade] = React.useState(false); const [autoOff, setAutoOff] = React.useState(false);

  // Client insights (history, habits, suggestions) — from data already loaded, no extra reads.
  const intel = useClientIntelligence(client, appointments || [], services || []);

  const reset = React.useCallback(() => {
    setQ(''); setClient(null); setIsNew(false); setNName(''); setNPhone(''); setNEmail(''); setOwesOk(false); setOwesReason(''); setOwesMsg(null); setOwesOpen(false); setAllNow(false);
    setServiceId(''); setAddOnIds([]); setLenAdj(0); setPrice(''); setAnswers({}); setAskedSvcId(null); setKeptChanged([]); setFromAssistant([]); setHeard(''); setFriend(null); setPartner(null); setMate(null); setFq(''); setFFirst(''); setFPhone(''); setFByName(false); setBookBy(''); setStaffId('any'); setDate(todayStr()); setTime(''); setTimes(null); setOwnTime(false);
    setClash(null); setOverrideReason(''); setAskedFor(false); setMode('one'); setGuests([]); setSteps([]); setGroupName(''); setGroupAfter(false); setDeposit('link'); setPkg(''); setPromo(''); setPlace(''); setAgainOf(null);
    setNotes(''); setPrivateNotes(''); setJoinGroup(null); setCompanions(0); setReminder(''); setError(null); setDone(null); setCbOpen(false); setDraftId(null); depBefore.current = null;
    draftRef.current = null; autoP.current = null; setAutoAt(null); setAutoMade(false); setAutoOff(false);
  }, []);

  // A client chosen by id (prefill, a saved call-back): taken from the screen's list when it has them, else read on its own.
  const [wantClientId, setWantClientId] = React.useState<string | null>(null);
  const { client: loadedClient } = useClient(wantClientId);
  React.useEffect(() => { if (loadedClient && loadedClient.id === wantClientId) { setClient(loadedClient as any); setWantClientId(null); } }, [loadedClient, wantClientId]);
  const pickClientById = (id: string) => { const c = (clients || []).find((x: any) => x.id === id); if (c) { setClient(c); setWantClientId(null); } else setWantClientId(id); };

  // Resume a saved call-back (this sheet's own snapshot, or the old form's).
  React.useEffect(() => {
    if (!open) return;
    if (!resume) { reset();
      if (prefill) { if (prefill.clientId) pickClientById(prefill.clientId);
        else if (prefill.newClient?.name) { setIsNew(true); setNName(prefill.newClient.name); setNPhone(prefill.newClient.phone || ''); setNEmail(prefill.newClient.email || ''); }
        setAgainOf(prefill.againOf || null); setJoinGroup(prefill.joinGroup || null);
        if (prefill.serviceId) setServiceId(prefill.serviceId); if (prefill.addOnIds?.length) setAddOnIds(prefill.addOnIds); if (prefill.staffId) setStaffId(prefill.staffId);
        if (prefill.date && prefill.date >= todayStr()) setDate(prefill.date); if (prefill.time) setTime(prefill.time); if (prefill.mode) setMode(prefill.mode); if (prefill.guests?.length) setGuests(prefill.guests.map((g) => ({ name: '', phone: '', serviceId: g.serviceId, staffId: g.staffId }))); }
      return; }
    reset(); setDraftId(resume.id || null);
    const s = resume.snapshot || {};
    if (resume.snapshotKind === 'staff_book_sheet') {
      if (s.clientId) pickClientById(s.clientId);
      if (s.isNew) { setIsNew(true); setNName(s.nName || ''); setNPhone(s.nPhone || ''); setNEmail(s.nEmail || ''); }
      setServiceId(s.serviceId || ''); setAddOnIds(s.addOnIds || []); setLenAdj(Number(s.lenAdj) || 0); setPrice(s.price || '');
      setStaffId(s.staffId || 'any'); if (s.date && s.date >= todayStr()) setDate(s.date); setTime(s.time || '');
      setMode(s.mode || 'one'); setEvery(s.every || '2'); setCount(s.count || '4'); setGuests(s.guests || []); setSteps(s.steps || []); setGroupName(s.groupName || '');
      setNotes(s.notes || ''); setPrivateNotes(s.privateNotes || ''); setPromo(s.promo || ''); setPlace(s.place || '');
      if (s.answers && typeof s.answers === 'object') setAnswers(s.answers); if (s.askedSvcId) setAskedSvcId(String(s.askedSvcId)); if (Array.isArray(s.keptChanged)) setKeptChanged(s.keptChanged.map(String).slice(0, 40));
      if (Array.isArray(s.fromAssistant)) setFromAssistant(s.fromAssistant.map(String).slice(0, 20));
      if (typeof s.heard === 'string') setHeard(s.heard); if (s.friend?.id) setFriend({ id: String(s.friend.id), name: String(s.friend.name || '') }); if (s.partner?.id) setPartner({ id: String(s.partner.id), name: String(s.partner.name || '') }); if (s.mate?.id) setMate({ id: String(s.mate.id), name: String(s.mate.name || '') }); if (typeof s.fFirst === 'string') setFFirst(s.fFirst); if (typeof s.fPhone === 'string') setFPhone(s.fPhone); if (s.fFirst || s.fPhone) setFByName(true); if (s.bookBy === 'in_person' || s.bookBy === 'phone') setBookBy(s.bookBy);
    } else {
      // The old quick-book form's snapshot — carry over what maps.
      if (resume.clientId) pickClientById(resume.clientId); else { setIsNew(true); setNName(resume.callerName && resume.callerName !== 'Unknown caller' ? resume.callerName : (s.newClientName || '')); setNPhone(resume.callerPhone || s.newClientPhone || ''); setNEmail(resume.callerEmail || s.newClientEmail || ''); }
      setServiceId(s.selectedService || ''); setAddOnIds(s.addOnIds || []); setStaffId(s.selectedStaff || 'any');
      if (s.aptDate && s.aptDate >= todayStr()) setDate(s.aptDate); setTime(s.aptTime || ''); setNotes(s.clientNotes || ''); setPrivateNotes(s.internalNotes || resume.note || '');
      // The service's questions the phone assistant asked on the call: filled in, told by phone to the assistant.
      if (s.answers && typeof s.answers === 'object' && s.answersFor && s.answersFor === s.selectedService) { setAnswers(s.answers); setAskedSvcId(String(s.answersFor)); setBookBy('phone'); if (s.answersFrom === 'assistant') setFromAssistant(Object.keys(s.answers).slice(0, 20)); }
    }
    setCb((x) => ({ ...x, reason: resume.reason || 'book', contactBy: resume.contactBy || 'call', promised: resume.promised || '', note: resume.note || '', ownerId: resume.ownerId || uid || '' }));
  }, [open, resume]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── derived ──
  const bookable = React.useMemo(() => (services || []).filter((s: any) => s.isActive !== false && s.type !== 'addon' && !s.isAddon), [services]);
  const svc: any = React.useMemo(() => (services || []).find((s: any) => s.id === serviceId) || null, [services, serviceId]);
  const addOnChoices = React.useMemo(() => {
    if (!svc) return [];
    const allowed: string[] = Array.isArray(svc.compatibleAddOnIds) ? svc.compatibleAddOnIds : [];
    return (services || []).filter((s: any) => s.isActive !== false && (s.type === 'addon' || s.isAddon) && (!allowed.length || allowed.includes(s.id)));
  }, [services, svc]);
  const baseLen = (Number(svc?.duration) || 60) + addOnIds.reduce((m, id) => m + (Number((services || []).find((s: any) => s.id === id)?.duration) || 0), 0);
  const length = Math.max(5, baseLen + lenAdj);
  // The questions: the service they were asked for (the one chosen, or the one before an answer switched it).
  const askedSvc: any = askedSvcId ? (services || []).find((s: any) => s.id === askedSvcId) || null : svc;
  const askCheck = askedSvc ? stageCheck(checkOf(askedSvc), 'booking') : null;
  // Answers on file (RX-01 S2b): a kept question is asked as "anything changed?"; until they say it has, what's on file
  // is their answer (it counts toward the length and add-ons like any answer). The answer itself is shown to the people
  // who can see care notes; anyone else asks whether anything's changed without seeing it.
  const kept = askCheck && askedSvc && client?.id && !isNew ? keptFor(askCheck, String(askedSvc.id), client.keptAnswers) : {};
  const keptPrefix = `${client?.id || ''}|${askedSvc?.id || ''}|`;
  const changedNow = keptChanged.filter((k) => k.startsWith(keptPrefix)).map((k) => k.slice(keptPrefix.length));
  const setChanged = (qid: string, on: boolean) => { const k = keptPrefix + qid; setFromAssistant((x) => x.filter((y) => y !== qid)); setKeptChanged((x) => (on ? [...x.filter((y) => y !== k), k] : x.filter((y) => y !== k))); if (on) setAnswers((x) => { const o = { ...x }; delete o[qid]; return o; }); };
  const eff = askCheck ? withKept(askCheck, 'booking', answers, kept, changedNow) : answers;
  // Seeing answers on file is noted in the private-view log, once per client and service (as on their profile).
  const seesKept = canSeeCareNoteContents(tenant, role); const keptCount = Object.keys(kept).length; const keptLogged = React.useRef<Set<string>>(new Set());
  React.useEffect(() => { const key = `${client?.id || ''}|${askedSvc?.id || ''}`;
    if (!keptCount || !seesKept || !client?.id || keptLogged.current.has(key)) return;
    keptLogged.current.add(key); logHealthOpen(tenant, { clientId: String(client.id), what: `Answers on file (booking ${String(askedSvc?.name || 'a service').slice(0, 60)})` });
  }, [client?.id, askedSvc?.id, keptCount, seesKept]); // eslint-disable-line react-hooks/exhaustive-deps
  const asked = askCheck ? questionsFor(askCheck, 'booking', eff) : [];
  const quote = askCheck ? quoteFor(askCheck, askedSvc, services || [], eff, { price: Number(askedSvc?.price) || 0, duration: Number(askedSvc?.duration) || 0 }) : null;
  // An answer that makes it another service: offered (Book a … instead), never done on its own.
  const switchTo: any = quote?.switched && quote.serviceId !== serviceId ? (services || []).find((s: any) => s.id === quote.serviceId) || null : null;
  // The minutes their answers add, kept in the length the sheet books and looks for times with.
  const answerMin = quote && !switchTo ? Math.max(0, Math.round(quote.addMinutes)) : 0;
  const fullLen = length + answerMin;
  const answerMissing = asked.find((x) => x.kind !== 'photo' && x.kind !== 'number' && x.required !== false && (eff[x.id] === undefined || eff[x.id] === '' || (Array.isArray(eff[x.id]) && !(eff[x.id] as any[]).length))) || null;
  // When their answers change the length, the time is chosen again (an answer that changes nothing keeps it).
  const answerMinWas = React.useRef(answerMin);
  React.useEffect(() => { if (answerMinWas.current !== answerMin) { answerMinWas.current = answerMin; setTime(''); } }, [answerMin]);
  // A number left at 0 is its answer (what the stepper shows).
  const answersOut = (): Answers => { const o: Answers = { ...eff }; for (const x of asked) if (x.kind === 'number' && o[x.id] === undefined) o[x.id] = 0; return o; };
  // THE CLIENT'S OWN TIME NEEDS: with a client and service chosen, reserve their usual length (and the extra-time charge, if
  // the business charges for it). Shown as a note, and one tap goes back to the standard length.
  const clientExtra = client?.id && serviceId ? extraMinutesFor(client, serviceId) : 0;
  const clientExtraCents = client?.id && svc ? extraChargeCents(tenant, svc, client, serviceId) : 0;
  const [timingApplied, setTimingApplied] = React.useState<string | null>(null);
  React.useEffect(() => { const key = `${client?.id || ''}|${serviceId}`;
    if (!client?.id || !serviceId || !clientExtra) { setTimingApplied(null); return; }
    if (timingApplied === key || timingApplied === `${key}|off`) return;   // applied already, or turned off by hand
    setLenAdj(clientExtra); if (clientExtraCents > 0) setPrice(String(((Number(svc?.price) || 0) + clientExtraCents / 100).toFixed(2))); setTimingApplied(key);
  }, [client?.id, serviceId, clientExtra, clientExtraCents]); // eslint-disable-line react-hooks/exhaustive-deps
  const qualified = React.useMemo(() => (staff || []).filter((m: any) => onTeam(m) && (!svc?.staffIds?.length || svc.staffIds.includes(m.id))), [staff, svc]);
  // THE SOLO PLAN (or a team of one): no provider choices anywhere, and a group is booked one after another.
  const solo = soloBusiness(tenant, staff || []);
  const turnsOn = rulesOf(tenant?.turns).on && moduleEnabled(tenant, 'kiosk');
  // (With turns on, "anyone" is whoever's next that's free then: the server picks it when booking; today, the sheet names who's next now.)
  const standing = useTurnStanding(tenantId, turnsOn && open);
  const after = solo || groupAfter;
  // Finding the client: searched on the server (hooks/use-clients), plus any list the screen already had.
  const qSettled = useDebounced(q.trim().length >= 2 ? q : '', 200);
  const { clients: found } = useClientSearch(qSettled, 6);
  const fSettled = useDebounced(heard === 'client-referral' && !friend && fq.trim().length >= 2 ? fq : '', 200);
  const { clients: fFound } = useClientSearch(fSettled, 5);
  const fMatches = React.useMemo(() => {
    const t = fq.trim().toLowerCase(); if (t.length < 2 || friend) return [];
    const d = digits(t);
    const local = (clients || []).filter((c: any) => String(c.name || '').toLowerCase().includes(t) || (d.length >= 3 && digits(c.phone).includes(d)));
    const m = new Map<string, any>(); for (const c of [...fFound, ...local]) if (c?.id && c.id !== client?.id) m.set(c.id, c); return [...m.values()].slice(0, 5);
  }, [fq, fFound, clients, friend, client?.id]);
  const matches = React.useMemo(() => {
    const t = q.trim().toLowerCase(); if (t.length < 2) return [];
    const d = digits(t);
    const local = (clients || []).filter((c: any) => String(c.name || '').toLowerCase().includes(t) || (d.length >= 3 && digits(c.phone).includes(d)) || String(c.email || '').toLowerCase().includes(t));
    const m = new Map<string, any>(); for (const c of [...found, ...local]) m.set(c.id, c); return [...m.values()].slice(0, 6);
  }, [q, clients, found]);
  // Someone new who may already be a client: same number, same email, or the same full name.
  const dupeTerm = useDebounced(!isNew ? '' : digits(nPhone).length >= 7 ? digits(nPhone).slice(-7) : nEmail.trim().includes('@') ? nEmail.trim() : nName.trim().length > 3 ? nName.trim() : '', 300);
  const { clients: dupeHits } = useClientSearch(dupeTerm, 10);
  const dupes = React.useMemo(() => {
    if (!isNew) return [];
    const p = digits(nPhone), e = nEmail.trim().toLowerCase(), n = nName.trim().toLowerCase();
    const same = (c: any) => (p.length >= 7 && digits(c.phone).endsWith(p.slice(-7))) || (e && String(c.email || '').toLowerCase() === e) || (n.length > 3 && String(c.name || '').toLowerCase() === n);
    const m = new Map<string, any>(); for (const c of [...dupeHits, ...(clients || [])]) if (same(c)) m.set(c.id, c); return [...m.values()].slice(0, 3);
  }, [isNew, nPhone, nEmail, nName, clients, dupeHits]);
  const owes = Number(client?.outstandingBalance) || 0;
  const owesRule = unpaidFeeRuleOf(tenant);                      // next_visit · keep_booking · before_booking
  const owesBlocks = owes > 0 && owesRule === 'before_booking' && !owesOk;
  // What this booking takes, by the business's rules for this client (RX-01 S3c): the service's deposit, none for a
  // returning client when the business chose that, Guardian's for a poor history, or the whole price for extra
  // caution. The server decides on booking; this is the same plan, so the sheet says the same. ("Collected with the
  // deposit" rides it too.)
  // A group (RX-02 R2): how many people, so a group at your size or more always pays.
  const groupN = mode === 'group' ? guests.length + 1 : mode === 'one' && joinGroup ? joinGroup.size + 1 : 0;
  const planNow = svc ? resolveBookingPlan({ tenant, service: svc, price: Number(price) || Number(svc.price) || 0, client: isNew ? null : client, byStaff: true,
    isNewClient: isNew || !client ? true : client.beenBefore === true ? false : null, groupSize: groupN } as any) : null;
  // The organizer pays one deposit that adds up everyone's own (her answer, Dec 10). Guests are worked out here as new
  // clients; the server works out each person's real rules when booking, and the sheet goes by what it asked.
  const groupDeps = mode === 'group' && svc ? (() => {
    const rows = [{ name: String(client?.name || nName.trim() || 'Organizer'), cents: planNow?.depositCents || 0 },
      ...guests.map((g) => { const sv: any = (services || []).find((x: any) => x.id === g.serviceId);
        return { name: g.name.trim() || 'Guest', cents: sv ? resolveBookingPlan({ tenant, service: sv, price: Number(sv.price) || 0, client: null, byStaff: true, isNewClient: true, groupSize: groupN } as any).depositCents || 0 : 0 }; })];
    const gMin = bookingRulesOf(tenant).groupAlwaysPays;
    return { rows, total: rows.reduce((t, r) => t + r.cents, 0), big: gMin > 0 && groupN >= gMin, gMin };
  })() : null;
  const depCentsNow = groupDeps ? groupDeps.total : planNow?.depositCents || 0;
  const payerFirst = String(client?.name || nName.trim() || 'The organizer').split(' ')[0];
  const withDeposit = owes > 0 && owesRule === 'with_deposit' && !owesOk && mode === 'one' && depCentsNow > 0 && deposit !== 'waive';
  const cardLabel = hasRealCard(client) ? `Charge ${client?.cardOnFile?.last4 ? `•••• ${client.cardOnFile.last4}` : 'their saved card'}` : null;
  const seriesPolicy = seriesDepositOf(tenant); const seriesDays = seriesDepositDaysOf(tenant);
  const packages = (Array.isArray(client?.activePackages) ? client.activePackages : []).filter((p: any) => Number(p.sessionsRemaining) > 0);
  const hasDeposit = depCentsNow > 0;
  const placeOpts = svc ? placeOptionsOf(svc) : [];
  const accent = pageAccent(tenant) || 'hsl(var(--primary))';

  // Real open times whenever the service, provider, day or length changes.
  React.useEffect(() => {
    if (!open || !serviceId || !date) { setTimes(null); return; }
    let live = true; setTimesErr(null); setTimes(null);
    staffJson('/api/appointments/open-times', { tenantId, serviceId, staffId, date, addOnIds, ...(lenAdj || answerMin ? { durationMinutes: fullLen } : {}) })
      .then((r: any) => { if (!live) return; if (r.ok) setTimes(r.times || []); else setTimesErr(r.error || 'Couldn’t load open times.'); });
    return () => { live = false; };
  }, [open, tenantId, serviceId, staffId, date, addOnIds.join(','), lenAdj, answerMin]); // eslint-disable-line react-hooks/exhaustive-deps

  const clientBody = () => (client ? { id: client.id } : { name: nName.trim(), phone: nPhone.trim(), email: nEmail.trim() });
  const first = String(client?.name || nName || '').trim().split(' ')[0] || 'them';
  // Growing the booking into a group, several services or a repeat. A group or several services can't wait on a pay link.
  const toMode = (v: Mode, init?: () => void) => { setMode(v); init?.(); if ((v === 'group' || v === 'steps') && deposit === 'link') { depBefore.current = deposit; setDeposit('charge'); } };
  // Back to a single booking: the extra people, services or repeat go, and so does a deposit choice they forced.
  const backToOne = () => { setMode('one'); setGuests([]); setSteps([]); setGroupName(''); setGroupAfter(false); setAllNow(false); if (depBefore.current) { setDeposit(depBefore.current); depBefore.current = null; } };
  const validate = (): string | null => {
    if (!client && !(isNew && nName.trim())) return 'Choose a client, or add a new one.';
    if (!client && isNew && digits(nPhone).length < 7 && !/@/.test(nEmail)) return 'Add a phone number or email for the new client.';
    if (owesBlocks) return `${client?.name?.split(' ')[0] || 'They'} owe ${money(owes)}, and your policy is to take it before booking again. Take the payment${isManager ? ', or book anyway with a reason' : ', or ask a manager'}.`;
    if (!svc) return 'Choose a service.';
    if (answerMissing) return `Ask ${first}: “${answerMissing.label}”`;
    if (switchTo) return `Their answer makes this ${/^[aeiou]/i.test(String(switchTo.name)) ? 'an' : 'a'} ${switchTo.name}. Book that instead, or change the answer.`;
    if (!time) return 'Choose a time.';
    if (mode === 'group' && !guests.length) return 'Add someone, or remove the group.';
    if (mode === 'group' && guests.some((g) => !g.name.trim() || !g.serviceId)) return 'Each person needs a name and a service.';
    if (mode === 'steps' && (!steps.length || steps.some((s) => !s.serviceId || (!solo && !s.staffId)))) return solo ? 'Each added service needs a service.' : 'Each added service needs a service and a person.';
    if (clash && !overrideReason.trim()) return 'Add a reason to book over the clash, or pick another time.';
    return null;
  };
  const oneBody = (extra: any = {}) => ({
    tenantId, source: 'front-desk', ...(bookBy ? { channel: bookBy } : {}), serviceId, staffId, startTime: new Date(`${date}T${time}:00`).toISOString(), client: clientBody(), addOnIds,
    ...(againOf ? { againOf } : {}),   // (the let-go booking this books again: it leaves Not confirmed yet)
    // Joining a group from a visit: the booking route sets the group fields and prices it at the group's new size.
    ...(mode === 'one' && joinGroup ? joinPatch(joinGroup) : {}),
    // Their answers, as told to the desk, with the service they were asked for (the engine works the effects out again).
    ...(askCheck && askedSvc ? { answers: answersOut(), answersFor: askedSvc.id, answersHow: 'spoken', ...(fromAssistant.length ? { answersFromAssistant: fromAssistant } : {}) } : {}),
    ...(turnsOn && staffId !== 'any' ? { askedFor } : {}),
    // A length the desk changed is sent whole (their answers' minutes in it); otherwise the engine adds those minutes itself.
    ...(lenAdj ? { durationMinutes: Math.min(600, fullLen) } : {}), ...(price.trim() && Number(price) >= 0 ? { price: Number(price) } : {}),
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    internalNotes: [privateNotes.trim(), owes > 0 && owesOk && owesReason.trim() ? `Booked with ${money(owes)} owed (manager) — ${owesReason.trim()}` : ''].filter(Boolean).join(' · '),
    ...(promo.trim() ? { promoCode: promo.trim() } : {}), ...(pkg ? { redeemPackageId: pkg } : {}), ...(place ? { place } : {}),
    ...(reminder ? { reminderHoursBefore: Number(reminder) } : {}),
    ...(draftRef.current || draftId ? { callbackDraftId: draftRef.current || draftId } : {}),
    ...(isNew && !client && heard ? { heardFrom: heard } : {}),
    ...(isNew && !client && heard === 'client-referral' && friend ? { referrerClientId: friend.id } : {}),
    ...(isNew && !client && heard === 'partner' && partner ? { referrerPartnerId: partner.id } : {}),
    ...(isNew && !client && heard === 'team' && mate ? { referrerStaffId: mate.id } : {}),
    ...(isNew && !client && heard === 'client-referral' && !friend && fFirst.trim() && digits(fPhone).length >= 10 ? { referredBy: { firstName: fFirst.trim().slice(0, 40), phone: fPhone.trim() } } : {}),
    // (Always with a pay link: the server keeps it only when something's to pay, which it decides for this client.)
    ...(deposit === 'link' ? { holdUntil: new Date(Date.now() + 24 * 3600000).toISOString() } : {}),
    ...(clash && overrideReason.trim() ? { overrideConflict: { reason: overrideReason.trim() } } : {}),
    ...extra,
  });

  const book = async () => {
    const v = validate(); if (v) { setError(v); return; }
    setBusy(true); setError(null);
    if (autoP.current) await autoP.current;   // a call-back saving itself finishes first, so booking closes it
    let out: any;
    if (mode === 'one') out = await staffJson('/api/appointments/book', oneBody());
    else if (mode === 'repeat') {
      const n = Math.max(2, Math.min(26, Number(count) || 2)), w = Math.max(1, Math.min(12, Number(every) || 1));
      // Their answers describe how things are now, so they go on the first visit only (later visits keep their own length).
      const items = Array.from({ length: n }, (_, i) => { const st = new Date(new Date(`${date}T${time}:00`).getTime() + i * w * 7 * 864e5); const b: any = oneBody({ startTime: st.toISOString() }); delete b.tenantId;
        if (i > 0) { delete b.answers; delete b.answersFor; delete b.answersHow; delete b.heardFrom; delete b.referrerClientId; delete b.referrerPartnerId; delete b.referrerStaffId; delete b.referredBy; if (lenAdj) b.durationMinutes = Math.min(600, length); else delete b.durationMinutes; } return b; });
      out = await staffJson('/api/appointments/book-many', { tenantId, kind: 'series', items, ...(allNow ? { seriesDeposit: 'all_now' } : {}) });
      if (!out?.ok && out?.needsCard) { setBusy(false); setError(out.error); return; }
    } else if (mode === 'group') {
      const main = oneBody(); delete (main as any).tenantId;
      // Together: everyone at the same time. One after another (always, on the solo plan): each starts when the last ends.
      let at = new Date(main.startTime).getTime() + fullLen * 60000;
      const items = [main, ...guests.map((g) => { const sv = (services || []).find((x: any) => x.id === g.serviceId); const st = after ? new Date(at).toISOString() : main.startTime; if (after) at += (Number(sv?.duration) || 60) * 60000;
        return { source: 'front-desk', serviceId: g.serviceId, staffId: solo ? staffId : (g.staffId || 'any'), startTime: st, client: { name: g.name.trim(), phone: g.phone.trim() } }; })];
      out = await staffJson('/api/appointments/book-many', { tenantId, kind: 'group', items, groupName: groupName.trim() || null });
    } else {
      const main = oneBody(); delete (main as any).tenantId;
      let at = new Date(main.startTime).getTime() + fullLen * 60000;
      const items = [main, ...steps.map((s) => { const sv = (services || []).find((x: any) => x.id === s.serviceId); const st = new Date(at); at += (Number(sv?.duration) || 60) * 60000;
        return { source: 'front-desk', serviceId: s.serviceId, staffId: solo ? staffId : s.staffId, startTime: st.toISOString(), client: clientBody() }; })];
      out = await staffJson('/api/appointments/book-many', { tenantId, kind: 'visit', items });
    }
    // (A single booking closes its call-back on the server; several at once close it here.)
    if (out?.ok && mode !== 'one' && draftRef.current) void staffJson('/api/callbacks', { tenantId, id: draftRef.current, action: 'resolve', outcome: 'booked', note: 'Booked from the call-back' });
    if (!out?.ok) {
      setBusy(false);
      // A clash on a named provider → managers may book over it with a reason.
      if (out?.status === 409 && mode === 'one' && staffId !== 'any' && isManager && !clash) setClash(out.error || 'That time clashes with another booking.');
      setError(out?.error || 'Not booked — nothing was saved.');
      return;
    }
    // Deposit, through the desk's deposit route (single bookings; linked ones use the pay link in their messages).
    let depositNote: string | null = null;
    const firstId = out.appointmentId || out.appointments?.[0]?.appointmentId || out.results?.find((x: any) => x.ok)?.appointmentId;
    // Which bookings owe a deposit now: every visit for "all now"; otherwise just the first (the rest are covered or scheduled).
    const dueNow: string[] = mode === 'repeat' && (allNow || out.depositPolicy === 'all_now') ? (out.results || []).filter((x: any) => x.ok).map((x: any) => x.appointmentId) : firstId ? [firstId] : [];
    // (One booking: what the server asked for is the truth. A returning client may owe nothing; extra caution the whole price.)
    // (A group: the server's total for everyone, on the organizer's booking, RX-02 R2.)
    const depDue = mode === 'one' || mode === 'group' ? Math.max(0, Number(out.depositCents) || 0) : null;
    const owesDep = depDue === null ? hasDeposit : depDue > 0;
    // A group's deposit is only taken the way the desk chose it on the sheet; one the sheet didn't show is left on the
    // organizer's booking, and said.
    const chose = mode !== 'group' || hasDeposit;
    const payWord = out.fullPayment ? 'Payment' : 'Deposit';
    if (hasDeposit && depDue === 0) depositNote = 'No deposit was due for them, by your rules, so nothing was taken or sent.';
    if (owesDep && deposit !== 'link' && dueNow.length && chose) {
      const action = deposit === 'charge' ? 'charge' : deposit === 'paid' ? 'settled' : 'waive';
      let okCount = 0; let lastErr = ''; let notice = '';
      for (const id of dueNow) {
        const d = await staffJson('/api/appointments/desk-deposit', { tenantId, appointmentId: id, action, ...(action === 'settled' ? { via: depVia } : {}) });
        if (d?.ok) okCount++; else lastErr = d?.error || '';
        // Paid already (on the card reader, or another way): the desk is told, so nothing is taken twice unseen.
        if (d?.ok && (d.paidTwice || d.viaReader) && d.message) notice = d.message;
      }
      const what = deposit === 'charge' ? 'charged to their card' : deposit === 'paid' ? 'marked as paid' : 'waived';
      depositNote = notice || (okCount === dueNow.length ? `${dueNow.length > 1 ? `${dueNow.length} deposits` : payWord} ${what}.` : `Booked — but ${dueNow.length - okCount} deposit${dueNow.length - okCount === 1 ? '' : 's'} didn’t go through${lastErr ? `: ${lastErr}` : ''}. Take it from the booking.`);
    } else if (owesDep && deposit === 'link') depositNote = `They’ve been sent a link to pay the ${out.fullPayment ? 'whole price' : 'deposit'}. The time is held for 24 hours.`;
    else if (owesDep && !chose) depositNote = `Booked, with ${money((depDue || 0) / 100)} due for the group. Take it from ${payerFirst}’s booking.`;
    if (hasDeposit && mode === 'repeat' && !(allNow || out.depositPolicy === 'all_now')) depositNote = `${depositNote ? `${depositNote} ` : ''}${out.depositPolicy === 'before_each' ? `Each later visit’s deposit is taken ${seriesDays} days before it.` : 'Later visits are held by their card on file — no more deposits.'}`;
    if (hasDeposit && mode === 'steps') depositNote = `${depositNote ? `${depositNote} ` : ''}One deposit covers the whole visit.`;
    if (mode === 'group' && (depDue || 0) > 0 && chose) depositNote = `${depositNote ? `${depositNote} ` : ''}One deposit for everyone, ${money((depDue || 0) / 100)}, on ${payerFirst}’s booking. Each person’s share comes off their own bill at checkout.`;
    setBusy(false);
    const joined = mode === 'one' && joinGroup ? afterJoinPatches(joinGroup) : [];
    if (firestore && tenantId && firstId && (companions > 0 || joined.length)) {
      try {
        const b = writeBatch(firestore); const ref = (id: string) => doc(firestore, 'tenants', tenantId, 'appointments', id);
        if (companions > 0) b.update(ref(firstId), { companions: clampCompanions(companions) });
        joined.forEach((p) => b.update(ref(p.id), p.patch));
        await b.commit();
      } catch { depositNote = `${depositNote ? `${depositNote} ` : ''}${joined.length ? 'Booked, but the rest of the group didn’t learn the new size. Check the group from the visit.' : 'Booked, but who’s coming along didn’t save. Add it on the visit.'}`; }
    }
    setDone({ ...out, firstId, depositNote, when: new Date(`${date}T${time}:00`), who: client?.name || nName.trim() });
  };

  // Nothing suits → the waitlist (the same list online clients join), with who, what and when they'd like.
  const joinWaitlist = async () => {
    const name = client?.name || nName.trim(); const phone = client?.phone || nPhone.trim(); const email = client?.email || nEmail.trim();
    if (!name || (!digits(phone) && !/@/.test(email))) { setError('Choose the client (or add their name and phone or email) first.'); return; }
    if (!svc) { setError('Choose a service first.'); return; }
    setBusy(true); setError(null);
    const who = staffId !== 'any' ? (staff || []).find((m: any) => m.id === staffId)?.name : null;
    const r: any = await fetch('/api/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, action: 'join', source: 'front-desk', name, phone, email, serviceId,
      note: [`Wants ${new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}`, who ? `with ${who}` : '', notes.trim()].filter(Boolean).join(' · ').slice(0, 200) }) })
      .then((x) => x.json()).catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { setError(r?.error || 'Couldn’t add them to the waitlist.'); return; }
    setDone({ waitlist: true, already: !!r.alreadyOn, who: name });
  };

  // (Answers to questions kept on their profile stay out of a call-back, which the whole team can open: resumed, they're
  //  asked again, or shown as on file to the people who can see care notes.)
  const keepIds = (askCheck?.questions || []).filter((x) => x.keep).map((x) => x.id);
  const snapNow = () => ({ clientId: client?.id || null, isNew, nName, nPhone, nEmail, serviceId, addOnIds, lenAdj, price, staffId, date, time, mode, every, count, guests, steps, groupName, notes, privateNotes, promo, place,
    answers: Object.fromEntries(Object.entries(answers).filter(([k]) => !keepIds.includes(k))), askedSvcId, keptChanged, bookBy, heard, friend, partner, mate, fFirst, fPhone, fromAssistant });
  // Saved on its own (one save at a time, each after the last, so there's only ever one call-back for the call).
  const autoSave = () => {
    const before = autoP.current;
    const run = (async () => { if (before) await before.catch(() => null);
      const had = draftRef.current;
      const r: any = await staffJson('/api/callbacks', { tenantId, action: 'create', auto: true, id: had || undefined, clientId: client?.id || null,
        callerName: client?.name || nName.trim(), callerPhone: client?.phone || nPhone.trim(), callerEmail: client?.email || nEmail.trim(),
        reason: 'book', note: 'Saved on its own during the call, in case it dropped.', snapshot: snapNow() }).catch(() => null);
      if (r && r.ok === false && r.status >= 400 && r.status < 500) { setAutoOff(true); return had; }   // refused (no number on their record): it stops trying
      if (!r?.ok || !r.id || r.closed) return had;
      draftRef.current = r.id; setDraftId(r.id); setAutoAt(new Date().toISOString()); if (!had) setAutoMade(true); return r.id as string; })();
    autoP.current = run; return run;
  };
  const hasNumber = client ? digits(client.phone).length >= 7 || !!client.phoneHint || client.contactHidden === true : isNew && digits(nPhone).length >= 10;
  const autoKey = open && !done && !autoOff && !busy && bookBy === 'phone' && hasNumber ? JSON.stringify(snapNow()) : '';
  React.useEffect(() => { if (!autoKey) return; const t = setTimeout(() => { void autoSave(); }, 1500); return () => clearTimeout(t); }, [autoKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const notNeeded = async () => {
    if (autoP.current) await autoP.current; const id = draftRef.current; setAutoOff(true);
    if (id && autoMade) { await staffJson('/api/callbacks', { tenantId, id, action: 'resolve', outcome: 'other', note: 'Not needed' }); draftRef.current = null; setDraftId(null); }
    setAutoAt(null);
  };

  const saveCallback = async () => {
    setBusy(true); setError(null);
    if (autoP.current) await autoP.current;   // the call-back it saved on its own is the one this saves
    const snapshot = snapNow();
    const r: any = await staffJson('/api/callbacks', {
      tenantId, action: 'create', id: draftRef.current || draftId || undefined, clientId: client?.id || null,
      callerName: client?.name || nName.trim(), callerPhone: client?.phone || nPhone.trim(), callerEmail: client?.email || nEmail.trim(),
      reason: cb.reason, timePromised: cb.promise === 'pick', dueAt: cb.promise === 'pick' && cb.dueAt ? new Date(cb.dueAt).toISOString() : undefined,
      contactBy: cb.contactBy, ownerId: cb.ownerId || null, promised: cb.promised, note: cb.note, snapshot,
    });
    if (!r?.ok) { setBusy(false); setError(r?.error || 'Couldn’t save the call-back.'); return; }
    let told = '';
    if (cb.tell) { const t: any = await staffJson('/api/callbacks', { tenantId, id: r.id, action: 'update', tellCaller: true }); if (t?.told) told = t.toldBy === 'email' ? ' — we emailed them' : ' — we texted them'; }
    setBusy(false); setDone({ callback: true, told });
  };

  if (!open) return null;
  const inp = 'h-11 w-full rounded-xl px-3.5 text-[15px] outline-none';
  const inpS = { background: 'var(--card)', border: '1px solid var(--line)', color: 'var(--ink)' } as React.CSSProperties;
  const visitLink = done?.checkInToken || done?.appointments?.[0]?.checkInToken ? `${window.location.origin}/check-in/${done.checkInToken || done.appointments[0].checkInToken}` : null;

  return (
    <div className="desk fixed inset-0 z-50 flex justify-end" style={{ background: 'rgba(28,25,23,.45)', ...deskAccent(accent), ...(away ? { display: 'none' } : {}) }} onClick={onClose}>
      <style>{DESK_CSS}</style>
      <div role="dialog" aria-modal="true" aria-label="Book an appointment" onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-xl flex-col" style={{ background: 'var(--paper)', color: 'var(--ink)', fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }}>
        <header className="flex items-center justify-between gap-2 px-5 pb-3 pt-5">
          <div><p className="text-[20px] font-semibold">{done?.waitlist ? 'On the waitlist' : done?.callback ? 'Saved for a call-back' : done ? 'Booked' : resume?.fromCheckout ? 'Book the next visit' : resume ? 'Resume call-back' : onSwitch ? 'New' : 'Book'}</p>
            {!done && !onSwitch && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Checked and saved by the same booking system as online bookings.</p>}</div>
          <Btn quiet onClick={onClose} label="Close">Close</Btn>
        </header>
        {onSwitch && !done && !resume && <div className="px-5 pb-3"><NewTabs on="booking" onPick={(v) => { if (v !== 'booking') onSwitch(v, { date, time: time || null, staffId: staffId !== 'any' ? staffId : null }); }} /></div>}

        {done ? (
          <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-6">
            {done.waitlist ? <Card><p className="text-[15px]">{done.who} {done.already ? 'was already on' : 'is on'} the waitlist for {svc?.name}. They’ll be offered a time when one opens.</p></Card>
            : done.callback ? <Card><p className="text-[15px]">It’s in <b>POS → Needs attention → Callbacks</b>{done.told}. Resume it from there to finish the booking.</p></Card> : <>
              <Card>
                <p className="text-[17px] font-semibold">{done.who || 'Client'} · {svc?.name}</p>
                <p className="text-[15px]">{done.when.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} at {done.when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</p>
                {mode === 'repeat' && <p className="text-[14px]">{done.booked} of {done.results?.length} dates booked{done.results?.some((x: any) => !x.ok) ? `. Not free: ${done.results.filter((x: any) => !x.ok).map((x: any) => new Date(x.startTime).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })).join(', ')}` : ''}.</p>}
                {mode === 'group' && <p className="text-[14px]">{done.booked} people booked {after ? 'one after another' : 'together'}{groupName ? `, ${groupName}` : ''}.</p>}
                {mode === 'steps' && <p className="text-[14px]">{done.booked} services, one after another.</p>}
                {done.packageRedeemed === false && <p className="text-[14px]" style={{ color: 'var(--warn)' }}>The package had no sessions left — nothing was taken off it.</p>}
                {done.depositNote && <p className="text-[14px]">{done.depositNote}</p>}
                <p className="text-[13px]" style={{ color: 'var(--muted)' }}>They’ve been sent a confirmation with their visit link.</p>
              </Card>
              <div className="flex flex-wrap gap-2">
                {visitLink && <Btn quiet onClick={() => { navigator.clipboard?.writeText(visitLink); setError('Visit link copied.'); }}>Copy visit link</Btn>}
                {done.firstId && <Btn quiet onClick={async () => { const r = await fetch('/api/notifications/resend-confirmation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, appointmentId: done.firstId }) }).then((x) => x.json()).catch(() => ({})); setError(r?.ok !== false ? 'Confirmation sent again.' : r?.error || 'Couldn’t resend.'); }}>Resend confirmation</Btn>}
                {visitLink && typeof navigator !== 'undefined' && (navigator as any).share && <Btn quiet onClick={() => (navigator as any).share({ title: 'Your appointment', url: visitLink }).catch(() => {})}>Share</Btn>}
                <Btn quiet onClick={() => window.print()}>Print</Btn>
              </div>
            </>}
            {error && <p className="text-[14px] font-semibold">{error}</p>}
            <div className="grid grid-cols-2 gap-2"><Btn quiet big onClick={reset}>Book another</Btn><Btn big onClick={onClose}>Done</Btn></div>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-4">
              <Card>
                <div className="flex flex-wrap items-center justify-between gap-2"><H>Client</H>
                  <Seg label="How they’re booking" value={bookBy as 'phone' | 'in_person'} onChange={(v) => setBookBy(v)} options={[['phone', 'Phone call'], ['in_person', 'In person']]} /></div>
                {autoAt && bookBy === 'phone' && <div className="flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2" role="status" style={{ background: 'var(--soft)' }}>
                  <span className="min-w-0 flex-1 text-[13px]" style={{ color: 'var(--muted)' }}>{autoMade ? `Saved as a call-back at ${new Date(autoAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tenantTimeZone(tenant) })}, in case the call drops. Booking closes it.` : 'This call-back is kept up to date as you go. Booking closes it.'}</span>
                  {autoMade && <button type="button" onClick={() => void notNeeded()} className="min-h-[44px] rounded-full px-3 text-[13px] font-semibold" style={{ background: 'var(--card, #fff)' }}>Not needed</button>}
                </div>}
                {client ? (
                  <div className="flex items-center justify-between gap-2">
                    <div><p className="text-[15px] font-semibold">{client.name}</p><p className="text-[13px]" style={{ color: 'var(--muted)' }}>{[client.phone, client.email].filter(Boolean).join(' · ')}</p></div>
                    <Btn quiet onClick={() => { setClient(null); setOwesOk(false); setPkg(''); }}>Change</Btn>
                  </div>
                ) : isNew ? (
                  <div className="space-y-2">
                    <input value={nName} onChange={(e) => setNName(e.target.value)} placeholder="Full name" className={inp} style={inpS} />
                    <input value={nPhone} onChange={(e) => setNPhone(e.target.value)} placeholder="Phone" inputMode="tel" className={inp} style={inpS} />
                    <input value={nEmail} onChange={(e) => setNEmail(e.target.value)} placeholder="Email" type="email" className={inp} style={inpS} />
                    {dupes.map((c: any) => <button key={c.id} type="button" onClick={() => { setClient(c); setIsNew(false); }} className="w-full rounded-2xl p-3 text-left text-[14px]" style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)' }}>Already a client? <b>Use {c.name}</b> {(c.phone || c.phoneHint) ? `· ${c.phone || c.phoneHint}` : ''}</button>)}
                    <button type="button" className="text-[13px] underline" onClick={() => setIsNew(false)}>Search existing clients instead</button>
                    <div className="space-y-2 pt-1">
                      <p id="heard-label" className="text-[13.5px] font-semibold">How did they hear about you?</p>
                      <div role="radiogroup" aria-labelledby="heard-label" className="flex flex-wrap gap-1.5">
                        {HEARD_FROM.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={heard === k} onClick={() => { setHeard(heard === k ? '' : k); setFriend(null); setPartner(null); setMate(null); setFq(''); }}
                          className="min-h-[44px] rounded-full px-4 text-[14px] font-medium" style={heard === k ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>{l}</button>)}
                      </div>
                      {heard === 'partner' && (partner ? <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ background: 'var(--soft)' }}>
                          <span className="min-w-0 flex-1 text-[14px]"><b>{partner.name}</b> sent them. Counted on {partner.name}’s numbers in Referrals.</span>
                          <button type="button" onClick={() => setPartner(null)} className="min-h-[44px] rounded-full px-3 text-[13px] font-semibold">Change</button></div>
                        : partnersErr ? <div className="flex items-center gap-2"><p className="min-w-0 flex-1 text-[13px]" style={{ color: 'var(--muted)' }}>Your partners couldn’t load.</p>
                          <button type="button" onClick={() => setPartnersErr(false)} className="min-h-[44px] rounded-full px-3 text-[13px] font-semibold">Try again</button></div>
                        : partners === null ? <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Finding your partners…</p>
                        : partners.length ? <div role="radiogroup" aria-label="Which partner sent them?" className="flex flex-wrap gap-1.5">
                          {partners.map((p) => <button key={p.id} type="button" role="radio" aria-checked={false} onClick={() => setPartner({ id: p.id, name: p.name })} className="min-h-[44px] rounded-full px-4 text-[14px] font-medium" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>{p.name}</button>)}</div>
                        : <p className="text-[13px]" style={{ color: 'var(--muted)' }}>No partners yet. A manager adds them in Referrals, under Partners.</p>)}
                      {heard === 'team' && (mate ? <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ background: 'var(--soft)' }}>
                          <span className="min-w-0 flex-1 text-[14px]"><b>{mate.name.split(' ')[0]}</b> sent them. Counted on {mate.name.split(' ')[0]}’s numbers.</span>
                          <button type="button" onClick={() => setMate(null)} className="min-h-[44px] rounded-full px-3 text-[13px] font-semibold">Change</button></div>
                        : <div role="radiogroup" aria-label="Who on the team sent them?" className="flex flex-wrap gap-1.5">
                          {mates.map((m) => <button key={m.id} type="button" role="radio" aria-checked={false} onClick={() => setMate(m)} className="min-h-[44px] rounded-full px-4 text-[14px] font-medium" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>{m.name}</button>)}</div>)}
                      {heard === 'client-referral' && (friend ? <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ background: 'var(--soft)' }}>
                          <span className="min-w-0 flex-1 text-[14px]"><b>{friend.name}</b> sent them.{referralSettingsOf(tenant).on ? ' Their thank-you follows your referral rules.' : ' Kept on the new client’s profile.'}</span>
                          <button type="button" onClick={() => setFriend(null)} className="min-h-[44px] rounded-full px-3 text-[13px] font-semibold">Change</button></div>
                        : !fByName ? <div className="space-y-1.5">
                          <input value={fq} onChange={(e) => setFq(e.target.value)} placeholder="Their friend’s name or number" className={inp} style={inpS} aria-label="Find the friend who sent them" />
                          {fMatches.map((c: any) => <button key={c.id} type="button" onClick={() => { setFriend({ id: c.id, name: String(c.name || 'A client') }); setFq(''); }} className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3 text-left" style={{ background: 'var(--soft)' }}>
                            <span className="text-[14.5px] font-medium">{c.name}</span><span className="text-[13px]" style={{ color: 'var(--muted)' }}>{c.phone || c.phoneHint || ''}</span></button>)}
                          {referralSettingsOf(tenant).on && <button type="button" className="min-h-[44px] text-[13px] underline" onClick={() => setFByName(true)}>Not on your list? Take their first name and mobile</button>}</div>
                        : <div className="space-y-1.5">
                          <div className="grid grid-cols-2 gap-2"><input value={fFirst} onChange={(e) => setFFirst(e.target.value)} placeholder="Friend’s first name" className={inp} style={inpS} />
                            <input value={fPhone} onChange={(e) => setFPhone(e.target.value)} placeholder="Friend’s mobile" inputMode="tel" className={inp} style={inpS} /></div>
                          {referralSettingsOf(tenant).on && <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>Matched to one client after booking; if it isn’t, it waits in Referrals for you to confirm.</p>}
                          <button type="button" className="min-h-[44px] text-[13px] underline" onClick={() => { setFByName(false); setFFirst(''); setFPhone(''); }}>Search the client list instead</button></div>)}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone or email" className={inp} style={inpS} autoFocus />
                    {matches.map((c: any) => <button key={c.id} type="button" onClick={() => { setClient(c); setQ(''); }} className="flex w-full items-center justify-between rounded-2xl p-3 text-left" style={{ background: 'var(--soft)' }}>
                      <span className="text-[15px] font-medium">{c.name}</span><span className="text-[13px]" style={{ color: 'var(--muted)' }}>{c.phone || c.email}</span></button>)}
                    <Btn quiet onClick={() => { setIsNew(true); setNName(q && !/\d|@/.test(q) ? q : ''); setNPhone(/\d/.test(q) ? q : ''); setNEmail(/@/.test(q) ? q : ''); }}>+ New client</Btn>
                  </div>
                )}
                {client && <ClientIntelligencePanel intel={intel} staff={staff} onActionClick={(insight: any) => {
                  if (insight?.actionData?.serviceId) { setServiceId(String(insight.actionData.serviceId)); setAddOnIds([]); setLenAdj(0); setTime(''); }
                }} />}
                {owes > 0 && !owesOk && (
                  <div className="space-y-2 rounded-2xl p-3" style={{ background: owesRule === 'before_booking' ? 'color-mix(in srgb, var(--warn) 10%, transparent)' : 'var(--soft)' }}>
                    <p className="text-[14px]"><b>{client.name.split(' ')[0]} owes {money(owes)}.</b>{' '}
                      {owesRule === 'before_booking' ? 'Your policy: it’s paid before booking again.'
                        : owesRule === 'with_deposit' ? (withDeposit ? `Your policy: it’s collected with this booking’s deposit — ${money(depCentsNow / 100)} + ${money(owes)} = ${money(depCentsNow / 100 + owes)}, in one payment. The balance part isn’t refundable.` : svc ? 'Your policy: it’s collected with the deposit — this booking has none due, so it’s added to this visit’s bill.' : 'Your policy: it’s collected with this booking’s deposit.')
                        : 'Your policy: it’s added to this visit’s bill — nothing to do now.'}</p>
                    {owesRule !== 'before_booking' && !owesOpen ? <button type="button" className="text-[13px] underline" onClick={() => setOwesOpen(true)}>Settle it now instead</button> : <>
                      <div className="flex flex-wrap gap-2">
                        {cardLabel && <Btn disabled={owesBusy} onClick={async () => { setOwesBusy(true); setOwesMsg(null); const r: any = await staffJson('/api/portal/pay-balance', { tenantId, clientId: client.id }).catch(() => ({})); setOwesBusy(false);
                          if (r?.ok) { setOwesOk(true); setOwesMsg(`Paid — ${money(Number(r.paidDollars) || owes)} charged${r.last4 ? ` to •••• ${r.last4}` : ''}.`); setClient({ ...client, outstandingBalance: 0 }); } else setOwesMsg('The card didn’t go through — take it another way.'); }}>{cardLabel}</Btn>}
                        <Btn quiet disabled={owesBusy} onClick={async () => { setOwesBusy(true); setOwesMsg(null); const r: any = await staffJson('/api/clients/balance', { tenantId, clientId: client.id, action: 'link' }); setOwesBusy(false);
                          setOwesMsg(r?.ok ? `Pay link sent by ${r.sentTo === 'email' ? 'email' : 'text'}.${owesRule === 'before_booking' ? ' They can be booked once it’s paid.' : ''}` : r?.error || 'The link didn’t send.'); }}>Send a pay link</Btn>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Seg label="Paid at the desk by" value={owesVia} onChange={(v) => setOwesVia(v)} options={[['cash', 'Cash'], ['terminal', 'Card terminal'], ['other', 'Other']]} />
                        <Btn quiet disabled={owesBusy} onClick={async () => { setOwesBusy(true); setOwesMsg(null); const r: any = await staffJson('/api/clients/balance', { tenantId, clientId: client.id, action: 'settled', via: owesVia }); setOwesBusy(false);
                          if (r?.ok) { setOwesOk(true); setOwesMsg(`Recorded — ${money(owes)} paid at the desk.`); setClient({ ...client, outstandingBalance: 0 }); } else setOwesMsg(r?.error || 'That didn’t save.'); }}>Paid at the desk</Btn>
                      </div>
                      {isManager && <div className="space-y-1.5">
                        <input value={owesReason} onChange={(e) => setOwesReason(e.target.value)} placeholder="Manager: reason to book anyway or waive" className={inp} style={inpS} />
                        <div className="flex flex-wrap gap-2">
                          {owesRule === 'before_booking' && <Btn quiet disabled={!owesReason.trim()} onClick={() => setOwesOk(true)}>Book anyway</Btn>}
                          <Btn quiet disabled={!owesReason.trim() || owesBusy} onClick={async () => { setOwesBusy(true); const r: any = await staffJson('/api/clients/balance', { tenantId, clientId: client.id, action: 'waive', reason: owesReason.trim() }); setOwesBusy(false);
                            if (r?.ok) { setOwesOk(true); setOwesMsg(`${money(owes)} waived.`); setClient({ ...client, outstandingBalance: 0 }); setOwesReason(''); } else setOwesMsg(r?.error || 'That didn’t save.'); }}>Waive it</Btn>
                        </div>
                      </div>}
                      {!isManager && owesRule === 'before_booking' && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Only a manager can book them before it’s paid.</p>}
                    </>}
                    {owesMsg && <p className="text-[13px] font-semibold">{owesMsg}</p>}
                  </div>
                )}
                {owesMsg && owesOk && <p className="text-[13px] font-semibold">{owesMsg}</p>}
              </Card>

              <Card>
                <H>Service</H>
                <select value={serviceId} onChange={(e) => { setServiceId(e.target.value); setAddOnIds([]); setLenAdj(0); setTime(''); setPlace(''); setAnswers({}); setAskedSvcId(null); }} className={inp} style={inpS}>
                  <option value="">Choose a service</option>
                  {bookable.map((s: any) => <option key={s.id} value={s.id}>{s.name}{Number(s.price) ? ` · $${Number(s.price).toFixed(0)}` : ''}</option>)}
                </select>
                {addOnChoices.length > 0 && <div className="flex flex-wrap gap-1.5">{addOnChoices.map((a: any) => <Chip key={a.id} on={addOnIds.includes(a.id)} onClick={() => setAddOnIds((x) => (x.includes(a.id) ? x.filter((y) => y !== a.id) : [...x, a.id]))}>+ {a.name}</Chip>)}</div>}
                {svc && <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px]">Length <b>{fullLen} minutes</b>{lenAdj ? <span style={{ color: 'var(--muted)' }}> (usually {baseLen + answerMin})</span> : null}{answerMin ? <span style={{ color: 'var(--muted)' }}>, with about {answerMin} from their answers</span> : null}</span>
                  <Btn quiet onClick={() => setLenAdj((x) => Math.max(5 - baseLen, x - 15))} label="15 minutes shorter">−15</Btn>
                  <Btn quiet onClick={() => setLenAdj((x) => Math.min(600 - baseLen - answerMin, x + 15))} label="15 minutes longer">+15</Btn>
                  {timingApplied?.endsWith('|off') && clientExtra !== 0 && <span className="basis-full text-[13px]" style={{ color: 'var(--muted)' }}>Standard length. <button type="button" onClick={() => { setLenAdj(clientExtra); if (clientExtraCents > 0) setPrice(String(((Number(svc?.price) || 0) + clientExtraCents / 100).toFixed(2))); setTimingApplied(`${client?.id}|${serviceId}`); }} className="font-semibold underline underline-offset-2">Apply {String(client?.name || 'their').split(' ')[0]}’s usual {minutesLabel(clientExtra)}</button></span>}
                  {timingApplied && !timingApplied.endsWith('|off') && <span className="basis-full text-[13px]" style={{ color: 'var(--muted)' }}>Includes {String(client?.name || 'their').split(' ')[0]}’s usual {minutesLabel(clientExtra)}{clientExtraCents > 0 ? ` (+$${(clientExtraCents / 100).toFixed(2)})` : ''}. <button type="button" onClick={() => { setLenAdj(0); setPrice(''); setTimingApplied(`${client?.id}|${serviceId}|off`); }} className="font-semibold underline underline-offset-2">Use the standard length</button></span>}
                  <input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} placeholder={`Price (${Number(svc.price) ? `$${Number(svc.price).toFixed(0)}` : 'usual'})`} inputMode="decimal" className="h-9 w-32 rounded-xl px-3 text-[14px] outline-none" style={inpS} />
                </div>}
                {placeOpts.length > 1 && <div className="space-y-1.5"><p className="text-[13px]" style={{ color: 'var(--muted)' }}>How they’ll meet</p><div className="flex flex-wrap gap-1.5">{placeOpts.map((k) => <Chip key={k} on={(place || placeOpts[0]) === k} onClick={() => setPlace(k)}>{PLACE_LABEL[k]}</Chip>)}</div></div>}
              </Card>

              {askCheck && asked.some((x) => x.kind !== 'photo') && <Card>
                <H>Questions for {askedSvc?.name || 'this service'}</H>
                {fromAssistant.length > 0 && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{fromAssistant.length === 1 ? 'One was' : `${fromAssistant.length} were`} answered on the call with the phone assistant. Check anything that looks off; a change is saved as told to you.</p>}
                <DeskQuestions asked={asked} answers={eff} setAnswer={(id, v) => { setAnswers((x) => ({ ...x, [id]: v })); setFromAssistant((x) => x.filter((y) => y !== id)); }} quote={quote} catalog={services || []} missingId={error && answerMissing ? answerMissing.id : null}
                  kept={kept} changed={changedNow} onChanged={setChanged} canSee={seesKept} tz={tenantTimeZone(tenant)}
                  first={first} switchTo={switchTo ? { id: switchTo.id, name: String(switchTo.name) } : null}
                  onSwitch={switchTo ? () => { setAskedSvcId(askedSvc.id); setServiceId(switchTo.id); setAddOnIds([]); setLenAdj(0); setTime(''); setPlace(''); } : undefined} />
              </Card>}

              {svc && <Card>
                <H>When</H>
                <div className={solo ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2'}>
                  {!solo && <select value={staffId} onChange={(e) => { setStaffId(e.target.value); setTime(''); setClash(null); }} className={inp} style={inpS}>
                    <option value="any">{turnsOn ? 'Next in turns' : 'Anyone available'}</option>
                    {qualified.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>}
                  <input type="date" value={date} min={todayStr()} onChange={(e) => { setDate(e.target.value); setTime(''); setClash(null); }} className={inp} style={inpS} />
                </div>
                {turnsOn && !solo && staffId === 'any' && (() => { const nx = date === todayStr() && standing ? qualified.filter((m: any) => standing[String(m.id)]?.working === true).sort((a: any, b: any) => byRank(standing, String(a.id), String(b.id)))[0] : null;
                  return <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Goes to whoever’s next in turns and free at that time{nx ? `. Right now that’s ${String(nx.name || '').split(' ')[0]}.` : '.'}</p>; })()}
                {turnsOn && !solo && staffId !== 'any' && (() => { const first = String((staff || []).find((m: any) => m.id === staffId)?.name || '').split(' ')[0] || 'them';
                  return <div role="radiogroup" aria-label={`Did the client ask for ${first} by name?`} className="flex flex-wrap gap-1.5">
                    {([[true, `Asked for ${first} by name`], [false, 'Given as a turn']] as const).map(([v, l]) => (
                      <button key={String(v)} type="button" role="radio" aria-checked={askedFor === v} onClick={() => setAskedFor(v)} className="min-h-[44px] rounded-full px-4 text-[13.5px] font-medium"
                        style={askedFor === v ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>{l}</button>))}
                  </div>; })()}
                {!ownTime ? <>
                  {times === null && !timesErr && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>Finding open times…</p>}
                  {timesErr && <p className="text-[14px]" style={{ color: 'var(--warn)' }}>{timesErr}</p>}
                  {times && !times.length && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>No open times that day{staffId !== 'any' ? ' for this provider' : ''}. Try another day, or type a time.</p>}
                  {times && times.length > 0 && <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">{times.map((t: any) => <Chip key={t.time} on={time === t.time} onClick={() => { setTime(t.time); setClash(null); }}>{t.label}</Chip>)}</div>}
                  {time && staffId === 'any' && times?.find((t: any) => t.time === time)?.staff?.length ? <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Free then: {times.find((t: any) => t.time === time).staff.map((s: any) => String(s.name).split(' ')[0]).join(', ')}</p> : null}
                  <div className="flex flex-wrap gap-3">
                    {onFindTime && <button type="button" className="min-h-11 text-[13px] font-semibold underline" onClick={onFindTime}>See six weeks</button>}
                    <button type="button" className="text-[13px] underline" onClick={() => setOwnTime(true)}>Type a time instead</button>
                    <button type="button" className="text-[13px] underline" onClick={joinWaitlist}>Add to the waitlist instead</button>
                  </div>
                </> : <div className="flex items-center gap-2"><input type="time" value={time} onChange={(e) => { setTime(e.target.value); setClash(null); }} className={inp} style={inpS} /><button type="button" className="shrink-0 text-[13px] underline" onClick={() => setOwnTime(false)}>Open times</button></div>}
                {clash && <div className="space-y-2 rounded-2xl p-3" style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)' }}>
                  <p className="text-[14px]"><b>That time clashes:</b> {clash}</p>
                  <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Book anyway — reason (recorded on the booking)" className={inp} style={inpS} />
                </div>}
              </Card>}

              {svc && <Card>
                {mode === 'one' && <div className="space-y-1">
                  <Extra title="Add someone" sub={`A friend or a group with ${first}`} onClick={() => toMode('group', () => setGuests([{ name: '', phone: '', serviceId, staffId: 'any' }]))} />
                  <Extra title="Add a service" sub={solo ? 'Straight after, with you' : 'With the same person or someone else'} onClick={() => toMode('steps', () => setSteps([{ serviceId: '', staffId: !solo && staffId !== 'any' ? staffId : '' }]))} />
                  <Extra title="Repeat" sub="Every few weeks, same time" on={false} onClick={() => toMode('repeat')} />
                </div>}
                {mode === 'repeat' && <div className="space-y-2">
                  <Extra title="Repeat" sub="Same time, same person" on onClick={backToOne} />
                  <div className="flex flex-wrap items-center gap-2 text-[14px]">Every
                    <select value={every} onChange={(e) => setEvery(e.target.value)} className="h-11 rounded-xl px-2" style={inpS}>{['1', '2', '3', '4', '6', '8'].map((w) => <option key={w} value={w}>{w} week{w === '1' ? '' : 's'}</option>)}</select>
                    for <select value={count} onChange={(e) => setCount(e.target.value)} className="h-11 rounded-xl px-2" style={inpS}>{['2', '3', '4', '6', '8', '10', '12'].map((c) => <option key={c} value={c}>{c} visits</option>)}</select></div>
                  <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Any date that isn’t free is skipped and listed. Only the first sends a confirmation.</p>
                  {hasDeposit && <div className="space-y-1 text-[13px]">
                    <p>{allNow || seriesPolicy === 'all_now' ? `Every visit’s deposit is taken now (${count} visits).` : seriesPolicy === 'before_each' ? `First deposit now; each later visit’s is taken ${seriesDays} days before it. Needs a card on file.` : seriesPolicy === 'none' ? 'No deposits; their card on file holds the series.' : 'First visit’s deposit now; their card on file holds the rest.'}</p>
                    {seriesPolicy !== 'all_now' && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={allNow} onChange={(e) => { setAllNow(e.target.checked); if (e.target.checked && deposit === 'link') { depBefore.current = deposit; setDeposit('charge'); } }} style={{ accentColor: 'var(--accent)' }} /> Take every visit’s deposit now instead</label>}
                  </div>}
                </div>}
                {mode === 'group' && <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2"><H>{`Booking for ${guests.length + 1} people`}</H><button type="button" className="min-h-11 text-[13px] underline" onClick={backToOne}>Remove the group</button></div>
                  <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Group name (optional), like a birthday" className={inp} style={inpS} />
                  {guests.map((g, i) => <div key={i} className="space-y-1.5 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
                    <div className="grid grid-cols-2 gap-1.5"><input value={g.name} onChange={(e) => setGuests((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} placeholder="Name" className="h-11 rounded-xl px-3 text-[14px] outline-none" style={inpS} />
                      <input value={g.phone} onChange={(e) => setGuests((x) => x.map((y, j) => (j === i ? { ...y, phone: e.target.value } : y)))} placeholder="Phone (optional)" className="h-11 rounded-xl px-3 text-[14px] outline-none" style={inpS} /></div>
                    <div className={solo ? 'grid grid-cols-1 gap-1.5' : 'grid grid-cols-2 gap-1.5'}><select value={g.serviceId} onChange={(e) => setGuests((x) => x.map((y, j) => (j === i ? { ...y, serviceId: e.target.value } : y)))} className="h-11 rounded-xl px-2 text-[14px]" style={inpS}><option value="">Service</option>{bookable.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                      {!solo && <select value={g.staffId} onChange={(e) => setGuests((x) => x.map((y, j) => (j === i ? { ...y, staffId: e.target.value } : y)))} className="h-11 rounded-xl px-2 text-[14px]" style={inpS}><option value="any">{turnsOn ? 'Next in turns' : 'Anyone available'}</option>{(staff || []).filter((m: any) => m.isActive !== false).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</div>
                    <button type="button" className="min-h-11 text-[13px] underline" onClick={() => { const left = guests.filter((_, j) => j !== i); if (left.length) setGuests(left); else backToOne(); }}>Remove {g.name.trim() || 'this person'}</button>
                  </div>)}
                  <Btn quiet onClick={() => setGuests((x) => [...x, { name: '', phone: '', serviceId: serviceId, staffId: 'any' }])}>Add someone</Btn>
                  {!solo && <Seg label="Start" value={groupAfter ? 'after' : 'together'} onChange={(v) => setGroupAfter(v === 'after')} options={[['together', 'Together'], ['after', 'One after another']]} />}
                  <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{solo ? 'Just you, so everyone is booked one after another, in the order listed here.' : after ? 'Each person starts when the one before ends.' : 'Everyone starts at the same time.'} All or nothing: if anyone can’t be booked, nobody is.</p>
                  {groupDeps && groupDeps.total > 0 && <div className="space-y-1.5 rounded-2xl p-3" style={{ background: 'var(--soft)' }} aria-label="The group’s deposit">
                    {groupDeps.rows.map((r, i) => <div key={i} className="flex justify-between gap-3 text-[13.5px]"><span className="min-w-0 truncate">{r.name}</span><span className="tabular-nums">{money(r.cents / 100)}</span></div>)}
                    <div className="flex justify-between gap-3 border-t pt-1.5 text-[14.5px] font-semibold" style={{ borderColor: 'var(--line)' }}><span>{`${payerFirst} pays for the group`}</span><span className="tabular-nums">{money(groupDeps.total / 100)}</span></div>
                    <p className="text-[13px] leading-snug" style={{ color: 'var(--muted)' }}>{groupDeps.big ? `A group of ${groupDeps.gMin} or more always pays, whoever they are.` : 'Each person’s own deposit, by their own rules, worked out again for each when you book.'} Each share comes off that person’s bill at checkout.</p>
                  </div>}
                  {groupDeps && groupDeps.big && planNow?.groupCard && <p className="rounded-2xl p-3 text-[13px] leading-snug" style={{ background: 'var(--soft)' }}>{hasRealCard(client) ? `${payerFirst}’s saved card covers the group, since there’s no deposit to pay.` : `${payerFirst} leaves a card for the group, since there’s no deposit to pay.`} Nothing is charged now. It’s only used as your cancellation and no-show policy says, for anyone in the group.</p>}
                </div>}
                {mode === 'steps' && <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2"><H>{`${steps.length + 1} services, one after another`}</H><button type="button" className="min-h-11 text-[13px] underline" onClick={backToOne}>Remove the added ones</button></div>
                  {steps.map((st, i) => <div key={i} className={solo ? 'grid grid-cols-[1fr_auto] items-center gap-1.5' : 'grid grid-cols-[1fr_1fr_auto] items-center gap-1.5'}>
                    <select value={st.serviceId} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, serviceId: e.target.value } : y)))} className="h-11 rounded-xl px-2 text-[14px]" style={inpS}><option value="">Then</option>{bookable.map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
                    {!solo && <select value={st.staffId} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, staffId: e.target.value } : y)))} className="h-11 rounded-xl px-2 text-[14px]" style={inpS}><option value="">With</option>{(staff || []).filter((m: any) => m.isActive !== false).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
                    <button type="button" aria-label="Remove this service" className="flex h-11 w-11 items-center justify-center rounded-full" onClick={() => { const left = steps.filter((_, j) => j !== i); if (left.length) setSteps(left); else backToOne(); }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button></div>)}
                  <Btn quiet onClick={() => setSteps((x) => [...x, { serviceId: '', staffId: '' }])}>Add another service</Btn>
                  <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{solo ? 'Each starts when the one before it ends, with you.' : 'Each starts when the one before it ends.'} One confirmation for the whole visit. All or nothing: if one can’t be booked, none are.</p>
                </div>}
              </Card>}

              {svc && <Card>
                <H>Payment &amp; notes</H>
                {hasDeposit && <><p className="text-[13px]" style={{ color: 'var(--muted)' }}>{groupDeps ? `${payerFirst} pays one deposit for everyone, ${money(depCentsNow / 100)}.` : planNow?.fullPayment ? `They pay the whole price, ${money(depCentsNow / 100)}, to book: your rule for extra caution.` : `This booking takes a ${money(depCentsNow / 100)} deposit.`}</p>
                  <Seg label="Deposit" value={deposit} onChange={(v) => { depBefore.current = null; setDeposit(v); }} options={[
                    ...((mode === 'group' || mode === 'steps' || (mode === 'repeat' && (allNow || seriesPolicy === 'all_now'))) ? [] : [['link', 'Send a pay link'] as ['link', string]]),
                    ['charge', 'Charge card on file'], ['paid', 'Paid at the desk'], ...(isManager ? [['waive', 'Waive'] as ['waive', string]] : [])]} />
                  {deposit === 'paid' && <Seg label="Paid at the desk by" value={depVia} onChange={(v) => setDepVia(v)} options={[['terminal', 'Card machine'], ['cash', 'Cash'], ['other', 'Other']]} />}</>}
                {owes > 0 && owesRule === 'with_deposit' && deposit === 'waive' && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Waiving the deposit doesn’t waive their {money(owes)} balance — it stays on their account.</p>}
                {packages.length > 0 && <select value={pkg} onChange={(e) => setPkg(e.target.value)} className={inp} style={inpS}>
                  <option value="">Don’t use a package</option>
                  {packages.map((p: any) => <option key={p.packageId} value={p.packageId}>Use {p.name || p.packageName || 'package'} — {p.sessionsRemaining} left</option>)}
                </select>}
                <input value={promo} onChange={(e) => setPromo(e.target.value.toUpperCase())} placeholder="Promo code (optional)" className={inp} style={inpS} />
                <select value={reminder} onChange={(e) => setReminder(e.target.value)} className={inp} style={inpS} aria-label="Reminder">
                  <option value="">{client?.notificationPreferences?.reminderHoursBefore ? `Reminder: their preference (${client.notificationPreferences.reminderHoursBefore} hours before)` : 'Reminder: your usual timing'}</option>
                  <option value="1">Reminder 1 hour before</option><option value="2">Reminder 2 hours before</option>
                  <option value="24">Reminder 24 hours before</option><option value="48">Reminder 48 hours before</option>
                </select>
                {joinGroup && mode === 'one' && <div className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-[14px]" style={{ background: 'var(--soft)' }}>
                  <span className="min-w-0">Joins {joinGroup.name || `${joinGroup.leadName || 'their'}’s group`}, a group of {joinGroup.size + 1}</span>
                  <button type="button" onClick={() => setJoinGroup(null)} className="min-h-11 shrink-0 px-2 text-[13.5px] font-semibold">Not in the group</button></div>}
                <div className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-1.5" style={{ background: 'var(--soft)' }}>
                  <span className="min-w-0 text-[14px]">Coming along, not booked</span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <button type="button" aria-label="One fewer coming along" disabled={companions <= 0} onClick={() => setCompanions((n) => clampCompanions(n - 1))} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[18px] disabled:opacity-40">−</button>
                    <span className="w-5 text-center text-[15px] font-semibold tabular-nums" aria-live="polite">{companions}</span>
                    <button type="button" aria-label="One more coming along" disabled={companions >= MAX_COMPANIONS} onClick={() => setCompanions((n) => clampCompanions(n + 1))} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[18px] disabled:opacity-40">+</button>
                  </span></div>
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Note for the booking (the client can see this)" className="w-full resize-none rounded-xl px-3.5 py-2.5 text-[15px] outline-none" style={inpS} />
                <textarea value={privateNotes} onChange={(e) => setPrivateNotes(e.target.value)} rows={2} placeholder="Private note (team only)" className="w-full resize-none rounded-xl px-3.5 py-2.5 text-[15px] outline-none" style={inpS} />
              </Card>}

              {cbOpen && <Card>
                <H>Save for a call-back</H>
                <div className="flex flex-wrap gap-1.5">{callbackReasonsFor(tenant).map((r) => <Chip key={r.id} on={cb.reason === r.id} onClick={() => setCb((x) => ({ ...x, reason: r.id }))}>{r.label}</Chip>)}</div>
                <textarea value={cb.note} onChange={(e) => setCb((x) => ({ ...x, note: e.target.value }))} rows={2} placeholder="What do they need?" className="w-full resize-none rounded-xl px-3.5 py-2.5 text-[15px] outline-none" style={inpS} />
                <select value={cb.ownerId} onChange={(e) => setCb((x) => ({ ...x, ownerId: e.target.value }))} className={inp} style={inpS}>
                  <option value="">Anyone at the desk</option>{(staff || []).filter((m: any) => m.isActive !== false).map((m: any) => <option key={m.id} value={m.id}>{m.id === uid ? `Me (${String(m.name || '').split(' ')[0]})` : m.name}</option>)}
                </select>
                <Seg label="Promise a time?" value={cb.promise} onChange={(v) => setCb((x) => ({ ...x, promise: v }))} options={[['none', 'No set time'], ['pick', 'A set time']]} />
                {cb.promise === 'pick' ? <input type="datetime-local" value={cb.dueAt} onChange={(e) => setCb((x) => ({ ...x, dueAt: e.target.value }))} className={inp} style={inpS} />
                  : <p className="text-[13px]" style={{ color: 'var(--muted)' }}>We’ll say we’ll get back to them as soon as we can.{callbackReason(cb.reason).urgent ? ' It goes to the top of the list.' : ''}</p>}
                <Seg label="How to reach them" value={cb.contactBy} onChange={(v) => setCb((x) => ({ ...x, contactBy: v }))} options={[['call', 'Call'], ['text', 'Text'], ['email', 'Email']]} />
                <input value={cb.promised} onChange={(e) => setCb((x) => ({ ...x, promised: e.target.value }))} placeholder="What you told them (optional)" className={inp} style={inpS} />
                <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={cb.tell} onChange={(e) => setCb((x) => ({ ...x, tell: e.target.checked }))} style={{ accentColor: 'var(--accent)' }} /> Let them know when to expect us</label>
                <div className="grid grid-cols-2 gap-2"><Btn quiet onClick={() => setCbOpen(false)}>Back to booking</Btn><Btn onClick={saveCallback} disabled={busy}>{busy ? 'Saving…' : 'Save call-back'}</Btn></div>
              </Card>}
            </div>

            <footer className="space-y-2 border-t px-5 pb-5 pt-3" style={{ borderColor: 'var(--line)' }}>
              {error && <p role="alert" className="text-[14px] font-semibold" style={{ color: 'var(--warn)' }}>{error}</p>}
              {!cbOpen && <div className="grid grid-cols-[auto_1fr] gap-2">
                <Btn quiet big onClick={() => { setCbOpen(true); setError(null); }}>Save for a call-back</Btn>
                <Btn big onClick={book} disabled={busy}>{busy ? 'Booking…' : mode === 'repeat' ? `Book ${count} visits` : mode === 'group' ? `Book ${guests.length + 1} people` : mode === 'steps' ? `Book ${steps.length + 1} services` : 'Book'}</Btn>
              </div>}
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
