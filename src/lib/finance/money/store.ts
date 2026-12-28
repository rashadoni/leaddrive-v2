/**
 * The movements of the company's money as «Bank» shows them (rules: money.ts; the reading itself: overview-store.ts — one
 * for every screen). Runs inside the tenant scope of the route.
 */
import { prisma } from "@/lib/prisma"
import { loadAccountsNow, loadCashNow } from "@/lib/finance/accounts-now"
import { cents, chooseCurrency, codeOf, currenciesOf } from "@/lib/finance/open-items"
import { loadMovements, type NamedMovement } from "@/lib/finance/overview-store"
import { paymentsBooksWaitFor } from "@/lib/invoices/books-link"
import { BOOKS_PLACES } from "@/lib/finance/books-places"
import { organizationToday } from "@/lib/finance/today"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { joinSplits, moneyOf, moneyYear, ofSide, periodChips, pickMoney, readPeriod, type MoneyRow, type MoneySide, type MoneyState, type MoneyUndo, type MoneyYear } from "./money"

const dayOf = (date: Date) => date.toISOString().slice(0, 10)

interface Coverage { accounts: { id: string; currency: string }[]; days: { account: string; from: string; to: string }[] }

/** The days the uploaded statements speak for. */
async function loadCoverage(orgId: string): Promise<Coverage> {
  const [accounts, statements] = await Promise.all([
    prisma.bankAccount.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true, currency: true } }) as Promise<{ id: string; currency: string }[]>,
    prisma.bankStatement.findMany({ where: { organizationId: orgId, periodFrom: { not: null }, periodTo: { not: null } }, select: { bankAccountId: true, periodFrom: true, periodTo: true } }) as Promise<{ bankAccountId: string; periodFrom: Date; periodTo: Date }[]>,
  ])
  return { accounts: accounts.map((one) => ({ id: one.id, currency: one.currency.toUpperCase() })), days: statements.map((one) => ({ account: one.bankAccountId, from: dayOf(one.periodFrom), to: dayOf(one.periodTo) })) }
}

/** Would the bank have shown it already: its own account's statement covers the day, or every account's of its currency does. */
function isCovered(coverage: Coverage, account: string | null, currency: string, on: string): boolean {
  const covers = (id: string) => coverage.days.some((one) => one.account === id && one.from <= on && on <= one.to)
  if (account) return covers(account)
  const could = coverage.accounts.filter((one) => one.currency === currency)
  return could.length > 0 && could.every((one) => covers(one.id))
}

function toRow(row: NamedMovement, side: 1 | -1, own: string, coverage: Coverage, toTake: ReadonlyMap<string, string>): MoneyRow {
  const { source } = row
  const currency = codeOf(row, own)
  const on = dayOf(row.on)
  const cash = source.method === "cash"
  const account = source.line?.account ?? (cash ? "cash" : source.account ?? null)
  const waits = source.line?.waits ?? null
  const state: MoneyState = source.kind === "undated" ? "nodate" : waits ? "new" : source.line ? "bank" : cash ? "cash"
    // A card, a cheque or money of the accounting reaches the bank in a sum of its own: only a transfer is looked for there.
    : source.kind !== "line" && !source.inBooks && (source.method ?? "bank_transfer") === "bank_transfer" && isCovered(coverage, account, currency, on) ? "missing" : "hand"
  // What the books wrote is changed there; a line they are to answer is not asked about here.
  const theirs = source.kind === "books" || !!waits?.elsewhere
  const undo: MoneyUndo | null = source.kind === "undated" || source.inBooks || waits ? null
    : source.line ? { kind: "line", id: source.line.id }
      : source.kind === "invoicePayment" || source.kind === "billPayment" ? { kind: source.kind, id: source.id, of: source.of! }
        : source.kind === "order" ? { kind: "order", id: source.id } : null
  const number = source.kind === "order" ? source.of ?? null : row.what
  return {
    key: `${source.kind}:${row.id}`, on, amount: side * cents(row.amount), currency, who: row.who, what: source.about ?? null,
    doc: source.docKind && number ? { kind: source.docKind, number, href: row.href } : null,
    category: row.category || null, account, state, counted: true, line: waits && !theirs ? { id: source.line!.id, sure: waits.sure } : null, by: source.line?.by ?? source.by ?? null, undo, split: source.line?.part ? source.line.id : null,
    books: source.kind === "books" ? { wants: null, href: row.href } : waits?.elsewhere ? { wants: "answer", href: BOOKS_PLACES.statement }
      : source.kind === "invoicePayment" && toTake.has(source.id) ? { wants: "take", href: toTake.get(source.id)! } : null,
  }
}

/** The statement's lines that are money in no figure: moved between own accounts, or left out by a person. */
async function quietLines(orgId: string, within: { gte: Date; lte: Date }): Promise<MoneyRow[]> {
  const lines = await prisma.bankStatementLine.findMany({
    where: { organizationId: orgId, bookedAt: within, OR: [{ status: "ignored" }, { status: "done", category: "transfer" }] },
    select: { id: true, bankAccountId: true, bookedAt: true, direction: true, amount: true, currency: true, counterpartyName: true, purpose: true, status: true, decidedBy: true },
  }) as { id: string; bankAccountId: string; bookedAt: Date; direction: string; amount: unknown; currency: string; counterpartyName: string | null; purpose: string | null; status: string; decidedBy: string | null }[]
  return lines.map((line) => ({
    key: `quiet:${line.id}`, on: dayOf(line.bookedAt), amount: (line.direction === "in" ? 1 : -1) * decimalToNumber(line.amount), currency: line.currency.toUpperCase(), who: line.counterpartyName, what: line.purpose, doc: null,
    category: line.status === "ignored" ? null : "bank:transfer", account: line.bankAccountId, state: line.status === "ignored" ? "skipped" : "bank", counted: false, line: null, by: line.decidedBy, undo: { kind: "line", id: line.id }, books: null,
  }))
}

