// src/app/api/cron/family-reminders/route.ts — FAMILY REMINDERS (every 5 minutes, Vercel Cron + CRON_SECRET).
// For each person with a linked family calendar: the morning note and the night-before note at the times they chose,
// and the buzz when it's time to leave (lib/life-reminders). A moved plan is told by the hourly calendar read.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { recordCronRun } from '@/lib/cron-heartbeat';
import { runReminders } from '@/lib/life-reminders-server';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ ok: false }, { status: 401 });
  const startedAt = new Date().toISOString();
  const r = await runReminders(getAdminDb(), { budgetMs: 90000 });
  await recordCronRun('family-reminders', { startedAt, people: r.people, sent: r.sent, held: r.held });
  return NextResponse.json({ ok: true, ...r });
}
