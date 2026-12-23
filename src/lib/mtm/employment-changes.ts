/**
 * Personnel → an employee's «Maaş və keçirilmə»: what changes in a person's work and from which day (owner 2026-12-23,
 * step 1 of docs/module-plans/hr-pay-and-orders.md, mock docs/mockups/personnel-pay — «Давай, шаг 1»; the store is
 * employment-changes-store.ts).
 *
 *   start    the salary written down for the first time: nothing to sign, no order;
 *   transfer to another position, with its salary;
 *   salary   a new salary on the same position;
 *   acting   standing in for somebody from a day to a day, with a monthly addition.
 *
 * A change has an order with a number («12-D») and an additional agreement to the labour contract, one PDF signed by the
 * company and the employee. It comes into force when both have signed AND its day has come; until then the card stays as
 * it was. The row is never rewritten: a change is signed, applied or cancelled, and what was before it stays in it.
 *
 * The papers are in Azerbaijani like the module's other orders. The words are a sample and name no article of a law; the
 * screen says so, and says that ƏMAS is filled in by the company itself.
 *
 * Pure — the form, the preview and the server read the same rules.
 */
import { payText, readPay, type Pay } from "@/lib/mtm/positions"
import type { PersonnelPaperText } from "@/lib/mtm/employee-templates"

export const CHANGE_KINDS = ["transfer", "salary", "acting"] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]
export type StoredChangeKind = ChangeKind | "start"
export const CHANGE_INITIATIVES = ["agreed", "company"] as const
export type ChangeInitiative = (typeof CHANGE_INITIATIVES)[number]
export const CHANGE_NUMBER_SUFFIX = "D"
export const CHANGE_NUMBER_MAX = 30
export const CHANGE_REASON_MAX = 300
/** A change is written within a year of today: further away it is a typo. */
export const CHANGE_MAX_DAYS = 366

/** What a person's work is on a day: the words an order says, and the units behind them. */
export interface Terms { position: string | null; department: string | null; team: string | null; departmentId: string | null; teamId: string | null; pay: Pay | null }

/** Everything the row keeps sealed. */
export interface ChangeDetails {
  employee: string
  company: { company: string; director: string | null; directorTitle: string | null }
  contract: { number: string | null; signedOn: string | null }
  before: Terms
  after: Terms
  /** A month's addition while standing in for somebody. */
  allowance: Pay | null
  actingFor: { name: string | null; position: string | null } | null
  /** The position of the list the person goes to. */
  positionId: string | null
  /** The job description the paper carries. */
  instruction: { id: string; version: number } | null
  reason: string
}

const DAY = 86_400_000
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
const span = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)
const oneLine = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "")

/** The same day a month later; a month without that day ends it: 31 January → 28 February. */
export function monthLater(day: string): string {
  const [year, month, date] = day.split("-").map(Number)
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(date, last))).toISOString().slice(0, 10)
}
/** The company changes the terms by itself: the person is told in writing a month before. */
export const noticeTooShort = (initiative: ChangeInitiative, effectiveFrom: string, today: string) => initiative === "company" && isDay(effectiveFrom) && effectiveFrom < monthLater(today)

export type ChangeField = "kind" | "positionId" | "pay" | "allowance" | "actingFor" | "effectiveFrom" | "effectiveTo" | "initiative" | "reason" | "number" | "issuedOn" | "companySignerId"
export type ChangeProblem = `${ChangeField}:${"required" | "number" | "range" | "date" | "order" | "same" | "long" | "taken" | "gone"}`

export interface ChangeInput {
  kind: ChangeKind
  effectiveFrom: string
  effectiveTo: string | null
  positionId: string | null
  payCents: number | null
  allowanceCents: number | null
  /** `agent:<id>` — a colleague; `position:<id>` — an empty place. */
  actingFor: { type: "agent" | "position"; id: string } | null
  initiative: ChangeInitiative
  reason: string
  number: string
  issuedOn: string
}

