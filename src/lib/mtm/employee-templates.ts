/**
 * Personnel → documents, step 2b (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA», «Начинай шаг 2б»):
 * the ready templates of the module — «Hazır şablondan» in the send panel.
 *
 *   hire          «İşə qəbul əmri»  — an order with a number «31-K», filled in from the card, the personal file
 *                                     and the hire date;
 *   trip          «Ezamiyyət əmri»  — an order with a number «9-E»: where, from when to when, what for;
 *   acquaintance  «Tanışlıq vərəqi» — the employee confirms they read a named document; no number.
 *
 * The paper is in Azerbaijani whatever the reader's language, as the leave order: it is a document of an
 * Azerbaijani company. The texts are samples — no lawyer or accountant has read them, and the screen says so;
 * they name no article of a law. What was filled in is frozen with the document when it is sent.
 *
 * Pure — the send panel, the preview and the server read the same rules.
 */
import { z } from "zod"

export const EMPLOYEE_TEMPLATE_KEYS = ["hire", "trip", "acquaintance"] as const
export type EmployeeTemplateKey = (typeof EMPLOYEE_TEMPLATE_KEYS)[number]
/** Templates that are orders: they carry a number, one per template in a year. */
export const NUMBERED_TEMPLATES = { hire: "K", trip: "E" } as const
export type NumberedTemplateKey = keyof typeof NUMBERED_TEMPLATES
export const isNumberedTemplate = (key: EmployeeTemplateKey): key is NumberedTemplateKey => key in NUMBERED_TEMPLATES
/** An acquaintance sheet is the employee's alone: nobody of the company signs it. */
export const templateTakesCompanySigner = (key: EmployeeTemplateKey) => key !== "acquaintance"

export const TEMPLATE_NUMBER_MAX = 30
export const TEMPLATE_TEXT_MAX = { position: 120, department: 120, contractNumber: 60, destination: 120, purpose: 300, document: 200 } as const
export const TEMPLATE_MAX_PROBATION_MONTHS = 12
export const TEMPLATE_MAX_TRIP_DAYS = 366

export interface HireFields { number: string; issuedOn: string; startDate: string; position: string; department: string; probationMonths: number | null; contractNumber: string; contractDate: string | null }
export interface TripFields { number: string; issuedOn: string; destination: string; from: string; to: string; purpose: string }
export interface AcquaintanceFields { issuedOn: string; document: string }
export type TemplateFields = { hire: HireFields; trip: TripFields; acquaintance: AcquaintanceFields }
export type AnyTemplateFields = TemplateFields[EmployeeTemplateKey]

/** Why a field was refused, said at the field: `destination:required`, `to:order`. */
export type TemplateFieldProblem = `${string}:${"required" | "date" | "order" | "range" | "long"}`

const oneLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
const span = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

type Reader = { text: (name: string, max: number, required: boolean) => string; day: (name: string, required: boolean) => string | null; problems: TemplateFieldProblem[] }
function reader(raw: unknown): Reader {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const problems: TemplateFieldProblem[] = []
  return {
    problems,
    text(name, max, required) {
      const value = typeof r[name] === "string" ? oneLine(r[name] as string) : ""
      if (value.length > max) problems.push(`${name}:long`)
      else if (required && !value) problems.push(`${name}:required`)
      return value.slice(0, max)
    },
    day(name, required) {
      const value = typeof r[name] === "string" ? (r[name] as string).trim() : ""
      if (!value) { if (required) problems.push(`${name}:required`); return null }
      if (!isDay(value)) { problems.push(`${name}:date`); return null }
      return value
    },
  }
}

/**
 * What the panel sent for this template, or the first field it may not keep — in the order the form shows them.
 * `today` keeps the date of an order within a year of now.
 */
