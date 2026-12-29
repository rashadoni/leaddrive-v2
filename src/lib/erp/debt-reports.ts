/**
 * The reports on debts (ERP card 037; rules T-01–T-04, T-07): «Задолженность покупателей», «Задолженность поставщикам», the same by how
 * long the debt stands, and «Счета, не оплаченные покупателями». Pure: the store reads the book of settlements, and the screen, the
 * sheet, the print and the file show what is counted here. A debt and an advance of one counterparty are never set against each other.
 */
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import type { BookKind } from "@/lib/erp/documents"

export type DebtSide = "customer" | "supplier"
export const isDebtSide = (text: string): text is DebtSide => text === "customer" || text === "supplier"

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)

// «Задолженность покупателей», «Задолженность поставщикам» (rules T-01, T-02)

/** What the book of settlements says of one document: before the period it is summed, `documentId` is "" there. */
export interface DebtMove {
  counterpartyId: string
  contractId: string
  /** «Документ расчетов»: the invoice a debt stands on, the payment an advance came by. */
  settlementDocumentId: string
  debtKind: "debt" | "advance"
  documentId: string
  /** Of the document; of a storno — of the one it takes back. */
  baseId: string
  baseKind: string
  reversal: boolean
  before: boolean
  amount: string
}
/** The eight columns: `charged` — «Продано» / «Приобретено», `paid` — «Оплачено», `received` — «Поступило» / «Выплата аванса», `offset` — «Зачтено» / «Зачет аванса». */
export const DEBT_COLUMNS = ["openingDebt", "openingAdvance", "charged", "paid", "received", "offset", "closingDebt", "closingAdvance"] as const
export type DebtColumn = (typeof DEBT_COLUMNS)[number]
export type DebtFigures = Record<DebtColumn, string>
export interface DebtDocumentRow extends DebtFigures { id: string }
export interface DebtContractRow extends DebtFigures { id: string; documents: DebtDocumentRow[] }
export interface DebtPartyRow extends DebtFigures { id: string; contracts: DebtContractRow[] }
export interface DebtTurnover { parties: DebtPartyRow[]; total: DebtFigures }

type Sums = Record<DebtColumn, bigint>
const nothing = (): Sums => ({ openingDebt: 0n, openingAdvance: 0n, charged: 0n, paid: 0n, received: 0n, offset: 0n, closingDebt: 0n, closingAdvance: 0n })
const add = (to: Sums, more: Partial<Sums>) => { for (const key of DEBT_COLUMNS) to[key] += more[key] ?? 0n }
const said = (sums: Sums): DebtFigures => Object.fromEntries(DEBT_COLUMNS.map((key) => [key, money(sums[key])])) as DebtFigures
const closed = (sums: Sums): Sums => ({ ...sums, closingDebt: sums.openingDebt + sums.charged - sums.paid, closingAdvance: sums.openingAdvance + sums.received - sums.offset })
const isNothing = (sums: Sums) => DEBT_COLUMNS.every((key) => sums[key] === 0n)

/** An invoice says two things at once — what was sold and which advance it took; any other document is told by which way it moved the debt. */
const INVOICES: readonly string[] = ["receipt", "sale", "landed_cost"]

