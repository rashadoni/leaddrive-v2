/**
 * Personnel → an employee's «İşdən çıxma» (owner 2026-12-24, step 2 of docs/module-plans/hr-pay-and-orders.md, mock
 * docs/mockups/personnel-pay — «Давай, шаг 2»; the store is employment-exits-store.ts).
 *
 * HR say why a person leaves and the last working day. Out of that come three papers: the order («Xitam əmri»), signed by
 * the company and shown to the employee; the facts for the accountant's final settlement; the list of what is handed over.
 * When the last day is over, the CRM closes the card and the sign-in by itself — signed or not: a person who left does not
 * keep an entrance because a signature is missing.
 *
 * **No sum is counted here.** The sheet gives the days, the salary and the length of service; the sums are counted by
 * final-settlement.ts, looked at by a person and saved, and until then the sheet leaves their lines empty for the
 * accountant to write.
 *
 * The papers are in Azerbaijani like the module's other orders. The words are a sample and name no article of a law: HR
 * write it themselves when their lawyer gives it.
 *
 * Pure — the form, the preview and the server read the same rules.
 */
import { payText, type Pay } from "@/lib/mtm/positions"
import { leaveAnniversary, addLeaveMonths, type LeaveBalance } from "@/lib/mtm/leave-year"
import type { PersonnelPaperText } from "@/lib/mtm/employee-templates"
import type { SettlementPaperLine } from "@/lib/mtm/final-settlement"

export const EXIT_REASONS = ["own", "agreed", "term", "probation", "cut", "breach", "other"] as const
export type ExitReason = (typeof EXIT_REASONS)[number]
/** The company ends the contract by itself: not on a day the person is on leave or ill. */
export const COMPANY_REASONS: readonly ExitReason[] = ["cut", "breach", "probation"]
/** The day of a paper that comes before the order: the person's own request, or the company's warning. */
export const noticeOf = (reason: ExitReason): "request" | "warning" | null => (reason === "own" ? "request" : reason === "cut" ? "warning" : null)
/** Words of the order that nothing else says. */
export const groundRequired = (reason: ExitReason) => reason === "breach" || reason === "other"

export const EXIT_NUMBER_SUFFIX = "X"
export const EXIT_NUMBER_MAX = 30
export const EXIT_GROUND_MAX = 500
export const EXIT_ARTICLE_MAX = 120
/** The last day is within a year of today: further away it is a typo. */
export const EXIT_MAX_DAYS = 366
export const EXIT_LIST_MAX = 30
export const EXIT_ITEM_MAX = 120

/** What everybody hands over, until the company writes a list of its own. In Azerbaijani, like the paper it is printed on. */
export const EXIT_LIST_DEFAULT: readonly string[] = ["Noutbuk, telefon və digər texnika", "Ofisin açarı və buraxılış vərəqəsi", "Sənədlər və möhür", "Yarımçıq işlər və müştərilər", "Proqramlara giriş və parollar"]

/** Everything the row keeps sealed. */
export interface ExitDetails {
  employee: string
  company: { company: string; director: string | null; directorTitle: string | null }
  contract: { number: string | null; signedOn: string | null }
  position: string | null
  unit: string
  hiredOn: string
  ground: string
  article: string
}
/** `propertyId` — the line is a thing issued to the person (employee-property.ts): taking it over returns it there too. */
export interface ExitItem { id: string; text: string; doneOn: string | null; doneBy: string | null; propertyId?: string }

const DAY = 86_400_000
export const isExitDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
const span = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)
const oneLine = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "")

export type ExitField = "reason" | "lastDay" | "noticeOn" | "ground" | "article" | "number" | "issuedOn" | "companySignerId" | "items"
export type ExitProblem = `${ExitField}:${"required" | "date" | "range" | "order" | "long" | "taken" | "many"}`
export interface ExitInput { reason: ExitReason; lastDay: string; noticeOn: string | null; ground: string; article: string; number: string; issuedOn: string; items: string[] }