/** Every movement of a range of days, the newest first. `by` is still a person's id. */
export async function loadMoneyRows(orgId: string, within: { gte: Date; lte: Date }, own: string): Promise<MoneyRow[]> {
  const [moved, quiet, coverage, toTake] = await Promise.all([loadMovements(orgId, within), quietLines(orgId, within), loadCoverage(orgId), paymentsBooksWaitFor(orgId)])
  const between = moved.between.map((row) => ({ ...toRow(row, row.direction === "in" ? 1 : -1, own, coverage, toTake), counted: false }))
  return [...moved.received.map((row) => toRow(row, 1, own, coverage, toTake)), ...moved.paid.map((row) => toRow(row, -1, own, coverage, toTake)), ...between, ...quiet]
    .sort((a, b) => (a.on === b.on ? (a.key < b.key ? -1 : 1) : a.on < b.on ? 1 : -1))
}

export interface MoneyList {
  today: string
  period: string
  periods: string[]
  currency: string
  currencies: string[]
  accounts: { id: string; name: string | null; currency: string }[]
  figures: { came: number; went: number; left: number }
  missing: number
  /** Payments a customer made here that the books have not taken yet. */
  take: number
  rows: MoneyRow[]
  total: number
}

export interface MoneyQuestion { period: string | null; currency: string | null; account: string | null; category: string | null; side: MoneySide | null; search: string; limit: number }

export async function loadMoneyList(orgId: string, asked: MoneyQuestion, now = new Date()): Promise<MoneyList> {
  const [org, own] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
    resolveOrgDefaultCurrency(orgId),
  ])
  const { today } = organizationToday(org?.settings, now)
  const period = readPeriod(asked.period, today)
  const [rows, accounts, desk] = await Promise.all([loadMoneyRows(orgId, { gte: period.from, lte: period.to }, own), loadAccountsNow(orgId), loadCashNow(orgId, org?.settings, (at) => organizationToday(org?.settings, at).today)])
  const cash = desk || rows.some((row) => row.account === "cash")
  const places = [...accounts.map((one) => ({ id: one.id, name: one.name as string | null, currency: one.currency })), ...(cash ? [{ id: "cash", name: null, currency: desk?.currency ?? own }] : [])]
  // An account is in one currency, and so is everything on it.
  const place = places.find((one) => one.id === asked.account) ?? null
  const currencies = currenciesOf(rows, own)
  const currency = place && place.id !== "cash" ? place.currency : chooseCurrency(asked.currency, currencies)
  const found = pickMoney(rows, { currency, account: place?.id ?? null, category: asked.category, search: asked.search })
  const shown = joinSplits(ofSide(found, asked.side))
  const page = shown.slice(0, asked.limit)
  const ids = [...new Set(page.flatMap((row) => row.by ?? []))]
  const people: { id: string; name: string | null; email: string }[] = ids.length ? await prisma.user.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true, email: true } }) : []
  const names = new Map(people.map((one) => [one.id, one.name || one.email]))
  return {
    today: dayOf(today), period: period.id, periods: periodChips(today, period.id), currency, currencies, accounts: places, figures: moneyOf(found), missing: found.filter((row) => row.state === "missing").length, take: found.filter((row) => row.books?.wants === "take").length,
    rows: page.map((row) => ({ ...row, by: row.by ? names.get(row.by) ?? null : null })), total: shown.length,
  }
}

export interface MoneyYearAnswer extends MoneyYear { currencies: string[]; years: number[]; thisMonth: number | null }

/** Twelve months of money and what each went on, for the panel. */
export async function loadMoneyYear(orgId: string, asked: { year: number | null; currency: string | null }, now = new Date()): Promise<MoneyYearAnswer> {
  const [org, own] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
    resolveOrgDefaultCurrency(orgId),
  ])
  const { today } = organizationToday(org?.settings, now)
  const current = today.getUTCFullYear()
  const year = asked.year ?? current
  const [rows, forecast] = await Promise.all([
    loadMoneyRows(orgId, { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year + 1, 0, 1) - 1) }, own),
    prisma.salesForecast.findMany({ where: { organizationId: orgId, year }, select: { month: true, amount: true } }) as Promise<{ month: number; amount: number | null }[]>,
  ])
  const currencies = currenciesOf(rows.filter((row) => row.counted), own)
  const currency = chooseCurrency(asked.currency, currencies)
  return {
    ...moneyYear(rows, year, currency, currency === own ? forecast.map((row) => ({ month: row.month, amount: row.amount ?? 0 })) : []),
    currencies, years: [...new Set([current - 1, current, year])].sort(), thisMonth: year === current ? today.getUTCMonth() : null,
  }
}
