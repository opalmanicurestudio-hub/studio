'use client';
// src/components/today/FromYourTeam.tsx — FROM YOUR TEAM, ON TODAY (design board O; lib/today-team). Beside the list:
// what's new for you in Team chat (a direct message, a group you're in, an announcement that names you), each with
// Reply right here (for a conversation you're in), Open the chat, and Mark as read; and one line for what's new in the
// announcements but not for you. Reads only your own conversations and the announcements, never anyone else's.
import * as React from 'react';
import Link from 'next/link';
import { arrayUnion, collection, doc, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { useFirebase, useCollection, useDoc, useMemoFirebase, useUser } from '@/firebase';
import { resolveActiveStaffId } from '@/lib/staff-identity';
import { useTenant } from '@/context/TenantContext';
import { Glass } from '@/components/today/TodayView';
import { teamRows, type TeamRow } from '@/lib/today-team';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', green = '#1f7a4d', amber = '#b45309';
const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold disabled:opacity-50';

type Person = { id: string; name?: string; isRenter?: boolean; notificationAvailability?: { mode?: string; awayUntil?: string } };

export function FromYourTeam({ tenantId, staff, isManager }: { tenantId: string; staff: Person[]; isManager: boolean }) {
  const { firestore } = useFirebase(); const { user } = useUser(); const { staffId: ctxStaffId } = useTenant() as any;
  // Who you are in Team chat, as Team chat and the sidebar work it out (lib/staff-identity): the person signed in by PIN
  // in this tab, else your staff id as the business knows it (a portal sign-in's, or a team member's own account's).
  const uid = String(user?.uid || ''); const portal = /^portal:[^:]+:(.+)$/.exec(uid);
  const myId = resolveActiveStaffId(uid || null, portal ? portal[1] : ctxStaffId) || '';
  const me = React.useMemo(() => ({ id: myId, name: String((staff || []).find((s) => s.id === myId)?.name || '') }), [myId, staff]);
  // Your conversations: the very query the sidebar listens to, so one listener serves both.
  const { data: mine } = useCollection<any>(useMemoFirebase(() => (firestore && tenantId && myId ? query(collection(firestore, `tenants/${tenantId}/staffThreads`), where('participantIds', 'array-contains', myId)) : null), [firestore, tenantId, myId]));
  // The announcements, by name, for a full account (a portal sign-in reads only conversations it's in, and Team chat
  // adds you to an announcement once you open it). Building announcements are for renters and management.
  const { data: teamDoc } = useDoc<any>(useMemoFirebase(() => (firestore && tenantId && !portal ? doc(firestore, `tenants/${tenantId}/staffThreads`, 'team_broadcast') : null), [firestore, tenantId, !portal]));
  const { data: buildingDoc } = useDoc<any>(useMemoFirebase(() => (firestore && tenantId && !portal && isManager ? doc(firestore, `tenants/${tenantId}/staffThreads`, 'building_broadcast') : null), [firestore, tenantId, !portal, isManager]));
  const names = React.useMemo(() => Object.fromEntries((staff || []).map((s) => [String(s.id), String(s.name || '')])), [staff]);
  const threads = React.useMemo(() => [...(mine || []), ...[teamDoc, buildingDoc].filter(Boolean) as any[]], [mine, teamDoc, buildingDoc]);
  const { rows, quiet } = React.useMemo(() => teamRows(threads, me, names), [threads, me, names]);
  const byId = React.useMemo(() => new Map(threads.map((t: any) => [String(t.id), t])), [threads]);
  const loading = !!myId && mine === null;

  const markRead = async (r: TeamRow) => { if (!firestore) return; await updateDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, r.id), { readBy: arrayUnion(me.id) }); };
  // A reply, the way Team chat sends one (messages/team/[threadId]): the message, the conversation moved to the top and
  // unread for everyone else, and a note to each other person in it who isn't away.
  const reply = async (r: TeamRow, text: string) => {
    if (!firestore) throw new Error('Not connected. Try again.');
    const now = new Date().toISOString(); const t: any = byId.get(r.id) || {};
    const msgRef = doc(collection(firestore, `tenants/${tenantId}/staffThreads/${r.id}/messages`));
    await setDoc(msgRef, { id: msgRef.id, senderId: me.id, body: text, sentAt: now, readBy: [me.id], needsResponse: false });
    await setDoc(doc(firestore, `tenants/${tenantId}/staffThreads`, r.id), { lastMessageAt: now, lastMessagePreview: text.slice(0, 140), lastMessageBy: me.id, readBy: [me.id] }, { merge: true });
    for (const id of ((t.participantIds || []) as string[]).filter((x) => x !== me.id)) {
      const p = (staff || []).find((s) => s.id === id); const av = p?.notificationAvailability;
      if (av?.mode === 'away' && (!av.awayUntil || new Date(av.awayUntil) > new Date())) continue;
      const n = doc(collection(firestore, `tenants/${tenantId}/notifications`));
      await setDoc(n, { id: n.id, userId: id, type: 'staff_message', message: `${me.name || 'A teammate'}: "${text.slice(0, 100)}"`, link: r.href, createdAt: now, read: false }).catch(() => {});
    }
  };

  return (
    <Glass className="p-5 md:p-6" delay={0.2} label="From your team">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-[17px] font-semibold" style={{ color: ink }}>From your team</h2>
        <Link href="/messages/team/team_broadcast" className="inline-flex min-h-[44px] items-center text-[13.5px] font-semibold" style={{ color: ink }}>Open team chat</Link>
      </div>
      <p className="m-0 mb-2 text-[13.5px]" style={{ color: muted }}>Only what’s meant for you: direct messages, your groups, and mentions.</p>
      {loading ? <p className="m-0 text-[14px]" style={{ color: muted }}>Looking…</p>
        : !rows.length ? <p className="m-0 text-[14px]" style={{ color: muted }}>Nothing new for you.</p>
        : <ul className="m-0 list-none p-0">{rows.map((r) => <Row key={r.id} r={r} onReply={reply} onRead={markRead} />)}</ul>}
      {quiet ? <p className="m-0 mt-2 text-[13px]" style={{ color: muted }}>{quiet}</p> : null}
    </Glass>
  );
}

