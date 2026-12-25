/**
 * What a line of the bank's statement is offered as (ERP card 034a; rules D-37b, D-37v): whose money it is, which operation, and which
 * invoices it pays. Only an offer: a person confirms it, and «Вид оплаты» is never filled in here (rule D-27). No database
 * and no React; the reading of the file is «Finance»'s own (lib/finance/bank-statement).
 */
import { SCALE, toUnits } from "@/lib/erp/document-math"
import type { MoneyKind, MoneyOperation } from "@/lib/erp/money-documents"
import { linesFor, type OpenSum, type PayForLine } from "@/lib/erp/payments"
import { mentionsNumber, partyWords } from "@/lib/finance/bank-statement/match"
import { compactAccount, foldText } from "@/lib/finance/bank-statement/model"

export interface BankLine {
  id: string; bankAccountId: string; /** YYYY-MM-DD, the day the bank wrote it. */ day: string; direction: "in" | "out"; amount: string
  name: string; taxId: string; account: string; purpose: string; reference: string
}
export const kindOfLine = (line: Pick<BankLine, "direction">): MoneyKind => (line.direction === "in" ? "bank_in" : "bank_out")

// Who it is

export interface KnownParty { id: string; name: string; voen: string; account: string }
/** A line that was recorded before: whose money it turned out to be. The latest first. */
export interface Recorded { counterpartyId: string; name: string; account: string; operation: MoneyOperation }
export type FoundBy = "taxId" | "account" | "before" | "name"
export interface FoundParty { party: KnownParty; by: FoundBy }

const digits = (text: string) => text.replace(/\D/g, "")
const only = <T>(rows: readonly T[]): T | null => (rows.length === 1 ? rows[0] : null)

/** By the VÖEN, by the account, by what the same payer was before, by the name — and nobody when two fit alike. */
export function partyOf(line: BankLine, parties: readonly KnownParty[], before: readonly Recorded[] = []): FoundParty | null {
  const taxId = digits(line.taxId)
  if (taxId) {
    const named = parties.filter((one) => digits(one.voen) === taxId)
    if (named.length) { const one = only(named); return one && { party: one, by: "taxId" } }
  }
  const account = compactAccount(line.account)
  if (account) {
    const one = only(parties.filter((party) => compactAccount(party.account) === account))
    if (one) return { party: one, by: "account" }
  }
  const name = foldText(line.name)
  const known = before.find((one) => (account && compactAccount(one.account) === account) || (name && !account && foldText(one.name) === name))
  const same = known && parties.find((one) => one.id === known.counterpartyId)
  if (same) return { party: same, by: "before" }
  for (const text of [line.name, line.purpose]) {
    const said = new Set(partyWords(text))
    if (!said.size) continue
    const fit = parties.flatMap((party) => { const own = partyWords(party.name); return own.length && own.every((word) => said.has(word)) ? [{ party, length: own.length }] : [] })
    const most = Math.max(0, ...fit.map((one) => one.length))
    const one = only(fit.filter((row) => row.length === most))
    if (one) return { party: one.party, by: "name" }
    if (fit.length) return null
  }
  return null
}

// Which operation

export interface OurPlace { id: string; accountNumber: string; bankName: string }
/** What a bank calls its own charge, in the letters `foldText` leaves. */
const FEE = /komis|xidmet haqq|комис|commission|service (?:fee|charge)/
/** The other side is our own account, the bank itself, or somebody: a buyer when the money comes, a supplier when it goes. */
export function operationOf(line: BankLine, ours: readonly OurPlace[]): { operation: MoneyOperation; otherBankAccountId: string | null } {
  const account = compactAccount(line.account)
  const own = account ? ours.find((one) => one.id !== line.bankAccountId && compactAccount(one.accountNumber) === account) : undefined
  if (own) return { operation: line.direction === "in" ? "from_own_account" : "own_transfer", otherBankAccountId: own.id }
  if (line.direction === "in") return { operation: "customer_payment", otherBankAccountId: null }
  const bank = partyWords(ours.find((one) => one.id === line.bankAccountId)?.bankName ?? "")
  const said = new Set(partyWords(line.name))
  const toBank = bank.length > 0 && bank.every((word) => said.has(word))
  return { operation: toBank || (!line.name.trim() && FEE.test(foldText(line.purpose))) ? "bank_fee" : "supplier_payment", otherBankAccountId: null }
}

// What it pays

export interface OpenInvoice extends OpenSum { number: string; incomingNumber: string }
/** `named` — the bank's text names the invoice; `sum` — the only one with this sum; `several` — a person says which; `oldest` — «Автоматически». */
export type Aim = "named" | "sum" | "several" | "oldest"
const sum = (text: string) => toUnits(text, SCALE.money)
export function aimOf(line: BankLine, debts: readonly OpenInvoice[]): { aim: Aim; documentIds: string[] } {
  const text = `${line.purpose} ${line.name}`
  const short = (number: string) => { const tail = /(\d+)$/.exec(number)?.[1]; return tail ? String(Number(tail)) : "" }
  const named = debts.filter((one) => [one.number, one.incomingNumber, short(one.number)].some((number) => number !== "" && number !== "0" && mentionsNumber(text, number)))
  if (named.length) return { aim: "named", documentIds: named.map((one) => one.documentId) }
  const same = debts.filter((one) => sum(one.left) === sum(line.amount))
  if (same.length === 1) return { aim: "sum", documentIds: [same[0].documentId] }
  return same.length > 1 ? { aim: "several", documentIds: same.map((one) => one.documentId) } : { aim: "oldest", documentIds: [] }
}
/** The lines of the payment, as if a person had pressed these invoices; what they do not take is an advance. */
export const linesOfAim = (line: Pick<BankLine, "amount">, documentIds: readonly string[], debts: readonly OpenSum[], contractId: string | null): PayForLine[] =>
  linesFor(documentIds.length ? "picked" : "oldest", { total: line.amount, picked: documentIds, contractId }, debts)

// A payment that is there already

export interface HandPayment { id: string; bankAccountId: string; kind: MoneyKind; day: string; amount: string }
export const SAME_DAYS = 3
const apart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000
/** Payments typed by hand that are these very lines: the account, the side and the sum are the same, the day is near. One payment is offered to one line. */
export function samePayments(lines: readonly BankLine[], payments: readonly HandPayment[]): Map<string, string> {
  const pairs = lines.flatMap((line) => payments.flatMap((one) => {
    const far = apart(line.day, one.day)
    return one.bankAccountId === line.bankAccountId && one.kind === kindOfLine(line) && sum(one.amount) === sum(line.amount) && far <= SAME_DAYS ? [{ line: line.id, payment: one.id, far }] : []
  })).sort((a, b) => a.far - b.far)
  const found = new Map<string, string>(), taken = new Set<string>()
  for (const { line, payment } of pairs) if (!found.has(line) && !taken.has(payment)) { found.set(line, payment); taken.add(payment) }
  return found
}

/** The time a payment of the bank's day gets: that day's end, so that it finds the invoices of the same day; today — now. */
export const momentOfLine = (day: string, now: string): string => (day === now.slice(0, 10) ? now : `${day}T23:59:00`)
