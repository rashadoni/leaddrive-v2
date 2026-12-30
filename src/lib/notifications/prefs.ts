import { ATTENDANCE_EXPLANATION_NOTIFICATION_KIND } from "@/lib/mtm/attendance-explanation-notification"
import { PERSONNEL_CERTIFICATE_NOTIFICATION_KIND, PERSONNEL_DEADLINE_NOTIFICATION_KIND, PERSONNEL_FILE_NOTIFICATION_KIND, PERSONNEL_HIRING_NOTIFICATION_KIND } from "@/lib/mtm/personnel-notices"
import { MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_KIND } from "@/lib/mtm/attendance-installation-notification"
import { MTM_ATTENDANCE_RISK_NOTIFICATION_KIND } from "@/lib/mtm/attendance-risk-notification"
import { MTM_ATTENDANCE_REQUEST_NOTIFICATION_KIND } from "@/lib/mtm/attendance-request-notification"
/**
 * Notification preference types and the push-decision helper — pure functions,
 * no DB, no React.
 *
 * Preference storage lives in UserPreference.data (JSON column). This module
 * only defines the shape and the shouldPush predicate used by both the
 * backend push block and the toast gate in the bell component.
 */
import { MTM_LOCATION_REQUEST_NOTIFICATION_KIND } from "@/lib/mtm/customer-location-request-notification"
import { MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_KIND, MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_KIND } from "@/lib/mtm/client-request-notification"
import { MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_KIND } from "@/lib/mtm/contact-create-request-notification"
import { PUBLIC_CALENDAR_NOTIFICATION_KIND } from "@/lib/mtm/az-calendar-notification"
import { WHATSAPP_KEY_DEAD_NOTIFICATION_KIND } from "@/lib/whatsapp-number-notice"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Per-user notification preferences keyed by section name.
 *
 * { [section]: { push: boolean; types?: Record<kind, boolean> } }
 *
 * Missing section → DEFAULT_SECTION_PUSH applies.
 * Missing kind override → defaults to true (all kinds on within the section).
 */
export type NotificationPrefs = Record<
  string,
  { push: boolean; types?: Record<string, boolean> }
>

// ---------------------------------------------------------------------------
// DEFAULT_SECTION_PUSH
// ---------------------------------------------------------------------------

/**
 * Default push setting per section when the user has no stored preference.
 *
 * true  → CRM, Support (high-signal sections; users expect immediate alerts)
 * false → everything else (lower-signal; users typically opt-in consciously)
 *
 * Sections not listed here default to false (handled in shouldPush).
 */
export const DEFAULT_SECTION_PUSH: Record<string, boolean> = {
  CRM: true,
  "Contracts Control": true,
  Support: true,
  Marketing: false,
  Finance: false,
  // Every procurement notice asks someone to act — approve an order, call a late
  // supplier, check a purchase the deal changed under — and the module was built to
  // tell its people with a push (docs/sales-procurement/README.md, 6.3). Few a day.
  Procurement: true,
  // The same for the workshop: your stage can start, work has stopped, the order is ready or late.
  Manufacturing: true,
  // A document waits for this very person, or one they sent was answered.
  "Signatures & Requests": true,
  Analytics: false,
  Communication: false,
  VoIP: false,
  "Route & Field": false,
  "Health Cloud": false,
  "Insurance Cloud": false,
  "Public Sector": false,
  "Media Cloud": false,
  "Energy & Utilities": false,
  Settings: false,
}

// ---------------------------------------------------------------------------
// KINDS_ON_UNLESS_SWITCHED_OFF
// ---------------------------------------------------------------------------

export const TASK_REMINDER_NOTIFICATION_KIND = "task.reminder"

/**
 * Kinds that do not follow their section's switch: each is on until the person
 * switches off that very kind.
 *
 * «Route & Field» is off by default — it carries order notices a manager opts
 * into. A field agent's request to move a customer's pin is not such a notice:
 * he may be standing at the customer's door, and a section nobody ever opened
 * the settings of would have swallowed it (owner, 2026-10-12: «оно должно быть
 * заметным… агент может быть рядом с клиентом, и чтоб долго не ждать»).
 */
