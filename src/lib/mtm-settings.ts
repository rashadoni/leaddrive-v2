import { prisma } from "@/lib/prisma"
import { coerceMtmBooleanSetting, coerceMtmNumberSetting } from "@/lib/mtm/setting-values"
import {
  coerceMtmContactRequiredFields,
  MTM_CONTACT_REQUIRED_FIELD_DEFAULTS,
} from "@/lib/mtm/contact-required-fields"
import {
  coerceMtmContactHiddenFields,
  MTM_CONTACT_HIDDEN_FIELD_DEFAULTS,
} from "@/lib/mtm/contact-field-visibility"
import {
  coerceMtmContactSpecialties,
  MTM_CONTACT_SPECIALTY_DEFAULTS,
} from "@/lib/mtm/contact-specialties"
import { coerceMtmContactClasses, MTM_CONTACT_CLASS_DEFAULTS } from "@/lib/mtm/contact-classes"
import { coerceCustomerEtaAgentIds } from "@/lib/mtm/customer-eta-link"
import {
  coerceAgentRequestNotifyRoles,
  MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS,
} from "@/lib/mtm/agent-request-notify-roles"
import {
  coerceMtmRouteTargetTypes,
  MTM_ROUTE_TARGET_TYPE_DEFAULTS,
  type MtmRouteTargetType,
} from "@/lib/mtm/route-target-types"
import {
  coerceMtmVisitEvaluationQuestions,
  MTM_VISIT_EVALUATION_QUESTION_DEFAULTS,
  type MtmVisitEvaluationQuestion,
} from "@/lib/mtm/visit-evaluation-questions"
import { coerceOrderRuleLevel } from "@/lib/mtm/agent-order-rules"
import { coerceFieldMenuHidden, coerceFieldSetupAnswers } from "@/lib/mtm/field-setup"
import { coerceMerchLevel } from "@/lib/mtm/merch/model"

