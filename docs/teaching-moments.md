# Teaching moments: icons, motion and the reason why

Whenever the app explains a rule, a fee or a choice, to a client or to the business, it is a teaching moment, not a notice. The person should come away understanding the policy, not just that they agreed to it. Every screen does this the same way, with the shared pieces in `src/components/teach/Teach.tsx`.

## The three pieces

1. **An icon that names the idea.** The same idea always gets the same icon, everywhere (`TEACH_ICONS`):

   | Idea | Icon |
   |---|---|
   | The grace time, anything about timing | clock |
   | A fee, an amount owed | receipt |
   | An adjusted service, anything removed, a partial cancellation | scissors |
   | A new time, changing or canceling | calendar |
   | A missed visit | calendar-x |
   | A courtesy waiver, a credit | gift |
   | Past a limit | hourglass |
   | A promise the business keeps | shield |
   | Someone has been told | bell |
   | Another provider | person |
   | The reason why | info |

   Icons sit in a soft tile (`TeachIcon`; on client pages `PubIcon`, in the business's own colors and mood) and are decorative: the words beside them always say the same thing.

2. **The plain reason why** (`WhyNote`; on client pages `PubWhy`), said where the rule meets the person, in the voice of docs/message-voice.md: "Why there's a late fee: your time was held for you, and it went unused while we waited." Explain the purpose, never "per the policy you agreed to".

3. **Motion only where it shows what just changed.** A check that pops in when something is settled (`teach-pop`), a summary that fades in when a setting changes it (`teach-fade`), time moving on a line when a visit shifts. Motion runs once and stops at its finished state. With reduced motion turned on, the finished state shows straight away (globals.css). Never motion for decoration, and never on a loop in the app.

## Words that stay the same

- A waiver a client can use themselves is always a **courtesy waiver**, offered in one tick row with the gift icon: "Life happens: you have 1 courtesy waiver left (every 6 months). Use one, and there’s no fee." Say what it does when it does something else ("the fee is 50% less", "your deposit moves to a new booking").
- A fee block names the fee in its first line ("Our $15.00 rescheduling fee applies"), says when it's charged, then gives the reason in its own "Why there’s a fee" note. With a courtesy waiver ticked, the block turns green and says "No fee this time".

## Privacy

A client only ever sees their own visit. Other people's time shows as booked, with no name, no service and no time. Never a next client's name or details, on any client screen or message.

## Where it applies

Every client-facing screen follows this, wherever there's a rule, a fee, a choice or a change to explain: the booking page and booking flow, the visit link, changing or canceling, paying, the walk-in line and waitlist, receipts and anything else a client sees. Clean and visually strong: one clear idea per block, an icon that names it, the reason in plain words, generous space, and nothing decorative competing with it. Business-facing screens use the same pieces when they explain a policy. The running-late policy (board RP-04) is the reference.
