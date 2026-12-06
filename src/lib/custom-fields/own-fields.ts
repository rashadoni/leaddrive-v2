/**
 * The organisation's own fields on a record — what a value may be and who may
 * change it (owner 2026-12-05: a SaaS, so a distributor and any other business
 * each describe their own deal; mock «Столбцы в списках» — «Да, начинай»).
 *
 * A field is defined in Settings → Custom fields (`CustomField`); its values
 * live on the record as `{ fieldName: value }` (`Deal.customFields`). Three
 * things are decided here and nowhere else, for the server and the screen alike:
 *
 *  - the value fits the field's type (a number is a number, a choice is one of
 *    the field's options);
 *  - a required field (red star) cannot be left empty by the save that touches
 *    it; a recommended one (blue star) only asks;
 *  - a field marked «меняет только администратор» is changed by an
 *    administrator alone — for everyone else it is refused by name, never
 *    dropped in silence.
 *
 * Pure: no database, safe to import from a client component.
 */

export const OWN_FIELD_ENTITIES = ["deal", "company", "contact", "lead", "task"] as const
export type OwnFieldEntity = (typeof OWN_FIELD_ENTITIES)[number]

export const OWN_FIELD_TYPES = ["text", "textarea", "number", "date", "select", "boolean"] as const
export type OwnFieldType = (typeof OWN_FIELD_TYPES)[number]

export const OWN_FIELD_TEXT_MAX = 500
export const OWN_FIELD_LONG_TEXT_MAX = 5000
export const OWN_FIELD_DESCRIPTION_MAX = 300

export interface OwnFieldDef {
  id: string
  fieldName: string
  fieldLabel: string
  fieldType: string
  options: string[]
  isRequired: boolean
  isRecommended: boolean
  adminOnly: boolean
  defaultValue: string | null
  sortOrder: number
  /** «Зачем это поле»: under ⓘ beside the field and in the warning about an empty recommended one. */
  description?: string | null
}

export type OwnFieldValue = string | number | boolean
export type OwnFieldValues = Record<string, OwnFieldValue>

export type OwnFieldRequirement = "optional" | "recommended" | "required"

export function requirementOf(def: Pick<OwnFieldDef, "isRequired" | "isRecommended">): OwnFieldRequirement {
  return def.isRequired ? "required" : def.isRecommended ? "recommended" : "optional"
}

/** The two flags a requirement level is stored as; never both. */
export function requirementFlags(level: OwnFieldRequirement): { isRequired: boolean; isRecommended: boolean } {
  return { isRequired: level === "required", isRecommended: level === "recommended" }
}

/** Who «администратор» is for a locked field. An API key acts as an admin (it arrives with that role). */
export function changesLockedOwnFields(role: string | null | undefined): boolean {
  return role === "admin" || role === "superadmin"
}

/** Nothing was entered. `false` and `0` are values. */
export function isEmptyOwnValue(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "")
}

export type OwnValueRefusal = "NOT_TEXT" | "TOO_LONG" | "NOT_A_NUMBER" | "NOT_A_DATE" | "NOT_AN_OPTION" | "NOT_A_BOOLEAN"

export type CoercedOwnValue =
  | { ok: true; value: OwnFieldValue | null }
  | { ok: false; reason: OwnValueRefusal }

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

function realDay(text: string): boolean {
  const match = DAY.exec(text)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/**
 * One entered value as it is stored. `null` — the field is cleared. A date is a
 * calendar day (`YYYY-MM-DD`), never a moment: «срок поставки 12 марта» must not
 * move with the reader's time zone.
 */
export function coerceOwnFieldValue(def: Pick<OwnFieldDef, "fieldType" | "options">, raw: unknown): CoercedOwnValue {
  if (isEmptyOwnValue(raw)) return { ok: true, value: null }
  switch (def.fieldType) {
    case "number": {
      const number = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim().replace(",", ".")) : NaN
      return Number.isFinite(number) ? { ok: true, value: number } : { ok: false, reason: "NOT_A_NUMBER" }
    }
    case "boolean": {
      if (typeof raw === "boolean") return { ok: true, value: raw }
      if (raw === "true" || raw === "false") return { ok: true, value: raw === "true" }
      return { ok: false, reason: "NOT_A_BOOLEAN" }
    }
    case "date": {
      if (typeof raw !== "string") return { ok: false, reason: "NOT_A_DATE" }
      const day = raw.trim().slice(0, 10)
      return realDay(day) ? { ok: true, value: day } : { ok: false, reason: "NOT_A_DATE" }
    }
    case "select": {
      if (typeof raw !== "string") return { ok: false, reason: "NOT_AN_OPTION" }
      const choice = raw.trim()
      return def.options.includes(choice) ? { ok: true, value: choice } : { ok: false, reason: "NOT_AN_OPTION" }
    }
    default: {
      // text, textarea and any type this version does not know: kept as text.
      if (typeof raw !== "string" && typeof raw !== "number") return { ok: false, reason: "NOT_TEXT" }
      const text = String(raw).trim()
      const max = def.fieldType === "textarea" ? OWN_FIELD_LONG_TEXT_MAX : OWN_FIELD_TEXT_MAX
      return text.length <= max ? { ok: true, value: text } : { ok: false, reason: "TOO_LONG" }
    }
  }
}

