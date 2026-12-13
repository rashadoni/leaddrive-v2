/**
 * The columns of the companies list (owner 2026-12-13, mock «Свои поля у компаний» —
 * «Давай»): what its table can show, what each column is filtered and sorted by. The rules
 * themselves are every list's — src/lib/list-columns.ts, src/lib/list-filters.ts.
 *
 * Pure: the list route and the page read the same table.
 */
import type { ListColumnSpecs } from "@/lib/list-filters"
import { ownColumnId } from "@/lib/list-columns"

/** Every standard column, in the order the chooser offers them. The name is always first and is not one. */
export const COMPANY_COLUMNS = ["status", "industry", "city", "phone", "email", "voen", "contacts", "deals", "score", "createdAt"] as const
export type CompanyColumn = (typeof COMPANY_COLUMNS)[number]

const STANDARD_DEFAULTS: readonly CompanyColumn[] = ["status", "city", "phone", "contacts", "deals"]
/** More own fields than this in the first table would push the standard columns out of sight. */
const OWN_DEFAULTS_MAX = 3

/**
 * What the table shows while nobody chose: the organisation's first own fields — they are
 * why a company keeps a table — and then who the company is.
 */
export function companyDefaultColumns(ownFields: readonly string[]): string[] {
  return [...ownFields.slice(0, OWN_DEFAULTS_MAX).map(ownColumnId), ...STANDARD_DEFAULTS]
}

/** Contacts and deals are counts of other records: shown and sorted by, not filtered. */
export const COMPANY_COLUMN_SPECS: ListColumnSpecs = {
  status: { kind: "values", field: "status" },
  industry: { kind: "values", field: "industry", nullable: true, blankable: true },
  city: { kind: "values", field: "city", nullable: true, blankable: true },
  phone: { kind: "text", field: "phone", nullable: true, blankable: true },
  email: { kind: "text", field: "email", nullable: true, blankable: true },
  voen: { kind: "text", field: "voen", nullable: true, blankable: true },
  score: { kind: "number", field: "leadScore" },
  createdAt: { kind: "date", field: "createdAt" },
}

/** The `sort` values of a column's header, ascending and descending. */
export const COMPANY_COLUMN_SORTS: Record<"name" | CompanyColumn, { asc: string; desc: string }> = {
  name: { asc: "name_asc", desc: "name_desc" },
  status: { asc: "status_asc", desc: "status_desc" },
  industry: { asc: "industry_asc", desc: "industry_desc" },
  city: { asc: "city_asc", desc: "city_desc" },
  phone: { asc: "phone_asc", desc: "phone_desc" },
  email: { asc: "email_asc", desc: "email_desc" },
  voen: { asc: "voen_asc", desc: "voen_desc" },
  contacts: { asc: "contacts_asc", desc: "contacts" },
  deals: { asc: "deals_asc", desc: "deals_desc" },
  score: { asc: "cold_hot", desc: "hot_cold" },
  createdAt: { asc: "created_asc", desc: "created_desc" },
}
