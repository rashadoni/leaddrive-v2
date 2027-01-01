import { getFieldPermissions, isFieldVisible } from "./field-filter"

/** The records «Права на поля» can hide fields of. */
export const HIDEABLE_RECORDS = ["company", "contact", "deal", "lead", "ticket"] as const
export type HideableRecord = (typeof HIDEABLE_RECORDS)[number]

export interface FieldSight {
  sees(record: HideableRecord, field: string): boolean
  /** The record with null in place of what is hidden: a file keeps its layout, the line is just not printed. */
  shown<T extends object | null | undefined>(record: HideableRecord, row: T): T
}

/**
 * What this role may see of the records a file or a screen prints under names of its own. JSON answers that carry a
 * record as it is are covered for every route (embedded-field-privacy.ts); a PDF, an Excel file or a row with
 * `customer.phone` in it has to ask here.
 */
export async function fieldSight(orgId: string, role: string): Promise<FieldSight> {
  const permissions = Object.fromEntries(await Promise.all(
    HIDEABLE_RECORDS.map(async (record) => [record, await getFieldPermissions(orgId, role, record)] as const),
  ))
  const sees = (record: HideableRecord, field: string) => isFieldVisible(permissions[record] ?? {}, role, field)
  return {
    sees,
    shown: (record, row) => (row
      ? Object.fromEntries(Object.entries(row).map(([field, value]) => [field, sees(record, field) ? value : null])) as typeof row
      : row),
  }
}

/**
 * Lists of customers put an address under a plain `phone` or `email`, taken from the contact or, without one, from the
 * company, and do not say from which: each is shown only where both are. Give it only what is about customers — the
 * company's own numbers are called `phone` too. `mark` keeps the place of an address that exists.
 */
export function withReachShown<T>(sight: FieldSight, payload: T, mark: string | null = null): T {
  const hidden = new Set(["phone", "email"].filter((field) => !sight.sees("contact", field) || !sight.sees("company", field)))
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit)
    if (!value || typeof value !== "object" || value instanceof Date) return value
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, hidden.has(key) && typeof item === "string" ? mark : visit(item)]))
  }
  return hidden.size === 0 ? payload : visit(payload) as T
}
