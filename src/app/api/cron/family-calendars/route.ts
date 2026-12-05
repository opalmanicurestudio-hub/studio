// src/app/api/cron/family-calendars/route.ts — FAMILY CALENDARS READ AGAIN (hourly, Vercel Cron + CRON_SECRET).
// Each linked team, league or school calendar is read about once an hour, so a coach's change arrives on its own and
// the "Away" blocks your team sees move with it (lib/life-server). Telling you about a moved game comes with reminders.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { recordCronRun } from '@/lib/cron-heartbeat';
import { refreshDue } from '@/lib/life-server';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ ok: false }, { status: 401 });
  const startedAt = new Date().toISOString();
  const r = await refreshDue(getAdminDb(), { limit: 300 });
  await recordCronRun('family-calendars', { startedAt, read: r.read, failed: r.failed, moved: r.moved.length });
  return NextResponse.json({ ok: true, read: r.read, failed: r.failed });
}
