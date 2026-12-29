/**
 * Registry for the MTM Activity Journal (/mtm/activity).
 *
 * Maps each raw audit-log `action` code to a human presentation: a lucide icon,
 * a dark-safe colour tone, and the i18n key under `mtmActivity.action.*`. The
 * page renders localized labels + icons instead of the raw ENUM codes the audit
 * log stores. Unknown/new codes fall back to a neutral "Action" so a newly added
 * writer never crashes or shows a blank badge.
 */
import {
  Activity, AlertTriangle, Camera, CheckCircle2, Eye, Flag, Link2, ListChecks, ListPlus, LogIn, LogOut,
  Building2, FileUp, Hexagon, Link2Off, ListMinus, Megaphone, MessageSquare, Pause, PencilLine, Play, RotateCcw, Route, Send, Settings, ShieldAlert, ShieldCheck, ShoppingCart, Store,
  Star, Trash2, UserCog, UserMinus, UserPlus, UsersRound, type LucideIcon,
  Bell, CalendarDays, FileText, KeyRound, MapPin, MessageCircleQuestion, MonitorSmartphone, QrCode, Smartphone,
} from "lucide-react"

import { formatDate } from "@/lib/format-date"

export type Tone =
  | "slate" | "red" | "green" | "blue" | "sky" | "purple" | "emerald" | "teal" | "amber" | "violet"

/** Badge classes per tone — light + explicit dark variants (the journal card is
 *  themeable, so `bg-*-100` alone reads wrong on dark). */
// The colour of the words only — no pale pill under them (owner 2026-10-18:
// a status is the colour of its words or a dot; shown again 2026-10-31).
export const TONE_CLASSES: Record<Tone, string> = {
  slate:   "text-slate-700 dark:text-slate-300",
  red:     "text-red-700 dark:text-red-300",
  green:   "text-green-700 dark:text-green-300",
  blue:    "text-blue-700 dark:text-blue-300",
  sky:     "text-sky-700 dark:text-sky-300",
  purple:  "text-purple-700 dark:text-purple-300",
  emerald: "text-emerald-700 dark:text-emerald-300",
  teal:    "text-teal-700 dark:text-teal-300",
  amber:   "text-amber-700 dark:text-amber-300",
  violet:  "text-violet-700 dark:text-violet-300",
}

export interface ActionMeta { icon: LucideIcon; tone: Tone }

