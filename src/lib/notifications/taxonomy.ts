/**
 * Notification taxonomy helpers — pure functions, no DB, no React.
 *
 * Bridges the entityType strings produced by createNotification() to the
 * nav-items section vocabulary (NAV_GROUP_ORDER) so the preferences system
 * and the access gate can work in terms of the 13 nav sections rather than
 * raw entityType strings.
 */
import { LEGACY_MODULE_MAP } from "@/lib/modules"
import { navItems, NAV_GROUP_ORDER } from "@/lib/nav-items"

// ---------------------------------------------------------------------------
// ENTITY_TO_MODULE
// ---------------------------------------------------------------------------

/**
 * Maps each notification entityType produced by createNotification() to the
 * corresponding navItem module. Every value MUST exist as a `module` field in
 * navItems — verified in unit tests.
 *
 * Notes on non-obvious mappings:
 * - "task"           → "tasks"       (navItem module, not "boards" — tasks module covers boards)
 * - "company"        → "core"        (companies nav items use module "core")
 * - "contact"        → "core"        (contacts nav items use module "core")
 * - "campaign"       → "campaigns"
 * - "invoice"        → "invoices"
 * - "bill", "payment_order", "finance" → "finance" (the treasury — Finance group, the right of /api/finance)
 * - "social_mention" → "social"      (Social Monitoring group — own module since the 2026-08-01 split)
 * - "briefing"       → "ai"          (AI daily briefing — gated by ai module)
 * - "budget_plan"    → "budgeting"   (Budget plan notifications — gated by budgeting module)
 * - "quote"          → "offers"      (CPQ quotes — Sales group; the `offers` right, as the quote routes)
 * - "complaint"      → "tickets"     (Complaint register lives under tickets module, Support group)
 * - "inbox_message"  → "omnichannel" (Inbound inbox messages — Communication group)
 * - "order"          → "mtm"         (MTM field orders — gated by mtm module, Route & Field group)
 * - "mtm_location_request" → "mtm"   («Клиент здесь» — an agent's request to move a customer's pin)
 * - "survey"         → "campaigns"   (Surveys — gated by campaigns module, Marketing group)
 * - "loyalty"        → "loyalty"     (Loyalty accounts — gated by loyalty module, Loyalty Program group)
 */
