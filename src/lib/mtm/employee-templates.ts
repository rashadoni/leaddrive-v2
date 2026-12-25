/**
 * Personnel → documents, step 2b (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA», «Начинай шаг 2б»):
 * the ready templates of the module — «Hazır şablondan» in the send panel.
 *
 *   hire          «İşə qəbul əmri»  — an order with a number «31-K», filled in from the card, the personal file
 *                                     and the hire date;
 *   trip          «Ezamiyyət əmri»  — an order with a number «9-E»: where, from when to when, what for;
 *   acquaintance  «Tanışlıq vərəqi» — the employee confirms they read a named document; no number.
 *
 * Step 4 of docs/module-plans/hr-pay-and-orders.md (owner 2026-12-24 — «Давай, шаг 4») added four:
 *
 *   contract      «Əmək müqaviləsi» — the labour contract itself, several pages (src/lib/mtm/labour-contract.ts);
 *   bonus         «Mükafat əmri»    — a sum, for what, and with which month's salary it is paid;
 *   thanks        «Təşəkkür əmri»   — for what;
 *   reprimand     «Töhmət əmri»     — what happened, when, and whether a written explanation was taken.
 *
 * What a contract, a bonus and a reprimand say is about money and conduct: the store keeps it sealed, and whoever may not
 * see salaries writes neither a contract nor a bonus.
 *
 * The paper is in Azerbaijani whatever the reader's language, as the leave order: it is a document of an
 * Azerbaijani company. The texts are samples — no lawyer or accountant has read them, and the screen says so;
 * they name no article of a law. What was filled in is frozen with the document when it is sent.
 *
 * Pure — the send panel, the preview and the server read the same rules.
 */
import { countTripAllowance, EMPTY_TRIP_ALLOWANCE, readTripDraft, tripAllowanceText, type TripAllowanceDraft } from "@/lib/mtm/trip-allowance"
import { payText, readPay, type Pay } from "@/lib/mtm/positions"

export const EMPLOYEE_TEMPLATE_KEYS = ["contract", "hire", "trip", "acquaintance", "bonus", "thanks", "reprimand"] as const
export type EmployeeTemplateKey = (typeof EMPLOYEE_TEMPLATE_KEYS)[number]
/** What a sent paper may be made from: the templates above, and the act of issued things, sent from «Əmlak» (employee-property.ts). */
export type EmployeePaperKey = EmployeeTemplateKey | "property"
/** Templates that are orders: they carry a number, one per template in a year. */
export const NUMBERED_TEMPLATES = { contract: "ƏM", hire: "K", trip: "E", bonus: "P", thanks: "Ş", reprimand: "T" } as const
export type NumberedTemplateKey = keyof typeof NUMBERED_TEMPLATES
export const isNumberedTemplate = (key: EmployeeTemplateKey): key is NumberedTemplateKey => key in NUMBERED_TEMPLATES
/** An acquaintance sheet is the employee's alone: nobody of the company signs it. */
export const templateTakesCompanySigner = (key: EmployeeTemplateKey) => key !== "acquaintance"
/** A contract is signed by both, always. */
export const templateNeedsCompanySigner = (key: EmployeeTemplateKey) => key === "contract"
/** Kept sealed, never as readable fields (a CHECK of the table says the same). */
export const isSealedTemplate = (key: EmployeePaperKey) => key === "contract" || key === "bonus" || key === "reprimand"
/** Names a salary or a sum: only for those who see salaries (positions-store.ts, `payAccess`). */
export const templateNamesPay = (key: EmployeePaperKey | null) => key === "contract" || key === "bonus"

export const TEMPLATE_NUMBER_MAX = 30
export const TEMPLATE_TEXT_MAX = { position: 120, department: 120, contractNumber: 60, destination: 120, purpose: 300, document: 200, workplace: 200, extra: 1000, bonusReason: 300, thanksReason: 300, reprimandReason: 500 } as const
export const TEMPLATE_MAX_PROBATION_MONTHS = 12
export const TEMPLATE_MAX_TRIP_DAYS = 366
export const TEMPLATE_MAX_WEEKLY_HOURS = 60
export const TEMPLATE_MAX_LEAVE_DAYS = 120