const META: Record<string, ActionMeta> = {
  MOBILE_LOGIN:        { icon: LogIn,         tone: "slate" },
  MOBILE_LOGIN_FAILED: { icon: ShieldAlert,   tone: "red" },
  AUTO_LINK:           { icon: Link2,         tone: "violet" },
  CHECK_IN:            { icon: LogIn,         tone: "green" },
  CHECK_IN_FORCED:     { icon: AlertTriangle, tone: "red" },
  CHECK_OUT:           { icon: LogOut,        tone: "blue" },
  VISIT_UPDATE:        { icon: PencilLine,    tone: "sky" },
  VISIT_DELETE:        { icon: Trash2,        tone: "red" },
  PHOTO_UPLOAD:        { icon: Camera,        tone: "purple" },
  PHOTO_REVIEW:        { icon: Eye,           tone: "sky" },
  PHOTO_DELETE:        { icon: Trash2,        tone: "red" },
  TASK_CREATE:         { icon: ListPlus,      tone: "emerald" },
  TASK_UPDATE:         { icon: PencilLine,    tone: "sky" },
  TASK_COMPLETE:       { icon: CheckCircle2,  tone: "teal" },
  TASK_DELETE:         { icon: Trash2,        tone: "red" },
  ROUTE_CREATE:        { icon: Route,         tone: "emerald" },
  ROUTE_UPDATE:        { icon: PencilLine,    tone: "sky" },
  ROUTE_DELETE:        { icon: Trash2,        tone: "red" },
  AGENT_CREATE:        { icon: UserPlus,      tone: "emerald" },
  AGENT_UPDATE:        { icon: UserCog,       tone: "sky" },
  AGENT_DELETE:        { icon: UserMinus,     tone: "red" },
  CUSTOMER_CREATE:     { icon: Store,         tone: "emerald" },
  CUSTOMER_UPDATE:     { icon: PencilLine,    tone: "sky" },
  CUSTOMER_DELETE:     { icon: Trash2,        tone: "red" },
  ALERT_RESOLVE:       { icon: ShieldCheck,   tone: "teal" },
  ALERT_REOPEN:        { icon: RotateCcw,     tone: "amber" },
  ALERT_DELETE:        { icon: Trash2,        tone: "red" },
  SETTINGS_UPDATE:     { icon: Settings,      tone: "slate" },
  // 2026-09-14: written by the mobile/PWA sync path and route lifecycle.
  ROUTE_START:         { icon: Play,          tone: "emerald" },
  ROUTE_COMPLETE:      { icon: Flag,          tone: "teal" },
  ROUTE_PUBLISH:       { icon: Send,          tone: "sky" },
  ROUTE_DAY_CLOSE:     { icon: Flag,          tone: "amber" },
  // 2026-10-09: the employee asking to change today's route — shown in his
  // card on the live map, and no longer «Действие» in the journal.
  ROUTE_REMOVAL_REQUEST:  { icon: ListMinus,  tone: "amber" },
  ROUTE_ADDITION_REQUEST: { icon: ListPlus,   tone: "sky" },
  VISIT_COMPLETE:      { icon: CheckCircle2,  tone: "teal" },
  VISIT_ACTION_COMPLETE: { icon: ListChecks,  tone: "teal" },
  VISIT_RESULT_UPDATE: { icon: PencilLine,    tone: "sky" },
  ALERT_BULK_RESOLVE:  { icon: ShieldCheck,   tone: "teal" },
  CONTACT_CREATE:      { icon: UserPlus,      tone: "emerald" },
  CONTACT_UPDATE:      { icon: PencilLine,    tone: "sky" },
  CONTACT_DELETE:      { icon: Trash2,        tone: "red" },
  WORKDAY_START:       { icon: Play,          tone: "emerald" },
  WORKDAY_PAUSE:       { icon: Pause,         tone: "amber" },
  WORKDAY_RESUME:      { icon: Play,          tone: "sky" },
  WORKDAY_FINISH:      { icon: Flag,          tone: "slate" },
  OPERATIONAL_ANNOUNCEMENT_ACKNOWLEDGE: { icon: Megaphone, tone: "slate" },
  // Audit 2026-09-21: written on prod but shown as a bare «Действие».
  WORKDAY_REOPEN:      { icon: RotateCcw,     tone: "amber" },
  WORKDAY_REOPEN_UNDO: { icon: Flag,          tone: "slate" },
  HRM_REQUEST_DECISION: { icon: ShieldCheck,  tone: "teal" },
  MESSAGE_BROADCAST:   { icon: Megaphone,     tone: "sky" },
  MESSAGE_DIRECT_SEND: { icon: MessageSquare, tone: "sky" },
  FIELD_ORGANIZATION_UPDATE: { icon: Building2, tone: "sky" },
  ORGANIZATION_BULK_ASSIGN: { icon: UserPlus, tone: "emerald" },
  ORGANIZATION_BULK_UNASSIGN: { icon: UserMinus, tone: "amber" },
  FIELD_ASSIGNMENT_UPSERT: { icon: UserCog,   tone: "sky" },
  FIELD_PRODUCT_PRESENTATION_UPLOAD: { icon: FileUp, tone: "purple" },
  // 2026-10-21: «Sil» on a presentation, and «Yadda saxla» on who sees the chosen ones.
  FIELD_PRODUCT_DELETE: { icon: Trash2, tone: "red" },
  FIELD_PRODUCT_VIEWERS_UPDATE: { icon: UserCog, tone: "sky" },
  FIELD_PRODUCT_GROUP_RENAME: { icon: PencilLine, tone: "sky" },
  FIELD_PRODUCT_GROUP_DELETE: { icon: Trash2, tone: "red" },
  ORDER_CREATE:        { icon: ShoppingCart,  tone: "emerald" },
  // 2026-10-10: zones a manager draws by hand on the live map («Свои зоны»).
  // Named from their first day, so the journal never reads «Действие» for them.
  MAP_ZONE_CREATE:     { icon: Hexagon,       tone: "emerald" },
  MAP_ZONE_UPDATE:     { icon: PencilLine,    tone: "sky" },
  MAP_ZONE_DELETE:     { icon: Trash2,        tone: "red" },
  // 2026-10-10: «Ссылка на местоположение» — a manager let somebody outside
  // the organization see where an employee is, and took that back. The row is
  // about the employee (agentId), so his managers see it in the journal.
  LOCATION_SHARE_LINK_CREATE: { icon: Link2,  tone: "violet" },
  LOCATION_SHARE_LINK_REVOKE: { icon: Link2Off, tone: "amber" },
  // 2026-10-20: joint visit — a manager in the field with one agent, and his
  // rating of the agent's work on a visit (the rating itself is not journalled).
  JOINT_VISIT_START:   { icon: UsersRound,    tone: "teal" },
  JOINT_VISIT_END:     { icon: Flag,          tone: "slate" },
  // 2026-10-30: the manager planned (or took back) a joint visit at a client of the agent's route.
  JOINT_VISIT_PLAN:    { icon: UsersRound,    tone: "teal" },
  JOINT_VISIT_PLAN_CANCEL: { icon: Flag,      tone: "slate" },
  VISIT_EVALUATION_SAVE: { icon: Star,        tone: "violet" },
  // 2026-11-01: written on prod and read as a bare «Əməliyyat · Qeyd» (owner:
  // «журнал активности — мало информации»): sign-in by code, client
  // assignments, norms, promotions and all of «Kadr uçotu».
  MOBILE_LOGIN_CODE_SENT:                    { icon: KeyRound,         tone: "slate" },
  MOBILE_LOGIN_CODE_ACCEPTED:                { icon: LogIn,            tone: "slate" },
  MOBILE_PASSWORD_SET_BY_CODE:               { icon: KeyRound,         tone: "slate" },
  WORKDAY_RETURN:                            { icon: RotateCcw,        tone: "amber" },
  CONTACT_BULK_ASSIGN:                       { icon: UserPlus,         tone: "emerald" },
  CONTACT_BULK_UNASSIGN:                     { icon: UserMinus,        tone: "amber" },
  CONTACT_BULK_TRANSFER:                     { icon: UsersRound,       tone: "sky" },
  CONTACT_CHANGE_REQUEST_SUBMIT:             { icon: Send,             tone: "sky" },
  CONTACT_CHANGE_REQUEST_DECISION:           { icon: ShieldCheck,      tone: "teal" },
  // A manager corrected an agent's request before deciding it (2026-12-29).
  CONTACT_CHANGE_REQUEST_EDITED:             { icon: PencilLine,       tone: "sky" },
  CONTACT_CREATE_REQUEST_EDITED:             { icon: PencilLine,       tone: "sky" },
  CUSTOMER_CREATE_REQUEST_EDITED:            { icon: PencilLine,       tone: "sky" },
  CONTACT_WORKPLACE_CREATE:                  { icon: Building2,        tone: "emerald" },
  CONTACT_WORKPLACE_UPDATE:                  { icon: Building2,        tone: "sky" },
  CONTACT_WORKPLACE_END:                     { icon: Building2,        tone: "amber" },
  CONTACT_CATEGORIES_SAVED:                  { icon: Settings,         tone: "slate" },
  FIELD_ORGANIZATION_CREATE:                 { icon: Building2,        tone: "emerald" },
  FIELD_ORGANIZATION_DELETE:                 { icon: Trash2,           tone: "red" },
  FIELD_ASSIGNMENT_END:                      { icon: UserMinus,        tone: "amber" },
  CUSTOMER_LOCATION_REQUEST:                 { icon: MapPin,           tone: "amber" },
  IMPORT_APPLY:                              { icon: FileUp,           tone: "purple" },
  DOCUMENT_ASSIGN:                           { icon: FileText,         tone: "sky" },
  VISIT_POLICY_CREATE:                       { icon: Settings,         tone: "emerald" },
  VISIT_POLICY_UPDATE:                       { icon: Settings,         tone: "sky" },
  VISIT_POLICY_DEACTIVATE:                   { icon: Settings,         tone: "amber" },
  COVERAGE_POLICY_DRAFT_CREATED:             { icon: Settings,         tone: "slate" },
  COVERAGE_POLICY_ACTIVATED:                 { icon: Settings,         tone: "teal" },
  KPI_POLICY_DRAFT_CREATED:                  { icon: Settings,         tone: "slate" },
  KPI_POLICY_ACTIVATED:                      { icon: Settings,         tone: "teal" },
  PHARMACY_PROMOTION_CREATE:                 { icon: Megaphone,        tone: "emerald" },
  PHARMACY_PROMOTION_VERSION_PUBLISH:        { icon: Send,             tone: "teal" },
  PHARMACY_PROMOTION_VERSION_RETIRE:         { icon: Flag,             tone: "slate" },
  PHARMACY_PROMOTION_EXECUTION_SUBMITTED:    { icon: CheckCircle2,     tone: "teal" },
  PHARMACY_PROMOTION_EVIDENCE_ADDED:         { icon: Camera,           tone: "purple" },
  WORK_CALENDAR_DELETE:                      { icon: Trash2,           tone: "red" },
  WORKFORCE_EMPLOYMENT_EVENT_RECORDED:       { icon: FileText,         tone: "slate" },
  MTM_ATTENDANCE_APPROVAL_REVOKED:           { icon: RotateCcw,        tone: "amber" },
  MTM_ATTENDANCE_BRANCH_PUBLISHED:           { icon: Building2,        tone: "sky" },
  MTM_ATTENDANCE_PRIMARY_BRANCH_PUBLISHED:   { icon: Building2,        tone: "sky" },
  MTM_ATTENDANCE_CALENDAR_ADDED:             { icon: CalendarDays,     tone: "violet" },
  MTM_ATTENDANCE_CALENDAR_CHANGED:           { icon: CalendarDays,     tone: "violet" },
  MTM_ATTENDANCE_CALENDAR_REMOVED:           { icon: CalendarDays,     tone: "red" },
  MTM_ATTENDANCE_DAY_KINDS_UPDATED:          { icon: CalendarDays,     tone: "slate" },
  MTM_ATTENDANCE_EMPLOYEE_CREATED:           { icon: UserPlus,         tone: "emerald" },
  MTM_ATTENDANCE_EMPLOYEE_ENROLLED:          { icon: UserPlus,         tone: "emerald" },
  MTM_ATTENDANCE_EMPLOYEE_UPDATED:           { icon: UserCog,          tone: "sky" },
  MTM_ATTENDANCE_EMPLOYEE_CARD_CHANGED:      { icon: UserCog,          tone: "sky" },
  MTM_ATTENDANCE_EMPLOYEE_DISMISSED:         { icon: UserMinus,        tone: "amber" },
  MTM_ATTENDANCE_EMPLOYEE_DELETED:           { icon: Trash2,           tone: "red" },
  MTM_ATTENDANCE_EMPLOYMENT_RECORDED:        { icon: FileText,         tone: "slate" },
  MTM_ATTENDANCE_EXPLANATION_REQUESTED:      { icon: MessageCircleQuestion, tone: "amber" },
  MTM_ATTENDANCE_EXPLANATION_ANSWERED:       { icon: MessageSquare,    tone: "sky" },
  MTM_ATTENDANCE_EXPLANATION_DECIDED:        { icon: ShieldCheck,      tone: "teal" },
  MTM_ATTENDANCE_HR_RECORDED:                { icon: FileText,         tone: "slate" },
  MTM_ATTENDANCE_HR_GRANTED:                 { icon: ShieldCheck,      tone: "teal" },
  MTM_ATTENDANCE_HR_REVOKED:                 { icon: ShieldAlert,      tone: "amber" },
  MTM_ATTENDANCE_INSTALLATION_REQUESTED:     { icon: Smartphone,       tone: "amber" },
  MTM_ATTENDANCE_INSTALLATION_RULE_CHANGED:  { icon: Settings,         tone: "slate" },
  MTM_ATTENDANCE_OUTSIDE_RULE_CHANGED:       { icon: Settings,         tone: "slate" },
  MTM_ATTENDANCE_QR_RULE_CHANGED:            { icon: QrCode,           tone: "slate" },
  MTM_ATTENDANCE_REMINDER_POLICY_CHANGED:    { icon: Bell,             tone: "slate" },
  MTM_ATTENDANCE_RISK_POLICY_CHANGED:        { icon: Settings,         tone: "slate" },
  MTM_ATTENDANCE_RISK_DISMISSED:             { icon: ShieldCheck,      tone: "teal" },
  MTM_ATTENDANCE_PARTICIPATION_CHANGED:      { icon: UserCog,          tone: "sky" },
  MTM_ATTENDANCE_REQUEST_SUBMITTED:          { icon: Send,             tone: "sky" },
  MTM_ATTENDANCE_REQUEST_CANCELLED:          { icon: RotateCcw,        tone: "slate" },
  MTM_ATTENDANCE_REQUEST_MANAGER_APPROVED:   { icon: CheckCircle2,     tone: "teal" },
  MTM_ATTENDANCE_REQUEST_DECIDED:            { icon: ShieldCheck,      tone: "teal" },
  MTM_ATTENDANCE_REQUEST_LIMITS_UPDATED:     { icon: Settings,         tone: "slate" },
  MTM_ATTENDANCE_SCREEN_PAIRING_STARTED:     { icon: MonitorSmartphone, tone: "violet" },
  MTM_ATTENDANCE_SCREEN_PAIRED:              { icon: MonitorSmartphone, tone: "teal" },
  MTM_ATTENDANCE_SCREEN_REVOKED:             { icon: MonitorSmartphone, tone: "amber" },
  MTM_ATTENDANCE_SHIFT_PUBLISHED:            { icon: CalendarDays,     tone: "sky" },
  MTM_ATTENDANCE_LEAVE_POLICY_PUBLISHED:     { icon: Settings,         tone: "slate" },
  MTM_ATTENDANCE_LEAVE_PROFILE_PUBLISHED:    { icon: Settings,         tone: "slate" },
  MTM_ATTENDANCE_LOCATION_POLICY_PUBLISHED:  { icon: MapPin,           tone: "slate" },
}

