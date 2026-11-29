// src/app/api/maintenance-report/route.ts — REPORT A PROBLEM FROM TODAY, AND WHO HEARS ABOUT IT (design board O;
// lib/maintenance-routing). Signed-in team members (not a renter, who reports from their portal; not a shared screen).
//   report  { tenantId, what, kind, where?, soon, photo? }  → a ticket on the Maintenance page, sent on its own to the
//            person the business chose for that kind (texted, with their job link), or, with no one chosen, by rotation
//            when the business uses it; else it waits for a manager. → { ok, ticketId, sentTo }
//   routing { tenantId, routing: { [kind]: workerId | null } } → who hears about each kind (managers)
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { logAuditAdmin } from '@/lib/audit';
import { dueAtFor, respondByFor, normalizeRules, TICKET_CATEGORIES, type TicketCategory } from '@/lib/maintenance';
import { cleanRouting, kindLabel, priorityOf, routeOf, ROUTE_KINDS } from '@/lib/maintenance-routing';
import { linkOrigin } from '@/lib/app-origin';
import { FieldValue } from 'firebase-admin/firestore';

export const dynamic = 'force-dynamic';
const j = (b: any, status = 200) => NextResponse.json(b, { status });

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '').trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tenantId)) return j({ ok: false, error: 'Missing details.' }, 400);
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return j({ ok: false, error: auth.error || 'Sign in to do that.' }, auth.status || 401);
  const a: any = auth.actor; if (a.isRenter || a.screen) return j({ ok: false, error: 'Report it from your own portal.' }, 403);
  const db = getAdminDb(); const T = `tenants/${tenantId}`;
  const tenant: any = ((await db.doc(T).get()).data()) || {};
  const workers = (await db.collection(`${T}/maintenanceWorkers`).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }));

  if (b.action === 'routing') {
    if (!(a.isTenantOwner || a.isManager)) return j({ ok: false, error: 'A manager chooses who hears about each kind.' }, 403);
    const routing = cleanRouting(b.routing, workers.filter((w: any) => w.active !== false).map((w: any) => w.id));
    await db.doc(T).update({ maintenanceRouting: routing });
    await logAuditAdmin(db, tenantId, { action: 'maintenance.routing', targetType: 'settings', targetId: 'maintenance', summary: `Chose who hears about each kind of problem`, actor: { type: 'user', id: a.uid, name: a.name } }).catch(() => null);
    return j({ ok: true, routing });
  }

  if (b.action !== 'report') return j({ ok: false, error: 'Missing details.' }, 400);
  const what = String(b.what || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!what) return j({ ok: false, error: 'Say what’s wrong, then send it.' }, 400);
  // Ten reports an hour for each person (each one can text someone).
  const hour = new Date().toISOString().slice(0, 13); const cRef = db.doc(`${T}/private/problemReports`);
  const room = await db.runTransaction(async (tx: any) => { const d: any = (await tx.get(cRef)).data() || {}; const mine = d[a.uid] || {}; const n = mine.hour === hour ? Number(mine.n) || 0 : 0;
    if (n >= 10) return false; tx.set(cRef, { [a.uid]: { hour, n: n + 1 } }, { merge: true }); return true; });
  if (!room) return j({ ok: false, error: 'That’s ten reports this hour. Add to one that’s open on the Maintenance page, or try again later.' }, 429);
  const kind: TicketCategory = (ROUTE_KINDS.some((k) => k.value === b.kind) ? b.kind : 'other') as TicketCategory;
  const where = String(b.where || '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  const priority = priorityOf(b.soon); const now = new Date().toISOString(); const rules = normalizeRules(tenant.maintenanceRules);
  const ref = db.collection(`${T}/tickets`).doc();
  const by = String(a.name || 'Someone on the team');
  const ticket: any = {
    id: ref.id, tenantId, title: what.slice(0, 120), description: what, category: kind, priority, status: 'open',
    boothName: where, reporter: { type: a.isTenantOwner ? 'owner' : 'staff', name: by, staffId: a.uid },
    photoUrls: [], updates: [{ at: now, by, byType: a.isTenantOwner ? 'owner' : 'staff', note: `Reported from Today: ${what}` }],
    createdAt: now, updatedAt: now, dueAt: dueAtFor(priority, now, rules), respondBy: respondByFor(priority, now, rules), source: 'today',
    pending: true,   // (until whoever hears about it has been tried: Today doesn't flash it as no one's)
  };
  let photo: boolean | null = null;
  if (typeof b.photo === 'string' && b.photo.startsWith('data:image/')) {
    try { const { uploadTicketPhotoFromDataUrl } = await import('@/lib/maintenance-server'); const up = await uploadTicketPhotoFromDataUrl(tenantId, ref.id, b.photo); if (up.url) ticket.photoUrls = [up.url]; photo = !!up.url; } catch { photo = false; }
  }
  await ref.set(ticket);
  // Who hears about it: the person chosen for this kind, told on their own (a text, or an email when they have no
  // phone or the text can't go). What the note says is what happened.
  const chosen = routeOf(tenant, kind); const w: any = chosen ? workers.find((x: any) => x.id === chosen) : null;
  let sentTo: string | null = null; let why = '';
  const notes: any[] = []; const patch: any = {};
  if (w && w.active !== false) {
    const first = String(w.name || 'them').split(/\s+/)[0]; let told: 'sms' | 'email' | null = null;
    try {
      const base = linkOrigin(tenant, req.nextUrl.origin).replace(/\/+$/, '');
      const link = base && w.token ? ` Details and to answer: ${base}/maintain/${tenantId}?t=${w.token}` : '';
      const soon = priority === 'urgent' ? ' It stops work.' : priority === 'high' ? ' It needs looking at today.' : '';
      const words = `A problem was reported: "${ticket.title}"${where ? ` at ${where}` : ''}.${soon}${link}`;
      const { smsConfigured, sendTenantSms } = await import('@/lib/sms');
      if (w.phone && smsConfigured()) { const r = await sendTenantSms(db, tenantId, w.phone, words, w.email ? { email: w.email, subject: 'A problem was reported' } : undefined, { kind: 'maintenance_report', recipientType: 'maintenance', recipientId: w.id, recipientName: w.name || null }); if (r.ok) told = r.via === 'email' ? 'email' : 'sms'; }
      else if (w.email) { const { sendNotification } = await import('@/lib/notify'); const r: any = await sendNotification(db, { tenantId, channel: 'email', to: w.email, subject: 'A problem was reported', text: words, kind: 'maintenance_report', recipientType: 'maintenance', recipientId: w.id, recipientName: w.name || null } as any); if (r?.ok) told = 'email'; }
    } catch { told = null; }
    if (told) {
      Object.assign(patch, { assigneeId: w.id, assigneeName: w.name || first, assignNotifiedFor: w.id, routedAt: now, routedTo: w.id, answerBy: respondByFor(priority, now, rules) });
      notes.push({ at: now, by: 'Automatic', byType: 'system', note: `${first} was ${told === 'sms' ? 'texted' : 'emailed'} on their own. Your setting sends ${kindLabel(kind)} to ${first}.` });
      sentTo = first;
    } else { why = `${first} is chosen for ${kindLabel(kind)} but couldn’t be reached by text or email, so it waits for a manager.`; notes.push({ at: now, by: 'Automatic', byType: 'system', note: why }); }
  } else if (w) {
    why = `${String(w.name || 'The person chosen').split(/\s+/)[0]} is chosen for ${kindLabel(kind)} but is switched off, so it waits for a manager.`; notes.push({ at: now, by: 'Automatic', byType: 'system', note: why });
  } else {
    why = `No one is set up for ${kindLabel(kind)}, so it waits for a manager.`; notes.push({ at: now, by: 'Automatic', byType: 'system', note: why });
  }
  await ref.set({ ...patch, updates: FieldValue.arrayUnion(...notes), pending: FieldValue.delete(), updatedAt: new Date().toISOString() }, { merge: true });
  if (!sentTo) {
    // (No one told: rotation, when the business hands work out in turn.)
    try { const { autoAssignTicket } = await import('@/lib/maintenance-server'); const r = await autoAssignTicket(db, tenantId, ref.id, { title: ticket.title, boothName: where, priority }, req.nextUrl.origin); if (r) { sentTo = String(r.assigneeName).split(/\s+/)[0]; why = ''; } } catch { /* waits for a manager */ }
  }
  await logAuditAdmin(db, tenantId, { action: 'maintenance.reported', targetType: 'ticket', targetId: ref.id, summary: `Reported from Today: ${ticket.title}`, actor: { type: 'user', id: a.uid, name: by } }).catch(() => null);
  return j({ ok: true, ticketId: ref.id, sentTo, why: why || null, ...(photo !== null ? { photo } : {}), kind: TICKET_CATEGORIES.find((c) => c.value === kind)?.label || 'Other' });
}