export type OwnFieldProblem =
  | { code: "UNKNOWN_FIELD"; field: string }
  | { code: "FIELD_LOCKED"; field: string; label: string }
  | { code: "REQUIRED_FIELD"; field: string; label: string }
  | { code: "INVALID_VALUE"; field: string; label: string; reason: OwnValueRefusal }

export interface OwnFieldChange {
  field: string
  label: string
  from: OwnFieldValue | null
  to: OwnFieldValue | null
}

export type OwnFieldPatchResult =
  | { ok: true; set: OwnFieldValues; remove: string[]; changes: OwnFieldChange[] }
  | { ok: false; problem: OwnFieldProblem }

function storedValue(existing: Record<string, unknown>, field: string): OwnFieldValue | null {
  const value = existing[field]
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : null
}

/**
 * What a save of own fields does to a record: the keys to set, the keys to
 * remove, and what changed — or the first reason it is refused.
 *
 * Only the fields named in `patch` are touched, so two people editing
 * different fields of one record do not undo each other. A value equal to the
 * stored one is not a change (a form sends every field back; a locked field
 * sent back untouched is not an attempt to change it). A required field named
 * in the patch has to carry a value; one the patch does not name is not asked
 * about, so a record made before the field became required can still be
 * edited elsewhere.
 *
 * `requireAll` — a new record: every required field the person may fill has to
 * be filled, not only the ones they sent.
 */
export function applyOwnFieldPatch(input: {
  defs: readonly OwnFieldDef[]
  existing: Record<string, unknown>
  patch: Record<string, unknown>
  mayChangeLocked: boolean
  requireAll?: boolean
}): OwnFieldPatchResult {
  const { defs, existing, patch, mayChangeLocked } = input
  const byName = new Map(defs.map((def) => [def.fieldName, def]))
  const set: OwnFieldValues = {}
  const remove: string[] = []
  const changes: OwnFieldChange[] = []

  for (const [field, raw] of Object.entries(patch)) {
    const def = byName.get(field)
    if (!def) return { ok: false, problem: { code: "UNKNOWN_FIELD", field } }
    const coerced = coerceOwnFieldValue(def, raw)
    if (!coerced.ok) {
      return { ok: false, problem: { code: "INVALID_VALUE", field, label: def.fieldLabel, reason: coerced.reason } }
    }
    const from = storedValue(existing, field)
    const to = coerced.value
    if (def.adminOnly && !mayChangeLocked) {
      if (from === to) continue
      return { ok: false, problem: { code: "FIELD_LOCKED", field, label: def.fieldLabel } }
    }
    // Named and empty: refused even when it was empty before — a form that
    // sends every field is how a required one finally gets its value.
    if (to === null && def.isRequired) {
      return { ok: false, problem: { code: "REQUIRED_FIELD", field, label: def.fieldLabel } }
    }
    if (from === to) continue
    if (to === null) remove.push(field)
    else set[field] = to
    changes.push({ field, label: def.fieldLabel, from, to })
  }

  if (input.requireAll) {
    for (const def of defs) {
      if (!def.isRequired || (def.adminOnly && !mayChangeLocked)) continue
      const value = def.fieldName in set ? set[def.fieldName] : storedValue(existing, def.fieldName)
      if (isEmptyOwnValue(value)) {
        return { ok: false, problem: { code: "REQUIRED_FIELD", field: def.fieldName, label: def.fieldLabel } }
      }
    }
  }

  return { ok: true, set, remove, changes }
}

/** The values a new record starts with: each field's default, when it fits the field's type. */
export function ownFieldDefaults(defs: readonly OwnFieldDef[]): OwnFieldValues {
  const values: OwnFieldValues = {}
  for (const def of defs) {
    if (isEmptyOwnValue(def.defaultValue)) continue
    const coerced = coerceOwnFieldValue(def, def.defaultValue)
    if (coerced.ok && coerced.value !== null) values[def.fieldName] = coerced.value
  }
  return values
}

/** Stored values of the fields that exist today, by field name; anything else on the record is left out. */
export function readOwnFieldValues(defs: readonly OwnFieldDef[], stored: unknown): Record<string, OwnFieldValue | null> {
  const record = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  return Object.fromEntries(defs.map((def) => [def.fieldName, storedValue(record, def.fieldName)]))
}

/** The fields of a record still waiting for a value, by level — what the card marks red and blue. */
export function unfilledOwnFields(defs: readonly OwnFieldDef[], stored: unknown): { required: OwnFieldDef[]; recommended: OwnFieldDef[] } {
  const values = readOwnFieldValues(defs, stored)
  const empty = defs.filter((def) => isEmptyOwnValue(values[def.fieldName]))
  return { required: empty.filter((def) => def.isRequired), recommended: empty.filter((def) => def.isRecommended && !def.isRequired) }
}

/** English, for the API's `error`; the screens read `problem` and say it in the person's language. */
export function ownFieldProblemMessage(problem: OwnFieldProblem): string {
  switch (problem.code) {
    case "UNKNOWN_FIELD": return `The organisation has no own field "${problem.field}"`
    case "FIELD_LOCKED": return `Only an administrator changes the field "${problem.label}"`
    case "REQUIRED_FIELD": return `The field "${problem.label}" is required`
    case "INVALID_VALUE": return `The value of the field "${problem.label}" does not fit its type`
  }
}