/**
 * The first mobile writers used lowercase verbs; those rows are still in the
 * journal. They mean exactly the canonical actions.
 */
const LEGACY_ACTIONS: Record<string, string> = {
  check_in: "CHECK_IN",
  check_out: "CHECK_OUT",
  upload_photo: "PHOTO_UPLOAD",
  complete_task: "TASK_COMPLETE",
  create_order: "ORDER_CREATE",
  login: "MOBILE_LOGIN",
  resolve_alert: "ALERT_RESOLVE",
}

/** The canonical code of an action as the journal stores it. */
export function canonicalAction(action: string): string {
  return LEGACY_ACTIONS[action] ?? action
}

const FALLBACK: ActionMeta = { icon: Activity, tone: "slate" }

export function actionMeta(action: string): ActionMeta {
  return META[canonicalAction(action)] ?? FALLBACK
}

/** i18n key under `mtmActivity.action.*`; unknown codes → `action.unknown`. */
export function actionLabelKey(action: string): string {
  const code = canonicalAction(action)
  return `action.${code in META ? code : "unknown"}`
}

/** Compliance codes a supervisor should be able to isolate in one click:
 *  geofence bypasses and failed mobile logins. */
export const VIOLATION_ACTIONS = ["CHECK_IN_FORCED", "MOBILE_LOGIN_FAILED"] as const

