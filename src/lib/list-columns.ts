/**
 * The columns of a list — which ones a person sees and in what order (owner
 * 2026-12-05, mock «Столбцы в списках», «Да, начинай»: a distributor, a builder
 * and an agency each look at their deals through different columns, and the
 * product is one).
 *
 * A column is an id: one of the list's standard columns, or `own:<fieldName>` —
 * one of the organisation's own fields (src/lib/custom-fields/own-fields.ts).
 * The name of the record is not a column: it is always first and cannot be
 * removed, so a row can always be opened.
 *
 * The chosen columns are an ordered list of ids, kept in a saved view
 * (`SavedView.filters.columns`). A list nobody chose columns for shows the
 * list's default — exactly what it showed before there was a choice.
 *
 * Pure: no React, no database.
 */

export const OWN_COLUMN_PREFIX = "own:"
/** More than this no screen shows without a horizontal scroll nobody asked for. */
export const LIST_COLUMNS_MAX = 12

export const ownColumnId = (fieldName: string): string => `${OWN_COLUMN_PREFIX}${fieldName}`
export const isOwnColumn = (id: string): boolean => id.startsWith(OWN_COLUMN_PREFIX)
export const ownColumnField = (id: string): string | null => (isOwnColumn(id) ? id.slice(OWN_COLUMN_PREFIX.length) : null)

/** Columns as stored — a saved view's JSON or the browser's own note. Anything that is not a list of ids is «not chosen». */
export function readColumns(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  const ids: string[] = []
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0 || item.length > 250) continue
    if (!ids.includes(item)) ids.push(item)
  }
  return ids.slice(0, LIST_COLUMNS_MAX)
}

export interface ListColumnCatalog {
  /** Every standard column the list can show, in the order the chooser offers them. */
  standard: readonly string[]
  /** What the list shows when nobody chose. */
  defaults: readonly string[]
  /** Field names of the organisation's own fields the reader may see. */
  ownFields: readonly string[]
}

function known(catalog: ListColumnCatalog, id: string): boolean {
  const field = ownColumnField(id)
  return field === null ? catalog.standard.includes(id) : catalog.ownFields.includes(field)
}

/**
 * The columns to draw: the chosen ones that still exist, in the chosen order.
 * A column whose field was removed (or hidden from this role) quietly drops
 * out; the choice itself is left as it was, so the column returns with the
 * field.
 */
export function visibleColumns(catalog: ListColumnCatalog, chosen: readonly string[] | null): string[] {
  return (chosen ?? catalog.defaults).filter((id) => known(catalog, id))
}

/** What the chooser can still add: standard columns first, then own fields, each in catalog order. */
export function addableColumns(catalog: ListColumnCatalog, chosen: readonly string[] | null): { standard: string[]; own: string[] } {
  const shown = new Set(chosen ?? catalog.defaults)
  return {
    standard: catalog.standard.filter((id) => !shown.has(id)),
    own: catalog.ownFields.map(ownColumnId).filter((id) => !shown.has(id)),
  }
}

export function addColumn(columns: readonly string[], id: string): string[] {
  if (columns.includes(id) || columns.length >= LIST_COLUMNS_MAX) return [...columns]
  return [...columns, id]
}

export function removeColumn(columns: readonly string[], id: string): string[] {
  return columns.filter((column) => column !== id)
}

/** One place left (-1) or right (+1); at the edge nothing moves. */
export function moveColumn(columns: readonly string[], id: string, step: -1 | 1): string[] {
  const from = columns.indexOf(id)
  const to = from + step
  if (from < 0 || to < 0 || to >= columns.length) return [...columns]
  const next = [...columns]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}

export function sameColumns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

/**
 * A field name for a field made from the chooser: the label in Latin letters,
 * lower case, `_` between words. Cyrillic and Azerbaijani letters are spelled
 * out; a label with nothing left («№ 1») gets `field`. `taken` — names already
 * in use: the first free of `name`, `name_2`, `name_3`… is returned.
 */
const LETTERS: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  ə: "e", ı: "i", ö: "o", ü: "u", ş: "sh", ç: "ch", ğ: "g",
}
export function fieldNameFromLabel(label: string, taken: readonly string[] = []): string {
  const spelled = Array.from(label.trim().toLocaleLowerCase("en-US"))
    .map((letter) => LETTERS[letter] ?? letter)
    .join("")
    // «é» is «e» with a mark, «İ» lower-cased is «i» with a dot: the marks go, the letters stay.
    // «№» comes apart as «No», hence the second lower-casing.
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60)
  const base = spelled || "field"
  if (!taken.includes(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base}_${n}`
    if (!taken.includes(candidate)) return candidate
  }
}
