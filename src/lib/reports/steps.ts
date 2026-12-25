/**
 * The builder by steps (owner 2026-12-25, mock-up docs/mockups/report-builder — «Давай»): what we count, by whom, for which
 * days, with which conditions. It writes the same definition the table form does — there is no second kind of report. One
 * the steps cannot say (chosen columns, «more than 1 000», no groups) opens in the table form: `stepsOf` answers null.
 */
import { COUNT_COLUMN, REPORT_ENTITIES, isOwnColumn, reportField, type ReportDefinition, type ReportFilter } from "./fields"
import type { ReportSection } from "./sections"

export const STEP_PERIODS = ["this_week", "this_month", "last_month", "this_quarter", "this_year", ""] as const
export type StepPeriod = (typeof STEP_PERIODS)[number]
export type StepView = "bars" | "columns" | "table"

interface StepPlan {
  /** Which part of the first screen the section stands in. */
  part: "sales" | "money" | "work"
  /** What a report can be divided by, beside the company's own choices and the months. */
  by: string[]
  /** The days a period is counted by; the first is taken unless another is chosen. */
  days: string[]
  conditions: string[]
}

export const STEP_PLANS: Record<string, StepPlan> = {
  deals: { part: "sales", by: ["assignedTo", "company.name", "stage"], days: ["stageChangedAt", "createdAt", "expectedClose"], conditions: ["stage"] },
  contacts: { part: "sales", by: ["source", "company.name"], days: ["createdAt"], conditions: [] },
  companies: { part: "sales", by: ["industry", "status"], days: ["createdAt"], conditions: [] },
  leads: { part: "sales", by: ["source", "status"], days: ["createdAt"], conditions: ["status"] },
  quotes: { part: "sales", by: ["createdBy", "company.name", "status"], days: ["sentAt", "acceptedAt", "createdAt"], conditions: ["status"] },
  contracts: { part: "sales", by: ["company.name", "type", "status", "createdBy"], days: ["signedAt", "startDate", "endDate"], conditions: ["status", "type"] },
  invoices: { part: "money", by: ["company.name", "status", "createdBy"], days: ["issueDate", "dueDate"], conditions: ["status"] },
  bills: { part: "money", by: ["vendorName", "category", "status"], days: ["issueDate", "dueDate"], conditions: ["status"] },
  receipts: { part: "money", by: ["cashierName", "customerName"], days: ["createdAt"], conditions: [] },
  calls: { part: "work", by: ["userId", "direction", "callMode", "status"], days: ["createdAt"], conditions: ["direction", "callMode", "status"] },
  visits: { part: "work", by: ["agent.name", "customer.name", "status", "outcome"], days: ["checkInAt"], conditions: ["status", "outcome"] },
  tickets: { part: "work", by: ["status", "priority", "category", "contact.fullName"], days: ["createdAt"], conditions: ["status", "priority"] },
  tasks: { part: "work", by: ["assignedTo", "status", "priority"], days: ["createdAt", "dueDate", "completedAt"], conditions: ["status", "priority"] },
  activities: { part: "work", by: ["type", "company.name", "contact.fullName"], days: ["createdAt"], conditions: ["type"] },
}

/** One thing to press: a field of the section or of the company's own. `label` — only the company's own have one here. */
export interface StepField { name: string; label?: string }
export interface StepOption { value: string; label?: string; several?: boolean }
export interface StepCondition extends StepField { options: StepOption[] }

export interface StepChoice {
  entity: string
  /** COUNT_COLUMN, or a number that adds up. */
  measure: string
  /** A field, or `month`. */
  by: string
  day: string
  period: StepPeriod
  /** Field → the option's value. */
  conditions: Record<string, string>
}

/** The months of whichever day the period is counted by. */
export const MONTH = "month"

export function stepFields(section: ReportSection): { measures: StepField[]; by: StepField[]; days: StepField[]; conditions: StepCondition[] } {
  const plan = STEP_PLANS[section.entity]
  const open = (name: string) => !section.hidden.includes(name)
  const own = section.own.map(({ name, label, type, values, yesNo }) => ({ name, label, type, values, choice: Boolean(values) || yesNo, yesNo }))
  const money = REPORT_ENTITIES[section.entity].hasCurrency && !open("currency")
  const days = plan.days.filter(open).map((name) => ({ name }))
  return {
    measures: [
      // Amounts of unnamed currencies would be one sum: without the currency there are none.
      ...REPORT_ENTITIES[section.entity].fields.filter((field) => field.total === "sum" && open(field.name) && !(field.money && money)).map(({ name }) => ({ name })),
      { name: COUNT_COLUMN },
      ...own.filter((field) => field.type === "number").map(({ name, label }) => ({ name, label })),
    ],
    by: [...plan.by.filter(open).map((name) => ({ name })), ...(days.length > 0 ? [{ name: MONTH }] : []), ...own.filter((field) => field.choice).map(({ name, label }) => ({ name, label }))],
    days,
    conditions: [
      ...plan.conditions.filter(open).map((name) => ({
        name,
        options: name === "stage" ? section.stages.map(({ label, names }) => ({ value: names.join(", "), label, several: names.length > 1 }))
          : (reportField(section.entity, name)?.values ?? []).map((value) => ({ value })),
      })),
      ...own.filter((field) => field.choice).map(({ name, label, values, yesNo }) => ({
        name, label, options: yesNo ? [{ value: "true" }, { value: "false" }] : (values ?? []).map((value) => ({ value, label: value })),
      })),
    ].filter((condition) => condition.options.length > 0),
  }
}