/** What the form sent, or the first field it may not keep — in the order the form shows them. */
export function readChangeInput(raw: unknown, today: string, current: Pick<Terms, "pay">): { ok: true; input: ChangeInput } | { ok: false; problem: ChangeProblem } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const kind = CHANGE_KINDS.find((one) => one === r.kind)
  if (!kind) return { ok: false, problem: "kind:required" }
  const positionId = kind === "transfer" ? oneLine(r.positionId).slice(0, 191) : ""
  if (kind === "transfer" && !positionId) return { ok: false, problem: "positionId:required" }
  let actingFor: ChangeInput["actingFor"] = null
  if (kind === "acting") {
    const match = /^(agent|position):(.{1,191})$/.exec(oneLine(r.actingFor))
    if (!match) return { ok: false, problem: "actingFor:required" }
    actingFor = { type: match[1] as "agent" | "position", id: match[2] }
  }
  let payCents: number | null = null, allowanceCents: number | null = null
  if (kind === "acting") {
    const read = readPay(r.allowance)
    if (!read.ok) return { ok: false, problem: `allowance:${read.problem}` }
    // Without an addition is a decision, said by a zero, not an empty field.
    if (read.cents === null) return { ok: false, problem: "allowance:required" }
    allowanceCents = read.cents
  } else {
    const read = readPay(r.pay)
    if (!read.ok) return { ok: false, problem: `pay:${read.problem}` }
    if (!read.cents) return { ok: false, problem: "pay:required" }
    if (kind === "salary" && current.pay?.cents === read.cents) return { ok: false, problem: "pay:same" }
    payCents = read.cents
  }
  const effectiveFrom = r.effectiveFrom
  if (!effectiveFrom) return { ok: false, problem: "effectiveFrom:required" }
  if (!isDay(effectiveFrom)) return { ok: false, problem: "effectiveFrom:date" }
  if (Math.abs(span(today, effectiveFrom)) > CHANGE_MAX_DAYS) return { ok: false, problem: "effectiveFrom:range" }
  let effectiveTo: string | null = null
  if (kind === "acting") {
    if (!r.effectiveTo) return { ok: false, problem: "effectiveTo:required" }
    if (!isDay(r.effectiveTo)) return { ok: false, problem: "effectiveTo:date" }
    if (r.effectiveTo < effectiveFrom) return { ok: false, problem: "effectiveTo:order" }
    if (span(effectiveFrom, r.effectiveTo) > CHANGE_MAX_DAYS) return { ok: false, problem: "effectiveTo:range" }
    effectiveTo = r.effectiveTo
  }
  const initiative = CHANGE_INITIATIVES.find((one) => one === r.initiative)
  if (!initiative) return { ok: false, problem: "initiative:required" }
  const reason = oneLine(r.reason)
  if (reason.length > CHANGE_REASON_MAX) return { ok: false, problem: "reason:long" }
  // The company's own decision needs its ground in the order.
  if (initiative === "company" && !reason) return { ok: false, problem: "reason:required" }
  const number = oneLine(r.number)
  if (!number) return { ok: false, problem: "number:required" }
  if (number.length > CHANGE_NUMBER_MAX) return { ok: false, problem: "number:long" }
  if (!r.issuedOn) return { ok: false, problem: "issuedOn:required" }
  if (!isDay(r.issuedOn)) return { ok: false, problem: "issuedOn:date" }
  if (Math.abs(span(today, r.issuedOn)) > CHANGE_MAX_DAYS) return { ok: false, problem: "issuedOn:range" }
  return { ok: true, input: { kind, effectiveFrom, effectiveTo, positionId: positionId || null, payCents, allowanceCents, actingFor, initiative, reason, number, issuedOn: r.issuedOn } }
}

/** The number after the last one of the year: «11-D» → «12-D». */
export function nextChangeNumber(last: string | null): string {
  const digits = last?.match(/\d+/)
  return last && digits ? last.replace(digits[0], String(Number(digits[0]) + 1).padStart(digits[0].length, "0")) : `1-${CHANGE_NUMBER_SUFFIX}`
}

// ── Where a change stands, and what is in force on a day ─────────────────────────────────────────────────────

/**
 *   unsigned   — not signed yet, its day is ahead;
 *   late       — its day is over and it is still not signed: the card stays as it was;
 *   scheduled  — signed, waits for its day;
 *   active     — in force;
 *   ended      — standing in is over;
 *   cancelled.
 */
export type ChangeState = "unsigned" | "late" | "scheduled" | "active" | "ended" | "cancelled"
export interface ChangeFacts { kind: StoredChangeKind; effectiveFrom: string; effectiveTo: string | null; signed: boolean; cancelled: boolean }
export function changeState(change: ChangeFacts, today: string): ChangeState {
  if (change.cancelled) return "cancelled"
  if (change.kind !== "start" && !change.signed) return change.effectiveFrom < today ? "late" : "unsigned"
  if (change.effectiveFrom > today) return "scheduled"
  return change.effectiveTo && change.effectiveTo < today ? "ended" : "active"
}
export const stillOpen = (state: ChangeState) => state === "unsigned" || state === "late" || state === "scheduled"

export interface TermsRow extends ChangeFacts { id: string; createdAt: string; details: Pick<ChangeDetails, "after" | "allowance" | "actingFor"> }
/** Oldest first by the day it counts from; two on one day — in the order they were written. */
const inOrder = <R extends Pick<TermsRow, "effectiveFrom" | "createdAt">>(rows: readonly R[]) => [...rows].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt))

