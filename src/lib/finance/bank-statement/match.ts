/**
 * What a movement on the account most likely is. A suggestion, never a decision: the person confirms it (owner: a
 * person checks first; whether sure matches go by themselves is decided later, on what the checks show).
 *
 * Money in is looked for among open invoices and the invoice payments already recorded; money out among open bills,
 * the bill payments already recorded and the payment orders approved or carried out. Only the same currency.
 *
 *  - the document's number in the bank's text          +50
 *  - the same VÖEN, or else the same account (IBAN)     +40
 *  - exactly the sum still owed / the sum paid          +30   (a payment or an order must be exactly the sum)
 *  - the other side's name in the bank's words          +20
 *  - a payment recorded the same day                    +10   (a recorded payment more than a week away is not it)
 *
 * «Sure» is 70 and more, 30 ahead of the next: a number or a VÖEN together with the sum.
 */
export type CandidateKind = "invoice" | "invoicePayment" | "bill" | "billPayment" | "order" | "executedOrder"

export interface Candidate {
  kind: CandidateKind
  id: string
  number: string | null
  party: string | null
  partyTaxId: string | null
  partyAccount: string | null
  /** For an invoice or a bill: what is still owed; otherwise the sum paid. */
  amount: number
  currency: string
  /** YYYY-MM-DD: when a payment was recorded, an order carried out. */
  day: string | null
  /** When an invoice or a bill is due; null — no day was set. */
  due?: string | null
  /** An approved order that pays a supplier's bill: the bill, and its number the bank may name instead. */
  billId?: string | null
  billNumber?: string | null
}

export interface MatchLine {
  direction: "in" | "out"
  amount: number
  currency: string
  bookedAt: string
  counterpartyName: string | null
  counterpartyTaxId: string | null
  counterpartyAccount: string | null
  purpose: string | null
}

export type Reason = "number" | "taxId" | "account" | "amount" | "name" | "day"
export interface Suggestion { kind: CandidateKind; id: string; score: number; reasons: Reason[] }

export const DAY_WINDOW = 7
const SURE = 70
const AHEAD = 30

const fold = (text: string) => text
  .toLocaleLowerCase("tr")
  .replace(/[əä]/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u")
  .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ё/g, "е")
  .normalize("NFD").replace(/\p{M}/gu, "")

/** The legal forms say nothing of who it is: «Nümunə MMC» and «MMC Nümunə» are one company. */
const LEGAL = new Set(["mmc", "asc", "qsc", "ass", "llc", "ltd", "ooo", "ооо", "оао", "зао", "ао", "ип", "fh", "inc", "gmbh", "sc", "cjsc", "ojsc", "company", "sirketi", "cemiyyeti", "mehdud", "mesuliyyetli", "sehmdar", "qapali", "aciq"])
export const partyWords = (text: string): string[] => fold(text).split(/[^\p{L}\d]+/u).filter((word) => word.length >= 3 && !LEGAL.has(word))

/** A document's number in the bank's text: whole, and a short number only after a word that names a document. */
export function mentionsNumber(text: string, number: string): boolean {
  const target = number.trim().toUpperCase()
  if (!target) return false
  const haystack = text.toUpperCase()
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  if (target.length >= 4 || /[A-Z]/.test(target)) {
    return new RegExp(`(?<![\\p{L}\\d])${escaped}(?![\\p{L}\\d])`, "u").test(haystack)
  }
  // The word may go on with its ending: «счету», «hesabı», «faktura».
  return new RegExp(`(?:№|#|(?<!\\p{L})NO?|(?<!\\p{L})(?:HESAB|FAKTUR|QAIM|СЧ[ЕЁ]Т|INVOICE|INV|BILL)\\p{L}*)[^\\p{L}\\d]{0,4}${escaped}(?!\\d)`, "u").test(haystack)
}

const cents = (value: number) => Math.round(value * 100)
const sameSum = (a: number, b: number) => cents(a) === cents(b)
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000
const compact = (text: string | null) => (text ?? "").replace(/[\s-]/g, "").toUpperCase()

const KINDS_IN: CandidateKind[] = ["invoice", "invoicePayment"]
const PAID: CandidateKind[] = ["invoicePayment", "billPayment", "order", "executedOrder"]
/** Money already written down: the line only confirms it. */
export const RECORDED: readonly CandidateKind[] = ["invoicePayment", "billPayment", "executedOrder"]

export function scoreCandidate(line: MatchLine, candidate: Candidate): Suggestion | null {
  if (candidate.currency !== line.currency) return null
  if ((line.direction === "in") !== KINDS_IN.includes(candidate.kind)) return null
  const paidAlready = PAID.includes(candidate.kind)
  if (paidAlready && !sameSum(line.amount, candidate.amount)) return null
  // More than is owed is not this document's payment.
  if (!paidAlready && cents(line.amount) > cents(candidate.amount) + 1) return null
  if (candidate.day && candidate.kind !== "order" && daysApart(line.bookedAt, candidate.day) > DAY_WINDOW) return null

  const reasons: Reason[] = []
  let score = 0
  const text = `${line.purpose ?? ""} ${line.counterpartyName ?? ""}`
  if ((candidate.number && mentionsNumber(text, candidate.number)) || (candidate.billNumber && mentionsNumber(text, candidate.billNumber))) { score += 50; reasons.push("number") }
  if (line.counterpartyTaxId && candidate.partyTaxId && line.counterpartyTaxId === candidate.partyTaxId.replace(/\D/g, "")) { score += 40; reasons.push("taxId") }
  else if (line.counterpartyAccount && candidate.partyAccount && compact(line.counterpartyAccount) === compact(candidate.partyAccount)) { score += 40; reasons.push("account") }
  if (sameSum(line.amount, candidate.amount)) { score += 30; reasons.push("amount") }
  const party = candidate.party ? partyWords(candidate.party) : []
  if (party.length > 0) {
    const said = new Set(partyWords(text))
    if (party.every((word) => said.has(word))) { score += 20; reasons.push("name") }
  }
  if (candidate.day && line.bookedAt === candidate.day) { score += 10; reasons.push("day") }
  // A sum alone matches too many documents to be offered.
  if (reasons.length === 0 || (reasons.length === 1 && reasons[0] === "amount" && !paidAlready)) return null
  return { kind: candidate.kind, id: candidate.id, score, reasons }
}

/**
 * A bill an approved order pays is that order's: the line carries the order out, and the order pays the bill. Until
 * 2026-12-15 the bill was offered beside it — and won when the bank named the bill and its VÖEN — so the line paid the
 * bill directly and the approved order stayed approved, ready to pay it a second time.
 */
export function withoutBillsOfOrders<T extends Candidate>(candidates: readonly T[]): T[] {
  const paidByOrder = new Set(candidates.flatMap((candidate) => (candidate.kind === "order" && candidate.billId ? [candidate.billId] : [])))
  return candidates.filter((candidate) => !(candidate.kind === "bill" && paidByOrder.has(candidate.id)))
}

/** The three likeliest, best first; a recorded payment before a document of the same score. */
export function suggestionsFor(line: MatchLine, candidates: readonly Candidate[]): Suggestion[] {
  return withoutBillsOfOrders(candidates)
    .map((candidate) => scoreCandidate(line, candidate))
    .filter((found): found is Suggestion => found !== null)
    .sort((a, b) => b.score - a.score || Number(PAID.includes(b.kind)) - Number(PAID.includes(a.kind)))
    .slice(0, 3)
}

export const isSure = (found: readonly Suggestion[]) => found.length > 0 && found[0].score >= SURE && (found.length === 1 || found[0].score - found[1].score >= AHEAD)
