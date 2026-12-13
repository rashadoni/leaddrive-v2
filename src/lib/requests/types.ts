/**
 * «Sorğular»: what a kind of request asks and who decides it. Pure — the form,
 * the settings screen, the server and the tests read the same rules.
 *
 * Four kinds are ready and live here; an organization that never touches them
 * has no rows, and a better default reaches it with a release. A kind somebody
 * changed, or made, is a row of `approval_types` with the same shape.
 */
export const FIELD_NAMES = ["amount", "date", "period", "file", "customer", "items", "note"] as const
export type FieldName = (typeof FIELD_NAMES)[number]
export const FIELD_MODES = ["off", "optional", "required"] as const
export type FieldMode = (typeof FIELD_MODES)[number]
export type TypeFields = Record<FieldName, FieldMode>

/**
 * One step of the decision. `manager` — «Rəhbəri» of whoever asks; `user` — any
 * one of the named people; `role` — anyone of the role. `above`: only when the
 * amount is more than this.
 */
export interface TypeStep {
  who: "manager" | "user" | "role"
  userIds?: string[]
  role?: string
  above?: number | null
}

export const READY_KEYS = ["leave", "expense", "purchase", "free"] as const
export type ReadyKey = (typeof READY_KEYS)[number]
export const isReadyKey = (key: string): key is ReadyKey => (READY_KEYS as readonly string[]).includes(key)

/** What an approval prepares: a draft payment order, a request in «Təchizat», nothing. */
export const AFTERS = ["none", "payment", "purchase"] as const
export type After = (typeof AFTERS)[number]

export interface RequestType {
  key: string
  /** Null: a ready kind under its own name in the reader's language. */
  name: string | null
  fields: TypeFields
  steps: TypeStep[]
  after: After
  remindDaily: boolean
  isActive: boolean
}

export const MAX_STEPS = 5
export const MAX_STEP_USERS = 10
export const MAX_ITEMS = 30
export const REQUEST_FILE_MAX_BYTES = 10 * 1024 * 1024
export const REQUEST_FILES_MAX = 5
/** The roles a step may name: those a person of the CRM holds. */
export const STEP_ROLES = ["admin", "manager", "sales", "support"] as const

const off: TypeFields = { amount: "off", date: "off", period: "off", file: "off", customer: "off", items: "off", note: "off" }
const byManager: TypeStep[] = [{ who: "manager" }]

export const READY_TYPES: Record<ReadyKey, RequestType> = {
  leave: { key: "leave", name: null, fields: { ...off, period: "required", note: "optional" }, steps: byManager, after: "none", remindDaily: true, isActive: true },
  expense: { key: "expense", name: null, fields: { ...off, amount: "required", date: "optional", file: "optional", customer: "optional", note: "optional" }, steps: byManager, after: "payment", remindDaily: true, isActive: true },
  purchase: { key: "purchase", name: null, fields: { ...off, amount: "optional", items: "required", file: "optional", note: "optional" }, steps: byManager, after: "purchase", remindDaily: true, isActive: true },
  free: { key: "free", name: null, fields: { ...off, file: "optional", note: "optional" }, steps: byManager, after: "none", remindDaily: true, isActive: true },
}

export const NEW_TYPE: Omit<RequestType, "key" | "name"> = { fields: { ...off, note: "optional" }, steps: byManager, after: "none", remindDaily: true, isActive: true }

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)

export function readFields(value: unknown): TypeFields {
  const given = isObject(value) ? value : {}
  return Object.fromEntries(FIELD_NAMES.map((name) => [name, FIELD_MODES.includes(given[name] as FieldMode) ? given[name] : "off"])) as TypeFields
}

/** The steps as written, or null when one of them does not read. */
export function readSteps(value: unknown): TypeStep[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_STEPS) return null
  const steps: TypeStep[] = []
  for (const raw of value) {
    if (!isObject(raw)) return null
    const above = raw.above === undefined || raw.above === null ? null : Number(raw.above)
    if (above !== null && !(Number.isFinite(above) && above > 0 && above < 1e12)) return null
    if (raw.who === "manager") steps.push({ who: "manager", above })
    else if (raw.who === "user") {
      const userIds = Array.isArray(raw.userIds) ? [...new Set(raw.userIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64))] : []
      if (userIds.length === 0 || userIds.length > MAX_STEP_USERS) return null
      steps.push({ who: "user", userIds, above })
    } else if (raw.who === "role") {
      if (!(STEP_ROLES as readonly string[]).includes(String(raw.role))) return null
      steps.push({ who: "role", role: String(raw.role), above })
    } else return null
  }
  return steps
}

export type TypeProblem =
  | { code: "NAME_REQUIRED" }
  | { code: "STEPS_REQUIRED" }
  /** A step waits for an amount the form never asks. */
  | { code: "ABOVE_WITHOUT_AMOUNT"; step: number }
  /** Below the threshold nobody would decide. */
  | { code: "NO_STEP_ALWAYS" }

