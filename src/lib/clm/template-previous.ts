/**
 * The text a contract template had before the person's own Word file replaced it (owner 2026-12-08, on «Word faylı ilə
 * əvəz et»: «это отточенное решение? или видишь риски?» → «Да, делай»).
 *
 * A template has a version counter and no history: replacing the text of a template of the organization's own from a
 * Word file threw the old text away for good — a wrong file, or a file the reader got wrong, left nothing to go back
 * to. Now that one replacement keeps what it replaced, on the row itself (`ContractTemplate.previousText`), and
 * «Əvvəlki mətni qaytar» swaps the two: the text that comes back takes the place of the present one, and the present
 * one is kept — so the way back is itself undone by the same button.
 *
 * One step, not a history: a second Word file replaces what was kept. An ordinary save leaves the kept text alone.
 * Contracts made from the template are untouched either way — each keeps its own text.
 *
 * Pure: the routes that write it are src/app/api/v1/contract-templates/[id]/route.ts (PUT with `keepPrevious`) and
 * …/[id]/restore-previous/route.ts.
 */

/** How the kept text came to be kept: a Word file replaced it, or «Əvvəlki mətni qaytar» put the older text back. */
export type PreviousKind = "replaced" | "restored"

export interface PreviousText {
  kind: PreviousKind
  name: string
  description: string | null
  clauses: unknown[]
  variables: unknown[]
  defaultContractType: string
  defaultDurationMonths: number | null
  /** The template's version while this was its text. */
  version: number
  /** When it stopped being the text, and who did that. */
  at: string
  by: string | null
  byName: string | null
}

/** What a page is told about the kept text — never the text itself. */
export interface PreviousSummary {
  kind: PreviousKind
  at: string
  byName: string | null
  name: string
  clauses: number
  version: number
}

/** A template row, as far as its text goes. */
export interface TemplateTextRow {
  name: string
  description: string | null
  clauses: unknown
  variables: unknown
  defaultContractType: string
  defaultDurationMonths: number | null
  version: number
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** The row's present text, to be kept as it gives way to another. */
export function previousTextOf(
  row: TemplateTextRow,
  kind: PreviousKind,
  who: { id?: string | null; name?: string | null },
  at: Date,
): PreviousText {
  return {
    kind,
    name: row.name,
    description: row.description ?? null,
    clauses: list(row.clauses),
    variables: list(row.variables),
    defaultContractType: row.defaultContractType,
    defaultDurationMonths: row.defaultDurationMonths ?? null,
    version: row.version,
    at: at.toISOString(),
    by: who.id?.trim() || null,
    byName: who.name?.trim() || null,
  }
}

/** The kept text as stored, or null when the column holds nothing a template could be put back from. */
export function readPreviousText(value: unknown): PreviousText | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (typeof v.name !== "string" || !v.name.trim() || !Array.isArray(v.clauses) || v.clauses.length === 0) return null
  const at = typeof v.at === "string" && !Number.isNaN(Date.parse(v.at)) ? v.at : null
  if (!at) return null
  return {
    kind: v.kind === "restored" ? "restored" : "replaced",
    name: v.name,
    description: typeof v.description === "string" ? v.description : null,
    clauses: v.clauses,
    variables: list(v.variables),
    defaultContractType: typeof v.defaultContractType === "string" && v.defaultContractType ? v.defaultContractType : "other",
    defaultDurationMonths: typeof v.defaultDurationMonths === "number" && v.defaultDurationMonths > 0 ? Math.trunc(v.defaultDurationMonths) : null,
    version: typeof v.version === "number" ? v.version : 1,
    at,
    by: typeof v.by === "string" ? v.by : null,
    byName: typeof v.byName === "string" ? v.byName : null,
  }
}

export function previousSummary(value: unknown): PreviousSummary | null {
  const previous = readPreviousText(value)
  if (!previous) return null
  return { kind: previous.kind, at: previous.at, byName: previous.byName, name: previous.name, clauses: previous.clauses.length, version: previous.version }
}

/** The line about the kept text as a page gets it from the server; null when there is none, or it is not one. */
export function readPreviousSummary(value: unknown): PreviousSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (typeof v.at !== "string" || Number.isNaN(Date.parse(v.at))) return null
  return {
    kind: v.kind === "restored" ? "restored" : "replaced",
    at: v.at,
    byName: typeof v.byName === "string" && v.byName.trim() ? v.byName : null,
    name: typeof v.name === "string" ? v.name : "",
    clauses: typeof v.clauses === "number" && v.clauses > 0 ? Math.trunc(v.clauses) : 0,
    version: typeof v.version === "number" ? v.version : 1,
  }
}

/** A template row as it leaves the server: the kept text stays behind, a line about it goes instead. */
export function withPreviousSummary<T extends { previousText?: unknown }>(row: T): Omit<T, "previousText"> & { previous: PreviousSummary | null } {
  const { previousText, ...rest } = row
  return { ...rest, previous: previousSummary(previousText) }
}