// F-11: replaces scattered magic numbers in locations/route.ts and mobile/location/route.ts.
// Defaults match the historical hardcoded values so behavior is identical for orgs
// that haven't customized anything. Orgs can override per-key via /api/v1/mtm/settings.
//
// HONEST-SETTINGS contract: every key here is READ somewhere in the app — the
// settings UI renders exactly this set, and the PUT endpoint whitelists to it.
// The old decorative keys (workingHours*, alertGpsSpoofing/LateStart/MissedVisit,
// telegram*/webhook*/report*/company* from the old UI) were saved but never read;
// they were dropped, and the toggles were replaced with ones gating the alerts
// the code ACTUALLY generates (OUT_OF_ZONE, LONG_BREAK).
export const MTM_SETTING_DEFAULTS = {
  // Opt-in attendance inside MTM. Never revives the withdrawn Workforce UI.
  attendanceEnabled: false,
  attendanceRequireInstallationApproval: false,
  attendanceBranchQrEnabled: false,
  attendanceEmployeeRemindersEnabled: false,
  attendanceManagerAlertsEnabled: false,
  // «Закрыть день» approved without the manager (owner, 2026-10-18); only a
  // forgotten day's close with its start untouched — see attendance-auto-close.ts.
  attendanceAutoCloseForgottenDay: false,
  // Requests approved in two steps, the manager then HR (owner, 2026-10-21);
  // see attendance-approval-chain.ts.
  attendanceTwoStepApproval: false,
  // «Ad günləri» on the kabinet panel and in Time: the day and the month, never the year (owner, 2026-12-21, step 6
  // of the mock «Панель, карточка сотрудника, SİMA»); see src/lib/mtm/announcements.ts.
  attendanceBirthdaysShown: true,
  // «Vakansiyalar»: a page of Personnel a company may close; see src/lib/mtm/hiring-store.ts.
  attendanceHiringEnabled: true,
  // Reliable outside fixes remain accepted and flagged unless the admin opts in.
  attendanceRejectOutsideBranch: false,
  attendanceAllowSharedInstallations: false,
  attendanceRejectMockLocations: false,
  attendanceClockDifferenceSeconds: 300,
  // Scheduling and date-only values across route planning and Excel reports.
  timezone: "Asia/Baku",
  // A forgotten field workday closes itself at this local hour (client via the
  // owner, 2026-11-21); off until a company asks — see workday-auto-close.ts.
  workdayAutoCloseEnabled: false,
  workdayAutoCloseHour: 20,
  // Privacy-first rollout: agents see only their own calendar unless the
  // tenant explicitly enables the separate, sanitized team-meeting feed.
  teamScheduleVisibilityEnabled: false,
  // Who is told that an agent's request about a client waits (new doctor, new
  // place, a change to a doctor, a place on the map): the MTM roles ticked
  // here, each of the requests in its own scope (owner, 2026-12-20; see
  // agent-request-notify-roles.ts). Default: every role that may decide.
  agentRequestNotifyRoles: MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS,
  supportEmail: "",
  supportPhone: "",

  // Geofence (POST /visits)
  geofenceRadius: 100,                       // meters; per-customer override via MtmCustomer.geofenceRadius (F-22)
  // Lets a field agent check in from outside the customer's zone (matrix
  // "what an agent may do", row checkInOutsideZone). OFF by default: the zone
  // stays the hard rule it was. When on, the visit is stored like any other —
  // with both positions and the zone it was measured against — and the
  // OUT_OF_ZONE alert still fires, so a manager can review where it was made.
  agentCheckInOutsideZone: false,

  // Field-status logic (/locations dashboard)
  offlineThresholdSeconds: 300,              // 5min — agent considered OFFLINE if lastSeenAt older
  locationWindowMinutes: 10,                 // window for "recent" location pick
  historyMaxAccuracyMeters: 100,             // points less accurate than this stay out of distance/stop calculations
  historyStopRadiusMeters: 50,               // max drift around the first point of a detected stop
  historyStopMinimumMinutes: 5,              // minimum dwell time before a stationary cluster becomes a stop
  lateAfterHour: 10,                         // local hour after which PLANNED routes flip to LATE
                                             // (TODO: lateAfterMinutesPastWorkingStart for finer control)
  // «Ссылка на местоположение» (src/lib/mtm/location-share-link.ts): a manager
  // makes a link on the live map, and whoever opens it — without signing in —
  // sees where that one employee is now. OFF by default: showing a person's
  // position outside the organization is something an organization decides to
  // do, never something it finds switched on. Read by the managers' routes
  // (no link is made while it is off) and by the public answer on EVERY view,
  // so switching it off stops every link already handed out, at once — and
  // for good: the save that switches it off revokes them all (PUT
  // /api/v1/mtm/settings), so switching back on brings none of them back.
  // Not an agent permission, not a menu switch, and not sent to the phone.
  locationShareLinksEnabled: false,
  // «Агент едет к вам» (src/lib/mtm/customer-eta-link.ts): when an agent sets
  // off to the next customer of today's route, the bot sends that customer a
  // link to where the agent is and when he arrives. OFF by default (owner,
  // 2026-10-12: a company switches it on if it wants it — Zeytun, whose
  // customers are doctors, hardly will). Its own switch, apart from the
  // managers' links above; switching it off ends every link the bot sent.
  // The channel is the company's choice (owner, 2026-11-02): «sms» through
  // the SMS provider of its channels, «whatsapp» through its WhatsApp number
  // with the approved template CUSTOMER_ETA_WHATSAPP_TEMPLATE.
  customerEtaLinksEnabled: false,
  customerEtaLinkChannel: "sms",
  // Whose customers get it (owner, 2026-11-07: «пока не хочу всем включать»):
  // «all» — every agent's, as it was; «selected» — only the agents in
  // customerEtaAgentIds, and nobody's while that list is empty. Below the
  // switch on the same row of the settings page, not a second switch.
  customerEtaAgentScope: "all",
  customerEtaAgentIds: [] as string[],

  // Route-deviation (POST /mobile/location)
  deviationThresholdMeters: 500,             // distance from polyline that triggers alert
  deviationAlertThrottleMinutes: 10,         // suppress repeated alerts within window

  // Mobile pings
  gpsInterval: 30,                           // seconds, enforced server-side (F-30)
  autoCheckoutMinutes: 120,                  // legacy key: threshold for a long-open visit alert; never auto-closes

  // Photos
  // photoRequired was `true` historically but NEVER enforced — flipping default
  // to false preserves actual behavior; orgs opt IN to enforcement explicitly.
  photoRequired: false,                      // legacy fallback when no visit policy matches
  maxPhotosPerVisit: 10,                     // photo upload rejected (422) beyond this per visit
  // Burns a visible plaque (time, agent, customer, GPS) into the bottom-right
  // corner of every field photo. Default OFF: the plaque carries a doctor's
  // name and coordinates INSIDE the image, so a photo forwarded outside the
  // CRM leaks them irreversibly. Orgs that need self-proving evidence opt in.
  // EXIF provenance is written either way and is not gated by this key.
  photoWatermarkEnabled: false,

  // Alert toggles — gate the alerts the code actually generates
  alertOutOfZone: true,                      // geofence-violation + route-deviation alerts
  alertLongBreak: true,                      // overlong-visit alerts; visits remain open until explicit completion

  // Routes Phase 1 rollout controls. These are enforced by the corresponding
  // write APIs and let a pilot organization disable a slice without a deploy.
  routeAssignmentsEnabled: true,
  // There is no organization-wide switch for self-publishing any more: the
  // agent's own card (canSelfPublishRoutes) is the whole rule. A stored
  // `routeSelfPublish` row from before 2026-10-06 is simply not read.
  // Google Maps route calculation is an explicit tenant opt-in. It still
  // fails closed unless the operator configures an allowlisted server key and
  // a finite daily cost ceiling; the setting never contains credentials.
  routeTravelEnabled: false,
  // Google Maps navigation is a separate explicit, user-triggered deeplink.
  // It does not calculate, publish, persist, or reorder a route.
  routeTravelNavigationEnabled: false,
  // Labels and catalogue filters displayed by the simple day-by-day route
  // planner. Tenants can add clinics, hospitals, stores, or other business
  // categories without changing the planner code.
  routeTargetTypes: MTM_ROUTE_TARGET_TYPE_DEFAULTS,
  // Agents may create personal follow-up tasks and recurrence definitions in
  // the field app. Server ownership checks still prevent assigning another
  // agent or editing manager-owned task content.
  taskSelfCreate: true,
  taskSelfRecurring: true,
  // What a field agent may ask for (matrix "what an agent may do",
  // src/lib/mtm/agent-permissions.ts). An agent never changes clients or
  // organizations directly; these switch off even the request. Default ON —
  // the requests existed before the switches did.
  //   - a request to add a new client (doctor) from the field app;
  //   - a change request on an existing client's card;
  //   - a request to add a new organization.
  agentContactCreateRequests: true,
  agentContactChangeRequests: true,
  agentCustomerCreateRequests: true,
  // «Клиент здесь» (2026-10-12): from the spot, an agent asks for a
  // customer's pin to be moved to where the customer really is. ON by default,
  // like the three requests above: it changes nothing until a manager accepts.
  agentCustomerLocationRequests: true,
  // Pharmacy promotion definitions, targets, and drafts remain inspectable
  // while this is false. Submit, review, and ledger posting all fail closed.
  // Enabling it is deliberately a separate tenant action after signed
  // formula/eligibility/workflow versions have been attached to the campaign.
  pharmacyPromotionPostingEnabled: false,
  // When enabled, potential/coverage is measured for doctor × agent × brand.
  // When disabled, the same workflow records a tenant-wide doctor × brand row.
  brandPotentialPerAgentEnabled: true,
  // Tenant data-quality policy for the canonical contact card. First and last
  // name remain mandatory even if an old/stale client omits them here.
  contactRequiredFields: MTM_CONTACT_REQUIRED_FIELD_DEFAULTS,
  // Client fields this tenant does not use (a tenant that does not visit
  // doctors has no use for «specialty»). Hidden from the form, the card, the
  // list and the filter; the stored values are untouched. A hidden field is
  // never required, whatever `contactRequiredFields` says.
  contactHiddenFields: MTM_CONTACT_HIDDEN_FIELD_DEFAULTS,
  // The specialties a client can have: the choices in the client form and in
  // the «Клиенты» filter. The tenant adds and removes them in MTM settings; a
  // contact keeps its specialty as text, so removing one rewrites nobody.
  contactSpecialties: MTM_CONTACT_SPECIALTY_DEFAULTS,
  // The classes a client is graded with (A, B, C, D, VIP) — which of them this
  // tenant uses, see contact-classes.ts. A client keeps a class the tenant
  // later stops offering; only the choices change.
  contactClasses: MTM_CONTACT_CLASS_DEFAULTS,
  // What a manager rates on a joint visit, in this order (owner, 2026-10-21:
  // «в параметрах MTM»). Starts as the six questions everybody had; the
  // company adds, renames, reorders and deletes. Read when a rating is saved
  // and sent to the manager's phone; every rating keeps its own copy, so an
  // edit here changes no rating already given (visit-evaluation-questions.ts).
  visitEvaluationQuestions: MTM_VISIT_EVALUATION_QUESTION_DEFAULTS,
  // Additive rollout guard: existing tenants may already have weekend routes.
  // Once enabled, create/update APIs reject dates whose effective calendar day
  // does not allow route planning.
  enforceWorkCalendarForRoutes: false,
  visitPoliciesEnabled: true,
  excelImportsEnabled: true,
  // Field contacts (doctors, pharmacists… attached to customer places). Pharma
  // tenants depend on them; an order-taking field tenant finds the menu entry
  // confusing. OFF hides the web menu entries and tells the field app to hide
  // its contact screens (bootstrap `policies.fieldContactsEnabled`). It never
  // deletes data and never gates the contact APIs: visits, imports and old
  // APKs keep reading contacts. Default ON — no change for existing tenants.
  fieldContactsEnabled: true,
  // Pharmacy promotions as a whole (menu, /mtm/promotions pages, the customer
  // card tab, the agent app's promotion screens via bootstrap
  // `policies.pharmacyPromotionsEnabled`). Pharma tenants need them; an
  // order-taking tenant does not. OFF only hides: promotion APIs, the offline
  // outbox drain and all data stay. Independent of
  // `pharmacyPromotionPostingEnabled`, which governs submit/review/posting.
  // Default ON — no change for existing tenants.
  pharmacyPromotionsEnabled: true,
  // Planograms (menu «Planoqram», /mtm/planograms, the planogram group among the
  // agent's presentations). For companies that keep shelves in stores; default
  // OFF, so nobody finds a section he did not ask for. OFF hides and refuses,
  // it deletes nothing (src/lib/mtm/planogram).
  planogramsEnabled: false,
  // «Merçendayzinq» (Zeytun, owner 2026-12-28; src/lib/mtm/merch): the stock of
  // the company's products, its stands and its vinyls, checked on a visit to a
  // pharmacy. OFF until an administrator turns it on; OFF hides and refuses, it
  // deletes nothing. Each part is «off» | «ask» | «required».
  merchandisingEnabled: false,
  merchStock: "ask",
  merchStands: "ask",
  merchVinyl: "ask",
  // «Sifariş qaydaları» (Global Selfcare's brief, owner 2026-12-24): what an
  // agent's order needs — written at the client, on the client's route day,
  // with a shelf photo. Each «off» | «ask» | «required» («Yoxdur / Var /
  // Məcburi»); «off» until a company chooses, so nobody's orders change on the
  // day this ships. Read by POST /mobile/orders (src/lib/mtm/agent-order-rules.ts).
  agentOrderAtClient: "off",
  agentOrderRouteDay: "off",
  agentOrderShelfPhoto: "off",
  // «Настройка модуля» (owner, 2026-12-29, src/lib/mtm/field-setup.ts): the
  // pages a company took out of its menu — their addresses, data and phone
  // screens stay — and what it answered, empty until it went through.
  fieldMenuHidden: [] as string[],
  fieldSetupAnswers: [] as string[],
} as const

