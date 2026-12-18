// src/app/api/version/route.ts — which release the server is running, so a page left open (a phone on the home screen,
// a tab kept all day) can tell a newer one is out and offer to reload. Public: it's the release's commit id, nothing else.
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ version: String(process.env.VERCEL_GIT_COMMIT_SHA || '') }, { headers: { 'Cache-Control': 'no-store' } });
}
