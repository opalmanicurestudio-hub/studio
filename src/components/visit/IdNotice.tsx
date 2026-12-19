// src/components/visit/IdNotice.tsx — ON A GUEST'S MENU: SOMETHING ONLY FOR ADULTS (lib/id-age). Said before they order,
// so they know their ID is checked as it's brought to them (api/kitchen 'deliver'), not refused at the table.
import * as React from 'react';

export function IdNotice({ min, compact = false }: { min: number; compact?: boolean }) {
  if (!min) return null;
  const icon = (
    <svg className="shrink-0" width={compact ? 14 : 18} height={compact ? 14 : 18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="12" r="2.5" /><path d="M14 10h4M14 14h3" /></svg>);
  if (compact) return <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold" style={{ background: '#f3f3f5', color: '#16171a' }}>{icon}{min}+</span>;
  return (
    <p className="teach-fade flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-[14px] leading-snug" style={{ background: '#f3f3f5', color: '#16171a' }}>
      <span className="mt-0.5">{icon}</span>
      <span>For guests {min} and over. Have your ID ready: it’s checked when this is brought to you.</span>
    </p>);
}
