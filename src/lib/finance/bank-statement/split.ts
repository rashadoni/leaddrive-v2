/**
 * One transfer for several invoices or bills (owner 2026-12-28, docs/mockups/bank-many — «Давай, строй»): how its money is
 * divided, and what the CRM proposes. The screen and the server divide with the same function, so what a person sees is
 * what is written. A proposal, never a decision. No database and no React.
 */
import { DAY_WINDOW, mentionsNumber, partyWords, RECORDED, type Candidate, type CandidateKind, type MatchLine } from "./match"

/** What a transfer can be divided between: open invoices and bills, and payments already written down by hand. */
export const PART_KINDS = ["invoice", "invoicePayment", "bill", "billPayment"] as const satisfies readonly CandidateKind[]
export type PartKind = (typeof PART_KINDS)[number]
/** What the rest is called when the documents are paid and money is left. */
export const REST_WORDS = ["advance", "income", "surplus", "expense"] as const
export type RestWord = (typeof REST_WORDS)[number]
/** An advance waits for the next invoice; a surplus is to be given back. */
export const restWords = (direction: "in" | "out"): readonly RestWord[] => (direction === "in" ? ["advance", "income", "surplus"] : ["advance", "expense", "surplus"])

export type SplitDoc = Pick<Candidate, "id" | "number" | "party" | "amount" | "currency" | "day"> & Partial<Pick<Candidate, "partyTaxId" | "partyAccount">> & { kind: CandidateKind; /** The day it is due; null — none. */ due?: string | null }
export const docKey = (doc: { kind: string; id: string }) => `${doc.kind}:${doc.id}`

export interface Share { key: string; amount: number; /** What stays owed on it. */ left: number }
const cents = (value: number) => Math.round(value * 100)

/** A payment written down already is taken whole and first; then whichever is due the earliest. */
export function inOrder<T extends SplitDoc>(docs: readonly T[]): T[] {
  const rank = (doc: SplitDoc) => (RECORDED.includes(doc.kind) ? 0 : 1)
  return [...docs].sort((a, b) => rank(a) - rank(b) || (a.due ?? a.day ?? "9999").localeCompare(b.due ?? b.day ?? "9999") || (a.number ?? "").localeCompare(b.number ?? "") || a.id.localeCompare(b.id))
}

/** The money over the documents, one after another; the last of them may get only a part, and one past the money — nothing. */
export function divide(amount: number, docs: readonly SplitDoc[]): { shares: Share[]; rest: number } {
  let left = cents(amount)
  const shares = inOrder(docs).map((doc): Share => {
    const owed = cents(doc.amount)
    const paid = Math.min(left, owed)
    left -= paid
    return { key: docKey(doc), amount: paid / 100, left: (owed - paid) / 100 }
  })
  return { shares, rest: left / 100 }
}

/**
 * - `numbers` — the bank names each of them;
 * - `exact` — the other side is known, and these of its documents make the very sum;
 * - `oldest` — the other side is known and no set makes the sum: from the oldest debt on;
 * - `over` — everything that is open is paid, and money is left.
 */
export type SplitWhy = "numbers" | "exact" | "oldest" | "over"
export interface SplitGuess { on: string[]; why: SplitWhy }

/** The bank says it is this company's: its VÖEN, its account, or every word of its name. */
export function isOwn(line: MatchLine, doc: SplitDoc): boolean {
  if (line.counterpartyTaxId && doc.partyTaxId) return line.counterpartyTaxId === doc.partyTaxId.replace(/\D/g, "")
  const bare = (text: string) => text.replace(/[\s-]/g, "").toUpperCase()
  if (line.counterpartyAccount && doc.partyAccount && bare(line.counterpartyAccount) === bare(doc.partyAccount)) return true
  const party = doc.party ? partyWords(doc.party) : []
  if (party.length === 0) return false
  const said = new Set(partyWords(`${line.purpose ?? ""} ${line.counterpartyName ?? ""}`))
  return party.every((word) => said.has(word))
}

/** Can it stand in this line at all: its side, its currency, and — for a payment written by hand — the days around it. */
export function fits(line: MatchLine, doc: SplitDoc): boolean {
  if (doc.currency !== line.currency || cents(doc.amount) <= 0 || !(PART_KINDS as readonly string[]).includes(doc.kind)) return false
  if ((line.direction === "in") !== (doc.kind === "invoice" || doc.kind === "invoicePayment")) return false
  return !RECORDED.includes(doc.kind) || (!!doc.day && Math.abs(Date.parse(line.bookedAt) - Date.parse(doc.day)) <= DAY_WINDOW * 86_400_000)
}

const LOOKED_AT = 24
const STEPS = 200_000

/** Two or more of them that make the very sum, the oldest preferred; null — none, or too many to look through. */
function exactSet<T extends SplitDoc>(sum: number, docs: readonly T[]): T[] | null {
  const list = docs.slice(0, LOOKED_AT)
  // What the documents after each one add up to: a branch that cannot reach the sum any more is left at once.
  const after = list.map((_, index) => list.slice(index).reduce((total, doc) => total + cents(doc.amount), 0))
  let steps = 0
  const walk = (index: number, left: number, taken: T[]): T[] | null => {
    if (left === 0) return taken.length >= 2 ? taken : null
    if (index >= list.length || after[index] < left || ++steps > STEPS) return null
    const doc = list[index]
    const with_ = cents(doc.amount) <= left ? walk(index + 1, left - cents(doc.amount), [...taken, doc]) : null
    return with_ ?? walk(index + 1, left, taken)
  }
  return walk(0, sum, [])
}

/** What the CRM would divide the transfer between; null — it does not look like one for several documents. */
export function suggestSplit(line: MatchLine, docs: readonly SplitDoc[]): SplitGuess | null {
  const sum = cents(line.amount)
  const text = `${line.purpose ?? ""} ${line.counterpartyName ?? ""}`
  const possible = inOrder(docs.filter((doc) => fits(line, doc)))
  const named = possible.filter((doc) => doc.number && mentionsNumber(text, doc.number))
  const keys = (list: readonly SplitDoc[]) => list.map(docKey)
  if (named.length >= 2 && named.reduce((total, doc) => total + cents(doc.amount), 0) >= sum - 1) return { on: covering(sum, named), why: "numbers" }
  const own = possible.filter((doc) => named.includes(doc) || isOwn(line, doc))
  const exact = exactSet(sum, own)
  if (exact) return { on: keys(exact), why: "exact" }
  if (named.length >= 2) return { on: keys(named), why: "numbers" }
  // A payment written by hand is this money only when the sums meet: it is not taken «from the oldest on».
  const open = own.filter((doc) => !RECORDED.includes(doc.kind))
  if (open.length === 0) return null
  const all = open.reduce((total, doc) => total + cents(doc.amount), 0)
  if (all < sum) return { on: keys(open), why: "over" }
  const on = covering(sum, open)
  return on.length >= 2 ? { on, why: "oldest" } : null
}

/** The first of them, in their order, that the money reaches. */
function covering(sum: number, docs: readonly SplitDoc[]): string[] {
  let left = sum
  return inOrder(docs).filter((doc) => { const reached = left > 0; left -= cents(doc.amount); return reached }).map(docKey)
}
