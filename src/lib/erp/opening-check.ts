/**
 * The balances beside the previous program (ERP card 042a; rules A-03, A-76, O-03, I-09): each account as that program has it and as it was entered here, the
 * VAT a person decides on, what stops a signature, and what the trial leaves behind. Pure: read by the screen and the server alike. The program evens nothing.
 */
import { groupCodes } from "@/lib/erp/account-rules"
import type { ChartAccount } from "@/lib/erp/chart"
import { MAX_AMOUNT, SCALE, fromUnits, readNumber, toUnits } from "@/lib/erp/document-math"
import { ADVANCES_VAT_ACCOUNT, BUDGET_ACCOUNT, HELPER_ACCOUNT } from "@/lib/erp/opening-balances"
import { vatInside } from "@/lib/erp/payments"

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)

// The accounts

/** What an account is to a person who does not know its number. */
export const CHECK_THINGS = ["goods", "cash", "deposit", "bank", "customers", "inputVat", "splitVat", "advanceOut", "suppliers", "advanceIn", "budget"] as const
export type CheckThing = (typeof CHECK_THINGS)[number]
const THING_OF: readonly (readonly [string, CheckThing])[] = [
  ["224.04", "deposit"], [ADVANCES_VAT_ACCOUNT, "splitVat"], [BUDGET_ACCOUNT, "budget"], ["201", "goods"], ["204", "goods"], ["205", "goods"], ["207", "goods"], ["221", "cash"], ["223", "bank"], ["224", "bank"], ["211", "customers"], ["241", "inputVat"], ["243", "advanceOut"], ["531", "suppliers"], ["543", "advanceIn"],
]
export const thingOf = (account: string): CheckThing | null => THING_OF.find(([code]) => account === code || account.startsWith(`${code}.`))?.[1] ?? null
const OWED: readonly CheckThing[] = ["suppliers", "advanceIn", "budget"]

/** What a person may be asked for before a file is loaded: the accounts a small firm has. */
export const EVERYDAY_ACCOUNTS = ["205.01", "221.01", "223.01", "211.01", "241.03", ADVANCES_VAT_ACCOUNT, "243.01", "531.01", "543.01", BUDGET_ACCOUNT] as const

/** One account of the comparison. The figures are the debit less the credit; `old` is null until it is said. */
export interface CheckRow { account: string; name: string; thing: CheckThing | null; side: "has" | "owes"; old: string | null; entered: string; difference: string }
export interface OldBalance { account: string; name: string; balance: string }

/**
 * Every account of the first version something stands on, here or there (rule A-76), as the chart orders them. An account of the previous program that is not
 * kept here yet — fixed assets, wages, capital — or a heading of the chart is not compared: it is named apart.
 */
export function checkRows(chart: readonly ChartAccount[], entered: readonly { account: string; debit: string; credit: string }[], old: readonly OldBalance[]): { rows: CheckRow[]; others: OldBalance[] } {
  const groups = groupCodes(chart)
  const here = new Map<string, bigint>()
  for (const one of entered) here.set(one.account, (here.get(one.account) ?? 0n) + units(one.debit) - units(one.credit))
  // A heading is not compared, unless the books write to it themselves, as to 217.АВ.
  const kept = new Map(chart.filter((one) => !one.offBalance && one.code !== HELPER_ACCOUNT && (!groups.has(one.code) || one.code === ADVANCES_VAT_ACCOUNT || (here.get(one.code) ?? 0n) !== 0n)).map((one) => [one.code, one]))
  const there = new Map(old.map((one) => [one.account, units(one.balance)]))
  const rows = [...kept.values()].flatMap((one): CheckRow[] => {
    const mine = here.get(one.code) ?? 0n, said = there.get(one.code)
    if (mine === 0n && said === undefined) return []
    const thing = thingOf(one.code)
    if (mine === 0n && !thing) return []
    const sign = mine !== 0n ? mine : said ?? 0n
    const owes = one.kind === "P" ? true : one.kind === "A" ? false : thing ? OWED.includes(thing) : sign < 0n
    return [{ account: one.code, name: one.name, thing, side: owes ? "owes" : "has", old: said === undefined ? null : text(said), entered: text(mine), difference: text(mine - (said ?? 0n)) }]
  })
  return { rows, others: old.filter((one) => !rows.some((row) => row.account === one.account) && units(one.balance) !== 0n) }
}
/** The accounts a person may still add before a file is loaded, by the chart. */
export const moreAccounts = (chart: readonly ChartAccount[], rows: readonly CheckRow[]): CheckRow[] => EVERYDAY_ACCOUNTS.flatMap((code): CheckRow[] => {
  const one = chart.find((it) => it.code === code)
  const thing = thingOf(code)
  return !one || !thing || rows.some((row) => row.account === code) ? [] : [{ account: code, name: one.name, thing, side: OWED.includes(thing) ? "owes" : "has", old: null, entered: "0.00", difference: "0.00" }]
})
export const differs = (row: Pick<CheckRow, "difference">): boolean => units(row.difference) !== 0n
/** A figure as its side reads it: what is owed is not shown with a minus. */
export const shownFigure = (row: Pick<CheckRow, "side">, signed: string): string => (row.side === "owes" ? text(-units(signed)) : text(units(signed)))
/** What a person typed into a row, as the comparison keeps it; null — not a number, or too large. */
export function readFigure(row: Pick<CheckRow, "side">, typed: string): string | null {
  const said = typed.trim().startsWith("-") ? readNumber(typed.trim().slice(1)) : readNumber(typed)
  if (said === null) return null
  const sum = units(said) * (typed.trim().startsWith("-") ? -1n : 1n)
  if (sum > units(MAX_AMOUNT) || sum < -units(MAX_AMOUNT)) return null
  return text(row.side === "owes" ? -sum : sum)
}

