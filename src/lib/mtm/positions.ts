/**
 * Personnel → «Vəzifələr»: the company's positions, how many places each has and who holds them, the salary of a
 * place, and the job description («vəzifə təlimatı») people sign (owner 2026-12-23, step 1 of
 * docs/module-plans/hr-pay-and-orders.md, mock docs/mockups/personnel-pay — «Давай, шаг 1»; the store is
 * positions-store.ts).
 *
 * A card keeps its position as a word, as it always did: who holds a position is read by that word and the unit the
 * person sits in (`positionOf`). So a card written by any path — the form, an import from Excel, a new employee — finds
 * its position by itself, and a card whose word is not in the list is offered to be added.
 *
 * Money is whole qəpik (`cents`) with its currency. The paper is in Azerbaijani, like the module's orders; the sample
 * words are a sample — no lawyer has read them, and the screen says so.
 *
 * Pure — the screen and the server read the same rules.
 */
import { typedNumber } from "@/lib/clm/contract-documents"
import { ATTENDANCE_EMPLOYEE_POSITION_MAX } from "@/lib/mtm/attendance-employee-contract"

export const POSITION_NAME_MAX = ATTENDANCE_EMPLOYEE_POSITION_MAX
export const POSITION_HEADCOUNT_MAX = 999
export const POSITIONS_MAX = 500
/** 1 000 000,00 a month: past it, it is a typo. */
export const PAY_MAX_CENTS = 100_000_000

export interface Pay { cents: number; currency: string }

/** A sum as a person types it — «1 400», «1.400,50», «900,5» — in whole qəpik; empty — none; not a sum — a problem. */
export function readPay(value: unknown): { ok: true; cents: number | null } | { ok: false; problem: "number" | "range" } {
  if (value === null || value === undefined) return { ok: true, cents: null }
  // «1,200» is twelve hundred to one reader and one manat twenty to another: a salary is never guessed.
  if (typeof value === "string" && /^[^.,]*[.,]\s*\d{3,}\s*$/.test(value)) return { ok: false, problem: "number" }
  const typed = typeof value === "number" ? value : typeof value === "string" ? typedNumber(value) : Number.NaN
  if (typed === null) return { ok: true, cents: null }
  if (!Number.isFinite(typed) || typed < 0) return { ok: false, problem: "number" }
  const cents = Math.round(typed * 100)
  return cents > PAY_MAX_CENTS ? { ok: false, problem: "range" } : { ok: true, cents }
}

/** `1 400,00` as AZ and RU documents write sums; whole sums keep their qəpik too, so a column lines up. */
export function payText(cents: number, locale = "az"): string {
  const [whole, rest] = (cents / 100).toFixed(2).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, locale === "en" ? "," : " ")
  return `${grouped}${locale === "en" ? "." : ","}${rest}`
}
/** The same for a field a person edits: «1400» or «1400,50». */
export const payField = (cents: number | null) => (cents === null ? "" : cents % 100 ? (cents / 100).toFixed(2).replace(".", ",") : String(cents / 100))

const oneLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
/** Position names compare by letters: case, spaces and the dotted İ aside. */
export const foldPosition = (name: string | null | undefined) => oneLine(name ?? "").toLocaleLowerCase("az")

export interface PositionUnit { departmentId: string | null; teamId: string | null }
export interface PositionPlace extends PositionUnit { id: string; name: string }
export interface PositionCard extends PositionUnit { position: string | null }

/** The card's position in the list: the same word, in the closest unit — its section, its department, then anywhere. */
export function positionOf<P extends PositionPlace>(card: PositionCard, positions: readonly P[]): P | null {
  const word = foldPosition(card.position)
  if (!word) return null
  let best: P | null = null, rank = 0
  for (const place of positions) {
    if (foldPosition(place.name) !== word) continue
    const fits = place.teamId ? (place.teamId === card.teamId ? 3 : 0) : place.departmentId ? (place.departmentId === card.departmentId ? 2 : 0) : 1
    if (fits > rank) { best = place; rank = fits }
  }
  return best
}