/** Deep-link an audit event to its source section. Only stable, kept sections
 *  are linked (distribution sub-sections are being retired, so linking to a
 *  removed page would 404). Unknown entity → null → the row is not clickable. */
const ENTITY_ROUTES: Record<string, string> = {
  visit: "/mtm/visits",
  photo: "/mtm/photos",
  agent: "/mtm/agents",
  alert: "/mtm/alerts",
}

export function entityHref(entity: string | null | undefined): string | null {
  if (!entity) return null
  return ENTITY_ROUTES[entity.toLowerCase()] ?? null
}

/** The office user the activity API resolved as the actor, when known. */
export interface ActivityActor {
  userId: string
  name: string
}

/**
 * Who a row says acted. The employee the row is about when they did it on the
 * phone, else the office user the journal recorded, else an honest «not
 * recorded» — never «System» for a person nobody wrote down.
 */
export function activityActorName(
  log: { agent?: { name?: string | null } | null; actor?: ActivityActor | null },
  t: (key: string) => string,
): string {
  return log.actor?.name || log.agent?.name || t("actorNotRecorded")
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function snapshotName(value: unknown): string | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? textOrNull((value as Record<string, unknown>).name)
    : null
}

/**
 * «Kimə / nəyə»: the client the API resolved, or the employee the row is about
 * when somebody else acted on him (owner, 2026-11-01).
 *
 * A row about an employee card names him from its own snapshot when the card
 * is gone: before #1100 (2026-10-26) a removal deleted the card, and the
 * journal's link to him went with it, so those rows had nobody to name. Only
 * the name — the snapshot's labels and map colour stay where the card keeps
 * them.
 */