/** What the form sent, or the first field it may not keep — in the order the form shows them. */
export function readExitInput(raw: unknown, today: string, hiredOn: string): { ok: true; input: ExitInput } | { ok: false; problem: ExitProblem } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const reason = EXIT_REASONS.find((one) => one === r.reason)
  if (!reason) return { ok: false, problem: "reason:required" }
  const { lastDay } = r
  if (!lastDay) return { ok: false, problem: "lastDay:required" }
  if (!isExitDay(lastDay)) return { ok: false, problem: "lastDay:date" }
  if (lastDay < hiredOn) return { ok: false, problem: "lastDay:order" }
  if (Math.abs(span(today, lastDay)) > EXIT_MAX_DAYS) return { ok: false, problem: "lastDay:range" }
  let noticeOn: string | null = null
  if (noticeOf(reason)) {
    if (!r.noticeOn) return { ok: false, problem: "noticeOn:required" }
    if (!isExitDay(r.noticeOn)) return { ok: false, problem: "noticeOn:date" }
    if (r.noticeOn > lastDay || r.noticeOn > today) return { ok: false, problem: "noticeOn:order" }
    if (r.noticeOn < hiredOn) return { ok: false, problem: "noticeOn:range" }
    noticeOn = r.noticeOn
  }
  const ground = oneLine(r.ground)
  if (ground.length > EXIT_GROUND_MAX) return { ok: false, problem: "ground:long" }
  if (groundRequired(reason) && !ground) return { ok: false, problem: "ground:required" }
  const article = oneLine(r.article)
  if (article.length > EXIT_ARTICLE_MAX) return { ok: false, problem: "article:long" }
  const list = readExitList(r.items)
  if (!list.ok) return { ok: false, problem: list.problem }
  const number = oneLine(r.number)
  if (!number) return { ok: false, problem: "number:required" }
  if (number.length > EXIT_NUMBER_MAX) return { ok: false, problem: "number:long" }
  if (!r.issuedOn) return { ok: false, problem: "issuedOn:required" }
  if (!isExitDay(r.issuedOn)) return { ok: false, problem: "issuedOn:date" }
  if (Math.abs(span(today, r.issuedOn)) > EXIT_MAX_DAYS) return { ok: false, problem: "issuedOn:range" }
  return { ok: true, input: { reason, lastDay, noticeOn, ground, article, number, issuedOn: r.issuedOn, items: list.items } }
}

/** The lines of a handover list: empty ones are dropped, the same line twice is one. */
export function readExitList(raw: unknown): { ok: true; items: string[] } | { ok: false; problem: ExitProblem } {
  const lines = (Array.isArray(raw) ? raw : []).map(oneLine).filter(Boolean), said = lines.map((text) => text.toLocaleLowerCase("az"))
  const items = lines.filter((_, index) => said.indexOf(said[index]) === index)
  if (items.length > EXIT_LIST_MAX) return { ok: false, problem: "items:many" }
  if (items.some((text) => text.length > EXIT_ITEM_MAX)) return { ok: false, problem: "items:long" }
  return { ok: true, items }
}

/** The number after the last one of the year: «2-X» → «3-X». */
export function nextExitNumber(last: string | null): string {
  const digits = last?.match(/\d+/)
  return last && digits ? last.replace(digits[0], String(Number(digits[0]) + 1).padStart(digits[0].length, "0")) : `1-${EXIT_NUMBER_SUFFIX}`
}

/** `ahead` — works till the last day; `left` — the card is closed; `cancelled`. */
export type ExitState = "ahead" | "left" | "cancelled"
export const exitState = (row: { applied: boolean; cancelled: boolean }): ExitState => (row.cancelled ? "cancelled" : row.applied ? "left" : "ahead")

// ── Facts around the day ─────────────────────────────────────────────────────────────────────────────────────

/** Whole years, months and days from the first working day to the last, both of them worked. */
export function serviceLength(hiredOn: string, lastDay: string): { years: number; months: number; days: number } {
  if (!isExitDay(hiredOn) || !isExitDay(lastDay) || lastDay < hiredOn) return { years: 0, months: 0, days: 0 }
  const end = new Date(Date.parse(`${lastDay}T00:00:00Z`) + DAY).toISOString().slice(0, 10)
  let years = Number(end.slice(0, 4)) - Number(hiredOn.slice(0, 4))
  if (leaveAnniversary(hiredOn, years) > end) years -= 1
  const from = leaveAnniversary(hiredOn, years)
  let months = 0
  while (months < 11 && addLeaveMonths(from, months + 1) <= end) months += 1
  return { years, months, days: span(addLeaveMonths(from, months), end) }
}