// Values are LEGACY fine-grained ids ON PURPOSE (typed `string`, not ModuleId —
// the group catalog narrowed ModuleId, but this map deliberately keeps the
// legacy vocabulary; see the moduleToSection comment below).
export const ENTITY_TO_MODULE: Record<string, string> = {
  booking: "bookings",
  // The WhatsApp booking agent reached its reply limit for a client
  // (BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY, src/lib/booking/whatsapp-reply-limit-notification.ts).
  booking_reply_limit: "bookings",
  // A WhatsApp client's time held for a person to confirm (BOOKING_REQUEST_NOTIFICATION_ENTITY,
  // src/lib/booking/whatsapp-request-notification.ts).
  booking_request: "bookings",
  // Clients whose birthday is tomorrow, the morning before (BOOKING_BIRTHDAY_NOTIFICATION_ENTITY,
  // src/lib/booking/birthday-notification.ts).
  booking_birthday: "bookings",
  // The organization's monthly AI limit is used up (AI_BUDGET_NOTIFICATION_ENTITY,
  // src/lib/ai/budget-exhausted-notification.ts). "settings" — the always-on module where the
  // limit is raised — not "ai": the limit stops the booking agent and the inbox AI of an
  // organization that never bought the Da Vinci module, and a module it may not have ("core"
  // included: a Meetings-only record has no CRM) would hide the row from its administrators,
  // the only people told. It has no entry in NOTIFICATION_KINDS on purpose: a bell row and an
  // e-mail, with nothing to switch off — and no «Settings» section of one switch on everyone's
  // notification preferences.
  ai_budget: "settings",
  // The company mail got connected, stopped working or was given up (COMPANY_MAIL_NOTIFICATION_ENTITY,
  // src/lib/company-mail/notification.ts) — for the administrators, under the always-on module, as above.
  mail_domain: "settings",
  // A WhatsApp number's key stopped working, works again or runs out soon; Meta decided on a signing template
  // (WHATSAPP_NUMBER_NOTIFICATION_ENTITY, src/lib/whatsapp-number-notice.ts) — for the administrators, under the
  // always-on module, as above: a key that died stops codes for an organization with any set of modules.
  whatsapp_number: "settings",
  // The 9 o'clock «touches today» line of a sales sequence (SEQUENCE_DIGEST_ENTITY,
  // src/lib/sequence-touch-digest.ts) — Sales, where the touch queue lives.
  sequence_touches: "deals",
  task:           "tasks",
  // «Müzakirə» in a record's card (src/lib/discussions/notify.ts): seen by whoever may open the record.
  deal_discussion:     "deals",
  contract_discussion: "contracts",
  deal:           "deals",       // → sales group (LEGACY_MODULE_MAP deals→sales)
  lead:           "leads",       // → sales group (LEGACY_MODULE_MAP leads→sales)
  contact:        "core",
  company:        "core",
  ticket:         "tickets",
  contract:       "contracts",
  contract_request: "contracts",
  campaign:       "campaigns",
  invoice:        "invoices",
  // An act of reconciliation a customer answered (src/lib/invoices/reconcile).
  invoice_act:    "invoices",
  // The treasury (src/lib/finance/telegram-notify.ts): vendor bills, payment orders, and `finance` — the coming
  // deadlines of bills and invoices together. The `finance` right, as /api/finance: a rep reads invoices, not these.
  // Unmapped until 2026-12-13, the rows were written and shown to nobody.
  bill:           "finance",
  payment_order:  "finance",
  finance:        "finance",
  /** Monday's letter about the money ahead (src/lib/finance/forecast/letter-run.ts). */
  cash_forecast:  "finance",
  e_qaime:        "finance",
  /** An envelope of «Ayrılmış pul» short by its day (src/lib/finance/envelopes/notice.ts). */
  fund:           "finance",
  /** The night's check of the books (EXPRESS_NOTICE_ENTITY, src/lib/notifications/erp-express-notice.ts): whoever reads the accounting, a profile of the books included. */
  erp_express_check: "accounting",
  /** Goods that have to be ordered (SUPPLY_NOTICE_ENTITY, src/lib/notifications/erp-supply-notice.ts): whoever reads the warehouse. */
  erp_supply: "warehouse",
  /** Goods kept for customers (src/lib/notifications/erp-reserve-notice.ts): whoever promised them. */
  erp_reserve: "warehouse",
  // A quote is read with the `offers` right (the scope of /api/v1/quotes and of the Quotes screen) in
  // the `sales` module. Until 2026-12-06 it stood here as "quotes" — a legacy id with no row in the role
  // matrix, so the role gate refused everybody but an administrator: a manager or a seller was never
  // shown «quote accepted» in the bell, and never got its push.
  quote:          "offers",
  // Phase 2+ emitters — added here so the read-gate allowlist covers them
  social_mention: "social",      // Social Monitoring nav items use module "social" (own group)
  briefing:       "ai",          // AI daily briefing uses module "ai"
  budget_plan:    "budgeting",   // Budget plan approval uses module "budgeting"
  // Phase 2b — Support + Communication emitters
  complaint:      "tickets",     // Complaint register — gated by tickets module (Support group)
  inbox_message:  "omnichannel", // Inbound inbox message — gated by omnichannel module (Communication group)
  // «Клиент без ответа N минут» (src/lib/inbox/unanswered-alert): the id is the conversation, or «list» for several.
  // The literal is INBOX_UNANSWERED_NOTIFICATION_ENTITY (src/lib/inbox/unanswered-alert-notification.ts).
  inbox_unanswered: "omnichannel",
  // Phase 2c — Route & Field + Marketing/Loyalty emitters
  order:          "mtm",         // MTM field order — gated by mtm module (Route & Field group)
  // «Клиент здесь»: an agent asks for a customer's pin to be moved — for whoever may decide it.
  // The literal is MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY (src/lib/mtm/customer-location-request-notification.ts).
  mtm_location_request: "mtm",
  // «Yeni həkim»: an agent asks for a new doctor (MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY).
  mtm_contact_create_request: "mtm",
  // A change to a doctor, a new client place (src/lib/mtm/client-request-notification.ts).
  mtm_contact_change_request: "mtm",
  mtm_customer_create_request: "mtm",
  mtm_attendance_request: "mtm",
  mtm_attendance_risk: "mtm",
  mtm_attendance_reminder: "mtm",
  mtm_attendance_installation: "mtm",
  mtm_attendance_public_calendar: "mtm",
  // An employee's explanation for a late or absent day (ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY).
  mtm_attendance_explanation: "mtm",
  // Somebody asks for a certificate; a trial, a contract or a document is about to end (src/lib/mtm/personnel-notices.ts).
  mtm_attendance_certificate: "mtm",
  mtm_attendance_deadline: "mtm",
  mtm_attendance_hiring: "mtm",
  mtm_attendance_file_request: "mtm",
  // Purchasing for a customer order (src/lib/procurement/notify.ts). Both open in the
  // Procurement module, as the screens do: an order needs the `procurement` scope
  // (/procurement/orders), a request the `purchase-requests` one (/procurement/requests).
  // Unmapped until 2026-12-04, every procurement notice — the hourly «order is late»
  // included — was written to the table and shown to nobody: the bell filtered it out
  // and the push gate refused it.
  // An order a field agent took on his phone (src/lib/pharmacy-orders/agent-orders.ts): «Sifarişlər», read with the deals right.
  phone_order:      "deals",
  purchase_order:   "procurement",
  procurement_tender: "procurement",
  procurement_supplier: "procurement",
  procurement_auction: "procurement",
  procurement_info: "procurement",
  purchase_request: "purchase-requests",
  // Production (src/lib/manufacturing/notify.ts). An order opens its card; a stage — the
  // worker's own list, where its two buttons are.
  production_order: "manufacturing",
  production_stage: "manufacturing",
  // A document sent for signature (src/lib/sign-docs/notify.ts) — «İmzalar».
  sign_document:    "signatures",
  // A request to decide, or an answer to mine (src/lib/requests/notify.ts) — «Sorğular».
  approval_request: "requests",
  // An employee disagreed with an answer of a call's quality checklist (src/lib/call-quality/dispute-notice.ts):
  // «Söhbət analitikası», read with the telephony right. The id is the call's.
  call_quality_dispute: "voip",
  call_quality_report: "voip",
  social_report: "social",
  social_finding: "social",
  // The customer said on a call that they will complain (src/lib/call-quality/complaint-notice.ts). The id is the call's.
  call_quality_complaint: "voip",
  survey:         "campaigns",   // Survey response — gated by campaigns module (Marketing group)
  loyalty:        "loyalty",     // Loyalty tier/redeem — gated by loyalty module (Loyalty Program group)
  // Phase 2d — Industry Cloud emitters (one notable gated kind per vertical)
  health_patient: "health",      // Health Cloud patient record — gated by health module
  claim:          "insurance",   // Insurance Cloud claim — gated by insurance module
  ps_case:        "public-sector", // Public Sector Cloud case — gated by public-sector module
  media_subscriber: "media",    // Media Cloud subscriber — gated by media module
  outage:         "energy",      // Energy & Utilities outage — gated by energy module
}

