/**
 * The columns of the leads list (owner 2026-12-13, docs/module-plans/own-fields.md): what its
 * table can show, what each column is filtered and sorted by. The rules are every list's —
 * src/lib/list-columns.ts, src/lib/list-filters.ts.
 *
 * Pure: the list route and the page read the same table.
 */
import type { ListColumnSpecs } from "@/lib/list-filters"

/** Every standard column, in the order the chooser offers them. The name is always first and is not one. */
export const LEAD_COLUMNS = [
  "score", "company", "contacts", "conversion", "source", "category", "status",
  "assignee", "priority", "estimatedValue", "brand", "email", "phone", "createdAt",
] as const
export type LeadColumn = (typeof LEAD_COLUMNS)[number]

/** What the table always showed: whoever chose nothing sees the table they know, own fields are added by choice. */
export const LEAD_DEFAULT_COLUMNS: readonly LeadColumn[] = ["score", "company", "contacts", "conversion", "source", "category", "status"]

/**
 * Two columns have no filter: «contacts» is the e-mail and the phone in one cell (each has a
 * column of its own), «conversion» is a number inside `scoreDetails` most leads do not have.
 */
export const LEAD_COLUMN_SPECS: ListColumnSpecs = {
  score: { kind: "number", field: "score" },
  // Text, not the link: a web form and the inbox write only the name (src/lib/leads/lead-company.ts).
  company: { kind: "text", field: "companyName", nullable: true, blankable: true },
  source: { kind: "values", field: "source", nullable: true, blankable: true },
  category: { kind: "values", field: "category", nullable: true, blankable: true },
  status: { kind: "values", field: "status" },
  assignee: { kind: "values", field: "assignedTo", nullable: true },
  priority: { kind: "values", field: "priority" },
  estimatedValue: { kind: "number", field: "estimatedValue", nullable: true },
  brand: { kind: "values", field: "brand", nullable: true, blankable: true },
  email: { kind: "text", field: "email", nullable: true, blankable: true },
  phone: { kind: "text", field: "phone", nullable: true, blankable: true },
  createdAt: { kind: "date", field: "createdAt" },
}

/** Text a form leaves "" and an import null — the server sorts these by value (src/lib/list-query.ts). */
export const LEAD_TEXT_SORTS = ["companyName", "email", "phone", "source", "category", "brand"] as const

/** The `sort` values of a column's header; those that existed before keep their names — saved views hold them. */
export const LEAD_COLUMN_SORTS: Record<"name" | Exclude<LeadColumn, "contacts" | "assignee">, { asc: string; desc: string }> = {
  name: { asc: "name_asc", desc: "name_desc" },
  score: { asc: "score_asc", desc: "score_desc" },
  company: { asc: "company_asc", desc: "company_desc" },
  conversion: { asc: "conversion_asc", desc: "conversion_desc" },
  source: { asc: "source_asc", desc: "source_desc" },
  category: { asc: "category_asc", desc: "category_desc" },
  status: { asc: "status_asc", desc: "status_desc" },
  priority: { asc: "priority_asc", desc: "priority_desc" },
  estimatedValue: { asc: "value_asc", desc: "value_desc" },
  brand: { asc: "brand_asc", desc: "brand_desc" },
  email: { asc: "email_asc", desc: "email_desc" },
  phone: { asc: "phone_asc", desc: "phone_desc" },
  createdAt: { asc: "oldest", desc: "newest" },
}
