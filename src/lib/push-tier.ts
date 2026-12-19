// src/lib/push-tier.ts — which kinds of alert can buzz a phone at all (shared by the sender and people's settings).
/** WHICH NOTIFICATIONS BUZZ A PHONE. Everything still appears in the app's notification list; this only decides the
 *  buzz. 'now' = someone needs to act in minutes · 'today' = needs attention today · anything not listed is quiet
 *  (reports, receipts, "for your records") — so phones never get noisier by accident when a new type is added. */
// Never here, on purpose: guest_approaching (lib/arrival-alerts), the quiet note that a guest is close, guest_parked and
// guest_help_quiet (lib/arrival-steps-server: parked, or asked for help while you're with a client). They must not buzz
// whoever is with a client.
export const PUSH_TIER: Record<string, 'now' | 'today'> = {
  // Front desk & visits — a person is waiting
  walk_in_assigned: 'now', guest_help: 'now', visit_cancelled: 'now', visit_moved: 'now', visit_added: 'now', visit_removed: 'now', appointment_assigned: 'now', renter_arrived: 'now', guest_arrived: 'now', front_door: 'now', curbside_here: 'now', guest_running_late: 'now', late_choice: 'now',
  clock_reminder: 'now', shift_no_show: 'now', timeclock: 'now',
  suspected_no_show: 'now', no_show_escalation: 'now', appointment_overdue: 'now', addon_handoff: 'now', escalation: 'now',
  provider_delay_reply: 'now', disruption_reply: 'now', cover_request: 'now', provider_ask: 'now', provider_offer_reply: 'now', change_request: 'now',
  // Station Assist & lounge
  assist: 'now', assist_escalation: 'now', floor_assist: 'now',
  // The dish pit and the barback (lib/back-calls-server, lib/dish-server)
  back_call_waiting: 'now', dish_machine_out: 'now', bar_running_out: 'today',
  table_ask: 'now', food_ready: 'now', table_seated: 'now', table_given: 'now', kitchen_call: 'now', kitchen_note: 'now',
  // Housekeeping — stations, kits, cleansing, sterilising, laundry, delays
  turnover_due: 'now', turnover_escalation: 'now', kit_timer: 'now', kit_cleansed: 'now', contact_reached: 'now', cycle_done: 'now', linen_timer: 'now', kit_none_usable: 'now', kit_short: 'now', visit_delay: 'now', delay_affects_you: 'now',
  // Clients reaching out
  sms: 'now', client_message: 'now', email_in: 'today', sms_escalation: 'now', sms_escalation_unassigned: 'now', call_message: 'now', call_reply: 'now',
  // The team
  staff_message: 'now', pay_question: 'today', case_safety: 'now', case_new: 'now', case_yours: 'today', case_approval: 'now', case_redo: 'now', case_reopened: 'now', case_late: 'now', conduct_report: 'now', case_check_back: 'today', case_report: 'today', case_hint: 'now', gift_alert: 'today', refund_on_way: 'now', refund_near: 'now', refund_choice: 'today', pay_question_update: 'now', shift_changed: 'now', clock_fix: 'today', clock_fix_approved: 'today', clock_fix_declined: 'today', shoutout: 'today', staff_details: 'today', approval_request: 'now', pin_reset: 'now', test: 'now',
  swap_request: 'today', request_approved: 'today', request_denied: 'today', day_off_approved: 'today', swap_approved: 'today', schedule_published: 'today', task: 'today',
  // Booth rental
  booth_reservation: 'today', booth_tour: 'today', booth_application: 'today', booth_no_show: 'today', renter_leave: 'today', renter_document: 'today',
  renter_concern: 'today', renter_message: 'today', renter_swap: 'today', credential: 'today', rent_late: 'today', renter_barred: 'today', tour_followup: 'today',
  // Online orders (lib/order-alerts)
  orders_cutoff: 'now', orders_missed: 'now', orders_big_day: 'today', orders_fast: 'today',
  // A money moment worth the owner's look (lib/activity-server); money_look_quiet waits in the app.
  money_look: 'now',
  // A car in the drive-thru past the business's limit, for the shift lead (lib/speed-server checkLongWaits).
  drive_wait: 'now',
  drive_codes: 'now',
  // Family plans (lib/life-reminders): time to leave and a moved plan buzz right away; the morning and evening notes
  // are for today. Sent only to the person's own phones, never through the business's notification list.
  family_leave: 'now', family_changed: 'now', family_morning: 'today', family_evening: 'today', family_budget: 'today',
  // Other tools
  event_invoice_overpaid: 'today', event_invoice_refunded: 'today',
  // Food cost (lib/price-creep-server): a delivery that pushed a dish over the business's aim
  price_moved: 'today',
  // The inspection binder (lib/food-safety-server): a reading outside its limit or a cooling batch past its mark; a
  // certificate or permit about to run out
  food_safety: 'now', permit_due: 'today',
  school_tour: 'today', quote_accepted: 'today', quote_declined: 'today', quote_revision: 'today', maintenance: 'today', maintenance_collision: 'today',
  membership_payment_failed: 'today', payroll_draft: 'today', waitlist_join: 'today', appointment: 'today', user: 'today',
};
