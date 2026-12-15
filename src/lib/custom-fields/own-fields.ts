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

export const OWN_FIELD_TYPES = ["text", "textarea", "number", "date", "select", "multiselect", "boolean"] as const
export type OwnFieldType = (typeof OWN_FIELD_TYPES)[number]

/**
 * «Список, несколько значений» (owner 2026-12-15: «я тут не могу выбрать ещё один продукт»). Stored as an array
 * of the chosen options, in the order of the field's options: `["Visitor Analytics", "CRM"]`. A value stored by
 * the field while it was a one-choice list (a plain string) reads as a one-item array everywhere — the form,
 * the card, filters, groups and sorting — and the next save of the record writes it as an array, so an
 * administrator turns a «list» into «several» without a rewrite of the records and without losing a value.
 * Tasks keep their own fields elsewhere and do not offer it.
 */
export const OWN_MULTI_TYPE = "multiselect"
export const OWN_MULTI_CHOICES_MAX = 50
/** The kinds of record a «several values» field may be defined on. */
export const OWN_MULTI_ENTITIES: readonly OwnFieldEntity[] = ["deal", "company", "contact", "lead"]
/** A field whose value is one or several of its options. */
export const isChoiceField = (def: Pick<OwnFieldDef, "fieldType">): boolean =>
  def.fieldType === "select" || def.fieldType === OWN_MULTI_TYPE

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

export type OwnFieldValue = string | number | boolean | string[]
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
    || (Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() === ""))
}

/**
 * Text typed for a «several values» field — a default in Settings, a cell of a spreadsheet — as the
 * options it names: the whole text when it is one option (an option may hold a comma), else its
 * pieces between commas, semicolons or line breaks.
 */
export function splitOwnChoices(text: string, options: readonly string[]): string[] {
  const whole = text.trim()
  if (options.includes(whole)) return [whole]
  return whole.split(/[,;\n]/).map((piece) => piece.trim()).filter(Boolean)
}

/**
 * A stored value as the field reads it today: a «several values» field holds an array (a plain
 * string — saved while the field was one choice — becomes one item); a one-choice list stored as a
 * one-item array (saved while it was «several») is that item. Anything that is no value is null.
 */
export function normalizeOwnValue(def: Pick<OwnFieldDef, "fieldType">, value: unknown): OwnFieldValue | null {
  if (def.fieldType === OWN_MULTI_TYPE) {
    const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : null
    if (!items) return null
    const chosen = [...new Set(items.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean))]
    return chosen.length > 0 ? chosen : null
  }
  if (Array.isArray(value)) {
    const items = value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    return items.length === 1 && def.fieldType === "select" ? items[0] : null
  }
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : null
}

