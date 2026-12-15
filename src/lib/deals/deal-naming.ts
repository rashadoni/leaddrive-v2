import { z } from "zod"
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"

/**
 * A deal's code and a name assembled by the organisation's own rule (owner 2026-12-05, after
 * the Dynamics 365 onboarding recording; mock «Код и название сделки» — «Да, делай»).
 *
 * One setting for the whole organisation, `Organization.settings.dealNaming`, changed only by an
 * administrator. Nothing set — both off, and deals work as they always did: the name is typed,
 * there is no code.
 *
 * - The code is `<PREFIX>-<number>`, the number from the organisation's own counter
 *   (`organizations.dealCodeLast`), padded to `digits`. Issued once, at creation, and never
 *   changed — not when the prefix changes, not when codes are turned off.
 * - The name is the chosen parts of the deal — company, contact, owner, pipeline, any own field —
 *   joined by the separator, with the deal's note (`nameNote`) always last. An empty part is left
 *   out together with its separator. Nothing at all — the name is the code.
 *
 * Pure: the server (src/lib/deals/deal-naming-store.ts) and the form compose a name with the same
 * functions, so what the form shows is what is saved.
 */

export const DEAL_NAME_STANDARD_PARTS = ["company", "contact", "owner", "pipeline"] as const
export type DealNameStandardPart = (typeof DEAL_NAME_STANDARD_PARTS)[number]

export const DEAL_NAME_SEPARATORS = [" — ", " / ", " · ", ", "] as const
export const DEAL_NAME_PARTS_MAX = 5
export const DEAL_CODE_PREFIX_MAX = 8
export const DEAL_CODE_DIGITS = [4, 5, 6] as const
export const DEAL_NAME_MAX = 200
export const DEAL_NAME_NOTE_MAX = 120

export interface DealNaming {
  code: { enabled: boolean; prefix: string; digits: number }
  name: { enabled: boolean; parts: string[]; separator: string }
}

export const DEAL_NAMING_DEFAULT: DealNaming = {
  code: { enabled: false, prefix: "", digits: 5 },
  name: { enabled: false, parts: ["company", "contact"], separator: " — " },
}

const OWN_PREFIX = "own:"

export function isOwnNamePart(part: string): boolean {
  return part.startsWith(OWN_PREFIX) && part.length > OWN_PREFIX.length
}

export function ownNamePartField(part: string): string | null {
  return isOwnNamePart(part) ? part.slice(OWN_PREFIX.length) : null
}

export function ownNamePart(fieldName: string): string {
  return `${OWN_PREFIX}${fieldName}`
}

function isNamePart(part: unknown): part is string {
  if (typeof part !== "string" || part.length > 210) return false
  return (DEAL_NAME_STANDARD_PARTS as readonly string[]).includes(part) || isOwnNamePart(part)
}

/** Letters and digits only, upper case, at most eight: «aze-» → «AZE». */
export function normalizeDealCodePrefix(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, DEAL_CODE_PREFIX_MAX) : ""
}

/**
 * The setting as stored, whatever it holds: a value from before a field existed, or one written
 * by hand, reads as the nearest thing that makes sense — never a refusal to create a deal.
 */
export function readDealNaming(settings: unknown): DealNaming {
  const root = settings && typeof settings === "object" ? (settings as Record<string, unknown>).dealNaming : null
  if (!root || typeof root !== "object") return DEAL_NAMING_DEFAULT
  const raw = root as { code?: Record<string, unknown>; name?: Record<string, unknown> }
  const code = raw.code && typeof raw.code === "object" ? raw.code : {}
  const name = raw.name && typeof raw.name === "object" ? raw.name : {}
  const digits = (DEAL_CODE_DIGITS as readonly number[]).includes(code.digits as number) ? (code.digits as number) : DEAL_NAMING_DEFAULT.code.digits
  const parts = Array.isArray(name.parts)
    ? [...new Set(name.parts.filter(isNamePart))].slice(0, DEAL_NAME_PARTS_MAX)
    : DEAL_NAMING_DEFAULT.name.parts
  const separator = (DEAL_NAME_SEPARATORS as readonly string[]).includes(name.separator as string)
    ? (name.separator as string)
    : DEAL_NAMING_DEFAULT.name.separator
  return {
    code: { enabled: code.enabled === true, prefix: normalizeDealCodePrefix(code.prefix), digits },
    name: { enabled: name.enabled === true, parts, separator },
  }
}

/** What the settings page sends. Unknown keys are refused, not dropped silently. */
export const dealNamingInputSchema = z.strictObject({
  code: z.strictObject({
    enabled: z.boolean(),
    prefix: z.string().max(40),
    digits: z.number().int().refine((value) => (DEAL_CODE_DIGITS as readonly number[]).includes(value), "Invalid digits"),
  }),
  name: z.strictObject({
    enabled: z.boolean(),
    parts: z.array(z.string().min(1).max(210)).max(DEAL_NAME_PARTS_MAX),
    separator: z.string().refine((value) => (DEAL_NAME_SEPARATORS as readonly string[]).includes(value), "Invalid separator"),
  }),
})