/** A section just chosen: its first figure by its first person, this month. */
export function firstChoice(section: ReportSection): StepChoice {
  const { measures, by, days } = stepFields(section)
  return { entity: section.entity, measure: measures[0].name, by: by[0]?.name ?? "", day: days[0]?.name ?? "", period: days.length > 0 ? "this_month" : "", conditions: {} }
}

export function definitionOfSteps(choice: StepChoice, section: ReportSection): ReportDefinition {
  const groupBy = choice.by === MONTH ? choice.day : choice.by
  const conditions = stepFields(section).conditions
  const filters: ReportFilter[] = [
    ...(choice.period && choice.day ? [{ field: choice.day, op: "date_range" as const, value: choice.period }] : []),
    ...Object.entries(choice.conditions).map(([field, value]) => ({
      field, op: conditions.find((condition) => condition.name === field)?.options.find((option) => option.value === value)?.several ? "in" as const : "eq" as const, value,
    })),
  ]
  const counted = choice.measure === COUNT_COLUMN
  return {
    entity: choice.entity, columns: [counted ? groupBy : choice.measure], filters, groupBy,
    // Months stand in their own order, everything else the biggest first.
    sortBy: counted || choice.by === MONTH ? "" : choice.measure, sortOrder: "desc",
  }
}

/** A saved report as the steps show it, or null: it says something they have no place for. */
export function stepsOf(definition: ReportDefinition, section: ReportSection | undefined): StepChoice | null {
  if (!section || !STEP_PLANS[definition.entity]) return null
  const fields = stepFields(section)
  const has = (list: readonly StepField[], name: string) => list.some((field) => field.name === name)
  const { groupBy, columns, sortBy } = definition
  const numbers = columns.filter((name) => name !== groupBy)
  if (!groupBy || numbers.length > 1 || (numbers[0] && !has(fields.measures, numbers[0]))) return null
  const byDay = has(fields.days, groupBy)
  if (!byDay && !has(fields.by, groupBy)) return null
  const choice: StepChoice = { entity: definition.entity, measure: numbers[0] ?? COUNT_COLUMN, by: byDay ? MONTH : groupBy, day: byDay ? groupBy : fields.days[0]?.name ?? "", period: "", conditions: {} }
  let days = 0
  for (const { field, op, value } of definition.filters) {
    if (op === "date_range" && has(fields.days, field) && (STEP_PERIODS as readonly string[]).includes(value) && (!byDay || field === groupBy) && days === 0) {
      choice.day = field; choice.period = value as StepPeriod; days += 1
      continue
    }
    // A stage saved with the spellings known then: the company may have more of them now, and it is still that stage.
    const names = (text: string) => text.split(",").map((name) => name.trim())
    const same = (row: StepOption) => (field === "stage" ? names(value).every((name) => names(row.value).includes(name)) : row.value === value)
    const option = fields.conditions.find((condition) => condition.name === field)?.options.find(same)
    if (!option || field in choice.conditions || (op !== "eq" && !(op === "in" && field === "stage"))) return null
    choice.conditions[field] = option.value
  }
  const written = definitionOfSteps(choice, section)
  return written.sortBy === sortBy && (!sortBy || definition.sortOrder === "desc") ? choice : null
}

/** Where a report's own choices may put one record in several groups, their sum is not the total. */
export const countedOnce = (choice: StepChoice, section: ReportSection) =>
  !isOwnColumn(choice.by) || !section.own.find((field) => field.name === choice.by)?.several

export const READY = ["bestSeller", "biggestDebt", "whereFrom", "salesByMonth"] as const
export type ReadyReport = (typeof READY)[number]
/** The questions of the first screen, for whichever sections are open; null — this one cannot be asked here. */
export function readyChoice(ready: ReadyReport, sections: readonly ReportSection[]): StepChoice | null {
  const entity = { bestSeller: "deals", salesByMonth: "deals", biggestDebt: "invoices", whereFrom: "contacts" }[ready]
  const section = sections.find((row) => row.entity === entity)
  if (!section) return null
  const fields = stepFields(section)
  const won = section.stages.find((stage) => stage.won)
  const choice: StepChoice = ready === "whereFrom" ? { ...firstChoice(section), measure: COUNT_COLUMN, by: "source", period: "this_quarter" }
    : ready === "biggestDebt" ? { ...firstChoice(section), measure: "balanceDue", by: "company.name", period: "" }
    : { ...firstChoice(section), measure: "valueAmount", by: ready === "bestSeller" ? "assignedTo" : MONTH, period: ready === "bestSeller" ? "this_month" : "this_year", conditions: won ? { stage: won.names.join(", ") } : {} }
  const whole = fields.measures.some((field) => field.name === choice.measure) && fields.by.some((field) => field.name === choice.by) && (entity !== "deals" || Boolean(won && fields.conditions.some((field) => field.name === "stage")))
  return whole ? choice : null
}