export function activitySubjectName(
  log: {
    action: string
    agent?: { name?: string | null } | null
    actor?: ActivityActor | null
    subject?: ActivitySubject | null
    newData?: unknown
    oldData?: unknown
  },
  t: (key: string) => string,
): string | null {
  if (log.subject?.customerName) return log.subject.customerName
  const card = ["AGENT_CREATE", "AGENT_UPDATE", "AGENT_DELETE"].includes(canonicalAction(log.action))
    ? snapshotName(log.newData) ?? snapshotName(log.oldData)
    : null
  const about = textOrNull(log.agent?.name) ?? card
  return about && about !== activityActorName(log, t) ? about : null
}

function numberOrLength(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (Array.isArray(value)) return value.length
  return null
}

/**
 * A short phrase for rows that are about something other than a customer:
 * how many recipients a message had, how many organizations changed hands,
 * which presentation was uploaded. Null when the row carries no such fact.
 */
export function activityDataSummary(
  log: { action: string; newData?: unknown },
  t: (key: string, values?: Record<string, unknown>) => string,
  locale = "az",
): string | null {
  const data = log.newData && typeof log.newData === "object" && !Array.isArray(log.newData)
    ? log.newData as Record<string, unknown>
    : {}
  switch (canonicalAction(log.action)) {
    case "MESSAGE_BROADCAST":
    case "MESSAGE_DIRECT_SEND": {
      const count = numberOrLength(data.recipientAgentIds)
      return count != null ? t("detailRecipients", { count }) : null
    }
    case "ORGANIZATION_BULK_ASSIGN":
    case "ORGANIZATION_BULK_UNASSIGN": {
      const count = numberOrLength(data.changed) ?? numberOrLength(data.organizationIds)
      return count != null ? t("detailOrganizations", { count }) : null
    }
    case "FIELD_PRODUCT_PRESENTATION_UPLOAD":
      return typeof data.title === "string" && data.title.trim() ? data.title.trim() : null
    case "FIELD_PRODUCT_DELETE":
    case "FIELD_PRODUCT_GROUP_RENAME":
    case "FIELD_PRODUCT_GROUP_DELETE":
      return typeof data.name === "string" && data.name.trim() ? data.name.trim() : null
    case "FIELD_PRODUCT_VIEWERS_UPDATE": {
      const names = Array.isArray(data.productNames)
        ? data.productNames.filter((name): name is string => typeof name === "string" && name.trim() !== "")
        : []
      return names.length ? names.join(", ") : null
    }
    // Which zone: its name as the change left it (a removal keeps the name).
    case "MAP_ZONE_CREATE":
    case "MAP_ZONE_UPDATE":
    case "MAP_ZONE_DELETE":
      return typeof data.name === "string" && data.name.trim() ? data.name.trim() : null
    default:
      return activityFacts(data, t, locale)
  }
}

