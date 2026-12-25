/**
 * What the report builder can show, once for the screen and for the server: a field that is not here is refused, by
 * name, before any query (it used to reach the database as it came).
 */
/** The number of records in a group. */
export const COUNT_COLUMN = "_count"

export type ReportFieldType = "string" | "number" | "date"

export interface ReportField {
  name: string
  /** Its label: `reportBuilder.<tKey>`. */
  tKey: string
  type: ReportFieldType
  /** How a group is counted: amounts add up, a score or a probability does not. */
  total?: "sum" | "avg"
  /** An amount in the record's own currency: groups are kept apart by it. */
  money?: boolean
  /** A user's id, shown as the person's name. */
  person?: boolean
  /** A moment, read by the organization's clock; the other dates are days typed into a form. */
  moment?: boolean
}

export interface ReportEntityDef {
  model: string
  /** The permission scope of the section the records live in. */
  scope: string
  /** The name field permissions and sharing rules know the record by. */
  entity: string
  /** Related records whose name can be shown: the key that joins them and whose field permissions apply. */
  relations?: Record<string, { key: string; model: string; entity: string }>
  hasCurrency?: boolean
  fields: ReportField[]
}

const company = { company: { key: "companyId", model: "company", entity: "company" } }
const contact = { contact: { key: "contactId", model: "contact", entity: "contact" } }
const created: ReportField = { name: "createdAt", tKey: "fieldCreated", type: "date", moment: true }

export const REPORT_ENTITIES: Record<string, ReportEntityDef> = {
  deals: {
    model: "deal", scope: "deals", entity: "deal", hasCurrency: true, relations: company,
    fields: [
      { name: "name", tKey: "fieldDealName", type: "string" },
      { name: "valueAmount", tKey: "fieldValue", type: "number", total: "sum", money: true },
      { name: "currency", tKey: "fieldCurrency", type: "string" },
      { name: "stage", tKey: "fieldStage", type: "string" },
      { name: "probability", tKey: "fieldProbability", type: "number", total: "avg" },
      { name: "expectedClose", tKey: "fieldExpectedClose", type: "date" },
      { name: "assignedTo", tKey: "fieldAssignedTo", type: "string", person: true },
      { name: "stageChangedAt", tKey: "fieldStageChanged", type: "date", moment: true },
      created,
      { name: "company.name", tKey: "fieldCompanyName", type: "string" },
    ],
  },
  contacts: {
    model: "contact", scope: "contacts", entity: "contact", relations: company,
    fields: [
      { name: "fullName", tKey: "fieldFullName", type: "string" },
      { name: "email", tKey: "fieldEmail", type: "string" },
      { name: "position", tKey: "fieldPosition", type: "string" },
      { name: "engagementScore", tKey: "fieldEngagement", type: "number", total: "avg" },
      { name: "source", tKey: "fieldSource", type: "string" },
      created,
      { name: "company.name", tKey: "fieldCompanyName", type: "string" },
    ],
  },
  companies: {
    model: "company", scope: "companies", entity: "company",
    fields: [
      { name: "name", tKey: "fieldCompanyName", type: "string" },
      { name: "industry", tKey: "fieldIndustry", type: "string" },
      { name: "status", tKey: "fieldStatus", type: "string" },
      { name: "annualRevenue", tKey: "fieldRevenue", type: "number", total: "sum" },
      { name: "employeeCount", tKey: "fieldEmployees", type: "number", total: "sum" },
      created,
    ],
  },
  leads: {
    model: "lead", scope: "leads", entity: "lead",
    fields: [
      { name: "contactName", tKey: "fieldLeadName", type: "string" },
      { name: "companyName", tKey: "fieldCompany", type: "string" },
      { name: "source", tKey: "fieldSource", type: "string" },
      { name: "status", tKey: "fieldStatus", type: "string" },
      { name: "estimatedValue", tKey: "fieldEstValue", type: "number", total: "sum" },
      { name: "score", tKey: "fieldScore", type: "number", total: "avg" },
      created,
    ],
  },
  tickets: {
    model: "ticket", scope: "tickets", entity: "ticket", relations: contact,
    fields: [
      { name: "ticketNumber", tKey: "fieldTicketNumber", type: "string" },
      { name: "subject", tKey: "fieldSubject", type: "string" },
      { name: "priority", tKey: "fieldPriority", type: "string" },
      { name: "status", tKey: "fieldStatus", type: "string" },
      { name: "category", tKey: "fieldCategory", type: "string" },
      created,
      { name: "contact.fullName", tKey: "fieldContactName", type: "string" },
    ],
  },
  tasks: {
    model: "task", scope: "tasks", entity: "task",
    fields: [
      { name: "title", tKey: "fieldTitle", type: "string" },
      { name: "status", tKey: "fieldStatus", type: "string" },
      { name: "priority", tKey: "fieldPriority", type: "string" },
      { name: "dueDate", tKey: "fieldDueDate", type: "date" },
      { name: "assignedTo", tKey: "fieldAssignedTo", type: "string", person: true },
      { name: "completedAt", tKey: "fieldCompleted", type: "date", moment: true },
      created,
    ],
  },
  activities: {
    // The history of calls and notes belongs to the client's card.
    model: "activity", scope: "contacts", entity: "activity", relations: { ...contact, ...company },
    fields: [
      { name: "type", tKey: "fieldType", type: "string" },
      { name: "subject", tKey: "fieldSubject", type: "string" },
      created,
      { name: "contact.fullName", tKey: "fieldContact", type: "string" },
      { name: "company.name", tKey: "fieldCompany", type: "string" },
    ],
  },
}