export type DealNamingProblem = "UNKNOWN_PART" | "NO_PARTS"

/**
 * The setting to store, or why not. A part must be a standard one or an own field the
 * organisation has; a name assembled from nothing is not a rule.
 */
export function checkDealNaming(
  input: z.infer<typeof dealNamingInputSchema>,
  ownFieldNames: readonly string[],
): { ok: true; naming: DealNaming } | { ok: false; problem: DealNamingProblem; part?: string } {
  const parts = [...new Set(input.name.parts)]
  for (const part of parts) {
    const field = ownNamePartField(part)
    const known = field ? ownFieldNames.includes(field) : (DEAL_NAME_STANDARD_PARTS as readonly string[]).includes(part)
    if (!known) return { ok: false, problem: "UNKNOWN_PART", part }
  }
  if (input.name.enabled && parts.length === 0) return { ok: false, problem: "NO_PARTS" }
  return {
    ok: true,
    naming: {
      code: { enabled: input.code.enabled, prefix: normalizeDealCodePrefix(input.code.prefix), digits: input.code.digits },
      name: { enabled: input.name.enabled, parts, separator: input.name.separator },
    },
  }
}

/** «AZE-02291». A number longer than the padding is written whole, never cut. */
export function formatDealCode(code: Pick<DealNaming["code"], "prefix" | "digits">, number: number): string {
  const digits = String(Math.max(0, Math.trunc(number))).padStart(code.digits, "0")
  return code.prefix ? `${code.prefix}-${digits}` : digits
}

/**
 * An own field's value as it reads inside a name: a date as «03.2027», «да / нет» as the field's
 * own label when on and nothing when off, several values between commas, anything else as written.
 */
export function ownFieldNameText(def: Pick<OwnFieldDef, "fieldType" | "fieldLabel">, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null
  if (def.fieldType === "boolean") return value === true ? def.fieldLabel : null
  if (def.fieldType === "date" && typeof value === "string") {
    const match = /^(\d{4})-(\d{2})-\d{2}/.exec(value)
    return match ? `${match[2]}.${match[1]}` : value
  }
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null
  // Several values — «Visitor Analytics, CRM».
  if (Array.isArray(value)) return value.filter((item) => typeof item === "string" && item.trim()).join(", ") || null
  return typeof value === "string" ? value.trim() || null : null
}

function clean(text: string | null | undefined): string {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : ""
}

/**
 * The name a deal gets: its parts in the rule's order, the note last, empty ones left out.
 * Nothing at all — the code; no code either — `fallback` (what the caller was asked to call it).
 */
export function composeDealName(input: {
  naming: Pick<DealNaming, "name">
  values: Readonly<Record<string, string | null | undefined>>
  note?: string | null
  code?: string | null
  fallback?: string | null
}): string {
  const pieces = input.naming.name.parts.map((part) => clean(input.values[part])).filter(Boolean)
  const note = clean(input.note)
  if (note) pieces.push(note)
  const name = pieces.length > 0 ? pieces.join(input.naming.name.separator) : clean(input.code) || clean(input.fallback) || "—"
  return name.length > DEAL_NAME_MAX ? `${name.slice(0, DEAL_NAME_MAX - 1).trimEnd()}…` : name
}

/** The own fields a rule takes its parts from. */
export function ownFieldsInName(naming: Pick<DealNaming, "name">): string[] {
  return naming.name.parts.map(ownNamePartField).filter((field): field is string => field !== null)
}

/**
 * Whether an edit touches what the name is made of. The amount, the stage or a date do not; an
 * old deal keeps its typed name until one of its parts — or its note — is changed.
 */
export function editTouchesDealName(
  naming: Pick<DealNaming, "name">,
  changed: { standard: ReadonlyArray<DealNameStandardPart>; ownFields: readonly string[]; note: boolean },
): boolean {
  if (changed.note) return true
  const parts = naming.name.parts
  if (changed.standard.some((part) => parts.includes(part))) return true
  const own = ownFieldsInName(naming)
  return changed.ownFields.some((field) => own.includes(field))
}

/** What GET /api/v1/deals/naming answers, read defensively: anything else is «both off». */
export interface DealNamingView extends DealNaming {
  nextCode: string
  canEdit: boolean
  actorName: string | null
}

export function readDealNamingView(json: unknown): DealNamingView | null {
  const data = json && typeof json === "object" ? (json as { data?: unknown }).data : null
  if (!data || typeof data !== "object") return null
  const raw = data as Record<string, unknown>
  const naming = readDealNaming({ dealNaming: raw })
  return {
    ...naming,
    nextCode: typeof raw.nextCode === "string" ? raw.nextCode : "",
    canEdit: raw.canEdit === true,
    actorName: typeof raw.actorName === "string" && raw.actorName.trim() ? raw.actorName : null,
  }
}