// ---------------------------------------------------------------------------
// moduleToSection
// ---------------------------------------------------------------------------

/**
 * Returns the nav group (section) for the first navItem whose module matches,
 * or null if no navItem uses that module.
 *
 * MC-T4 nav re-tag: navItems now carry GROUP module ids (1 группа = 1 модуль),
 * while ENTITY_TO_MODULE deliberately keeps the LEGACY vocabulary — its ids
 * feed canNotifyEntityType's hasModule/roleCanRead delivery gate, and
 * re-pointing them to group ids would coarsen per-entity granularity (e.g.
 * support+`campaign` must stay blocked via campaigns:[] even though support
 * reads the Marketing GROUP via events:read). So for SECTION derivation we
 * translate legacy → group through LEGACY_MODULE_MAP (identity for group ids),
 * and resolve the cross-cutting addon flags ("ai"/"voip" — no group of their
 * own) to the group of the first nav item carrying that `addon`, which matches
 * the pre-re-tag sections exactly (ai → /ai/actions → Communication, voip →
 * /support/voip → Support). The narrow-union task (MC-T12) KEPT this shim —
 * ENTITY_TO_MODULE stays on legacy vocabulary for delivery-gate granularity,
 * so the legacy→group translation here remains load-bearing.
 */
// Cross-cutting addon flags ("ai") have no group of their own and their nav
// items now span MULTIPLE groups (e.g. /ai/actions + /ai-command-center under
// Analytics, /inbox/ai-agent under Communication). Pin the notification SECTION
// here so it stays stable when an individual addon item is moved between groups
// (e.g. AI Actions → Analytics, 2026-06-21) — otherwise moduleToSection would
// resolve the addon to whichever addon item happens to sort first in navItems.
const ADDON_SECTION: Record<string, string> = {
  ai: "Communication",
  voip: "VoIP",
}