/** The salary on a day and the additions running on it — what the month's calculation of step 3 will read. */
export function payOn(rows: readonly TermsRow[], day: string): { pay: Pay | null; since: string | null; additions: Array<{ id: string; pay: Pay; until: string; actingFor: ChangeDetails["actingFor"] }> } {
  let pay: Pay | null = null, since: string | null = null
  const additions: Array<{ id: string; pay: Pay; until: string; actingFor: ChangeDetails["actingFor"] }> = []
  for (const row of inOrder(rows)) {
    if (row.cancelled || row.effectiveFrom > day || (row.kind !== "start" && !row.signed)) continue
    if (row.kind === "acting") {
      if (row.effectiveTo && row.effectiveTo >= day && row.details.allowance) additions.push({ id: row.id, pay: row.details.allowance, until: row.effectiveTo, actingFor: row.details.actingFor })
    } else if (row.details.after.pay) { pay = row.details.after.pay; since = row.effectiveFrom }
  }
  return { pay, since, additions }
}

/** A kept row's sealed part, whatever wrote it: a row that does not read as one is refused by the store. */
export function readChangeDetails(value: unknown): ChangeDetails | null {
  const r = value && typeof value === "object" ? (value as Partial<ChangeDetails>) : null
  return r && typeof r.employee === "string" && r.before && r.after && r.company && r.contract ? (r as ChangeDetails) : null
}

// ── The papers ───────────────────────────────────────────────────────────────────────────────────────────────