function Row({ r, onReply, onRead }: { r: TeamRow; onReply: (r: TeamRow, text: string) => Promise<void>; onRead: (r: TeamRow) => Promise<void> }) {
  const [open, setOpen] = React.useState(false); const [text, setText] = React.useState(''); const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState(''); const [said, setSaid] = React.useState('');
  const box = React.useRef<HTMLTextAreaElement>(null); const back = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => { if (open) box.current?.focus(); }, [open]);
  const time = r.at ? new Date(r.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
  const send = async () => {
    const t = text.replace(/\s+/g, ' ').trim(); if (!t) { setErr('Write a reply, or cancel.'); return; }
    setBusy(true); setErr('');
    try { await onReply(r, t); setSaid(`Sent to ${r.from}.`); setOpen(false); } catch (e: any) { setErr(String(e?.message || 'That didn’t send. Try again.')); }
    setBusy(false);
  };
  const read = async () => { setBusy(true); try { await onRead(r); setSaid('Marked as read.'); } catch { setErr('That didn’t save. Try again.'); } setBusy(false); };
  return (
    <li className="border-t py-2.5" style={{ borderColor: line }}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-semibold" style={{ background: soft, color: ink }}>{r.initials}</span>
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[14px]" style={{ color: ink }}><span className="font-semibold">{r.from}</span> <span style={{ color: muted }}>{r.kind}{time ? `, ${time}` : ''}</span></p>
          <p className="m-0 mt-0.5 break-words text-[14px] leading-snug" style={{ color: ink }}>{r.text}</p>
          {said ? <p role="status" className="m-0 mt-1 inline-flex min-h-[44px] items-center text-[14px] font-semibold" style={{ color: green }}>{said}</p>
            : open ? (
              <div className="mt-2 rounded-[16px] p-3" style={{ background: soft }}>
                <label className="block"><span className="text-[13.5px] font-semibold" style={{ color: ink }}>Your reply to {r.from}</span>
                  <textarea ref={box} value={text} rows={3} disabled={busy} onChange={(e) => { setText(e.target.value); setErr(''); }} aria-invalid={!!err}
                    className="mt-1 w-full rounded-xl border px-3 py-2 text-[15px] leading-relaxed outline-none focus:border-[#16171a]" style={{ borderColor: err ? amber : line, background: '#fff', color: ink }} /></label>
                {err ? <p role="alert" className="m-0 mt-1 text-[14px] font-semibold" style={{ color: amber }}>{err}</p> : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={send} className={`${btn} text-white`} style={{ background: ink }}>{busy ? 'Sending…' : 'Send'}</button>
                  <button type="button" disabled={busy} onClick={() => { setOpen(false); setErr(''); setTimeout(() => back.current?.focus(), 0); }} className={`${btn} border`} style={{ borderColor: line, color: ink, background: '#fff' }}>Cancel</button>
                </div>
              </div>)
            : (
              <div className="mt-1 flex flex-wrap items-center gap-x-1">
                {r.canReply ? <button ref={back} type="button" onClick={() => setOpen(true)} className={`${btn} border`} style={{ borderColor: line, color: ink, background: '#fff' }}>Reply</button> : null}
                <Link href={r.href} className={btn} style={{ color: ink }}>Open the chat</Link>
                <button type="button" disabled={busy} onClick={read} className={btn} style={{ color: ink }}>Mark as read</button>
                {err ? <p role="alert" className="m-0 basis-full text-[14px] font-semibold" style={{ color: amber }}>{err}</p> : null}
              </div>)}
        </div>
      </div>
    </li>
  );
}