export function moduleToSection(moduleId: string): string | null {
  const groupId: string = LEGACY_MODULE_MAP[moduleId] ?? moduleId
  const item = navItems.find((i) => i.module === groupId)
  if (item) return item.group
  if (ADDON_SECTION[moduleId]) return ADDON_SECTION[moduleId]
  const addonItem = navItems.find((i) => i.addon === moduleId)
  return addonItem?.group ?? null
}

// ---------------------------------------------------------------------------
// deriveSection
// ---------------------------------------------------------------------------

/**
 * Derives the section (NAV_GROUP_ORDER member) for a raw entityType string.
 * Unknown entityType → null.
 */
export function deriveSection(entityType: string): string | null {
  if (!entityType) return null
  const moduleId = ENTITY_TO_MODULE[entityType]
  if (!moduleId) return null
  return moduleToSection(moduleId)
}

// ---------------------------------------------------------------------------
// NOTIFICATION_KINDS
// ---------------------------------------------------------------------------

export interface NotificationKind {
  kind: string
  section: string
  entityType: string
}

/**
 * Catalog of current (Phase 1) notification event kinds.
 * section is derived from entityType via deriveSection() — any new kind
 * automatically picks up the right section as long as its entityType is in
 * ENTITY_TO_MODULE and its module is in navItems.
 */