export interface HireFields { number: string; issuedOn: string; startDate: string; position: string; department: string; probationMonths: number | null; contractNumber: string; contractDate: string | null }
export interface TripFields {
  number: string; issuedOn: string; destination: string; from: string; to: string; purpose: string
  /** What the trip is paid by the day (trip-allowance.ts); null — the accountant counts, as on orders written before 2026-12-25. */
  allowance?: TripAllowanceDraft | null
}
export interface AcquaintanceFields { issuedOn: string; document: string }
export interface ContractFields {
  number: string; issuedOn: string; startDate: string; term: "indefinite" | "fixed"; endsOn: string | null; probationMonths: number | null
  position: string; department: string; /** As typed: «1 400». */ pay: string; weeklyHours: number | null; leaveDays: number | null; workplace: string; extra: string
}
export interface BonusFields { number: string; issuedOn: string; amount: string; /** `YYYY-MM` — paid with this month's salary. */ month: string; reason: string }
export interface ThanksFields { number: string; issuedOn: string; reason: string }
export interface ReprimandFields { number: string; issuedOn: string; happenedOn: string; reason: string; /** The day of the person's written explanation; null — there is none. */ explainedOn: string | null }
export type TemplateFields = { contract: ContractFields; hire: HireFields; trip: TripFields; acquaintance: AcquaintanceFields; bonus: BonusFields; thanks: ThanksFields; reprimand: ReprimandFields }
export type AnyTemplateFields = TemplateFields[EmployeeTemplateKey]

/** Why a field was refused, said at the field: `destination:required`, `to:order`. */
export type TemplateFieldProblem = `${string}:${"required" | "date" | "order" | "range" | "long" | "number"}`

const oneLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
const span = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