export type ReportOperator = "eq" | "neq" | "gt" | "lt" | "gte" | "lte" | "contains" | "in" | "between" | "date_range"
export const REPORT_OPERATORS: readonly ReportOperator[] = ["eq", "neq", "gt", "lt", "gte", "lte", "contains", "in", "between", "date_range"]

export interface ReportFilter { field: string; op: ReportOperator; value: string }

export interface ReportDefinition {
  entity: string
  columns: string[]
  filters: ReportFilter[]
  groupBy: string
  sortBy: string
  sortOrder: "asc" | "desc"
}

export type ReportProblem = "UNKNOWN_ENTITY" | "UNKNOWN_FIELD" | "BAD_FILTER" | "NO_COLUMNS" | "FORBIDDEN" | "FIELD_HIDDEN" | "PHONES_HIDDEN"

export class ReportError extends Error {
  constructor(readonly code: ReportProblem, readonly field?: string) {
    super(field ? `${code}: ${field}` : code)
    this.name = "ReportError"
  }
}

export const reportField = (entity: string, name: string): ReportField | undefined =>
  REPORT_ENTITIES[entity]?.fields.find((field) => field.name === name)

const text = (value: unknown): string => (typeof value === "string" ? value : "")

/**
 * A report as the screen sends it, as it was stored by any version of the screen, or as the API documents it: columns
 * as names or `{ field }`, a filter's operator as `operator` or `op`. The mailing job read only the second spelling of
 * each while the screen saved the first — its file would have had no columns, and every record instead of the chosen.
 * A filter nobody finished (no value) is not a filter; anything else that cannot be read is an error, never «no filter».
 */
export function readReportDefinition(raw: Record<string, unknown>): ReportDefinition {
  const entity = text(raw.entityType) || text(raw.entity)
  if (!Object.prototype.hasOwnProperty.call(REPORT_ENTITIES, entity)) throw new ReportError("UNKNOWN_ENTITY")
  const known = (name: string) => {
    if (!reportField(entity, name)) throw new ReportError("UNKNOWN_FIELD", name)
    return name
  }
  const columns = (Array.isArray(raw.columns) ? raw.columns : [])
    .map((column: unknown) => known(typeof column === "string" ? column : text((column as { field?: unknown } | null)?.field)))
  if (columns.length === 0) throw new ReportError("NO_COLUMNS")

  const filters: ReportFilter[] = []
  for (const row of Array.isArray(raw.filters) ? raw.filters as Array<Record<string, unknown> | null> : []) {
    const field = known(text(row?.field))
    const op = (text(row?.operator) || text(row?.op) || "eq") as ReportOperator
    if (!REPORT_OPERATORS.includes(op)) throw new ReportError("BAD_FILTER", field)
    const given = row?.value
    const value = Array.isArray(given) ? given.join(", ")
      : given && typeof given === "object" ? text((given as { preset?: unknown }).preset) || `${text((given as { from?: unknown }).from)}, ${text((given as { to?: unknown }).to)}`
      : given === null || given === undefined ? "" : String(given)
    if (value.trim() === "") continue
    filters.push({ field, op, value: value.trim() })
  }
  const groupBy = text(raw.groupBy)
  const sortBy = text(raw.sortBy)
  return {
    entity,
    columns: [...new Set(columns)],
    filters,
    groupBy: groupBy ? known(groupBy) : "",
    sortBy: sortBy ? known(sortBy) : "",
    sortOrder: raw.sortOrder === "asc" ? "asc" : "desc",
  }
}
