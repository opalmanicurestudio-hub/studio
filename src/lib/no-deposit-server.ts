// src/lib/no-deposit-server.ts — ADDING TO AND TAKING OFF YOUR NO-DEPOSIT LIST (board RX-02, R1; lib/no-deposit).
// A manager only (the route checks): add { why } puts noDeposit on the client's record with who and when; remove takes
// it off; keep says they stay on after a missed visit (keptAt, so Needs you stops asking about it). Each is kept in the
// activity log with who did it.
//
// The client's record is what the profile, Needs you and the booking screens' previews show, but anyone on the team can
// write a client's record, so the list itself is also kept server only (tenants/{t}/private/noDeposit_{clientId}). A
// booking honors noDeposit only when that copy agrees (listedClient), so nobody can put a client on the list but a
// manager, and Settings › Booking lists that copy (listNoDeposit), so the list itself is always the real one.
import { FieldValue } from 'firebase-admin/firestore';
import { logAuditAdmin } from '@/lib/audit';

export type NoDepositAction = 'add' | 'remove' | 'keep';
type Actor = { uid: string; name: string; role?: string };

const keyOf = (tenantId: string, cid: string) => `tenants/${tenantId}/private/noDeposit_${cid}`;

/** The client as a booking should see them: noDeposit kept only when a manager really put them on the list. */
export async function listedClient(db: any, tenantId: string, clientId: string | null | undefined, client: any): Promise<any> {
  if (!client || client.noDeposit?.on !== true) return client;
  const cid = String(clientId || '');
  let real = false;
  if (cid && !cid.includes('/')) { try { real = !!(await db.doc(keyOf(tenantId, cid)).get()).exists; } catch (e) { console.error('[no-deposit] check', e); } }
  if (real) return client;
  const { noDeposit: _drop, ...rest } = client;
  return rest;
}

/** The list as the server keeps it, with each client's name: what Settings › Booking shows. Anyone on the team may see it. */
export async function listNoDeposit(db: any, tenantId: string): Promise<{ id: string; name: string; requireDeposit: boolean; noDeposit: any }[]> {
  const snap = await db.collection(`tenants/${tenantId}/private`).where('noDepositList', '==', true).limit(500).get();
  const rows = snap.docs.map((d: any) => d.data() || {}).filter((x: any) => x.clientId && !String(x.clientId).includes('/'));
  const refs = rows.map((x: any) => db.doc(`tenants/${tenantId}/clients/${x.clientId}`));
  const docs: any[] = refs.length ? await db.getAll(...refs) : [];
  return rows.map((x: any, i: number) => {
    const c = docs[i]?.exists ? docs[i].data() || {} : null; if (!c) return null;
    return { id: String(x.clientId), name: String(c.name || 'Client'), requireDeposit: c.requireDeposit === true,
      noDeposit: { on: true, at: String(x.at || ''), by: String(x.by || 'A manager'), byId: String(x.byId || ''), why: x.why ? String(x.why) : null, keptAt: x.keptAt ? String(x.keptAt) : null } };
  }).filter(Boolean).sort((a: any, b: any) => a.name.localeCompare(b.name)) as any;
}

export async function setNoDeposit(db: any, tenantId: string, actor: Actor, clientId: string, action: NoDepositAction, why: unknown,
  now = Date.now(), fv: { delete: () => any } = FieldValue): Promise<{ ok: true; noDeposit: any } | { ok: false; error: string; status: number }> {
  const cid = String(clientId || '').slice(0, 160);
  if (!cid || cid.includes('/')) return { ok: false, error: 'Pick a client.', status: 400 };
  if (!['add', 'remove', 'keep'].includes(action)) return { ok: false, error: 'Unknown action.', status: 400 };
  const ref = db.doc(`tenants/${tenantId}/clients/${cid}`); const snap = await ref.get();
  if (!snap.exists) return { ok: false, error: 'We couldn’t find that client.', status: 404 };
  const pref = db.doc(keyOf(tenantId, cid));
  const c: any = snap.data() || {}; const name = String(c.name || 'This client'); const first = name.split(' ')[0];
  const at = new Date(now).toISOString();
  const who = { type: 'user' as const, id: actor.uid, name: actor.name, ...(actor.role ? { role: actor.role } : {}) };
  if (action === 'add') {
    const reason = typeof why === 'string' && why.trim() ? why.trim().slice(0, 200) : null;
    const noDeposit = { on: true, at, by: actor.name, byId: actor.uid, why: reason, keptAt: null };
    await pref.set({ clientId: cid, noDepositList: true, ...noDeposit });
    await ref.set({ noDeposit }, { merge: true });
    await logAuditAdmin(db, tenantId, { action: 'client.no_deposit_added', targetType: 'client', targetId: cid, summary: `${name} added to the no-deposit list${reason ? `: ${reason}` : ''}`, after: noDeposit, actor: who });
    return { ok: true, noDeposit };
  }
  const kept: any = (await pref.get()).data() || null;
  if (action === 'keep') {
    if (c.noDeposit?.on !== true || !kept) return { ok: false, error: `${first} isn’t on your no-deposit list.`, status: 409 };
    const noDeposit = { on: true, at: String(kept.at || c.noDeposit.at || at), by: String(kept.by || c.noDeposit.by || 'A manager'), byId: String(kept.byId || c.noDeposit.byId || ''),
      why: kept.why ?? c.noDeposit.why ?? null, keptAt: at };
    await pref.set({ clientId: cid, noDepositList: true, ...noDeposit });
    await ref.set({ noDeposit }, { merge: true });
    await logAuditAdmin(db, tenantId, { action: 'client.no_deposit_kept', targetType: 'client', targetId: cid, summary: `${name} kept on the no-deposit list after a missed visit`, actor: who });
    return { ok: true, noDeposit };
  }
  if (c.noDeposit == null && !kept) return { ok: false, error: `${first} isn’t on your no-deposit list.`, status: 409 };
  await pref.delete();
  if (c.noDeposit != null) await ref.update({ noDeposit: fv.delete() });
  await logAuditAdmin(db, tenantId, { action: 'client.no_deposit_removed', targetType: 'client', targetId: cid, summary: `${name} taken off the no-deposit list`, before: c.noDeposit || kept, actor: who });
  return { ok: true, noDeposit: null };
}
