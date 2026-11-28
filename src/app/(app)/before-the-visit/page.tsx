'use client';
// src/app/(app)/before-the-visit/page.tsx — Before the visit is the Front desk's Coming up tab now (design board L;
// components/before/BeforeTheVisit). Old links and bookmarks open it there.
import * as React from 'react';
import { useRouter } from 'next/navigation';

export default function BeforeTheVisitMoved() {
  const router = useRouter();
  React.useEffect(() => { router.replace('/pos?tab=coming'); }, [router]);
  return <p className="p-8 text-[14px]" style={{ color: 'hsl(var(--muted-foreground))' }}>Opening Coming up on the Front desk…</p>;
}
