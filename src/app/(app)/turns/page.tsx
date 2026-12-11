'use client';
// src/app/(app)/turns/page.tsx — TURNS (canvas TM-02): the day's turn sheet for managers and the front desk. The page is
// components/turns/TurnsView, which the front desk also opens over the line from its turns rail (canvas DK-01, D3).
import { TurnsView } from '@/components/turns/TurnsView';

export default function TurnsPage() {
  return <TurnsView />;
}
