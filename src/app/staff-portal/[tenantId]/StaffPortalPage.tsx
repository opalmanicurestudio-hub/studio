'use client';
import { MidServiceAddOnSheet } from '@/components/visit/AddOnSheet';
import { visitClock, startedAt } from '@/lib/visit-clock';
import { writePartHandoff } from '@/lib/part-handoff';
import { startBlocker } from '@/lib/visit-requests';
import { staffAuthHeader } from '@/lib/staff-fetch';

import { biz, bizNow, bizKey, bizDayStart, setBizZone } from '@/lib/biz-clock';
import { tenantTimeZone, hasTimeZone } from '@/lib/tenant-time';
import { NotHappy } from '@/components/staff-portal/NotHappy';
import { SomethingHappened } from '@/components/staff-portal/SomethingHappened';
import { MyCases } from '@/components/staff-portal/MyCases';
import { RefundsDesk } from '@/components/refunds/RefundsDesk';
import { MyWork } from '@/components/staff-portal/MyWork';
import { StaffDocs } from '@/components/staff-portal/StaffDocs';
import { WeekSchedule, MonthPlanner } from '@/components/staff-portal/WeekSchedule';
import { PortalTicket, PortalScan } from '@/components/staff-portal/PortalTicket';
import { StudioCard } from '@/components/staff-portal/StudioCard';
import { PayStatement } from '@/components/staff/PayStatement';
import { sessionsFrom, clockPolicy, localDay } from '@/lib/timeclock';
import { punchState } from '@/lib/punch';
import { serviceCommission, perServicePay } from '@/lib/commission';
import { handoffEntry } from '@/lib/handoff-log';
import { StaffOverruns } from '@/components/visit/StaffOverruns';
import { MyTimes } from '@/components/visit/MyTimes';
import { MyTips } from '@/components/visit/MyTips';
import { DeclareTips } from '@/components/visit/DeclareTips';
import { PushPrompt } from '@/components/shared/PushPrompt';
import { ClientStatusCard } from '@/components/staff/ClientStatusCard';
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { FulfilmentPanel } from '@/components/fulfilment/FulfilmentPanel';
import { DeliveriesTab, DriverLiveUpdates, useDeliveryDriver } from '@/components/staff-portal/DeliveriesTab';
import { permissionsFor } from '@/lib/fulfilment-access';
import { useRouter } from 'next/navigation';
import { setActiveStaffId, clearActiveStaffId } from '@/lib/staff-identity';
import { uploadImageBlob } from '@/lib/upload-image';

/**
 * Evidence-photo compressor, hardened for iPhone camera output.
 *
 * The shared uploadImage() relies on createImageBitmap(file), which on some
 * iOS Safari versions cannot decode HEIC — its catch then uploads the
 * ORIGINAL file, and a modern iPhone HEIC can exceed the storage rules'
 * size cap, surfacing as a "blocked by permissions" failure. This path
 * decodes via <img> when bitmap decode fails (Safari renders HEIC in <img>
 * natively), always re-encodes to JPEG, and steps down dimensions until
 * the result is comfortably under the cap.
 */
async function compressEvidencePhoto(file: File): Promise<Blob> {
  const draw = (w: number, h: number, source: CanvasImageSource, maxDim: number, quality: number): Promise<Blob | null> => {
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return Promise.resolve(null);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
  };

  const decode = async (): Promise<{ source: CanvasImageSource; w: number; h: number } | null> => {
    try {
      const bmp = await createImageBitmap(file);
      return { source: bmp, w: bmp.width, h: bmp.height };
    } catch {
      return await new Promise(resolve => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => resolve({ source: img, w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
        img.src = url;
      });
    }
  };

  const d = await decode();
  if (!d) return file;
  let blob = await draw(d.w, d.h, d.source, 1280, 0.72);
  if (blob && blob.size > 3 * 1024 * 1024) blob = await draw(d.w, d.h, d.source, 900, 0.6);
  return blob || file;
}
import { registerPushForStaff } from '@/lib/push-notifications';
import { TodoList } from '@/components/staff-portal/TodoList';
import { TidyPanel } from '@/components/tidy/TidyPanel';
import { AvatarUpload } from '@/components/shared/AvatarUpload';
import { GifPicker, GIF_ENABLED } from '@/components/shared/GifPicker';
import { RenterDocumentsTab } from '@/components/shared/RenterDocumentsTab';
import { useMyRent } from '@/components/staff-portal/useMyRent';
import { W9Form } from '@/components/shared/W9Form';
import { canSeeFinancials } from '@/lib/privacy';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Calendar, Clock, Repeat, Zap, Bell, CheckCircle2, XCircle,
  LogOut, Delete, Shield, CalendarDays, ClipboardList,
  Coffee, ArrowRight, DollarSign, Plus, Timer,
  Scissors, Play, CheckCircle, ShieldCheck,
  Activity, ShoppingCart, LogIn,
  AlertCircle, ChevronRight, Trash2, Loader,
  ChevronLeft, ChevronDown, ChevronUp, RefreshCw,
  User, Lock, AlertTriangle, Workflow, MapPin, ShieldAlert, Phone,
  PlusCircle, Car, Users, MessageSquare, CreditCard,
  Send, Mic, Square, Paperclip, ImagePlus, ArrowLeft, FileText, Landmark, Wallet, HeartHandshake } from 'lucide-react';
import { auditEntry } from '@/lib/audit';
import {
  format, parseISO, startOfWeek, endOfWeek, addWeeks,
  eachDayOfInterval, isToday, isBefore, startOfDay,
  differenceInMinutes, differenceInSeconds, isSameDay, addMinutes, addMonths,
  startOfMonth, endOfMonth,
} from 'date-fns';
import { cn } from '@/lib/utils';
import { useFirebase, useCollection, useMemoFirebase, useUser } from '@/firebase';
import { loadBusinessForMe, usePortalBusiness } from '@/lib/portal-business-client';
import { accessLockOf } from '@/lib/tenant-access';
import { businessLocations, worksAt, atLocation, homeLocation } from '@/lib/business-locations';
import { useDoc } from '@/firebase/firestore/use-doc';
import { PortalHousekeeping } from '@/components/staff/MyTurnovers';
import { PortalDecisionBar } from '@/components/staff-portal/PortalDecisionBar';
import { isDeadAppointment } from '@/lib/booking-approval';
import { collection, query, where, doc, getDoc, getDocs, writeBatch, updateDoc, arrayUnion, setDoc, orderBy, limit, runTransaction } from 'firebase/firestore';
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { useToast } from '@/hooks/use-toast';
import { TechnicianReviewDialog } from '@/components/planner/TechnicianReviewDialog';
import { PortalSignIn, isSharedDevice } from '@/components/staff-portal/PortalSignIn';
import { NowPanel, currentVisit } from '@/components/staff-portal/NowPanel';
import { AftercareNote } from '@/components/staff-portal/AftercareNote';
import { PrepSummary } from '@/components/staff-portal/PrepSummary';
import { DayChange } from '@/components/staff-portal/DayChange';
import { MyNumbers } from '@/components/staff-portal/MyNumbers';
import { BringClients } from '@/components/staff-portal/BringClients';
import { TurnsFeedCard } from '@/components/staff-portal/TurnsFeedCard';
import { isSoloTeam } from '@/lib/solo';
import { shapeOf, othersCanTake, offerCanReach } from '@/lib/business-shape';
import { BottomNav, Segments, navOf, type NavKey } from '@/components/staff-portal/PortalChrome';
import { brandAccent, brandLogo } from '@/lib/brand-accent';
import { can, isManagerRole } from '@/lib/permissions';
import { SendFirst, postWalkIns } from '@/components/pos/desk/SendFirst';
import { opensFirst, opensFirstFor, pendingCall } from '@/lib/send-first';
import { capsFor } from '@/lib/permissions';
import { earlierRoom, quickBlocked, type QuickMessageKind } from '@/lib/quick-message';
import { seatsOf } from '@/lib/waiting-area';
import { resolvePolicy } from '@/lib/booking-policies';
import { QuickMessageFirst } from '@/components/visit/QuickMessageFirst';
import { ComeEarlierFirst } from '@/components/visit/ComeEarlierFirst';
import { sameGuestOf } from '@/lib/walkin-party';
import { StepEdge, StepTimeline } from '@/components/planner/StepTimeline';
import { ChairCard } from '@/components/visit/VisitFlow';
import { StepReminderView } from '@/components/visit/StepReminder';
import { Star, Languages, Forward, ArrowLeftRight, UserX, BellRing, Rewind, Hourglass, DoorOpen } from 'lucide-react';
import { LastDay, HoursEditor, Attachments, hasHours, type Attachment } from '@/components/schedule/TimeOffExtras';
import { hoursWords, type WeekHours } from '@/lib/time-off';
import { QuickActions } from '@/components/visit/QuickActions';
import { opsCan, opsLevelOf } from '@/lib/appointment-ops';
import { ProviderLateFirst, lateOpensFirst, postProviderLate, type LateAsk } from '@/components/ops/ProviderLateFirst';
import { CHAT_LANGUAGES } from '@/lib/chat-languages';
import { PasskeySetup } from '@/components/staff-portal/Passkey';
import { PortalCalls, useMyCalls } from '@/components/staff-portal/PortalCalls';
import { ForgotClockOut } from '@/components/staff-portal/ForgotClockOut';
import { MyDetails } from '@/components/staff-portal/MyDetails';
import { AlertSettings } from '@/components/staff-portal/AlertSettings';
import { PortalAttention } from '@/components/today/BetweenBrief';
import { PayHome } from '@/components/pay/PayHome';
import { PayTabs } from '@/components/pay/PayTabs';
import { PortalSplash, shouldShowSplash } from '@/components/staff-portal/PortalSplash';
import { PortalBoot, rememberBrand } from '@/components/staff-portal/PortalBoot';
import { isStaleCopy, reloadOnce, reportCrash } from '@/lib/client-crash';
import { FloorLinks } from '@/components/portal/FloorLinks';
import { curbsideOn, moduleEnabled } from '@/lib/modules';
import { HereForYou } from '@/components/visit/HereForYou';
import { isFoodBusiness } from '@/lib/food-setup';
import { PortalBriefing } from '@/components/staff-portal/PortalBriefing';
import { rulesOf, SKIP_REASONS } from '@/lib/turns';
import { WALKIN_OPEN, WALKIN_WORKING, WALKIN_STARTED, NEED_MINUTE_MIN, atWorkToday, awayOf, callReplyOf, isWorkingWalkIn, lineOrder, nextOrder, offerOf } from '@/lib/walkin-line';
import { turnsPost, useTurnStanding } from '@/components/turns/useTurnStanding';
import { arrivalOf, onTrip } from '@/lib/arrivals';

// A renter's sign-in: the same test the portal's sign-in uses (api/portal/auth), so a renter's screens match what their
// sign-in may read (the renter view of the business, not the team's record). That includes someone made a renter from
// the renters page or a lease, whose role may still say staff.
const isRenterSignIn = (m: any) => m?.isRenter === true || m?.role === 'renter';
const RENTER_TABS = ['rent', 'messages', 'inbox', 'documents', 'me'];
/** A renter sent to a tab that isn't theirs goes to their own: from Today to Messages (their team chat), anything else to Rent. */
const renterTab = (t: any): any => (RENTER_TABS.includes(t) ? t : t === 'today' ? 'messages' : 'rent');

// ─── TIMELINE CONSTANTS ───────────────────────────────────────────────────────
// Full 24h so the "now" line is always visible no matter the time
const DOC_CATEGORY_LABEL: Record<string, string> = { sop: 'SOP', handbook: 'Handbook', policy: 'Policy', other: 'Other' };

const RotationRow = ({ r, tenantId, staffMember, onOpenDoc: openDoc, todayStr }: { r: any; tenantId: string; staffMember: any; onOpenDoc: (docId?: string) => void; todayStr: string }) => {
  const onOpenDoc = () => openDoc(r.linkedDocId || undefined);
  const { firestore } = useFirebase();
  const gateOnChecklist = !!r.linkedDocId && r.linkedHasChecklist === true;
  const linkedRunsQ = useMemoFirebase(
    () => (firestore && tenantId && gateOnChecklist) ? query(collection(firestore, `tenants/${tenantId}/documents/${r.linkedDocId}/runs`), where('date', '==', todayStr)) : null,
    [firestore, tenantId, r.linkedDocId, gateOnChecklist, todayStr]
  );
  const { data: linkedRuns } = useCollection<any>(linkedRunsQ);
  const myLinkedRun = ((linkedRuns || []) as any[]).find(x => x.id === `${staffMember.id}_${todayStr}`) || null;
  const myChecklistDone = !gateOnChecklist || (!!myLinkedRun && Number(myLinkedRun.totalItems || 0) > 0 && Number(myLinkedRun.checkedCount || 0) >= Number(myLinkedRun.totalItems || 0));

  const ids: string[] = r.memberIds || [];
  const cur = ids[Number(r.currentIndex || 0) % Math.max(ids.length, 1)];
  const isMyTurn = cur === staffMember.id;

  const satisfied = (() => {
    const last = String(r.lastDoneDate || '');
    if (!last) return false;
    if (r.cadence === 'weekly') {
      const weekStart = format(startOfWeek(bizNow(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
      return last >= weekStart;
    }
    if (r.cadence === 'per-shift') return false;
    return last === todayStr;
  })();

  const lastEntry = ([...(r.history || [])]).reverse().find((h: any) => h.action === 'done');

  const advance = (action: 'done' | 'cover', coveredForId?: string, coveredForName?: string) => {
    if (!firestore || !tenantId) return;
    const nextIndex = (Number(r.currentIndex || 0) + 1) % Math.max(ids.length, 1);
    const entry: any = {
      date: todayStr, action: 'done',
      staffId: staffMember.id, staffName: staffMember.name || 'Team member',
    };
    if (action === 'cover' && coveredForId) { entry.coveredForId = coveredForId; entry.coveredForName = coveredForName || 'Team member'; }
    entry.at = new Date().toISOString();
    // Read-then-write in one transaction, so two taps (or two phones) can't move the turn on twice; history keeps 200.
    const ref = doc(firestore, `tenants/${tenantId}/rotations/${r.id}`);
    runTransaction(firestore, async (tx) => {
      const cur: any = (await tx.get(ref)).data() || {};
      if (Number(cur.currentIndex || 0) !== Number(r.currentIndex || 0)) return;   // someone already moved it on
      tx.set(ref, { currentIndex: nextIndex, history: ([...(cur.history || []), entry]).slice(-200), lastDoneDate: todayStr }, { merge: true });
    }).catch(err => console.error('rotation advance failed', err));
  };

  const swapWithNext = () => {
    if (!firestore || !tenantId) return;
    const arr: string[] = [...ids];
    const curI = Number(r.currentIndex || 0) % Math.max(arr.length, 1);
    const nxt = (curI + 1) % arr.length;
    if (arr.length < 2) return;
    [arr[curI], arr[nxt]] = [arr[nxt], arr[curI]];
    const entry = { date: todayStr, action: 'swap', staffId: staffMember.id, staffName: staffMember.name || 'Team member', withName: (r.memberNames || {})[arr[curI]] || 'the next person' };
    const history = ([...(r.history || []), { ...entry, at: new Date().toISOString() }]).slice(-200);
    setDoc(doc(firestore, `tenants/${tenantId}/rotations/${r.id}`), {
      memberIds: arr, history,
    }, { merge: true }).catch(err => console.error('rotation swap failed', err));
  };

  if (satisfied) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-300 bg-emerald-50/60 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-[12px] font-semibold tracking-tight text-emerald-900">✓ {r.title}</p>
          <p className="text-[12px] font-semibold text-emerald-800">
            Done {r.cadence === 'weekly' ? 'this week' : 'today'}{lastEntry ? ` by ${lastEntry.staffName}` : ''}
          </p>
        </div>
      </div>
    );
  }

  if (isMyTurn) {
    return (
      <div className="rounded-2xl border border-[#c9cace] bg-white p-4">
        <p className="text-[12px] font-semibold tracking-[0.25em] text-[#6d7075]">Your turn</p>
        <p className="mt-0.5 text-[15px] font-semibold tracking-tight text-[#16171a]">{r.title}</p>
        {gateOnChecklist && !myChecklistDone && (
          <p className="mt-1 text-[11px] font-bold text-[#6d7075]">This turn has a checklist — finish it first, then pass the turn.</p>
        )}
        <div className="mt-2.5 flex flex-wrap gap-2">
          {r.linkedDocId && (
            <button type="button" onClick={onOpenDoc} className={cn('flex h-10 items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold', gateOnChecklist && !myChecklistDone ? 'bg-[#16171a] text-white' : 'border text-[#16171a]')}>
              <FileText className="h-3.5 w-3.5" /> Open the checklist
            </button>
          )}
          <button type="button" disabled={gateOnChecklist && !myChecklistDone} onClick={() => advance('done')} className={cn('flex h-10 items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold', gateOnChecklist && !myChecklistDone ? 'border bg-[#f5f5f7] text-[#6d7075]' : 'bg-[#16171a] text-white')}>
            <CheckCircle2 className="h-3.5 w-3.5" /> {gateOnChecklist && !myChecklistDone ? 'Finish the checklist first' : 'Done — pass the turn'}
          </button>
          {r.allowSwap !== false && (
            <button type="button" onClick={swapWithNext} className="flex h-10 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-semibold text-[#16171a]">
              ⇄ Swap with next
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border border-dashed bg-white/70 px-4 py-3">
      <div className="min-w-0">
        <p className="truncate text-[12px] font-semibold tracking-tight text-[#16171a]">{r.title}</p>
        <p className="text-[12px] font-semibold text-muted-foreground">Turn: {(r.memberNames || {})[cur] || 'a teammate'}</p>
      </div>
      {r.allowCover !== false && (
        gateOnChecklist && !myChecklistDone ? (
          <button type="button" onClick={onOpenDoc} className="h-9 shrink-0 rounded-xl border px-3 text-[12px] font-semibold text-[#6d7075]">
            Do the checklist to cover
          </button>
        ) : (
          <button type="button" onClick={() => advance('cover', cur, (r.memberNames || {})[cur])} className="h-9 shrink-0 rounded-xl border px-3 text-[12px] font-semibold text-[#6d7075]">
            I did it instead
          </button>
        )
      )}
    </div>
  );
};

const RotationsToday = ({ tenantId, staffMember, onOpenDoc }: { tenantId: string; staffMember: any; onOpenDoc: (docId?: string) => void }) => {
  const { firestore } = useFirebase();
  const rotationsQ = useMemoFirebase(
    () => firestore && tenantId ? collection(firestore, `tenants/${tenantId}/rotations`) : null,
    [firestore, tenantId]
  );
  const { data: rotations } = useCollection<any>(rotationsQ);
  const todayStr = bizKey();

  const relevant = useMemo(() => ((rotations || []) as any[])
    .filter(r => (r.memberIds || []).includes(staffMember.id))
    .sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''))), [rotations, staffMember.id]);

  if (relevant.length === 0) return null;

  return (
    <div className="space-y-2">
      {relevant.map((r: any) => (
        <RotationRow key={r.id} r={r} tenantId={tenantId} staffMember={staffMember} onOpenDoc={onOpenDoc} todayStr={todayStr} />
      ))}
    </div>
  );
};

const TasksForYou = ({ tenantId, staffMember }: { tenantId: string; staffMember: any }) => {
  const { firestore } = useFirebase();
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [pendingPhotos, setPendingPhotos] = useState<Record<string, string[]>>({});
  const [taskUploadErr, setTaskUploadErr] = useState('');
  const taskFileRef = useRef<HTMLInputElement>(null);

  const tasksQ = useMemoFirebase(
    () => firestore && tenantId ? collection(firestore, `tenants/${tenantId}/tasks`) : null,
    [firestore, tenantId]
  );
  const { data: tasks } = useCollection<any>(tasksQ);

  const mine = useMemo(() => ((tasks || []) as any[])
    .filter(t => t.status !== 'done' && (t.assignedStaffIds || []).includes(staffMember.id))
    .sort((a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999'))), [tasks, staffMember.id]);

  const completeTask = (t: any, photoUrls?: string[]) => {
    if (!firestore || !tenantId) return;
    const list = (photoUrls || []).filter(Boolean).slice(0, 6);
    setDoc(doc(firestore, `tenants/${tenantId}/tasks/${t.id}`), {
      status: 'done',
      completedBy: staffMember.id,
      completedByName: staffMember.name || 'Team member',
      completedAt: new Date().toISOString(),
      ...(list.length ? { photoUrl: list[0], photoUrls: list } : {}),
    }, { merge: true }).catch(err => console.error('task complete failed', err));
    setPendingPhotos(p => { const n = { ...p }; delete n[t.id]; return n; });
  };

  const handleTap = (t: any) => {
    if (t.requirePhoto) {
      setPendingTaskId(t.id);
      taskFileRef.current?.click();
      return;
    }
    completeTask(t);
  };

  const handleTaskPhoto = async (file: File | null) => {
    const taskId = pendingTaskId;
    setPendingTaskId(null);
    if (!file || !taskId || !tenantId) return;
    const t = mine.find(x => x.id === taskId);
    if (!t) return;
    setUploadingId(taskId);
    setTaskUploadErr('');
    try {
      const blob = await compressEvidencePhoto(file);
      const already = pendingPhotos[taskId] || [];
      const suffix = already.length === 0 ? '' : `_${already.length + 1}`;
      const url = await uploadImageBlob(`tenants/${tenantId}/evidence/tasks/${taskId}/${staffMember.id}${suffix}.jpg`, blob);
      setPendingPhotos(p => ({ ...p, [taskId]: [...(p[taskId] || []), url].slice(0, 6) }));
    } catch (err: any) {
      console.error('task evidence upload failed', err);
      const code = String(err?.code || err?.message || 'unknown');
      let uid = 'not signed in';
      try {
        const { getAuth } = await import('firebase/auth');
        uid = getAuth().currentUser?.uid || 'not signed in';
      } catch { /* keep default */ }
      const friendly = code.includes('unauthorized') || code.includes('permission')
        ? 'The photo was blocked by storage permissions.'
        : 'The photo didn\u2019t upload.';
      setTaskUploadErr(`${friendly} Try again, or tell a manager if it keeps happening.`); void uid;
    } finally {
      setUploadingId(null);
      if (taskFileRef.current) taskFileRef.current.value = '';
    }
  };

  if (mine.length === 0) return null;

  return (
    <div className="rounded-2xl border bg-white p-4 space-y-2">
      <p className="text-[12px] font-semibold text-[#16171a]">Tasks for you</p>
      <input ref={taskFileRef} type="file" accept="image/*" capture="environment" className="hidden" aria-hidden="true" tabIndex={-1} onChange={(e) => handleTaskPhoto(e.target.files?.[0] || null)} />
      {taskUploadErr && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-[11px] font-bold text-amber-900">{taskUploadErr}</p>
        </div>
      )}
      {mine.map((t: any) => {
        const uploading = uploadingId === t.id;
        const taken = pendingPhotos[t.id] || [];
        return (
          <div key={t.id} className="rounded-xl border p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[13px] font-semibold tracking-tight text-[#16171a]">{t.title}</p>
                <p className="text-[12px] font-semibold text-muted-foreground">
                  {t.dueDate ? `Due ${t.dueDate}` : 'No due date'}{t.requirePhoto ? ' · 📷 photo required' : ''}
                </p>
                {t.notes && <p className="mt-1 text-[12px] font-bold text-[#6d7075]">{t.notes}</p>}
              </div>
              {taken.length === 0 ? (
                <button type="button" disabled={uploading} onClick={() => handleTap(t)} className={cn('flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold', uploading ? 'bg-[#f5f5f7] text-[#6d7075]' : 'bg-[#16171a] text-white')}>
                  {uploading ? <Loader className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {uploading ? 'Uploading…' : t.requirePhoto ? 'Photo + done' : 'Done'}
                </button>
              ) : (
                <button type="button" disabled={uploading} onClick={() => completeTask(t, taken)} className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-[12px] font-semibold text-white">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Finish task
                </button>
              )}
            </div>
            {taken.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {taken.map((u: string, pi: number) => (
                  <img key={pi} src={u} alt={`Photo ${pi + 1} of ${taken.length} for ${t.title}`} className="h-12 w-12 rounded-lg border object-cover" />
                ))}
                {taken.length < 6 && (
                  <button type="button" disabled={uploading} onClick={() => { setPendingTaskId(t.id); taskFileRef.current?.click(); }} className={cn('flex h-12 items-center gap-1 rounded-lg border border-dashed px-3 text-[12px] font-semibold', uploading ? 'text-[#6d7075]' : 'text-[#6d7075]')}>
                    {uploading ? <Loader className="h-3.5 w-3.5 animate-spin" /> : '＋'} {uploading ? 'Uploading…' : 'Add another photo'}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const HOUR_START  = 0;
const HOUR_END    = 24;
const TOTAL_MINS  = (HOUR_END - HOUR_START) * 60; // 1440
const PX_PER_MIN  = 2.4;
const TIMELINE_H  = TOTAL_MINS * PX_PER_MIN;       // 3456px
const MIN_BLOCK   = 96;  // minimum block height — always enough room for the button

// ─── FLOOR VIEW CONSTANTS ─────────────────────────────────────────────────────
const FLOOR_TIME_GUTTER  = 52;   // px — fixed left time label column
const FLOOR_MY_COL       = 160;  // px — current tech's column (wider)
const FLOOR_OTHER_COL    = 120;  // px — other techs' columns
const FLOOR_WALKIN_COLOR = 'bg-teal-500'; // walk-in accent

const DIGITS = ['1','2','3','4','5','6','7','8','9','','0','del'];

// ─── ERROR BOUNDARY ───────────────────────────────────────────────────────────
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) {
    // An outdated copy after an update: reload once. Anything else: report it so it gets fixed.
    if (isStaleCopy(error) && reloadOnce()) return;
    reportCrash(error, 'portal-screen', { tenantId: (typeof window !== 'undefined' ? window.location.pathname.split('/')[2] : '') });
  }
  render() {
    if (this.state.error) {
      const e = this.state.error as Error;
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-white px-8 text-center" style={{ color: '#16171a' }}>
          <p className="text-[22px] font-extrabold">Something on this screen broke</p>
          <p className="max-w-xs text-[15px]" style={{ color: '#6d7075' }}>We’ve been sent the details. Reloading usually fixes it.</p>
          <button type="button" onClick={() => window.location.reload()} className="h-12 rounded-[16px] px-6 text-[16px] font-bold text-white" style={{ background: '#16171a' }}>Reload</button>
          <button type="button" onClick={() => this.setState({ error: null })} className="text-[14px] font-semibold" style={{ color: '#6d7075' }}>Try again</button>
          <p className="max-w-xs break-words text-[12px]" style={{ color: '#9a9ca1' }}>{String(e?.message || '').slice(0, 160)}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

const STATUS_SWAP: Record<string, { label: string; color: string }> = {
  pending:              { label: 'Pending Review',          color: 'bg-amber-100 text-amber-700'   },
  pending_swap_consent: { label: 'Awaiting Response',       color: 'bg-[#f5f5f7] text-[#16171a]' },
  swap_consent_given:   { label: 'Agreed — Needs Approval', color: 'bg-blue-100 text-blue-700'     },
  swap_consent_denied:  { label: 'They Declined',           color: 'bg-red-100 text-red-700'       },
  approved:             { label: 'Approved',                color: 'bg-green-100 text-green-700'   },
  denied:               { label: 'Denied',                  color: 'bg-red-100 text-red-700'       },
};

// ─── HELPERS ──────────────────────────────────────────────────────────────────
const safeDate = (val: any): Date => {
  if (!val) return new Date();
  if (val instanceof Date) return val;
  if (typeof val?.toDate === 'function') return val.toDate();
  if (typeof val === 'string') { try { return parseISO(val); } catch { return new Date(val); } }
  if (typeof val === 'object' && 'seconds' in val) return new Date(val.seconds * 1000);
  return new Date(val);
};

const fmt12 = (t: string) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h === 0 ? 12 : h > 12 ? h - 12 : h}:${String(m).padStart(2,'0')} ${h < 12 ? 'AM' : 'PM'}`;
};

const calcHours = (start: string, end: string, brk = 0) => {
  if (!start || !end) return 0;
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  return Math.max(0, (eh * 60 + em - sh * 60 - sm - brk) / 60);
};

// Convert Date → pixel offset from top of 24h timeline
const timeToPx = (d0: Date) => { const d = biz(d0);   // the business's clock, not the phone's
  return ((d.getHours() * 60 + d.getMinutes()) / TOTAL_MINS) * TIMELINE_H; };

// ─── SKELETON ─────────────────────────────────────────────────────────────────
function Skel({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-2xl bg-[#ececee]', className)} />;
}
function TabSkeleton() {
  return (
    <div className="space-y-4 py-2">
      <Skel className="h-16 w-full" />
      <Skel className="h-12 w-full" />
      <Skel className="h-[420px] w-full" />
    </div>
  );
}

// ─── MID-SERVICE ADD-ON SHEET ─────────────────────────────────────────────────
// Lets staff add a compatible add-on mid-service, assign a tech, set flow type,
// then writes to Firestore and notifies the assigned technician.
// The mid-service add-on sheet lives in components/visit/AddOnSheet (shared with the planner's visit).
// ─── APPOINTMENT ACTION DRAWER ────────────────────────────────────────────────
function AppointmentDrawer({ apt, service, allServices, allStaff, allShifts, currentStaffId, tenantId, firestore, onClose, onAction, onReview, onEscalate, onOpenTicket, viewerIsRenter = false, desk = true, othersTake = true, lateOk = false, onRunningLate, isOwner = false, quickKinds = [], onQuick, onEarlier }: {
  onOpenTicket?: (id: string) => void; viewerIsRenter?: boolean;
  /** Quick actions (board QA-01): running late is theirs to say for this visit today (the provider or a manager, as the
   *  running-late send allows), and how it's sent; the owner has no manager to fetch. */
  lateOk?: boolean; onRunningLate?: (minutes: number) => void; isOwner?: boolean;
  /** The quick messages this visit can use now (lib/quick-message), and how one opens. */
  quickKinds?: QuickMessageKind[]; onQuick?: (kind: QuickMessageKind) => void;
  /** Come earlier (api/visits/come-earlier), when this person may offer this visit an earlier time today. */
  onEarlier?: () => void;
  /** The desk's Running late can offer someone else (lib/business-shape offerCanReach); never another provider when one
   *  person sees everyone. */
  othersTake?: boolean;
  apt: any; service: any; allServices: any[]; allStaff: any[]; allShifts: any[]; currentStaffId: string;
  tenantId: string; firestore: any;
  /** The business has a front desk (lib/business-shape); with none, reports go to the owner or a manager. */
  desk?: boolean;
  onClose: () => void;
  onAction: (aptId: string, action: string, apt: any) => void;
  onReview: (apt: any) => void;
  onEscalate: (apt: any) => void;
}) {
  // ── ALL hooks must come before any early return ──
  const [showAddOn, setShowAddOn]   = useState(false);
  const [late, setLate]             = useState(false);   // the running-late minutes, open under the tiles

  const start     = apt ? safeDate(apt.startTime) : new Date();
  const padBefore = service?.padBefore ?? apt?.padBefore ?? 0;
  const padAfter  = service?.padAfter  ?? apt?.padAfter  ?? 0;
  const svcDur    = service?.duration  ?? apt?.duration  ?? 60;
  const totalDur  = padBefore + svcDur + padAfter;
  const end       = addMinutes(start, totalDur);
  const st        = apt?.status || 'confirmed';


  // Early return AFTER all hooks
  if (!apt) return null;

  const statusLabel: Record<string, string> = {
    pending: 'Pending', confirmed: 'Booked', servicing: 'In Service',
    ready_for_checkout: 'Ready for Checkout', completed: 'Completed',
    cancelled: 'Cancelled', no_show: 'No Show',
  };
  const statusColor: Record<string, string> = {
    pending: 'bg-amber-100 text-amber-700', confirmed: 'bg-blue-100 text-blue-700',
    servicing: 'bg-primary/10 text-primary', ready_for_checkout: 'bg-emerald-100 text-emerald-700',
    completed: 'bg-green-100 text-green-700', cancelled: 'bg-red-100 text-red-700',
    no_show: 'bg-[#f5f5f7] text-[#6d7075]',
  };

  return (
    <div className="fixed inset-0 z-[9999] bg-black/60 flex items-end" onClick={onClose}>
      <motion.div
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 30, stiffness: 320 }}
        className="w-full max-w-lg mx-auto bg-white rounded-t-[2.5rem] overflow-hidden shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full bg-[#ececee]" />
        </div>

        <div className="px-5 py-4 border-b border-[#ececee] space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-xl tracking-tight text-[#16171a] truncate">{service?.name || 'Service'}</p>
              <p className="text-sm font-bold text-muted-foreground mt-0.5">
                {apt.clientName || 'Guest'} · {format(biz(start), 'h:mm a')} – {format(biz(end), 'h:mm a')}
                {(padBefore > 0 || padAfter > 0) && (
                  <span className="text-[12px] font-bold opacity-50 ml-1">
                    ({svcDur}m svc{padBefore > 0 ? ` · ${padBefore}m pre` : ''}{padAfter > 0 ? ` · ${padAfter}m post` : ''})
                  </span>
                )}
              </p>
              {(apt.clientPhone || (apt as any).clientPhoneHint) && <p className="text-[11px] font-bold text-muted-foreground mt-0.5">📞 {apt.clientPhone || (apt as any).clientPhoneHint}</p>}
            </div>
            <Badge className={cn('font-semibold text-[12px] border-none shrink-0 mt-1', statusColor[st] || 'bg-[#f5f5f7] text-[#6d7075]')}>
              {statusLabel[st] || st}
            </Badge>
          </div>

          {st === 'servicing' && <ChairCard appointment={apt} service={service} allServices={allServices || []} client={{ name: apt.clientName }} onAddOn={() => setShowAddOn(true)} />}
          {st === 'servicing' && service && <StepTimeline service={service} appointment={apt} extraMinutes={Number(apt.clientExtraMinutes) || 0} tenantId={tenantId} />}

          {apt.notes && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-100">
              <p className="text-[12px] font-semibold text-amber-700 mb-0.5">Client Notes</p>
              <p className="text-xs text-amber-800">{apt.notes}</p>
            </div>
          )}

          <ClientStatusCard apt={apt} tenantId={tenantId} othersTake={othersTake} />
          {apt.fixBrief && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50 p-3 text-sky-950">
              <p className="text-[12px] font-semibold text-sky-700">Making it right · {apt.fixBrief.number}</p>
              <p className="mt-0.5 text-[13px] font-bold">{apt.fixBrief.handover ? 'You’re fixing a visit someone else did.' : 'This is a free fix of your earlier visit.'} {apt.fixBrief.reason}.</p>
              {apt.fixBrief.said && <p className="mt-1 text-[12.5px]">They said: “{apt.fixBrief.said}”</p>}
              {apt.fixBrief.plan && <p className="mt-1 text-[12.5px]"><b>Plan:</b> {apt.fixBrief.plan.join(' → ')}</p>}
              {apt.fixBrief.note && <p className="mt-1 text-[12.5px]">{apt.fixBrief.note}</p>}
              <p className="mt-1 text-[12px] text-sky-800">Welcome them warmly and check what they want before you start. The full case is in Me → Client cases.</p>
            </div>
          )}
        </div>

        <AnimatePresence>
          {showAddOn && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden border-t border-[#ececee] bg-[#f5f5f7]">
              <MidServiceAddOnSheet
                apt={apt} service={service} allServices={allServices} allStaff={allStaff}
                allShifts={allShifts} currentStaffId={currentStaffId}
                tenantId={tenantId} firestore={firestore}
                onClose={() => setShowAddOn(false)} />
            </motion.div>
          )}
        </AnimatePresence>

        {!showAddOn && (
          <div className="p-4 space-y-2.5">
            {(st === 'confirmed' || st === 'pending') && (
              <button onClick={() => { onAction(apt.id, 'start', apt); onClose(); }}
                className="w-full h-14 rounded-2xl font-semibold text-[13px] tracking-wide flex items-center justify-center gap-3 transition-all active:scale-[0.97] bg-primary text-white shadow-lg shadow-primary/30">
                <Play className="w-5 h-5" />Start Service
              </button>
            )}

            {st === 'servicing' && (
              <button onClick={() => { onReview(apt); onClose(); }}
                className="w-full h-14 rounded-2xl font-semibold text-[13px] tracking-wide flex items-center justify-center gap-3 transition-all active:scale-[0.97] bg-emerald-600 text-white shadow-lg shadow-emerald-500/30">
                <ShoppingCart className="w-5 h-5" />Finish Service & Review
              </button>
            )}

            <QuickActions tiles={[
              ...(lateOk && onRunningLate && !['completed', 'cancelled', 'no_show', 'ready_for_checkout', 'checked_out', 'paid'].includes(st) ? [{ key: 'late', label: 'We’re running late', icon: Clock, kind: 'time' as const, onClick: () => setLate((v) => !v) }] : []),
              ...(onQuick && quickKinds.includes('where_are_you') ? [{ key: 'where', label: 'Where are you?', icon: MapPin, kind: 'time' as const, onClick: () => { onClose(); onQuick('where_are_you'); } }] : []),
              ...(onEarlier ? [{ key: 'earlier', label: 'Come earlier', icon: Rewind, kind: 'time' as const, onClick: () => { onClose(); onEarlier(); } }] : []),
              ...(onQuick && quickKinds.includes('at_risk') ? [{ key: 'risk', label: 'Their visit is at risk', icon: Hourglass, kind: 'time' as const, onClick: () => { onClose(); onQuick('at_risk'); } }] : []),
              ...(onQuick && quickKinds.includes('full_visit') ? [{ key: 'full', label: 'Fit them in anyway', icon: HeartHandshake, kind: 'time' as const, onClick: () => { onClose(); onQuick('full_visit'); } }] : []),
              ...(onQuick && quickKinds.includes('wait_outside') ? [{ key: 'outside', label: 'Ask them to wait outside', icon: DoorOpen, kind: 'talk' as const, onClick: () => { onClose(); onQuick('wait_outside'); } }] : []),
              ...(onQuick && quickKinds.includes('ready_for_you') ? [{ key: 'ready', label: 'Ready for you', icon: BellRing, kind: 'talk' as const, onClick: () => { onClose(); onQuick('ready_for_you'); } }] : []),
              ...(st === 'servicing' ? [{ key: 'addon', label: 'Add something', icon: PlusCircle, kind: 'money' as const, onClick: () => setShowAddOn(true) }] : []),
              ...(!isOwner && (st === 'servicing' || st === 'ready_for_checkout') ? [{ key: 'manager', label: 'Get a manager', icon: ShieldAlert, kind: 'team' as const, onClick: () => { onEscalate(apt); onClose(); } }] : []),
              ...(onQuick && quickKinds.includes('custom') ? [{ key: 'write', label: `Write to ${String(apt.clientName || 'them').split(' ')[0]}`, icon: MessageSquare, kind: 'talk' as const, onClick: () => { onClose(); onQuick('custom'); } }] : []),
              ...(onOpenTicket && !String(apt.id || '').startsWith('apt-walkin-') ? [{ key: 'ticket', label: 'Full ticket', icon: FileText, kind: 'team' as const, onClick: () => { onOpenTicket(apt.id); onClose(); } }] : []),
              ...(!['completed', 'cancelled', 'no_show'].includes(st) ? [{ key: 'noshow', label: 'Mark no show', icon: UserX, kind: 'cancel' as const, onClick: () => { onAction(apt.id, 'noshow', apt); onClose(); } }] : []),
            ]}>
              {late && onRunningLate && <div className="space-y-2 rounded-[18px] border border-border p-3">
                <p className="text-[14px] font-semibold">About how far behind?</p>
                <div className="flex flex-wrap gap-2">{[5, 10, 15, 20, 30].map((m) => <button key={m} type="button" onClick={() => { setLate(false); onClose(); onRunningLate(m); }}
                  className="inline-flex h-11 items-center rounded-full bg-secondary px-4 text-[14px] font-semibold">{m} minutes</button>)}</div>
                <p className="text-[12.5px] text-muted-foreground">The clients whose times move are told, in your words.</p>
              </div>}
            </QuickActions>

            {!['cancelled','no_show','completed','checked_out','paid'].includes(st) && <PrepSummary apt={apt} tenantId={tenantId} solo={viewerIsRenter || isSoloTeam(allStaff || [])} />}
            {!['cancelled','no_show','completed','checked_out','paid'].includes(st) && <DayChange apt={apt} tenantId={tenantId} solo={viewerIsRenter || isSoloTeam(allStaff || [])} staffName={(allStaff || []).find((m: any) => m.id === apt.staffId)?.name || apt.staffName} />}
            {!viewerIsRenter && ['servicing','in_service','ready_for_checkout','completed','checked_out','paid'].includes(st) && <AftercareNote apt={apt} tenantId={tenantId} firestore={firestore} staffId={currentStaffId} staffName={(allStaff || []).find((m: any) => m.id === currentStaffId)?.name} />}
            {!['cancelled','no_show'].includes(st) && <SomethingHappened apt={apt} tenantId={tenantId} />}
            {st === 'completed' && <NotHappy apt={apt} tenantId={tenantId} firestore={firestore} desk={desk} />}
            {['cancelled','no_show'].includes(st) && (
              <p className="text-center text-[11px] font-semibold text-muted-foreground opacity-30 py-2">
                No actions available
              </p>
            )}

            <button onClick={onClose}
              className="w-full h-11 rounded-2xl border border-[#ececee] font-semibold text-[11px] text-[#6d7075] hover:bg-[#f5f5f7] transition-all active:scale-[0.97]">
              Dismiss
            </button>
          </div>
        )}
        <div className="pb-6" />
      </motion.div>
    </div>
  );
}

// ─── LIVE TIMER BADGE ─────────────────────────────────────────────────────────
// Ticking timer shown on appointment blocks when status is 'servicing'
function LiveTimerBadge({ apt, duration }: { apt: any; duration: number }) {
  // The one live clock (lib/visit-clock): the service plus add-ons, the client's usual extra time and any "+5 min".
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const c = visitClock(apt, { duration }, []); if (!c) return null;
  return (
    <div className={cn('flex items-center justify-center rounded-xl py-1 mt-0.5', c.over ? 'bg-amber-100' : 'bg-primary/10')}>
      <p className={cn('font-semibold font-mono text-sm tracking-tighter', c.over ? 'text-amber-700' : 'text-primary')}>{c.label}</p>
    </div>
  );
}

// ─── COLLISION DETECTION ─────────────────────────────────────────────────────
// Groups overlapping appointments into columns for side-by-side rendering.
// Returns each apt with { colIndex, totalCols } added.
function assignColumns(apts: any[]): any[] {
  if (!apts.length) return [];
  const sorted = [...apts].sort((a, b) => safeDate(a.startTime).getTime() - safeDate(b.startTime).getTime());
  const result: any[] = [];
  // Each "group" tracks the end times of active columns
  const colEnds: number[] = [];

  for (const apt of sorted) {
    const svcDur   = apt._svcDur ?? apt.duration ?? 60;
    const start    = safeDate(apt.startTime).getTime();
    const end      = start + (apt.padBefore ?? 0) * 60000 + svcDur * 60000 + (apt.padAfter ?? 0) * 60000;

    // Find a free column
    let col = colEnds.findIndex(e => e <= start);
    if (col === -1) { col = colEnds.length; colEnds.push(end); }
    else colEnds[col] = end;

    result.push({ ...apt, _colIndex: col });
  }

  // Second pass — assign totalCols per overlap group
  for (let i = 0; i < result.length; i++) {
    const apt   = result[i];
    const start = safeDate(apt.startTime).getTime();
    const svcDur = apt._svcDur ?? apt.duration ?? 60;
    const end   = start + ((apt.padBefore ?? 0) + svcDur + (apt.padAfter ?? 0)) * 60000;
    let maxCol  = apt._colIndex;
    for (const other of result) {
      const os  = safeDate(other.startTime).getTime();
      const od  = other._svcDur ?? other.duration ?? 60;
      const oe  = os + ((other.padBefore ?? 0) + od + (other.padAfter ?? 0)) * 60000;
      if (os < end && oe > start) maxCol = Math.max(maxCol, other._colIndex);
    }
    result[i] = { ...apt, _totalCols: maxCol + 1 };
  }
  return result;
}

// ─── READ-ONLY TECH PEEK SHEET ────────────────────────────────────────────────
function TechPeekSheet({ apt, tech, service, onClose }: any) {
  if (!apt) return null;
  const start  = safeDate(apt.startTime);
  const dur    = apt.duration ?? 60;
  const end    = addMinutes(start, dur);
  const st     = apt.status ?? 'confirmed';
  const stColor: Record<string, string> = {
    servicing: 'text-primary', confirmed: 'text-blue-600',
    completed: 'text-green-600', no_show: 'text-[#6d7075]',
  };
  return (
    <div className="fixed inset-0 z-[9999] bg-black/50 flex items-end" onClick={onClose}>
      <motion.div
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 32, stiffness: 320 }}
        className="w-full max-w-sm mx-auto bg-white rounded-t-[2rem] overflow-hidden shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex justify-center pt-3 pb-1"><div className="w-10 h-1 rounded-full bg-[#ececee]" /></div>
        <div className="px-5 py-4 space-y-4">
          <div className="flex items-center gap-3">
            <Avatar className="h-10 w-10 rounded-2xl border shrink-0">
              <AvatarImage src={tech?.avatarUrl} className="object-cover" />
              <AvatarFallback className="font-semibold text-sm bg-primary/10 text-primary">{(tech?.name || 'T')[0]}</AvatarFallback>
            </Avatar>
            <div>
              <p className="font-semibold text-sm text-[#16171a]">{tech?.name?.split(' ')[0] || 'Tech'}</p>
              <p className={cn('text-[12px] font-semibold', stColor[st] || 'text-[#6d7075]')}>
                {st === 'servicing' ? '● In Service' : st === 'confirmed' ? '● Booked' : st === 'completed' ? '✓ Done' : st}
              </p>
            </div>
            <div className="ml-auto text-right">
              <p className="font-semibold text-sm text-[#16171a]">{format(biz(start), 'h:mm a')}</p>
              <p className="text-[12px] font-bold text-muted-foreground opacity-60">→ {format(biz(end), 'h:mm a')}</p>
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-[#f5f5f7] border border-[#ececee] flex items-center gap-3">
            <div className="w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0" />
            <div>
              <p className="font-semibold text-[11px] text-[#16171a]">
                {apt._isWalkIn ? 'Walk-in' : (service?.category || 'Service')}
              </p>
              <p className="text-[12px] font-bold text-muted-foreground opacity-60">{dur}m · {apt._isWalkIn ? 'Unscheduled' : 'Scheduled'}</p>
            </div>
          </div>
          <p className="text-center text-[12px] font-semibold text-muted-foreground opacity-40">
            Client info is private to assigned staff
          </p>
          <button onClick={onClose} className="w-full h-11 rounded-2xl border border-[#ececee] font-semibold text-[12px] text-[#6d7075]">
            Close
          </button>
        </div>
        <div className="pb-4" />
      </motion.div>
    </div>
  );
}

// ─── FULL 24H DAY TIMELINE ────────────────────────────────────────────────────
function DayTimeline({
  mode, appointments, services, selectedDate, onAptTap,
  allStaffApts, allWalkIns, allStaff, allStaffBlocks,
  allEvents, allShiftsForDay, currentStaffId, clockStatus,
}: {
  mode?: 'my_day' | 'floor';  // set by the Today tab's Now · Day · Floor switch (then this card's own toggle hides)
  appointments: any[]; services: any[]; selectedDate: Date;
  onAptTap: (apt: any) => void;
  allStaffApts?: any[];    // all staff's appointments for floor view
  allWalkIns?: any[];      // all walk-ins for floor view
  allStaff?: any[];        // all staff members
  allStaffBlocks?: any[];  // sequential add-on blocks
  allEvents?: any[];       // studio events and blocked time
  allShiftsForDay?: any[]; // for capacity calculation
  currentStaffId?: string;
  clockStatus?: any;       // for break block rendering
}) {
  const scrollRef    = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(new Date());
  const [viewModeOwn, setViewMode] = useState<'my_day' | 'floor'>('my_day');
  const viewMode = mode ?? viewModeOwn;
  const [peekApt, setPeekApt]   = useState<any>(null);   // read-only peek for other tech's apt
  const isToday_     = isSameDay(selectedDate, biz(now));

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Auto-scroll: today → now minus 130px; other days → 8 AM
  useEffect(() => {
    if (!scrollRef.current) return;
    const target = isToday_
      ? Math.max(0, timeToPx(now) - 130)
      : 8 * 60 * PX_PER_MIN - 30;
    scrollRef.current.scrollTo({ top: target, behavior: 'smooth' });
  }, [selectedDate]); // eslint-disable-line

  const dayApts = useMemo(() => {
    if (!appointments) return [];
    return appointments
      .filter(a => isSameDay(biz(safeDate(a.startTime)), selectedDate) && a.status !== 'cancelled')
      .sort((a, b) => safeDate(a.startTime).getTime() - safeDate(b.startTime).getTime());
  }, [appointments, selectedDate]);

  // ── Floor view data ──────────────────────────────────────────────────────────
  // Techs on shift today (for column headers)
  const todayStr = format(selectedDate, 'yyyy-MM-dd');

  // Build per-tech columns for floor view
  const floorColumns = useMemo(() => {
    if (!allStaff || !allStaffApts) return [];
    const staffOnShift = allStaff; // show all staff, grey out if not on shift

    return staffOnShift.map((tech: any) => {
      const isMe = tech.id === currentStaffId;

      // This tech's appointments today
      const techApts = (allStaffApts || [])
        .filter((a: any) =>
          a.staffId === tech.id &&
          isSameDay(biz(safeDate(a.startTime)), selectedDate) &&
          a.status !== 'cancelled'
        )
        .map((a: any) => {
          const svc = (services || []).find((s: any) => s.id === a.serviceId);
          return {
            ...a,
            _svcDur:    svc?.duration   ?? a.duration   ?? 60,
            _padBefore: svc?.padBefore  ?? a.padBefore  ?? 0,
            _padAfter:  svc?.padAfter   ?? a.padAfter   ?? 0,
            _isMe: isMe,
            _isWalkIn: false,
          };
        });

      // This tech's walk-ins today
      const techWalkIns = (allWalkIns || [])
        .filter((w: any) =>
          w.staffId === tech.id &&
          isSameDay(biz(safeDate(w.checkInTime || w.startTime || new Date())), selectedDate) &&
          !['cancelled'].includes(w.status)
        )
        .map((w: any) => ({
          ...w,
          startTime: w.startTime || w.checkInTime,
          _svcDur: w.estimatedDuration || 30,
          _padBefore: 0, _padAfter: 0,
          _isMe: isMe,
          _isWalkIn: true,
        }));

      // Sequential add-on staff blocks
      const techBlocks = (allStaffBlocks || [])
        .filter((b: any) =>
          b.staffId === tech.id &&
          isSameDay(biz(safeDate(b.startTime)), selectedDate)
        )
        .map((b: any) => ({
          ...b,
          _svcDur: b.duration ?? 30,
          _padBefore: 0, _padAfter: 0,
          _isMe: isMe,
          _isWalkIn: false,
          _isBlock: true,
        }));

      const all = [...techApts, ...techWalkIns, ...techBlocks];
      const withCols = assignColumns(all);

      return { tech, isMe, items: withCols };
    }).sort((a: any, b: any) => {
      // My column always first
      if (a.isMe) return -1;
      if (b.isMe) return 1;
      return (a.tech.name || '').localeCompare(b.tech.name || '');
    });
  }, [allStaff, allStaffApts, allWalkIns, allStaffBlocks, services, selectedDate, currentStaffId]);

  // My Day: collision-aware layout for own appointments
  const myDayWithCols = useMemo(() => {
    const enriched = dayApts.map(a => {
      const svc = (services || []).find((s: any) => s.id === a.serviceId);
      return {
        ...a,
        _svcDur:    svc?.duration   ?? a.duration   ?? 60,
        _padBefore: svc?.padBefore  ?? a.padBefore  ?? 0,
        _padAfter:  svc?.padAfter   ?? a.padAfter   ?? 0,
      };
    });
    return assignColumns(enriched);
  }, [dayApts, services]);

  const hours = Array.from({ length: 25 }, (_, i) => i); // 0–24

  // Visual ring / colour per status
  const ringCls: Record<string, string> = {
    servicing:          'border-primary ring-2 ring-primary/30 bg-primary/5 shadow-md shadow-primary/10',
    ready_for_checkout: 'border-emerald-400 ring-2 ring-emerald-300/30 bg-emerald-50',
    completed:          'border-green-300 bg-green-50',
    no_show:            'border-[#ececee] bg-[#f5f5f7] opacity-40',
    confirmed:          'border-primary/30 bg-white shadow-sm',
    pending:            'border-amber-300 bg-amber-50/60',
  };
  const dotCls: Record<string, string> = {
    servicing: 'bg-primary animate-pulse', ready_for_checkout: 'bg-emerald-500',
    completed: 'bg-green-500', no_show: 'bg-slate-400',
    confirmed: 'bg-blue-400', pending: 'bg-amber-400',
  };
  const statusTxt: Record<string, string> = {
    servicing: 'In Service', ready_for_checkout: 'Checkout Queue',
    completed: '✓ Done', no_show: 'No Show',
    confirmed: 'Booked', pending: 'Pending',
  };

  return (
    <div className="rounded-[22px] border border-[#ececee] bg-white flex flex-col">
      <div className="px-4 py-3 border-b bg-white flex items-center justify-between shrink-0 rounded-t-[2rem]">
        <p className="text-[12px] font-semibold text-muted-foreground opacity-60">
          {isToday_ ? "Today's Timeline" : format(selectedDate, 'EEE, MMM d')}
        </p>
        <div className="flex items-center gap-2">
          <p className="text-[12px] font-semibold text-primary">
            {dayApts.length} apt{dayApts.length !== 1 ? 's' : ''}
          </p>
          {!mode && (allStaff?.length ?? 0) > 1 && (
            <div className="flex items-center bg-[#f5f5f7] rounded-xl p-0.5 ml-1">
              <button
                onClick={() => setViewMode('my_day')}
                className={cn('flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all',
                  viewMode === 'my_day' ? 'bg-white text-primary shadow-sm' : 'text-[#6d7075]')}
              >
                <User className="w-2.5 h-2.5" />My Day
              </button>
              <button
                onClick={() => setViewMode('floor')}
                className={cn('flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all',
                  viewMode === 'floor' ? 'bg-white text-primary shadow-sm' : 'text-[#6d7075]')}
              >
                <Users className="w-2.5 h-2.5" />Floor
              </button>
            </div>
          )}
        </div>
      </div>

      {viewMode === 'my_day' && (
        <div ref={scrollRef} className="overflow-y-auto rounded-b-[2rem]" style={{ height: 460 }}>
          <div className="relative overflow-hidden" style={{ height: TIMELINE_H }}>
            {hours.map(h => {
              const topPx = h * 60 * PX_PER_MIN;
              const label = h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`;
              return (
                <div key={h} className="absolute left-0 right-0 flex items-center pointer-events-none" style={{ top: topPx }}>
                  <span className="text-[11px] font-semibold text-[#6d7075] w-12 text-right pr-2 shrink-0 leading-none select-none bg-white z-10">{label}</span>
                  <div className={cn('flex-1 border-t', h % 6 === 0 ? 'border-[#ececee]' : 'border-dashed border-[#ececee]')} />
                </div>
              );
            })}

            {isToday_ && (
              <div className="absolute left-0 right-0 z-20 flex items-center pointer-events-none" style={{ top: timeToPx(now) }}>
                <div className="w-3 h-3 rounded-full bg-rose-500 ml-10 shrink-0 ring-2 ring-white shadow-md shadow-rose-400/60" />
                <div className="flex-1 h-[2px] bg-rose-500 opacity-80" />
                <span className="text-[11px] font-semibold text-rose-500 pr-2 shrink-0 bg-white/90 rounded px-1">{format(biz(now), 'h:mm a')}</span>
              </div>
            )}

            {(allEvents || [])
              .filter((e: any) => {
                // Only show if event is global (no staffIds) OR includes this staff member
                const staffIds: string[] = e.staffIds || [];
                const isGlobal = staffIds.length === 0;
                const isForMe  = currentStaffId ? staffIds.includes(currentStaffId) : false;
                if (!isGlobal && !isForMe) return false;
                // Include if event covers selectedDate at all
                const evS = safeDate(e.startTime || e.date || e.start);
                const evE = e.endTime ? safeDate(e.endTime) : e.allDay ? addMinutes(evS, 1440) : addMinutes(evS, e.duration || 60);
                const dayStart = bizDayStart(format(selectedDate, 'yyyy-MM-dd'));
                const dayEnd   = addMinutes(dayStart, 1440);
                return evS < dayEnd && evE > dayStart;
              })
              .map((e: any) => {
                const evS    = safeDate(e.startTime || e.date || e.start);
                const evE    = e.endTime ? safeDate(e.endTime) : e.allDay ? addMinutes(evS, 1440) : addMinutes(evS, e.duration || 60);
                const dayStart = bizDayStart(format(selectedDate, 'yyyy-MM-dd'));
                const dayEnd   = addMinutes(dayStart, 1440);

                // Is this an all-day or multi-day event?
                const spansDays = differenceInMinutes(evE, evS) >= 1440 || e.allDay;

                // Clamp to today's visible window
                const clampedStart = evS < dayStart ? dayStart : evS;
                const clampedEnd   = evE > dayEnd   ? dayEnd   : evE;
                const evTop  = spansDays ? 0 : timeToPx(clampedStart);
                const evH    = spansDays ? TIMELINE_H : Math.max(28, differenceInMinutes(clampedEnd, clampedStart) * PX_PER_MIN);

                // Colour by event type
                const evBg = e.type === 'blocked'  ? 'bg-[#16171a]/10 border-[#c9cace]/30' :
                             e.type === 'holiday'  ? 'bg-rose-500/10 border-rose-400/30' :
                             e.type === 'training' ? 'bg-amber-500/10 border-amber-400/30' :
                                                     'bg-[#16171a]/10 border-[#d9d9de]';
                const evText = e.type === 'blocked'  ? 'text-[#6d7075]' :
                               e.type === 'holiday'  ? 'text-rose-600' :
                               e.type === 'training' ? 'text-amber-700' :
                                                       'text-[#16171a]';

                return (
                  <div
                    key={e.id}
                    className={cn(
                      'absolute left-12 right-0 pointer-events-none overflow-hidden',
                      spansDays
                        ? `${evBg} border-l-4 z-5`           // all-day: full wash, left accent
                        : `${evBg} border-2 rounded-xl z-10`, // timed: precise block
                    )}
                    style={{ top: evTop, height: evH }}
                  >
                    <div className="sticky top-0 flex items-center gap-1.5 px-2 py-1">
                      <CalendarDays className={cn('w-2.5 h-2.5 shrink-0', evText)} />
                      <p className={cn('text-[11px] font-semibold truncate', evText)}>
                        {e.title || e.name || 'Event'}
                        {spansDays && !e.allDay && (
                          <span className="opacity-60 ml-1 normal-case font-bold">
                            {format(evS, 'MMM d')}–{format(evE, 'MMM d')}
                          </span>
                        )}
                      </p>
                      {!spansDays && (
                        <p className={cn('text-[6px] font-bold shrink-0 ml-auto opacity-70', evText)}>
                          {format(biz(clampedStart), 'h:mm')}–{format(biz(clampedEnd), 'h:mm a')}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}

            {clockStatus?.isOnBreak && clockStatus?.breakStartTime && isToday_ && (
              <div
                className="absolute left-14 right-2 z-25 rounded-2xl overflow-hidden pointer-events-none"
                style={{
                  top: timeToPx(clockStatus.breakStartTime),
                  height: Math.max(40, differenceInMinutes(now, clockStatus.breakStartTime) * PX_PER_MIN),
                }}
              >
                <div className="h-full w-full bg-amber-400/20 border border-dashed border-amber-400 flex flex-col items-center justify-center gap-0.5">
                  <Coffee className="w-3 h-3 text-amber-600 animate-pulse" />
                  <p className="text-[11px] font-semibold text-amber-700">
                    On Break · {clockStatus.breakMinutes}m
                  </p>
                </div>
              </div>
            )}

            {myDayWithCols.map(apt => {
              const start      = safeDate(apt.startTime);
              const padBefore  = apt._padBefore ?? 0;
              const padAfter   = apt._padAfter  ?? 0;
              const svcDur     = apt._svcDur    ?? apt.duration ?? 60;
              const totalDur   = padBefore + svcDur + padAfter;
              const topPx      = timeToPx(start);
              const totalH     = Math.max(MIN_BLOCK, totalDur * PX_PER_MIN);
              const padBPx     = padBefore > 0 ? Math.max(16, padBefore * PX_PER_MIN) : 0;
              const padAPx     = padAfter  > 0 ? Math.max(16, padAfter  * PX_PER_MIN) : 0;
              const svcH       = Math.max(MIN_BLOCK, totalH - padBPx - padAPx);
              const st         = apt.status || 'confirmed';
              const isPast     = addMinutes(start, totalDur) < now && isToday_;

              // Collision layout: left/width based on column assignment
              const colIdx   = apt._colIndex   ?? 0;
              const totalCols = apt._totalCols  ?? 1;
              const availW   = '100%';
              const leftPct  = totalCols > 1 ? `calc(52px + ${(colIdx / totalCols) * (100 - 14)}%)` : undefined;
              const widthPct = totalCols > 1 ? `calc(${(1 / totalCols) * (100 - 14)}% - 4px)` : undefined;

              // Multi-staff indicators
              const concurrentIds = apt.checkoutState?.concurrentServiceIds || [];
              const overrideEntries = Object.entries(apt.checkoutState?.serviceStaffOverrides || {});
              // Add-on techs: any override where the service is not the primary service
              // Includes self-assigned add-ons (staffId === currentStaffId)
              const addOnTechs = overrideEntries
                .filter(([svcId]: any) => svcId !== apt.serviceId)
                .map(([, staffId]) => (allStaff || []).find((s: any) => s.id === staffId)
                  || (staffId === currentStaffId ? { id: currentStaffId, name: 'You', _isSelf: true } : null))
                .filter(Boolean);
              const hasSelfAddOn  = addOnTechs.some((t: any) => t?.id === currentStaffId || t?._isSelf);
              const hasMultiStaff = addOnTechs.length > 0;
              const isConcurrent  = concurrentIds.length > 0;

              const isAddOnTech = apt.checkoutState?.serviceStaffOverrides &&
                overrideEntries.some(([svcId, staffId]: any) => staffId === apt._viewingStaffId && svcId !== apt.serviceId);

              return (
                <div
                  key={apt.id}
                  className="absolute z-30 flex flex-col"
                  style={totalCols > 1
                    ? { top: topPx, height: totalH, left: leftPct, width: widthPct }
                    : { top: topPx, height: totalH, left: '56px', right: '8px' }
                  }
                >
                  {padBefore > 0 && (
                    <div className="shrink-0 rounded-t-2xl border border-dashed border-[#ececee] bg-[#f5f5f7] flex items-center px-2 gap-1 overflow-hidden" style={{ height: padBPx }}>
                      <div className="w-1 h-1 rounded-full bg-slate-300 shrink-0" />
                      <span className="text-[11px] font-semibold text-[#6d7075] truncate">{padBefore}m prep</span>
                    </div>
                  )}

                  <button
                    onClick={() => onAptTap(apt)}
                    className={cn(
                      'relative flex-1 text-left pointer-events-auto cursor-pointer transition-all active:scale-[0.97] active:brightness-95',
                      padBefore > 0 && padAfter > 0 ? 'rounded-none border-x-2 border-b-0 border-t-0' :
                      padBefore > 0 ? 'rounded-b-2xl border border-t-0' :
                      padAfter  > 0 ? 'rounded-t-2xl border border-b-0' : 'rounded-2xl border',
                      apt.isEscalated ? 'border-destructive ring-2 ring-destructive/30 bg-destructive/5 animate-pulse' :
                      ringCls[st] || 'border-primary/20 bg-white shadow-sm',
                      isPast && st !== 'completed' && !apt.isEscalated && 'opacity-55',
                    )}
                    style={{ height: svcH }}
                  >
                    <StepEdge service={(services || []).find((s: any) => s.id === apt.serviceId)} appointment={apt} />
                    <div className="p-3 pr-4 h-full flex flex-col gap-1 overflow-hidden">
                      {apt.isEscalated && (
                        <div className="flex items-center gap-1 mb-0.5">
                          <ShieldAlert className="w-2.5 h-2.5 text-destructive shrink-0" />
                          <span className="text-[11px] font-semibold text-destructive">Manager Alerted</span>
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className={cn('w-1.5 h-1.5 rounded-full shrink-0', dotCls[st] || 'bg-slate-400')} />
                        <p className="font-semibold text-[11px] truncate text-[#16171a] flex-1">
                          {(services || []).find((s: any) => s.id === apt.serviceId)?.name || 'Service'}
                        </p>
                        {apt.checkInStatus === 'arrived'      && <span className="shrink-0 text-[11px] font-semibold bg-green-500 text-white rounded-md px-1 py-0.5">HERE</span>}
                        {apt.studioAskedToMove && <span className="shrink-0 text-[11px] font-semibold bg-amber-500 text-white rounded-md px-1 py-0.5">Resched.</span>}
                        {!apt.studioAskedToMove && apt.checkInStatus === 'running_late' && <span className="shrink-0 text-[11px] font-semibold bg-amber-500 text-white rounded-md px-1 py-0.5 animate-pulse">{apt.etaAt ? `Late ~${new Date(apt.etaAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(' ', '')}` : `+${apt.lateTimeMinutes}M`}</span>}
                        {apt.checkInStatus === 'on_my_way'    && <span className="shrink-0 text-[11px] font-semibold bg-blue-500 text-white rounded-md px-1 py-0.5">{(() => { const r = arrivalOf(apt, Date.now(), (v) => format(biz(new Date(v)), 'h:mm')); return onTrip(r) && r.etaMs !== null ? `About ${format(biz(new Date(r.etaMs)), 'h:mm')}` : 'En route'; })()}</span>}
                      </div>
                      <p className="text-[12px] font-bold text-muted-foreground pl-3 truncate">
                        {format(biz(start), 'h:mm a')} · {apt.clientName?.split(' ')[0] || 'Guest'}
                      </p>
                      {(padBefore > 0 || padAfter > 0) && (
                        <p className="text-[11px] font-bold text-muted-foreground opacity-50 pl-3 truncate">
                          {svcDur}m svc{padBefore > 0 ? ` · ${padBefore}m pre` : ''}{padAfter > 0 ? ` · ${padAfter}m post` : ''}
                        </p>
                      )}
                      {hasMultiStaff && (
                        <div className={cn('flex items-center gap-1 ml-3 px-1.5 py-0.5 rounded-lg w-fit',
                          hasSelfAddOn ? 'bg-teal-100 text-teal-700' :
                          isConcurrent ? 'bg-[#f5f5f7] text-[#16171a]' : 'bg-[#f5f5f7] text-[#16171a]')}>
                          <Zap className="w-2.5 h-2.5 shrink-0" />
                          <span className="text-[11px] font-semibold">
                            {hasSelfAddOn
                              ? `Self · +Add-on`
                              : isConcurrent
                                ? `Concurrent · ${addOnTechs.length + 1} techs`
                                : `Sequential · ${addOnTechs.length + 1} techs`}
                          </span>
                          {!hasSelfAddOn && (
                            <div className="flex -space-x-1 ml-0.5">
                              {addOnTechs.slice(0, 2).map((t: any) => (
                                <Avatar key={t.id} className="h-3.5 w-3.5 border border-white rounded-full shrink-0">
                                  <AvatarImage src={t.avatarUrl} className="object-cover" />
                                  <AvatarFallback className="text-[5px] font-semibold">{t.name?.[0]}</AvatarFallback>
                                </Avatar>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {isAddOnTech && <span className="text-[11px] font-semibold bg-[#f5f5f7] text-[#16171a] rounded-md px-1.5 py-0.5 w-fit ml-3">ADD-ON</span>}
                      {st === 'servicing' && apt.actualStartTime && <LiveTimerBadge apt={apt} duration={svcDur} />}
                      <div className="flex items-center justify-between mt-auto pl-3">
                        <span className="text-[11px] font-semibold text-muted-foreground opacity-50">{statusTxt[st] || st}</span>
                        <span className="flex items-center gap-0.5 text-[11px] font-semibold text-primary bg-primary/10 rounded-lg px-1.5 py-0.5">
                          <ChevronUp className="w-2.5 h-2.5" />Actions
                        </span>
                      </div>
                    </div>
                  </button>

                  {padAfter > 0 && (
                    <div className="shrink-0 rounded-b-2xl border border-dashed border-[#ececee] bg-[#f5f5f7] flex items-center px-2 gap-1 overflow-hidden" style={{ height: padAPx }}>
                      <div className="w-1 h-1 rounded-full bg-slate-300 shrink-0" />
                      <span className="text-[11px] font-semibold text-[#6d7075] truncate">{padAfter}m buffer</span>
                    </div>
                  )}
                </div>
              );
            })}

            {dayApts.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none" style={{ paddingTop: 8 * 60 * PX_PER_MIN }}>
                <div className="text-center opacity-20">
                  <Scissors className="w-8 h-8 mx-auto mb-2" />
                  <p className="text-[12px] font-semibold">No appointments</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {viewMode === 'floor' && (
        <div className="flex flex-col rounded-b-[2rem] overflow-hidden" style={{ height: 460 }}>
          <div className="flex shrink-0 border-b border-[#ececee] bg-white">
            <div style={{ width: FLOOR_TIME_GUTTER, minWidth: FLOOR_TIME_GUTTER }} className="shrink-0" />
            <div className="flex overflow-x-auto scrollbar-hide" id="floor-header-scroll">
              {floorColumns.map(({ tech, isMe }) => (
                <div
                  key={tech.id}
                  style={{ minWidth: isMe ? FLOOR_MY_COL : FLOOR_OTHER_COL, width: isMe ? FLOOR_MY_COL : FLOOR_OTHER_COL }}
                  className={cn('shrink-0 px-2 py-2 border-r border-[#ececee] flex flex-col items-center gap-1',
                    isMe ? 'bg-primary/5 border-primary/10' : 'bg-white')}
                >
                  <Avatar className={cn('rounded-xl border shrink-0', isMe ? 'h-8 w-8 border-primary/30' : 'h-6 w-6 border-[#ececee]')}>
                    <AvatarImage src={tech.avatarUrl} className="object-cover" />
                    <AvatarFallback className={cn('font-semibold', isMe ? 'text-xs bg-primary/10 text-primary' : 'text-[11px] bg-[#f5f5f7] text-[#6d7075]')}>
                      {(tech.name || 'T')[0]}
                    </AvatarFallback>
                  </Avatar>
                  <p className={cn('font-semibold truncate text-center', isMe ? 'text-[12px] text-primary' : 'text-[11px] text-[#6d7075]')}>
                    {isMe ? `★ ${tech.name?.split(' ')[0]}` : tech.name?.split(' ')[0]}
                  </p>
                  {isMe && clockStatus?.isOnBreak && (
                    <span className="text-[6px] font-semibold bg-amber-400 text-amber-900 rounded px-1 animate-pulse">
                      Break
                    </span>
                  )}
                  {!isMe && (() => {
                    const techObj = (allStaff || []).find((s: any) => s.id === tech.id);
                    const techStatus = techObj?.status;
                    return techStatus ? (
                      <div className={cn('w-1.5 h-1.5 rounded-full shrink-0',
                        techStatus === 'busy'     ? 'bg-primary animate-pulse' :
                        techStatus === 'on_break' ? 'bg-amber-400 animate-pulse' :
                        techStatus === 'available'? 'bg-green-400' :
                        techStatus === 'off'      ? 'bg-slate-300' : 'bg-slate-300',
                      )} />
                    ) : null;
                  })()}
                </div>
              ))}
            </div>
          </div>

          {(() => {
if (!allStaff) return null;
            const todayStr2 = format(selectedDate, 'yyyy-MM-dd');
            const onShiftIds = (allShiftsForDay || [])
              .filter((s: any) => s.date === todayStr2 && s.status !== 'cancelled' && s.status !== 'draft')
              .map((s: any) => s.staffId);
            if (onShiftIds.length === 0) return null;
            const allBusy = onShiftIds.every((id: string) => {
              const tech = (allStaff || []).find((s: any) => s.id === id);
              return tech?.status === 'busy' || tech?.status === 'on_break';
            });
            if (!allBusy) return null;
            return (
              <div className="px-3 py-1.5 bg-rose-500 flex items-center justify-center gap-2 shrink-0">
                <div className="w-1.5 h-1.5 rounded-full bg-white animate-pulse shrink-0" />
                <p className="text-[12px] font-semibold text-white">
                  Floor at Capacity — All Techs Busy
                </p>
              </div>
            );
          })()}

          <div
            ref={scrollRef}
            className="flex-1 overflow-auto"
            onScroll={e => {
              // Sync horizontal scroll of header
              const hdr = document.getElementById('floor-header-scroll');
              if (hdr) hdr.scrollLeft = (e.target as HTMLElement).scrollLeft;
            }}
          >
            <div className="relative flex" style={{ height: TIMELINE_H }}>

              {(allEvents || [])
                .filter((e: any) => {
                  // Cross-column banner: only truly global events (no staffIds assigned)
                  const staffIds: string[] = e.staffIds || [];
                  return staffIds.length === 0 && isSameDay(biz(safeDate(e.startTime || e.date)), selectedDate);
                })
                .map((e: any) => {
                  const evStart  = safeDate(e.startTime || e.date);
                  const evEnd    = e.endTime ? safeDate(e.endTime) : addMinutes(evStart, e.duration || 60);
                  const evDur    = differenceInMinutes(evEnd, evStart);
                  const evTop    = timeToPx(evStart);
                  const evH      = e.allDay ? 20 : Math.max(24, evDur * PX_PER_MIN);
                  const evColor  = e.type === 'blocked'  ? 'bg-[#16171a]/75 border-[#c9cace]' :
                                   e.type === 'holiday'  ? 'bg-rose-500/75 border-rose-400'   :
                                                           'bg-[#16171a]/75 border-[#d9d9de]';
                  // left offset = time gutter + starts after gutter
                  return (
                    <div
                      key={`ev-floor-${e.id}`}
                      className={cn(
                        'absolute z-40 flex items-center gap-1.5 px-2 overflow-hidden pointer-events-none border',
                        evColor,
                      )}
                      style={{
                        top: evTop,
                        height: evH,
                        left: FLOOR_TIME_GUTTER,
                        right: 0,
                        opacity: 0.88,
                      }}
                    >
                      <CalendarDays className="w-2.5 h-2.5 text-white shrink-0" />
                      <p className="text-[11px] font-semibold text-white truncate flex-1">
                        {e.title || e.name || 'Event'}
                      </p>
                      {!e.allDay && (
                        <p className="text-[6px] font-bold text-white/70 shrink-0">
                          {format(biz(evStart), 'h:mm')}–{format(biz(evEnd), 'h:mm')}
                        </p>
                      )}
                    </div>
                  );
                })}

              <div className="relative shrink-0" style={{ width: FLOOR_TIME_GUTTER, minWidth: FLOOR_TIME_GUTTER }}>
                {hours.map(h => {
                  const topPx = h * 60 * PX_PER_MIN;
                  const label = h === 0 ? '12A' : h < 12 ? `${h}A` : h === 12 ? '12P' : `${h-12}P`;
                  return (
                    <div key={h} className="absolute right-0 flex items-center justify-end pr-1.5 pointer-events-none" style={{ top: topPx }}>
                      <span className="text-[11px] font-semibold text-[#6d7075] leading-none select-none">{label}</span>
                    </div>
                  );
                })}
                {isToday_ && (
                  <div className="absolute right-0 w-full z-20 pointer-events-none" style={{ top: timeToPx(now) }}>
                    <div className="w-2 h-2 rounded-full bg-rose-500 ml-auto mr-1 ring-1 ring-white" />
                  </div>
                )}
              </div>

              {floorColumns.map(({ tech, isMe, items }) => {
                const colW = isMe ? FLOOR_MY_COL : FLOOR_OTHER_COL;
                return (
                  <div
                    key={tech.id}
                    className={cn('relative shrink-0 border-r border-[#ececee]', isMe ? 'bg-primary/[0.01]' : 'bg-white')}
                    style={{ width: colW, minWidth: colW, height: TIMELINE_H }}
                  >
                    {hours.map(h => (
                      <div
                        key={h}
                        className={cn('absolute left-0 right-0 border-t pointer-events-none',
                          h % 6 === 0 ? 'border-[#ececee]' : 'border-dashed border-[#ececee]')}
                        style={{ top: h * 60 * PX_PER_MIN }}
                      />
                    ))}

                    {isToday_ && (
                      <div className="absolute left-0 right-0 h-[2px] bg-rose-500/60 z-20 pointer-events-none" style={{ top: timeToPx(now) }} />
                    )}

                    {(allEvents || [])
                      .filter((e: any) => {
                        const staffIds: string[] = e.staffIds || [];
                        const isGlobal  = staffIds.length === 0;
                        const isForTech = staffIds.includes(tech.id);
                        return (isGlobal || isForTech) && isSameDay(biz(safeDate(e.startTime || e.date)), selectedDate);
                      })
                      .map((e: any) => {
                        const evStart = safeDate(e.startTime || e.date);
                        const evEnd   = e.endTime ? safeDate(e.endTime) : addMinutes(evStart, e.duration || 60);
                        const evDur   = differenceInMinutes(evEnd, evStart);
                        const evTop   = timeToPx(evStart);
                        const evH     = Math.max(20, evDur * PX_PER_MIN);
                        return (
                          <div key={e.id}
                            className="absolute left-0 right-0 z-10 flex items-center justify-center overflow-hidden pointer-events-none bg-[#d9d9de] border-y border-[#d9d9de]"
                            style={{ top: evTop, height: e.allDay ? 16 : evH }}>
                            {isMe && (
                              <p className="text-[6px] font-semibold text-[#16171a] truncate px-1">
                                {e.title || e.name || 'Event'}
                              </p>
                            )}
                          </div>
                        );
                      })}

                    {isMe && clockStatus?.isOnBreak && clockStatus?.breakStartTime && isToday_ && (
                      <div
                        className="absolute left-0 right-0 z-25 overflow-hidden pointer-events-none"
                        style={{
                          top: timeToPx(clockStatus.breakStartTime),
                          height: Math.max(32, differenceInMinutes(now, clockStatus.breakStartTime) * PX_PER_MIN),
                        }}
                      >
                        <div className="h-full w-full bg-amber-400/20 border-y-2 border-dashed border-amber-400 flex items-center justify-center gap-1">
                          <Coffee className="w-2.5 h-2.5 text-amber-600 animate-pulse shrink-0" />
                          <p className="text-[6px] font-semibold text-amber-700">Break</p>
                        </div>
                      </div>
                    )}
                    {!isMe && tech.status === 'on_break' && (
                      <div className="absolute inset-0 bg-amber-400/8 pointer-events-none z-5" />
                    )}

                    {items.map((item: any) => {
                      const start    = safeDate(item.startTime || item.checkInTime);
                      const dur      = item._svcDur ?? 30;
                      const padB     = item._padBefore ?? 0;
                      const padA     = item._padAfter  ?? 0;
                      const totalDur = padB + dur + padA;
                      const topPx    = timeToPx(start);
                      const totalH   = Math.max(isMe ? MIN_BLOCK : 32, totalDur * PX_PER_MIN);
                      const padBPx   = padB > 0 ? Math.max(12, padB * PX_PER_MIN) : 0;
                      const padAPx   = padA > 0 ? Math.max(12, padA * PX_PER_MIN) : 0;
                      const svcH     = Math.max(isMe ? MIN_BLOCK : 32, totalH - padBPx - padAPx);
                      const st       = item.status || 'confirmed';

                      // Column layout within this tech's column
                      const colIdx   = item._colIndex  ?? 0;
                      const totCols  = item._totalCols ?? 1;
                      const leftPx   = totCols > 1 ? (colIdx / totCols) * colW : 2;
                      const widthPx  = totCols > 1 ? (colW / totCols) - 2 : colW - 4;

                      // Walk-in styling
                      if (item._isWalkIn) {
                        return (
                          <div
                            key={item.id}
                            className="absolute z-30 flex flex-col"
                            style={{ top: topPx, height: totalH, left: leftPx, width: widthPx }}
                          >
                            <button
                              onClick={() => isMe ? onAptTap(item) : setPeekApt({ apt: item, tech })}
                              className={cn(
                                'flex-1 rounded-xl border text-left transition-all active:scale-[0.97] overflow-hidden',
                                isMe
                                  ? 'bg-teal-500 border-teal-600 shadow-md shadow-teal-500/20'
                                  : 'bg-teal-100 border-teal-200 cursor-default',
                              )}
                              style={{ height: svcH }}
                            >
                              <div className="p-1.5 h-full flex flex-col gap-0.5 overflow-hidden">
                                <div className="flex items-center gap-1">
                                  <div className="w-1.5 h-1.5 rounded-full bg-white/80 shrink-0 animate-pulse" />
                                  <p className={cn('font-semibold text-[12px] truncate', isMe ? 'text-white' : 'text-teal-700')}>
                                    {isMe ? (item.customerName || item.clientName || 'Walk-in')?.split(' ')[0] : 'Walk-in'}
                                  </p>
                                </div>
                                {isMe && (
                                  <p className="text-[11px] font-bold text-white/70 pl-2.5 truncate">
                                    {format(biz(start), 'h:mm a')} · {dur}m
                                  </p>
                                )}
                              </div>
                            </button>
                          </div>
                        );
                      }

                      // Staff block (sequential add-on)
                      if (item._isBlock) {
                        return (
                          <div
                            key={item.id}
                            className="absolute z-30"
                            style={{ top: topPx, height: Math.max(24, totalH), left: leftPx + 2, width: widthPx - 4 }}
                          >
                            <div className="h-full rounded-xl border border-dashed border-[#d9d9de] bg-[#f5f5f7] flex flex-col items-center justify-center p-1 overflow-hidden">
                              <Zap className="w-2.5 h-2.5 text-[#16171a] shrink-0" />
                              <p className="text-[11px] font-semibold text-[#16171a] truncate">{item.label ? String(item.label) : item.reason && item.reason !== 'addon' ? 'Blocked' : `${dur}m add-on`}</p>
                            </div>
                          </div>
                        );
                      }

                      // Regular appointment
                      const isEsc = item.isEscalated;
                      const statusDot: Record<string,string> = {
                        servicing: 'bg-primary animate-pulse', confirmed: 'bg-blue-400',
                        completed: 'bg-green-500', no_show: 'bg-slate-400', pending: 'bg-amber-400',
                        ready_for_checkout: 'bg-emerald-500',
                      };
                      const myBg: Record<string,string> = {
                        servicing: 'bg-primary/5 border-primary/30 shadow-md shadow-primary/10',
                        confirmed: 'bg-white border-primary/20 shadow-sm',
                        completed: 'bg-green-50 border-green-200',
                        ready_for_checkout: 'bg-emerald-50 border-emerald-300',
                        no_show: 'bg-[#f5f5f7] border-[#ececee] opacity-40',
                        pending: 'bg-amber-50 border-amber-200',
                      };
                      // Multi-staff indicator
                      const overrides = Object.entries(item.checkoutState?.serviceStaffOverrides || {});
                      const concIds = item.checkoutState?.concurrentServiceIds || [];
                      const addOnTs = overrides
                        .filter(([sid, sid2]: any) => sid !== item.serviceId)
                        .map(([, techId]) => (allStaff || []).find((s: any) => s.id === techId))
                        .filter(Boolean);

                      return (
                        <div
                          key={item.id}
                          className="absolute z-30 flex flex-col"
                          style={{ top: topPx, height: totalH, left: leftPx, width: widthPx }}
                        >
                          {padB > 0 && (
                            <div className="shrink-0 rounded-t-xl border border-dashed border-[#ececee] bg-[#f5f5f7] flex items-center px-1 overflow-hidden" style={{ height: padBPx }}>
                              <span className="text-[6px] font-semibold text-[#6d7075] truncate">{padB}m</span>
                            </div>
                          )}

                          <button
                            onClick={() => isMe ? onAptTap(item) : setPeekApt({ apt: item, tech, service: (services||[]).find((s: any) => s.id === item.serviceId) })}
                            className={cn(
                              'flex-1 text-left transition-all overflow-hidden',
                              padB > 0 && padA > 0 ? 'rounded-none border-x border-b-0 border-t-0' :
                              padB > 0 ? 'rounded-b-xl border border-t-0' :
                              padA > 0 ? 'rounded-t-xl border border-b-0' : 'rounded-xl border',
                              isMe
                                ? (isEsc ? 'border-destructive bg-destructive/5 ring-1 ring-destructive/20 animate-pulse' : (myBg[st] || 'bg-white border-[#ececee]'))
                                : 'bg-[#f5f5f7] border-[#ececee] cursor-default',
                              !isMe && 'opacity-70',
                            )}
                            style={{ height: svcH }}
                          >
                            <div className="p-1.5 h-full flex flex-col gap-0.5 overflow-hidden">
                              <div className="flex items-center gap-1 min-w-0">
                                <div className={cn('w-1.5 h-1.5 rounded-full shrink-0', isMe ? (statusDot[st] || 'bg-slate-400') : 'bg-slate-400')} />
                                {isMe ? (
                                  <p className="font-semibold text-[12px] truncate text-[#16171a] flex-1">
                                    {(services||[]).find((s: any) => s.id === item.serviceId)?.name || 'Svc'}
                                  </p>
                                ) : (
                                  <p className="font-semibold text-[12px] text-[#6d7075] truncate flex-1">Booked</p>
                                )}
                              </div>
                              {isMe && (
                                <>
                                  <p className="text-[11px] font-bold text-muted-foreground pl-2.5 truncate">
                                    {format(biz(start), 'h:mm')} · {item.clientName?.split(' ')[0] || 'Guest'}
                                  </p>
                                  {item.checkInStatus === 'arrived'      && <span className="text-[6px] font-semibold bg-green-500 text-white rounded px-1 w-fit ml-2.5">HERE</span>}
                                  {item.checkInStatus === 'running_late' && <span className="text-[6px] font-semibold bg-amber-500 text-white rounded px-1 w-fit ml-2.5 animate-pulse">LATE</span>}
                                  {addOnTs.length > 0 && (
                                    <div className={cn('flex items-center gap-0.5 ml-2.5 px-1 py-0.5 rounded w-fit',
                                      concIds.length > 0 ? 'bg-[#f5f5f7] text-[#16171a]' : 'bg-[#f5f5f7] text-[#16171a]')}>
                                      <Zap className="w-2 h-2 shrink-0" />
                                      <span className="text-[6px] font-semibold">{concIds.length > 0 ? 'CON' : 'SEQ'} +{addOnTs.length}</span>
                                    </div>
                                  )}
                                  {isEsc && <span className="text-[6px] font-semibold bg-destructive text-white rounded px-1 w-fit ml-2.5 animate-pulse">ESC</span>}
                                  {st === 'servicing' && item.actualStartTime && (
                                    <LiveTimerBadge apt={item} duration={dur} />
                                  )}
                                </>
                              )}
                              {!isMe && (
                                <p className="text-[11px] font-bold text-[#6d7075] pl-2.5 truncate">
                                  {format(biz(start), 'h:mm')}–{format(biz(addMinutes(start, dur)), 'h:mm')}
                                </p>
                              )}
                            </div>
                          </button>

                          {padA > 0 && (
                            <div className="shrink-0 rounded-b-xl border border-dashed border-[#ececee] bg-[#f5f5f7] flex items-center px-1 overflow-hidden" style={{ height: padAPx }}>
                              <span className="text-[6px] font-semibold text-[#6d7075] truncate">{padA}m</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <AnimatePresence>
        {peekApt && (
          <TechPeekSheet
            apt={peekApt.apt}
            tech={peekApt.tech}
            service={peekApt.service}
            onClose={() => setPeekApt(null)}
          />
        )}
      </AnimatePresence>

      {viewMode === 'floor' && (
        <div className="px-4 py-2 border-t border-[#ececee] flex items-center gap-4 flex-wrap bg-[#f5f5f7] rounded-b-[2rem]">
          {[
            { color: 'bg-primary/20 border border-primary/30', label: 'Your apts' },
            { color: 'bg-[#ececee] border border-[#ececee]', label: 'Other techs' },
            { color: 'bg-teal-400', label: 'Walk-in' },
            { color: 'bg-[#f5f5f7] border border-dashed border-[#d9d9de]', label: 'Add-on block' },
            { color: 'bg-amber-300/40 border border-dashed border-amber-400', label: 'On break' },
            { color: 'bg-[#d9d9de]', label: 'Event' },
          ].map(({ color, label }) => (
            <div key={label} className="flex items-center gap-1.5">
              <div className={cn('w-3 h-3 rounded shrink-0', color)} />
              <span className="text-[11px] font-semibold text-[#6d7075]">{label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── DATE NAVIGATOR ───────────────────────────────────────────────────────────
// Week strip + expandable month calendar so staff can jump any date/month
function DateNavigator({ selectedDate, onChange }: { selectedDate: Date; onChange: (d: Date) => void }) {
  const [monthOffset, setMonthOffset]       = useState(0);
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const today = bizNow();

  const weekStart = startOfWeek(selectedDate, { weekStartsOn: 1 });
  const weekDays  = eachDayOfInterval({ start: weekStart, end: endOfWeek(weekStart, { weekStartsOn: 1 }) });

  const monthBase  = addMonths(startOfMonth(today), monthOffset);
  const monthDays  = eachDayOfInterval({ start: startOfMonth(monthBase), end: endOfMonth(monthBase) });
  const blankStart = (startOfMonth(monthBase).getDay() + 6) % 7;

  return (
    <div className="bg-white border border-[#ececee] rounded-[22px] overflow-hidden">
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <button onClick={() => onChange(addWeeks(selectedDate, -1))}
          className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-[#f5f5f7] active:scale-95 transition-all">
          <ChevronLeft className="w-4 h-4 text-[#6d7075]" />
        </button>
        <button
          onClick={() => setShowMonthPicker(v => !v)}
          className="flex items-center gap-1 font-semibold text-[11px] text-[#16171a] hover:text-primary transition-colors"
        >
          {format(selectedDate, 'MMMM yyyy')}
          {showMonthPicker ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
        <button onClick={() => onChange(addWeeks(selectedDate, 1))}
          className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-[#f5f5f7] active:scale-95 transition-all">
          <ChevronRight className="w-4 h-4 text-[#6d7075]" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 px-3 pb-3">
        {weekDays.map(day => {
          const isSel = isSameDay(day, selectedDate);
          const isT   = isSameDay(day, today);
          return (
            <button key={day.toISOString()} onClick={() => onChange(day)}
              className={cn('flex flex-col items-center py-2 rounded-xl transition-all active:scale-95',
                isSel ? 'bg-primary text-white shadow-lg shadow-primary/30'
                      : isT ? 'bg-primary/10 text-primary' : 'hover:bg-[#f5f5f7] text-[#6d7075]')}>
              <span className="text-[11px] font-semibold">{format(day, 'EEE')}</span>
              <span className={cn('font-semibold text-sm mt-0.5', isSel ? 'text-white' : isT ? 'text-primary' : 'text-[#16171a]')}>
                {format(day, 'd')}
              </span>
            </button>
          );
        })}
      </div>

      <AnimatePresence>
        {showMonthPicker && (
          <motion.div
            initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }} className="overflow-hidden border-t border-[#ececee]"
          >
            <div className="flex items-center justify-between px-4 py-2">
              <button onClick={() => setMonthOffset(o => o - 1)} className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-[#f5f5f7]"><ChevronLeft className="w-4 h-4" /></button>
              <p className="font-semibold text-[11px] text-[#16171a]">{format(monthBase, 'MMMM yyyy')}</p>
              <button onClick={() => setMonthOffset(o => o + 1)} className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-[#f5f5f7]"><ChevronRight className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-7 px-3 pb-1">
              {['M','T','W','T','F','S','S'].map((d, i) => (
                <p key={i} className="text-[11px] font-semibold text-center text-[#6d7075]">{d}</p>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5 px-3 pb-3">
              {Array.from({ length: blankStart }).map((_, i) => <div key={`b${i}`} />)}
              {monthDays.map(day => {
                const isSel = isSameDay(day, selectedDate);
                const isT   = isSameDay(day, today);
                return (
                  <button key={day.toISOString()} onClick={() => { onChange(day); setShowMonthPicker(false); }}
                    className={cn('aspect-square rounded-xl flex items-center justify-center text-[11px] font-semibold transition-all active:scale-95',
                      isSel ? 'bg-primary text-white' : isT ? 'bg-primary/10 text-primary' : 'hover:bg-[#f5f5f7] text-[#16171a]')}>
                    {format(day, 'd')}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── FORGOT PIN FLOW ──────────────────────────────────────────────────────────
function ForgotPinFlow({ tenantId, firestore, onBack, onSuccess }: any) {
  // v76 — the old flow was an authentication BYPASS: name + last-4-of-
  // phone (both semi-public) granted a full session. Now: a 6-digit code
  // is issued server-side, delivered to a manager to relay in person,
  // and lets you set a NEW PIN — then you sign in normally.
  const [step, setStep]     = useState<'name' | 'code'>('name');
  const [name, setName]     = useState('');
  const [code, setCode]     = useState('');
  const [newPin, setNewPin] = useState('');
  const [staffId, setStaffId] = useState<string | null>(null);
  const [hint, setHint]     = useState<string | null>(null);
  const [error, setError]   = useState('');
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const lookupByName = async () => {
    if (!name.trim()) return;
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/portal/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request-reset', tenantId, name: name.trim() }),
      });
      const d = await res.json();
      if (d.ok) { setStaffId(d.staffId); setHint(d.contactHint); setStep('code'); }
      else setError(d.error || 'Could not start reset — ask a manager.');
    } catch { setError('Error. Try again.'); }
    finally { setLoading(false); }
  };

  const confirmReset = async () => {
    if (!staffId) { setError('Ask a manager for your reset code, then try again.'); return; }
    if (!/^\d{6}$/.test(code) || !/^\d{4}$/.test(newPin)) { setError('Enter the 6-digit code and a new 4-digit PIN.'); return; }
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/portal/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm-reset', tenantId, staffId, code, newPin }),
      });
      const d = await res.json();
      if (d.ok) { toast({ title: 'PIN updated ✓', description: 'Sign in with your new PIN.' }); onBack(); }
      else setError(d.error || 'Could not reset — ask a manager.');
    } catch { setError('Error. Try again.'); }
    finally { setLoading(false); }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-xs space-y-8">
        <button onClick={onBack} className="flex items-center gap-2 text-[#6d7075] font-semibold text-[12px] hover:text-[#16171a] transition-colors">
          <ChevronLeft className="w-4 h-4" />Back to PIN
        </button>

        {step === 'name' && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-[22px] bg-amber-500/20 border border-amber-500/30 flex items-center justify-center mx-auto">
                <User className="w-7 h-7 text-amber-400" />
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-[#16171a]">Forgot PIN</h2>
              <p className="text-[12px] font-semibold tracking-[0.2em] text-[#6d7075]">Enter your name to continue</p>
            </div>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="Your full name"
              onKeyDown={e => e.key === 'Enter' && lookupByName()}
              className="w-full h-14 rounded-2xl bg-[#f6f6f7] border border-[#ececee] px-4 text-[#16171a] font-bold placeholder:text-[#9a9ca1] outline-none focus:border-primary/50" />
            {error && <p className="text-[12px] font-semibold text-destructive text-center">{error}</p>}
            <button onClick={lookupByName} disabled={loading || !name.trim()}
              className="w-full h-14 rounded-2xl bg-[#16171a] font-bold text-white disabled:opacity-40 active:scale-95 transition-all flex items-center justify-center gap-2">
              {loading ? <Loader className="w-4 h-4 animate-spin" /> : <>Continue <ChevronRight className="w-4 h-4" /></>}
            </button>
          </motion.div>
        )}

        {step === 'code' && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-[22px] bg-blue-500/20 border border-blue-500/30 flex items-center justify-center mx-auto">
                <Lock className="w-7 h-7 text-blue-400" />
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-[#16171a]">Enter Reset Code</h2>
              <p className="text-[12px] font-semibold tracking-[0.15em] text-[#6d7075] leading-relaxed">
                A 6-digit code was sent to your manager{hint ? ` (on file: ${hint})` : ''}.<br />Ask them for it, then set a new PIN.
              </p>
            </div>
            <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="6-digit code" inputMode="numeric"
              className="w-full h-14 rounded-2xl bg-[#f6f6f7] border border-[#ececee] px-4 text-[#16171a] font-semibold text-center text-2xl tracking-[0.4em] placeholder:text-[#9a9ca1] placeholder:text-sm placeholder:tracking-normal outline-none focus:border-primary/50" />
            <input value={newPin} onChange={e => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="new 4-digit PIN" inputMode="numeric" type="password"
              onKeyDown={e => e.key === 'Enter' && confirmReset()}
              className="w-full h-14 rounded-2xl bg-[#f6f6f7] border border-[#ececee] px-4 text-[#16171a] font-semibold text-center text-2xl tracking-[0.4em] placeholder:text-[#9a9ca1] placeholder:text-sm placeholder:tracking-normal outline-none focus:border-primary/50" />
            {error && <p className="text-[12px] font-semibold text-destructive text-center">{error}</p>}
            <button onClick={confirmReset} disabled={loading || code.length !== 6 || newPin.length !== 4}
              className="w-full h-14 rounded-2xl bg-[#16171a] font-bold text-white disabled:opacity-40 active:scale-95 transition-all flex items-center justify-center gap-2">
              {loading ? <Loader className="w-4 h-4 animate-spin" /> : 'Set New PIN'}
            </button>
          </motion.div>
        )}
      </div>
    </div>
  );
}

// ─── PIN ENTRY ────────────────────────────────────────────────────────────────
function PinEntry({ onSuccess, tenantId, firestore, notice }: any) {
  const [pin, setPin]       = useState('');
  const [error, setError]   = useState(notice || '');
  const [shake, setShake]   = useState(false);
  const [checking, setChecking] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  if (showForgot) return <ForgotPinFlow tenantId={tenantId} firestore={firestore} onBack={() => setShowForgot(false)} onSuccess={onSuccess} />;

  // v76 — PIN verification is server-side (rate-limited, roster never
  // exposed). The legacy client query remains ONLY as a fallback for
  // deployments where /api/portal/auth isn't live yet.
  const checkPin = async (entered: string) => {
    setChecking(true);
    try {
      const res = await fetch('/api/portal/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', tenantId, pin: entered }),
      });
      if (res.status === 404) throw new Error('__legacy__');   // API not deployed yet
      const d = await res.json();
      if (d.ok && d.staff) {
        if (!d.customToken) {
          console.warn('portal auth: no customToken in response');
          setError('Secure sign-in unavailable right now. Try again in a moment.');
          setShake(true); setTimeout(() => { setShake(false); setPin(''); }, 600);
          return;
        }
        try {
          const { getAuth, signInWithCustomToken } = await import('firebase/auth');
          await signInWithCustomToken(getAuth(), d.customToken);
        } catch (tokenErr) {
          console.error('portal token sign-in failed', tokenErr);
          setError('Secure sign-in failed. Check your connection and try again.');
          setShake(true); setTimeout(() => { setShake(false); setPin(''); }, 600);
          return;
        }
        onSuccess(d.staff);
      } else {
        setError(d.error || 'Incorrect PIN. Try again.');
        setShake(true); setTimeout(() => { setShake(false); setPin(''); }, 600);
      }
    } catch (apiErr: any) {
      // Fallback: legacy client-side check, ONLY when the auth API is not
      // deployed (404). Any other failure surfaces instead of silently
      // creating an unauthenticated session that fails every upload later.
      // PINs are only ever checked on the server — never searched from this device.
      setError('Couldn\u2019t reach the sign-in service. Check your connection and try again.');
      setShake(true); setTimeout(() => { setShake(false); setPin(''); }, 600);
    }
    finally { setChecking(false); }
  };

  const handleDigit = (d: string) => {
    if (d === 'del') { setPin(p => p.slice(0, -1)); setError(''); return; }
    if (pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    if (next.length === 4) checkPin(next);
  };

  return (
    <div className="min-h-screen bg-[#16171a] flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-xs space-y-10">
        <div className="text-center space-y-3">
          <div className="w-16 h-16 rounded-[22px] bg-primary/20 border border-primary/30 flex items-center justify-center mx-auto">
            <Shield className="w-8 h-8 text-primary" />
          </div>
          <h1 className="text-3xl font-semibold tracking-tighter text-white leading-none">Staff Portal</h1>
          <p className="text-[12px] font-semibold tracking-[0.3em] text-primary/60">Enter your 4-digit PIN</p>
        </div>

        <motion.div animate={shake ? { x: [-8, 8, -8, 8, 0] } : {}} transition={{ duration: 0.4 }} className="flex justify-center gap-4">
          {[0,1,2,3].map(i => (
            <div key={i} className={cn('w-14 h-14 rounded-2xl border flex items-center justify-center transition-all', pin.length > i ? 'bg-primary border-primary' : 'bg-white/5 border-white/10')}>
              {pin.length > i && <div className="w-3 h-3 rounded-full bg-white" />}
            </div>
          ))}
        </motion.div>

        {error && <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="text-center text-[12px] font-semibold text-destructive">{error}</motion.p>}

        <div className="grid grid-cols-3 gap-3">
          {DIGITS.map((d, i) => (
            <button key={i} onClick={() => d !== '' && handleDigit(d)} disabled={checking || d === ''}
              className={cn('h-16 rounded-2xl font-semibold text-xl transition-all active:scale-95',
                d === '' ? 'pointer-events-none opacity-0'
                  : d === 'del' ? 'bg-white/5 border border-white/10 text-white/60 hover:bg-white/10'
                  : 'bg-white/10 border border-white/10 text-white hover:bg-white/20')}>
              {d === 'del' ? <Delete className="w-5 h-5 mx-auto" /> : d}
            </button>
          ))}
        </div>

        {checking && <p className="text-center text-[12px] font-semibold text-primary/60 animate-pulse">Verifying...</p>}

        <button onClick={() => setShowForgot(true)}
          className="w-full text-center text-[12px] font-semibold text-white/25 hover:text-white/50 transition-colors pt-2">
          Forgot PIN?
        </button>
      </div>
    </div>
  );
}

// ─── CLOCK BUTTON ─────────────────────────────────────────────────────────────
// ─── STAFF STATUS BUTTON ─────────────────────────────────────────────────────
// Handles: Clock In, Clock Out, Go on Break, End Break
// Break time is tracked in activityLogs and subtracted from hours worked
function StaffStatusButton({ staffMember, tenantId, firestore, clockStatus }: any) {
  const [processing, setProcessing] = useState(false);
  const { toast } = useToast();

  // Determine current state from clockStatus
  const isOnBreak = clockStatus.isOnBreak;
  const isClockedIn = clockStatus.isClockedIn;

  // Recorded on the server, the same way as the kiosk (lib/punch): checks where they are first, ends a break when
  // clocking out, and notes late / early against the published shift.
  const punch = async (action: 'clock_in' | 'clock_out' | 'break_start' | 'break_end' | 'switch_work', work?: 'hourly' | 'services') => {
    setProcessing(true);
    try {
      const { getAuth } = await import('firebase/auth');
      const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
      const r = await fetch('/api/timeclock/punch', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
        body: JSON.stringify({ tenantId, action, via: 'portal', ...(work ? { work } : {}) }) }).then((x) => x.json()).catch(() => ({ ok: false, error: 'No connection — try again.' }));
      if (r.ok) toast({ title: r.message || 'Done', description: r.note ? String(r.note).replace(/^\w+:\s*/, '') : undefined });
      else toast({ variant: 'destructive', title: 'Not recorded', description: r.error || 'Try again.' });
    } finally { setProcessing(false); }
  };
  const handleClockInOut = () => punch(isClockedIn ? 'clock_out' : 'clock_in');
  const handleBreak = () => punch(isOnBreak ? 'break_end' : 'break_start');

  // Paid by the hour for some work and commission for the rest: clock in for one or the other, and switch during the shift.
  const split = staffMember?.splitTime === true; const workNow: 'hourly' | 'services' | null = staffMember?.workKind || null;
  if (!isClockedIn && split) {
    return (
      <div className="flex items-center gap-1.5">
        {([['hourly', 'Hourly work'], ['services', 'Services']] as const).map(([k, l]) => (
          <button key={k} onClick={() => punch('clock_in', k)} disabled={processing}
            className={cn('flex items-center gap-1.5 h-10 px-3 rounded-[14px] font-bold text-[13px] transition-all active:scale-95 disabled:opacity-50', k === 'hourly' ? 'bg-[#16171a] text-white' : 'border border-[#e6e6e8] bg-white text-[#16171a]')}>
            {processing ? <Loader className="w-3 h-3 animate-spin" /> : <><LogIn className="w-4 h-4" />{l}</>}
          </button>))}
      </div>
    );
  }
  if (!isClockedIn) {
    return (
      <button onClick={handleClockInOut} disabled={processing}
        className="flex items-center gap-1.5 h-10 px-4 rounded-[14px] font-bold text-[14px] transition-all active:scale-95 disabled:opacity-50 bg-[#16171a] text-white">
        {processing ? <Loader className="w-3 h-3 animate-spin" /> : <><LogIn className="w-4 h-4" />Clock in</>}
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      {split && (
        <button onClick={() => punch('switch_work', workNow === 'hourly' ? 'services' : 'hourly')} disabled={processing || isOnBreak} title={`Switch to ${workNow === 'hourly' ? 'services' : 'hourly work'}`}
          className="flex items-center gap-1 h-10 px-3 rounded-[14px] font-semibold text-[13px] transition-all active:scale-95 disabled:opacity-50 border border-[#e6e6e8] bg-white text-[#16171a]">
          {processing ? <Loader className="w-3 h-3 animate-spin" /> : <><ArrowLeftRight className="w-3.5 h-3.5" />{workNow === 'hourly' ? 'Hourly' : 'Services'}</>}
        </button>
      )}
      <button onClick={handleBreak} disabled={processing}
        className={cn('flex items-center gap-1 h-10 px-3 rounded-[14px] font-bold text-[13px] transition-all active:scale-95 disabled:opacity-50',
          isOnBreak
            ? 'bg-amber-100 text-amber-800'
            : 'bg-[#16171a] text-white')}>
        {processing ? <Loader className="w-3 h-3 animate-spin" /> : isOnBreak ? <><Coffee className="w-3.5 h-3.5" />End break</> : <><Coffee className="w-3.5 h-3.5" />Break</>}
      </button>
      <button onClick={handleClockInOut} disabled={processing || isOnBreak}
        className="flex items-center gap-1 h-10 px-3 rounded-[14px] font-semibold text-[13px] transition-all active:scale-95 disabled:opacity-50 border border-[#e6e6e8] bg-white text-[#16171a]">
        {processing ? <Loader className="w-3 h-3 animate-spin" /> : <><LogOut className="w-3.5 h-3.5" />Out</>}
      </button>
    </div>
  );
}

// Keep ClockButton as alias for backwards compat
const ClockButton = StaffStatusButton;

/** Seconds left to take a guest offered to you ("42 seconds left"), ticking; then "time’s up". */
function OfferLeft({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  return <span className="tabular-nums" role="timer">{s > 0 ? `${s} ${s === 1 ? 'second' : 'seconds'} left` : 'time’s up'}</span>;
}

// ─── WALK-IN QUEUE PANEL ─────────────────────────────────────────────────────
// Shows the full walk-in turn order, highlights the tech's assigned walk-ins,
// and provides Accept / Pass actions. Position = the one line (lib/walkin-line), the same the desk and kiosk show.
// ─── WALK-IN LEADERBOARD ─────────────────────────────────────────────────────
// Two views:
//   ALL TECHS  — every tech on shift, their current status, accepting toggle
//   WALK-IN QUEUE — full guest lineup with positions, est. wait, actions

const CANCEL_REASONS = [
  'Client left', 'Wait too long', 'Changed mind',
  'Wrong service', 'Price concern', 'Other',
];

// ─── WALK-IN STATUS VOCABULARY ────────────────────────────────────────────────
// One list for everyone (lib/walkin-line): in line is waiting, called, here or called with no answer (held); with a
// client is 'servicing', which this screen now writes like the desk does. 'in_service' is still read, so rows stored
// under it never drop out. 6 values here; Firestore allows up to 30 in an `in` filter.
const WALKIN_ACTIVE: string[] = [...WALKIN_OPEN, ...WALKIN_WORKING];

function WalkInLeaderboard({
  allWalkIns, allStaff, allShifts, services,
  tenantId, firestore, currentStaffId, activityLogs, compact, onOpen, turnsOn, givenRows, atWork, tenant, mayEdit, othersTake, mayWords,
}: any) {
  // Turns (lib/turns): while the business has them on, the line goes by the day's turns, as the desk and kiosk do.
  const standing = useTurnStanding(tenantId, turnsOn === true);
  const { toast } = useToast();
  const [view, setView]             = useState<'floor' | 'queue'>('queue');
  const [processing, setProcessing] = useState<string | null>(null);
  const [actionSheet, setActionSheet] = useState<{ walkIn: any; type: 'cancel' | 'noshow' | 'skip' } | null>(null);
  // Calling their guest up from here, as at the desk (board MS-01, lib/send-first): their "Your turn" message opens first
  // to change for this one guest, or goes in the saved wording when the business doesn't open messages first. While it's
  // open, the call waits for it; closed without sending, the saved wording goes about 2 minutes later (sent from here
  // for their own guests, or by the desk or the wall's board, whichever is first: the server sends it once).
  const [sendFor, setSendFor] = useState<string | null>(null); const [callSaid, setCallSaid] = useState('');
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setTick(Date.now()), 30000); return () => window.clearInterval(t); }, []);
  const reachable = (w: any) => !!(w?.phone || w?.email || w?.clientPhone || w?.clientEmail || sameGuestOf(w));
  const callUp = async (w: any) => {
    if (!firestore || !tenantId || !w?.id) return;
    // (Without timing messages in their role, lib/permissions, the saved wording goes as it is: nothing opens to change.)
    const t = new Date().toISOString(); const open = reachable(w) && mayWords !== false && opensFirst(tenant || {}, mayEdit === true);
    setProcessing(`call-${w.id}`); setCallSaid('');
    try {
      await updateDoc(doc(firestore, `tenants/${tenantId}/walkIns`, w.id), { status: 'notified', notifiedAt: t, notifiedTimestamp: t, guestNotifiedAt: null, offerTo: null, offerUntil: null, ...(open ? { guestMessagePending: t } : {}),
        ...(w.waitOutside?.at && !w.waitOutside?.inAt ? { 'waitOutside.inAt': t } : {}), updatedAt: t });   // (waiting outside: called in now, lib/waiting-area)
      if (open) setSendFor(String(w.id));
      else if (reachable(w)) { const d = await postWalkIns({ tenantId, action: 'call_send', walkInId: w.id, saved: true, byHand: true }).catch(() => null);
        setCallSaid(d?.ok ? (d.delivered ? 'They’ve been told it’s their turn.' : 'That didn’t reach them. Let them know in person.') : String(d?.error || 'They’re called up. Their message didn’t go, so let them know in person.')); }
      else setCallSaid('Called up. We have no email or number for them, so let them know in person.');
    } catch { toast({ variant: 'destructive', title: 'Couldn’t call them up', description: 'Check the connection and try again.' }); }
    finally { setProcessing(null); }
  };
  useEffect(() => { if (!sendFor || !firestore || !tenantId) return; const id = sendFor;
    const t = window.setInterval(() => { void updateDoc(doc(firestore, `tenants/${tenantId}/walkIns`, id), { guestMessagePending: new Date().toISOString() }).catch(() => {}); }, 60000);
    return () => window.clearInterval(t); }, [sendFor, firestore, tenantId]);
  const dueSent = useRef<Set<string>>(new Set());
  useEffect(() => { if (!tenantId || !currentStaffId) return;
    for (const w of (allWalkIns || []) as any[]) { const key = `${w?.id}:${w?.guestMessagePending}`;
      if (!w?.id || w.staffId !== currentStaffId || String(w.status || '') !== 'notified' || w.guestNotifiedAt || !w.guestMessagePending || pendingCall(w, tick)
        || tick - Date.parse(String(w.guestMessagePending)) > 60 * 60 * 1000 || sendFor === w.id || dueSent.current.has(key)) continue;
      dueSent.current.add(key); void postWalkIns({ tenantId, action: 'call_send', walkInId: w.id, saved: true }).catch(() => {}); }
  }, [allWalkIns, tick, tenantId, currentStaffId, sendFor]);
  // Turns (lib/turns): with them on, passing on a guest is a skip with a reason, kept in the day's activity.
  const [skipFor, setSkipFor] = useState<any>(null); const [skipOther, setSkipOther] = useState('');
  // Their own turns today (api/turns 'mine'): how many, place in line, asked for by name; nobody else's.
  const [mine, setMine] = useState<any>(null);
  useEffect(() => {
    if (!turnsOn || !tenantId) { setMine(null); return; } let live = true;
    const load = async () => { if (document.visibilityState === 'hidden') return; const r = await turnsPost(tenantId, { action: 'mine' }); if (live) setMine(r?.ok && r.on ? r : null); };
    void load(); const t = window.setInterval(load, 60000); return () => { live = false; window.clearInterval(t); };
  }, [turnsOn, tenantId]);
  const [cancelReason, setCancelReason] = useState('');
  const [customReason, setCustomReason] = useState('');
  const today = bizNow();
  const todayStr = format(today, 'yyyy-MM-dd');

  // ── The line, in the same order the desk, the kiosk and the wall show (lib/walkin-line) ──
  const queue = useMemo(() => lineOrder<any>((allWalkIns || []).filter((w: any) => (WALKIN_OPEN as readonly string[]).includes(String(w.status || '')))), [allWalkIns]);

  // In-service walk-ins — either spelling. See WALKIN_WORKING above.
  const inService = useMemo(() => {
    return (allWalkIns || []).filter((w: any) => isWorkingWalkIn(w.status));
  }, [allWalkIns]);

  // Avg service duration for wait estimate
  const avgSvcMins = useMemo(() => {
    const durations = (allWalkIns || [])
      .filter((w: any) => isWorkingWalkIn(w.status) && w.serviceStartTime)
      .map((w: any) => {
        const svc = w.serviceId
          ? (services || []).find((s: any) => s.id === w.serviceId)
          : (services || []).find((s: any) => (w.serviceIds || []).includes(s.id));
        return svc?.duration || 30;
      });
    return durations.length ? durations.reduce((a: number, b: number) => a + b, 0) / durations.length : 30;
  }, [allWalkIns, services]);

  // Who's next: techs on today taking walk-ins, by the one rule (lib/walkin-line): by turns when they're on, else
  // longest since their last walk-in, then the id. The same order the desk and the kiosk use.
  const turnOrder = useMemo(() => {
    return (allStaff || [])
      // With turns on, only people working now (clocked in or at roll call, not on a break); with them off, whoever's at
      // work today (lib/walkin-line: clocked in when you use the time clock, else today's roster, else everyone). The
      // same people the desk and the kiosk offer.
      .filter((t: any) => t.acceptingWalkIns !== false && (standing ? standing[String(t.id)]?.working === true : (atWork as Set<string> | undefined)?.has(String(t.id)) === true))
      // (givenRows: since yesterday, any status, so a walk-in just finished still counts as their last, as the desk and
      // the kiosk count it.)
      .sort(nextOrder({ ranks: standing, rows: givenRows || allWalkIns || [] }));
  }, [allStaff, allShifts, todayStr, standing, allWalkIns, givenRows, atWork]);

  // ── Actions ──────────────────────────────────────────────────
  const startService = async (walkIn: any) => {
    if (!firestore || !tenantId || !currentStaffId) return;
    setProcessing(walkIn.id);
    try {
      const now = new Date().toISOString();
      const batch = writeBatch(firestore);
      batch.update(doc(firestore, `tenants/${tenantId}/walkIns`, walkIn.id), {
        // staffId was never stamped here. A tech tapping Start on an UNASSIGNED
        // guest put the row in service with no owner, so the in-service card read
        // "Tech" instead of a name, the per-tech badge below (which matches on
        // w.staffId) never lit up, and the lobby board had no provider to show.
        // Whoever pressed the button is the provider — record that.
        staffId: walkIn.staffId || currentStaffId,
        status: WALKIN_STARTED, serviceStartTime: now,
      });
      if (walkInAptId(walkIn) && (await getDoc(doc(firestore, `tenants/${tenantId}/appointments`, walkInAptId(walkIn)))).exists()) {
        // The visit gets the provider too (not just the line's row): the turn sheet, the day's books and the desk read
        // who's with the guest from the visit, and an unassigned walk-in's visit was made with nobody on it.
        const who = walkIn.staffId || currentStaffId;
        batch.update(doc(firestore, `tenants/${tenantId}/appointments`, walkInAptId(walkIn)), {
          status: 'servicing', actualStartTime: now, staffId: who,
          staffName: String((allStaff || []).find((s: any) => s.id === who)?.name || '').slice(0, 80) || null,
        });
      }
      batch.set(doc(firestore, `tenants/${tenantId}/staff`, currentStaffId),
        { status: 'busy', lastWalkInStartedAt: now }, { merge: true });
      await batch.commit();
      toast({ title: 'Service started' });
    } catch { toast({ variant: 'destructive', title: 'Failed.' }); }
    finally { setProcessing(null); }
  };

  const skipWith = async (reason: string) => {
    const walkIn = skipFor; if (!walkIn || !tenantId) return;
    setProcessing(`pass-${walkIn.id}`);
    const r = await turnsPost(tenantId, { action: 'skip', walkInId: walkIn.id, reason });
    setProcessing(null);
    if (!r?.ok) { toast({ variant: 'destructive', title: 'Couldn’t skip', description: r?.error || 'Try again.' }); return; }
    setSkipFor(null); setSkipOther('');
    const to = r.offeredTo ? String((allStaff || []).find((s: any) => s.id === r.offeredTo)?.name || '').split(' ')[0] : '';
    const next = to ? `Offered to ${to} next.` : 'Back in line for the next person.';
    toast({ title: 'Skipped', description: r.counted ? `${next} It counts as ${r.counted === 1 ? 'a turn' : 'half a turn'}.` : `${next} You keep your place.` });
  };
  const passWalkIn = async (walkIn: any) => {
    if (turnsOn) { setSkipFor(walkIn); return; }
    if (!tenantId) return;
    // On the server (lib/walkin-moments-server passWalkIn): back to the front, not offered to you again, and straight to
    // whoever's next and free, who has a minute to take it.
    setProcessing(`pass-${walkIn.id}`);
    const r = await turnsPost(tenantId, { action: 'pass', walkInId: walkIn.id });
    setProcessing(null);
    if (!r?.ok) { toast({ variant: 'destructive', title: 'Couldn’t pass', description: r?.error || 'Try again.' }); return; }
    const to = r.offeredTo ? String((allStaff || []).find((s: any) => s.id === r.offeredTo)?.name || '').split(' ')[0] : '';
    toast({ title: 'Passed', description: to ? `Offered to ${to} next. They have a minute to take it.` : 'Back at the front for whoever’s free next.' });
  };

  const confirmAction = async () => {
    if (!actionSheet || !firestore || !tenantId) return;
    const { walkIn, type } = actionSheet;
    const reason = cancelReason === 'Other' ? customReason.trim() : cancelReason;
    setProcessing(`action-${walkIn.id}`);
    try {
      const now = new Date().toISOString();
      const batch = writeBatch(firestore);
      const newStatus = type === 'noshow' ? 'no_show' : type === 'skip' ? 'waiting' : 'cancelled';
      const update: any = { status: newStatus, updatedAt: now };
      if (type === 'cancel') { update.cancellationReason = reason || 'No reason'; update.cancelledAt = now; }
      if (type === 'skip')   { update.staffId = null; update.assignedStaffId = null; update.notifiedAt = null; }
      batch.update(doc(firestore, `tenants/${tenantId}/walkIns`, walkIn.id), update);
      if (walkInAptId(walkIn) && (type === 'cancel' || type === 'noshow') && (await getDoc(doc(firestore, `tenants/${tenantId}/appointments`, walkInAptId(walkIn)))).exists()) {
        batch.update(doc(firestore, `tenants/${tenantId}/appointments`, walkInAptId(walkIn)), {
          status: type === 'noshow' ? 'no_show' : 'cancelled',
          ...(type === 'cancel' ? { cancellationReason: reason } : {}),
        });
      }
      await batch.commit();
      toast({ title: type === 'noshow' ? 'Marked No Show' : type === 'skip' ? 'Skipped — back to queue' : 'Walk-in Cancelled' });
      setActionSheet(null); setCancelReason(''); setCustomReason('');
    } catch { toast({ variant: 'destructive', title: 'Failed.' }); }
    finally { setProcessing(null); }
  };

  const toggleAccepting = async () => {
    if (!firestore || !tenantId || !currentStaffId) return;
    const me = (allStaff || []).find((s: any) => s.id === currentStaffId);
    const next = me?.acceptingWalkIns === false ? true : false;
    try {
      await writeBatch(firestore)
        .set(doc(firestore, `tenants/${tenantId}/staff`, currentStaffId),
          { acceptingWalkIns: next }, { merge: true })
        .commit();
      toast({ title: next ? 'Now accepting walk-ins ✓' : 'Walk-ins paused' });
    } catch {}
  };

  const me = (allStaff || []).find((s: any) => s.id === currentStaffId);
  const isAccepting = me?.acceptingWalkIns !== false;
  const myQueue = queue.filter((w: any) => w.staffId === currentStaffId);
  const totalActive = queue.length + inService.length;

  // ── Tech status helpers ──────────────────────────────────────
  const getTechStatus = (tech: any) => {
    const st = tech.status || 'off';
    if (st === 'busy')     return { dot: 'bg-blue-500',  label: 'In Service', priority: 0 };
    if (st === 'on_break') return { dot: 'bg-amber-400 animate-pulse', label: 'On Break', priority: 1 };
    if (st === 'available' || st === 'idle') return { dot: 'bg-green-500', label: 'Available', priority: 2 };
    return { dot: 'bg-slate-400', label: 'Not Clocked In', priority: 3 };
  };

  // ALL hooks must be before any early return — Rules of Hooks
  const onShiftToday = useMemo(() => {
    const ids = new Set((allShifts || []).filter((s: any) => s.date === todayStr && s.status !== 'cancelled' && s.status !== 'draft').map((s: any) => s.staffId));
    return (allStaff || []).filter((t: any) => ids.has(t.id)).sort((a: any, b: any) => {
      const as_ = getTechStatus(a).priority;
      const bs_ = getTechStatus(b).priority;
      if (as_ !== bs_) return as_ - bs_;
      // My entry first
      if (a.id === currentStaffId) return -1;
      if (b.id === currentStaffId) return 1;
      return 0;
    });
  }, [allStaff, allShifts, todayStr]);

  // Early return AFTER all hooks
  // Today shows ONE line (who's waiting, where you are in line); the full queue is its own screen.
  if (compact && (queue.length > 0 || inService.length > 0)) {
    const pos = turnOrder.findIndex((t: any) => t.id === currentStaffId);
    const line = myQueue.length ? `${myQueue.length === 1 ? `${String(myQueue[0].clientName || 'Someone').split(' ')[0]} is` : `${myQueue.length} are`} waiting for you`
      : !isAccepting ? 'You’re not taking walk-ins' : pos === 0 ? `You’re next up · ~${Math.round(avgSvcMins / Math.max(1, turnOrder.length))} min` : pos > 0 ? `You’re #${pos + 1} in line` : 'Clock in to join the line';
    return (
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-[18px] border border-[#ececee] bg-white px-4 py-3 text-left">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f1f1f3] text-[15px] font-extrabold">{queue.length}</span>
        <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">Walk-ins · {queue.length} waiting{inService.length ? ` · ${inService.length} in service` : ''}</span><span className="block truncate text-[13px] text-[#6d7075]">{line}</span></span>
        <span className="shrink-0 text-[13px] font-semibold">See queue ›</span>
      </button>);
  }
  // Nobody waiting: one quiet line, so "taking walk-ins" can still be switched on or off.
  if (totalActive === 0 && inService.length === 0 && queue.length === 0) return (
    <div className="flex items-center gap-3 rounded-[18px] border border-[#ececee] bg-white px-4 py-3">
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">Walk-ins</span><span className="block text-[13px] text-[#6d7075]">No one waiting · {isAccepting ? 'you’re taking walk-ins' : 'you’re not taking walk-ins'}</span></span>
      <button type="button" role="switch" aria-checked={isAccepting} aria-label="Taking walk-ins" onClick={toggleAccepting} className="relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors" style={{ background: isAccepting ? '#16171a' : '#d9dadd' }}>
        <span className="absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-all" style={{ left: isAccepting ? 23 : 3 }} />
      </button>
    </div>);

  const myTurns = mine?.row ? (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[18px] border border-[#ececee] px-4 py-3">
      <span className="text-[15px] font-semibold">Your turns today: {Number(mine.row.turns).toLocaleString('en-US', { maximumFractionDigits: 2 })}</span>
      <span className="text-[13px] text-muted-foreground">{mine.statement?.visits || 0} {mine.statement?.visits === 1 ? 'client' : 'clients'}{mine.statement?.asked ? `, ${mine.statement.asked} asked for you by name` : ''}{mine.place ? `, number ${mine.place} in line` : ''}</span>
    </div>) : null;
  return (
    <>
      {myTurns}
      {skipFor && (
        <div className="fixed inset-0 z-[9999] flex items-end justify-center bg-black/50 sm:items-center" onClick={() => setSkipFor(null)}>
          <div role="dialog" aria-label="Can’t take this guest" className="w-full max-w-md rounded-t-[28px] bg-card p-5 sm:rounded-[28px]" onClick={(e) => e.stopPropagation()}>
            <p className="text-[20px] font-semibold tracking-[-0.01em]">Can’t take {String(skipFor.clientName || skipFor.customerName || 'this guest').split(' ')[0]}?</p>
            <p className="mt-1 text-[14px] text-muted-foreground">They go back to the front of the line for whoever’s next. Say why, so the day’s record shows it.</p>
            <div className="mt-4 flex flex-col gap-2">
              {SKIP_REASONS.map((r) => (
                <button key={r} type="button" disabled={!!processing} onClick={() => void skipWith(r)} className="min-h-[48px] rounded-2xl border border-[#ececee] px-4 text-left text-[15px] font-medium disabled:opacity-50">{r}</button>))}
              <div className="flex gap-2">
                <input value={skipOther} onChange={(e) => setSkipOther(e.target.value)} placeholder="Something else" maxLength={120} className="min-h-[48px] min-w-0 flex-1 rounded-2xl border border-[#ececee] bg-transparent px-4 text-[15px] outline-none" />
                <button type="button" disabled={!!processing || skipOther.trim().length < 3} onClick={() => void skipWith(skipOther.trim())} className="min-h-[48px] rounded-2xl bg-[#16171a] px-4 text-[15px] font-semibold text-white disabled:opacity-40">Skip</button>
              </div>
              <button type="button" onClick={() => setSkipFor(null)} className="min-h-[48px] rounded-2xl text-[15px] font-semibold text-muted-foreground">Keep this guest</button>
            </div>
          </div>
        </div>)}
      <AnimatePresence>
        {callSaid && <div role="status" className="fixed bottom-6 left-1/2 z-50 flex min-h-12 -translate-x-1/2 items-center gap-3 rounded-full bg-[#16171a] px-5 text-[14px] text-white">
        {callSaid}<button type="button" onClick={() => setCallSaid('')} className="min-h-11 px-2 font-semibold">Close</button></div>}
      {sendFor && tenantId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label="Their message">
          <div className="max-h-[92vh] w-full max-w-[520px] overflow-y-auto rounded-t-3xl bg-background p-5 text-foreground sm:rounded-3xl">
            <div className="mb-3 flex items-center justify-between"><p className="text-[16px] font-semibold">Their message</p>
              <button type="button" onClick={() => setSendFor(null)} className="min-h-11 px-3 text-[14px] font-semibold text-muted-foreground">Close</button></div>
            <SendFirst tenantId={tenantId} walkInId={sendFor} staffId={currentStaffId || null} onDone={(said) => { setSendFor(null); setCallSaid(said || ''); }} />
          </div>
        </div>
      )}
      {actionSheet && (
          <div className="fixed inset-0 z-[9999] bg-black/60 flex items-end" onClick={() => setActionSheet(null)}>
            <motion.div
              initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 300 }}
              className="w-full max-w-lg mx-auto bg-white rounded-t-[2.5rem] overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex justify-center pt-3 pb-1"><div className="w-10 h-1 rounded-full bg-[#ececee]" /></div>
              <div className="px-5 py-4 space-y-4">
                <p className="font-semibold text-base text-[#16171a]">
                  {actionSheet.type === 'cancel' ? 'Cancel Walk-in' :
                   actionSheet.type === 'noshow' ? 'Mark No Show' : 'Skip Guest'}
                </p>
                <p className="text-[11px] font-bold text-muted-foreground">
                  {actionSheet.walkIn.customerName || actionSheet.walkIn.clientName || 'Guest'}
                  {actionSheet.type === 'skip' && ' will be returned to the back of the queue.'}
                  {actionSheet.type === 'noshow' && ' will be marked as no show.'}
                  {actionSheet.type === 'cancel' && ' — select a reason:'}
                </p>
                {actionSheet.type === 'cancel' && (
                  <div className="grid grid-cols-2 gap-2">
                    {CANCEL_REASONS.map(r => (
                      <button key={r} onClick={() => setCancelReason(r)}
                        className={cn('p-2.5 rounded-2xl border font-semibold text-[12px] transition-all active:scale-95',
                          cancelReason === r ? 'border-destructive bg-destructive/5 text-destructive' : 'border-[#ececee] bg-white text-[#6d7075]')}>
                        {r}
                      </button>
                    ))}
                  </div>
                )}
                {actionSheet.type === 'cancel' && cancelReason === 'Other' && (
                  <input value={customReason} onChange={e => setCustomReason(e.target.value)}
                    placeholder="Describe reason..."
                    className="w-full h-11 rounded-2xl border px-4 font-bold text-sm outline-none focus:border-primary/40" />
                )}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <button onClick={() => { setActionSheet(null); setCancelReason(''); setCustomReason(''); }}
                    className="h-12 rounded-2xl border border-[#ececee] font-semibold text-[12px] text-[#6d7075] active:scale-95">
                    Back
                  </button>
                  <button
                    onClick={confirmAction}
                    disabled={!!processing || (actionSheet.type === 'cancel' && !cancelReason)}
                    className={cn('h-12 rounded-2xl font-semibold text-[12px] text-white active:scale-95 disabled:opacity-50',
                      actionSheet.type === 'noshow' ? 'bg-slate-600' :
                      actionSheet.type === 'skip'   ? 'bg-amber-500' : 'bg-destructive')}>
                    {processing ? <Loader className="w-4 h-4 animate-spin mx-auto" /> :
                      actionSheet.type === 'cancel' ? 'Cancel Walk-in' :
                      actionSheet.type === 'noshow' ? 'Mark No Show' : 'Skip'}
                  </button>
                </div>
              </div>
              <div className="pb-6" />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className="rounded-[22px] border border-[#ececee] bg-white overflow-hidden">

        <div className="px-4 py-3 border-b border-[#ececee] flex items-center justify-between bg-white">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-xl bg-teal-500 flex items-center justify-center shrink-0">
              <Users className="w-3.5 h-3.5 text-white" />
            </div>
            <div>
              <p className="text-[12px] font-semibold text-[#16171a]">Walk-ins</p>
              <p className="text-[11px] font-bold text-muted-foreground opacity-60">
                {queue.length} waiting · {inService.length} in service
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-[#f5f5f7] rounded-xl p-0.5">
              <button onClick={() => setView('queue')}
                className={cn('px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all',
                  view === 'queue' ? 'bg-white text-teal-600 shadow-sm' : 'text-[#6d7075]')}>
                Queue
              </button>
              <button onClick={() => setView('floor')}
                className={cn('px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all',
                  view === 'floor' ? 'bg-white text-primary shadow-sm' : 'text-[#6d7075]')}>
                Floor
              </button>
            </div>
            <button onClick={toggleAccepting}
              className={cn('h-7 px-2.5 rounded-xl font-semibold text-[11px] transition-all active:scale-95 border',
                isAccepting
                  ? 'bg-teal-500/10 border-teal-400/30 text-teal-700'
                  : 'bg-[#f5f5f7] border-[#ececee] text-[#6d7075]')}>
              {isAccepting ? '● Accepting' : '○ Paused'}
            </button>
          </div>
        </div>

        {view === 'queue' && (
          <div>
            {turnOrder.length > 0 && (
              <div className="px-4 py-2 bg-[#f5f5f7] border-b border-[#ececee] flex items-center gap-2 overflow-x-auto scrollbar-hide">
                <p className="text-[11px] font-semibold text-[#6d7075] shrink-0">Turn:</p>
                {turnOrder.map((t: any, i: number) => (
                  <div key={t.id} className={cn('flex items-center gap-1 shrink-0 px-2 py-0.5 rounded-lg',
                    t.id === currentStaffId ? 'bg-teal-100 text-teal-700' : 'bg-white border border-[#ececee] text-[#6d7075]')}>
                    <span className="text-[11px] font-semibold">
                      {i === 0 ? '★ ' : ''}{t.name?.split(' ')[0]}
                      {t.id === currentStaffId ? ' (You)' : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {queue.length === 0 && inService.length === 0 ? (
              <div className="py-10 text-center opacity-30">
                <Users className="w-8 h-8 mx-auto mb-2" />
                <p className="text-[12px] font-semibold">Queue clear</p>
              </div>
            ) : (
              <div className="divide-y divide-[#ececee]">
                {queue.map((w: any, idx: number) => {
                  const isMe       = w.staffId === currentStaffId;
                  const isArrived  = w.status === 'arrived';
                  const isNotified = w.status === 'notified';
                  const isHeld     = w.status === 'held';
                  // From their link (lib/walkin-line): stepped out (nobody starts with them until they're back), or their answer to being called.
                  const away       = awayOf(w, Date.now());
                  const answer     = isNotified || isHeld ? callReplyOf(w) : null;
                  // Offered on after someone couldn't take them (lib/walkin-line offerOf): a minute to take it.
                  const offer      = offerOf(w, Date.now());
                  const assignedT  = w.staffId ? (allStaff || []).find((s: any) => s.id === w.staffId) : null;
                  const svcName    = w.serviceId
                    ? (services || []).find((s: any) => s.id === w.serviceId)?.name
                    : (services || []).find((s: any) => (w.serviceIds || []).includes(s.id))?.name;
                  const waitMins   = differenceInMinutes(new Date(), safeDate(w.checkInTime));
                  const estWait    = Math.round(idx * avgSvcMins);
                  const groupSize  = w.groupSize || 1;

                  return (
                    <div key={w.id}
                      className={cn('px-4 py-3 transition-all',
                        isMe && isArrived ? 'bg-green-50 border-l-4 border-green-500' :
                        isMe ? 'bg-teal-50 border-l-4 border-teal-500' : 'bg-white')}>
                      <div className="flex items-start gap-3">
                        <div className={cn('w-8 h-8 rounded-xl flex items-center justify-center shrink-0 font-semibold text-sm mt-0.5',
                          isMe && isArrived ? 'bg-green-500 text-white' :
                          isMe ? 'bg-teal-500 text-white' : 'bg-[#f5f5f7] text-[#6d7075]')}>
                          {idx + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className={cn('font-semibold text-[11px] truncate',
                              isMe ? 'text-teal-800' : 'text-[#16171a]')}>
                              {w.customerName || w.clientName || 'Guest'}
                            </p>
                            {groupSize > 1 && (
                              <span className="text-[11px] font-semibold bg-[#f5f5f7] text-[#16171a] rounded px-1.5 py-0.5 shrink-0">
                                Group · {groupSize}
                              </span>
                            )}
                            {isMe && (
                              <span className="text-[11px] font-semibold bg-teal-500 text-white rounded px-1.5 py-0.5 shrink-0">YOU</span>
                            )}
                            {isArrived && (
                              <span className="text-[11px] font-semibold bg-green-500 text-white rounded px-1.5 py-0.5 shrink-0 animate-pulse">
                                HERE
                              </span>
                            )}
                            {isHeld && (
                              <span className="text-[11px] font-semibold rounded px-1.5 py-0.5 shrink-0" style={{ background: 'var(--surface-soft)', color: 'var(--warn-ink)' }}>
                                Called, no answer
                              </span>
                            )}
                            {away && (
                              <span className="text-[11px] font-semibold rounded px-1.5 py-0.5 shrink-0" style={{ background: 'var(--surface-soft)', color: 'var(--warn-ink)' }}>
                                {away.over ? `Stepped out, due back ${format(new Date(away.until), 'h:mm')}` : `Stepped out until ${format(new Date(away.until), 'h:mm')}`}
                              </span>
                            )}
                            {offer && (
                              <span className="text-[11px] font-semibold rounded px-1.5 py-0.5 shrink-0" style={{ background: 'var(--surface-soft)', color: 'var(--warn-ink)' }}>
                                {isMe ? (offer.live ? <>Offered to you, <OfferLeft until={offer.until} /></> : 'Offered to you') : `Offered to ${assignedT?.name?.split(' ')[0] || 'someone'}`}
                              </span>
                            )}
                            {answer && (
                              <span className="text-[11px] font-semibold rounded px-1.5 py-0.5 shrink-0" style={{ background: 'var(--surface-soft)', color: answer.kind === 'on_my_way' ? 'var(--ok-ink)' : 'var(--warn-ink)' }}>
                                {answer.kind === 'on_my_way' ? 'On their way' : `Needs ${NEED_MINUTE_MIN} minutes, until ${format(new Date(answer.until), 'h:mm')}`}
                              </span>
                            )}
                            {isNotified && !isArrived && (
                              <span className="text-[11px] font-semibold bg-blue-500 text-white rounded px-1.5 py-0.5 shrink-0">
                                Notified
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {svcName && <p className="text-[11px] font-bold text-muted-foreground opacity-70 truncate">{svcName}</p>}
                            <p className="text-[11px] font-bold text-muted-foreground opacity-50">
                              {waitMins < 60 ? `${waitMins}m wait` : `${Math.floor(waitMins/60)}h ${waitMins%60}m`}
                            </p>
                            {idx > 0 && (
                              <p className="text-[11px] font-bold text-muted-foreground opacity-40">~{estWait}m est.</p>
                            )}
                            {assignedT && !isMe && (
                              <p className="text-[11px] font-bold text-[#6d7075]">→ {assignedT.name?.split(' ')[0]}</p>
                            )}
                            {!w.staffId && (
                              <p className="text-[11px] font-bold text-amber-600">Unassigned</p>
                            )}
                          </div>
                        </div>
                        {isMe && (
                          <div className="flex flex-col gap-1 shrink-0">
                            {!isArrived && !isNotified && !isHeld && !away && (
                              <button onClick={() => callUp(w)} disabled={!!processing} aria-label={`Call ${String(w.customerName || w.clientName || 'them').split(' ')[0]} up`}
                                className="min-h-11 px-3 rounded-xl border border-[#ececee] bg-white text-[#16171a] font-semibold text-[13px] active:scale-95 disabled:opacity-50">
                                {processing === `call-${w.id}` ? 'Calling' : 'Call up'}
                              </button>
                            )}
                            {isArrived ? (
                              <button onClick={() => startService(w)} disabled={!!processing}
                                className="h-9 px-3 rounded-xl bg-green-500 text-white font-semibold text-[11px] flex items-center gap-1 active:scale-95 disabled:opacity-50 shadow-sm">
                                {processing === w.id ? <Loader className="w-3 h-3 animate-spin" /> : <><Play className="w-2.5 h-2.5" />Start</>}
                              </button>
                            ) : (
                              <button onClick={() => startService(w)} disabled={!!processing || !!away} title={away ? 'They stepped out. They keep their place until they’re back.' : undefined}
                                className="h-9 px-3 rounded-xl bg-teal-500 text-white font-semibold text-[11px] flex items-center gap-1 active:scale-95 disabled:opacity-50 shadow-sm shadow-teal-500/20">
                                {processing === w.id ? <Loader className="w-3 h-3 animate-spin" /> : <><Play className="w-2.5 h-2.5" />Accept</>}
                              </button>
                            )}
                            {othersTake !== false && <button onClick={() => passWalkIn(w)} disabled={!!processing}
                              className="h-7 px-3 rounded-xl border border-[#ececee] text-[#6d7075] font-semibold text-[11px] active:scale-95 disabled:opacity-50">
                              {turnsOn ? 'Can’t take' : 'Pass'}
                            </button>}
                            <button onClick={() => setActionSheet({ walkIn: w, type: 'cancel' })}
                              className="h-7 px-2 rounded-xl text-destructive/60 font-semibold text-[6px] active:scale-95">
                              Cancel
                            </button>
                          </div>
                        )}
                        {!isMe && w.staffId && (
                          <div className="flex flex-col gap-1 shrink-0">
                            <button onClick={() => setActionSheet({ walkIn: w, type: 'noshow' })}
                              className="h-7 px-2 rounded-xl border border-[#ececee] text-[#6d7075] font-semibold text-[6px] active:scale-95">
                              No Show
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {inService.length > 0 && (
                  <>
                    <div className="px-4 py-2 bg-[#f5f5f7] border-t border-[#ececee]">
                      <p className="text-[11px] font-semibold text-[#6d7075]">In Service Now</p>
                    </div>
                    {inService.map((w: any) => {
                      const tech    = w.staffId ? (allStaff || []).find((s: any) => s.id === w.staffId) : null;
                      const svcName = (services || []).find((s: any) => s.id === w.serviceId || (w.serviceIds || []).includes(s.id))?.name;
                      const elapsed = w.serviceStartTime ? differenceInMinutes(new Date(), safeDate(w.serviceStartTime)) : 0;
                      const isMe    = w.staffId === currentStaffId;
                      return (
                        <div key={w.id} className={cn('px-4 py-2.5 flex items-center gap-3',
                          isMe ? 'bg-primary/5' : 'bg-white')}>
                          <div className="w-2 h-2 rounded-full bg-primary animate-pulse shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-[12px] text-[#16171a] truncate">
                              {tech?.name?.split(' ')[0] || 'Tech'}{isMe ? ' (You)' : ''}
                              {svcName ? ` · ${svcName}` : ''}
                            </p>
                            <p className="text-[11px] font-bold text-muted-foreground opacity-60">
                              {w.customerName || w.clientName || 'Guest'} · {elapsed}m in
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {view === 'floor' && (
          <div className="divide-y divide-[#ececee]">
            {onShiftToday.length === 0 ? (
              <div className="py-10 text-center opacity-30">
                <Users className="w-8 h-8 mx-auto mb-2" />
                <p className="text-[12px] font-semibold">No techs on shift</p>
              </div>
            ) : onShiftToday.map((tech: any) => {
              const isMe   = tech.id === currentStaffId;
              const ts     = getTechStatus(tech);
              const myWalkIn = (allWalkIns || []).find((w: any) =>
                w.staffId === tech.id &&
                (['notified', 'arrived'].includes(w.status) || isWorkingWalkIn(w.status))
              );
              const myApt = null; // Could wire in current appointment later
              const accepting = tech.acceptingWalkIns !== false;
              const turnPos = turnOrder.findIndex((t: any) => t.id === tech.id);

              return (
                <div key={tech.id}
                  className={cn('px-4 py-3 transition-all',
                    isMe ? 'bg-primary/[0.02] border-l-4 border-primary/30' : 'bg-white')}>
                  <div className="flex items-center gap-3">
                    <Avatar className={cn('rounded-xl border shrink-0', isMe ? 'h-10 w-10 border-primary/30' : 'h-8 w-8 border-[#ececee]')}>
                      <AvatarImage src={tech.avatarUrl} className="object-cover" />
                      <AvatarFallback className={cn('font-semibold', isMe ? 'text-sm bg-primary/10 text-primary' : 'text-xs bg-[#f5f5f7] text-[#6d7075]')}>
                        {(tech.name || 'T')[0]}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className={cn('font-semibold text-[11px]', isMe ? 'text-primary' : 'text-[#16171a]')}>
                          {tech.name?.split(' ')[0]}{isMe ? ' (You)' : ''}
                        </p>
                        {turnPos === 0 && accepting && (
                          <span className="text-[11px] font-semibold bg-teal-500 text-white rounded px-1.5 py-0.5">Up Next</span>
                        )}
                        {turnPos > 0 && accepting && (
                          <span className="text-[11px] font-semibold bg-[#f5f5f7] text-[#6d7075] rounded px-1.5 py-0.5">#{turnPos + 1} in rotation</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                        <div className={cn('w-1.5 h-1.5 rounded-full shrink-0', ts.dot)} />
                        <p className="text-[11px] font-bold text-muted-foreground opacity-70">{ts.label}</p>
                        {myWalkIn && (
                          <p className="text-[11px] font-bold text-teal-600">
                            {isWorkingWalkIn(myWalkIn.status) ? '● Walk-in in service' :
                             myWalkIn.status === 'arrived' ? '★ Client arrived' : '→ Walk-in assigned'}
                          </p>
                        )}
                        {!accepting && (
                          <span className="text-[11px] font-semibold bg-amber-100 text-amber-700 rounded px-1.5 py-0.5">Not accepting</span>
                        )}
                      </div>
                    </div>
                    {isMe && (
                      <button onClick={toggleAccepting}
                        className={cn('h-7 px-2.5 rounded-xl font-semibold text-[11px] transition-all active:scale-95 border shrink-0',
                          isAccepting
                            ? 'bg-teal-500/10 border-teal-400/30 text-teal-700'
                            : 'bg-[#f5f5f7] border-[#ececee] text-[#6d7075]')}>
                        {isAccepting ? '● On' : '○ Off'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

// ─── NEXT APPOINTMENT BANNER ──────────────────────────────────────────────────
function NextBanner({ appointments, services, askWho = 'the front desk' }: any) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);

  const next = useMemo(() => {
    if (!appointments) return null;
    // Show the soonest upcoming or very recently started (within 10 min) appointment
    return appointments.filter((a: any) =>
      !['cancelled', 'completed', 'no_show'].includes(a.status) &&
      isSameDay(biz(safeDate(a.startTime)), biz(now)) &&
      safeDate(a.startTime) > addMinutes(now, -10)
    ).sort((a: any, b: any) => safeDate(a.startTime).getTime() - safeDate(b.startTime).getTime())[0] || null;
  }, [appointments, now]);

  if (!next) return null;

  const start        = safeDate(next.startTime);
  const minsUntil    = differenceInMinutes(start, now);
  const svc          = (services || []).find((s: any) => s.id === next.serviceId);
  const checkIn      = next.checkInStatus;
  const lateBy       = next.lateTimeMinutes || 0;
  const isCancelled  = next.status === 'cancelled';
  const isRunningLate = checkIn === 'running_late';
  const isOnMyWay    = checkIn === 'on_my_way';
  const isArrived    = checkIn === 'arrived';

  // Estimated arrival when running late
  const estimatedArrival = isRunningLate && lateBy > 0
    ? addMinutes(start, lateBy)
    : null;

  // Late fee applies if tenant has a cancellation window and they're past it
  const lateFeeApplies = isRunningLate && lateBy >= 15;

  // Colour theme based on situation
  const theme = isCancelled       ? 'bg-destructive/5 border-destructive/30 text-destructive' :
                isRunningLate     ? 'bg-amber-50 border-amber-300 text-amber-800' :
                isArrived         ? 'bg-green-50 border-green-300 text-green-800' :
                isOnMyWay         ? 'bg-blue-50 border-blue-200 text-blue-700' :
                minsUntil <= 10   ? 'bg-primary/10 border-primary/30 text-primary' :
                                    'bg-[#f5f5f7] border-[#ececee] text-[#16171a]';

  const iconTheme = isCancelled   ? 'bg-destructive text-white' :
                    isRunningLate ? 'bg-amber-500 text-white' :
                    isArrived     ? 'bg-green-500 text-white' :
                    isOnMyWay     ? 'bg-blue-500 text-white' :
                                    'bg-primary text-white';

  return (
    <div className={cn('rounded-2xl border p-3 space-y-2 transition-all', theme)}>
      <div className="flex items-center gap-3">
        <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center shrink-0', iconTheme)}>
          {isCancelled   ? <XCircle className="w-5 h-5" /> :
           isRunningLate ? <AlertTriangle className="w-5 h-5" /> :
           isArrived     ? <CheckCircle2 className="w-5 h-5" /> :
           isOnMyWay     ? <Car className="w-5 h-5" /> :
                           <Timer className="w-5 h-5" />}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[12px] font-semibold opacity-60">
            {isCancelled   ? 'Appointment Cancelled' :
             isRunningLate ? 'Client Running Late' :
             isArrived     ? 'Client Arrived' :
             isOnMyWay     ? 'Client En Route' :
             minsUntil <= 0 ? 'Starting Now' : 'Next Up'}
          </p>
          <p className="font-semibold text-sm truncate">
            {svc?.name || 'Service'} · {next.clientName?.split(' ')[0] || 'Guest'}
          </p>
        </div>
        <div className="text-right shrink-0">
          {!isCancelled && (
            <>
              <p className="font-semibold text-lg leading-none">
                {minsUntil <= 0 ? 'Now' : minsUntil < 60 ? `${minsUntil}m` : `${Math.floor(minsUntil/60)}h ${minsUntil%60}m`}
              </p>
              <p className="text-[11px] font-semibold opacity-60">{format(biz(start), 'h:mm a')}</p>
            </>
          )}
        </div>
      </div>

      {isRunningLate && (
        <div className="space-y-1.5 pl-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[12px] font-semibold bg-amber-100 text-amber-700 rounded-lg px-2 py-0.5">
              +{lateBy}m late
            </span>
            {estimatedArrival && (
              <span className="text-[12px] font-semibold opacity-70">
                Est. arrival {format(biz(estimatedArrival), 'h:mm a')}
              </span>
            )}
          </div>
          {lateFeeApplies && (
            <div className="flex items-center gap-1.5 text-amber-700">
              <DollarSign className="w-3 h-3 shrink-0" />
              <p className="text-[12px] font-semibold">A late fee may apply. Please tell {askWho}.</p>
            </div>
          )}
        </div>
      )}

      {isOnMyWay && !isRunningLate && (
        <p className="text-[12px] font-bold opacity-70 pl-1">
          Client is heading in · {format(biz(start), 'h:mm a')} appointment
        </p>
      )}

      {isCancelled && (
        <div className="pl-1 space-y-1">
          <p className="text-[12px] font-semibold text-destructive">
            {next.cancellationReason
              ? `Reason: ${next.cancellationReason}`
              : 'No reason provided'}
          </p>
          {next.cancelledAt && (
            <p className="text-[11px] font-bold opacity-60">
              Cancelled at {format(biz(safeDate(next.cancelledAt)), 'h:mm a')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// Shift requests go through the server (lib/shift-requests) — the portal's sign-in can't write the schedule directly.
async function shiftRequestPost(body: any): Promise<{ ok: boolean; message?: string; error?: string }> {
  const { getAuth } = await import('firebase/auth');
  const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
  return fetch('/api/shifts/request', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) })
    .then((x) => x.json()).catch(() => ({ ok: false, error: 'No connection — try again.' }));
}

// ─── SWAP CARDS ───────────────────────────────────────────────────────────────
function SwapConsentCard({ req, staffMember, tenantId, firestore, allStaff, allShifts }: any) {
  const [processing, setProcessing] = useState(false);
  const { toast } = useToast();
  const requester  = (allStaff  || []).find((s: any) => s.id === req.staffId);
  const myShift    = (allShifts || []).find((s: any) => s.id === req.swapShiftId);
  const theirShift = (allShifts || []).find((s: any) => s.id === req.myShiftId);

  const respond = async (agree: boolean) => {
    setProcessing(true);
    try {
      const r = await shiftRequestPost({ tenantId, action: 'consent', requestId: req.id, agree });
      if (r.ok) toast({ title: r.message || (agree ? 'Swap agreed' : 'Swap declined') }); else toast({ variant: 'destructive', title: 'Not sent', description: r.error });
    } finally { setProcessing(false); }
  };

  return (
    <div className="rounded-[22px] border border-[#d9d9de] bg-[#f5f5f7] overflow-hidden">
      <div className="px-4 py-3 bg-[#f5f5f7] border-b border-[#d9d9de] flex items-center gap-2">
        <Repeat className="w-4 h-4 text-[#16171a] shrink-0" />
        <p className="font-semibold text-[12px] text-[#16171a]">Swap Request from {requester?.name}</p>
      </div>
      <div className="p-4 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {[{ label: 'Their shift → you', sh: theirShift, col: 'text-primary' }, { label: 'Your shift → them', sh: myShift, col: 'text-[#16171a]' }].map(({ label, sh, col }) => (
            <div key={label} className="p-3 rounded-xl bg-white border border-[#d9d9de]">
              <p className="text-[11px] font-semibold text-muted-foreground opacity-60 mb-0.5">{label}</p>
              {sh ? <><p className={cn('font-semibold text-[11px]', col)}>{fmt12(sh.startTime)} – {fmt12(sh.endTime)}</p><p className="text-[11px] font-bold opacity-60">{sh.date}</p></> : <p className="text-[12px] opacity-40">Not found</p>}
            </div>
          ))}
        </div>
        {req.reason && <p className="text-[12px] font-bold text-[#16171a]">{req.reason}</p>}
        <div className="grid grid-cols-2 gap-3">
          <button onClick={() => respond(false)} disabled={processing} className="h-12 rounded-2xl border border-destructive/20 bg-white text-destructive font-semibold text-[12px] active:scale-95 disabled:opacity-50 flex flex-col items-center justify-center gap-0.5"><XCircle className="w-4 h-4" />Decline</button>
          <button onClick={() => respond(true)}  disabled={processing} className="h-12 rounded-2xl bg-green-600 text-white font-semibold text-[12px] active:scale-95 disabled:opacity-50 shadow-lg flex flex-col items-center justify-center gap-0.5"><CheckCircle2 className="w-4 h-4" />Agree</button>
        </div>
      </div>
    </div>
  );
}

function SwapApproveCard({ req, staffMember, tenantId, firestore, allStaff, allShifts }: any) {
  const [processing, setProcessing] = useState(false);
  const [note, setNote] = useState('');
  const { toast } = useToast();
  if (!['owner', 'admin', 'manager'].includes(String(staffMember.role))) return null;
  const requester    = (allStaff  || []).find((s: any) => s.id === req.staffId);
  const consentGiver = (allStaff  || []).find((s: any) => s.id === req.swapWithStaffId);
  const shift1       = (allShifts || []).find((s: any) => s.id === req.myShiftId);
  const shift2       = (allShifts || []).find((s: any) => s.id === req.swapShiftId);

  const decide = async (approve: boolean) => {
    setProcessing(true);
    try {
      const r = await shiftRequestPost({ tenantId, action: 'decide', requestId: req.id, approve, note });
      if (r.ok) toast({ title: r.message || (approve ? 'Approved' : 'Not approved') }); else toast({ variant: 'destructive', title: 'Not saved', description: r.error });
    } finally { setProcessing(false); }
  };

  return (
    <div className="rounded-[22px] border border-blue-200 bg-blue-50 overflow-hidden">
      <div className="px-4 py-3 bg-blue-100/60 border-b border-blue-200 flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
        <p className="font-semibold text-[12px] text-blue-700">Swap Awaiting Approval</p>
      </div>
      <div className="p-4 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {[{ label: `${requester?.name?.split(' ')[0]}'s shift`, sh: shift1 }, { label: `${consentGiver?.name?.split(' ')[0]}'s shift`, sh: shift2 }].map(({ label, sh }) => (
            <div key={label} className="p-3 rounded-xl bg-white border border-blue-100">
              <p className="text-[11px] font-semibold opacity-60 mb-0.5">{label}</p>
              {sh ? <><p className="font-semibold text-[11px] text-primary">{fmt12(sh.startTime)} – {fmt12(sh.endTime)}</p><p className="text-[11px] font-bold opacity-60">{sh.date}</p></> : <p className="text-[12px] opacity-40">N/A</p>}
            </div>
          ))}
        </div>
        <Textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Manager note (optional)" className="rounded-2xl border bg-white min-h-[60px] text-sm" />
        <div className="grid grid-cols-2 gap-3">
          <button onClick={() => decide(false)} disabled={processing} className="h-12 rounded-2xl border border-destructive/20 bg-white text-destructive font-semibold text-[12px] active:scale-95 disabled:opacity-50 flex flex-col items-center justify-center gap-0.5"><XCircle className="w-4 h-4" />Deny</button>
          <button onClick={() => decide(true)}  disabled={processing} className="h-12 rounded-2xl bg-blue-600 text-white font-semibold text-[12px] active:scale-95 disabled:opacity-50 shadow-lg flex flex-col items-center justify-center gap-0.5"><CheckCircle2 className="w-4 h-4" />Approve</button>
        </div>
      </div>
    </div>
  );
}

// ─── MAIN DASHBOARD ───────────────────────────────────────────────────────────

// ─── STAFF MESSAGES TAB — v33 ────────────────────────────────────────────────
// Messaging living NATIVELY inside the portal, so staff never leave this
// shell into the admin app to read or reply — the navigation jump out to
// /messages was both jarring and the root of the identity-attribution
// bugs. Everything here keys off staffMember.id (the PIN-verified
// identity), never the shared Firebase login.
function StaffMessagesTab({ staffMember, tenantId, firestore }: any) {
  // v44 — audience scoping. Renters: no client threads (their clients are
  // their business, studio escalations are ours), DMs only with
  // owner/admin (decision: renters message management, not each other or
  // staff), and Building Announcements instead of Team Announcements.
  const isRenter = isRenterSignIn(staffMember);
  const { toast } = useToast();
  const { user: authUser } = useUser();
  const isOwnerOrAdmin = (staffMember.role === 'owner' || staffMember.role === 'admin' || staffMember.role === 'manager');
  // v42 — the portal reads the same single source of truth. Tenant doc
  // fetched once; helper decides (owner-configured, PIN role respected).
  const [tenantDocData, setTenantDocData] = useState<any>(null);
  useEffect(() => {
    if (!firestore || !tenantId) return;
    // (A renter gets the server's renter view: lib/portal-business-client.)
    loadBusinessForMe(firestore, tenantId).then(setTenantDocData);
  }, [firestore, tenantId]);
  const showFinancials = canSeeFinancials(tenantDocData, staffMember.role);
  const [section, setSection] = useState<'clients'|'team'>('team'); // renters never leave 'team'
  const [openId, setOpenId] = useState<string|null>(null); // staffThread id
  const [openClientId, setOpenClientId] = useState<string|null>(null); // smsThread id
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const recRef = useRef<MediaRecorder|null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const imgRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [clPickerOpen, setClPickerOpen] = useState(false);
  const [clSearch, setClSearch] = useState('');
  const [shareClients, setShareClients] = useState<any[]|null>(null);
  const [gifOpen, setGifOpen] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [reactionForId, setReactionForId] = useState<string|null>(null);
  const lastTypingWriteRef = useRef(0);
  const [nowTick, setNowTick] = useState(Date.now());
  const audioCtxRef = useRef<AudioContext|null>(null);
  const rafRef = useRef<number>(0);
  const recTimerRef = useRef<ReturnType<typeof setInterval>|null>(null);
  const recCancelledRef = useRef(false);
  const recExtRef = useRef('webm');

  // The team reads the staff list directly. Renters can't (those records hold the team's contact details), so their
  // names, photos and announcements audience come from the server (/api/portal/chat-people).
  const allStaffQ = useMemoFirebase(() => (!firestore||!tenantId||isRenter) ? null : collection(firestore, `tenants/${tenantId}/staff`), [firestore, tenantId, isRenter]);
  const { data: teamStaff } = useCollection(allStaffQ);
  const [chatPeople, setChatPeople] = useState<any[] | null>(null);
  const portalFetch = async (url: string, init?: RequestInit) => {
    const { getAuth } = await import('firebase/auth'); const tk = await getAuth().currentUser?.getIdToken().catch(() => '');
    return fetch(url, { ...(init || {}), headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) } }).then((r) => r.json()).catch(() => ({ ok: false }));
  };
  useEffect(() => {
    if (!isRenter || !tenantId) return; let stop = false;
    portalFetch(`/api/portal/chat-people?tenantId=${encodeURIComponent(tenantId)}`).then((d: any) => { if (!stop && d?.ok) setChatPeople(d.people || []); });
    return () => { stop = true; };
  }, [isRenter, tenantId]); // eslint-disable-line react-hooks/exhaustive-deps
  const allStaff: any[] | null = isRenter ? chatPeople : (teamStaff as any[] | null);

  const threadsQ = useMemoFirebase(() => (!firestore||!tenantId) ? null : query(collection(firestore, `tenants/${tenantId}/staffThreads`), where('participantIds','array-contains', staffMember.id)), [firestore, tenantId, staffMember.id]);
  const { data: rawThreads } = useCollection(threadsQ);
  const threads = useMemo(() => (rawThreads||[]).slice().sort((a:any,b:any)=>(b.lastMessageAt||b.createdAt||'').localeCompare(a.lastMessageAt||a.createdAt||'')), [rawThreads]);

  const clientThreadsQ = useMemoFirebase(() => {
    if (!firestore||!tenantId) return null;
    return isOwnerOrAdmin
      ? collection(firestore, `tenants/${tenantId}/smsThreads`)
      : query(collection(firestore, `tenants/${tenantId}/smsThreads`), where('assignedStaffId','==', staffMember.id));
  }, [firestore, tenantId, isOwnerOrAdmin, staffMember.id]);
  const { data: rawClientThreads } = useCollection(clientThreadsQ);
  const clientThreads = useMemo(() => (rawClientThreads||[]).slice().sort((a:any,b:any)=>(b.lastMessageAt||'').localeCompare(a.lastMessageAt||'')), [rawClientThreads]);

  const activeThreadId = section==='team' ? openId : openClientId;
  const msgsQ = useMemoFirebase(() => {
    if (!firestore||!tenantId||!activeThreadId) return null;
    const base = section==='team' ? `tenants/${tenantId}/staffThreads/${activeThreadId}/messages` : `tenants/${tenantId}/smsThreads/${activeThreadId}/messages`;
    return query(collection(firestore, base), orderBy('sentAt','asc'));
  }, [firestore, tenantId, activeThreadId, section]);
  const { data: msgs } = useCollection(msgsQ);

  const openThread = threads.find((t:any)=>t.id===openId);
  const openClientThread = clientThreads.find((t:any)=>t.id===openClientId);

  // v39 — compact guest context for the portal: next appointment + visit
  // count, matched by phone (appointments carry clientPhone, not
  // clientId). Loads once per opened client thread.
  const [guestCtx, setGuestCtx] = useState<any>(null);
  // One channel: an open Making it right case with this client is handled through the case, so it's all on the record.
  const [openCase, setOpenCase] = useState<any>(null);
  useEffect(() => {
    const phone = String(openClientThread?.clientPhone || ''); const name = String(openClientThread?.clientName || '').trim().toLowerCase();
    if (!firestore || !tenantId || !openClientId || (!phone && !name)) { setOpenCase(null); return; }
    let off = false;
    (async () => { try {
      const ids = phone ? (await getDocs(query(collection(firestore, `tenants/${tenantId}/clients`), where('phone', '==', phone)))).docs.map((d) => d.id) : [];
      const cs = (await getDocs(query(collection(firestore, `tenants/${tenantId}/cases`), where('visit.providerId', '==', staffMember.id)))).docs.map((d) => d.data() as any)
        .filter((c: any) => !c.locked && ((c.clientId && ids.includes(c.clientId)) || (name && String(c.clientName || '').trim().toLowerCase() === name)));
      if (!off) setOpenCase(cs[0] || null);
    } catch { if (!off) setOpenCase(null); } })();
    return () => { off = true; };
  }, [firestore, tenantId, openClientId, staffMember.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const phone = openClientThread?.clientPhone;
    if (!firestore || !tenantId || !openClientId || !phone) { setGuestCtx(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const [aptSnap, svcSnap, clSnap] = await Promise.all([
          getDocs(query(collection(firestore, `tenants/${tenantId}/appointments`), where('clientPhone','==', phone))),
          getDocs(collection(firestore, `tenants/${tenantId}/services`)),
          getDocs(query(collection(firestore, `tenants/${tenantId}/clients`), where('phone','==', phone))),
        ]);
        if (cancelled) return;
        const svcName = new Map(svcSnap.docs.map(d => [d.id, (d.data() as any).name]));
        const allApts = aptSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter((a:any) => a.startTime);
        const apts = allApts.filter((a:any) => a.status !== 'cancelled');
        const now = Date.now();
        const upcoming = apts.filter((a:any) => new Date(a.startTime).getTime() >= now).sort((a:any,b:any)=>a.startTime.localeCompare(b.startTime));
        const past = apts.filter((a:any) => new Date(a.startTime).getTime() < now);
        const cd: any = clSnap.docs[0]?.data() || {};
        setGuestCtx({
          next: upcoming[0] || null,
          nextService: upcoming[0] ? (svcName.get(upcoming[0].serviceId) || 'Appointment') : null,
          visitCount: past.length,
          cancels: Number(cd.cancellationCount ?? (allApts.length - apts.length)) || 0,
          noShows: Number(cd.noShowCount ?? 0) || 0,
          banned: cd.status === 'banned',
          membership: cd.subscription?.status || (cd.activeMembershipId ? 'active' : null),
          hasCareNotes: !!(cd.medicalNotes || cd.allergyNotes || cd.sensoryNeeds),
          owes: Number(cd.outstandingBalance) || 0,
          packageSessions: (cd.activePackages || []).reduce((sum: number, pk: any) => sum + (Number(pk.sessionsRemaining) || 0), 0),
        });
      } catch { if (!cancelled) setGuestCtx(null); }
    })();
    return () => { cancelled = true; };
  }, [openClientId, openClientThread?.clientPhone, firestore, tenantId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior:'smooth' }); }, [msgs?.length]);

  // Mark read on open — thread-level readBy (badges) + per-message (receipts)
  useEffect(() => {
    if (!firestore||!tenantId||!openId||!openThread) return;
    const patch: any = {};
    if (!(openThread.readBy||[]).includes(staffMember.id)) patch.readBy = arrayUnion(staffMember.id);
    if (openThread.type==='team' && !(openThread.participantIds||[]).includes(staffMember.id)) patch.participantIds = arrayUnion(staffMember.id);
    if (Object.keys(patch).length) updateDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, openId), patch).catch(()=>{});
  }, [openId, openThread?.lastMessageAt]);
  useEffect(() => {
    if (!firestore||!tenantId||!openId||section!=='team'||!msgs) return;
    (msgs||[]).forEach((m:any) => {
      if (m.senderId!==staffMember.id && !(m.readBy||[]).includes(staffMember.id)) {
        updateDoc(doc(firestore, `tenants/${tenantId}/staffThreads/${openId}/messages`, m.id), { readBy: [...(m.readBy||[]), staffMember.id] }).catch(()=>{});
      }
    });
  }, [msgs, openId]);

  const bumpThread = async (threadId: string, preview: string) => {
    const now = new Date().toISOString();
    await setDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, threadId),
      { lastMessageAt: now, lastMessagePreview: preview, lastMessageBy: staffMember.id, readBy: [staffMember.id] }, { merge: true });
    return now;
  };

  const notifyRecipients = async (threadId: string, preview: string) => {
    const t = threads.find((x:any)=>x.id===threadId);
    const audiencePool = t?.type==='team'
      ? (allStaff||[]).filter((s:any) => threadId==='building_broadcast'
          ? (s.isRenter || s.role === 'renter' || s.role==='owner' || s.role==='admin')
          : !(s.isRenter || s.role === 'renter')).map((s:any)=>s.id)
      : (t?.participantIds||[]);
    const recipients = audiencePool.filter((id:string)=>id!==staffMember.id);
    for (const rid of recipients) {
      const r = (allStaff||[]).find((s:any)=>s.id===rid);
      const mode = r?.notificationAvailability?.mode || 'business_hours_only';
      const isAway = mode==='away' && (!r?.notificationAvailability?.awayUntil || new Date(r.notificationAvailability.awayUntil) > new Date());
      if (isAway) continue;
      const nRef = doc(collection(firestore, `tenants/${tenantId}/notifications`));
      const wasMentioned = preview.toLowerCase().includes('@' + (r?.name || ' ').split(' ')[0].toLowerCase());
      await setDoc(nRef, { id: nRef.id, userId: rid, type:'staff_message', message: `${staffMember.name||'A teammate'}${wasMentioned ? ' mentioned you' : ''}: "${preview.slice(0,100)}"`, link: `/messages/team/${threadId}`, createdAt: new Date().toISOString(), read: false }).catch(()=>{});
    }
  };

  const sendTeamText = async (clientRefArg?: any) => {
    const clientRef = clientRefArg && clientRefArg.clientId ? clientRefArg : null;
    if ((!text.trim() && !clientRef)||!openId||sending) return;
    setSending(true);
    try {
      const preview = clientRef ? `👤 ${clientRef.name}` : text.trim();
      const now = new Date().toISOString();
      const mRef = doc(collection(firestore, `tenants/${tenantId}/staffThreads/${openId}/messages`));
      await setDoc(mRef, { id: mRef.id, senderId: staffMember.id, body: text.trim(), sentAt: now, readBy: [staffMember.id], ...(clientRef ? { clientRef } : {}) });
      await bumpThread(openId, preview.slice(0,140));
      notifyRecipients(openId, preview);
      setText('');
    } catch { toast({ variant:'destructive', title:'Could not send' }); }
    finally { setSending(false); }
  };

  // Shout-outs: a thank-you to a teammate, in the conversation and on their phone.
  const [shoutOpen, setShoutOpen] = useState(false);
  const sendShoutout = async (to: any) => {
    if (!openId || sending || !to) return; setSending(true);
    try {
      const now = new Date().toISOString(); const first = String(to.name || 'a teammate').split(' ')[0];
      const mRef = doc(collection(firestore, `tenants/${tenantId}/staffThreads/${openId}/messages`));
      await setDoc(mRef, { id: mRef.id, senderId: staffMember.id, kind: 'shoutout', toStaffId: to.id, toName: to.name || '', body: text.trim(), sentAt: now, readBy: [staffMember.id] });
      await bumpThread(openId, `Shout-out to ${first}${text.trim() ? `: ${text.trim()}` : ''}`.slice(0, 140));
      const nRef = doc(collection(firestore, `tenants/${tenantId}/notifications`));
      await setDoc(nRef, { id: nRef.id, userId: to.id, type: 'shoutout', message: `${staffMember.name || 'A teammate'} gave you a shout-out${text.trim() ? `: "${text.trim().slice(0, 100)}"` : '!'}`, link: '/staff-portal?tab=messages', createdAt: now, read: false });
      setText(''); setShoutOpen(false);
    } catch { toast({ variant: 'destructive', title: 'Could not send' }); }
    finally { setSending(false); }
  };
  // Pinned announcements: "Got it" so the sender can see who has read it.
  const ackPinned = async (threadId: string) => {
    try { await updateDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, threadId), { 'pinnedMessage.ackBy': arrayUnion(staffMember.id) } as any); } catch { /* shown as unread */ }
  };

  const openClPicker = async () => {
    if (clPickerOpen) { setClPickerOpen(false); return; }
    setClPickerOpen(true);
    if (!shareClients && firestore && tenantId) {
      try {
        const snap = await getDocs(collection(firestore, `tenants/${tenantId}/clients`));
        setShareClients(snap.docs.map((d:any) => ({ id: d.id, ...(d.data() as any) })));
      } catch { setShareClients([]); }
    }
  };

  const shareClientCard = async (cl: any) => {
    setClPickerOpen(false); setClSearch('');
    // Financials deliberately excluded — thread content bypasses role gates.
    await sendTeamText({
      clientId: cl.id, name: cl.name || 'Client', phone: cl.phone || '',
      avatarUrl: cl.avatarUrl || null,
      member: cl.subscription?.status === 'past_due' ? 'past_due' : (cl.subscription?.status === 'active' || cl.activeMembershipId) ? 'active' : null,
      careFlag: !!(cl.medicalNotes || cl.allergyNotes || cl.sensoryNeeds),
      lastVisit: cl.lastAppointment || null,
    });
  };

  const uploadAndSend = async (blob: Blob, fileName: string, kind: 'image'|'audio'|'file') => {
    if (!openId||uploading) return;
    setUploading(true);
    try {
      const sRef = storageRef(getStorage(), `tenants/${tenantId}/staffThreads/${openId}/${Date.now()}_${fileName}`);
      // v36 — explicit contentType; typeless audio blobs serve as
      // octet-stream and refuse to play back.
      await uploadBytes(sRef, blob, { contentType: blob.type || (kind === 'audio' ? 'audio/mp4' : 'application/octet-stream') });
      const url = await getDownloadURL(sRef);
      const now = new Date().toISOString();
      const mRef = doc(collection(firestore, `tenants/${tenantId}/staffThreads/${openId}/messages`));
      await setDoc(mRef, { id: mRef.id, senderId: staffMember.id, body:'', sentAt: now, readBy:[staffMember.id],
        ...(kind==='image' ? { imageUrl:url } : kind==='audio' ? { audioUrl:url } : { fileUrl:url, fileName }) });
      const preview = kind==='image' ? '📷 Photo' : kind==='audio' ? '🎤 Voice note' : `📎 ${fileName}`;
      await bumpThread(openId, preview);
      notifyRecipients(openId, preview);
    } catch { toast({ variant:'destructive', title:'Upload failed', description:'Check Storage rules allow uploads.' }); }
    finally { setUploading(false); }
  };

  useEffect(() => {
    const iv = setInterval(() => setNowTick(Date.now()), 2000);
    return () => clearInterval(iv);
  }, []);

  const recordTyping = () => {
    if (!openId || section !== 'team') return;
    const now = Date.now();
    if (now - lastTypingWriteRef.current < 2500) return;
    lastTypingWriteRef.current = now;
    updateDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, openId), {
      [`typingBy.${staffMember.id}`]: new Date().toISOString(),
    }).catch(() => {});
  };

  const typers = useMemo(() => {
    const map: any = (openThread as any)?.typingBy || {};
    return Object.entries(map)
      .filter(([id, ts]: any) => id !== staffMember.id && ts && (nowTick - new Date(ts).getTime()) < 6000)
      .map(([id]) => (allStaff || []).find((s: any) => s.id === id)?.name?.split(' ')[0])
      .filter(Boolean);
  }, [openThread, nowTick, allStaff]);

  const pickAudioMime = (): { mime: string; ext: string } => {
    const candidates: [string,string][] = [['audio/webm;codecs=opus','webm'],['audio/webm','webm'],['audio/mp4','m4a'],['audio/ogg;codecs=opus','ogg']];
    for (const [m,e] of candidates) { try { if ((window as any).MediaRecorder?.isTypeSupported?.(m)) return { mime:m, ext:e }; } catch {} }
    return { mime:'', ext:'webm' };
  };

  const stopRecCleanup = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    audioCtxRef.current?.close().catch(()=>{});
    audioCtxRef.current = null;
    setMicLevel(0); setRecSeconds(0); setRecording(false);
  };

  const cancelRec = () => { recCancelledRef.current = true; recRef.current?.stop(); };

  const toggleRec = async () => {
    if (recording) { recCancelledRef.current = false; recRef.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
      const { mime, ext } = pickAudioMime();
      recExtRef.current = ext;
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recCancelledRef.current = false;
      rec.ondataavailable = (e) => { if (e.data.size>0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach(t=>t.stop());
        stopRecCleanup();
        if (recCancelledRef.current) return;
        const b = new Blob(chunksRef.current, { type: rec.mimeType || mime || 'audio/mp4' });
        if (b.size < 1000) { toast({ variant:'destructive', title:'Nothing recorded', description:'Check the level bars move while you speak.' }); return; }
        uploadAndSend(b, `voice_note.${recExtRef.current}`, 'audio');
      };
      recRef.current = rec; rec.start(); setRecording(true);
      setRecSeconds(0);
      recTimerRef.current = setInterval(() => setRecSeconds(s=>s+1), 1000);
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i=0;i<data.length;i++){ const v=(data[i]-128)/128; sum += v*v; }
        setMicLevel(Math.sqrt(sum/data.length));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch { toast({ variant:'destructive', title:'Microphone unavailable' }); }
  };

  const REACTIONS = ['👍','❤️','😂','🎉','🙏','🔥'];
  // Translation (lib/chat-languages): each person picks the language they read in; others' messages show translated,
  // with the original a tap away. Worked out once per message and language on the server, then kept.
  const [myLang, setMyLang] = useState<string | null>((staffMember as any)?.chatLanguage || null);
  const [showOrig, setShowOrig] = useState<Record<string, boolean>>({});
  const [trBusy, setTrBusy] = useState<string | null>(null);
  const [langPick, setLangPick] = useState<any>(null);
  const triedTr = useRef<Set<string>>(new Set());
  const translateMsg = async (m: any, lang: string | null = myLang, quiet = false) => {
    if (!lang) { setLangPick(m); return; } if (!openId) return; setTrBusy(m.id);
    const d: any = await portalFetch('/api/portal/chat-tools', { method: 'POST', body: JSON.stringify({ tenantId, action: 'translate', threadId: openId, messageId: m.id, to: lang }) });
    setTrBusy(null); if (!d?.ok) { if (!quiet) toast({ variant: 'destructive', title: d?.error || 'Could not translate' }); } else setShowOrig((x) => ({ ...x, [m.id]: false }));
  };
  const chooseLang = async (code: string | null, m?: any) => {
    setMyLang(code); setLangPick(null); triedTr.current = new Set();
    await portalFetch('/api/portal/chat-tools', { method: 'POST', body: JSON.stringify({ tenantId, action: 'language', to: code }) });
    if (m?.id && code) translateMsg(m, code);
  };
  useEffect(() => {
    if (!myLang || !openId || section !== 'team' || !msgs) return;
    const todo = (msgs || []).slice(-20).filter((m: any) => m.senderId !== staffMember.id && m.body && !m.deleted && !m.translations?.[myLang] && !triedTr.current.has(`${m.id}:${myLang}`));
    (async () => { for (const m of todo) { triedTr.current.add(`${m.id}:${myLang}`); await translateMsg(m, myLang, true); } })();
  }, [msgs, myLang, openId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Copy a colleague in: a copy of one message goes to someone who isn't in this conversation, in your direct thread.
  const [ccFor, setCcFor] = useState<any>(null);
  const ccSend = async (m: any, p: any) => {
    setCcFor(null); setReactionForId(null);
    const d: any = await portalFetch('/api/portal/chat-tools', { method: 'POST', body: JSON.stringify({ tenantId, action: 'cc', threadId: openId, messageId: m.id, staffId: p.id }) });
    if (d?.ok) toast({ title: `Copied ${String(p.name || 'them').split(' ')[0]} in` }); else toast({ variant: 'destructive', title: d?.error || 'Could not copy them in' });
  };
  const staffFirstNames = useMemo(() => new Set((allStaff||[]).map((s:any)=>(s.name||'').split(' ')[0].toLowerCase()).filter(Boolean)), [allStaff]);
  const renderBody = (body: string) => {
    const parts = body.split(/(@[A-Za-z]+)/g);
    return parts.map((p, i) => p.startsWith('@') && staffFirstNames.has(p.slice(1).toLowerCase())
      ? <span key={i} className="font-semibold underline decoration-2 underline-offset-2">{p}</span> : p);
  };
  const toggleReaction = async (m: any, emoji: string) => {
    if (!firestore || !tenantId || !openId) return;
    const current: Record<string,string[]> = m.reactions || {};
    const list: string[] = current[emoji] || [];
    const has = list.includes(staffMember.id);
    const next: Record<string,string[]> = { ...current, [emoji]: has ? list.filter((id)=>id!==staffMember.id) : [...list, staffMember.id] };
    if (next[emoji].length===0) delete next[emoji];
    await updateDoc(doc(firestore, `tenants/${tenantId}/staffThreads/${openId}/messages`, m.id), { reactions: next }).catch(()=>{});
    setReactionForId(null);
  };

  const sendGif = async (gifUrl: string) => {
    setGifOpen(false);
    if (!openId) return;
    const now = new Date().toISOString();
    const mRef = doc(collection(firestore, `tenants/${tenantId}/staffThreads/${openId}/messages`));
    await setDoc(mRef, { id: mRef.id, senderId: staffMember.id, body:'', imageUrl: gifUrl, sentAt: now, readBy: [staffMember.id] });
    await bumpThread(openId, '🎬 GIF');
    notifyRecipients(openId, '🎬 GIF');
  };

  const sendClientReply = async () => {
    if (!text.trim()||!openClientId||sending) return;
    setSending(true);
    try {
      const idToken = await (authUser as any)?.getIdToken?.();
      const res = await fetch('/api/sms/reply', { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${idToken}` },
        body: JSON.stringify({ tenantId, threadId: openClientId, message: text.trim(), senderStaffId: staffMember.id }) });
      const d = await res.json().catch(()=>({ok:false}));
      if (d.ok) setText(''); else toast({ variant:'destructive', title:'Could not send', description: d.error||'Try again.' });
    } catch { toast({ variant:'destructive', title:'Could not send' }); }
    finally { setSending(false); }
  };

  const startConversation = async () => {
    if (selectedIds.length===0) return;
    const now = new Date().toISOString();
    let tid: string;
    if (selectedIds.length===1) {
      tid = `dm_${[staffMember.id, selectedIds[0]].sort().join('_')}`;
      await setDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, tid), { id: tid, tenantId, type:'dm', participantIds:[staffMember.id, selectedIds[0]], createdAt: now, lastMessageAt: now, readBy:[staffMember.id] }, { merge:true });
    } else {
      tid = `group_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
      await setDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, tid), { id: tid, tenantId, type:'group', groupName: groupName.trim()||null, participantIds:[staffMember.id, ...selectedIds], createdAt: now, lastMessageAt: now, readBy:[staffMember.id] }, { merge:true });
    }
    setPickerOpen(false); setSelectedIds([]); setGroupName(''); setOpenId(tid);
  };

  const openTeamBroadcast = async () => {
    if (isRenter) {   // the server opens Building Announcements with every renter and the managers in it
      const d: any = await portalFetch('/api/portal/chat-people', { method: 'POST', body: JSON.stringify({ tenantId, action: 'announcements' }) });
      if (d?.ok) setOpenId(d.id); else toast({ variant: 'destructive', title: 'Couldn’t open announcements', description: d?.error || 'Please try again.' });
      return;
    }
    const bid = 'team_broadcast';
    const members = (allStaff||[])
      .filter((s:any) => isRenter
        ? (s.isRenter || s.role === 'renter' || (s.role === 'owner' || s.role === 'admin' || s.role === 'manager'))
        : !(s.isRenter || s.role === 'renter'))
      .map((s:any)=>s.id);
    await setDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, bid),
      { id: bid, tenantId, type:'team', audience: isRenter ? 'renters' : 'staff', participantIds: members }, { merge:true });
    setOpenId(bid);
  };

  const threadName = (t: any) => {
    if (t.type==='team') return t.id==='building_broadcast' ? 'Building Announcements' : 'Team Announcements';
    if (t.type==='group') return t.groupName || t.participantIds.filter((id:string)=>id!==staffMember.id).map((id:string)=>(allStaff||[]).find((s:any)=>s.id===id)?.name?.split(' ')[0]).filter(Boolean).join(', ');
    const other = (allStaff||[]).find((s:any)=>s.id===t.participantIds.find((id:string)=>id!==staffMember.id));
    return other?.name || 'Unknown';
  };
  const unread = (t:any) => !!t.lastMessageBy && t.lastMessageBy!==staffMember.id && !(t.readBy||[]).includes(staffMember.id);

  // ── Thread view (team or client) ──────────────────────────────────────
  if (activeThreadId) {
    const isClient = section==='clients';
    const title = isClient ? (openClientThread?.clientName || openClientThread?.clientPhone || 'Client') : (openThread ? threadName(openThread) : '');
    return (
      <div className="flex flex-col h-[calc(100dvh-190px)]">
        <div className="flex items-center gap-3 px-1 pb-3">
          <button onClick={() => { setOpenId(null); setOpenClientId(null); setText(''); }} className="p-2 rounded-xl border bg-white"><ArrowLeft className="w-4 h-4"/></button>
          <p className="font-semibold text-sm truncate">{title}</p>
        </div>
        {isClient && guestCtx && (guestCtx.next || guestCtx.visitCount > 0) && (
          <div className="rounded-xl bg-[#16171a] px-3.5 py-2.5 mb-2 flex items-center gap-2.5 animate-in fade-in slide-in-from-top-1 duration-300">
            <CalendarDays className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            <p className="text-[12px] font-semibold tracking-wide text-white flex-1 min-w-0 truncate">
              {guestCtx.next
                ? `${format(biz(parseISO(guestCtx.next.startTime)), 'EEE MMM d · h:mm a')} — ${guestCtx.nextService}`
                : 'No upcoming appointment'}
            </p>
            {guestCtx.visitCount > 0 && (
              <span className="text-[12px] font-bold text-white/50 shrink-0">{guestCtx.visitCount} visits</span>
            )}
          </div>
        )}
        {isClient && openCase && (
          <div className="mb-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-[12.5px] text-amber-900">
            <p className="font-bold">There’s an open case with this client ({openCase.number}).</p>
            <p>The desk is handling it — please don’t discuss the complaint here. Add anything you know as your side, so it’s all on the record.</p>
            <p className="mt-1 font-bold">Me → Client cases</p>
          </div>
        )}
        {isClient && guestCtx && (guestCtx.banned || guestCtx.membership || guestCtx.cancels > 0 || guestCtx.noShows > 0 || guestCtx.hasCareNotes) && (
          <div className="flex flex-wrap gap-1.5 mb-2 px-0.5">
            {guestCtx.banned && <span className="text-[11px] font-semibold bg-red-100 text-red-700 border border-red-300 rounded-full px-2 py-0.5">⛔ Banned</span>}
            {showFinancials && guestCtx.owes > 0 && <span className="text-[11px] font-semibold bg-red-100 text-red-700 border border-red-300 rounded-full px-2 py-0.5">Owes ${guestCtx.owes.toFixed(2)}</span>}
            {guestCtx.packageSessions > 0 && <span className="text-[11px] font-semibold bg-[#f5f5f7] text-[#16171a] border border-[#d9d9de] rounded-full px-2 py-0.5">{guestCtx.packageSessions} pkg sessions</span>}
            {guestCtx.membership === 'active' && <span className="text-[11px] font-semibold bg-emerald-100 text-emerald-700 border border-emerald-300 rounded-full px-2 py-0.5">Member</span>}
            {guestCtx.membership === 'past_due' && <span className="text-[11px] font-semibold bg-red-100 text-red-700 border border-red-300 rounded-full px-2 py-0.5">Past due</span>}
            {(guestCtx.cancels > 0 || guestCtx.noShows > 0) && <span className="text-[11px] font-semibold bg-amber-100 text-amber-700 border border-amber-300 rounded-full px-2 py-0.5">{guestCtx.cancels} cancels · {guestCtx.noShows} no-shows</span>}
            {guestCtx.hasCareNotes && <span className="text-[11px] font-semibold bg-sky-100 text-sky-700 border border-sky-300 rounded-full px-2 py-0.5">Care notes</span>}
          </div>
        )}
        {!isClient && (openThread as any)?.pinnedMessage && (() => { const pm = (openThread as any).pinnedMessage; const acks: string[] = pm.ackBy || []; const others = (openThread.participantIds || []).length - 1; const got = acks.includes(staffMember.id);
          return (
          <div className="mx-1 mb-2 flex items-center gap-3 rounded-[18px] border px-3.5 py-3" style={{ borderColor: '#d7e6e4', background: '#f2f8f7' }}>
            <div className="flex-1 min-w-0">
              <p className="text-[12px] font-bold" style={{ color: '#2e6b66' }}>Pinned by {pm.senderName}</p>
              <p className="text-[14px] font-semibold text-[#16171a] line-clamp-2">{pm.preview}</p>
              <p className="text-[12px] text-[#6d7075]">Seen by {acks.length} of {Math.max(others, acks.length)}</p>
            </div>
            {!got ? <button type="button" onClick={() => ackPinned(openThread.id)} className="h-9 shrink-0 rounded-full bg-[#16171a] px-4 text-[13px] font-bold text-white">Got it</button>
              : <span className="shrink-0 text-[12px] font-semibold text-[#6d7075]">You’ve seen it</span>}
          </div>); })()}
        <div className="flex-1 overflow-y-auto space-y-2 px-1">
          {(msgs||[]).map((m:any) => {
            const mine = isClient ? m.direction==='outbound' : m.senderId===staffMember.id;
            const sender = !isClient ? (allStaff||[]).find((s:any)=>s.id===m.senderId) : null;
            return (
              <div key={m.id} className={cn('flex animate-in fade-in slide-in-from-bottom-1 duration-200', mine ? 'justify-end' : 'justify-start')}>
                <div className="max-w-[80%]">
                  {!mine && sender && <p className="text-[12px] font-semibold text-[#6d7075] mb-0.5 ml-1">{sender.name}</p>}
                  <div onClick={() => { if (!isClient) setReactionForId(reactionForId === m.id ? null : m.id); }} className={cn('px-3.5 py-2 text-sm font-medium', mine ? 'bg-[#16171a] text-white rounded-2xl rounded-br-md' : 'bg-white text-[#16171a] border border-[#ececee] rounded-2xl rounded-bl-md')}>
                    {m.kind === 'shoutout' && !m.deleted && <p className="mb-1 flex items-center gap-1.5 text-[13px] font-bold"><Star className="h-4 w-4" />Shout-out to {String(m.toName || 'a teammate').split(' ')[0]}</p>}
                    {m.deleted ? <p className="italic opacity-50 text-xs">Message deleted</p> : (<>
                      {m.imageUrl && <a href={m.imageUrl} target="_blank" rel="noreferrer"><img src={m.imageUrl} alt="" className="rounded-xl max-h-56 mb-1 border"/></a>}
                      {m.audioUrl && <audio controls src={m.audioUrl} className="max-w-full h-10 my-0.5"/>}
                      {m.fileUrl && <a href={m.fileUrl} target="_blank" rel="noreferrer" className={cn('flex items-center gap-2 rounded-xl border px-3 py-2 my-0.5 text-xs font-bold', mine ? 'border-white/30 text-white' : 'border-[#ececee] text-[#16171a]')}><FileText className="w-4 h-4 shrink-0"/><span className="truncate">{m.fileName||'Attachment'}</span></a>}
                      {m.clientRef && (
                        <div className={cn('rounded-2xl border px-3 py-2.5 my-0.5 active:scale-[0.98] transition-transform', mine ? 'border-white/30 bg-white/10' : 'border-[#d9d9de] bg-gradient-to-br from-[#f5f5f7] to-white')}>
                          <div className="flex items-center gap-2.5">
                            <div className={cn('w-9 h-9 rounded-xl overflow-hidden border flex items-center justify-center shrink-0 font-semibold text-xs', mine ? 'border-white/40 bg-white/20 text-white' : 'border-[#d9d9de] bg-[#16171a] text-white')}>
                              {m.clientRef.avatarUrl ? <img src={m.clientRef.avatarUrl} alt="" className="w-full h-full object-cover" /> : (m.clientRef.name || '?').charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className={cn('text-xs font-semibold truncate', mine ? 'text-white' : 'text-[#16171a]')}>{m.clientRef.name}</p>
                              {m.clientRef.phone && <a href={`tel:${m.clientRef.phone}`} className={cn('text-[12px] font-bold underline', mine ? 'text-white/80' : 'text-[#16171a]')}>{m.clientRef.phone}</a>}
                            </div>
                            {m.clientRef.phone && (
                              <a href={`tel:${m.clientRef.phone}`} className={cn('h-8 w-8 rounded-lg border flex items-center justify-center shrink-0', mine ? 'border-white/30 text-white' : 'border-emerald-300 bg-emerald-50 text-emerald-600')}>
                                <Phone className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                          {(m.clientRef.member || m.clientRef.careFlag || m.clientRef.lastVisit) && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {m.clientRef.member === 'active' && <span className={cn('text-[11px] font-semibold rounded-full px-1.5 py-0.5 border', mine ? 'bg-emerald-400/20 text-emerald-200 border-emerald-300/30' : 'bg-emerald-100 text-emerald-700 border-emerald-300')}>Member</span>}
                              {m.clientRef.member === 'past_due' && <span className={cn('text-[11px] font-semibold rounded-full px-1.5 py-0.5 border', mine ? 'bg-red-400/20 text-red-200 border-red-300/30' : 'bg-red-100 text-red-700 border-red-300')}>Past due</span>}
                              {m.clientRef.careFlag && <span className={cn('text-[11px] font-semibold rounded-full px-1.5 py-0.5 border', mine ? 'bg-sky-400/20 text-sky-200 border-sky-300/30' : 'bg-sky-100 text-sky-700 border-sky-300')}>Care notes</span>}
                              {m.clientRef.lastVisit && <span className={cn('text-[11px] font-semibold rounded-full px-1.5 py-0.5 border', mine ? 'bg-white/10 text-white/60 border-white/20' : 'bg-[#f5f5f7] text-[#6d7075] border-[#ececee]')}>Last {format(parseISO(m.clientRef.lastVisit), 'MMM d')}</span>}
                            </div>
                          )}
                        </div>
                      )}
                      {m.kind === 'cc' && m.quote && (
                        <div className={cn('my-0.5 rounded-xl border-l-4 px-3 py-2', mine ? 'border-white/50 bg-white/10' : 'border-[#ececee] bg-[#f5f5f7]')}>
                          <p className="text-[11px] font-semibold opacity-80">{m.quote.from} · {m.quote.where}</p>
                          {m.quote.imageUrl && <img src={m.quote.imageUrl} alt="" className="mt-1 max-h-40 rounded-lg" />}
                          {m.quote.body && <p className="mt-0.5 whitespace-pre-wrap text-[13px]">{m.quote.body}</p>}
                          {m.quote.fileUrl && <a href={m.quote.fileUrl} target="_blank" rel="noreferrer" className="mt-1 block text-[12px] font-semibold underline">{m.quote.fileName || 'Open the file'}</a>}
                        </div>
                      )}
                      {m.body && (() => { const tr = !mine && myLang ? m.translations?.[myLang] : null; const differs = !!tr && tr !== m.body; const useTr = differs && !showOrig[m.id];
                        return (<><p>{renderBody(useTr ? tr : m.body)}</p>
                          {differs && <button type="button" onClick={(e) => { e.stopPropagation(); setShowOrig((x) => ({ ...x, [m.id]: !x[m.id] })); }} className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold underline underline-offset-2 opacity-70"><Languages className="h-3 w-3" />{useTr ? 'Translated · see original' : 'See translation'}</button>}
                          {trBusy === m.id && <p className="mt-0.5 text-[11px] opacity-60">Translating…</p>}</>); })()}
                    </>)}
                    <p className={cn('text-[12px] font-bold mt-1', mine ? 'opacity-70' : 'opacity-50')}>{m.sentAt ? format(biz(parseISO(m.sentAt)), 'h:mm a') : ''}</p>
                  </div>
                  {!isClient && reactionForId === m.id && (
                    <div className={cn('flex gap-1 mt-1 bg-white border rounded-full px-2 py-1 w-fit shadow-sm', mine ? 'ml-auto' : '')}>
                      {REACTIONS.map(e => (
                        <button key={e} onClick={() => toggleReaction(m, e)} className="text-base active:scale-125 transition-transform">{e}</button>
                      ))}
                    </div>
                  )}
                  {!isClient && reactionForId === m.id && !m.deleted && (
                    <div className={cn('mt-1 flex w-fit gap-1.5', mine ? 'ml-auto' : '')}>
                      {!mine && m.body && <button type="button" onClick={() => { setReactionForId(null); translateMsg(m); }} className="flex h-8 items-center gap-1.5 rounded-full border bg-white px-3 text-[12px] font-semibold"><Languages className="h-3.5 w-3.5" />{myLang ? 'Translate' : 'Translate…'}</button>}
                      <button type="button" onClick={() => setCcFor(m)} className="flex h-8 items-center gap-1.5 rounded-full border bg-white px-3 text-[12px] font-semibold"><Forward className="h-3.5 w-3.5" />Copy someone in</button>
                    </div>
                  )}
                  {Array.isArray(m.ccTo) && m.ccTo.length > 0 && <p className={cn('mt-0.5 text-[10.5px] text-[#6d7075]', mine ? 'text-right' : '')}>Copied in: {m.ccTo.join(', ')}</p>}
                  {m.reactions && Object.keys(m.reactions).length > 0 && (
                    <div className={cn('flex flex-wrap gap-1 mt-1', mine ? 'justify-end' : 'justify-start')}>
                      {Object.entries(m.reactions as Record<string,string[]>).map(([emoji, ids]) => (
                        <button key={emoji} onClick={() => !isClient && toggleReaction(m, emoji)} className={cn('h-6 px-1.5 rounded-full border text-[11px] font-bold flex items-center gap-1 bg-white', (ids as string[]).includes(staffMember.id) ? 'border-[#d9d9de] bg-[#f5f5f7]' : 'border-[#ececee]')}>
                          <span>{emoji}</span><span className="text-[12px] text-[#6d7075]">{(ids as string[]).length}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {!isClient && typers.length > 0 && (
            <div className="flex items-center gap-2">
              <div className="bg-white border border-[#ececee] rounded-2xl rounded-bl-md px-3.5 py-2 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce" style={{ animationDelay: '0ms' }}/>
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce" style={{ animationDelay: '150ms' }}/>
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce" style={{ animationDelay: '300ms' }}/>
              </div>
              <p className="text-[12px] font-semibold text-[#6d7075]">{typers.join(' & ')} {typers.length===1?'is':'are'} typing</p>
            </div>
          )}
          <div ref={endRef}/>
        </div>
        {clPickerOpen && !isClient && (
          <div className="rounded-xl border bg-white p-3 space-y-2 mt-2 mx-1">
            <div className="flex items-center justify-between">
              <p className="text-[12px] font-semibold text-muted-foreground">Share a client</p>
              <button onClick={()=>setClPickerOpen(false)} className="text-[12px] font-semibold text-muted-foreground">Close</button>
            </div>
            <input value={clSearch} onChange={e=>setClSearch(e.target.value)} placeholder="Search clients..." className="w-full h-9 rounded-lg border px-3 text-xs font-bold"/>
            <div className="max-h-40 overflow-y-auto space-y-1">
              {shareClients===null && <p className="text-center py-3 text-[12px] font-semibold text-[#6d7075]">Loading...</p>}
              {(shareClients||[]).filter((cl:any)=>(cl.name||'').toLowerCase().includes(clSearch.toLowerCase())).slice(0,25).map((cl:any) => (
                <button key={cl.id} onClick={()=>shareClientCard(cl)} className="w-full flex items-center gap-2.5 p-2 rounded-lg hover:bg-[#f5f5f7] text-left">
                  <div className="w-7 h-7 rounded-lg bg-[#f5f5f7] text-[#16171a] font-semibold text-[12px] flex items-center justify-center shrink-0">{(cl.name||'?').charAt(0)}</div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{cl.name||'Unnamed'}</p>
                    <p className="text-[12px] font-bold text-[#6d7075]">{cl.phone||''}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
        {gifOpen && !isClient && (
          <GifPicker className="mt-2 mx-1" onSelect={sendGif} onClose={()=>setGifOpen(false)} />
        )}
        {recording && (
          <div className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 mt-2 mx-1">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"/>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500"/>
            </span>
            <p className="text-[12px] font-semibold text-red-700 w-9 shrink-0">{Math.floor(recSeconds/60)}:{String(recSeconds%60).padStart(2,'0')}</p>
            <div className="flex items-end gap-0.5 h-6 flex-1">
              {Array.from({length:18}).map((_,i)=>(
                <span key={i} className="flex-1 rounded-sm bg-red-400 transition-all duration-75" style={{ height: `${Math.max(10, Math.min(100, micLevel*320*(0.5+(((i*37)%17)/17)*0.5)))}%`, opacity: micLevel>0.015?1:0.25 }}/>
              ))}
            </div>
            <button onClick={cancelRec} className="text-[12px] font-semibold text-[#6d7075] px-1 shrink-0">Cancel</button>
          </div>
        )}
        {!isClient && langPick && (
          <div className="mx-1 mt-2 rounded-[18px] border border-[#ececee] bg-white p-3">
            <p className="mb-2 text-[13px] font-semibold">Which language do you read team chat in?</p>
            <div className="flex flex-wrap gap-2">{CHAT_LANGUAGES.map((l) => <button key={l.code} type="button" onClick={() => chooseLang(l.code, langPick)} className="h-9 rounded-full border border-[#e6e6e8] px-3 text-[13px] font-semibold">{l.name}</button>)}</div>
            <p className="mt-2 text-[12px] text-[#6d7075]">Messages from others will show in this language, with the original a tap away.</p>
            <button type="button" onClick={() => setLangPick(null)} className="mt-1 text-[12px] font-semibold underline">Not now</button>
          </div>
        )}
        {!isClient && ccFor && (
          <div className="mx-1 mt-2 rounded-[18px] border border-[#ececee] bg-white p-3">
            <p className="mb-2 text-[13px] font-semibold">Copy who in on this message?</p>
            <div className="flex flex-wrap gap-2">{(allStaff || []).filter((p: any) => p.id !== staffMember.id && !(openThread?.participantIds || []).includes(p.id) && p.archived !== true).map((p: any) => <button key={p.id} type="button" onClick={() => ccSend(ccFor, p)} className="h-9 rounded-full border border-[#e6e6e8] px-3 text-[13px] font-semibold">{String(p.name || 'Teammate')}</button>)}</div>
            <p className="mt-2 text-[12px] text-[#6d7075]">They get a copy in your direct conversation with them. Everyone here can see they were copied in.</p>
            <button type="button" onClick={() => setCcFor(null)} className="mt-1 text-[12px] font-semibold underline">Cancel</button>
          </div>
        )}
        {myLang && !isClient && <div className="mx-1 mt-2 flex items-center gap-2 text-[11.5px] text-[#6d7075]"><Languages className="h-3.5 w-3.5" />Reading in {CHAT_LANGUAGES.find((l) => l.code === myLang)?.name}<button type="button" onClick={() => setLangPick({})} className="font-semibold underline">Change</button><button type="button" onClick={() => chooseLang(null)} className="font-semibold underline">Turn off</button></div>}
        {!isClient && shoutOpen && (
          <div className="mx-1 mt-2 rounded-[18px] border border-[#ececee] bg-white p-3">
            <p className="mb-2 text-[13px] font-semibold">Who’s the shout-out for? {text.trim() ? '' : 'Type why first, if you like.'}</p>
            <div className="flex flex-wrap gap-2">
              {(openThread?.participantIds || []).filter((id: string) => id !== staffMember.id).map((id: string) => { const p = (allStaff || []).find((x: any) => x.id === id); if (!p) return null;
                return <button key={id} type="button" disabled={sending} onClick={() => sendShoutout(p)} className="h-9 rounded-full border border-[#e6e6e8] px-3 text-[13px] font-semibold">{String(p.name || '').split(' ')[0]}</button>; })}
            </div>
          </div>
        )}
        <div className="flex items-center gap-1.5 pt-3 px-1">
          {!isClient && (<>
            <input ref={imgRef} type="file" accept="image/*" className="hidden" onChange={e=>{const f=e.target.files?.[0]; if(f){uploadAndSend(f,f.name,'image'); if(imgRef.current) imgRef.current.value='';}}}/>
            <input ref={fileRef} type="file" className="hidden" onChange={e=>{const f=e.target.files?.[0]; if(f){uploadAndSend(f,f.name,'file'); if(fileRef.current) fileRef.current.value='';}}}/>
            <button onClick={()=>imgRef.current?.click()} disabled={uploading||recording} className="h-11 w-11 rounded-xl border bg-white flex items-center justify-center shrink-0">{uploading ? <Loader className="w-4 h-4 animate-spin"/> : <ImagePlus className="w-4 h-4"/>}</button>
            <button onClick={()=>fileRef.current?.click()} disabled={uploading||recording} className="h-11 w-11 rounded-xl border bg-white items-center justify-center shrink-0 hidden sm:flex"><Paperclip className="w-4 h-4"/></button>
            <button onClick={toggleRec} disabled={uploading} className={cn('h-11 w-11 rounded-xl border flex items-center justify-center shrink-0', recording ? 'bg-red-500 text-white animate-pulse' : 'bg-white')}>{recording ? <Square className="w-4 h-4"/> : <Mic className="w-4 h-4"/>}</button>
            <button onClick={openClPicker} disabled={uploading||recording} className="h-11 w-11 rounded-xl border bg-white flex items-center justify-center shrink-0"><User className="w-4 h-4"/></button>
            <button onClick={()=>setShoutOpen(v=>!v)} aria-label="Give a shout-out" disabled={uploading||recording} className="h-11 w-11 rounded-xl border bg-white flex items-center justify-center shrink-0"><Star className="w-4 h-4"/></button>
            {GIF_ENABLED && <button onClick={()=>setGifOpen(v=>!v)} disabled={uploading||recording} className="h-11 px-2.5 rounded-xl border bg-white flex items-center justify-center shrink-0 font-semibold text-[12px]">GIF</button>}
          </>)}
          <input value={text} onChange={e=>{setText(e.target.value); if(!isClient) recordTyping();}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault(); isClient ? sendClientReply() : sendTeamText();}}} placeholder="Type a message..." className="flex-1 h-11 rounded-xl border px-3 text-sm font-medium bg-white min-w-0"/>
          <button onClick={isClient ? sendClientReply : sendTeamText} disabled={sending||!text.trim()} className="h-11 w-11 rounded-xl bg-[#16171a] text-white flex items-center justify-center shrink-0 disabled:opacity-40">{sending ? <Loader className="w-4 h-4 animate-spin"/> : <Send className="w-4 h-4"/>}</button>
        </div>
      </div>
    );
  }

  // ── List view ─────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      {!isRenter && (
        <div className="flex gap-2 p-1 bg-muted/30 rounded-2xl border w-fit">
          <button onClick={()=>setSection('team')} className={cn('h-9 px-4 rounded-xl font-semibold text-[12px]', section==='team' ? 'bg-white text-[#16171a] shadow-sm' : 'text-muted-foreground')}>Team</button>
          <button onClick={()=>setSection('clients')} className={cn('h-9 px-4 rounded-xl font-semibold text-[12px]', section==='clients' ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground')}>Clients</button>
        </div>
      )}

      {section==='team' ? (<>
        {(() => { const tt: any = threads.find((t:any)=>t.type==='team'); const pm = tt?.pinnedMessage; if (!pm || (pm.ackBy || []).includes(staffMember.id)) return null;
          return (
          <div className="flex items-center gap-3 rounded-[20px] border px-4 py-3.5" style={{ borderColor: '#d7e6e4', background: '#f2f8f7' }}>
            <div className="flex-1 min-w-0"><p className="text-[12px] font-bold" style={{ color: '#2e6b66' }}>Announcement · {pm.senderName}</p><p className="text-[15px] font-semibold text-[#16171a] line-clamp-3">{pm.preview}</p></div>
            <button type="button" onClick={() => ackPinned(tt.id)} className="h-9 shrink-0 rounded-full bg-[#16171a] px-4 text-[13px] font-bold text-white">Got it</button>
          </div>); })()}
        <button onClick={openTeamBroadcast} className="w-full text-left rounded-2xl border border-[#d9d9de] bg-[#f5f5f7] p-4 flex items-center gap-3">
          <div className="p-2.5 bg-[#16171a] rounded-xl shrink-0"><Users className="w-4 h-4 text-white"/></div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-xs">{isRenter ? 'Building Announcements' : 'Team Announcements'}</p>
            <p className="text-[11px] text-[#6d7075] truncate">{threads.find((t:any)=>t.type==='team')?.lastMessagePreview || 'Message everyone at once'}</p>
          </div>
          {threads.find((t:any)=>t.type==='team' && unread(t)) && <span className="w-2.5 h-2.5 rounded-full bg-[#16171a] shrink-0"/>}
        </button>

        <div className="flex items-center justify-between px-1">
          <p className="text-[12px] font-semibold text-muted-foreground">Conversations</p>
          <button onClick={()=>setPickerOpen(v=>!v)} className="h-8 px-3 rounded-xl bg-[#16171a] text-white text-[12px] font-semibold flex items-center gap-1"><Plus className="w-3 h-3"/> New</button>
        </div>

        {pickerOpen && (
          <div className="rounded-2xl border bg-white p-3 space-y-2">
            {(allStaff||[]).filter((s:any)=>s.id!==staffMember.id && (isRenter ? (s.role==='owner'||s.role==='admin') : !(s.isRenter || s.role === 'renter'))).map((s:any) => {
              const checked = selectedIds.includes(s.id);
              return (
                <button key={s.id} onClick={()=>setSelectedIds(ids=>checked?ids.filter(i=>i!==s.id):[...ids,s.id])} className={cn('w-full flex items-center gap-2.5 p-2 rounded-xl border text-left', checked ? 'border-[#d9d9de] bg-[#f5f5f7]' : 'border-transparent')}>
                  <div className="w-8 h-8 rounded-lg bg-[#f5f5f7] text-[#16171a] font-semibold text-xs flex items-center justify-center shrink-0">{(s.name||'?').charAt(0)}</div>
                  <p className="font-semibold text-xs truncate flex-1">{s.name}</p>
                  <div className={cn('w-4 h-4 rounded border shrink-0 flex items-center justify-center', checked ? 'bg-[#16171a] border-[#16171a]' : 'border-[#ececee]')}>{checked && <span className="text-white text-[11px] font-semibold">✓</span>}</div>
                </button>
              );
            })}
            {selectedIds.length>1 && <input value={groupName} onChange={e=>setGroupName(e.target.value)} placeholder="Group name (optional)" className="w-full h-9 rounded-xl border px-3 text-xs font-bold"/>}
            <button onClick={startConversation} disabled={selectedIds.length===0} className="w-full h-10 rounded-xl bg-[#16171a] text-white font-semibold text-[12px] disabled:opacity-40">{selectedIds.length>1 ? `Start Group (${selectedIds.length+1})` : 'Start Conversation'}</button>
          </div>
        )}

        {threads.filter((t:any)=>t.type!=='team').map((t:any) => (
          <button key={t.id} onClick={()=>setOpenId(t.id)} className={cn('w-full flex items-center gap-3 p-3.5 rounded-2xl border bg-white text-left', unread(t) && 'border-[#d9d9de] bg-[#f5f5f7]')}>
            <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center font-semibold text-xs shrink-0', t.type==='group' ? 'bg-[#16171a] text-white' : 'bg-[#f5f5f7] text-[#16171a]')}>
              {t.type==='group' ? <Users className="w-4 h-4"/> : (threadName(t)||'?').charAt(0)}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-xs truncate">{threadName(t)}</p>
              <p className={cn('text-[11px] truncate', unread(t) ? 'text-[#16171a] font-bold' : 'text-[#6d7075]')}>{t.lastMessagePreview}</p>
            </div>
            {unread(t) && <span className="w-2.5 h-2.5 rounded-full bg-[#16171a] shrink-0"/>}
          </button>
        ))}
        {threads.filter((t:any)=>t.type!=='team').length===0 && !pickerOpen && (
          <p className="text-center py-8 text-[12px] font-semibold text-[#6d7075]">No conversations yet</p>
        )}
      </>) : (<>
        {clientThreads.map((t:any) => (
          <button key={t.id} onClick={()=>setOpenClientId(t.id)} className="w-full flex items-center gap-3 p-3.5 rounded-2xl border bg-white text-left">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary font-semibold text-xs flex items-center justify-center shrink-0">{(t.clientName||t.clientPhone||'?').charAt(0).toUpperCase()}</div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-xs truncate">{t.clientName || t.clientPhone}</p>
              <p className="text-[11px] text-[#6d7075] truncate">{t.lastMessagePreview}</p>
            </div>
            {t.status==='open' && <span className="text-[11px] font-semibold bg-primary text-white px-1.5 py-0.5 rounded-full shrink-0">New</span>}
          </button>
        ))}
        {clientThreads.length===0 && <p className="text-center py-8 text-[12px] font-semibold text-[#6d7075]">No client conversations</p>}
      </>)}
    </div>
  );
}

/** The desk files each walk-in's visit as apt-walkin-{id}; older walk-ins may carry the id themselves. */
/** A local day key (YYYY-MM-DD) in the business's time zone — never crashes on a mistyped zone. */
const localKey = (tz?: string, t = Date.now()): string => { try { return new Date(t).toLocaleDateString('en-CA', { timeZone: tz || 'America/New_York' }); } catch { return new Date(t).toLocaleDateString('en-CA'); } };
const walkInAptId = (w: any): string => String(w?.appointmentId || (w?.id ? `apt-walkin-${w.id}` : ''));

// ─── RENTER RENT TAB (v78) ────────────────────────────────────────────────────
// The renter's money world: lease + open rent (due/late with late fee),
// card on file, schedule slot, unused-time credits, upcoming bookings,
// and payment history. Read-only by design — payments happen via
// auto-collect, the front desk, or the public booking flow; this surface
// keeps the renter informed so nothing is a surprise.
function RenterRentTab({ tenantId, firestore, staffMember, renter }: any) {
  const fmtC = (c: number) => `$${((c || 0) / 100).toFixed(2)}`;
  const todayLocal = bizKey();

  const rent = useMyRent(tenantId, staffMember?.id);
  const myLeases = rent?.leases || [];
  const activeLease = useMemo(() =>
    (myLeases || []).find((l: any) => ['active', 'on_leave', 'pending_signature'].includes(l.status)) || null,
    [myLeases]);
  const myInvoices = rent?.invoices || [];
  const openInvoice = useMemo(() =>
    (myInvoices || []).filter((i: any) => i.status === 'due' || i.status === 'late')
      .sort((a: any, b: any) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))[0] || null,
    [myInvoices]);
  const myBooth = rent?.booth || null;
  const myCredits = rent?.credits || [];
  const availableCreditCents = myCredits.filter((c: any) => c.status === 'available').reduce((s: number, c: any) => s + (c.amountCents || 0), 0);
  const myUpcoming = useMemo(() => (rent?.reservations || [])
    .filter((r: any) => ['confirmed', 'checked_in'].includes(r.status) && String(r.endDate || '') >= todayLocal)
    .sort((a: any, b: any) => String(a.startDate || '').localeCompare(String(b.startDate || ''))), [rent, todayLocal]);
  const myPayments = useMemo(() => (rent?.payments || [])
    .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 12), [rent]);

  const FREQ_LABEL: Record<string, string> = { weekly: '/wk', biweekly: '/2wk', monthly: '/mo', daily: '/day', hourly: '/hr' };
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  if (!renter) {
    return (
      <div className="p-5">
        <div className="rounded-2xl border border-dashed bg-white p-8 text-center space-y-2">
          <Landmark className="w-10 h-10 mx-auto text-[#6d7075]" />
          <p className="font-semibold text-sm text-[#16171a]">No rental profile linked</p>
          <p className="text-[12px] font-bold text-[#6d7075] leading-relaxed">Ask the owner to link your renter profile to this portal account.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-5 space-y-4">
      <div className={cn('rounded-2xl border p-5 space-y-3', openInvoice?.status === 'late' ? 'border-red-300 bg-red-50' : openInvoice ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50/50')}>
        <div className="flex items-center justify-between">
          <p className="text-[12px] font-semibold tracking-[0.2em] text-[#6d7075]">Rent Status</p>
          <span className={cn('text-[12px] font-semibold px-2 py-0.5 rounded-full', openInvoice?.status === 'late' ? 'bg-red-600 text-white' : openInvoice ? 'bg-amber-500 text-white' : 'bg-emerald-600 text-white')}>
            {openInvoice?.status === 'late' ? 'Late' : openInvoice ? 'Due' : 'Current'}
          </span>
        </div>
        {openInvoice ? (
          <>
            <p className="text-3xl font-semibold font-mono tracking-tighter text-[#16171a]">
              {fmtC((openInvoice.amountCents || 0) + (openInvoice.lateFeeCents || 0))}
            </p>
            <p className="text-[12px] font-bold text-[#6d7075]">
              Due {openInvoice.dueDate ? format(new Date(String(openInvoice.dueDate).slice(0, 10) + 'T12:00:00'), 'EEE, MMM d') : '—'}
              {(openInvoice.lateFeeCents || 0) > 0 ? ` · incl. ${fmtC(openInvoice.lateFeeCents)} late fee` : ''}
            </p>
            <p className="text-[12px] font-bold text-[#6d7075]">
              {renter.cardOnFile ? 'Auto-collect will charge your card on file — or pay at the front desk.' : 'Pay at the front desk, or add a card on file in Documents.'}
            </p>
          </>
        ) : (
          <p className="text-[12px] font-bold text-emerald-700">Nothing owed right now.</p>
        )}
      </div>

      {activeLease && (
        <div className="rounded-2xl border bg-white p-5 space-y-3">
          <p className="text-[12px] font-semibold tracking-[0.2em] text-[#6d7075]">My Lease</p>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-semibold text-sm text-[#16171a]">{myBooth?.name || 'Space'}</p>
              <p className="text-[12px] font-bold text-[#6d7075]">
                Since {activeLease.startDate ? format(new Date(String(activeLease.startDate).slice(0, 10) + 'T12:00:00'), 'MMM d, yyyy') : '—'}
                {activeLease.status !== 'active' ? ` · ${String(activeLease.status).replace(/_/g, ' ')}` : ''}
              </p>
            </div>
            <p className="font-semibold font-mono text-lg tracking-tighter text-[#16171a]">
              {fmtC(activeLease.rentAmountCents)}<span className="text-[12px] text-[#6d7075]">{FREQ_LABEL[activeLease.frequency] || ''}</span>
            </p>
          </div>
          {activeLease.scheduleSlot?.days?.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-dashed">
              <span className="text-[12px] font-semibold text-[#6d7075] mr-1">My days:</span>
              {activeLease.scheduleSlot.days.map((d: number) => (
                <span key={d} className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary">{DOW[d] || d}</span>
              ))}
              {activeLease.scheduleSlot.startTime && (
                <span className="text-[12px] font-bold text-[#6d7075] ml-1">{activeLease.scheduleSlot.startTime}–{activeLease.scheduleSlot.endTime}</span>
              )}
            </div>
          )}
          <div className="flex items-center gap-2 pt-2 border-t border-dashed">
            <CreditCard className="w-3.5 h-3.5 text-[#6d7075]" />
            <span className="text-[12px] font-semibold text-[#6d7075]">
              {renter.cardOnFile ? `Card on file ${renter.cardBrand ? `· ${renter.cardBrand}` : ''} ${renter.cardLast4 ? `•••• ${renter.cardLast4}` : ''}` : 'No card on file'}
            </span>
          </div>
        </div>
      )}

      {myCredits.length > 0 && (
        <div className="rounded-2xl border bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-[12px] font-semibold tracking-[0.2em] text-[#6d7075]">Booking Credits</p>
            {availableCreditCents > 0 && (
              <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">{fmtC(availableCreditCents)} available</span>
            )}
          </div>
          <div className="space-y-1.5">
            {myCredits.slice(0, 5).map((c: any) => (
              <div key={c.id} className="flex items-center justify-between text-[12px] font-bold">
                <span className="text-[#6d7075]">{c.minutes ? `${c.minutes} min unused` : 'Credit'} {c.sourceBoothName ? `· ${c.sourceBoothName}` : ''}</span>
                <span className={cn('font-mono font-semibold', c.status === 'available' ? 'text-emerald-600' : 'text-[#6d7075]')}>
                  {fmtC(c.amountCents)}{c.status !== 'available' ? ` (${c.status})` : ''}
                </span>
              </div>
            ))}
          </div>
          <p className="text-[11px] font-bold text-[#6d7075]">Available credits auto-apply to your next booking.</p>
        </div>
      )}

      {myUpcoming.length > 0 && (
        <div className="rounded-2xl border bg-white p-5 space-y-3">
          <p className="text-[12px] font-semibold tracking-[0.2em] text-[#6d7075]">Upcoming Bookings</p>
          <div className="space-y-2">
            {myUpcoming.slice(0, 6).map((r: any) => (
              <div key={r.id} className="flex items-center justify-between rounded-xl border p-3">
                <div>
                  <p className="text-[11px] font-semibold text-[#16171a]">{r.boothName || 'Space'}</p>
                  <p className="text-[12px] font-bold text-[#6d7075]">
                    {r.startDate}{r.endDate !== r.startDate ? ` → ${r.endDate}` : ''}{r.startTime ? ` · ${r.startTime}–${r.endTime}` : ''}
                  </p>
                </div>
                <span className={cn('text-[11px] font-semibold px-2 py-0.5 rounded-full', r.status === 'checked_in' ? 'bg-[#f5f5f7] text-[#16171a]' : 'bg-emerald-100 text-emerald-700')}>
                  {r.status === 'checked_in' ? 'Checked in' : 'Booked'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-2xl border bg-white p-5 space-y-3">
        <p className="text-[12px] font-semibold tracking-[0.2em] text-[#6d7075]">Payment History</p>
        {myPayments.length === 0 ? (
          <p className="text-[12px] font-bold text-[#6d7075] py-3 text-center">No payments on record yet</p>
        ) : (
          <div className="space-y-1.5">
            {myPayments.map((t: any) => (
              <div key={t.id} className="flex items-center justify-between text-[12px] font-bold border-b border-dashed last:border-0 pb-1.5 last:pb-0">
                <div className="min-w-0 mr-2">
                  <p className="tracking-tight text-[#16171a] truncate">{t.description || t.category}</p>
                  <p className="text-[11px] text-[#6d7075]">{t.date ? format(new Date(t.date), 'MMM d, yyyy') : ''} · {t.paymentMethod || ''}</p>
                </div>
                <span className="font-mono font-semibold text-[#16171a] shrink-0">${(t.amount || 0).toFixed(2)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StaffDashboard({ staffMember, tenantId, firestore, onSignOut }: any) {
  const { toast } = useToast();
  const router = useRouter();
  const [activeTab, setActiveTab]   = useState<'today'|'schedule'|'requests'|'earnings'|'inbox'|'messages'|'team'|'documents'|'rent'|'orders'|'deliveries'|'me'>(isRenterSignIn(staffMember) ? 'rent' : 'today');
  // Opened from a phone notification (?tab=…) → that tab. Only the portal's own tabs; anything else is ignored.
  useEffect(() => {
    try { const t = new URLSearchParams(window.location.search).get('tab') as any;
      const allowed = isRenterSignIn(staffMember) ? RENTER_TABS : ['today', 'schedule', 'requests', 'earnings', 'inbox', 'messages', 'team', 'documents', 'orders', 'deliveries', 'me', 'rent'];
      if (t && allowed.includes(t)) setActiveTab(t); } catch { /* fine */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Renters have only their own tabs (their screens get the renter view of the business, not the team's record). What
  // sends them elsewhere goes through renterTab; this catches anything that doesn't.
  useEffect(() => {
    if (isRenterSignIn(staffMember) && !RENTER_TABS.includes(activeTab)) setActiveTab(renterTab(activeTab));
  }, [activeTab, staffMember.role, (staffMember as any).isRenter]); // eslint-disable-line react-hooks/exhaustive-deps
  const [selectedDate, setSelectedDate] = useState(() => bizNow());
  // Today's view: Now / Day / Floor. Chosen by hand it holds until the next visit starts; otherwise it follows the day.
  const [editingDetails, setEditingDetails] = useState(false);
  const [editingAlerts, setEditingAlerts] = useState(false);
  const [viewingCases, setViewingCases] = useState(false);
  const [viewingRefunds, setViewingRefunds] = useState(false);
  const [viewingWork, setViewingWork] = useState(false);
  const [viewingNumbers, setViewingNumbers] = useState(false);
  const [viewingBring, setViewingBring] = useState(false);   // Me → Bring in a new client (RX-03 F2)
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  // A station's QR sign opens the staff app with ?station=… — after the PIN, go straight to that station's documents.
  const [stationId, setStationId] = useState<string | null>(null);
  useEffect(() => { try { const st = new URLSearchParams(window.location.search).get('station'); if (st && !isRenter) { setStationId(st.slice(0, 120)); setActiveTab('documents'); } } catch { /* no station */ } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [viewingWalkIns, setViewingWalkIns] = useState(false);
  // Schedule's calendar: Day · Week · Month, remembered on this phone.
  const [calView, setCalView] = useState<'day' | 'week' | 'month'>('week');
  useEffect(() => { try { const v = localStorage.getItem('cf_portal_cal'); if (v === 'day' || v === 'month' || v === 'week') setCalView(v); } catch { /* default */ } }, []);
  const pickCalView = (v: 'day' | 'week' | 'month') => { setCalView(v); try { localStorage.setItem('cf_portal_cal', v); } catch { /* not saved */ } };
  const [todayPick, setTodayPick] = useState<{ view: 'now' | 'day' | 'floor'; visitId: string | null } | null>(null);
  // Calls the front desk passed on to this person (or to managers, if they are one).
  const myCalls = useMyCalls(isRenterSignIn(staffMember) ? null : firestore, tenantId, staffMember.id, ['owner', 'admin', 'manager'].includes(String(staffMember.role)));
  const [drawerApt, setDrawerApt]   = useState<any>(null);
  const [ticketId, setTicketId] = useState<string | null>(null); const [scanOpen, setScanOpen] = useState(false);
  const [drawerSvc, setDrawerSvc]   = useState<any>(null);
  const [reviewApt, setReviewApt]   = useState<any>(null);
  const [reviewSvc, setReviewSvc]   = useState<any>(null);
  // Running late from a visit's quick actions (board QA-01): opened first where the business wants it, as on the visit.
  const [lateAsk, setLateAsk] = useState<LateAsk | null>(null);
  // A quick message from a visit (lib/quick-message): Where are you?, Ready for you, or their own words.
  const [quickAsk, setQuickAsk] = useState<{ kind: QuickMessageKind; apt: any } | null>(null); const [earlyApt, setEarlyApt] = useState<any>(null);
  const lateSaid = (r: any, minutes: number) => { const n = Array.isArray(r?.affected) ? r.affected.filter((x: any) => x.told).length : 0;
    toast(r?.ok ? { title: n ? `Told ${n} client${n === 1 ? '' : 's'} you’re running about ${minutes} minutes behind` : 'Nobody else needed to be told' } : { variant: 'destructive', title: r?.error || 'Couldn’t send that' }); };
  const runLate = async (staffId: string, minutes: number) => {
    if (!staffId || !tenantId) return;
    if (lateOpensFirst(portalTenant, staffMember?.role, staffMember?.id)) { setLateAsk({ staffId, minutes }); return; }
    lateSaid(await postProviderLate({ tenantId, staffId, minutes }).catch(() => null), minutes);
  };
  const [isRequestOpen, setIsRequestOpen] = useState(false);
  const [requestType, setRequestType]     = useState<'day_off'|'swap'|'early_release'|'availability'>('day_off');
  const [requestDate, setRequestDate]     = useState('');
  const [requestReason, setRequestReason] = useState('');
  // Board PL-06: time off over several days, new weekly hours from a date, and a photo or PDF with it.
  const [requestEnd, setRequestEnd] = useState('');
  const [requestHours, setRequestHours] = useState<WeekHours>({});
  const [requestFiles, setRequestFiles] = useState<Attachment[]>([]);
  const [swapTargetShiftId, setSwapTargetShiftId] = useState('');
  const [swapTargetStaffId, setSwapTargetStaffId] = useState('');
  const [isSubmitting, setIsSubmitting]   = useState(false);
  const [isClearingInbox, setIsClearingInbox] = useState(false);
  const [refreshKey, setRefreshKey]       = useState(0);

  const isOwnerOrAdmin = (staffMember.role === 'owner' || staffMember.role === 'admin' || staffMember.role === 'manager');
  // v76 — renters don't get floor-wide subscriptions (client names, the
  // whole roster's shifts, walk-ins). Their tabs never used this data.
  const isRenterUser = isRenterSignIn(staffMember);
  // The business's settings: the full record, live, for the team; the renter view from the server for a renter.
  const portalTenant = usePortalBusiness(firestore, tenantId, isRenterUser);
  const turnsOn = !isRenterUser && rulesOf((portalTenant as any)?.turns).on && moduleEnabled(portalTenant, 'kiosk');
  // Every "today", "now" and time on these screens is the business's clock, not the phone's (lib/biz-clock). Set during
  // render so the screens below read it on this same pass; once it's known, the chosen day starts on the business's today.
  const bizTz = portalTenant && hasTimeZone(portalTenant) ? tenantTimeZone(portalTenant) : '';
  setBizZone(bizTz);
  useEffect(() => { if (bizTz) setSelectedDate(bizNow()); }, [bizTz]); // eslint-disable-line react-hooks/exhaustive-deps
  // Manager-level by what the business's roles allow (a custom role with manager permissions counts), not by name.
  const isMgr = isManagerRole(portalTenant, String(staffMember?.role || '').toLowerCase());
  const today = bizNow();

  // ── Queries ──
  const myShiftsQ       = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore,`tenants/${tenantId}/shifts`), where('staffId','==',staffMember.id)), [firestore,tenantId,staffMember?.id,refreshKey]);
  const allShiftsQ      = useMemoFirebase(() => (!firestore||!tenantId||isRenterUser) ? null : collection(firestore,`tenants/${tenantId}/shifts`), [firestore,tenantId,isRenterUser]);
  // Primary appointments
  const myApptsQ        = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore,`tenants/${tenantId}/appointments`), where('staffId','==',staffMember.id)), [firestore,tenantId,staffMember?.id,refreshKey]);
  // Add-on handoff appointments — where this staff member is assigned via assignedStaffIds array
  const myAddonApptsQ   = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore,`tenants/${tenantId}/appointments`), where('assignedStaffIds','array-contains',staffMember.id)), [firestore,tenantId,staffMember?.id,refreshKey]);
  // Check-in status — separate collection merged by checkInToken (same pattern as InventoryContext)
  // v79 — check-ins dual-read during the step-5 migration: the scoped
  // path (tenants/{id}/appointmentCheckIns, written by /api/checkins) is
  // the target; the legacy top-level collection keeps working until the
  // kiosk writes through the API. Merged below.
  const checkInsQ       = useMemoFirebase(() => (!firestore||!tenantId||isRenterUser) ? null : query(collection(firestore,'appointmentCheckIns'), where('tenantId','==',tenantId)), [firestore,tenantId,isRenterUser]);
  const scopedCheckInsQ = useMemoFirebase(() => (!firestore||!tenantId||isRenterUser) ? null : collection(firestore,`tenants/${tenantId}/appointmentCheckIns`), [firestore,tenantId,isRenterUser]);
  // ── Floor view queries ──
  // All today's appointments across ALL staff for floor view
  const allTodayApptsQ  = useMemoFirebase(() => (!firestore||!tenantId||isRenterUser) ? null : query(collection(firestore,`tenants/${tenantId}/appointments`), where('status','in',['confirmed','servicing','ready_for_checkout','pending'])), [firestore,tenantId,refreshKey,isRenterUser]);
  // All today's walk-ins for floor view.
  // WALKIN_ACTIVE (not a hand-written list) so this fetch cannot drift from what
  // the panel filters on. It was ['waiting','notified','in_service'], which meant
  // a guest started from the Terminal ('servicing') was never even downloaded —
  // she vanished off this board mid-service — and 'arrived' was never fetched
  // either, leaving the "★ Client arrived" branches below permanently dead code.
  const allWalkInsQ     = useMemoFirebase(() => (!firestore||!tenantId||isRenterUser) ? null : query(collection(firestore,`tenants/${tenantId}/walkIns`), where('status','in',WALKIN_ACTIVE)), [firestore,tenantId,refreshKey,isRenterUser]);
  // Walk-ins since yesterday of any status, only for who's next (lib/walkin-line): a walk-in just finished still counts
  // as that person's last, as the desk and the kiosk read it.
  const walkInsSince = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return new Date(d.getTime() - 86_400_000).toISOString(); }, []);
  const recentWalkInsQ  = useMemoFirebase(() => (!firestore||!tenantId||isRenterUser) ? null : query(collection(firestore,`tenants/${tenantId}/walkIns`), where('checkInTime','>=',walkInsSince)), [firestore,tenantId,refreshKey,isRenterUser,walkInsSince]);
  // Staff blocks (sequential add-on time holds)
  const staffBlocksQ    = useMemoFirebase(() => (!firestore||!tenantId||isRenterUser) ? null : collection(firestore,`tenants/${tenantId}/staffBlocks`), [firestore,tenantId,refreshKey,isRenterUser]);
  // Events (studio-wide blocked time, staff meetings, etc.)
  const eventsQ         = useMemoFirebase(() => (!firestore||!tenantId||isRenterUser) ? null : collection(firestore,`tenants/${tenantId}/events`), [firestore,tenantId,refreshKey,isRenterUser]);

  const myRequestsQ     = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore,`tenants/${tenantId}/shiftRequests`), where('staffId','==',staffMember.id)), [firestore,tenantId,staffMember?.id]);
  // Single-field where only — filter status client-side to avoid composite index requirement
  const incomingSwapQ   = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore,`tenants/${tenantId}/shiftRequests`), where('swapWithStaffId','==',staffMember.id)), [firestore,tenantId,staffMember?.id]);
  const pendingApprovalQ = useMemoFirebase(() => (!firestore||!tenantId||!isOwnerOrAdmin) ? null : query(collection(firestore,`tenants/${tenantId}/shiftRequests`), where('status','==','swap_consent_given')), [firestore,tenantId,isOwnerOrAdmin]);
  // v25 — badge for the new Messages entry point. Owner/admin see a count
  // across every open conversation; regular staff only see ones actually
  // assigned to them — same admin-vs-staff visibility split already
  // established by isOwnerOrAdmin elsewhere in this file, now applied
  // consistently to client conversations too.
  const openThreadsQ = useMemoFirebase(() => {
    if (!firestore || !tenantId) return null;
    return isOwnerOrAdmin
      ? query(collection(firestore, `tenants/${tenantId}/smsThreads`), where('status', '==', 'open'))
      : query(collection(firestore, `tenants/${tenantId}/smsThreads`), where('status', '==', 'open'), where('assignedStaffId', '==', staffMember.id));
  }, [firestore, tenantId, isOwnerOrAdmin, staffMember.id]);
  const { data: openThreads } = useCollection(openThreadsQ);
  const messagesBadge = (openThreads || []).length;
  // v25 — rough unread proxy for the new Team tab: a thread where the
  // last message wasn't sent by me. Not as precise as checking every
  // individual message's readBy array, but good enough for a badge count
  // without an extra subcollection query per thread.
  const myStaffThreadsQ = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore, `tenants/${tenantId}/staffThreads`), where('participantIds', 'array-contains', staffMember.id)), [firestore, tenantId, staffMember?.id]);
  const { data: myStaffThreads } = useCollection(myStaffThreadsQ);
  const teamBadge = (myStaffThreads || []).filter((t: any) => t.lastMessageBy && t.lastMessageBy !== staffMember.id && !((t as any).readBy || []).includes(staffMember.id)).length;
  const allStaffQ       = useMemoFirebase(() => (!firestore||!tenantId) ? null : collection(firestore,`tenants/${tenantId}/staff`), [firestore,tenantId]);
  const servicesQ       = useMemoFirebase(() => (!firestore||!tenantId) ? null : collection(firestore,`tenants/${tenantId}/services`), [firestore,tenantId]);
  const notifsQ         = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore,`tenants/${tenantId}/notifications`), where('userId','==',staffMember.id)), [firestore,tenantId,staffMember?.id]);
  const activityLogsQ   = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore,`tenants/${tenantId}/activityLogs`), where('staffId','==',staffMember.id)), [firestore,tenantId,staffMember?.id]);
  const transactionsQ   = useMemoFirebase(() => (!firestore||!tenantId||!staffMember?.id) ? null : query(collection(firestore,`tenants/${tenantId}/transactions`), where('staffId','==',staffMember.id)), [firestore,tenantId,staffMember?.id]);

  const { data: myShiftsRaw,  isLoading: shiftsLoading }  = useCollection<any>(myShiftsQ);
  const { data: allShiftsRaw }                          = useCollection<any>(allShiftsQ);
  const { data: myApptsRaw,   isLoading: apptsLoading }   = useCollection<any>(myApptsQ);
  const { data: myAddonAptsRaw }                        = useCollection<any>(myAddonApptsQ);
  const { data: legacyCheckInsRaw }                     = useCollection<any>(checkInsQ);
  const { data: scopedCheckInsRaw }                     = useCollection<any>(scopedCheckInsQ);
  // Scoped entries win over legacy duplicates for the same token.
  const checkInsRaw = useMemo(
    () => ([...(legacyCheckInsRaw || []), ...(scopedCheckInsRaw || [])]),
    [legacyCheckInsRaw, scopedCheckInsRaw]);
  const { data: allTodayApptsRaw }                      = useCollection<any>(allTodayApptsQ);
  const { data: allWalkInsRaw }                         = useCollection<any>(allWalkInsQ);
  const { data: recentWalkInsRaw }                      = useCollection<any>(recentWalkInsQ);
  const givenWalkIns = useMemo(() => { const m = new Map<string, any>(); for (const w of [...(recentWalkInsRaw || []), ...(allWalkInsRaw || [])]) m.set(String(w.id), w); return [...m.values()]; }, [recentWalkInsRaw, allWalkInsRaw]);
  const { data: staffBlocksRaw }                        = useCollection<any>(staffBlocksQ);
  const { data: allEventsRaw }                          = useCollection<any>(eventsQ);
  const { data: myRequests }                            = useCollection<any>(myRequestsQ);
  const { data: incomingSwapsRaw }                      = useCollection<any>(incomingSwapQ);
  const { data: pendingApprovalsRaw }                   = useCollection<any>(pendingApprovalQ);
  const { data: allStaff }                              = useCollection<any>(allStaffQ);
  // Who's at work today for walk-ins while turns are off (lib/walkin-line), on the business's day and clock, over the
  // whole team as the kiosk and the desk decide it.
  // (Worked out again each minute too, so a screen left open past midnight or someone's 12-hour mark keeps up.)
  const [atWorkMinute, setAtWorkMinute] = useState(() => Math.floor(Date.now() / 60000));
  useEffect(() => { const t = setInterval(() => setAtWorkMinute(Math.floor(Date.now() / 60000)), 60000); return () => clearInterval(t); }, []);
  const walkInsAtWork = useMemo(() => atWorkToday((allStaff as any[]) || [], allShiftsRaw || [], { day: bizKey(), tz: bizTz || null, now: atWorkMinute * 60000, autoOutHours: Number((portalTenant as any)?.autoClockOutHours) || 12 }), [allStaff, allShiftsRaw, bizTz, portalTenant, atWorkMinute]);
  // How the business works (lib/business-shape): with no front desk, hand-offs and asks name the owner instead.
  const shape = shapeOf(portalTenant, allStaff?.length ? allStaff : null);
  const askWho = shape.desk ? 'the front desk' : 'the owner or a manager';
  // Locations: the floor and the walk-in line show one location at a time when the business has more than one.
  const locsQ = useMemoFirebase(() => (!firestore || !tenantId) ? null : collection(firestore, `tenants/${tenantId}/locations`), [firestore, tenantId]);
  const { data: locsRaw } = useCollection<any>(locsQ);
  const floorPlaces = businessLocations(locsRaw);
  const [floorLocPick, setFloorLocPick] = useState<string | null>(null);
  const { data: services,     isLoading: svcsLoading }    = useCollection<any>(servicesQ);
  const { data: notifs }                                = useCollection<any>(notifsQ);
  const { data: activityLogs }                          = useCollection<any>(activityLogsQ);
  const { data: transactions }                          = useCollection<any>(transactionsQ);

  // Build a token→checkIn map for fast lookup — mirrors InventoryContext pattern
  const checkInMap = useMemo(() => {
    const map = new Map<string, any>();
    (checkInsRaw || []).forEach((ci: any) => { if (ci.checkInToken) map.set(ci.checkInToken, ci); });
    return map;
  }, [checkInsRaw]);

  // Notify tech when a walk-in is newly assigned to them
  // v75 — null until first snapshot: the first load SEEDS silently instead
  // of re-notifying every already-assigned walk-in on every portal mount.
  const prevMyWalkIns = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!allWalkInsRaw || !staffMember?.id || !firestore || !tenantId) return;
    const myNotified = (allWalkInsRaw as any[]).filter(
      (w: any) => w.staffId === staffMember.id && w.status === 'notified'
    );
    if (prevMyWalkIns.current === null) {
      prevMyWalkIns.current = new Set(myNotified.map((w: any) => w.id));
      return;
    }
    const newOnes = myNotified.filter((w: any) => !prevMyWalkIns.current!.has(w.id));
    newOnes.forEach(async (w: any) => {
      // Write notification to inbox
      try {
        const svcName = (w.serviceIds || []).join(', ') || 'service';
        const n = doc(collection(firestore, `tenants/${tenantId}/notifications`));
        await writeBatch(firestore).set(n, {
          id: n.id, userId: staffMember.id, read: false,
          createdAt: new Date().toISOString(), type: 'walk_in_assigned', link: 'today',
          message: `Walk-in assigned: ${w.customerName || w.clientName || 'Guest'} · ready for you now.`,
        }).commit();
      } catch {}
    });
    prevMyWalkIns.current = new Set(myNotified.map((w: any) => w.id));
  }, [allWalkInsRaw, staffMember?.id]);

  // Merge primary + add-on appointments, deduplicating by id.
  // Also merges live checkInStatus from the appointmentCheckIns collection.
  // Tags add-on appointments with _viewingStaffId so the card knows this staff is the add-on tech.
  const allMyApts = useMemo(() => {
    const mergeCheckIn = (apt: any) => {
      const ci = apt.checkInToken ? checkInMap.get(apt.checkInToken) : null;
      return {
        ...apt,
        checkInStatus:   ci?.checkInStatus   ?? apt.checkInStatus   ?? 'pending',
        lateTimeMinutes: ci?.lateTimeMinutes  ?? apt.lateTimeMinutes ?? 0,
        // If the check-in says confirmed but appt is still confirmed, keep appt status
        // Only day-of progress from the check-in copy may move a confirmed booking on (the app's rule) — an old
        // 'requested' or 'pending' copy must never pull an accepted booking back.
        status: (apt.status === 'confirmed' && ['arrived', 'checked_in', 'servicing', 'ready_for_checkout', 'completed'].includes(String(ci?.status || ''))) ? ci.status : apt.status,
      };
    };
    /* The feed is filtered by staffId only, so every cancelled, declined and
     * expired booking this provider ever had was still rendering in their day.
     * Same fix the planner got: dead bookings leave. */
    const primary = (myApptsRaw || []).filter((a: any) => !isDeadAppointment(a)).map(mergeCheckIn);
    const addon   = (myAddonAptsRaw || [])
      .filter((a: any) => !primary.find((p: any) => p.id === a.id))
      .map((a: any) => mergeCheckIn({ ...a, _viewingStaffId: staffMember.id }));
    return [...primary, ...addon];
  }, [myApptsRaw, myAddonAptsRaw, checkInMap, staffMember.id]);

  const isLoadingToday = apptsLoading || svcsLoading;

  // Filter incomingSwaps client-side (single-field query avoids composite index)
  // Only days still to come — a swap or approval for a day that's gone can't be acted on.
  const todayKey = localKey((portalTenant as any)?.timezone);
  const incomingSwaps = useMemo(() => (incomingSwapsRaw||[]).filter((r: any) => r.status === 'pending_swap_consent' && (!r.date || String(r.date) >= todayKey)), [incomingSwapsRaw, todayKey]);
  const pendingApprovals = useMemo(() => (pendingApprovalsRaw||[]).filter((r: any) => !r.date || String(r.date) >= todayKey), [pendingApprovalsRaw, todayKey]);

  // ── Derived state ──
  const todayShift = useMemo(() => {
    if (!myShiftsRaw) return null;
    const s = format(today, 'yyyy-MM-dd');
    return myShiftsRaw.find((sh: any) => sh.date === s && sh.status !== 'cancelled' && sh.status !== 'draft') || null;
  }, [myShiftsRaw]);

// Stuck appointments — servicing or ready_for_checkout from a previous day
  const stuckApts = useMemo(() => {
    return allMyApts.filter((a: any) =>
      ['servicing', 'ready_for_checkout'].includes(a.status) &&
      !isSameDay(biz(safeDate(a.startTime)), today)
    );
  }, [allMyApts, today]);

  // v75 — ticks each minute so "Clocked In · Xh Ym" doesn't freeze until
  // the next log write.
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setClockNow(Date.now()), 60000); return () => clearInterval(t); }, []);
  const clockStatus = useMemo(() => {
    // From the shared time clock engine: where they are now, and today's hours in the business's time zone (a shift
    // that started yesterday evening still shows as on the clock).
    if (!activityLogs) return { isClockedIn: false, isOnBreak: false, minutesWorked: 0, breakMinutes: 0, breakStartTime: null as Date | null, forgotten: false };
    const tz = (portalTenant as any)?.timezone || 'America/New_York';
    const st = punchState(activityLogs as any, portalTenant || {}, clockNow);
    const today = localDay(clockNow, tz);
    const ses = sessionsFrom(activityLogs as any, clockPolicy(portalTenant || {}, clockNow)).filter((x) => x.localDate === today || (st.clockedIn && x.inAt === st.since));
    return {
      isClockedIn: st.clockedIn,
      isOnBreak: st.onBreak,
      breakStartTime: st.breakSince ? new Date(st.breakSince) : null,
      minutesWorked: ses.reduce((a, x) => a + x.workedMinutes, 0),
      breakMinutes: ses.reduce((a, x) => a + x.breakMinutes, 0),
      forgotten: st.forgotten,
    };
  }, [activityLogs, clockNow, portalTenant]);


  const sortedNotifs   = useMemo(() => notifs ? [...notifs].filter((n: any) => n.resolved !== true && !(n.expiresAt && Date.parse(String(n.expiresAt)) < Date.now() && n.actions)).sort((a,b) => new Date(b.createdAt||0).getTime()-new Date(a.createdAt||0).getTime()) : [], [notifs]);
  const unreadCount    = useMemo(() => sortedNotifs.filter(n => !n.read).length, [sortedNotifs]);
  const sortedRequests = useMemo(() => myRequests ? [...myRequests].sort((a,b) => new Date(b.createdAt||0).getTime()-new Date(a.createdAt||0).getTime()) : [], [myRequests]);
  const requestsBadge  = (incomingSwaps||[]).length + (isOwnerOrAdmin ? (pendingApprovals||[]).length : 0);

  const shiftsOnRequestDate = useMemo(() => {
    if (!requestDate||requestType!=='swap'||!allShiftsRaw||!allStaff) return [];
    return allShiftsRaw.filter((s: any) => s.date===requestDate&&s.staffId!==staffMember.id&&s.status!=='cancelled'&&s.status!=='draft').map((s: any) => ({ shift:s, member:(allStaff||[]).find((st: any) => st.id===s.staffId) })).filter((x: any) => x.member);
  }, [allShiftsRaw, allStaff, requestDate, requestType, staffMember.id]);

  const myShiftOnRequestDate = useMemo(() => (!requestDate||!myShiftsRaw) ? null : myShiftsRaw.find((s: any) => s.date===requestDate&&s.status!=='cancelled') || null, [myShiftsRaw, requestDate]);

  const todayColleagues = useMemo(() => {
    if (!allShiftsRaw||!allStaff) return [];
    const s = format(today,'yyyy-MM-dd');
    return allShiftsRaw.filter((sh: any) => sh.date===s&&sh.staffId!==staffMember.id&&sh.status!=='cancelled'&&sh.status!=='draft').map((sh: any) => { const m=(allStaff||[]).find((st: any) => st.id===sh.staffId); return m ? { id:sh.id, firstName:m.name?.split(' ')[0]||'Staff', startTime:sh.startTime, endTime:sh.endTime } : null; }).filter(Boolean);
  }, [allShiftsRaw, allStaff, today, staffMember.id]);

  // ── Appointment action handler ──
  const handleAptAction = useCallback(async (aptId: string, action: string, apt: any) => {
    if (!firestore||!tenantId) return;
    const now   = new Date().toISOString();
    const batch = writeBatch(firestore);
    const aptRef = doc(firestore,`tenants/${tenantId}/appointments`,aptId);
    switch (action) {
      case 'start': {
        // The same readiness check as the planner: forms signed and any required deposit paid.
        const cSnap = apt?.clientId ? await getDoc(doc(firestore, `tenants/${tenantId}/clients`, apt.clientId)).catch(() => null) : null;
        const blocked = startBlocker(apt, (services || []).find((s: any) => s.id === apt?.serviceId), cSnap?.exists() ? cSnap.data() : undefined, undefined, portalTenant);
        if (blocked) { toast({ variant: 'destructive', title: 'Not ready to start', description: `${blocked}. Ask ${askWho} to sort it out.` }); return; }
        batch.update(aptRef,{ status:'servicing', actualStartTime:now });
        batch.set(doc(firestore,`tenants/${tenantId}/staff`,staffMember.id),{ status:'busy', currentAppointmentId:aptId },{ merge:true });
        break; }
      case 'checkout':
        batch.update(aptRef,{ status:'ready_for_checkout', actualEndTime:now });
        batch.set(doc(firestore,`tenants/${tenantId}/staff`,staffMember.id),{ status:'idle' },{ merge:true });
        break;
      case 'escalate': {
        batch.update(aptRef,{ escalatedAt:now, escalatedBy:staffMember.id });
        const mgrs = await getDocs(query(collection(firestore,`tenants/${tenantId}/staff`),where('role','in',['owner','admin','manager'])));
        mgrs.docs.forEach(mgr => { const n=doc(collection(firestore,`tenants/${tenantId}/notifications`)); batch.set(n,{ id:n.id, userId:mgr.id, read:false, createdAt:now, type:'escalation', link:'/appointments', message:`${staffMember.name} escalated ${apt.clientName||'a client'} at checkout.` }); });
        break;
      }
      case 'noshow':
        batch.update(aptRef,{ status:'no_show', noShowAt:now });
        batch.set(doc(firestore,`tenants/${tenantId}/staff`,staffMember.id),{ status:'available' },{ merge:true });
        break;
    }
    // The check-in screen's copy of the visit follows, so the front desk and the client's screen agree.
    const mirror: Record<string,string> = { start:'servicing', checkout:'ready_for_checkout', noshow:'no_show' };
    if (apt?.checkInToken && mirror[action]) batch.set(doc(firestore,'appointmentCheckIns',apt.checkInToken),{ status:mirror[action], tenantId },{ merge:true });
    try { await batch.commit(); }
    catch { toast({ variant:'destructive', title:'That didn’t save', description:'Check your connection and try again. If it keeps happening, tell your manager.' }); return; }
    const labels: Record<string,string> = { start:'Service Started ✓', checkout:'Sent to Checkout ✓', escalate:'Escalated to Manager ✓', noshow:'Marked No Show' };
    toast({ title: labels[action] || 'Updated' });
  }, [firestore, tenantId, staffMember, services, portalTenant, toast]);

  // ── Escalation handler ──
  const handleEscalate = useCallback(async (apt: any) => {
    if (!firestore||!tenantId) return;
    const now  = new Date().toISOString();
    const batch = writeBatch(firestore);
    batch.update(doc(firestore,`tenants/${tenantId}/appointments`,apt.id), { isEscalated: true, escalatedAt: now, escalatedBy: staffMember.id });
    const mgrs = await getDocs(query(collection(firestore,`tenants/${tenantId}/staff`),where('role','in',['owner','admin','manager'])));
    mgrs.docs.forEach(mgr => {
      const n = doc(collection(firestore,`tenants/${tenantId}/notifications`));
      batch.set(n,{ id:n.id, userId:mgr.id, read:false, createdAt:now, type:'escalation', link:'/appointments', message:`URGENT: ${staffMember.name} escalated an issue with ${apt.clientName||'a guest'} (${apt.id.slice(-6).toUpperCase()}).` });
    });
    await batch.commit();
    toast({ title:'Management Alerted ✓', description:'All owners and admins have been notified.' });
  }, [firestore, tenantId, staffMember]);

  const handleNotifClick = async (n: any) => {
    if (!n.read) { try { await updateDoc(doc(firestore,`tenants/${tenantId}/notifications`,n.id),{ read:true }); } catch {} }
    const go = (t: any) => setActiveTab(isRenterUser ? renterTab(t) : t);
    if (n.type === 'call_message') { go('today'); return; }
    const map: Record<string,typeof activeTab> = { '/staff-portal?tab=schedule':'schedule', '/staff-portal?tab=messages':'messages', requests:'requests', schedule:'schedule', '/my-schedule':'schedule', '/schedule/requests':'requests', earnings:'earnings', today:'today' };
    if (n.link && map[n.link]) {
      go(map[n.link]);
      return;
    }
    // v24 — FIX: previously any link that wasn't one of the five internal
    // tab names above did nothing at all — tapping an SMS escalation or
    // membership-payment-failed notification (both write a real /messages
    // or /clients link) just silently marked it read, despite the row
    // showing a "View →" indicator implying it was tappable. Falls
    // through to real navigation for anything else.
    // Team members stay in their own portal (the same rule as phone notifications) — never an owner page.
    if (n.link && !isMgr) {
      const l = String(n.link);
      const tab = /^\/(my-)?schedule\/requests/.test(l) ? 'requests' : /^\/(my-)?schedule/.test(l) ? 'schedule' : /^\/messages/.test(l) ? 'messages' : null;
      if (tab) go(tab);
      return;
    }
    if (n.link) {
      // v31 — re-assert PIN identity before leaving the portal, so a reply
      // sent from the admin-shell messages page still attributes to the
      // actual staff member, even in sessions whose PIN sign-in predates
      // the identity-storage code.
      setActiveStaffId(staffMember.id);
      router.push(n.link);
    }
  };

  const handleClearInbox = async () => {
    if (!notifs?.length) return;
    setIsClearingInbox(true);
    try {
      const batch = writeBatch(firestore);
      notifs.forEach(n => batch.delete(doc(firestore,`tenants/${tenantId}/notifications`,n.id)));
      await batch.commit();
      toast({ title:'Inbox Cleared' });
    } catch { toast({ variant:'destructive', title:'Failed to clear inbox.' }); }
    finally { setIsClearingInbox(false); }
  };

  const handleSubmitRequest = async () => {
    if (!requestDate||!requestReason.trim()) { toast({ variant:'destructive', title:'Fill in all fields.' }); return; }
    if (requestType==='swap'&&!swapTargetShiftId) { toast({ variant:'destructive', title:'Choose a shift to swap.' }); return; }
    if (requestType==='swap'&&!myShiftOnRequestDate) { toast({ variant:'destructive', title:"You're not scheduled on this date." }); return; }
    setIsSubmitting(true);
    try {
      const r = await shiftRequestPost({ tenantId, action: 'submit', type: requestType, date: requestDate, reason: requestReason, attachments: requestType === 'swap' ? [] : requestFiles,
        ...(requestType === 'day_off' && requestEnd && requestEnd !== requestDate ? { endDate: requestEnd } : {}), ...(requestType === 'availability' ? { hours: requestHours } : {}),
        ...(requestType === 'swap' ? { myShiftId: myShiftOnRequestDate?.id || null, swapShiftId: swapTargetShiftId } : {}) });
      if (!r.ok) { toast({ variant: 'destructive', title: 'Not sent', description: r.error }); return; }
      toast({ title: r.message || 'Request sent' });
      setIsRequestOpen(false); setRequestReason(''); setRequestDate(''); setRequestEnd(''); setRequestHours({}); setRequestFiles([]); setSwapTargetShiftId(''); setSwapTargetStaffId('');
    }
    finally { setIsSubmitting(false); }
  };

  // v44 — SPRINT 1: one portal, role-scoped tabs. Renters (independent
  // businesses inside the building) see Messages + Inbox only — no
  // schedules, earnings, or studio requests. Same link, same PIN flow,
  // different world once inside.
  const isRenter = isRenterSignIn(staffMember);
  // Come earlier (api/visits/come-earlier): who may offer a visit an earlier time today, as the server checks it.
  const earlierOk = (a: any) => { if (!a || isRenter || String(a.id || '').startsWith('apt-walkin-')) return false; const caps = capsFor(portalTenant, String(staffMember?.role || ''));
    return caps.includes('messages.timing') && (caps.includes('bookings.manage') || (a.staffId === staffMember?.id && caps.includes('bookings.own'))) && !!(a.clientPhone || a.clientEmail || a.clientId) && earlierRoom(a, portalTenant, Date.now(), bizTz || null); };
  // v78 — HYBRID MODEL: a renter record can be linked to this identity
  // (linkedStaffId), or matched by email/phone. Renter-role users get
  // their renter doc resolved for the Rent tab; STAFF with a linked
  // renter record are hybrids — chair renters who also work the book —
  // and get the union of both worlds: all staff tabs + Rent + Documents.
  const myRentData = useMyRent(tenantId, staffMember.id); const myRenter = myRentData?.renter || null;
  const myOpenInvoice = (myRentData?.invoices || []).filter((i: any) => i.status === 'due' || i.status === 'late').sort((a: any, b: any) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))[0] || null;
  // A business of one: they get the studio card on Today, like a renter does on their home.
  const isSoloBiz = !isRenter && (allStaff || []).filter((m: any) => m.archived !== true && m.isActive !== false && !isRenterSignIn(m)).length <= 1;
  const isHybrid = !isRenter && !!myRenter;
  // Refunds to give (cash pickups, app refunds): the front desk and managers, same as the app's Refunds page.
  const canRefunds = !isRenter && (isMgr || ['owner', 'admin', 'manager', 'front_desk'].includes(String(staffMember?.role || '').toLowerCase()));

  const ALL_TABS = [
    { id:'today',    label:'Today',    icon:CalendarDays },
    { id:'schedule', label:'Schedule', icon:Calendar },
    { id:'earnings', label:'Earnings', icon:DollarSign },
    { id:'requests', label:'Requests', icon:ClipboardList, badge:requestsBadge },
    { id:'messages', label:'Messages', icon:MessageSquare, badge:messagesBadge + teamBadge },
    { id:'inbox',    label:'Inbox',    icon:Bell, badge:unreadCount },
  ] as const;
  // v78 — Renters get: Rent, Messages, Inbox, Documents.
  // Hybrids get everything: staff tabs + Rent + Documents.
  const RENT_TAB = { id:'rent' as any, label:'Rent', icon:Landmark as any };
  const DOCS_TAB = { id:'documents' as any, label:'Documents', icon:FileText as any };
  const fulfilmentPerms = permissionsFor(staffMember as any);
  // Orders only for people who actually pack: someone a manager set up for orders, or a manager — and only when the
  // business has had an online order at all. Everyone else never sees it.
  const anyOrderQ = useMemoFirebase(() => (!firestore || !tenantId) ? null : query(collection(firestore, `tenants/${tenantId}/retailOrders`), limit(1)), [firestore, tenantId]);
  const { data: anyOrder } = useCollection<any>(anyOrderQ);
  const fr = String((staffMember as any)?.fulfilmentRole || '').toLowerCase();
  const showOrders = !!fulfilmentPerms.canPick && fr !== 'none' && (anyOrder || []).length > 0
    && (!!fr || isMgr);
  // Drives the shop's own deliveries: delivery is on and they're on its list of drivers (lib/delivery-run).
  const driveInfo = useDeliveryDriver(isRenter ? null : firestore, tenantId, String(staffMember.id));   // (renters never drive, and can't read the team's record)
  const driver = !isRenter && fr !== 'none' && driveInfo.isDriver;
  const canDeliver = !isRenter && fr !== 'none' && driveInfo.canDeliver;
  const ORDERS_TAB = { id: 'orders', label: 'Orders', icon: ShoppingCart };
  const retailOnly = showOrders && !!fr && fr !== 'manager' && !isRenter && !isHybrid && !(((staffMember as any).serviceIds || []) as any[]).length;
  const startedOnOrders = React.useRef(false);
  React.useEffect(() => { if (retailOnly && !startedOnOrders.current) { startedOnOrders.current = true; if (activeTab === 'today' && !new URLSearchParams(window.location.search).get('tab')) setActiveTab('orders'); } }, [retailOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  const TABS = isRenter
    ? ([RENT_TAB] as any[]).concat(ALL_TABS.filter(t => t.id === 'messages' || t.id === 'inbox') as any[]).concat([DOCS_TAB])
    : isHybrid
      ? (ALL_TABS as any[]).concat([RENT_TAB, DOCS_TAB])
      : (ALL_TABS as unknown as any[]).concat([DOCS_TAB]);
  const VISIBLE_TABS: any[] = fulfilmentPerms.canPick ? (TABS as any[]).concat([ORDERS_TAB]) : (TABS as any[]);

  // v63 — W-9 state lives in the main portal component so Documents tab can access it
  const [w9Status, setW9Status] = useState<{tinMasked:string;legalName:string;collectedAt:string}|null|'loading'>('loading');
  const [showW9Form, setShowW9Form] = useState(false);
  useEffect(() => {
    if (!isRenter && !isHybrid) return;
    staffAuthHeader().then((h) => fetch(`/api/booths/w9?tenantId=${encodeURIComponent(tenantId)}&renterId=${encodeURIComponent(myRenter?.id || staffMember.id)}`, { headers: h }))
      .then(r=>r.json())
      .then(d => setW9Status(d.w9 ? { tinMasked: d.w9.tinMasked, legalName: d.w9.legalName, collectedAt: d.w9.collectedAt } : null))
      .catch(() => setW9Status(null));
  }, [isRenter, isHybrid, tenantId, staffMember.id, myRenter?.id]);

  const NOTIF_ICONS: Record<string,any> = {
    timesheet_approved: <CheckCircle2 className="w-4 h-4 text-green-500" />,
    timesheet_rejected: <XCircle className="w-4 h-4 text-destructive" />,
    day_off_approved:   <Calendar className="w-4 h-4 text-blue-500" />,
    swap_approved:      <Repeat className="w-4 h-4 text-[#16171a]" />,
    swap_consent_given: <CheckCircle2 className="w-4 h-4 text-green-500" />,
    swap_consent_denied:<XCircle className="w-4 h-4 text-destructive" />,
    swap_request:       <Repeat className="w-4 h-4 text-[#16171a]" />,
    request_approved:   <CheckCircle2 className="w-4 h-4 text-green-500" />,
    request_denied:     <XCircle className="w-4 h-4 text-destructive" />,
    schedule_published: <CalendarDays className="w-4 h-4 text-primary" />,
    escalation:         <AlertTriangle className="w-4 h-4 text-amber-500" />,
    client_movement:    <Activity className="w-4 h-4 text-blue-500" />,
    sms_escalation:      <MessageSquare className="w-4 h-4 text-primary" />,
    sms_escalation_unassigned: <MessageSquare className="w-4 h-4 text-amber-500" />,
    membership_payment_failed: <CreditCard className="w-4 h-4 text-destructive" />,
    staff_message: <MessageSquare className="w-4 h-4 text-[#16171a]" />,
    shift_changed: <CalendarDays className="w-4 h-4 text-primary" />,
    shoutout: <Star className="w-4 h-4 text-amber-500" />,
  };

  // ── Walk-ins: only for businesses that take them, and only today's (yesterday's leftovers never keep the panel up) ──
  const todayLocalKey = localKey((portalTenant as any)?.timezone);
  const floorLoc = floorPlaces.length > 1 ? (floorLocPick ?? (homeLocation(staffMember) || '')) : '';
  const floorStaff = (allStaff || []).filter((p: any) => worksAt(p, floorLoc));
  const floorAppts = (allTodayApptsRaw || []).filter((a: any) => atLocation(a, allStaff || [], locsRaw || [], floorLoc));
  const floorWalkInsAll = (allWalkInsRaw || []).filter((w: any) => atLocation(w, allStaff || [], locsRaw || [], floorLoc));
  const floorPicker = floorPlaces.length > 1 ? (
    <div role="tablist" aria-label="Location" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
      {[{ id: '', name: 'All locations' }, ...floorPlaces].map((pl: any) => { const on = floorLoc === pl.id;
        return <button key={pl.id || 'all'} type="button" role="tab" aria-selected={on} onClick={() => setFloorLocPick(pl.id)}
          className={`h-9 shrink-0 rounded-full px-4 text-[13px] font-semibold ${on ? 'bg-foreground text-background' : 'bg-muted text-foreground'}`}>{pl.name || 'Location'}</button>; })}
    </div>) : null;
  const todaysWalkIns = floorWalkInsAll.filter((w: any) => { const v: any = w.checkInTime || w.createdAt; const t = v?.toDate ? v.toDate().getTime() : typeof v?.seconds === 'number' ? v.seconds * 1000 : Date.parse(String(v || '')); return !Number.isFinite(t) || localKey((portalTenant as any)?.timezone, t) === todayLocalKey; });
  const takesWalkIns = (portalTenant as any)?.walkInEnabled !== false || todaysWalkIns.length > 0;
  // ── Portal frame (bottom bar, Today's views) ──
  const [splashOn, setSplashOn] = useState(() => typeof window !== 'undefined' && shouldShowSplash(`cf_portal_splash_${tenantId}_${staffMember.id}`));
  const accentColor = brandAccent(portalTenant);
  useEffect(() => { if (portalTenant) rememberBrand(tenantId, { name: (portalTenant as any).name, accent: accentColor, logoUrl: brandLogo(portalTenant) }); }, [portalTenant, accentColor, tenantId]);
  const todaysMine = (allMyApts || []).filter((a: any) => isSameDay(biz(safeDate(a.startTime)), bizNow()));
  const liveVisit = currentVisit(todaysMine);
  const canFloor = can(portalTenant, staffMember.role, 'bookings.all') || isMgr;
  const autoView: 'now' | 'day' = liveVisit ? 'now' : 'day';
  const todayView: 'now' | 'day' | 'floor' = todayPick && todayPick.visitId === (liveVisit?.id || null) && (todayPick.view !== 'floor' || canFloor) ? todayPick.view : autoView;
  const pickToday = (v: 'now' | 'day' | 'floor') => setTodayPick({ view: v, visitId: liveVisit?.id || null });
  const navKey = navOf(activeTab, isRenter);
  // People a manager set up for online orders get Orders in the bar, in place of Pay (Pay stays under Me). Someone
  // whose whole job is the shop (no services of their own) starts on Orders, and Today drops the visit panels.
  const packer = showOrders && !!fr && fr !== 'manager';
  // Someone who drives the shop's deliveries (lib/delivery-run) gets Deliveries in the bar, in place of Pay, unless the
  // bar is already given to Orders; then it's under Me.
  const navItems: NavKey[] = isRenter ? ['rent', 'team', 'me'] : retailOnly ? ['orders', 'today', 'schedule', 'team', 'me'] : packer ? ['today', 'orders', 'schedule', 'team', 'me'] : driver ? ['today', 'deliveries', 'schedule', 'team', 'me'] : ['today', 'schedule', 'team', 'pay', 'me'];
  const goNav = (k: NavKey) => setActiveTab(({ today: 'today', schedule: 'schedule', team: 'messages', pay: 'earnings', me: 'me', rent: 'rent', orders: 'orders', deliveries: 'deliveries' } as const)[k] as any);
  const firstName = String(staffMember.name || '').split(' ')[0] || 'there';
  const hello = (() => { const h = bizNow().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; })();

  // A business paused while this app is open closes it here too: the same card the app shows when it opens (layout).
  return (
    <div className="cf-portal min-h-screen bg-white text-[#16171a] flex flex-col max-w-lg mx-auto pb-28">
      {portalTenant && accessLockOf(portalTenant).locked && <div role="alertdialog" aria-modal="true" aria-labelledby="closed-h" className="fixed inset-0 z-[100] flex items-center justify-center p-5" style={{ background: '#f5f5f7' }}>
        <div className="flex w-full max-w-[420px] flex-col gap-2.5 rounded-3xl border px-6 py-7" style={{ borderColor: '#ececee', background: '#ffffff' }}>
          <h1 id="closed-h" className="text-[22px]" style={{ fontWeight: 700, letterSpacing: '-0.01em' }}>{String((portalTenant as any)?.name || 'The team app')}</h1>
          <p className="text-[15.5px] leading-normal" style={{ color: '#4a4c52' }}>The team app is closed for now. The business owner can tell you more.</p>
        </div></div>}
      {!isRenter && <StepReminderView appointments={todaysMine} services={services || []} uid={staffMember.id} tenantId={tenantId} />}
      {splashOn && <PortalSplash name={staffMember.name || ''} business={(portalTenant as any)?.name || ''} logo={brandLogo(portalTenant)} accent={accentColor} visits={todaysMine} loading={apptsLoading} isRenter={isRenter} onDone={() => setSplashOn(false)} />}

      <header className="bg-white px-5 pt-6 pb-3 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <AvatarUpload
              url={staffMember.avatarUrl}
              name={staffMember.name}
              storagePath={`tenants/${tenantId}/avatars/staff_${staffMember.id}.jpg`}
              onUploaded={async (newUrl) => {
                await updateDoc(doc(firestore, `tenants/${tenantId}/staff`, staffMember.id), { avatarUrl: newUrl });
              }}
              className="w-12 h-12 rounded-full border border-white shadow-sm"
              fallbackClassName="bg-[#f1f1f3] text-[#16171a] font-bold"
            />
            <div className="min-w-0">
              <p className="text-[13px] text-[#6d7075]">{format(today,'EEE, MMM d')}</p>
              <p className="truncate text-[22px] font-bold tracking-tight leading-tight">{hello}, {firstName}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isRenterSignIn(staffMember) && (
              <button onClick={() => setScanOpen(true)} aria-label="Scan a ticket" className="h-10 rounded-full border border-[#ececee] bg-white px-3 text-[13px] font-semibold flex items-center gap-1.5">
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" /></svg>Scan
              </button>
            )}
            {!isRenterSignIn(staffMember) && (
              <button onClick={() => setIsRequestOpen(true)} aria-label="New request" className="h-10 w-10 rounded-full border border-[#ececee] bg-white flex items-center justify-center">
                <Plus className="w-[18px] h-[18px]" />
              </button>
            )}
            <button onClick={() => setActiveTab('inbox')} aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} new` : 'Notifications'} className="relative h-10 w-10 rounded-full border border-[#ececee] bg-white flex items-center justify-center">
              <Bell className="w-[18px] h-[18px]" />
              {unreadCount > 0 && <span className="absolute top-2 right-2.5 h-2 w-2 rounded-full border border-white" style={{ background: accentColor }} />}
            </button>
          </div>
        </div>
        {!isRenterSignIn(staffMember) && navKey === 'today' && (
        <div className="flex items-center gap-3 rounded-[20px] border border-[#ececee] bg-white p-3" style={{ boxShadow: '0 10px 24px -20px rgba(22,23,26,.5)' }}>
          <span className={cn('h-2.5 w-2.5 rounded-full shrink-0', clockStatus.isOnBreak ? 'bg-amber-500 animate-pulse' : clockStatus.isClockedIn ? 'bg-emerald-600' : 'bg-slate-300')} />
          <div className="flex-1 min-w-0">
            <p className="text-[15px] font-semibold">
              {clockStatus.isOnBreak
                ? `On a break · ${clockStatus.breakMinutes} min`
                : clockStatus.isClockedIn
                  ? `On the clock · ${Math.floor(clockStatus.minutesWorked/60)}h ${clockStatus.minutesWorked%60}m`
                  : 'Not clocked in'}
            </p>
            {todayShift && <p className="text-[13px] text-[#6d7075]">Shift {fmt12(todayShift.startTime)} – {fmt12(todayShift.endTime)}</p>}
          </div>
          <ClockButton staffMember={staffMember} tenantId={tenantId} firestore={firestore} clockStatus={clockStatus} />
        </div>
        )}
        {(navKey === 'today' || navKey === 'schedule') && sortedNotifs.filter((n: any) => n.type === 'shift_changed' && !n.read).slice(0, 3).map((n: any) => (
          <div key={n.id} className="flex items-center gap-3 rounded-[20px] border px-4 py-3" style={{ borderColor: `${accentColor}33`, background: `${accentColor}12` }}>
            <div className="min-w-0 flex-1"><p className="text-[12px] font-bold" style={{ color: accentColor }}>Your schedule changed</p><p className="text-[14px] font-semibold leading-snug">{n.message}</p></div>
            <button type="button" onClick={() => { updateDoc(doc(firestore, `tenants/${tenantId}/notifications`, n.id), { read: true, ackAt: new Date().toISOString() }).catch(() => {}); }} className="h-9 shrink-0 rounded-full px-4 text-[13px] font-bold text-white" style={{ background: accentColor }}>Got it</button>
          </div>))}
        {navKey === 'today' && !isRenter && <HereForYou tenantId={tenantId} visits={todaysMine} serviceOf={(v: any) => (services || []).find((x: any) => x.id === v.serviceId)?.name || ''} />}
        {navKey === 'today' && !isRenter && <PortalAttention tenantId={tenantId} />}
        {navKey === 'today' && <PushPrompt tenantId={tenantId} />}
        {navKey === 'today' && !isRenter && isFoodBusiness(portalTenant) && <FloorLinks job={(staffMember as any).job || null} curbside={curbsideOn(portalTenant)} />}
        {!isRenterSignIn(staffMember) && navKey === 'today' && <StaffOverruns tenantId={tenantId} />}
        {navKey === 'today' && !isRenter && (
          <Segments label="Today's view" value={todayView} onChange={pickToday}
            options={[{ value: 'now', label: 'Now' }, { value: 'day', label: 'Day' }, ...(canFloor ? [{ value: 'floor' as const, label: 'Floor' }] : [])]} />
        )}
        {navKey === 'schedule' && (
          <Segments label="Schedule" value={activeTab === 'requests' ? 'requests' : 'schedule'} onChange={(v) => setActiveTab(v as any)}
            options={[{ value: 'schedule', label: 'Shifts' }, { value: 'requests', label: 'Requests', badge: requestsBadge }]} />
        )}
        {navKey === 'team' && (
          <Segments label="Team" value={activeTab === 'inbox' ? 'inbox' : 'messages'} onChange={(v) => setActiveTab(v as any)}
            options={[{ value: 'messages', label: 'Chats', badge: messagesBadge + teamBadge }, { value: 'inbox', label: 'Notices', badge: unreadCount }]} />
        )}
        {navKey === 'pay' && !isRenterSignIn(staffMember) && <MyTips tenantId={tenantId} />}
        {navKey === 'pay' && !isRenterSignIn(staffMember) && <DeclareTips tenantId={tenantId} />}
        {navKey === 'me' && activeTab !== 'me' && (
          <button onClick={() => setActiveTab('me')} className="inline-flex items-center gap-1 text-[14px] font-semibold text-[#6d7075]"><ChevronLeft className="w-4 h-4" />Me</button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="px-4 pb-10 space-y-4">

          {activeTab==='orders' && (
            <div className="p-4">
              <FulfilmentPanel tenantId={tenantId} firestore={firestore as any} staffMember={staffMember as any} />
            </div>
          )}

          {activeTab==='deliveries' && (
            <div className="p-4">
              <DeliveriesTab tenantId={tenantId} firestore={firestore as any} staffMember={staffMember as any} />
            </div>
          )}
          {canDeliver && <DriverLiveUpdates tenantId={tenantId} firestore={firestore as any} staffId={String(staffMember.id)} />}

          {activeTab==='today' && viewingWalkIns && (
            <div className="space-y-3">
              <button onClick={() => setViewingWalkIns(false)} className="text-[14px] font-semibold text-[#6d7075]">‹ Today</button>
              <h2 className="text-[22px] font-extrabold">Walk-ins</h2>
              {floorPicker}
              <WalkInLeaderboard allWalkIns={todaysWalkIns} givenRows={givenWalkIns} atWork={walkInsAtWork} allStaff={floorStaff} allShifts={allShiftsRaw || []} services={services || []} tenantId={tenantId} firestore={firestore} currentStaffId={staffMember?.id} activityLogs={activityLogs || []} turnsOn={turnsOn} tenant={portalTenant} mayEdit={isMgr} othersTake={othersCanTake(shape)} mayWords={capsFor(portalTenant, String(staffMember?.role || '')).includes('messages.timing')} />
            </div>
          )}
          {activeTab==='today' && !viewingWalkIns && (
            isLoadingToday ? <TabSkeleton /> : (
              <div className="space-y-4">
{!isRenter && isFoodBusiness(portalTenant) && <PortalBriefing tenantId={tenantId} />}
{isSoloBiz && <StudioCard firestore={firestore} tenantId={tenantId} staffId={staffMember.id} name={(isRenter && (myRenter?.businessName || myRenter?.business)) || (isSoloBiz ? ((portalTenant as any)?.name || staffMember.name) : staffMember.name) || 'My business'}
  sub={isRenter ? `${myRentData?.booth?.name ? `${myRentData.booth.name} · ` : ''}${(portalTenant as any)?.name || ''}` : staffMember.name || ''} logo={isRenter ? (myRenter?.logoUrl || staffMember.avatarUrl || null) : (brandLogo(portalTenant) || null)} accent={accentColor}
  mine={allMyApts || []} rentInvoice={isRenter || isHybrid ? myOpenInvoice : null} onOpen={(apt: any) => { setDrawerApt(apt); setDrawerSvc((services||[]).find((s: any) => s.id===apt.serviceId)); }}
  onCases={() => { setActiveTab('me' as any); setViewingCases(true); }} onRent={() => setActiveTab('rent')} />}
{!isRenter && <ForgotClockOut firestore={firestore} tenantId={tenantId} staffId={staffMember.id} tenant={portalTenant} shifts={allShiftsRaw || []} accent={accentColor} />}
{isRenter ? <PortalCalls calls={myCalls} tenantId={tenantId} staffId={staffMember.id} isManager={isMgr} accent={accentColor} />
  : <TodoList tenantId={tenantId} staffMember={staffMember} calls={myCalls || []} isManager={isMgr} accent={accentColor} teamTasks={<TasksForYou tenantId={tenantId} staffMember={staffMember} />} />}
{todayView === 'now' && !retailOnly && <NowPanel apts={todaysMine} services={services || []} tenantId={tenantId} tenant={portalTenant} accent={accentColor} onOpenDoc={isRenter ? undefined : (id) => { if (id) setOpenDocId(id); setActiveTab('documents'); }} onOpen={(apt: any) => { setDrawerApt(apt); setDrawerSvc((services||[]).find((s: any) => s.id===apt.serviceId)); }} />}
<RotationsToday tenantId={tenantId} staffMember={staffMember} onOpenDoc={(id) => { if (id) setOpenDocId(id); setActiveTab('documents'); }} />
{!isRenter && <TidyPanel tenantId={tenantId} compact />}
{!retailOnly && <PortalHousekeeping tenantId={tenantId} staffId={staffMember.id} myAppts={myApptsRaw || []} services={services || []} staff={allStaff || []} />}
{!retailOnly && stuckApts.length > 0 && (
                  <div className="rounded-[22px] border border-amber-300 bg-amber-50 overflow-hidden">
                    <div className="px-4 py-3 border-b border-amber-200 flex items-center gap-2 bg-amber-100/60">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <p className="font-semibold text-[12px] text-amber-700">
                        {stuckApts.length} Session{stuckApts.length > 1 ? 's' : ''} Need Attention
                      </p>
                    </div>
                    <div className="divide-y divide-amber-100">
                      {stuckApts.map((apt: any) => {
                        const svc = (services || []).find((s: any) => s.id === apt.serviceId);
                        return (
                          <button key={apt.id}
                            onClick={() => { setDrawerApt(apt); setDrawerSvc(svc); }}
                            className="w-full flex items-center gap-3 p-4 text-left active:bg-amber-100 transition-all active:scale-[0.98]">
                            <div className={cn('w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                              apt.status === 'servicing' ? 'bg-primary/10' : 'bg-emerald-100')}>
                              {apt.status === 'servicing'
                                ? <Timer className="w-4 h-4 text-primary" />
                                : <ShoppingCart className="w-4 h-4 text-emerald-600" />}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="font-semibold text-[11px] text-[#16171a] truncate">
                                {apt.clientName?.split(' ')[0] || 'Guest'} · {svc?.name || 'Service'}
                              </p>
                              <p className="text-[11px] font-bold text-amber-700">
                                Started {format(safeDate(apt.startTime), 'MMM d')} · Never closed
                              </p>
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span className={cn('text-[11px] font-semibold rounded-lg px-1.5 py-0.5',
                                apt.status === 'servicing' ? 'bg-primary/10 text-primary' : 'bg-emerald-100 text-emerald-700')}>
                                {apt.status === 'servicing' ? 'In Service' : 'Checkout Queue'}
                              </span>
                              <ChevronRight className="w-3 h-3 text-amber-500" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {allMyApts
                  .filter((a: any) => (a.status === 'requested' || a.voiceApproval === 'pending' || a.issue?.status === 'open') && !(Date.parse(String(a.startTime || '')) < Date.now() && a.issue?.status !== 'open'))
                  .slice(0, 5)
                  .map((a: any) => (
                    <div key={`decide-${a.id}`} className="rounded-2xl border border-primary/40 bg-primary/[0.03] p-3">
                      <p className="text-[12px] font-semibold text-primary">
                        {a.issue?.status === 'open' ? 'Raised with a manager' : 'Waiting on you'}
                      </p>
                      <p className="mt-0.5 truncate text-[13px] font-semibold tracking-tight text-foreground">
                        {a.clientName || 'Guest'}
                      </p>
                      <p className="truncate text-[11px] font-bold text-muted-foreground">
                        {(services || []).find((s: any) => s.id === a.serviceId)?.name || 'Service'}
                        {a.startTime ? ` · ${format(biz(safeDate(a.startTime)), 'EEE d MMM, h:mm a')}` : ''}
                      </p>
                      <PortalDecisionBar
                        appointment={a}
                        staffMember={staffMember}
                        tenant={portalTenant}
                        tenantId={tenantId}
                        firestore={firestore}
                        allStaff={allStaff || []}
                      />
                    </div>
                  ))}
                {todayView === 'day' && <NextBanner appointments={allMyApts} services={services} askWho={askWho} />}
                {(takesWalkIns || todayView === 'floor') && floorPicker}
                {takesWalkIns && <WalkInLeaderboard
                  compact onOpen={() => setViewingWalkIns(true)}
                  allWalkIns={todaysWalkIns} givenRows={givenWalkIns} atWork={walkInsAtWork}
                  allStaff={floorStaff}
                  allShifts={allShiftsRaw || []}
                  services={services || []}
                  tenantId={tenantId}
                  firestore={firestore}
                  currentStaffId={staffMember?.id}
                  activityLogs={activityLogs || []}
                  turnsOn={turnsOn}
                  tenant={portalTenant}
                  mayEdit={isMgr}
                  othersTake={othersCanTake(shape)}
                  mayWords={capsFor(portalTenant, String(staffMember?.role || '')).includes('messages.timing')}
                />}
                {turnsOn && !isRenter && <TurnsFeedCard tenantId={tenantId} />}
                {todayView !== 'now' && <p className="px-1 pt-1 text-[13px] font-bold tracking-wide text-[#6d7075]">{todayView === 'floor' ? 'The floor today' : 'Rest of today'}</p>}
                {todayView !== 'now' && <DayTimeline
                  mode={todayView === 'floor' ? 'floor' : 'my_day'}
                  appointments={allMyApts}
                  services={services}
                  selectedDate={today}
                  onAptTap={apt => { setDrawerApt(apt); setDrawerSvc((services||[]).find((s: any) => s.id===apt.serviceId)); }}
                  allStaffApts={floorAppts}
                  allWalkIns={floorWalkInsAll}
                  allStaff={floorStaff}
                  allStaffBlocks={staffBlocksRaw || []}
                  allEvents={allEventsRaw || []}
                  allShiftsForDay={allShiftsRaw || []}
                  currentStaffId={staffMember?.id}
                  clockStatus={clockStatus}
                />}
                {todayColleagues.length > 0 && (
                  <p className="px-1 text-[13px] text-[#6d7075]"><b className="text-[#16171a]">Also on today:</b> {todayColleagues.map((c: any) => `${c.firstName} ${fmt12(c.startTime)}–${fmt12(c.endTime)}`).join(' · ')}</p>
                )}
              </div>
            )
          )}

          {activeTab==='schedule' && (
            shiftsLoading ? <TabSkeleton /> : (
              <div className="space-y-4">
                <div className="flex rounded-full bg-[#f1f1f3] p-1" role="tablist" aria-label="Calendar view">
                  {(['day', 'week', 'month'] as const).map((v) => <button key={v} role="tab" aria-selected={calView === v} onClick={() => pickCalView(v)} className="h-9 flex-1 rounded-full text-[14px] font-semibold capitalize" style={calView === v ? { background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.08)' } : { color: '#6d7075' }}>{v}</button>)}
                </div>
                {calView === 'week' && <WeekSchedule layout="columns" shifts={myShiftsRaw || []} apts={allMyApts || []} requests={myRequests || []} swapsForMe={incomingSwaps || []} selected={selectedDate} onPick={(d) => { setSelectedDate(d); pickCalView('day'); }}
                  onOpen={(apt: any) => { setDrawerApt(apt); setDrawerSvc((services||[]).find((s: any) => s.id===apt.serviceId)); }}
                  onTimeOff={() => { setRequestType('day_off'); setActiveTab('requests'); }} onRequests={() => setActiveTab('requests')} accent={accentColor} />}
                {calView === 'month' && <MonthPlanner shifts={myShiftsRaw || []} apts={allMyApts || []} requests={myRequests || []} events={allEventsRaw || []} staffId={staffMember.id} selected={selectedDate}
                  onPick={(d) => { if (isSameDay(d, selectedDate)) pickCalView('day'); setSelectedDate(d); }} accent={accentColor} />}
                {calView === 'day' && <DateNavigator selectedDate={selectedDate} onChange={setSelectedDate} />}
                {calView === 'day' && <DayTimeline
                  {...(canFloor ? {} : { mode: 'my_day' as const })}
                  appointments={allMyApts}
                  services={services}
                  selectedDate={selectedDate}
                  onAptTap={apt => { setDrawerApt(apt); setDrawerSvc((services||[]).find((s: any) => s.id===apt.serviceId)); }}
                  allStaffApts={allTodayApptsRaw || []}
                  allWalkIns={allWalkInsRaw || []}
                  allStaff={allStaff || []}
                  allStaffBlocks={staffBlocksRaw || []}
                  allEvents={allEventsRaw || []}
                  allShiftsForDay={allShiftsRaw || []}
                  currentStaffId={staffMember?.id}
                  clockStatus={clockStatus}
                />}
              </div>
            )
          )}

          {activeTab==='earnings' && (
            <PayTabs tenantId={tenantId} staffId={staffMember.id} firestore={firestore} accent={accentColor} />
          )}

          {activeTab==='requests' && (
            <div className="space-y-4">
              {isOwnerOrAdmin&&(pendingApprovals||[]).length>0&&(
                <div className="space-y-3">
                  <p className="text-[12px] font-semibold text-blue-700 px-1 flex items-center gap-2"><ShieldCheck className="w-3.5 h-3.5"/>Awaiting Your Approval</p>
                  {(pendingApprovals||[]).map((r: any) => <SwapApproveCard key={r.id} req={r} staffMember={staffMember} tenantId={tenantId} firestore={firestore} allStaff={allStaff} allShifts={allShiftsRaw}/>)}
                </div>
              )}
              {(incomingSwaps||[]).length>0&&(
                <div className="space-y-3">
                  <p className="text-[12px] font-semibold text-[#16171a] px-1 flex items-center gap-2"><Repeat className="w-3.5 h-3.5"/>Swap Requests For You</p>
                  {(incomingSwaps||[]).map((r: any) => <SwapConsentCard key={r.id} req={r} staffMember={staffMember} tenantId={tenantId} firestore={firestore} allStaff={allStaff} allShifts={allShiftsRaw}/>)}
                </div>
              )}
              <div className="space-y-3">
                <p className="text-[12px] font-semibold text-muted-foreground opacity-60 px-1">My Requests</p>
                {sortedRequests.length===0&&(incomingSwaps||[]).length===0&&(!isOwnerOrAdmin||(pendingApprovals||[]).length===0)&&(
                  <div className="py-12 text-center border border-dashed rounded-[22px] opacity-30"><ClipboardList className="w-10 h-10 mx-auto mb-3"/><p className="text-[12px] font-semibold">No requests yet</p></div>
                )}
                {sortedRequests.map((req: any) => {
                  const swapTarget = req.swapWithStaffId ? (allStaff||[]).find((s: any) => s.id===req.swapWithStaffId) : null;
                  const si = STATUS_SWAP[req.status]||STATUS_SWAP.pending;
                  return (
                    <Card key={req.id} className="border rounded-[22px] bg-white shadow-sm">
                      <CardContent className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {req.type==='day_off'?<Calendar className="w-4 h-4 text-blue-600"/>:req.type==='swap'?<Repeat className="w-4 h-4 text-[#16171a]"/>:<Zap className="w-4 h-4 text-amber-600"/>}
                            <div><p className="font-semibold text-[12px] text-[#16171a]">{req.type==='day_off'?(req.endDate?'Time off':'Day Off'):req.type==='swap'?'Shift Swap':req.type==='availability'?'New hours':'Early Release'}{req.date&&` · ${format(safeDate(req.date),'MMM d')}${req.endDate ? ` to ${format(safeDate(req.endDate),'MMM d')}` : ''}`}</p><p className="text-[11px] font-bold text-muted-foreground opacity-60">{format(biz(safeDate(req.createdAt)), 'MMM d, p')}</p></div>
                          </div>
                          <Badge className={cn('font-semibold text-[11px] border-none h-5 px-2 shrink-0',si.color)}>{si.label}</Badge>
                        </div>
                        {req.type==='swap'&&swapTarget&&<div className="flex items-center gap-2 text-[12px] font-bold text-[#16171a]"><ArrowRight className="w-3 h-3 shrink-0"/>Swap with {swapTarget.name?.split(' ')[0]}</div>}
                        <p className="text-[12px] text-muted-foreground font-medium leading-relaxed">{req.reason || (req.type === 'availability' && req.hours ? hoursWords(req.hours) : req.attachmentCount ? `Note and ${req.attachmentCount === 1 ? 'a file' : `${req.attachmentCount} files`} sent` : '')}</p>
                        {req.managerNote&&<div className="p-2.5 rounded-xl bg-primary/5 border border-primary/10"><p className="text-[12px] font-semibold text-primary/60 mb-0.5">Manager Response</p><p className="text-[12px] font-bold text-[#16171a]">{req.managerNote}</p></div>}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab==='rent' && isRenter && (
            <div className="pb-3"><StudioCard firestore={firestore} tenantId={tenantId} staffId={staffMember.id} name={(isRenter && (myRenter?.businessName || myRenter?.business)) || (isSoloBiz ? ((portalTenant as any)?.name || staffMember.name) : staffMember.name) || 'My business'}
  sub={isRenter ? `${myRentData?.booth?.name ? `${myRentData.booth.name} · ` : ''}${(portalTenant as any)?.name || ''}` : staffMember.name || ''} logo={isRenter ? (myRenter?.logoUrl || staffMember.avatarUrl || null) : (brandLogo(portalTenant) || null)} accent={accentColor}
  mine={allMyApts || []} rentInvoice={isRenter || isHybrid ? myOpenInvoice : null} onOpen={(apt: any) => { setDrawerApt(apt); setDrawerSvc((services||[]).find((s: any) => s.id===apt.serviceId)); }}
  onCases={() => { setActiveTab('me' as any); setViewingCases(true); }} onRent={() => setActiveTab('rent')} /></div>
          )}
          {activeTab==='rent' && isRenter && <TasksForYou tenantId={tenantId} staffMember={staffMember} />}
          {activeTab==='rent' && (isRenter || isHybrid) && (
            <RenterRentTab tenantId={tenantId} firestore={firestore} staffMember={staffMember} renter={myRenter} />
          )}

          {activeTab==='messages' && <div className="pt-1"><PortalCalls calls={myCalls} tenantId={tenantId} staffId={staffMember.id} isManager={isMgr} accent={accentColor} /></div>}
          {activeTab==='messages' && (incomingSwaps||[]).length > 0 && (
            <div className="space-y-2 pt-1">
              <p className="px-1 text-[15px] font-bold">Needs your answer</p>
              {(incomingSwaps||[]).map((r: any) => <SwapConsentCard key={r.id} req={r} staffMember={staffMember} tenantId={tenantId} firestore={firestore} allStaff={allStaff} allShifts={allShiftsRaw}/>)}
            </div>
          )}
          {activeTab==='messages' && <StaffMessagesTab staffMember={staffMember} tenantId={tenantId} firestore={firestore} />}

          {activeTab==='inbox' && (
            <div className="space-y-3">
              {sortedNotifs.length>0&&(
                <div className="flex items-center justify-between px-1">
                  <p className="text-[12px] font-semibold text-muted-foreground opacity-60">{unreadCount>0?`${unreadCount} unread`:'All caught up'}</p>
                  <button onClick={handleClearInbox} disabled={isClearingInbox} className="flex items-center gap-1.5 h-8 px-3 rounded-xl border border-destructive/20 bg-white text-destructive font-semibold text-[11px] hover:bg-destructive/5 transition-all active:scale-95 disabled:opacity-50">
                    {isClearingInbox?<Loader className="w-3 h-3 animate-spin"/>:<Trash2 className="w-3 h-3"/>}Clear All
                  </button>
                </div>
              )}
              {sortedNotifs.length===0&&<div className="py-16 text-center opacity-30"><Bell className="w-10 h-10 mx-auto mb-3"/><p className="text-[12px] font-semibold">No notifications</p></div>}
              {sortedNotifs.map(n => (
                <div key={n.id} onClick={() => handleNotifClick(n)} className={cn('flex items-start gap-3 p-4 rounded-2xl border bg-white cursor-pointer transition-all active:scale-[0.98]', !n.read?'border-primary/20 bg-primary/[0.02]':'border-[#ececee]')}>
                  <div className="p-2 rounded-xl bg-muted/20 border shrink-0">{NOTIF_ICONS[n.type]||<Bell className="w-4 h-4 text-muted-foreground"/>}</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] font-bold text-[#16171a] leading-relaxed">{n.message}</p>
                    <div className="flex items-center gap-2 mt-1"><p className="text-[11px] font-semibold text-muted-foreground opacity-40">{format(biz(safeDate(n.createdAt)), 'MMM d, h:mm a')}</p>{n.link&&<p className="text-[11px] font-semibold text-primary/50 flex items-center gap-0.5"><ChevronRight className="w-2.5 h-2.5"/>View</p>}</div>
                  </div>
                  {!n.read&&<div className="w-2 h-2 rounded-full bg-primary shrink-0 mt-1.5"/>}
                </div>
              ))}
            </div>
          )}
          {activeTab==='me' && editingDetails && (
            <div className="pt-1"><MyDetails firestore={firestore} tenantId={tenantId} staffId={staffMember.id} name={staffMember.name || 'A team member'} managerIds={(allStaff || []).filter((x: any) => (x.manager === true || isManagerRole(portalTenant, String(x.role || ''))) && !x.archived).map((x: any) => x.id)} onDone={() => setEditingDetails(false)} /></div>
          )}
          {activeTab==='me' && editingAlerts && !editingDetails && (
            <div className="pt-1"><AlertSettings firestore={firestore} tenantId={tenantId} staffId={staffMember.id} isManager={isMgr} isRenter={isRenter} hasRent={isHybrid} accent={accentColor} onDone={() => setEditingAlerts(false)} /></div>
          )}
          {activeTab==='me' && viewingWork && !viewingRefunds && (
            <MyWork firestore={firestore} tenantId={tenantId} staff={{ id: staffMember.id, role: staffMember.role }} accent={accentColor} onBack={() => setViewingWork(false)} onOpen={(w, docId) => { setViewingWork(false); if (docId) setOpenDocId(docId); setActiveTab(w); }} />
          )}
          {activeTab==='me' && viewingBring && !viewingNumbers && (
            <BringClients tenantId={tenantId} onBack={() => setViewingBring(false)} />
          )}
          {activeTab==='me' && viewingNumbers && (
            <MyNumbers tenantId={tenantId} accent={accentColor} tz={(portalTenant as any)?.timezone} onBack={() => setViewingNumbers(false)} />
          )}
          {activeTab==='me' && viewingRefunds && (
            <RefundsDesk firestore={firestore} tenantId={tenantId} tenant={portalTenant} phone onBack={() => setViewingRefunds(false)} />
          )}
          {activeTab==='me' && viewingCases && !editingDetails && !editingAlerts && !viewingRefunds && !viewingWork && (
            <MyCases firestore={firestore} tenantId={tenantId} staffId={staffMember.id} accent={accentColor} onBack={() => setViewingCases(false)} isRenter={isRenter} />
          )}
          {activeTab==='me' && !editingDetails && !editingAlerts && !viewingCases && !viewingRefunds && !viewingWork && !viewingNumbers && !viewingBring && (
            <div className="space-y-4 pt-1">
              <div className="flex items-center gap-4 rounded-[24px] border border-[#ececee] bg-white p-4">
                <div className="h-16 w-16 shrink-0 rounded-full p-[3px]" style={{ background: `conic-gradient(${accentColor}, #d7e6e4, ${accentColor})` }}>
                  <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full border-[3px] border-white bg-[#f1f1f3] text-[20px] font-extrabold">
                    {staffMember.avatarUrl ? <img src={staffMember.avatarUrl} alt="" className="h-full w-full object-cover" /> : (staffMember.name || '?').split(' ').map((x: string) => x[0]).join('').slice(0, 2)}
                  </div>
                </div>
                <div className="min-w-0"><p className="truncate text-[20px] font-extrabold">{staffMember.name}</p><p className="text-[14px] text-[#6d7075] capitalize">{String(staffMember.role || 'team').replace(/_/g, ' ')}</p></div>
              </div>
              <div className="overflow-hidden rounded-[24px] border border-[#ececee] bg-white divide-y divide-[#f0f0f2]">
                {[
                  { k: 'details', label: 'My details', sub: 'Phone, address, emergency contact', show: true },
                  { k: 'alerts', label: 'Alerts', sub: 'What buzzes your phone, quiet hours, away', show: true },
                  { k: 'work', label: 'My work', sub: 'Tasks, SOPs to sign and checklist turns', show: !isRenter },
                  { k: 'numbers', label: 'My numbers', sub: 'Rebooking, average visit, retail — and your next one-on-one', show: !isRenter && !retailOnly },
                  { k: 'bring', label: 'Bring in a new client', sub: 'Your own link, and the new clients you’ve brought in', show: !isRenter && !retailOnly },
                  { k: 'refunds', label: 'Refunds to give', sub: 'Cash pickups and refunds to send', show: canRefunds },
                  { k: 'cases', label: 'Client cases', sub: 'Complaints and incidents on your visits — add your side', show: !isRenter && !retailOnly },
                  { k: 'documents', label: 'Handbook and documents', sub: 'Things to read and sign, checklists, your forms', show: true },
                  { k: 'rent', label: 'Rent', sub: 'Your booth, payments and lease', show: isHybrid },
                  { k: 'orders', label: 'Orders', sub: 'Pick and pack online orders', show: showOrders && !packer },
                  { k: 'deliveries', label: 'Deliveries', sub: 'Your run, the door, and anything brought back', show: canDeliver && !(driver && !packer && !retailOnly) },
                  { k: 'earnings', label: 'Pay', sub: 'Your hours, earnings and pay stubs', show: packer || driver },
                  { k: 'requests', label: 'My requests', sub: 'Time off, swaps and early finishes', show: !isRenter },
                ].filter((r) => r.show).map((r) => (
                  <button key={r.k} type="button" onClick={() => (r.k === 'details' ? setEditingDetails(true) : r.k === 'alerts' ? setEditingAlerts(true) : r.k === 'cases' ? setViewingCases(true) : r.k === 'refunds' ? setViewingRefunds(true) : r.k === 'work' ? setViewingWork(true) : r.k === 'numbers' ? setViewingNumbers(true) : r.k === 'bring' ? setViewingBring(true) : setActiveTab(r.k as any))} className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
                    <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{r.label}</span><span className="block text-[13px] text-[#6d7075]">{r.sub}</span></span>
                    <ChevronRight className="h-4 w-4 text-[#9a9ca1]" />
                  </button>))}
              </div>
              {!isRenter && <MyTimes tenantId={tenantId} />}
              <PushPrompt tenantId={tenantId} />
              <PasskeySetup tenantId={tenantId} staffId={staffMember.id} />
              <button type="button" onClick={onSignOut} className="h-12 w-full rounded-[16px] border border-[#e6e6e8] bg-white text-[15px] font-semibold text-[#b42318]">Sign out</button>
            </div>
          )}

          {activeTab==='documents' && (
            <StaffDocs firestore={firestore} tenantId={tenantId} tenant={portalTenant} staffMember={staffMember} accent={accentColor} openId={openDocId} onOpened={() => setOpenDocId(null)} stationId={stationId} onClearStation={() => { setStationId(null); try { const u = new URL(window.location.href); u.searchParams.delete('station'); window.history.replaceState(null, '', u.toString()); } catch { /* fine */ } }} />
          )}
          {activeTab==='documents' && (isRenter || isHybrid) && (
            <div className="space-y-4">
              <p className="text-[12px] font-semibold text-muted-foreground px-1">Documents & Receipts</p>
              {w9Status === 'loading' ? null : w9Status && !showW9Form ? (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-1">
                  <p className="text-[12px] font-semibold text-emerald-700">W-9 on file ✓</p>
                  <p className="text-xs font-bold text-emerald-800">{w9Status.legalName} · TIN {w9Status.tinMasked}</p>
                  <button onClick={()=>setShowW9Form(true)} className="text-[12px] font-semibold text-emerald-600 underline underline-offset-2">Update</button>
                </div>
              ) : showW9Form || !w9Status ? (
                <div className="rounded-2xl border p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[#16171a]">W-9 Information</p>
                    {w9Status && <button onClick={()=>setShowW9Form(false)} className="text-[12px] font-semibold text-[#6d7075]">Cancel</button>}
                  </div>
                  {!w9Status && !showW9Form && (
                    <div className="space-y-2">
                      <p className="text-xs text-[#6d7075] font-medium">Your landlord needs your W-9 information to issue year-end tax documents and comply with IRS requirements.</p>
                      <button onClick={()=>setShowW9Form(true)} className="w-full h-11 rounded-2xl bg-[#16171a] text-white font-semibold text-[12px]">Provide W-9 Information</button>
                    </div>
                  )}
                  {showW9Form && (
                    <W9Form
                      tenantId={tenantId}
                      renterId={staffMember.id}
                      onComplete={(masked) => { setW9Status(prev => ({ tinMasked: masked, legalName: (prev && prev !== 'loading' ? prev.legalName : ''), collectedAt: new Date().toISOString() })); setShowW9Form(false); }}
                    />
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-2">
                  <p className="text-[12px] font-semibold text-amber-700">W-9 required</p>
                  <p className="text-xs text-amber-700">Your landlord needs your tax information to issue annual statements and comply with IRS rules.</p>
                  <button onClick={()=>setShowW9Form(true)} className="w-full h-11 rounded-2xl bg-[#16171a] text-white font-semibold text-[12px]">Provide W-9 Information</button>
                </div>
              )}

              <div className="rounded-2xl border bg-[#f5f5f7] p-4 space-y-3">
                <p className="text-xs font-semibold text-[#16171a]">Paid bookings</p>
                <RenterDocumentsTab tenantId={tenantId} staffMember={staffMember} firestore={firestore} />
              </div>
              <div className="rounded-2xl border p-4 space-y-2">
                <p className="text-xs font-semibold text-[#16171a]">Tax & business notes</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">Rent paid for business space is typically deductible as a business expense on Schedule C. Each receipt above shows the amount paid, period covered, and your studio's business info. Retain all receipts and provide them to your tax preparer at year end.</p>
              </div>
            </div>
          )}

        </div>
      </div>

      {quickAsk && tenantId && <QuickMessageFirst tenantId={tenantId} appointmentId={String(quickAsk.apt.id)} clientName={String(quickAsk.apt.clientName || '')} kind={quickAsk.kind}
        opens={opensFirstFor(portalTenant, staffMember?.role, staffMember?.id)} onClose={() => setQuickAsk(null)}
        onSaid={(ok, said) => toast(ok ? { title: 'Sent', description: said } : { variant: 'destructive', title: 'Not sent', description: said })} />}
      {earlyApt && tenantId && <ComeEarlierFirst tenantId={tenantId} appointmentId={String(earlyApt.id)} clientName={String(earlyApt.clientName || '')}
        opens={opensFirstFor(portalTenant, staffMember?.role, staffMember?.id)} onClose={() => setEarlyApt(null)}
        onSaid={(ok, said) => toast(ok ? { title: 'Asked', description: said } : { variant: 'destructive', title: 'Not sent', description: said })} />}
      {lateAsk && tenantId && <ProviderLateFirst tenantId={tenantId} ask={lateAsk} onClose={() => setLateAsk(null)} onSent={(r) => lateSaid(r, lateAsk.minutes)} />}
      <PortalTicket tenantId={tenantId} appointmentId={ticketId} accent={accentColor} onClose={() => setTicketId(null)} />
      {scanOpen && <PortalScan open={scanOpen} onOpenChange={setScanOpen} firestore={firestore} tenantId={tenantId} appointments={[...(allTodayApptsRaw || []), ...(allMyApts || [])]} services={services || []} staff={allStaff || []} onFound={(a: any) => setTicketId(a.id)} />}
      {drawerApt && (
        <AppointmentDrawer
          desk={shape.desk}
          othersTake={offerCanReach(shape, portalTenant, allStaff?.length ? allStaff : null)}
          viewerIsRenter={isRenter}
          isOwner={String(staffMember?.role || '').toLowerCase() === 'owner'}
          lateOk={!isRenter && !!drawerApt?.staffId && capsFor(portalTenant, String(staffMember?.role || '')).includes('messages.timing') && opsCan(staffMember?.role, opsLevelOf(portalTenant), drawerApt.staffId === staffMember?.id, 'provider_late')
            && format(biz(safeDate(drawerApt.startTime)), 'yyyy-MM-dd') === format(today, 'yyyy-MM-dd') && safeDate(drawerApt.startTime).getTime() >= Date.now() - 4 * 3600000}
          onRunningLate={(m: number) => { void runLate(String(drawerApt?.staffId || ''), m); }}
          quickKinds={!isRenter && drawerApt && !String(drawerApt.id || '').startsWith('apt-walkin-')
            ? (['where_are_you', 'at_risk', 'wait_outside', 'full_visit', 'ready_for_you', 'custom'] as QuickMessageKind[]).filter((k) => capsFor(portalTenant, String(staffMember?.role || '')).includes(k === 'custom' ? 'messages.written' : 'messages.timing')
              && (k !== 'full_visit' || drawerApt.staffId === staffMember?.id)   // (their own time: only their provider makes room)
              && !quickBlocked(k, drawerApt, Date.now(), bizTz || null, { graceMinutes: Number(resolvePolicy(portalTenant).late.graceMinutes.value) || 0 }) && (!['where_are_you', 'at_risk', 'wait_outside', 'full_visit'].includes(k) || !!drawerApt.checkInToken)
              && (k !== 'wait_outside' || seatsOf(portalTenant) != null)) : []}
          onQuick={(k: QuickMessageKind) => { const a = drawerApt; if (a) setQuickAsk({ kind: k, apt: a }); }}
          onEarlier={earlierOk(drawerApt) ? () => { const a = drawerApt; if (a) setEarlyApt(a); } : undefined}
          apt={drawerApt}
          service={drawerSvc}
          allServices={services || []}
          allStaff={allStaff || []}
          allShifts={allShiftsRaw || []}
          currentStaffId={staffMember?.id}
          tenantId={tenantId}
          firestore={firestore}
          onClose={() => { setDrawerApt(null); setDrawerSvc(null); }}
          onAction={handleAptAction}
          onEscalate={handleEscalate}
          onOpenTicket={(id: string) => setTicketId(id)}
          onReview={apt => {
            const svc = (services||[]).find((s: any) => s.id === apt.serviceId);
            setReviewApt(apt);
            setReviewSvc(svc);
          }} />
      )}

      {reviewApt && reviewSvc && (
        <TechnicianReviewDialog
          open={!!reviewApt}
          onOpenChange={v => { if (!v) { setReviewApt(null); setReviewSvc(null); } }}
          appointmentData={{ appointment: reviewApt, client: { id: reviewApt.clientId, name: reviewApt.clientName, phone: reviewApt.clientPhone, ...reviewApt.clientSnapshot }, service: reviewSvc }}
          onSendToFrontDesk={(aptId, checkoutState) => {
            if (!firestore || !tenantId) return;
            const batch = writeBatch(firestore);
            // The same hand-off as the planner and the desk (lib/part-handoff).
            const { allDone } = writePartHandoff(batch, firestore, tenantId, reviewApt, checkoutState);
            batch.commit()
              .then(() => toast({ title: allDone ? (shape.desk ? 'Sent to the front desk' : 'Finished and ready to pay') : 'Handed on' }))
              .catch(() => toast({ variant: 'destructive', title: 'That didn’t save', description: `${shape.desk ? 'The front desk didn’t get this checkout' : 'This checkout wasn’t saved'}. Please open it and send it again.` }));
            setReviewApt(null); setReviewSvc(null);
          }}
          staff={allStaff || []}
          tenantIdOverride={tenantId}
          tenantOverride={portalTenant}
          actorStaffId={staffMember.id}
        />
      )}

      <Dialog open={isRequestOpen} onOpenChange={v => { if (!v) { setIsRequestOpen(false); setRequestReason(''); setRequestDate(''); setSwapTargetShiftId(''); setSwapTargetStaffId(''); }}}>
        <DialogContent className="sm:max-w-md rounded-[3rem] border-4 shadow-3xl bg-background">
          <DialogHeader className="p-6 pb-0 text-left">
            <DialogTitle className="text-2xl font-semibold tracking-tighter text-[#16171a]">Submit Request</DialogTitle>
            <DialogDescription className="text-[12px] font-bold opacity-60 mt-1">Your manager will be notified.</DialogDescription>
          </DialogHeader>
          <div className="p-6 space-y-5">
            <div className="space-y-2">
              <Label className="text-[12px] font-semibold text-muted-foreground">Type</Label>
              <Select value={requestType} onValueChange={(v: any) => { setRequestType(v); setSwapTargetShiftId(''); setSwapTargetStaffId(''); }}>
                <SelectTrigger className="h-12 rounded-2xl border font-semibold text-[12px]"><SelectValue/></SelectTrigger>
                <SelectContent className="rounded-xl border shadow-2xl">
                  <SelectItem value="day_off" className="font-bold text-[12px]"><div className="flex items-center gap-2"><Calendar className="w-4 h-4 text-blue-600"/>Day Off</div></SelectItem>
                  <SelectItem value="swap" className="font-bold text-[12px]"><div className="flex items-center gap-2"><Repeat className="w-4 h-4 text-[#16171a]"/>Shift Swap</div></SelectItem>
                  <SelectItem value="early_release" className="font-bold text-[12px]"><div className="flex items-center gap-2"><Zap className="w-4 h-4 text-amber-600"/>Early Release</div></SelectItem>
                  <SelectItem value="availability" className="text-[14px]"><div className="flex items-center gap-2"><Clock className="w-4 h-4"/>Change my hours</div></SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label className="text-[12px] font-semibold text-muted-foreground">{requestType === 'availability' ? 'Starting' : requestType === 'day_off' ? 'First day' : 'Date'}</Label>
              <input type="date" value={requestDate} onChange={e => setRequestDate(e.target.value)} min={format(today,'yyyy-MM-dd')} className="w-full h-12 rounded-2xl border px-4 font-bold text-sm outline-none bg-white focus:border-primary/40"/>
            </div>
            {requestType === 'day_off' && <LastDay first={requestDate} value={requestEnd} onChange={setRequestEnd} />}
            {requestType === 'availability' && <HoursEditor value={requestHours} onChange={setRequestHours} />}
            {requestType==='swap'&&requestDate&&(
              <div className="space-y-2">
                <Label className="text-[12px] font-semibold text-muted-foreground">Swap With</Label>
                {myShiftOnRequestDate ? <p className="text-[12px] font-bold text-primary/70">Your shift: {fmt12(myShiftOnRequestDate.startTime)} – {fmt12(myShiftOnRequestDate.endTime)}</p>
                  : <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200"><AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0"/><p className="text-[12px] font-bold text-amber-700">No shift on this date — swap not allowed</p></div>}
                {shiftsOnRequestDate.length>0 ? (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {shiftsOnRequestDate.map(({ shift, member }: any) => (
                      <button key={shift.id} type="button" onClick={() => { setSwapTargetShiftId(shift.id); setSwapTargetStaffId(shift.staffId); }}
                        className={cn('w-full flex items-center gap-3 p-3 rounded-2xl border transition-all text-left', swapTargetShiftId===shift.id?'border-[#d9d9de] bg-[#f5f5f7]':'border-[#ececee] bg-white hover:border-[#d9d9de]')}>
                        <div className="w-8 h-8 rounded-xl bg-primary/10 flex items-center justify-center shrink-0"><p className="font-semibold text-primary text-sm">{member?.name?.[0]}</p></div>
                        <div className="flex-1 min-w-0"><p className="font-semibold text-[12px] truncate">{member?.name?.split(' ')[0]}</p><p className="text-[12px] font-bold text-muted-foreground opacity-60">{fmt12(shift.startTime)} – {fmt12(shift.endTime)}</p></div>
                        {swapTargetShiftId===shift.id&&<CheckCircle2 className="w-4 h-4 text-[#16171a] shrink-0"/>}
                      </button>
                    ))}
                  </div>
                ) : <div className="p-4 rounded-2xl bg-[#f5f5f7] border border-dashed text-center"><p className="text-[12px] font-semibold text-muted-foreground opacity-40">No other staff scheduled on this date</p></div>}
              </div>
            )}
            <div className="space-y-2">
              <Label className="text-[12px] font-semibold text-muted-foreground">Reason</Label>
              <Textarea value={requestReason} onChange={e => setRequestReason(e.target.value)} placeholder="Explain your request..." className="rounded-2xl border min-h-[80px]"/>
            </div>
            {requestType !== 'swap' && <Attachments value={requestFiles} onChange={setRequestFiles} />}
          </div>
          <DialogFooter className="p-6 pt-0 flex flex-col gap-3">
            <Button onClick={handleSubmitRequest} disabled={isSubmitting||!requestDate||!requestReason.trim()||(requestType==='swap'&&(!swapTargetShiftId||!myShiftOnRequestDate))||(requestType==='availability'&&!hasHours(requestHours))||(requestType==='day_off'&&!!requestEnd&&requestEnd<requestDate)} className="w-full h-14 rounded-2xl font-semibold shadow-xl shadow-primary/20">
              {isSubmitting ? <Loader className="animate-spin"/> : 'Submit Request'}
            </Button>
            <Button variant="ghost" onClick={() => setIsRequestOpen(false)} className="font-bold text-[12px]">Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <BottomNav items={navItems} active={navKey} onPick={goNav} accent={accentColor} badges={{ schedule: requestsBadge, team: messagesBadge + teamBadge + unreadCount, today: myCalls.filter((c: any) => !(c.recipients || []).some((r: any) => r.id === staffMember.id && r.ackedAt)).length }} />
    </div>
  );
}

// ─── ROOT ─────────────────────────────────────────────────────────────────────
export default function StaffPortalPage({ params }: { params: { tenantId: string } }) {
  const { firestore } = useFirebase();
  const [signedInStaff, setSignedInStaff] = useState<any | null>(null);
  const [authNotice, setAuthNotice] = useState('');
  const tenantId = params.tenantId;
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [bootDone, setBootDone] = useState(false);
  useEffect(() => { const t = setTimeout(() => setBootDone(true), 1300); return () => clearTimeout(t); }, []);

  const resetTimeout = useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => setSignedInStaff(null), (isSharedDevice(tenantId) ? 2 : 15) * 60 * 1000);   // a shared tablet signs people out after 2 quiet minutes
  }, [tenantId]);

  useEffect(() => {
    if (!signedInStaff) return;
    resetTimeout();
    const events = ['touchstart','click','keydown'];
    events.forEach(e => window.addEventListener(e, resetTimeout));
    return () => { events.forEach(e => window.removeEventListener(e, resetTimeout)); if (timeoutRef.current) clearTimeout(timeoutRef.current); };
  }, [signedInStaff, resetTimeout]);

  useEffect(() => {
    if (!signedInStaff) return;
    let cancelled = false;
    import('firebase/auth').then(({ getAuth, onAuthStateChanged }) => {
      const stop = onAuthStateChanged(getAuth(), (user) => {
        stop();
        if (cancelled) return;
        if (!user) {
          clearActiveStaffId();
          setSignedInStaff(null);
          setAuthNotice('Your session wasn\u2019t fully signed in, so photos and saves would fail. Please enter your PIN again.');
        }
      });
    }).catch(() => { /* auth module unavailable; leave the session alone */ });
    return () => { cancelled = true; };
  }, [signedInStaff]);

  // Archived while signed in on a phone: sign them out at once (the server already refuses them; this ends the session).
  useEffect(() => {
    if (!signedInStaff?.id || !firestore || !tenantId) return;
    let stop: (() => void) | null = null; let gone = false;
    import('firebase/firestore').then(({ doc, onSnapshot }) => { if (gone) return; stop = onSnapshot(doc(firestore, `tenants/${tenantId}/staff/${signedInStaff.id}`), (s) => {
      if ((s.data() as any)?.archived === true) { clearActiveStaffId(); setSignedInStaff(null); setAuthNotice('Your sign-in has been turned off. Ask your manager if this is a mistake.');
        import('firebase/auth').then(({ getAuth, signOut }) => signOut(getAuth()).catch(() => {})); } }, () => {}); }).catch(() => {});
    return () => { gone = true; stop?.(); };
  }, [signedInStaff?.id, firestore, tenantId]);

  // The opening screen holds for a moment on every open (Home Screen icon or link), so it's the first thing seen —
  // then sign-in, then (once per session) "your day unfolds".
  if (!firestore || !tenantId || !bootDone) return <PortalBoot tenantId={tenantId} />;

  const onSignedIn = (s: any) => { setAuthNotice(''); setActiveStaffId(s.id); setSignedInStaff(s); registerPushForStaff(firestore, tenantId, s.id).catch(() => {}); };
  if (!signedInStaff) return <PortalSignIn tenantId={tenantId} notice={authNotice} onSuccess={onSignedIn} renderForgot={(back) => <ForgotPinFlow tenantId={tenantId} firestore={firestore} onBack={back} onSuccess={onSignedIn} />} />;

  return <ErrorBoundary><StaffDashboard staffMember={signedInStaff} tenantId={tenantId} firestore={firestore} onSignOut={() => { clearActiveStaffId(); setSignedInStaff(null); import('@/lib/push-client').then(({ releasePush }) => releasePush(tenantId)).finally(() => import('firebase/auth').then(({ getAuth, signOut }) => signOut(getAuth()).catch(() => {}))); }} /></ErrorBoundary>;
}