export interface ExitAbsence { from: string; to: string; tone: "leave" | "sick" | "trip" | "other" }
/** What HR should look at before they sign: nothing here stops them. */
export type ExitWarning = "away" | "ill" | "leaveAfter"
export function exitWarnings(reason: ExitReason, lastDay: string, today: string, absences: readonly ExitAbsence[]): ExitWarning[] {
  const covers = (day: string, tone: (one: ExitAbsence) => boolean) => absences.some((one) => tone(one) && one.from <= day && one.to >= day)
  const warnings: ExitWarning[] = []
  if (COMPANY_REASONS.includes(reason) && isExitDay(lastDay)) {
    const days = [today, lastDay]
    if (days.some((day) => covers(day, (one) => one.tone === "sick"))) warnings.push("ill")
    else if (days.some((day) => covers(day, (one) => one.tone === "leave" || one.tone === "other"))) warnings.push("away")
  }
  if (isExitDay(lastDay) && absences.some((one) => one.tone === "leave" && one.to > lastDay)) warnings.push("leaveAfter")
  return warnings
}

/** A kept row's sealed part: a row that does not read as one is refused by the store. */
export function readExitDetails(value: unknown): ExitDetails | null {
  const r = value && typeof value === "object" ? (value as Partial<ExitDetails>) : null
  return r && typeof r.employee === "string" && typeof r.hiredOn === "string" && r.company && r.contract ? (r as ExitDetails) : null
}
export function readExitItems(value: unknown): ExitItem[] {
  return (Array.isArray(value) ? value : []).flatMap((one): ExitItem[] => {
    const r = one && typeof one === "object" ? (one as Partial<ExitItem>) : {}
    return typeof r.id === "string" && typeof r.text === "string" ? [{ id: r.id, text: r.text, doneOn: typeof r.doneOn === "string" ? r.doneOn : null, doneBy: typeof r.doneBy === "string" ? r.doneBy : null, ...(typeof r.propertyId === "string" ? { propertyId: r.propertyId } : {}) }] : []
  })
}

// ── The papers ───────────────────────────────────────────────────────────────────────────────────────────────

