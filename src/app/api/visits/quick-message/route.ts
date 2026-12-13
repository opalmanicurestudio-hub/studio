// src/app/api/visits/quick-message/route.ts — QUICK MESSAGES from a visit's tiles and the cards on Waiting on you (board
// QA-01, lib/quick-message): "Where are you?" to a client who isn't here yet, "Ready for you" to one who's checked in and
// waiting, "Your visit is at risk" as the grace time runs out, "Our waiting area is full" asking someone here to wait
// outside, and a message someone on the team writes themselves. Signed-in team only, and only someone whose role may send
// that kind (lib/permissions "messages.timing" for the business's own messages, "messages.written" for their own words;
// the owner always). The sending itself is lib/quick-send-server, which the suggestions that go on their own share.
//   { preview: true }                → the message as it would go, what the client can get and how they like to hear
//   { text, channels? }              → sent as it was left, by text, email or both as chosen
//   {}                               → the saved wording, the way they like to hear
// POST { tenantId, appointmentId, kind: 'where_are_you' | 'ready_for_you' | 'at_risk' | 'wait_outside' | 'full_visit' | 'custom', preview?, text?, channels? }
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { actorMay } from '@/lib/permissions';
import { quickSend } from '@/lib/quick-send-server';
import { QUICK_MESSAGE_KINDS, type QuickMessageKind } from '@/lib/quick-message';

export const dynamic = 'force-dynamic';
const bad = (reason: string, status = 400) => NextResponse.json({ ok: false, reason, error: reason }, { status });

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80); const id = String(b.appointmentId || '').slice(0, 80); const kind = String(b.kind || '') as QuickMessageKind;
  if (!tenantId || !id || !QUICK_MESSAGE_KINDS.includes(kind)) return bad('Missing details.');
  const auth: any = await verifyStaffActor(req, tenantId).catch(() => null);
  if (!auth?.ok) return bad('Please sign in again.', 401);
  const actor = auth.actor || {};
  // Which messages a role may send is the owner's choice (lib/permissions): timing ones, or their own words.
  if (!actorMay(actor, kind === 'custom' ? 'messages.written' : 'messages.timing')) return bad('Your role doesn’t allow sending this message. Please ask the owner.', 403);
  const r = await quickSend(getAdminDb(), { tenantId, id, kind, actor, origin: req.nextUrl.origin, preview: b.preview === true, text: b.text, channels: b.channels });
  return NextResponse.json(r.body, { status: r.status });
}
