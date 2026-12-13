/**
 * The columns of the contacts list (owner 2026-12-13, docs/module-plans/own-fields.md):
 * what its table can show, what each column is filtered and sorted by. The rules are every
 * list's — src/lib/list-columns.ts, src/lib/list-filters.ts.
 *
 * Pure: the list route and the page read the same table.
 */
import type { ListColumnSpecs } from "@/lib/list-filters"

/** Every standard column, in the order the chooser offers them. The name is always first and is not one. */
export const CONTACT_COLUMNS = [
  "company", "email", "phone", "source", "category", "score", "status", "portal", "position", "brand", "createdAt",
] as const
export type ContactColumn = (typeof CONTACT_COLUMNS)[number]

/** What the list always showed: whoever chose nothing sees the table they know, own fields are added by choice. */
export const CONTACT_DEFAULT_COLUMNS: readonly ContactColumn[] = ["company", "email", "phone", "source", "category", "score", "status", "portal"]

export const CONTACT_COLUMN_SPECS: ListColumnSpecs = {
  company: { kind: "values", field: "companyId", nullable: true },
  email: { kind: "text", field: "email", nullable: true, blankable: true },
  phone: { kind: "text", field: "phone", nullable: true, blankable: true },
  source: { kind: "values", field: "source", nullable: true, blankable: true },
  category: { kind: "values", field: "category", nullable: true, blankable: true },
  score: { kind: "number", field: "engagementScore" },
  status: { kind: "values", field: "isActive", boolean: true },
  portal: { kind: "values", field: "portalAccessEnabled", boolean: true },
  position: { kind: "text", field: "position", nullable: true, blankable: true },
  brand: { kind: "values", field: "brand", nullable: true, blankable: true },
  createdAt: { kind: "date", field: "createdAt" },
}

/** Text a form leaves "" and an import null — the server sorts these by value (src/lib/list-query.ts). */
export const CONTACT_TEXT_SORTS = ["email", "phone", "source", "category", "position", "brand"] as const

/** The `sort` values of a column's header, ascending and descending. */
export const CONTACT_COLUMN_SORTS: Record<"name" | ContactColumn, { asc: string; desc: string }> = {
  name: { asc: "name_asc", desc: "name_desc" },
  company: { asc: "company", desc: "company_desc" },
  email: { asc: "email_asc", desc: "email_desc" },
  phone: { asc: "phone_asc", desc: "phone_desc" },
  source: { asc: "source_asc", desc: "source_desc" },
  category: { asc: "category_asc", desc: "category_desc" },
  score: { asc: "score_asc", desc: "score_desc" },
  status: { asc: "status_asc", desc: "active" },
  portal: { asc: "portal_asc", desc: "portal_desc" },
  position: { asc: "position_asc", desc: "position_desc" },
  brand: { asc: "brand_asc", desc: "brand_desc" },
  createdAt: { asc: "created_asc", desc: "created_desc" },
}