/** The same name in the same unit is one position. */
export const samePlace = (a: Omit<PositionPlace, "id">, b: Omit<PositionPlace, "id">) =>
  foldPosition(a.name) === foldPosition(b.name) && (a.departmentId ?? null) === (b.departmentId ?? null) && (a.teamId ?? null) === (b.teamId ?? null)

export interface UnlistedPosition extends PositionUnit { name: string; people: number }
/** Positions written in the cards that the list does not have: one line per word and unit, the most people first. */
export function unlistedPositions(cards: readonly PositionCard[], positions: readonly PositionPlace[]): UnlistedPosition[] {
  const found = new Map<string, UnlistedPosition>()
  for (const card of cards) {
    const name = oneLine(card.position ?? "")
    if (!name || positionOf(card, positions)) continue
    const key = [foldPosition(name), card.departmentId ?? "", card.teamId ?? ""].join("\u0000")
    const kept = found.get(key)
    if (kept) kept.people += 1
    else found.set(key, { name: name.slice(0, POSITION_NAME_MAX), departmentId: card.departmentId ?? null, teamId: card.teamId ?? null, people: 1 })
  }
  return [...found.values()].sort((a, b) => b.people - a.people || a.name.localeCompare(b.name, "az"))
}

/** Why a field of the position was refused, said at the field. */
export type PositionProblem = "name:required" | "name:long" | "name:taken" | "headcount:range" | "pay:number" | "pay:range"

export interface PositionFields { name: string; headcount: number; payCents: number | null }
export function readPositionFields(raw: unknown): { ok: true; fields: PositionFields; paySent: boolean } | { ok: false; problem: PositionProblem } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const name = typeof r.name === "string" ? oneLine(r.name) : ""
  if (!name) return { ok: false, problem: "name:required" }
  if (name.length > POSITION_NAME_MAX) return { ok: false, problem: "name:long" }
  const headcount = typeof r.headcount === "string" ? Number(r.headcount.trim() || Number.NaN) : typeof r.headcount === "number" ? r.headcount : Number.NaN
  if (!Number.isInteger(headcount) || headcount < 0 || headcount > POSITION_HEADCOUNT_MAX) return { ok: false, problem: "headcount:range" }
  const pay = readPay(r.pay)
  if (!pay.ok) return { ok: false, problem: `pay:${pay.problem}` }
  return { ok: true, fields: { name, headcount, payCents: pay.cents }, paySent: "pay" in r }
}

// ── The job description ──────────────────────────────────────────────────────────────────────────────────────

export const INSTRUCTION_SECTIONS = ["duties", "rights", "responsibility", "requirements"] as const
export type InstructionSection = (typeof INSTRUCTION_SECTIONS)[number]
export type InstructionBody = Record<InstructionSection, string>
export const INSTRUCTION_SECTION_MAX = 6000
export const emptyInstruction = (): InstructionBody => ({ duties: "", rights: "", responsibility: "", requirements: "" })

/** A section is a list, one point a line; empty lines and the marks people type before a point go. */
export const instructionPoints = (text: string) => text.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-–—•*·]|\d{1,2}[.)])\s*/, "").replace(/\s+/g, " ").trim()).filter(Boolean)

export type InstructionProblem = `${InstructionSection}:${"required" | "long"}`
export function readInstructionBody(raw: unknown): { ok: true; body: InstructionBody } | { ok: false; problem: InstructionProblem } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const body = emptyInstruction()
  for (const section of INSTRUCTION_SECTIONS) {
    const text = typeof r[section] === "string" ? (r[section] as string) : ""
    if (text.length > INSTRUCTION_SECTION_MAX) return { ok: false, problem: `${section}:long` }
    body[section] = instructionPoints(text).join("\n")
  }
  // A job description says what the person does; the other sections may be left out.
  return body.duties ? { ok: true, body } : { ok: false, problem: "duties:required" }
}
export const sameInstruction = (a: InstructionBody, b: InstructionBody) => INSTRUCTION_SECTIONS.every((section) => a[section] === b[section])
/** A kept body, whatever an older version wrote. */
export function keptInstruction(value: unknown): InstructionBody {
  const r = value && typeof value === "object" ? (value as Record<string, unknown>) : {}
  const body = emptyInstruction()
  for (const section of INSTRUCTION_SECTIONS) if (typeof r[section] === "string") body[section] = r[section] as string
  return body
}

