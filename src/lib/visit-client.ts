'use client';
// src/lib/visit-client.ts — open a visit's ticket from anywhere (the host lives in the app shell), and let the page
// you're on offer its own actions to the ticket (the POS: take payment, cancel / no-show, booking details).
/** Close whichever visit is open (the full sheet opening over the front desk, so nothing stays open underneath it). */
export function closeVisit() { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('cf:close-visit')); }
export function openVisit(appointmentId: string) { if (typeof window !== 'undefined' && appointmentId) window.dispatchEvent(new CustomEvent('cf:open-visit', { detail: { appointmentId } })); }
export interface VisitActions { checkout?: (id: string) => void; cancel?: (id: string) => void; details?: (id: string) => void; bookNext?: (id: string, clientId?: string | null, serviceId?: string | null) => void;
  /** Finished: the provider's review on this page, then ready to pay (the front desk). False when it couldn't. */ finish?: (id: string) => boolean | void;
  /** How far from the right edge a visit should open, to keep something beside it in view (the desk's turns rail). */ inset?: () => number }
export function registerVisitActions(a: VisitActions) { if (typeof window === 'undefined') return () => {}; (window as any).cfVisitActions = a; return () => { if ((window as any).cfVisitActions === a) delete (window as any).cfVisitActions; }; }
export const visitActions = (): VisitActions => (typeof window !== 'undefined' ? (window as any).cfVisitActions || {} : {});