/** The field an outcome is made of: a payment needs a sum, a purchase its list. */
export const afterNeeds = (after: After): "amount" | "items" | null => (after === "payment" ? "amount" : after === "purchase" ? "items" : null)

/** What this kind really prepares: nothing while the field it is made of may be left empty. */
export function effectiveAfter(after: unknown, fields: TypeFields): After {
  const known = AFTERS.includes(after as After) ? (after as After) : "none"
  const needs = afterNeeds(known)
  return needs && fields[needs] !== "required" ? "none" : known
}

export function typeProblems(type: Pick<RequestType, "key" | "name" | "fields" | "steps">): TypeProblem[] {
  const problems: TypeProblem[] = []
  if (!isReadyKey(type.key) && !type.name?.trim()) problems.push({ code: "NAME_REQUIRED" })
  if (type.steps.length === 0) return [...problems, { code: "STEPS_REQUIRED" }]
  type.steps.forEach((step, index) => {
    if (step.above && type.fields.amount !== "required") problems.push({ code: "ABOVE_WITHOUT_AMOUNT", step: index })
  })
  if (!type.steps.some((step) => !step.above)) problems.push({ code: "NO_STEP_ALWAYS" })
  return problems
}

/** A request over days needs no heading: the days say it. */
export const needsTitle = (fields: TypeFields) => fields.period !== "required"

export interface RequestItem {
  name: string
  quantity: number
}

export interface RequestInput {
  title?: string
  note?: string
  amount?: number | null
  date?: string
  periodStart?: string
  periodEnd?: string
  startTime?: string
  endTime?: string
  items?: RequestItem[]
  companyId?: string | null
  contactId?: string | null
}

export type InputProblem = { field: "title" | FieldName; code: "required" | "bad_amount" | "bad_date" | "bad_period" | "bad_time" | "bad_items" }

const DAY = /^\d{4}-\d{2}-\d{2}$/
export const isDay = (value: string | undefined): value is string => Boolean(value && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value))
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** What is missing or wrong, field by field, in the order of the form. */
export function inputProblems(fields: TypeFields, input: RequestInput, fileCount: number): InputProblem[] {
  const problems: InputProblem[] = []
  const on = (name: FieldName) => fields[name] !== "off"
  const must = (name: FieldName) => fields[name] === "required"
  if (needsTitle(fields) && !input.title?.trim()) problems.push({ field: "title", code: "required" })
  if (on("period")) {
    const { periodStart: from, periodEnd: to } = input
    if (!from && !to) { if (must("period")) problems.push({ field: "period", code: "required" }) }
    else if (!isDay(from) || !isDay(to)) problems.push({ field: "period", code: "bad_date" })
    else if (to < from) problems.push({ field: "period", code: "bad_period" })
    else if (input.startTime || input.endTime) {
      if (from !== to || !TIME.test(input.startTime ?? "") || !TIME.test(input.endTime ?? "") || input.endTime! <= input.startTime!) problems.push({ field: "period", code: "bad_time" })
    }
  }
  if (on("items")) {
    const items = input.items ?? []
    if (items.length === 0) { if (must("items")) problems.push({ field: "items", code: "required" }) }
    else if (items.length > MAX_ITEMS || items.some((item) => !item.name.trim() || !(item.quantity > 0))) problems.push({ field: "items", code: "bad_items" })
  }
  if (on("amount")) {
    const amount = input.amount
    if (amount === undefined || amount === null) { if (must("amount")) problems.push({ field: "amount", code: "required" }) }
    else if (!(Number.isFinite(amount) && amount > 0 && amount < 1e12)) problems.push({ field: "amount", code: "bad_amount" })
  }
  if (on("date")) {
    if (!input.date) { if (must("date")) problems.push({ field: "date", code: "required" }) }
    else if (!isDay(input.date)) problems.push({ field: "date", code: "bad_date" })
  }
  if (must("customer") && !input.companyId && !input.contactId) problems.push({ field: "customer", code: "required" })
  if (must("note") && !input.note?.trim()) problems.push({ field: "note", code: "required" })
  if (must("file") && fileCount === 0) problems.push({ field: "file", code: "required" })
  return problems
}

/** The steps this request goes through: those without a threshold and those its amount passes. */
export function stepsFor(steps: readonly TypeStep[], amount: number | null | undefined): TypeStep[] {
  return steps.filter((step) => !step.above || (amount ?? 0) > step.above)
}

/** Monday to Friday between two days, both included. Holidays are the attendance module's. */
export function workingDays(from: string, to: string): number {
  let count = 0
  for (let at = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); at <= end && count < 1000; at += 86_400_000) {
    const day = new Date(at).getUTCDay()
    if (day !== 0 && day !== 6) count += 1
  }
  return count
}
