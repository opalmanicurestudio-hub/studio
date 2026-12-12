'use client';
// OpenFirstSheet — the sheet a message opens in, where a screen has no drawer of its own (board MS-01): from the bottom on
// a phone, in the middle on a larger screen. Built on the app's dialog layer, so opened from inside another sheet (a
// visit) or a front desk drawer it sits on top and owns the taps, the focus and Escape; Escape closes only it (it stops
// there, so a front desk drawer listening on the window stays open), and focus goes back where it came from.
import React from 'react';
import * as D from '@radix-ui/react-dialog';

export function OpenFirstSheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <D.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[90] bg-black/40" />
        <D.Content aria-describedby={undefined} onEscapeKeyDown={(e) => e.stopPropagation()}
          className="fixed inset-x-0 bottom-0 z-[91] mx-auto max-h-[92vh] w-full max-w-[560px] overflow-y-auto rounded-t-3xl bg-background p-5 text-foreground outline-none sm:bottom-auto sm:left-1/2 sm:right-auto sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl">
          <div className="mb-3 flex items-center justify-between gap-3"><D.Title className="text-[16px] font-semibold">{title}</D.Title>
            <D.Close className="min-h-11 px-3 text-[14px] font-semibold text-muted-foreground">Close</D.Close></div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
