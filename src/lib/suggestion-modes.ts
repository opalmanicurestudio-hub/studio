// src/lib/suggestion-modes.ts — HOW EACH SUGGESTION RUNS (board QA-01, "How each one runs"). Pure, client and server
// safe. The suggestions on Waiting on you (lib/suggestions) each run one of three ways, chosen in Settings, Messages:
//   • By hand (the default for every one): the card opens the visit with the message ready to change and send.
//   • With approval: the message is on the card, exactly as it would go; one tap sends it (or change it first).
//   • On its own: it's sent for you when it's time (lib/suggestion-tick, every few minutes) and noted on the visit; until
//     then the card offers to send it now.
// Only "Where are you?" and "Your visit is at risk" can go on their own: who waits outside, and who's ready to come in,
// are calls made by someone in the room, and an earlier time is one you pick. Nothing runs on its own unless the business
// turns it on. Saved on the business as suggestionRuns.

export type RunMode = 'hand' | 'approve' | 'auto';
export type SuggestionKey = 'where_are_you' | 'at_risk' | 'wait_outside' | 'back_in' | 'earlier';

export const SUGGESTION_RUNS: { key: SuggestionKey; when: string; does: string; modes: RunMode[]; why?: string }[] = [
  { key: 'where_are_you', when: 'A client isn’t here yet', does: 'Ask where they are', modes: ['hand', 'approve', 'auto'] },
  { key: 'at_risk', when: 'Their grace time is ending', does: 'Tell them the visit is at risk', modes: ['hand', 'approve', 'auto'] },
  { key: 'wait_outside', when: 'The waiting area is full', does: 'Ask them to wait outside', modes: ['hand', 'approve'], why: 'Never on its own: who goes outside is a call made in the room.' },
  { key: 'back_in', when: 'Someone waiting outside can come in', does: 'Tell them you’re ready', modes: ['hand', 'approve'], why: 'Never on its own: only someone there knows you’re ready.' },
  { key: 'earlier', when: 'A provider finishes early', does: 'Offer to come earlier', modes: ['hand'], why: 'Always by hand, since you pick the earlier time.' },
];

export const RUN_WORDS: Record<RunMode, { label: string; help: string }> = {
  hand: { label: 'By hand', help: 'The card opens the visit with the message ready to change and send.' },
  approve: { label: 'With approval', help: 'The message is on the card as it would go. One tap sends it, or change it first.' },
  auto: { label: 'On its own', help: 'Sent for you within a few minutes of the moment, and noted on the visit. The card can send it sooner.' },
};

/** How this suggestion runs here: the business's choice when it's one this suggestion allows, else by hand. */
export function runModeOf(tenant: any, key: SuggestionKey): RunMode {
  const row = SUGGESTION_RUNS.find((r) => r.key === key); const v = String(tenant?.suggestionRuns?.[key] || '') as RunMode;
  return row && row.modes.includes(v) ? v : 'hand';
}

/** The suggestions that go on their own here (lib/suggestion-tick reads nothing when there are none). */
export const autoRuns = (tenant: any): ('where_are_you' | 'at_risk')[] => (['where_are_you', 'at_risk'] as const).filter((k) => runModeOf(tenant, k) === 'auto');