export const BLANK = "______"
export const exitDate = (value: string | null | undefined) => (value ? `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : BLANK)
const or = (value: string | null | undefined) => value?.trim() || BLANK
const directorOf = (company: ExitDetails["company"]) => [company.directorTitle || "Direktor", company.director].filter(Boolean).join(" ")
export const exitContract = (contract: ExitDetails["contract"]) => [contract.number ? `№ ${contract.number}` : null, contract.signedOn ? exitDate(contract.signedOn) : null].filter(Boolean).join(", ") || BLANK

/** The reason in the words of the order and of the accountant's sheet. */
export const EXIT_REASON_PAPER: Record<ExitReason, string> = {
  own: "İşçinin öz ərizəsi", agreed: "Tərəflərin razılığı", term: "Əmək müqaviləsinin müddətinin bitməsi", probation: "Sınaq müddətinin nəticəsi",
  cut: "İşçilərin sayının və ya ştatların ixtisarı", breach: "Əmək vəzifələrinin kobud pozulması", other: "Digər əsas",
}
const BASIS: Record<ExitReason, string> = {
  own: "İşçinin ərizəsinə əsasən əmək müqaviləsi ləğv edilsin və əməkdaş işdən azad edilsin:",
  agreed: "Tərəflərin razılığına əsasən əmək müqaviləsi ləğv edilsin və əməkdaş işdən azad edilsin:",
  term: "Əmək müqaviləsinin müddəti bitdiyinə görə müqaviləyə xitam verilsin və əməkdaş işdən azad edilsin:",
  probation: "Sınaq müddətinin nəticəsinə görə əmək müqaviləsi ləğv edilsin və əməkdaş işdən azad edilsin:",
  cut: "İşçilərin sayının və ya ştatların ixtisarı ilə əlaqədar əmək müqaviləsi ləğv edilsin və əməkdaş işdən azad edilsin:",
  breach: "Əmək vəzifələrinin kobud şəkildə pozulmasına görə əmək müqaviləsi ləğv edilsin və əməkdaş işdən azad edilsin:",
  other: "Aşağıda göstərilən əsasla əmək müqaviləsi ləğv edilsin və əməkdaş işdən azad edilsin:",
}
export interface ExitPaperFacts { reason: ExitReason; lastDay: string; noticeOn: string | null; number: string; issuedOn: string; details: ExitDetails }

/** The order, in the shape of the module's other orders (leave-order-pdf.ts draws it). */
export function exitOrderText(exit: ExitPaperFacts): PersonnelPaperText {
  const { details: d, reason } = exit, notice = noticeOf(reason)
  const rows: Array<[string, string]> = [
    ["Əməkdaş", or(d.employee)], ["Vəzifə", [or(d.position), d.unit].filter(Boolean).join(", ")], ["Əmək müqaviləsi", exitContract(d.contract)], ["İşə qəbul tarixi", exitDate(d.hiredOn)],
    ["Son iş günü", exitDate(exit.lastDay)], ["Səbəb", EXIT_REASON_PAPER[reason]],
  ]
  if (notice) rows.push([notice === "request" ? "Ərizənin tarixi" : "Xəbərdarlıq edilib", exitDate(exit.noticeOn)])
  if (d.ground || groundRequired(reason)) rows.push(["Əsas", or(d.ground)])
  if (d.article) rows.push(["Qanunun maddəsi", d.article])
  return {
    company: or(d.company.company), title: `ƏMR № ${or(exit.number)}`, date: exitDate(exit.issuedOn), subject: "Əmək müqaviləsinin ləğvi haqqında", basis: BASIS[reason], rows,
    payment: "Mühasibat əməkdaşla son haqq-hesabı aparsın, istifadə olunmamış məzuniyyət günlərini nəzərə alsın.",
    director: directorOf(d.company), acquainted: `${or(d.employee)}, əmrlə tanış oldum`,
  }
}

/** What the accountant counts from. A part nobody may see or nothing is known about is null, never a zero. */
export interface SettlementFacts {
  exit: ExitPaperFacts
  /** The day the month's marks are read to: today, while the last day is still ahead. */
  asOf: string
  month: { from: string; to: string; workedDays: number; workedMinutes: number; leaveDays: number; sickDays: number; absentDays: number; complete: boolean } | null
  /** Oldest first: the salaries of the twelve months before the last day. Null — the reader may not see salaries. */
  pay: Array<{ from: string; to: string; pay: Pay }> | null
  additions: Array<{ from: string; to: string; pay: Pay }>
  leave: Pick<LeaveBalance, "state" | "workYear" | "baseDays" | "extraDays" | "carryDays" | "usedDays">
  /** Due on the last day: a twelfth of the norm for every whole month of the last work year; below zero — taken ahead. */
  leaveDue: number | null
}
const number = (value: number) => String(Math.round(value * 100) / 100).replace(".", ",")
const lengthText = ({ years, months, days }: ReturnType<typeof serviceLength>) => [years ? `${years} il` : null, months ? `${months} ay` : null, days || (!years && !months) ? `${days} gün` : null].filter(Boolean).join(" ")
const AZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"]

export interface SettlementText { company: string; title: string; subject: string; sections: Array<{ heading: string; rows: Array<[string, string]>; /** The labels are long: one fact to a line. */ wide?: boolean; note?: string }>; sums: Array<[string, string]>; signs: [string, string]; /** The saved calculation, in place of the empty lines. */ counted?: { lines: SettlementPaperLine[]; note: string } | null }
/** «Son haqq-hesab»: the facts in words, and the lines the accountant writes the sums on. */
export function settlementText(facts: SettlementFacts): SettlementText {
  const { exit, month, leave } = facts, d = exit.details, service = serviceLength(d.hiredOn, exit.lastDay)
  const sections: SettlementText["sections"] = [{
    heading: "Əməkdaş", rows: [["Ad", or(d.employee)], ["Vəzifə", [or(d.position), d.unit].filter(Boolean).join(", ")], ["Əmək müqaviləsi", exitContract(d.contract)], ["İşə qəbul tarixi", exitDate(d.hiredOn)], ["Son iş günü", exitDate(exit.lastDay)],
      ["Şirkətdə işləyib", lengthText(service)], ["Səbəb", EXIT_REASON_PAPER[exit.reason]], ["Əmr", `№ ${exit.number}, ${exitDate(exit.issuedOn)}`]],
  }]
  sections.push({
    heading: month ? `Son ay: ${AZ_MONTHS[Number(month.from.slice(5, 7)) - 1]} ${month.from.slice(0, 4)}` : "Son ay",
    rows: month ? [["İşlədiyi gün", String(month.workedDays)], ["İşlədiyi saat", `${Math.floor(month.workedMinutes / 60)} saat ${month.workedMinutes % 60} dəq`], ["Məzuniyyət", `${month.leaveDays} gün`], ["Xəstəlik", `${month.sickDays} gün`], ["İşə çıxmayıb", `${month.absentDays} gün`]] : [["Tabel", BLANK]],
    ...(month && month.to < exit.lastDay ? { note: `Tabel ${exitDate(month.to)} tarixinədəkdir. Son iş günündən sonra vərəqi yenidən çap edin.` } : month && !month.complete ? { note: "Tabeldə çıxış vaxtı yazılmamış gün var, saatlar tam deyil." } : {}),
  })
  sections.push({
    heading: "Aylıq əmək haqqı (son 12 ay)", wide: true,
    rows: facts.pay === null ? [["Əmək haqqı", BLANK]] : facts.pay.length ? facts.pay.map((one): [string, string] => [`${exitDate(one.from)} – ${exitDate(one.to)}`, `${payText(one.pay.cents)} ${one.pay.currency}`]) : [["Əmək haqqı", BLANK]],
    ...(facts.additions.length ? { note: facts.additions.map((one) => `Əvəzetmə əlavəsi ${exitDate(one.from)} – ${exitDate(one.to)}: ayda ${payText(one.pay.cents)} ${one.pay.currency}.`).join(" ") } : {}),
  })
  const year = leave.workYear, ready = leave.state === "READY" && year
  sections.push({
    heading: "Məzuniyyət", rows: ready ? [["İş ili", `${exitDate(year.from)} – ${exitDate(year.to)}`], ["Bu il işləyib", lengthText(serviceLength(year.from, exit.lastDay))], ["Əsas + əlavə gün", `${number(leave.baseDays ?? 0)} + ${number(leave.extraDays ?? 0)}`],
      ["Əvvəlki illərdən", number(leave.carryDays ?? 0)], ["Bu il istifadə edib", number(leave.usedDays ?? 0)], ["Son iş gününə qalıq", facts.leaveDue === null ? BLANK : facts.leaveDue < 0 ? `${number(-facts.leaveDue)} gün qabaqcadan istifadə edib` : `${number(facts.leaveDue)} gün`]] : [["Qalıq", BLANK]],
    ...(ready ? {} : { note: "LeadDrive-dan əvvəl istifadə etdiyi günlər yazılmayıb: «Məzuniyyətlər → Qalıqlar»." }),
  })
  return {
    company: or(d.company.company), title: "SON HAQQ-HESAB", subject: `Mühasibat üçün məlumat, ${exitDate(facts.asOf)}`, sections,
    sums: [["Son ayın əmək haqqı", ""], ["İstifadə olunmamış məzuniyyət", "____ gün × ________"], ["İşdənçıxma müavinəti", ""], ["Digər", ""], ["Tutulmalar", ""], ["Ödəniləcək", ""]],
    signs: ["Mühasib", `${or(d.employee)}, haqq-hesabla tanış oldum`],
  }
}

export interface HandoverText { company: string; title: string; rows: Array<[string, string]>; items: Array<{ text: string; doneBy: string; doneOn: string }>; signs: [string, string] }
export function handoverText(exit: ExitPaperFacts, items: readonly ExitItem[]): HandoverText {
  const d = exit.details
  return {
    company: or(d.company.company), title: "TƏHVİL SİYAHISI", rows: [["Əməkdaş", or(d.employee)], ["Vəzifə", [or(d.position), d.unit].filter(Boolean).join(", ")], ["Son iş günü", exitDate(exit.lastDay)]],
    items: items.map((one) => ({ text: one.text, doneBy: one.doneOn ? one.doneBy ?? "" : "", doneOn: one.doneOn ? exitDate(one.doneOn) : "" })), signs: [`Təhvil verdi: ${or(d.employee)}`, directorOf(d.company)],
  }
}

const TITLES: Record<"az" | "ru" | "en", string> = { az: "İşdən azad etmə, əmr №", ru: "Увольнение, приказ №", en: "End of employment, order No." }
/** The document's name in «İmzalar» and in the lists, in the company's language. It does not say why. */
export const exitDocumentTitle = (orderNumber: string, locale: string) => `${TITLES[locale as "az"] ?? TITLES.az} ${orderNumber}`.slice(0, 200)

/** The salary in force day by day, as spans within the twelve months before the last day. */
export function paySpans(rows: ReadonlyArray<{ from: string; pay: Pay }>, lastDay: string): Array<{ from: string; to: string; pay: Pay }> {
  const start = new Date(Date.parse(`${addLeaveMonths(lastDay, -12)}T00:00:00Z`) + DAY).toISOString().slice(0, 10), before = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString().slice(0, 10)
  const known = rows.filter((one) => one.from <= lastDay)
  return known.flatMap((one, index) => {
    const next = known[index + 1], from = one.from < start ? start : one.from, to = next ? before(next.from) : lastDay
    return from <= to ? [{ from, to, pay: one.pay }] : []
  })
}
