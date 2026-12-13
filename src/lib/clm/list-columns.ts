/**
 * The columns of the contracts table in the full view (owner 2026-12-13,
 * docs/module-plans/own-fields.md; the simple view has its own short table and no choice).
 * The number and the name are not columns: they always come first, the rest is chosen.
 * The rules are every list's — src/lib/list-columns.ts.
 */
import type { ListColumnCatalog } from "@/lib/list-columns"

/** In the order the chooser offers them; the ids are the keys of a contract's row. */
export const CONTRACT_COLUMNS = [
  "company", "type", "valueAmount", "status", "deviationFlags", "endDate",
  "startDate", "signedAt", "contact", "deal", "tags", "createdAt",
] as const
export type ContractColumn = (typeof CONTRACT_COLUMNS)[number]

/** What the table always showed. */
export const CONTRACT_DEFAULT_COLUMNS: readonly ContractColumn[] = ["company", "type", "valueAmount", "status", "deviationFlags", "endDate"]

export const CONTRACT_COLUMN_CATALOG: ListColumnCatalog = { standard: CONTRACT_COLUMNS, defaults: CONTRACT_DEFAULT_COLUMNS, ownFields: [] }
