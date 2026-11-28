// src/lib/say-ready.ts — A READY ORDER, SAID OUT LOUD on this device: "Dev, order C 12 is ready." (the letter apart from
// the number, so it's read as one). The counter's Call (app/(app)/counter) and rush mode's (components/today/RushMode).
export function sayReady(number: string, name: string | null | undefined) {
  try {
    const synth = window.speechSynthesis; if (!synth) return;
    const spoken = String(number).replace(/^([A-Z])(\d+)$/, '$1 $2');
    synth.cancel(); synth.speak(new SpeechSynthesisUtterance(`${name ? `${name}, ` : ''}order ${spoken} is ready.`));
  } catch { /* no voice on this device */ }
}