export const NOTIFICATION_KINDS: NotificationKind[] = (
  [
    { kind: "booking.created", entityType: "booking" },
    { kind: "booking.cancelled", entityType: "booking" },
    { kind: "booking.replyLimitReached", entityType: "booking_reply_limit" },
    { kind: "booking.requestPending", entityType: "booking_request" },
    { kind: "booking.birthday", entityType: "booking_birthday" },
    { kind: "task.created",     entityType: "task" },
    { kind: "task.completed",   entityType: "task" },
    // «Напомнить» from the inbox panel (lib/tasks/task-reminders): the person asked for it himself.
    { kind: "task.reminder",    entityType: "task" },
    // Bordio-style task card (2026-11-07): a message on a task you follow, and an @-mention.
    { kind: "task.comment",     entityType: "task" },
    { kind: "task.mentioned",   entityType: "task" },
    { kind: "deal.created",     entityType: "deal" },
    { kind: "deal.won",         entityType: "deal" },
    { kind: "deal.lost",        entityType: "deal" },
    { kind: "deal.stage",       entityType: "deal" },
    // Called with @ in the record's «Müzakirə». Followers get a bell row alone — nothing to switch off here.
    { kind: "deal.discussion_mention",     entityType: "deal_discussion" },
    { kind: "contract.discussion_mention", entityType: "contract_discussion" },
    // Sales sequences («Сценарии продаж»): the 9 o'clock line, and a deal starting one by itself.
    { kind: "sequence.touchesToday", entityType: "sequence_touches" },
    { kind: "sequence.autoStarted",  entityType: "deal" },
    { kind: "phone_order.from_agent", entityType: "phone_order" },
    { kind: "lead.created",     entityType: "lead" },
    { kind: "lead.converted",   entityType: "lead" },
    { kind: "lead.status",      entityType: "lead" },
    { kind: "contact.created",  entityType: "contact" },
    { kind: "company.created",  entityType: "company" },
    { kind: "ticket.created",   entityType: "ticket" },
    { kind: "ticket.comment",   entityType: "ticket" },
    { kind: "campaign.sent",    entityType: "campaign" },
    // CLM — Contract lifecycle events (Contracts Control section, gated by contracts module)
    { kind: "contract.requested",          entityType: "contract" },
    { kind: "contract.approval_requested", entityType: "contract" },
    { kind: "contract.approved",           entityType: "contract" },
    { kind: "contract.signed",             entityType: "contract" },
    { kind: "contract.declined",           entityType: "contract" },
    { kind: "contract.renewal_due",        entityType: "contract" },
    // Sent since 2026-12 with nothing to switch them off by: an approval nobody answered, a deadline's
    // reminder, and the month's invoice the finance job drafted — an invoice's notice, so it sits with Finance.
    { kind: "contract.approval_overdue",   entityType: "contract" },
    { kind: "contract.milestone_reminder", entityType: "contract" },
    { kind: "contract.monthly_invoice",    entityType: "invoice" },
    // Phase 2a — CPQ quote transitions (Sales section, gated by sales module)
    { kind: "quote.sent",       entityType: "quote" },
    { kind: "quote.accepted",   entityType: "quote" },
    { kind: "quote.rejected",   entityType: "quote" },
    // The quote's own page for its customer (src/lib/cpq/client-link.ts, 2026-12-06)
    { kind: "quote.viewed",     entityType: "quote" },
    { kind: "quote.question",   entityType: "quote" },
    { kind: "quote.silent",     entityType: "quote" },
    // Phase 2a — Finance invoice events (Finance section, gated by invoices module)
    { kind: "invoice.paid",        entityType: "invoice" },
    { kind: "invoice.overdue",     entityType: "invoice" },
    // A recurring invoice made on its day, sent or left a draft (src/lib/invoices/recurring-issue.ts).
    { kind: "invoice.recurring_issued", entityType: "invoice" },
    // WhatsApp reminders (src/lib/invoices/whatsapp): the customer answered; Meta approved the texts.
    { kind: "invoice.reminder_answered", entityType: "invoice" },
    { kind: "invoice.whatsapp_ready", entityType: "invoice" },
    // What a customer said on the page of the invoice (src/lib/invoices/answers-store.ts, 2026-12-28).
    { kind: "invoice.customer_answered", entityType: "invoice" },
    // Their answer to an act of reconciliation (src/lib/invoices/reconcile, 2026-12-28).
    { kind: "invoice.act_answered", entityType: "invoice_act" },
    // The treasury's own, sent to administrators when «In-app» is ticked in «Finance → Payment notifications».
    { kind: "bill.overdue",            entityType: "bill" },
    { kind: "bill.payment_recorded",   entityType: "bill" },
    // The consent to pay (src/lib/finance/pay): asked of administrators, answered to whoever raised the payment.
    { kind: "cash_forecast.weekly", entityType: "cash_forecast" },
    { kind: "fund.short",              entityType: "fund" },
    // New incoming e-qaimə, and nobody signed in on the tax portal (src/lib/finance/e-qaime-auto).
    { kind: "e_qaime.new",             entityType: "e_qaime" },
    { kind: "e_qaime.sign_in",         entityType: "e_qaime" },
    { kind: "erp_express_check.found",  entityType: "erp_express_check" },
    { kind: "erp_express_check.missed", entityType: "erp_express_check" },
    { kind: "erp_supply.order",         entityType: "erp_supply" },
    { kind: "erp_reserve.ends",         entityType: "erp_reserve" },
    { kind: "erp_reserve.released",     entityType: "erp_reserve" },
    { kind: "bill.consent_asked",      entityType: "bill" },
    { kind: "bill.consent_answered",   entityType: "bill" },
    { kind: "finance.deadlines",       entityType: "finance" },
    { kind: "payment_order.pending",   entityType: "payment_order" },
    { kind: "payment_order.executed",  entityType: "payment_order" },
    // Phase 2b — Support: new complaint (Support section, gated by tickets module)
    { kind: "complaint.created",   entityType: "complaint" },
    // Phase 2b — Communication: inbound inbox message with assigned agent (Communication section)
    { kind: "inbox.message",       entityType: "inbox_message" },
    { kind: "inbox.note",          entityType: "inbox_message" }, // internal collaborator note — same omnichannel gate + Inbox badge as a message
    // A customer has waited N minutes for an answer (src/lib/inbox/unanswered-alert). On unless the person
    // switches this very kind off — see KINDS_ON_UNLESS_SWITCHED_OFF in prefs.ts.
    { kind: "inbox.unanswered",    entityType: "inbox_unanswered" },
    // Phase 2c — Route & Field: MTM field order lifecycle (gated by mtm module)
    { kind: "order.created",       entityType: "order" },
    { kind: "order.shipped",       entityType: "order" },
    { kind: "order.returned",      entityType: "order" },
    // «Клиент здесь»: an agent asks, from the spot, for a customer's pin to be moved.
    // On unless switched off — see KINDS_ON_UNLESS_SWITCHED_OFF in prefs.ts.
    { kind: "mtm.locationRequest.submitted", entityType: "mtm_location_request" },
    // «Yeni həkim»: an agent asks for a new doctor; on unless switched off, like the pin request.
    { kind: "mtm.contactCreateRequest.submitted", entityType: "mtm_contact_create_request" },
    // A change to a doctor and a new client place: told to the roles the company ticks (2026-12-20).
    { kind: "mtm.contactChangeRequest.submitted", entityType: "mtm_contact_change_request" },
    { kind: "mtm.customerCreateRequest.submitted", entityType: "mtm_customer_create_request" },
    { kind: "mtm.attendanceRequest.submitted", entityType: "mtm_attendance_request" },
    { kind: "mtm.attendanceInstallation.requested", entityType: "mtm_attendance_installation" },
    { kind: "mtm.attendanceRisk.detected", entityType: "mtm_attendance_risk" },
    { kind: "mtm.attendanceReminder.detected", entityType: "mtm_attendance_reminder" },
    { kind: "mtm.attendancePublicCalendar.found", entityType: "mtm_attendance_public_calendar" },
    { kind: "mtm.attendanceExplanation.answered", entityType: "mtm_attendance_explanation" },
    { kind: "mtm.attendanceCertificate.asked", entityType: "mtm_attendance_certificate" },
    { kind: "mtm.attendanceDeadline.near", entityType: "mtm_attendance_deadline" },
    { kind: "mtm.attendanceHiring.candidate", entityType: "mtm_attendance_hiring" },
    { kind: "mtm.attendanceFile.answered", entityType: "mtm_attendance_file_request" },
    // Procurement: the kinds src/lib/procurement/notify.ts writes (`procurement.<event.kind>`).
    // «The deal changed» is told about requests and orders alike — same section either way.
    { kind: "procurement.request.submitted",      entityType: "purchase_request" },
    { kind: "procurement.offer.received",         entityType: "purchase_request" },
    { kind: "procurement.offer.changed",          entityType: "purchase_request" },
    { kind: "procurement.offer.declined",         entityType: "purchase_request" },
    { kind: "procurement.offer.all",              entityType: "purchase_request" },
    { kind: "procurement.offer.ended",            entityType: "purchase_request" },
    { kind: "procurement.tender.ended",            entityType: "procurement_tender" },
    { kind: "procurement.tender.question",         entityType: "procurement_tender" },
    { kind: "procurement.tender.pause_over",       entityType: "procurement_tender" },
    { kind: "procurement.auction.ended",           entityType: "procurement_auction" },
    { kind: "procurement.info.answered",           entityType: "procurement_info" },
    { kind: "procurement.info.ended",              entityType: "procurement_info" },
    { kind: "procurement.paper.sent",              entityType: "procurement_supplier" },
    { kind: "procurement.paper.expiring",          entityType: "procurement_supplier" },
    { kind: "procurement.supplier.confirmed",          entityType: "purchase_order" },
    { kind: "procurement.supplier.other_day",          entityType: "purchase_order" },
    { kind: "procurement.supplier.refused",            entityType: "purchase_order" },
    { kind: "procurement.supplier.shipped",            entityType: "purchase_order" },
    { kind: "procurement.order.pending_approval", entityType: "purchase_order" },
    { kind: "procurement.order.approved",         entityType: "purchase_order" },
    { kind: "procurement.order.rejected",         entityType: "purchase_order" },
    { kind: "procurement.order.sent",             entityType: "purchase_order" },
    { kind: "procurement.order.status",           entityType: "purchase_order" },
    { kind: "procurement.order.received",         entityType: "purchase_order" },
    { kind: "procurement.order.delivery_moved",   entityType: "purchase_order" },
    { kind: "procurement.order.overdue",          entityType: "purchase_order" },
    { kind: "procurement.order.cancelled",        entityType: "purchase_order" },
    { kind: "procurement.deal.changed",           entityType: "purchase_order" },
    // Manufacturing: the kinds src/lib/manufacturing/notify.ts writes (`manufacturing.<event.kind>`).
    { kind: "manufacturing.order.assigned",       entityType: "production_order" },
    { kind: "manufacturing.stage.next",           entityType: "production_stage" },
    { kind: "manufacturing.order.problem",        entityType: "production_order" },
    { kind: "manufacturing.order.ready",          entityType: "production_order" },
    { kind: "manufacturing.order.overdue",        entityType: "production_order" },
    // «İmzalar»: my turn to sign, everybody signed, somebody refused, a code that did not go.
    { kind: "signature.your_turn",   entityType: "sign_document" },
    { kind: "signature.completed",   entityType: "sign_document" },
    { kind: "signature.declined",    entityType: "sign_document" },
    { kind: "signature.undelivered", entityType: "sign_document" },
    // «Sorğular»: somebody waits for my decision, mine was decided, a question and its answer.
    { kind: "request.to_decide", entityType: "approval_request" },
    { kind: "request.approved",  entityType: "approval_request" },
    { kind: "request.rejected",  entityType: "approval_request" },
    { kind: "request.question",  entityType: "approval_request" },
    { kind: "request.answer",    entityType: "approval_request" },
    // «Söhbət analitikası»: an employee pressed «Razı deyiləm» and waits for a supervisor's decision.
    { kind: "call_quality.dispute", entityType: "call_quality_dispute" },
    // The weekly report on calls has gone to the person's mail and stands in the section.
    { kind: "call_quality.weekly_report", entityType: "call_quality_report" },
    // The weekly report on what is written about the brands.
    { kind: "social.weekly_report", entityType: "social_report" },
    // Something bad was written about a brand, told to those chosen in «Parametrlər».
    { kind: "social.complaint", entityType: "social_finding" },
    // The customer said on a call that they will complain.
    { kind: "call_quality.complaint", entityType: "call_quality_complaint" },
    // Phase 2c — Marketing: survey response (gated by campaigns module)
    { kind: "survey.response",     entityType: "survey" },
    { kind: "survey.low_score",    entityType: "survey" },
    // Phase 2c — Loyalty Program: notable low-volume loyalty events only (NOT per-earn spam)
    { kind: "loyalty.tier_changed", entityType: "loyalty" },
    { kind: "loyalty.redeemed",     entityType: "loyalty" },
    // Phase 2d — Industry Clouds: one notable gated kind per vertical, org-wide in-app only
    { kind: "health_patient.created",  entityType: "health_patient" },   // Health Cloud
    { kind: "claim.filed",             entityType: "claim" },            // Insurance Cloud (warning)
    { kind: "ps_case.created",         entityType: "ps_case" },          // Public Sector
    { kind: "subscriber.created",      entityType: "media_subscriber" }, // Media Cloud
    { kind: "outage.reported",         entityType: "outage" },           // Energy & Utilities (warning)
  ] as Array<Omit<NotificationKind, "section">>
).map((entry) => ({
  ...entry,
  section: deriveSection(entry.entityType) as string,
}))

// ---------------------------------------------------------------------------
// kindsForSection
// ---------------------------------------------------------------------------

/**
 * Returns the event kind strings for a given section.
 * Used by the expand UI to render per-type toggle rows.
 */
export function kindsForSection(section: string): string[] {
  return NOTIFICATION_KINDS.filter((k) => k.section === section).map((k) => k.kind)
}

// Re-export NAV_GROUP_ORDER so consumers only need this file.
export { NAV_GROUP_ORDER }
