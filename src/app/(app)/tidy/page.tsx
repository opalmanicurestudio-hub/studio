'use client';
// src/app/(app)/tidy/page.tsx — Tidy my day isn't its own page anymore (design boards L and M). Tidying a day opens
// from the Calendar (components/tidy/TidySheet), and what happens when a gap opens is in Automations
// (components/tidy/GapSettings). Old links and notes land on the Calendar with the same provider and day.
import * as React from 'react';
import { useRouter } from 'next/navigation';

export default function TidyPage() {
  const router = useRouter();
  React.useEffect(() => {
    let staff = 'me'; let date = '';
    try { const q = new URLSearchParams(window.location.search); const st = q.get('staff'); const dt = q.get('date');
      if (st && /^[A-Za-z0-9_-]{1,120}$/.test(st)) staff = st; if (dt && /^\d{4}-\d{2}-\d{2}$/.test(dt)) date = dt; } catch { /* today, for you */ }
    router.replace(`/planner?tidy=${encodeURIComponent(staff)}${date ? `&date=${date}` : ''}`);
  }, [router]);
  return <p className="p-8 text-[14px]" style={{ color: 'hsl(var(--muted-foreground))' }}>Opening the Calendar…</p>;
}
