// src/app/api/cron/hq/route.ts
//
// DAILY — HQ's onboarding helper.
//
// For every business in its first 30 days that hasn't finished setting up:
// work out its NEXT step and send the owner one friendly, specific email
// about it — at most twice per step, three days apart. Businesses still stuck
// after two nudges are listed in a short daily digest to you (with open help
// requests), so a person steps in exactly when automation hasn't worked.

import { admissionsDaily } from '@/lib/academy-decisions';
import { remindDueSoon } from '@/lib/academy-assign';
import { announceDateReleases } from '@/lib/academy-modules';
import { sweepJourney } from '@/lib/academy-journey';
import { chargeDueInstallments } from '@/lib/academy-admissions';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { recordCronRun } from '@/lib/cron-heartbeat';
import { refuseCron } from '@/lib/cron-auth';
import { signals, ownersLastSignIn } from '@/lib/hq-signals';
import { setupScore } from '@/lib/hq-health';
import { linkOrigin } from '@/lib/app-origin';
import { resolveFromAddress } from '@/lib/notify';
import { platformEmail, PLATFORM_NAME } from '@/lib/email-template';
import { platformAdminEmails } from '@/lib/platform-admin';
import { computeMetrics } from '@/lib/hq-metrics';
import { syncStripeMonth, monthKey } from '@/lib/hq-finance';
import { billTextOverage } from '@/lib/billing';
import { sweepAcademy } from '@/lib/academy-compliance';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const DAY = 86400000;

// Each nudge: the subject, the heading, what to do and why, and the button that does it.
type Nudge = { subject: string; title: string; body: string; cta: { label: string; url: string } };
const NUDGE: Record<string, (biz: string, base: string, id: string) => Nudge> = {
  active: (biz, base) => ({ subject: `${biz} is one step from ready`, title: `${biz} is one step from ready`, body: `Your ${PLATFORM_NAME} is set up. It just needs you to choose your tools and step inside.`, cta: { label: 'Finish setting up', url: `${base}/subscriptions` } }),
  services: (biz, base) => ({ subject: `Add your services to ${biz}`, title: 'Add your services', body: 'Your booking page needs something to book. Add your services, with a name, a length and a price. It takes a few minutes.', cta: { label: 'Add your services', url: `${base}/services` } }),
  stripe: (biz, base) => ({ subject: `Get paid through ${biz}`, title: 'Connect payments', body: 'Connect payments so clients can pay deposits and you can check out in seconds. Money goes straight to your own Stripe account.', cta: { label: 'Connect payments', url: `${base}/settings` } }),
  clients: (biz, base) => ({ subject: `Bring your clients into ${biz}`, title: 'Bring your clients in', body: 'Add or import your clients so reminders, rebooking nudges and history all work from day one.', cta: { label: 'Add your clients', url: `${base}/clients` } }),
  team: (biz, base) => ({ subject: `Invite your team to ${biz}`, title: 'Invite your team', body: 'Add your team so they each have their own schedule, and bookings go to the right person.', cta: { label: 'Add your team', url: `${base}/staff` } }),
  booking: (biz, base, id) => ({ subject: 'Share your booking page', title: 'Share your booking page', body: 'Everything’s ready, so now clients can book. Put this link in your Instagram bio or on your website, or send it to a regular.', cta: { label: 'Open your booking page', url: `${base}/book/${id}` } }),
};

async function email(to: string, subject: string, text: string, replyTo?: string, html?: string) {
  if (!process.env.RESEND_API_KEY) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: resolveFromAddress(), to, ...(replyTo ? { reply_to: replyTo } : {}), subject, text, ...(html ? { html } : {}) }) });
    return r.ok;
  } catch { return false; }
}