export function readTemplateFields<K extends EmployeeTemplateKey>(key: K, raw: unknown, today: string): { ok: true; fields: TemplateFields[K] } | { ok: false; problem: TemplateFieldProblem } {
  const read = reader(raw)
  const near = (name: string, value: string | null) => { if (value && Math.abs(span(today, value)) > 366) read.problems.push(`${name}:range`) }
  let fields: AnyTemplateFields
  if (key === "acquaintance") {
    const issuedOn = read.day("issuedOn", true); near("issuedOn", issuedOn)
    fields = { issuedOn: issuedOn ?? "", document: read.text("document", TEMPLATE_TEXT_MAX.document, true) }
  } else if (key === "trip") {
    const number = read.text("number", TEMPLATE_NUMBER_MAX, true)
    const issuedOn = read.day("issuedOn", true); near("issuedOn", issuedOn)
    const destination = read.text("destination", TEMPLATE_TEXT_MAX.destination, true)
    const from = read.day("from", true), to = read.day("to", true)
    near("from", from)
    if (from && to && to < from) read.problems.push("to:order")
    else if (from && to && span(from, to) + 1 > TEMPLATE_MAX_TRIP_DAYS) read.problems.push("to:range")
    const purpose = read.text("purpose", TEMPLATE_TEXT_MAX.purpose, true)
    fields = { number, issuedOn: issuedOn ?? "", destination, from: from ?? "", to: to ?? "", purpose }
  } else {
    const number = read.text("number", TEMPLATE_NUMBER_MAX, true)
    const issuedOn = read.day("issuedOn", true); near("issuedOn", issuedOn)
    const startDate = read.day("startDate", true); near("startDate", startDate)
    const position = read.text("position", TEMPLATE_TEXT_MAX.position, true)
    const department = read.text("department", TEMPLATE_TEXT_MAX.department, false)
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
    const months = r.probationMonths
    let probationMonths: number | null = null
    if (months !== null && months !== undefined && months !== "") {
      const n = typeof months === "number" ? months : Number(months)
      if (!Number.isInteger(n) || n < 0 || n > TEMPLATE_MAX_PROBATION_MONTHS) read.problems.push("probationMonths:range")
      else probationMonths = n
    }
    const contractNumber = read.text("contractNumber", TEMPLATE_TEXT_MAX.contractNumber, false)
    const contractDate = read.day("contractDate", false)
    fields = { number, issuedOn: issuedOn ?? "", startDate: startDate ?? "", position, department, probationMonths, contractNumber, contractDate }
  }
  return read.problems.length ? { ok: false, problem: read.problems[0] } : { ok: true, fields: fields as TemplateFields[K] }
}

/** The number after the last one of this template in the year: «30-K» → «31-K», «ƏM/009» → «ƏM/010». */
export function nextTemplateNumber(key: NumberedTemplateKey, last: string | null): string {
  const digits = last?.match(/\d+/)
  if (!last || !digits) return `1-${NUMBERED_TEMPLATES[key]}`
  return last.replace(digits[0], String(Number(digits[0]) + 1).padStart(digits[0].length, "0"))
}

/** The company's side of the paper, from «Bizim rekvizitlər». */
export interface TemplateCompany { company: string; director: string | null; directorTitle: string | null }

/** What a personnel paper says — the leave order's shape, drawn by the same function (leave-order-pdf.ts). */
export interface PersonnelPaperText {
  company: string
  title: string
  date: string
  subject: string
  basis: string
  rows: Array<[string, string]>
  /** The closing line; empty when there is none. */
  payment: string
  /** The company's line on the left; null when the paper has none. */
  director: string | null
  acquainted: string
}