/** Words to start from, the same for any position: HR writes the position's own work first. */
export const SAMPLE_INSTRUCTION: InstructionBody = {
  duties: [
    "Gündəlik işini planlaşdırır və rəhbərinin tapşırıqlarını vaxtında yerinə yetirir",
    "Görülən iş barədə rəhbərinə hesabat verir",
    "Şirkətin daxili qaydalarına, əməyin mühafizəsi və yanğın təhlükəsizliyi tələblərinə əməl edir",
    "Ona verilən avadanlığı və sənədləri qoruyur",
  ].join("\n"),
  rights: [
    "İşi üçün lazım olan məlumatı və sənədləri almaq",
    "İşin yaxşılaşdırılması üçün təklif vermək",
    "Təhlükəsiz iş şəraiti tələb etmək",
  ].join("\n"),
  responsibility: [
    "Vəzifələrini yerinə yetirməməyə və ya keyfiyyətsiz yerinə yetirməyə görə",
    "Şirkətin kommersiya sirrini və müştərilərin məlumatlarını yaymağa görə",
    "Ona etibar edilmiş əmlaka vurulan zərərə görə",
  ].join("\n"),
  requirements: "",
}

/** What the paper says: headings and points, drawn by position-paper-pdf.ts. */
export interface InstructionPaper {
  company: string
  title: string
  subject: string
  version: string
  intro: string
  sections: Array<{ heading: string; points: string[] }>
  approved: string
  acquainted: string
}
const HEADINGS: Record<InstructionSection, string> = { duties: "Vəzifələr", rights: "Hüquqlar", responsibility: "Məsuliyyət", requirements: "Vəzifəyə qoyulan tələblər" }
/** The order a reader expects: what is asked of the person, what they do, what they may, what they answer for. */
const PAPER_ORDER: readonly InstructionSection[] = ["requirements", "duties", "rights", "responsibility"]

export function instructionPaper(input: { company: string; director: string | null; directorTitle: string | null; position: string; unit: string | null; version: number; day: string; body: InstructionBody; employee: string | null }): InstructionPaper {
  const dotted = `${input.day.slice(8)}.${input.day.slice(5, 7)}.${input.day.slice(0, 4)}`
  return {
    company: input.company.trim() || "______",
    title: "VƏZİFƏ TƏLİMATI",
    subject: input.position,
    version: `Redaksiya ${input.version}, ${dotted}`,
    intro: `Bu təlimat «${input.position}» vəzifəsinin funksiyalarını, hüquqlarını və məsuliyyətini müəyyən edir.${input.unit ? ` Struktur bölməsi: ${input.unit}.` : ""}`,
    sections: PAPER_ORDER.map((section) => ({ heading: HEADINGS[section], points: instructionPoints(input.body[section]) })).filter((section) => section.points.length),
    approved: ["Təsdiq edirəm:", input.directorTitle || "Direktor", input.director].filter(Boolean).join(" "),
    acquainted: input.employee?.trim() ? `${input.employee.trim()}, təlimatla tanış oldum` : "Əməkdaş, təlimatla tanış oldum",
  }
}

// ── «Ştat cədvəli» ───────────────────────────────────────────────────────────────────────────────────────────

export interface StaffingLine { unit: string; name: string; headcount: number; occupied: number; pay: Pay | null }
export interface StaffingTotals { headcount: number; occupied: number; vacant: number; fund: Array<{ currency: string; cents: number }>; unpaid: number }
/** The month's pay of all places by currency — nothing is added across currencies; places without a salary are counted. */
export function staffingTotals(lines: readonly StaffingLine[]): StaffingTotals {
  const fund = new Map<string, number>()
  let headcount = 0, occupied = 0, vacant = 0, unpaid = 0
  for (const line of lines) {
    headcount += line.headcount; occupied += line.occupied; vacant += Math.max(0, line.headcount - line.occupied)
    if (line.pay) fund.set(line.pay.currency, (fund.get(line.pay.currency) ?? 0) + line.pay.cents * line.headcount)
    else unpaid += 1
  }
  return { headcount, occupied, vacant, fund: [...fund].map(([currency, cents]) => ({ currency, cents })), unpaid }
}