type WidenSetting<T> = T extends boolean
  ? boolean
  : T extends number
    ? number
    : T extends string
      ? string
      : T extends readonly (infer U)[]
        ? U[]
      : T

type InferredMtmSettingsShape = {
  -readonly [K in keyof typeof MTM_SETTING_DEFAULTS]: WidenSetting<typeof MTM_SETTING_DEFAULTS[K]>
}

export type MtmSettingsShape = Omit<InferredMtmSettingsShape, "routeTargetTypes" | "visitEvaluationQuestions"> & {
  routeTargetTypes: MtmRouteTargetType[]
  visitEvaluationQuestions: MtmVisitEvaluationQuestion[]
}

function coerce<K extends keyof MtmSettingsShape>(
  key: K,
  raw: unknown
): MtmSettingsShape[K] {
  const fallback = MTM_SETTING_DEFAULTS[key] as MtmSettingsShape[K]
  if (raw == null) return fallback
  // Shared with every single-key runtime read (src/lib/mtm/setting-values.ts).
  if (typeof fallback === "number") {
    return coerceMtmNumberSetting(raw, fallback) as MtmSettingsShape[K]
  }
  if (typeof fallback === "boolean") {
    return coerceMtmBooleanSetting(raw, fallback) as MtmSettingsShape[K]
  }
  if (Array.isArray(fallback)) {
    if (key === "contactRequiredFields") {
      return coerceMtmContactRequiredFields(raw) as MtmSettingsShape[K]
    }
    if (key === "routeTargetTypes") {
      return coerceMtmRouteTargetTypes(raw) as MtmSettingsShape[K]
    }
    if (key === "contactHiddenFields") {
      return coerceMtmContactHiddenFields(raw) as MtmSettingsShape[K]
    }
    if (key === "contactSpecialties") {
      return coerceMtmContactSpecialties(raw) as MtmSettingsShape[K]
    }
    if (key === "contactClasses") {
      return coerceMtmContactClasses(raw) as MtmSettingsShape[K]
    }
    if (key === "visitEvaluationQuestions") {
      return coerceMtmVisitEvaluationQuestions(raw) as MtmSettingsShape[K]
    }
    if (key === "customerEtaAgentIds") {
      return coerceCustomerEtaAgentIds(raw) as MtmSettingsShape[K]
    }
    if (key === "fieldMenuHidden") return coerceFieldMenuHidden(raw) as MtmSettingsShape[K]
    if (key === "fieldSetupAnswers") return coerceFieldSetupAnswers(raw) as MtmSettingsShape[K]
    if (key === "agentRequestNotifyRoles") {
      return coerceAgentRequestNotifyRoles(raw) as MtmSettingsShape[K]
    }
    return (Array.isArray(raw) ? raw : fallback) as MtmSettingsShape[K]
  }
  if (key === "merchStock" || key === "merchStands" || key === "merchVinyl") return coerceMerchLevel(raw) as MtmSettingsShape[K]
  if (key === "agentOrderAtClient" || key === "agentOrderRouteDay" || key === "agentOrderShelfPhoto") {
    return coerceOrderRuleLevel(raw) as MtmSettingsShape[K]
  }
  return (typeof raw === "string" ? raw : fallback) as MtmSettingsShape[K]
}

function applySetting<K extends keyof MtmSettingsShape>(
  settings: MtmSettingsShape,
  key: K,
  raw: unknown,
): void {
  settings[key] = coerce(key, raw)
}

/**
 * Load org-scoped MTM settings with sane defaults.
 * One DB round-trip (findMany) — cheap; caller-cacheable.
 */
export async function getMtmSettings(orgId: string): Promise<MtmSettingsShape> {
  const rows = await prisma.mtmSetting.findMany({
    where: { organizationId: orgId },
    select: { key: true, value: true },
  })
  const merged = { ...MTM_SETTING_DEFAULTS } as MtmSettingsShape
  for (const r of rows) {
    if (r.key in merged) {
      applySetting(merged, r.key as keyof MtmSettingsShape, r.value)
    }
  }
  return merged
}