const dotted = (value: string | null | undefined) => (value ? `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : "______")
const or = (value: string | null | undefined) => value?.trim() || "______"
const directorLine = (company: TemplateCompany) => [company.directorTitle || "Direktor", company.director].filter(Boolean).join(" ")

export function templatePaperText(key: EmployeeTemplateKey, fields: AnyTemplateFields, company: TemplateCompany, employee: string): PersonnelPaperText {
  if (key === "acquaintance") {
    const f = fields as AcquaintanceFields
    return {
      company: or(company.company), title: "TANIŞLIQ VƏRƏQİ", date: dotted(f.issuedOn), subject: `«${or(f.document)}» ilə tanışlıq`,
      basis: `Mən, ${or(employee)}, «${or(f.document)}» ilə tanış oldum. Sənədin məzmunu mənə aydındır və ona əməl etməyi öhdəmə götürürəm.`,
      rows: [["Əməkdaş", or(employee)], ["Sənəd", or(f.document)], ["Tanışlıq tarixi", dotted(f.issuedOn)]],
      payment: "", director: null, acquainted: `${or(employee)}, tanış oldum`,
    }
  }
  if (key === "trip") {
    const f = fields as TripFields
    const days = f.from && f.to ? span(f.from, f.to) + 1 : null
    return {
      company: or(company.company), title: `ƏMR № ${or(f.number)}`, date: dotted(f.issuedOn), subject: "Ezamiyyətə göndərilmə haqqında",
      basis: "İş zərurəti ilə əlaqədar olaraq əməkdaş ezamiyyətə göndərilsin:",
      rows: [["Əməkdaş", or(employee)], ["Ezamiyyət yeri", or(f.destination)], ["Müddət", `${dotted(f.from)} – ${dotted(f.to)}${days ? `, ${days} təqvim günü` : ""}`], ["Məqsəd", or(f.purpose)]],
      payment: "Mühasibat ezamiyyət xərclərini qaydaya uyğun hesablayıb ödəsin.", director: directorLine(company), acquainted: `${or(employee)}, əmrlə tanış oldum`,
    }
  }
  const f = fields as HireFields
  const probation = f.probationMonths === null ? "______" : f.probationMonths === 0 ? "Sınaq müddəti yoxdur" : `${f.probationMonths} ay`
  const contract = f.contractNumber || f.contractDate ? [f.contractNumber ? `№ ${f.contractNumber}` : null, f.contractDate ? dotted(f.contractDate) : null].filter(Boolean).join(", ") : "______"
  return {
    company: or(company.company), title: `ƏMR № ${or(f.number)}`, date: dotted(f.issuedOn), subject: "İşə qəbul haqqında",
    basis: "Əməkdaşın ərizəsi və bağlanmış əmək müqaviləsi əsasında, Azərbaycan Respublikasının Əmək Məcəlləsinə uyğun olaraq işə qəbul edilsin:",
    rows: [["Əməkdaş", or(employee)], ["Vəzifə, şöbə", [f.position, f.department].filter(Boolean).join(", ") || "______"], ["İşə başlama tarixi", dotted(f.startDate)], ["Sınaq müddəti", probation], ["Əmək müqaviləsi", contract]],
    payment: "Mühasibat əmək haqqını işə başlama tarixindən hesablasın.", director: directorLine(company), acquainted: `${or(employee)}, əmrlə tanış oldum`,
  }
}

const TEMPLATE_TITLES: Record<"az" | "ru" | "en", Record<EmployeeTemplateKey, string>> = {
  az: { hire: "İşə qəbul əmri №", trip: "Ezamiyyət əmri №", acquaintance: "Tanışlıq vərəqi:" },
  ru: { hire: "Приказ о приёме на работу №", trip: "Приказ о командировке №", acquaintance: "Лист ознакомления:" },
  en: { hire: "Hire order No.", trip: "Business trip order No.", acquaintance: "Acknowledgement sheet:" },
}

/** The document's name in «İmzalar» and in the lists, in the organization's language, as the leave order's. */
export function templateDocumentTitle(key: EmployeeTemplateKey, fields: AnyTemplateFields, locale: string): string {
  const words = TEMPLATE_TITLES[locale as "az" | "ru" | "en"] ?? TEMPLATE_TITLES.az
  const tail = key === "acquaintance" ? (fields as AcquaintanceFields).document : (fields as HireFields | TripFields).number
  return `${words[key]} ${tail}`.slice(0, 200)
}

/** The year an order's number belongs to: the year of its date. */
export const templateOrderYear = (fields: AnyTemplateFields) => Number(fields.issuedOn.slice(0, 4))

/** What the panel starts from for one person: the card, the personal file and the hire date, today, the next numbers. */
export interface TemplateStart {
  hire: HireFields
  trip: TripFields
  acquaintance: AcquaintanceFields
}
export function templateStart(input: {
  today: string
  nextNumbers: Record<NumberedTemplateKey, string>
  position: string | null
  department: string | null
  hireDate: string | null
  contract: { number: string | null; signedOn: string | null; probationMonths: number | null }
}): TemplateStart {
  return {
    hire: {
      number: input.nextNumbers.hire, issuedOn: input.today, startDate: input.hireDate ?? input.today, position: input.position ?? "", department: input.department ?? "",
      probationMonths: input.contract.probationMonths, contractNumber: input.contract.number ?? "", contractDate: input.contract.signedOn,
    },
    trip: { number: input.nextNumbers.trip, issuedOn: input.today, destination: "", from: "", to: "", purpose: "" },
    acquaintance: { issuedOn: input.today, document: "" },
  }
}

// ── «Hamıya göndər»: one file, a copy of its own to each person ──────────────────────────────────────────────

/** As many people as «İmzalar» sends one file to at once. */
export const EMPLOYEE_BATCH_MAX = 100
/** Saved templates a company keeps. */
export const EMPLOYEE_SAVED_TEMPLATES_MAX = 50