const KNOWN_KINDS = new Set(["LATE", "ABSENT", "PUBLIC_HOLIDAY", "COMPANY_HOLIDAY", "EXCEPTION_WORKDAY", "WEEKEND"])
const KNOWN_STATUSES = new Set(["ACCEPTED", "APPROVED", "REJECTED"])

/**
 * What the row's own payload says, in words: the day it is about, the name it
 * carries, what kind of day or absence, how a decision went, how many clients
 * changed hands. Owner, 2026-11-01: «журнал активности — мало информации» —
 * «İzahatı rədd etdi» needs «30 oktyabr · gecikmə» next to it to mean anything.
 * A phone is shown only as the writer already masked it.
 */
function activityFacts(data: Record<string, unknown>, t: (key: string, values?: Record<string, unknown>) => string, locale: string): string | null {
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
  const parts: string[] = []
  const day = text(data.date)
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) parts.push(formatDate(`${day}T12:00:00Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" }))
  const name = text(data.name) ?? text(data.title)
  if (name) parts.push(name)
  const kind = text(data.kind)
  if (kind && KNOWN_KINDS.has(kind)) parts.push(t(`detailKind.${kind}`))
  const status = text(data.status)
  if (status && KNOWN_STATUSES.has(status)) parts.push(t(`detailStatus.${status}`))
  const phone = text(data.phone)
  if (phone && phone.includes("•")) parts.push(phone)
  if (data.reason === "whatsapp_code") parts.push(t("detailByWhatsappCode"))
  const clients = numberOrLength(data.contactIds)
  if (clients != null) parts.push(t("detailClients", { count: clients }))
  return parts.length ? parts.join(" · ") : null
}

/** What the activity API resolved a row to be about (see activity/route.ts). */
export interface ActivitySubject {
  customerName: string | null
  visitId: string | null
  routeId: string | null
}

/**
 * The exact record a row is about — the visit, then the route — falling back
 * to the section. Before, every visit row opened the whole visits list.
 */
export function activityRowHref(log: { entity?: string | null; subject?: ActivitySubject | null }): string | null {
  const visitId = log.subject?.visitId
  if (visitId) return `/mtm/visits?visitId=${encodeURIComponent(visitId)}`
  const routeId = log.subject?.routeId
  if (routeId) return `/mtm/routes?routeId=${encodeURIComponent(routeId)}`
  return entityHref(log.entity)
}

/** metadataKind → i18n key for a short human note in the Details cell. */
const KIND_KEY: Record<string, string> = {
  force_checkin: "kindForceCheckin",
  login_failed: "kindLoginFailed",
  auto_link: "kindAutoLink",
  settings_change: "kindSettingsChange",
  settings_update: "kindSettingsChange",
}

export function kindKey(metadataKind: string | null | undefined): string | null {
  if (!metadataKind) return null
  return KIND_KEY[metadataKind] ?? null
}

/** Relative time using the mtmActivity translator (t). */
export function relativeTime(iso: string, t: (k: string, v?: Record<string, unknown>) => string): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const min = Math.floor(diffMs / 60000)
  if (min < 1) return t("relNow")
  if (min < 60) return t("relMin", { n: min })
  const h = Math.floor(min / 60)
  if (h < 24) return t("relHour", { n: h })
  const d = Math.floor(h / 24)
  return t("relDay", { n: d })
}

/** Local YYYY-MM-DD key for day grouping (viewer's timezone). */
export function dayKeyOf(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/** Human day-header label: Today / Yesterday / locale date. */
export function dayLabel(iso: string, t: (k: string) => string, locale: string): string {
  const d = new Date(iso)
  const today = new Date()
  const yest = new Date(); yest.setDate(today.getDate() - 1)
  if (dayKeyOf(iso) === dayKeyOf(today.toISOString())) return t("dayToday")
  if (dayKeyOf(iso) === dayKeyOf(yest.toISOString())) return t("dayYesterday")
  // Not toLocaleDateString: an ICU build without Azerbaijani data renders the
  // journal headers as "2026 M09 5" (field UX audit W-02, task C2).
  return formatDate(iso, locale, { day: "numeric", month: "long", year: "numeric" })
}