export async function GET(req: NextRequest) {
  // Only the scheduler, holding the secret. No secret set: nobody.
  const refused = refuseCron(req); if (refused) return refused;
  void recordCronRun('hq');
  const db = getAdminDb();
  const now = Date.now();
  const base = linkOrigin(null, req.nextUrl.origin);
  const admin = platformAdminEmails()[0];
  const recent = new Date(now - 30 * DAY).toISOString();
  const snap = await db.collection('tenants').where('createdAt', '>=', recent).limit(300).get();
  const tenants = snap.docs.map((d: any) => ({ id: d.id, ...(d.data() as any) })).filter((t: any) => !t.accessLocked && t.subscriptionStatus !== 'cancelled');
  const owners = await ownersLastSignIn(Array.from(new Set(tenants.map((t: any) => t.userId).filter(Boolean))) as string[]);
  const sent: string[] = []; const stuck: string[] = [];

  for (const t of tenants) {
    if (Date.now() - now > 50000) break;
    const o = owners[t.userId]; if (!o?.email) continue;
    const s = await signals(db, t, o.lastSignIn);
    if (s.ageDays < 1) continue;                       // give them a day
    const next = setupScore(s).next; if (!next || !NUDGE[next.key]) continue;
    const ref = db.doc(`platformNudges/${t.id}_${next.key}`);
    const n = ((await ref.get()).data() as any) || { count: 0 };
    const since = n.lastAt ? (now - new Date(n.lastAt).getTime()) / DAY : 99;
    if (n.count >= 2) { if (since >= 3) stuck.push(`${t.name || t.id} — stuck on “${next.label}” (${s.ageDays} days in) · ${base}/admin/tenants/${t.id}`); continue; }
    if (since < 3) continue;
    const m = NUDGE[next.key](t.name || 'your business', base, t.id);
    const first = String(o.email).split('@')[0];
    const mail = platformEmail({ eyebrow: 'Setup', title: m.title, lines: [`Hi ${first},`, m.body, 'Stuck, or have a question? Just reply. A real person reads every message.'], cta: m.cta, signoff: ['Kind regards,', PLATFORM_NAME] });
    const ok = await email(o.email, m.subject, mail.text, admin, mail.html);
    if (ok) { await ref.set({ tenantId: t.id, step: next.key, count: (n.count || 0) + 1, lastAt: new Date().toISOString() }, { merge: true }); sent.push(`${t.name}: ${next.key}`); }
  }

  // The daily digest to you — only when there's something to act on.
  const open = await db.collection('platformTickets').where('status', 'in', ['open', 'waiting_on_us']).limit(100).get().then((r: any) => r.size).catch(() => 0);
  const to = process.env.LEADS_NOTIFY_EMAIL || admin;
  if (to && (stuck.length || open)) {
    await email(to, `HQ today: ${stuck.length} stuck · ${open} help request${open === 1 ? '' : 's'} waiting`,
      `${stuck.length ? `Still stuck after two nudges:\n${stuck.map((x) => `• ${x}`).join('\n')}\n\n` : ''}${open ? `${open} help request${open === 1 ? '' : 's'} waiting on you: ${base}/admin/support\n\n` : ''}Nudges sent today: ${sent.length}\n\nHQ: ${base}/admin/tenants`);
  }
  // Academy records: close abandoned online sessions, flag missing clock-outs.
  try { await sweepAcademy(); } catch { /* retried tomorrow */ }
  try { await announceDateReleases(); } catch { /* retried tomorrow */ }
  try { await remindDueSoon(); } catch { /* retried tomorrow */ }
  // Admissions: offer reminders and expiry (seats go to the waitlist), missing-document nudges.
  try { await admissionsDaily((t) => linkOrigin(t, req.nextUrl.origin)); } catch { /* retried tomorrow */ }
  // Student journey: risk scores, progress checks, Monday digest to schools.
  try { await sweepJourney(); } catch { /* retried tomorrow */ }
  // Tuition instalments due today (autopay on the card saved at the down payment).
  try { await chargeDueInstallments(); } catch { /* retried tomorrow */ }

  // Today's numbers for HQ → Insights (every figure gets a trend).
  let metrics = false;
  try { await computeMetrics(); metrics = true; } catch { /* Insights can refresh by hand */ }
  // Today's money from Stripe for HQ → Finance (and last month, for its first days).
  if (process.env.STRIPE_SECRET_KEY) {
    const d = new Date();
    try { await syncStripeMonth(monthKey(d)); if (d.getUTCDate() <= 3) await syncStripeMonth(monthKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)))); } catch { /* Finance can sync by hand */ }
    // Early each month: texts over the allowance go on each paying business's next invoice (once).
    if (d.getUTCDate() <= 3) { try { await billTextOverage(monthKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)))); } catch { /* retried tomorrow */ } }
  }
  return NextResponse.json({ ok: true, nudged: sent, stuck: stuck.length, openTickets: open, metrics });
}