/** Counterparty → contract → document of settlements, each with what stood, what came and what is left. */
export function debtTurnover(moves: readonly DebtMove[]): DebtTurnover {
  const places = new Map<string, { counterpartyId: string; contractId: string; id: string; sums: Sums }>()
  const at = (counterpartyId: string, contractId: string, id: string, more: Partial<Sums>) => {
    const key = `${counterpartyId}|${contractId}|${id}`
    const place = places.get(key) ?? { counterpartyId, contractId, id, sums: nothing() }
    add(place.sums, more)
    places.set(key, place)
  }
  /** The advances an invoice took, by the contract they were taken on. */
  const taken = new Map<string, { move: DebtMove; sum: bigint }>()
  for (const move of moves) {
    const { counterpartyId, contractId, settlementDocumentId: id, debtKind } = move
    const amount = units(move.amount)
    if (move.before) { at(counterpartyId, contractId, id, debtKind === "debt" ? { openingDebt: amount } : { openingAdvance: amount }); continue }
    if (INVOICES.includes(move.baseKind)) {
      if (debtKind === "debt") { at(counterpartyId, contractId, id, { charged: amount }); continue }
      at(counterpartyId, contractId, id, { offset: -amount })
      const key = `${move.documentId}|${counterpartyId}|${contractId}`
      taken.set(key, { move, sum: (taken.get(key)?.sum ?? 0n) - amount })
      continue
    }
    // A storno stands in the column of what it takes back, below zero.
    const grew = (move.reversal ? -amount : amount) > 0n
    if (debtKind === "debt") at(counterpartyId, contractId, id, grew ? { charged: amount } : { paid: -amount })
    else at(counterpartyId, contractId, id, grew ? { received: amount } : { offset: -amount })
  }
  // The debt of an invoice stands in the book without what its advances paid: both are said.
  for (const { move, sum } of taken.values()) at(move.counterpartyId, move.contractId, move.baseId, { charged: sum, paid: sum })

  const parties = new Map<string, { sums: Sums; contracts: Map<string, { sums: Sums; documents: { id: string; sums: Sums }[] }> }>()
  const all = nothing()
  for (const { counterpartyId, contractId, id, sums } of places.values()) {
    const row = closed(sums)
    if (isNothing(row)) continue
    const party = parties.get(counterpartyId) ?? { sums: nothing(), contracts: new Map() }
    const contract = party.contracts.get(contractId) ?? { sums: nothing(), documents: [] }
    contract.documents.push({ id, sums: row })
    for (const each of [contract.sums, party.sums, all]) add(each, row)
    party.contracts.set(contractId, contract)
    parties.set(counterpartyId, party)
  }
  return {
    parties: [...parties].map(([id, party]) => ({ id, ...said(party.sums), contracts: [...party.contracts].map(([contractId, one]) => ({ id: contractId, ...said(one.sums), documents: one.documents.map((document) => ({ id: document.id, ...said(document.sums) })) })) })),
    total: said(all),
  }
}

// By how long the debt stands (rule T-03)

/** «Окончание интервала, в днях»: a person changes them; the last one — «Свыше 90 дней» — is added by itself. */
export const DEBT_DAYS: readonly number[] = [7, 15, 30, 60, 90]
export const DEBT_DAYS_MOST = 8
/** "7,15,30" of an address; null — not such a list. */
export function readDebtDays(text: string | null): number[] | null {
  if (!text) return [...DEBT_DAYS]
  const days = text.split(",").map((one) => (/^\d{1,4}$/.test(one.trim()) ? Number(one) : 0))
  return days.length <= DEBT_DAYS_MOST && days.every((one, index) => one > 0 && one > (days[index - 1] ?? 0)) ? days : null
}
/** The first and the last day of each interval; the last interval has no end. */
export const debtSpans = (days: readonly number[]): { from: number; to: number | null }[] => [...days.map((to, index) => ({ from: index ? days[index - 1] + 1 : 0, to })), { from: days[days.length - 1] + 1, to: null }]
const spanOf = (days: readonly number[], age: number) => { const at = days.findIndex((end) => age <= end); return at < 0 ? days.length : at }

const DAY = 86_400_000
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / DAY)

export interface OpenDebt { counterpartyId: string; contractId: string; documentId: string; amount: string; /** YYYY-MM-DD: the day of the invoice and the day it is to be paid. */ day: string; due: string }
export interface AgeFigures {
  total: string
  /** «В т.ч. просроченная задолженность». */
  late: string
  /** The whole debt by the age it has: how many days passed since the invoice. */
  ages: string[]
  /** The late part of it by how many days it is late. */
  lateAges: string[]
}
export interface AgeDocument extends AgeFigures { id: string; contractId: string; day: string; due: string; /** 0 — the day has not passed. */ lateDays: number }
export interface AgeParty extends AgeFigures { id: string; /** Of the oldest invoice that is not paid. */ day: string; due: string; lateDays: number; documents: AgeDocument[] }
export interface DebtAges { days: number[]; parties: AgeParty[]; total: AgeFigures; /** How many counterparties owe, and how many of them are late. */ owing: number; lateParties: number }