export const KINDS_ON_UNLESS_SWITCHED_OFF: ReadonlySet<string> = new Set([
  "mtm.attendanceReminder.detected",
  MTM_LOCATION_REQUEST_NOTIFICATION_KIND,
  // A new-doctor request waited twelve days unseen (owner, 2026-10-20).
  MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_KIND,
  // A change to a doctor and a new client place wait for the same people (2026-12-20).
  MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_KIND,
  MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_KIND,
  MTM_ATTENDANCE_REQUEST_NOTIFICATION_KIND,
  MTM_ATTENDANCE_RISK_NOTIFICATION_KIND,
  MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_KIND,
  // An employee's explanation for being late or absent waits for a decision (2026-11-20).
  ATTENDANCE_EXPLANATION_NOTIFICATION_KIND,
  // An employee waits for a certificate; a trial or a contract ends in a month (2026-12-24).
  PERSONNEL_CERTIFICATE_NOTIFICATION_KIND,
  PERSONNEL_DEADLINE_NOTIFICATION_KIND,
  PERSONNEL_HIRING_NOTIFICATION_KIND,
  PERSONNEL_FILE_NOTIFICATION_KIND,
  // Once a year: next year's official holidays are waiting for an admin to add them.
  PUBLIC_CALENDAR_NOTIFICATION_KIND,
  // A reminder the person set for himself (inbox panel «Напомнить», 2026-11-15): a section
  // switched off by default must not swallow the one notice he asked for.
  TASK_REMINDER_NOTIFICATION_KIND,
  // A colleague called this very person with @ in a record's «Müzakirə» and waits for an answer; the Sales
  // section is off by default and would have swallowed it (src/lib/discussions/notify.ts).
  "deal.discussion_mention",
  "contract.discussion_mention",
  // An employee disagreed with an answer about their call and waits for a supervisor (owner 2026-12-21:
  // «Колокольчик и пуш»); the VoIP section is off by default (src/lib/call-quality/dispute-notice.ts).
  "call_quality.dispute",
  // The weekly report a manager switched on for these very people (src/lib/call-quality/weekly-report-run.ts).
  "call_quality.weekly_report",
  // Monday's letter about the money ahead, switched on for these very people (src/lib/finance/forecast/letter-run.ts).
  "cash_forecast.weekly",
  // Sent to the people named on «E-qaimə», who chose the phone there (src/lib/finance/e-qaime-auto).
  "e_qaime.new",
  "e_qaime.sign_in",
  // The night's check of the books found something, or did not come: switched on by the chief accountant for himself (src/lib/erp/express-check-night.ts).
  "erp_express_check.found",
  "erp_express_check.missed",
  // Goods run out sooner than new ones come: the card of an item promises to say it (src/lib/erp/supply-notice.ts).
  "erp_supply.order",
  "erp_reserve.ends",
  "erp_reserve.released",
  // The same of social monitoring (src/lib/social/report/mail.ts).
  "social.weekly_report",
  // «Narazı yazı çıxanda kimə deyək»: these very people were named to be told (src/lib/social/complaints.ts).
  "social.complaint",
  // A customer said they will complain (owner 2026-12-23): the people who lead must hear of it, and the VoIP section is
  // off by default (src/lib/call-quality/complaint-notice.ts).
  "call_quality.complaint",
  // «Клиент без ответа N минут»: the organization named this very person to be told (owner 2026-12-22);
  // the Communication section is off by default and would have swallowed it (src/lib/inbox/unanswered-alert).
  "inbox.unanswered",
  // Meta stopped accepting a WhatsApp number's key: codes and messages from it stop for everybody until an
  // administrator replaces it (owner 2026-12-22, after 28 hours nobody was told); the Settings section is off
  // by default (src/lib/whatsapp-key-watch.ts).
  WHATSAPP_KEY_DEAD_NOTIFICATION_KIND,
])

// ---------------------------------------------------------------------------
// shouldPush
// ---------------------------------------------------------------------------

/**
 * Decides whether a notification for (section, kind?) should produce an active
 * push (browser push + in-app toast) for the given prefs.
 *
 * Logic:
 *   onSection = prefs[section]?.push ?? DEFAULT_SECTION_PUSH[section] ?? false
 *   onKind    = kind ? (prefs[section]?.types?.[kind] ?? true) : true
 *   return onSection && onKind
 *
 * A kind in KINDS_ON_UNLESS_SWITCHED_OFF answers with onKind alone.
 *
 * Note: this function does NOT check access (canNotifySection). The caller is
 * responsible for ensuring the section is accessible before calling shouldPush.
 */
export function shouldPush(
  prefs: NotificationPrefs,
  section: string,
  kind?: string
): boolean {
  const onKind = kind ? (prefs[section]?.types?.[kind] ?? true) : true
  if (kind && KINDS_ON_UNLESS_SWITCHED_OFF.has(kind)) return onKind
  const onSection = prefs[section]?.push ?? DEFAULT_SECTION_PUSH[section] ?? false
  return onSection && onKind
}
