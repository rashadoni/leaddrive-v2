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
  /** Kept as a code of an open list («website»): shown by `codeWords`. */
  coded?: boolean
  /** The codes it is kept in, each with its words under `reportBuilder.v`: a filter offers them, a cell says them. */
  values?: readonly string[]
  /** Kept as a database enum: it is compared whole, never searched. */
  exact?: boolean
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
  /** The company may give these records fields of its own (lib/custom-fields). */
  own?: "deal" | "company" | "contact" | "lead" | "task"
  /** What every report of these records leaves out. */
  base?: Record<string, unknown>
  fields: ReportField[]
}

const company = { company: { key: "companyId", model: "company", entity: "company" } }
const contact = { contact: { key: "contactId", model: "contact", entity: "contact" } }
const created: ReportField = { name: "createdAt", tKey: "fieldCreated", type: "date", moment: true }

/** A company's own field in a report: `own:<fieldName>` (lib/reports/own-columns). */
export const OWN_PREFIX = "own:"
export const isOwnColumn = (name: string) => name.startsWith(OWN_PREFIX)

const currency: ReportField = { name: "currency", tKey: "fieldCurrency", type: "string" }
const createdBy: ReportField = { name: "createdBy", tKey: "fieldCreatedBy", type: "string", person: true }
const companyName: ReportField = { name: "company.name", tKey: "fieldCompanyName", type: "string" }
const money = (name: string, tKey: string): ReportField => ({ name, tKey, type: "number", total: "sum", money: true })

