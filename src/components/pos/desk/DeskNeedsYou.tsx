'use client';
// src/components/pos/desk/DeskNeedsYou.tsx — WHAT WAITS ON YOU, on the Front desk (design board L: "One Needs you list
// for Today and the Front desk"). The same list as on Today (components/today/useNeedsYou): the same cards, the same
// buttons, whose it is and Later. A card cleared here is cleared on Today, and the other way around.
import * as React from 'react';
import { useNeedsYou } from '@/components/today/useNeedsYou';
import { NeedsYou, MarksContext } from '@/components/today/TodayView';

export function DeskNeedsYou() {
  const ny = useNeedsYou('front desk');
  // A later start to tell stays in the running-behind strip above, which shows it with the rest of the delay.
  const items = React.useMemo(() => ny.items.filter((it) => !it.id.startsWith('delay_')), [ny.items]);
  if (!items.length) return null;
  return (
    <MarksContext.Provider value={ny.marksCtx}>
      <div className="mb-5">
        <NeedsYou items={items} pick="all" later={null} run={ny.run} empty="Nothing is waiting on you." />
      </div>
    </MarksContext.Provider>
  );
}