type Reader = { text: (name: string, max: number, required: boolean) => string; day: (name: string, required: boolean) => string | null; whole: (name: string, max: number, required: boolean) => number | null; sum: (name: string) => string; problems: TemplateFieldProblem[] }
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
    /** A whole number of months, hours, days; empty — not said. */
    whole(name, max, required) {
      const value = r[name]
      if (value === null || value === undefined || value === "") { if (required) problems.push(`${name}:required`); return null }
      const n = typeof value === "number" ? value : Number(value)
      if (!Number.isInteger(n) || n < 0 || n > max) { problems.push(`${name}:range`); return null }
      return n
    },
    /** A sum of money as typed; more than zero. */
    sum(name) {
      const typed = typeof r[name] === "string" ? oneLine(r[name] as string) : typeof r[name] === "number" ? String(r[name]) : "", read = readPay(typed || null)
      if (!read.ok) problems.push(`${name}:${read.problem}`)
      else if (!read.cents) problems.push(`${name}:required`)
      return typed.slice(0, 40)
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
    const allowance = readTripDraft((raw as { allowance?: unknown } | null)?.allowance), counted = allowance && countTripAllowance(allowance, { destination, from: from ?? "", to: to ?? "" })
    if (counted?.problem) read.problems.push(counted.problem)
    fields = { number, issuedOn: issuedOn ?? "", destination, from: from ?? "", to: to ?? "", purpose, allowance }
  } else if (key === "bonus") {
    const amount = read.sum("amount")
    const month = read.text("month", 7, true)
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) read.problems.push("month:date")
    else if (month && Math.abs(span(today, `${month}-01`)) > 397) read.problems.push("month:range")
    const reason = read.text("reason", TEMPLATE_TEXT_MAX.bonusReason, true)
    const number = read.text("number", TEMPLATE_NUMBER_MAX, true), issuedOn = read.day("issuedOn", true); near("issuedOn", issuedOn)
    fields = { number, issuedOn: issuedOn ?? "", amount, month, reason }
  } else if (key === "thanks") {
    const reason = read.text("reason", TEMPLATE_TEXT_MAX.thanksReason, true)
    const number = read.text("number", TEMPLATE_NUMBER_MAX, true), issuedOn = read.day("issuedOn", true); near("issuedOn", issuedOn)
    fields = { number, issuedOn: issuedOn ?? "", reason }
  } else if (key === "reprimand") {
    const reason = read.text("reason", TEMPLATE_TEXT_MAX.reprimandReason, true)
    const happenedOn = read.day("happenedOn", true); near("happenedOn", happenedOn)
    if (happenedOn && happenedOn > today) read.problems.push("happenedOn:order")
    const explainedOn = read.day("explainedOn", false)
    if (explainedOn && (explainedOn > today || (happenedOn && explainedOn < happenedOn))) read.problems.push("explainedOn:order")
    const number = read.text("number", TEMPLATE_NUMBER_MAX, true), issuedOn = read.day("issuedOn", true); near("issuedOn", issuedOn)
    if (issuedOn && happenedOn && issuedOn < happenedOn) read.problems.push("issuedOn:order")
    fields = { number, issuedOn: issuedOn ?? "", happenedOn: happenedOn ?? "", reason, explainedOn }
  } else if (key === "contract") {
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
    const position = read.text("position", TEMPLATE_TEXT_MAX.position, true), department = read.text("department", TEMPLATE_TEXT_MAX.department, false)
    const pay = read.sum("pay")
    // A contract of somebody who has worked for years is written too: its first day may be long ago.
    const startDate = read.day("startDate", true)
    if (startDate && (span(today, startDate) > 366 || startDate < "1950-01-01")) read.problems.push("startDate:range")
    const term = r.term === "fixed" ? "fixed" : "indefinite", endsOn = term === "fixed" ? read.day("endsOn", true) : null
    if (endsOn && startDate && endsOn <= startDate) read.problems.push("endsOn:order")
    const probationMonths = read.whole("probationMonths", TEMPLATE_MAX_PROBATION_MONTHS, false)
    const weeklyHours = read.whole("weeklyHours", TEMPLATE_MAX_WEEKLY_HOURS, true), leaveDays = read.whole("leaveDays", TEMPLATE_MAX_LEAVE_DAYS, true)
    const workplace = read.text("workplace", TEMPLATE_TEXT_MAX.workplace, false)
    // Terms of the company's own: a line is a point of the contract, so the lines are kept.
    const extra = (typeof r.extra === "string" ? r.extra : "").split(/\r?\n/).map(oneLine).filter(Boolean).join("\n")
    if (extra.length > TEMPLATE_TEXT_MAX.extra) read.problems.push("extra:long")
    const number = read.text("number", TEMPLATE_NUMBER_MAX, true), issuedOn = read.day("issuedOn", true)
    if (issuedOn && (span(today, issuedOn) > 366 || issuedOn < "1950-01-01")) read.problems.push("issuedOn:range")
    fields = { number, issuedOn: issuedOn ?? "", startDate: startDate ?? "", term, endsOn, probationMonths, position, department, pay, weeklyHours, leaveDays, workplace, extra }
  } else {
    const number = read.text("number", TEMPLATE_NUMBER_MAX, true)
    const issuedOn = read.day("issuedOn", true); near("issuedOn", issuedOn)
    const startDate = read.day("startDate", true); near("startDate", startDate)
    const position = read.text("position", TEMPLATE_TEXT_MAX.position, true)
    const department = read.text("department", TEMPLATE_TEXT_MAX.department, false)
    const probationMonths = read.whole("probationMonths", TEMPLATE_MAX_PROBATION_MONTHS, false)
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
const AZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"]
export const paperMonth = (value: string) => (/^\d{4}-\d{2}$/.test(value) ? `${AZ_MONTHS[Number(value.slice(5)) - 1] ?? "______"} ${value.slice(0, 4)}` : "______")
/** A sum as the paper writes it; not a sum yet — a blank. */
export function paperSum(typed: string, currency: string): string {
  const read = readPay(typed || null)
  return read.ok && read.cents ? `${payText(read.cents)} ${currency}` : "______"
}
/** What was typed, as money: what the month's calculation of step 3 will read from a bonus. */
export function templateSum(typed: string, currency: string): Pay | null {
  const read = readPay(typed || null)
  return read.ok && read.cents ? { cents: read.cents, currency } : null
}

/** The one-page papers. The contract is not one of them: labour-contract.ts writes it. */
export function templatePaperText(key: Exclude<EmployeeTemplateKey, "contract">, fields: AnyTemplateFields, company: TemplateCompany, employee: string, currency = "AZN"): PersonnelPaperText {
  if (key === "bonus" || key === "thanks" || key === "reprimand") {
    const f = fields as BonusFields & ThanksFields & ReprimandFields, common = { company: or(company.company), title: `ƏMR № ${or(f.number)}`, date: dotted(f.issuedOn), director: directorLine(company), acquainted: `${or(employee)}, əmrlə tanış oldum` }
    if (key === "bonus") return {
      ...common, subject: "Mükafatlandırma haqqında", basis: "Əmək nailiyyətinə görə əməkdaş pul mükafatı ilə mükafatlandırılsın:",
      rows: [["Əməkdaş", or(employee)], ["Mükafatın məbləği", paperSum(f.amount, currency)], ["Nəyə görə", or(f.reason)], ["Hansı ayın haqqı ilə", paperMonth(f.month)]],
      payment: "Mühasibat mükafatı göstərilən ayın əmək haqqı ilə birlikdə ödəsin. Məbləğ vergi və icbari ödənişlər tutulmadan əvvəl göstərilib.",
    }
    if (key === "thanks") return {
      ...common, subject: "Təşəkkür elan edilməsi haqqında", basis: "Vicdanlı əməyinə görə əməkdaşa təşəkkür elan edilsin:",
      rows: [["Əməkdaş", or(employee)], ["Nəyə görə", or(f.reason)]], payment: "",
    }
    return {
      ...common, subject: "İntizam tənbehi haqqında", basis: "Əmək intizamının pozulmasına görə əməkdaşa töhmət elan edilsin:",
      rows: [["Əməkdaş", or(employee)], ["Nə baş verib", or(f.reason)], ["Baş verdiyi gün", dotted(f.happenedOn)], ["Yazılı izahat", f.explainedOn ? `${dotted(f.explainedOn)} tarixində alınıb` : "Alınmayıb"]], payment: "",
    }
  }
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
    const days = f.from && f.to ? span(f.from, f.to) + 1 : null, paid = tripAllowanceText(f.allowance, f)
    return {
      company: or(company.company), title: `ƏMR № ${or(f.number)}`, date: dotted(f.issuedOn), subject: "Ezamiyyətə göndərilmə haqqında",
      basis: "İş zərurəti ilə əlaqədar olaraq əməkdaş ezamiyyətə göndərilsin:",
      rows: [["Əməkdaş", or(employee)], ["Ezamiyyət yeri", or(f.destination)], ["Müddət", `${dotted(f.from)} – ${dotted(f.to)}${days ? `, ${days} təqvim günü` : ""}`], ["Məqsəd", or(f.purpose)], ...(paid ? [["Ezamiyyə xərcləri", paid.row] as [string, string]] : [])],
      payment: paid?.payment ?? "Mühasibat ezamiyyət xərclərini qaydaya uyğun hesablayıb ödəsin.", director: directorLine(company), acquainted: `${or(employee)}, əmrlə tanış oldum`,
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
  az: { contract: "Əmək müqaviləsi №", hire: "İşə qəbul əmri №", trip: "Ezamiyyət əmri №", acquaintance: "Tanışlıq vərəqi:", bonus: "Mükafat əmri №", thanks: "Təşəkkür əmri №", reprimand: "İntizam əmri №" },
  ru: { contract: "Трудовой договор №", hire: "Приказ о приёме на работу №", trip: "Приказ о командировке №", acquaintance: "Лист ознакомления:", bonus: "Приказ о премии №", thanks: "Приказ о благодарности №", reprimand: "Приказ о дисциплинарном взыскании №" },
  en: { contract: "Labour contract No.", hire: "Hire order No.", trip: "Business trip order No.", acquaintance: "Acknowledgement sheet:", bonus: "Bonus order No.", thanks: "Order of thanks No.", reprimand: "Disciplinary order No." },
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
  /** Null — the reader does not see salaries, and a contract names one. */
  contract: ContractFields | null
  hire: HireFields
  trip: TripFields
  acquaintance: AcquaintanceFields
  bonus: BonusFields | null
  thanks: ThanksFields
  reprimand: ReprimandFields
}
export function templateStart(input: {
  today: string
  nextNumbers: Record<NumberedTemplateKey, string>
  position: string | null
  department: string | null
  hireDate: string | null
  contract: { number: string | null; signedOn: string | null; probationMonths: number | null; term?: "indefinite" | "fixed" | null; endsOn?: string | null }
  /** What the contract is written from besides: the salary in force, the company's leave norm, the full week. */
  seesPay?: boolean
  pay?: string
  leaveDays?: number | null
  weeklyHours?: number | null
  workplace?: string
}): TemplateStart {
  const seesPay = input.seesPay ?? true
  return {
    contract: seesPay ? {
      number: input.contract.number ?? input.nextNumbers.contract, issuedOn: input.contract.signedOn ?? input.today, startDate: input.hireDate ?? input.today, term: input.contract.term === "fixed" ? "fixed" : "indefinite", endsOn: input.contract.endsOn ?? null,
      probationMonths: input.contract.probationMonths, position: input.position ?? "", department: input.department ?? "", pay: input.pay ?? "", weeklyHours: input.weeklyHours ?? null, leaveDays: input.leaveDays ?? null, workplace: input.workplace ?? "", extra: "",
    } : null,
    bonus: seesPay ? { number: input.nextNumbers.bonus, issuedOn: input.today, amount: "", month: input.today.slice(0, 7), reason: "" } : null,
    thanks: { number: input.nextNumbers.thanks, issuedOn: input.today, reason: "" },
    reprimand: { number: input.nextNumbers.reprimand, issuedOn: input.today, happenedOn: "", reason: "", explainedOn: null },
    hire: {
      number: input.nextNumbers.hire, issuedOn: input.today, startDate: input.hireDate ?? input.today, position: input.position ?? "", department: input.department ?? "",
      probationMonths: input.contract.probationMonths, contractNumber: input.contract.number ?? "", contractDate: input.contract.signedOn,
    },
    trip: { number: input.nextNumbers.trip, issuedOn: input.today, destination: "", from: "", to: "", purpose: "", allowance: EMPTY_TRIP_ALLOWANCE },
    acquaintance: { issuedOn: input.today, document: "" },
  }
}

// ── «Hamıya göndər»: one file, a copy of its own to each person ──────────────────────────────────────────────

/** As many people as «İmzalar» sends one file to at once. */
export const EMPLOYEE_BATCH_MAX = 100
/** Saved templates a company keeps. */
export const EMPLOYEE_SAVED_TEMPLATES_MAX = 50