// The table of the previous program

const CODE = /^\d{2,3}(?:\.[\p{L}\d]{1,4}){0,3}$/u
const DEBIT = /^(?:сальдо\s+)?(?:дебет|дт|debet|debit|dt|dr|saldo dt|сальдо дт)\.?$/iu
const CREDIT = /^(?:сальдо\s+)?(?:кредит|кт|kredit|credit|kt|cr|saldo kt|сальдо кт)\.?$/iu
const sumOf = (cell: string): bigint | null => {
  const tidy = cell.replace(/[\s  ]/g, "")
  if (!tidy) return 0n
  const minus = /^[-−(]/.test(tidy)
  const said = readNumber(tidy.replace(/^[-−(]|\)$/g, ""))
  return said === null ? null : units(said) * (minus ? -1n : 1n)
}
export type StatementProblem = "noColumns" | "noAccounts"
/** An account of a turnover sheet: under each «Дебет» and «Кредит» of the head, in their order, the debit less the credit and the two themselves. */
export interface SheetAccount { account: string; name: string; pairs: { debit: bigint; credit: bigint }[] }
/**
 * The accounts out of a turnover sheet, or out of our own blank. A heading whose accounts are in the table is left out, so nothing is counted twice; the rows under
 * an account that are not accounts are too.
 */
export function readAccounts(grid: readonly (readonly string[])[]): { accounts: SheetAccount[] } | { problem: StatementProblem } {
  let head = -1, columns: { debit: number; credit: number }[] = []
  for (let at = 0; at < Math.min(grid.length, 30); at += 1) {
    const cells = grid[at].map((cell) => cell.trim())
    const all = (of: RegExp) => cells.flatMap((cell, index) => (of.test(cell) ? [index] : []))
    const [left, right] = [all(DEBIT), all(CREDIT)]
    // From the last pair back: whatever stands before them, they are the end of the period.
    if (left.length && right.length) { head = at; const pairs = Math.min(left.length, right.length); columns = Array.from({ length: pairs }, (_, no) => ({ debit: left[left.length - pairs + no], credit: right[right.length - pairs + no] })) }
    else if (head >= 0) break
  }
  if (head < 0) return { problem: "noColumns" }
  const found = new Map<string, SheetAccount>()
  const before = Math.min(...columns.map((one) => one.debit))
  for (const row of grid.slice(head + 1)) {
    const at = row.findIndex((cell) => cell.trim() !== "")
    const said = at < 0 ? "" : row[at].trim()
    // «205.01, Anbarlarda olan mallar» in one cell, or the code and the name in two.
    const [, code = "", rest = ""] = /^(\d{2,3}(?:\.[\p{L}\d]{1,4}){0,3})(?:[\s,–-]+(.*))?$/u.exec(said) ?? []
    if (!CODE.test(code) || at >= before || found.has(code)) continue
    const pairs = columns.map((one) => [sumOf(row[one.debit] ?? ""), sumOf(row[one.credit] ?? "")])
    const last = pairs[pairs.length - 1]
    if (last[0] === null || last[1] === null) continue
    const name = rest.trim() || row.slice(at + 1, before).map((cell) => cell.trim()).find((cell) => cell && sumOf(cell) === null) || ""
    found.set(code, { account: code, name: name.slice(0, 200), pairs: pairs.map(([debit, credit]) => ({ debit: debit ?? 0n, credit: credit ?? 0n })) })
  }
  const codes = [...found.keys()]
  const parent = (code: string) => codes.some((one) => one !== code && (one.startsWith(`${code}.`) || (!code.includes(".") && code.length === 2 && one.startsWith(code))))
  const accounts = [...found.values()].filter((one) => !parent(one.account))
  return accounts.length ? { accounts } : { problem: "noAccounts" }
}
/** The closing balances: the last «Дебет» and «Кредит» of the head are the end of the period. */
export function readStatement(grid: readonly (readonly string[])[]): { balances: OldBalance[] } | { problem: StatementProblem } {
  const read = readAccounts(grid)
  if ("problem" in read) return read
  return { balances: read.accounts.map(({ account, name, pairs }) => { const end = pairs[pairs.length - 1]; return { account, name, balance: text(end.debit - end.credit) } }) }
}

// The VAT a person decides on

export const VAT_DECISIONS = ["take", "filed"] as const
export type VatDecision = (typeof VAT_DECISIONS)[number]
/** An invoice whose VAT was not taken though it is paid, or a difference no invoice stands for (rules O-03, I-09). */
export interface VatQuestion {
  key: string; kind: "paid" | "gap"; settlementDocumentId: string | null; account: string; amount: string; counterpartyName: string; paperNumber: string; paperDate: string | null
  /** Of a difference: what the previous program had, and what the invoices make. */ old: string; entered: string
  decision: VatDecision | null; month: string | null; authorName: string; decidedAt: string
}
export interface VatRowSaid { settlementDocumentId: string; account: string; vat: string; counterpartyName: string; paperNumber: string; paperDate: string | null }
export interface Decided { settlementDocumentId: string | null; account: string | null; amount: string; decision: VatDecision; month: string | null; authorName: string; decidedAt: string }

/** The accounts whose balance the invoices themselves make: 241.03, 241.04, 217.АВ. */
export const isVatAccount = (account: string) => thingOf(account) === "inputVat" || account === ADVANCES_VAT_ACCOUNT

/**
 * The list of rule I-09. Of an invoice: its VAT beyond what its unpaid debt will still bring when it is paid. Of an account: the balance of the previous
 * program less what the invoices make (rule O-03). A decision about another sum is asked again.
 */
export function vatQuestions(vat: readonly VatRowSaid[], debts: readonly { settlementDocumentId: string; amount: string }[], rows: readonly CheckRow[], decided: readonly Decided[]): VatQuestion[] {
  const none = { decision: null, month: null, authorName: "", decidedAt: "" }
  const answerOf = (found: Decided | undefined, amount: string) => (found && units(found.amount) === units(amount) ? { decision: found.decision, month: found.month, authorName: found.authorName, decidedAt: found.decidedAt } : none)
  const owed = new Map<string, bigint>()
  for (const one of debts) owed.set(one.settlementDocumentId, (owed.get(one.settlementDocumentId) ?? 0n) + units(vatInside(one.amount, "18")))
  const cards = new Map<string, VatRowSaid & { sum: bigint }>()
  for (const one of vat) { const held = cards.get(one.settlementDocumentId); cards.set(one.settlementDocumentId, { ...(held ?? one), sum: (held?.sum ?? 0n) + units(one.vat) }) }
  const paid = [...cards.values()].flatMap((one): VatQuestion[] => {
    const left = one.sum - (owed.get(one.settlementDocumentId) ?? 0n)
    // A kopeck of rounding is not a question.
    if (left <= 1n) return []
    const amount = text(left)
    return [{ key: one.settlementDocumentId, kind: "paid", settlementDocumentId: one.settlementDocumentId, account: one.account, amount, counterpartyName: one.counterpartyName, paperNumber: one.paperNumber, paperDate: one.paperDate, old: "0.00", entered: text(one.sum),
      ...answerOf(decided.find((it) => it.settlementDocumentId === one.settlementDocumentId), amount) }]
  })
  const gaps = rows.filter((row) => isVatAccount(row.account) && row.old !== null && differs(row)).map((row): VatQuestion => {
    const amount = text(-units(row.difference))
    return { key: row.account, kind: "gap", settlementDocumentId: null, account: row.account, amount, counterpartyName: "", paperNumber: "", paperDate: null, old: row.old ?? "0.00", entered: row.entered, ...answerOf(decided.find((it) => it.account === row.account), amount) }
  })
  return [...paid, ...gaps]
}

// The signature and the start

/** What stops «Остатки сверены»: the VAT nobody decided on, and a difference without a word about it. */
export function signingStops(rows: readonly CheckRow[], questions: readonly VatQuestion[], reason: string): "VAT_UNDECIDED" | "REASON_REQUIRED" | null {
  if (questions.some((one) => one.decision === null)) return "VAT_UNDECIDED"
  return rows.some(differs) && !reason.trim() ? "REASON_REQUIRED" : null
}
export interface CheckCounts { compared: number; agreed: number; differences: number }
export const countRows = (rows: readonly CheckRow[]): CheckCounts => ({ compared: rows.length, agreed: rows.filter((row) => row.old !== null && !differs(row)).length, differences: rows.filter(differs).length })

/** The documents of the trial by what they are to a person. */
export const TRIAL_GROUPS = ["receipts", "sales", "money", "stock", "entries", "other"] as const
export type TrialGroup = (typeof TRIAL_GROUPS)[number]
const GROUP_OF: Readonly<Record<string, TrialGroup>> = {
  receipt: "receipts", supplier_return: "receipts", receipt_correction: "receipts", landed_cost: "receipts", sale: "sales", customer_return: "sales", bank_in: "money", bank_out: "money", cash_in: "money", cash_out: "money",
  transfer: "stock", surplus: "stock", writeoff: "stock", requisition: "stock", stocktaking: "stock", production: "stock", operation: "entries",
}
export const trialGroup = (kind: string): TrialGroup => GROUP_OF[kind] ?? "other"
/** The documents the balances themselves are made of; the rest is what a person made while learning. */
export const OPENING_KINDS = ["opening", "opening_balance", "settlement"] as const
