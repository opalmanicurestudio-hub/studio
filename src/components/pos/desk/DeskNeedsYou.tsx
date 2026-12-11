'use client';
// src/components/pos/desk/DeskNeedsYou.tsx — WHAT WAITS ON YOU, on the Front desk (design board L: "One Needs you list
// for Today and the Front desk"). The same list as on Today (components/today/useNeedsYou): the same cards, the same
// buttons, whose it is and Later. A card cleared here is cleared on Today, and the other way around. What Needs
// attention listed is here too (lib/desk-attention): a case's Decide opens it in Needs attention on this page.
import * as React from 'react';
import { useNeedsYou } from '@/components/today/useNeedsYou';
import { useRouter } from 'next/navigation';
import { NeedsYou, MarksContext, OpenHereContext } from '@/components/today/TodayView';
import { RUSH_HREF } from '@/lib/today-rush';

/** `openAttention` opens Needs attention, at one case when given its visit's id. */
export function DeskNeedsYou({ openAttention, onCount }: { openAttention: (caseId: string | null) => void;
  /** How many cards it's showing, for the desk's Needs you tab on a phone. */ onCount?: (n: number) => void }) {
  const ny = useNeedsYou('front desk');
  // A later start to tell stays in the running-behind strip above, which shows it with the rest of the delay. Money stays
  // on Today, away from a screen the whole desk (and sometimes a client) can see, except a sale the desk left open.
  const items = React.useMemo(() => ny.items.filter((it) => !it.id.startsWith('delay_') && (it.stream !== 'money' || it.id.startsWith('opencheck'))), [ny.items]);
  // (Cards a teammate is on aren't waiting on you, as Needs you's own count says.)
  const mine = items.filter((x) => !ny.marksCtx?.theirs(x.id)).length;
  React.useEffect(() => { onCount?.(mine); }, [mine, onCount]);
  const router = useRouter(); const startRush = ny.rush?.start;
  const openHere = React.useCallback((href: string) => {
    // (Rush mode, from its card: switched on for this device, then Today, which opens in it.)
    if (href === RUSH_HREF && startRush) { startRush(); router.push('/dashboard'); return true; }
    let u: URL; try { u = new URL(href, 'https://desk.local'); } catch { return false; }
    if (u.pathname !== '/pos') return false;
    const c = u.searchParams.get('case'); if (c) { openAttention(c); return true; }
    if (u.searchParams.get('attention') === '1') { openAttention(null); return true; }
    return false;
  }, [openAttention, startRush, router]);
  if (!items.length) return null;
  return (
    <MarksContext.Provider value={ny.marksCtx}>
      <OpenHereContext.Provider value={openHere}>
        <div className="mb-5">
          <NeedsYou items={items} pick="all" later={null} run={ny.run} empty="Nothing is waiting on you." />
        </div>
      </OpenHereContext.Provider>
    </MarksContext.Provider>
  );
}
