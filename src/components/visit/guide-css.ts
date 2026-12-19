// src/components/visit/guide-css.ts — the styles for turn-by-turn directions on the visit page (components/visit/Guide),
// on their own so the visit page's styles (VisitShell) can include them without loading Guide itself.
export const GUIDE_CSS = String.raw`
.v-guide{position:fixed;inset:0;z-index:95;overflow-y:auto;background:var(--paper,#fff);color:var(--ink);animation:vUp .28s cubic-bezier(.2,.8,.2,1) both;padding-bottom:env(safe-area-inset-bottom)}
.v-guide-turn{--guide-bg:var(--ink,#16171a);border-radius:22px;background:var(--ink,#16171a);color:var(--paper,#fff)}
.v-guide-pop{display:inline-flex;animation:vGuidePop .42s cubic-bezier(.2,.9,.3,1.3) both}
@keyframes vGuidePop{from{opacity:0;transform:scale(.6) rotate(-8deg)}to{opacity:1;transform:none}}
.v-guide-spin{width:28px;height:28px;border-radius:999px;border:3px solid rgb(255 255 255 / .25);border-top-color:currentColor;animation:vGuideSpin .9s linear infinite;flex:none}
@keyframes vGuideSpin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.v-guide,.v-guide-pop{animation:none}.v-guide-spin{animation-duration:2.4s}}`;
