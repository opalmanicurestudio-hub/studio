// src/lib/block-reasons.ts — WHY TIME IS BLOCKED (canvas PL-08). The reason names a block on the calendar when nothing
// else is typed ("Lunch"), so blocked time reads as what it is instead of a locked box.
export type BlockReason = 'break' | 'lunch' | 'errand' | 'time_off' | 'closed' | 'other';
export const BLOCK_REASONS: [BlockReason, string][] = [['break', 'Break'], ['lunch', 'Lunch'], ['errand', 'Errand'], ['time_off', 'Time off'], ['closed', 'Closed'], ['other', 'Other']];
export const blockReasonLabel = (r?: string | null): string => (BLOCK_REASONS.find(([k]) => k === r) || [null, ''])[1];