export const REPORT_ENTITIES: Record<string, ReportEntityDef> = {
  deals: {
    model: "deal", scope: "deals", entity: "deal", own: "deal", hasCurrency: true, relations: company,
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
    model: "contact", scope: "contacts", entity: "contact", own: "contact", relations: company,
    fields: [
      { name: "fullName", tKey: "fieldFullName", type: "string" },
      { name: "email", tKey: "fieldEmail", type: "string" },
      { name: "position", tKey: "fieldPosition", type: "string" },
      { name: "engagementScore", tKey: "fieldEngagement", type: "number", total: "avg" },
      { name: "source", tKey: "fieldSource", type: "string", coded: true },
      created,
      { name: "company.name", tKey: "fieldCompanyName", type: "string" },
    ],
  },
  companies: {
    model: "company", scope: "companies", entity: "company", own: "company",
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
    model: "lead", scope: "leads", entity: "lead", own: "lead",
    fields: [
      { name: "contactName", tKey: "fieldLeadName", type: "string" },
      { name: "companyName", tKey: "fieldCompany", type: "string" },
      { name: "source", tKey: "fieldSource", type: "string", coded: true },
      { name: "status", tKey: "fieldStatus", type: "string", values: ["new", "contacted", "qualified", "converted", "lost"] },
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
      { name: "priority", tKey: "fieldPriority", type: "string", values: ["low", "normal", "medium", "high", "urgent", "critical"] },
      { name: "status", tKey: "fieldStatus", type: "string", values: ["new", "open", "in_progress", "waiting", "resolved", "closed"] },
      { name: "category", tKey: "fieldCategory", type: "string", coded: true },
      created,
      { name: "contact.fullName", tKey: "fieldContactName", type: "string" },
    ],
  },
  tasks: {
    model: "task", scope: "tasks", entity: "task", own: "task",
    fields: [
      { name: "title", tKey: "fieldTitle", type: "string" },
      { name: "status", tKey: "fieldStatus", type: "string", values: ["backlog", "todo", "in_progress", "review", "testing", "done", "completed", "cancelled"] },
      { name: "priority", tKey: "fieldPriority", type: "string", values: ["low", "medium", "high", "urgent"] },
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
      { name: "type", tKey: "fieldType", type: "string", values: ["call", "email", "meeting", "note", "task"] },
      { name: "subject", tKey: "fieldSubject", type: "string" },
      created,
      { name: "contact.fullName", tKey: "fieldContact", type: "string" },
      { name: "company.name", tKey: "fieldCompany", type: "string" },
    ],
  },
  invoices: {
    model: "invoice", scope: "invoices", entity: "invoice", hasCurrency: true, relations: company,
    fields: [
      { name: "invoiceNumber", tKey: "fieldNumber", type: "string" },
      companyName,
      money("totalAmount", "fieldValue"),
      money("paidAmount", "fieldPaid"),
      money("balanceDue", "fieldBalance"),
      currency,
      { name: "status", tKey: "fieldStatus", type: "string", values: ["draft", "sent", "viewed", "partially_paid", "paid", "overdue", "cancelled", "refunded"] },
      { name: "issueDate", tKey: "fieldIssued", type: "date" },
      { name: "dueDate", tKey: "fieldDueDate", type: "date" },
      createdBy,
    ],
  },
  bills: {
    model: "bill", scope: "finance", entity: "bill", hasCurrency: true,
    fields: [
      { name: "vendorName", tKey: "fieldVendor", type: "string" },
      { name: "billNumber", tKey: "fieldNumber", type: "string" },
      money("totalAmount", "fieldValue"),
      money("paidAmount", "fieldPaid"),
      money("balanceDue", "fieldBalance"),
      currency,
      { name: "category", tKey: "fieldCategory", type: "string" },
      { name: "status", tKey: "fieldStatus", type: "string", values: ["draft", "pending", "partially_paid", "paid", "overdue", "cancelled"] },
      { name: "issueDate", tKey: "fieldIssued", type: "date" },
      { name: "dueDate", tKey: "fieldDueDate", type: "date" },
    ],
  },
  quotes: {
    model: "quote", scope: "offers", entity: "quote", hasCurrency: true, relations: company,
    fields: [
      { name: "quoteNumber", tKey: "fieldNumber", type: "string" },
      companyName,
      { name: "customerName", tKey: "fieldNameOnPaper", type: "string" },
      money("totalAmount", "fieldValue"),
      currency,
      { name: "status", tKey: "fieldStatus", type: "string", values: ["draft", "sent", "viewed", "accepted", "rejected", "expired"] },
      { name: "sentAt", tKey: "fieldSent", type: "date", moment: true },
      { name: "acceptedAt", tKey: "fieldAccepted", type: "date", moment: true },
      { name: "validUntil", tKey: "fieldValidUntil", type: "date" },
      createdBy,
      created,
    ],
  },
  contracts: {
    model: "contract", scope: "contracts", entity: "contract", hasCurrency: true, relations: company,
    fields: [
      { name: "contractNumber", tKey: "fieldNumber", type: "string" },
      { name: "title", tKey: "fieldTitle", type: "string" },
      money("valueAmount", "fieldValue"),
      currency,
      companyName,
      { name: "type", tKey: "fieldType", type: "string", values: ["service_agreement", "sale", "supply", "lease", "works", "loan", "nda", "maintenance", "license", "sla", "other"] },
      { name: "status", tKey: "fieldStatus", type: "string", values: ["draft", "pending_approval", "approved", "active", "renewing", "renewed", "expired", "terminated", "rejected", "cancelled"] },
      { name: "startDate", tKey: "fieldStarts", type: "date" },
      { name: "endDate", tKey: "fieldEnds", type: "date" },
      { name: "signedAt", tKey: "fieldSigned", type: "date", moment: true },
      createdBy,
    ],
  },
  receipts: {
    // What was sold: a return is a receipt of its own and is not counted as a sale.
    model: "posSale", scope: "pos", entity: "pos_sale", hasCurrency: true, base: { kind: "sale" },
    fields: [
      { name: "cashierName", tKey: "fieldCashier", type: "string" },
      { name: "customerName", tKey: "fieldCustomer", type: "string" },
      money("total", "fieldValue"),
      money("cashAmount", "fieldCash"),
      money("cardAmount", "fieldCard"),
      currency,
      { name: "number", tKey: "fieldNumber", type: "number" },
      created,
    ],
  },
  calls: {
    // Numbers are not a column: whoever may see phones sees them on the call itself.
    model: "callLog", scope: "voip", entity: "call", relations: contact,
    fields: [
      { name: "contact.fullName", tKey: "fieldCustomer", type: "string" },
      { name: "userId", tKey: "fieldEmployee", type: "string", person: true },
      { name: "duration", tKey: "fieldSeconds", type: "number", total: "sum" },
      { name: "direction", tKey: "fieldDirection", type: "string", values: ["inbound", "outbound"] },
      { name: "callMode", tKey: "fieldAnsweredBy", type: "string", values: ["human", "ai"] },
      { name: "status", tKey: "fieldStatus", type: "string", values: ["completed", "no-answer", "busy", "failed", "cancelled", "in-progress", "ringing", "initiated"] },
      created,
    ],
  },
  visits: {
    model: "mtmVisit", scope: "mtm", entity: "mtm_visit", base: { deletedAt: null },
    relations: { agent: { key: "agentId", model: "mtmAgent", entity: "mtm_agent" }, customer: { key: "customerId", model: "mtmCustomer", entity: "mtm_customer" }, contact: { key: "contactId", model: "mtmContact", entity: "mtm_contact" } },
    fields: [
      { name: "agent.name", tKey: "fieldAgent", type: "string" },
      { name: "customer.name", tKey: "fieldPlace", type: "string" },
      { name: "contact.displayName", tKey: "fieldVisited", type: "string" },
      { name: "duration", tKey: "fieldMinutes", type: "number", total: "sum" },
      { name: "status", tKey: "fieldStatus", type: "string", exact: true, values: ["CHECKED_IN", "CHECKED_OUT", "CANCELLED"] },
      { name: "outcome", tKey: "fieldOutcome", type: "string", exact: true, values: ["SUCCESSFUL", "PARTIAL", "NO_CONTACT", "RESCHEDULE"] },
      { name: "checkInAt", tKey: "fieldVisitDay", type: "date", moment: true },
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

export type ReportProblem = "UNKNOWN_ENTITY" | "UNKNOWN_FIELD" | "BAD_FILTER" | "NO_COLUMNS" | "FORBIDDEN" | "TOO_MANY" | "FIELD_HIDDEN" | "PHONES_HIDDEN"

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
    // Whether the company still has this field of its own is asked when the report runs.
    if (isOwnColumn(name) && REPORT_ENTITIES[entity].own && name.length > OWN_PREFIX.length) return name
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