/** Two values are one: arrays by their items in order. */
export function sameOwnValue(a: OwnFieldValue | null, b: OwnFieldValue | null): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index])
  }
  return a === b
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
export function coerceOwnFieldValue(
  def: Pick<OwnFieldDef, "fieldType" | "options">,
  raw: unknown,
  /** Choices the record already holds: an option removed since may stay, never be chosen anew. */
  kept: readonly string[] = [],
): CoercedOwnValue {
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
      // One item of an array is one choice: a value sent while the field was «several values».
      const one = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw
      if (typeof one !== "string") return { ok: false, reason: "NOT_AN_OPTION" }
      const choice = one.trim()
      return def.options.includes(choice) || kept.includes(choice) ? { ok: true, value: choice } : { ok: false, reason: "NOT_AN_OPTION" }
    }
    case OWN_MULTI_TYPE: {
      const items = typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : null
      if (!items || items.some((item) => typeof item !== "string")) return { ok: false, reason: "NOT_AN_OPTION" }
      const chosen = new Set((items as string[]).map((item) => item.trim()).filter(Boolean))
      if (chosen.size > OWN_MULTI_CHOICES_MAX) return { ok: false, reason: "TOO_LONG" }
      for (const choice of chosen) {
        if (!def.options.includes(choice) && !kept.includes(choice)) return { ok: false, reason: "NOT_AN_OPTION" }
      }
      // The field's order, whatever order they were ticked in; a kept removed option after them.
      const ordered = [...def.options.filter((option) => chosen.has(option)), ...[...chosen].filter((choice) => !def.options.includes(choice))]
      return { ok: true, value: ordered.length > 0 ? ordered : null }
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

function storedValue(existing: Record<string, unknown>, def: Pick<OwnFieldDef, "fieldName" | "fieldType">): OwnFieldValue | null {
  return normalizeOwnValue(def, existing[def.fieldName])
}

/** The choices a stored value holds, as `kept` for coercion. */
function choicesOf(value: OwnFieldValue | null): string[] {
  return Array.isArray(value) ? value : typeof value === "string" ? [value] : []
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
    const from = storedValue(existing, def)
    const coerced = coerceOwnFieldValue(def, raw, choicesOf(from))
    if (!coerced.ok) {
      return { ok: false, problem: { code: "INVALID_VALUE", field, label: def.fieldLabel, reason: coerced.reason } }
    }
    const to = coerced.value
    if (def.adminOnly && !mayChangeLocked) {
      if (sameOwnValue(from, to)) continue
      return { ok: false, problem: { code: "FIELD_LOCKED", field, label: def.fieldLabel } }
    }
    // Named and empty: refused even when it was empty before — a form that
    // sends every field is how a required one finally gets its value.
    if (to === null && def.isRequired) {
      return { ok: false, problem: { code: "REQUIRED_FIELD", field, label: def.fieldLabel } }
    }
    if (sameOwnValue(from, to)) continue
    if (to === null) remove.push(field)
    else set[field] = to
    changes.push({ field, label: def.fieldLabel, from, to })
  }

  if (input.requireAll) {
    for (const def of defs) {
      if (!def.isRequired || (def.adminOnly && !mayChangeLocked)) continue
      const value = def.fieldName in set ? set[def.fieldName] : storedValue(existing, def)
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
    const raw = def.fieldType === OWN_MULTI_TYPE ? splitOwnChoices(def.defaultValue!, def.options) : def.defaultValue
    const coerced = coerceOwnFieldValue(def, raw)
    if (coerced.ok && coerced.value !== null) values[def.fieldName] = coerced.value
  }
  return values
}

/** Stored values of the fields that exist today, by field name; anything else on the record is left out. */
export function readOwnFieldValues(defs: readonly OwnFieldDef[], stored: unknown): Record<string, OwnFieldValue | null> {
  const record = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  return Object.fromEntries(defs.map((def) => [def.fieldName, storedValue(record, def)]))
}

/** The fields of a record still waiting for a value, by level — what the card marks red and blue. */
export function unfilledOwnFields(defs: readonly OwnFieldDef[], stored: unknown): { required: OwnFieldDef[]; recommended: OwnFieldDef[] } {
  const values = readOwnFieldValues(defs, stored)
  const empty = defs.filter((def) => isEmptyOwnValue(values[def.fieldName]))
  return { required: empty.filter((def) => def.isRequired), recommended: empty.filter((def) => def.isRecommended && !def.isRequired) }
}

/**
 * Whether Settings may change a field's type, where «several values» is concerned: a one-choice list becomes
 * «several» (each stored choice reads as one item), and «several» goes back to one choice only when no record
 * holds more than one (`heldMoreThanOne`, counted by the server). Every other change into or out of «several»
 * would leave values the field cannot read — refused. Changes between the other types are as they always were.
 */
export type OwnTypeChangeRefusal = "TYPE_CHANGE_NOT_ALLOWED" | "SEVERAL_VALUES_HELD" | "MULTI_NOT_FOR_ENTITY"

export function ownTypeChangeRefusal(input: {
  entityType: string
  from: string | null
  to: string
  heldMoreThanOne?: number
}): OwnTypeChangeRefusal | null {
  const { from, to } = input
  if (to === OWN_MULTI_TYPE && !(OWN_MULTI_ENTITIES as readonly string[]).includes(input.entityType)) return "MULTI_NOT_FOR_ENTITY"
  if (from === null || from === to) return null
  if (from !== OWN_MULTI_TYPE && to !== OWN_MULTI_TYPE) return null
  if (from === "select" && to === OWN_MULTI_TYPE) return null
  if (from === OWN_MULTI_TYPE && to === "select") return (input.heldMoreThanOne ?? 0) > 0 ? "SEVERAL_VALUES_HELD" : null
  return "TYPE_CHANGE_NOT_ALLOWED"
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