/** The debts on the evening of a day, the largest first. */
export function debtAges(debts: readonly OpenDebt[], on: string, days: readonly number[] = DEBT_DAYS): DebtAges {
  const empty = () => ({ total: 0n, late: 0n, ages: Array.from({ length: days.length + 1 }, () => 0n), lateAges: Array.from({ length: days.length + 1 }, () => 0n) })
  type Ages = ReturnType<typeof empty>
  const more = (to: Ages, one: Ages) => { to.total += one.total; to.late += one.late; one.ages.forEach((sum, index) => { to.ages[index] += sum }); one.lateAges.forEach((sum, index) => { to.lateAges[index] += sum }) }
  const text = (one: Ages): AgeFigures => ({ total: money(one.total), late: money(one.late), ages: one.ages.map(money), lateAges: one.lateAges.map(money) })
  const parties = new Map<string, { sums: Ages; documents: AgeDocument[] }>()
  const all = empty()
  for (const debt of debts) {
    const amount = units(debt.amount)
    if (amount === 0n) continue
    const lateDays = Math.max(0, daysBetween(debt.due, on))
    const sums = empty()
    sums.total = amount
    sums.ages[spanOf(days, Math.max(0, daysBetween(debt.day, on)))] = amount
    if (lateDays) { sums.late = amount; sums.lateAges[spanOf(days, lateDays)] = amount }
    const party = parties.get(debt.counterpartyId) ?? { sums: empty(), documents: [] }
    party.documents.push({ id: debt.documentId, contractId: debt.contractId, day: debt.day, due: debt.due, lateDays, ...text(sums) })
    more(party.sums, sums)
    more(all, sums)
    parties.set(debt.counterpartyId, party)
  }
  const rows = [...parties].map(([id, { sums, documents }]): { sum: bigint; row: AgeParty } => {
    documents.sort((a, b) => (a.due === b.due ? (a.day < b.day ? -1 : 1) : a.due < b.due ? -1 : 1))
    const oldest = documents.reduce((one, next) => (next.day < one.day ? next : one))
    return { sum: sums.total, row: { id, ...text(sums), day: oldest.day, due: documents[0].due, lateDays: documents[0].lateDays, documents } }
  }).sort((a, b) => (a.sum === b.sum ? (a.row.id < b.row.id ? -1 : 1) : a.sum > b.sum ? -1 : 1)).map((one) => one.row)
  return { days: [...days], parties: rows, total: text(all), owing: rows.length, lateParties: rows.filter((row) => units(row.late) !== 0n).length }
}

// «Счета, не оплаченные покупателями» (rule T-04)

export interface UnpaidInvoice {
  id: string
  date: string
  number: string
  counterpartyId: string | null
  counterpartyName: string
  due: string | null
  phone: string
  email: string
  currency: string
  /** «Сумма счета», «Оплачено», «Ожидается оплата». */
  total: string
  paid: string
  left: string
  /** Days after the due day; below zero — so many are left; null — no due day. */
  lateDays: number | null
}
export interface UnpaidInvoices { invoices: UnpaidInvoice[]; /** Never one sum of two currencies. */ totals: { currency: string; total: string; paid: string; left: string; count: number }[] }
/** By the day of the invoice, as the program sorts them; what is paid in full is not waited for. */
export function unpaidInvoices(invoices: readonly Omit<UnpaidInvoice, "left" | "lateDays">[], today: string): UnpaidInvoices {
  const rows = invoices.map((one): UnpaidInvoice => ({ ...one, left: money(units(one.total) - units(one.paid)), lateDays: one.due ? daysBetween(one.due, today) : null }))
    .filter((one) => units(one.left) > 0n).sort((a, b) => (a.date === b.date ? a.number.localeCompare(b.number, "az", { numeric: true }) : a.date < b.date ? -1 : 1))
  const currencies = [...new Set(rows.map((one) => one.currency))].sort()
  const sum = (list: readonly UnpaidInvoice[], key: "total" | "paid" | "left") => money(list.reduce((all, one) => all + units(one[key]), 0n))
  return { invoices: rows, totals: currencies.map((currency) => { const list = rows.filter((one) => one.currency === currency); return { currency, total: sum(list, "total"), paid: sum(list, "paid"), left: sum(list, "left"), count: list.length } }) }
}

/** A document of settlements as the reports name it. */
export interface DebtPaper { id: string; kind: BookKind; number: string; date: string }