const dotted = (value: string | null | undefined) => (value ? `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : "______")
const or = (value: string | null | undefined) => value?.trim() || "______"
const money = (pay: Pay | null) => (pay ? `${payText(pay.cents)} ${pay.currency}` : "______")
const unitOf = (terms: Pick<Terms, "department" | "team">) => [terms.department, terms.team].filter(Boolean).join(", ")
const directorOf = (company: ChangeDetails["company"]) => [company.directorTitle || "Direktor", company.director].filter(Boolean).join(" ")

export interface ChangePaperFacts { kind: ChangeKind; effectiveFrom: string; effectiveTo: string | null; initiative: ChangeInitiative; number: string; issuedOn: string; details: ChangeDetails }

const SUBJECTS: Record<ChangeKind, string> = {
  transfer: "Başqa vəzifəyə keçirilmə haqqında",
  salary: "Əmək haqqının dəyişdirilməsi haqqında",
  acting: "Müvəqqəti əvəzetmə haqqında",
}
const ACTIONS: Record<ChangeKind, string> = {
  transfer: "əməkdaş başqa vəzifəyə keçirilsin:",
  salary: "əməkdaşın aylıq əmək haqqı dəyişdirilsin:",
  acting: "əməkdaş işdə olmayan əməkdaşı və ya boş vəzifəni müvəqqəti əvəz etsin:",
}

/** The order, in the shape of the module's other orders (leave-order-pdf.ts draws it). */
export function changeOrderText(change: ChangePaperFacts): PersonnelPaperText {
  const { details: d, kind } = change, contract = d.contract.number || d.contract.signedOn ? [d.contract.number ? `№ ${d.contract.number}` : null, d.contract.signedOn ? dotted(d.contract.signedOn) : null].filter(Boolean).join(", ") : "______"
  const ground = change.initiative === "company" ? "Əməyin təşkilindəki dəyişikliklə əlaqədar və əmək müqaviləsinə əlavə razılaşma əsasında" : "Tərəflərin razılığı və əmək müqaviləsinə əlavə razılaşma əsasında"
  const rows: Array<[string, string]> = [["Əməkdaş", or(d.employee)]]
  if (kind === "transfer") {
    rows.push(["Əvvəlki vəzifə", [or(d.before.position), unitOf(d.before)].filter(Boolean).join(", ")], ["Yeni vəzifə", [or(d.after.position), unitOf(d.after)].filter(Boolean).join(", ")])
  } else rows.push(["Vəzifə", [or(d.before.position), unitOf(d.before)].filter(Boolean).join(", ")])
  if (kind === "acting") {
    rows.push(["Kimi əvəz edir", [d.actingFor?.name, d.actingFor?.position].filter(Boolean).join(", ") || "______"], ["Müddət", `${dotted(change.effectiveFrom)} – ${dotted(change.effectiveTo)}`],
      ["Aylıq əlavə", d.allowance ? (d.allowance.cents ? money(d.allowance) : "Əlavə ödənişsiz") : "______"])
  } else {
    rows.push(["Aylıq əmək haqqı", d.before.pay ? `${money(d.before.pay)} əvəzinə ${money(d.after.pay)}` : money(d.after.pay)], ["Hansı tarixdən", dotted(change.effectiveFrom)])
  }
  rows.push(["Əmək müqaviləsi", contract])
  if (d.reason) rows.push(["Səbəb", d.reason])
  return {
    company: or(d.company.company), title: `ƏMR № ${or(change.number)}`, date: dotted(change.issuedOn), subject: SUBJECTS[kind], basis: `${ground} ${ACTIONS[kind]}`, rows,
    payment: kind === "acting" ? (d.allowance?.cents ? "Mühasibat aylıq əlavəni göstərilən müddət üçün hesablasın." : "") : "Mühasibat əmək haqqını göstərilən tarixdən yeni məbləğlə hesablasın.",
    director: directorOf(d.company), acquainted: `${or(d.employee)}, əmrlə tanış oldum`,
  }
}

/** The agreement: paragraphs with their numbers, and the two sides that sign it. */
export interface AgreementText { title: string; date: string; paragraphs: string[]; company: string; employee: string }
export function changeAgreementText(change: ChangePaperFacts): AgreementText {
  const { details: d, kind } = change, from = dotted(change.effectiveFrom)
  const contract = [d.contract.signedOn ? `${dotted(d.contract.signedOn)} tarixli` : null, d.contract.number ? `№ ${d.contract.number}` : null].filter(Boolean).join(" ")
  const points: string[] = []
  if (kind === "transfer") {
    points.push(`${from} tarixindən İşçi «${or(d.before.position)}» vəzifəsindən «${or(d.after.position)}» vəzifəsinə keçirilir${unitOf(d.after) ? ` (${unitOf(d.after)})` : ""}.`)
    points.push(`Yeni vəzifə üzrə aylıq əmək haqqı ${money(d.after.pay)} təşkil edir. Məbləğ vergi və icbari ödənişlər tutulmadan əvvəl göstərilib.`)
    if (d.instruction) points.push("İşçi yeni vəzifənin vəzifə təlimatı ilə tanış edilib. Təlimat bu razılaşmaya əlavə olunur.")
  } else if (kind === "salary") {
    points.push(`${from} tarixindən İşçinin aylıq əmək haqqı ${d.before.pay ? `${money(d.before.pay)} əvəzinə ` : ""}${money(d.after.pay)} təşkil edir. Məbləğ vergi və icbari ödənişlər tutulmadan əvvəl göstərilib.`)
  } else {
    const whom = [d.actingFor?.name, d.actingFor?.position ? `«${d.actingFor.position}» vəzifəsi` : null].filter(Boolean).join(", ")
    points.push(`${from} tarixindən ${dotted(change.effectiveTo)} tarixinədək İşçi öz işi ilə yanaşı müvəqqəti olaraq əvəz edir: ${whom || "______"}.`)
    points.push(d.allowance?.cents ? `Bu müddətdə İşçiyə əsas əmək haqqına əlavə olaraq ayda ${money(d.allowance)} ödənilir. Məbləğ vergi və icbari ödənişlər tutulmadan əvvəl göstərilib.` : "Tərəflər razılaşıb ki, bu müddətdə əlavə ödəniş edilmir.")
    points.push("Müddət bitdikdən sonra İşçinin əvvəlki iş şərtləri dəyişmədən davam edir.")
  }
  points.push("Əmək müqaviləsinin qalan şərtləri dəyişməz qalır.")
  points.push(`Bu razılaşma əmək müqaviləsinin ayrılmaz hissəsidir. Hər iki tərəf imzaladıqdan sonra ${from} tarixindən tətbiq olunur.`)
  return {
    title: "ƏMƏK MÜQAVİLƏSİNƏ ƏLAVƏ RAZILAŞMA", date: dotted(change.issuedOn),
    paragraphs: [
      `${or(d.company.company)} (bundan sonra «İşəgötürən»), ${directorOf(d.company)} şəxsində, və ${or(d.employee)} (bundan sonra «İşçi») ${contract ? `${contract} əmək müqaviləsinə` : "əmək müqaviləsinə"} aşağıdakı dəyişiklik barədə razılığa gəldilər:`,
      ...points.map((point, index) => `${index + 1}. ${point}`),
    ],
    company: `İşəgötürən: ${directorOf(d.company)}`, employee: `İşçi: ${or(d.employee)}`,
  }
}

const TITLES: Record<"az" | "ru" | "en", Record<ChangeKind, string>> = {
  az: { transfer: "Vəzifə dəyişikliyi, əmr №", salary: "Əmək haqqının dəyişməsi, əmr №", acting: "Müvəqqəti əvəzetmə, əmr №" },
  ru: { transfer: "Перевод на другую должность, приказ №", salary: "Изменение оклада, приказ №", acting: "Временное замещение, приказ №" },
  en: { transfer: "Change of position, order No.", salary: "Change of salary, order No.", acting: "Temporary replacement, order No." },
}
/** The document's name in «İmzalar» and in the lists, in the company's language, like the other orders'. It names no sum. */
export const changeDocumentTitle = (kind: ChangeKind, number: string, locale: string) => `${(TITLES[locale as "az"] ?? TITLES.az)[kind]} ${number}`.slice(0, 200)
