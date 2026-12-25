/**
 * The standard reports of the accountant (ERP card 028; rules D-7.1–D-7.9): «Оборотно-сальдовая ведомость», the same
 * by one account, «Карточка счета», «Анализ счета», «Анализ субконто». Pure: the store reads the entries in force
 * (entries-store.ts), and the screen, the sheet, the print and the file show what is counted here. Every figure is a
 * whole number of kopecks or of thousandths; a balance is the debit less the credit, and `columnsOf` puts it on the
 * side the kind of the account asks: an active one stands in «Дебет» even below zero, a passive one in «Кредит».
 */
import { z } from "zod"
import type { AccountKind, ChartAccount } from "@/lib/erp/chart"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import type { AccountSum, BookEntry, BookSide, EntryKind, NamedAbout, SummedEntry } from "@/lib/erp/entries-store"
import type { AboutDocument } from "@/lib/erp/operation-about-store"

export const ACCOUNT_REPORTS = ["balance", "account", "card", "analysis", "subkonto"] as const
export type AccountReport = (typeof ACCOUNT_REPORTS)[number]
export const isAccountReport = (text: string): text is AccountReport => (ACCOUNT_REPORTS as readonly string[]).includes(text)
/** Which reports are about one account («Счет» of their head). */
export const ofOneAccount = (report: AccountReport) => report === "account" || report === "card" || report === "analysis"

// «Показать настройки» (rule D-7.9)

export const FILTER_OPS = ["equal", "notEqual", "inList", "notInList", "filled", "empty"] as const
export type FilterOp = (typeof FILTER_OPS)[number]
const code = z.string().max(20)
const kind = z.string().min(1).max(40)
const word = z.object({ id: z.string().max(64).optional(), text: z.string().max(300).default("") }).strict()
export const reportSettingsSchema = z.object({
  /** «Счет», and «Вид субконто» of «Анализ субконто». */
  account: code.default(""), about: z.string().max(40).default(""),
  /** «Группировка»: «По субсчетам», the analytics of the account in their order, the order of the rows. */
  bySubaccounts: z.boolean().default(true), group: z.array(kind).max(3).nullable().default(null), order: z.enum(["name", "sum"]).default("name"),
  /** «Оборотно-сальдовая ведомость»: the accounts shown with their analytics, and «Выводить забалансовые счета». */
  detail: z.array(z.object({ account: code.min(1), group: z.array(kind).min(1).max(3) }).strict()).max(20).default([]), offBalance: z.boolean().default(false),
  /** «Анализ счета»: the accounts on the other side by subaccounts too. */
  corrBySubaccounts: z.boolean().default(false),
  /** «Отбор»: «Поле», «Вид сравнения», «Значение». */
  filters: z.array(z.object({ field: kind, op: z.enum(FILTER_OPS), values: z.array(word).max(50).default([]) }).strict()).max(10).default([]),
  /** «Показатели». */
  measures: z.array(z.enum(["amount", "quantity"])).min(1).max(2).default(["amount", "quantity"]),
}).strict()
export type ReportSettings = z.infer<typeof reportSettingsSchema>
export type ReportFilter = ReportSettings["filters"][number]
export const NO_SETTINGS: ReportSettings = reportSettingsSchema.parse({})
export const SETTINGS_NAME = 80
export const savedSettingsSchema = z.object({ report: z.enum(ACCOUNT_REPORTS), name: z.string().trim().min(1).max(SETTINGS_NAME), settings: reportSettingsSchema }).strict()
export interface SavedSettings { id: string; report: AccountReport; name: string; authorName: string; mine: boolean; settings: ReportSettings; updatedAt: string }

// The chart

export type Chart = ReadonlyMap<string, ChartAccount>
export const chartOf = (accounts: readonly ChartAccount[]): Chart => new Map(accounts.map((account) => [account.code, account]))
/** The account, its parent, the parent's parent … up to the section. */
export function lineOf(chart: Chart, account: string): string[] {
  const line = [account]
  for (let parent = chart.get(account)?.parentCode; parent; parent = chart.get(parent)?.parentCode) line.push(parent)
  return line
}
/** The account with everything that stands under it. */
export const within = (chart: Chart, account: string): string[] => [...chart.keys()].filter((one) => lineOf(chart, one).includes(account))
/** «По субсчетам» off: 205.01 is said by 205. */
export const topOf = (account: string) => account.split(".")[0]
/** What an account may be told apart by, without what is about a document: goods; a counterparty and its contract (rule D-7.4). */
const PAPERS: readonly string[] = ["batches", "inUseBatches", "settlementDocuments", "issuedInvoices", "receivedInvoices", "salesDocuments"]
export const isPaper = (one: string) => PAPERS.includes(one)
export const aboutKinds = (chart: Chart, account: string): string[] => [...new Set([account, ...within(chart, account)].flatMap((one) => chart.get(one)?.subkonto.map((about) => about.kind) ?? []))]
export function usualGroup(chart: Chart, report: AccountReport, account: string): string[] {
  const kinds = aboutKinds(chart, account).filter((one) => !isPaper(one))
  if (kinds.includes("items")) return ["items"]
  return report === "analysis" ? kinds.slice(0, 1) : kinds.filter((one) => one === "counterparties" || one === "contracts").length ? ["counterparties", "contracts"].filter((one) => kinds.includes(one)) : kinds.slice(0, 1)
}

// The figures

/** What stood at the start (the debit less the credit) and the two turnovers; `closing` follows. As decimals. */
export interface Figures { opening: string; debit: string; credit: string; closing: string }
interface Sum { opening: bigint; debit: bigint; credit: bigint }
interface Sums { money: Sum; pieces: Sum }
const nothing = (): Sums => ({ money: { opening: 0n, debit: 0n, credit: 0n }, pieces: { opening: 0n, debit: 0n, credit: 0n } })
const add = (to: Sum, more: Sum) => { to.opening += more.opening; to.debit += more.debit; to.credit += more.credit }
const figures = ({ opening, debit, credit }: Sum, scale: number): Figures => ({
  opening: fromUnits(opening, scale), debit: fromUnits(debit, scale), credit: fromUnits(credit, scale), closing: fromUnits(opening + debit - credit, scale),
})
const isNothing = ({ opening, debit, credit }: Sum) => opening === 0n && debit === 0n && credit === 0n

/** A balance on its side: `kind` null — of no one account, by its sign. An empty side is "". */
export function sided(kind: AccountKind | null, balance: string, scale: number = SCALE.money): { debit: string; credit: string } {
  const amount = toUnits(balance, scale)
  if (amount === 0n) return { debit: "", credit: "" }
  const debit = kind === "A" || kind !== "P" && amount > 0n
  return debit ? { debit: fromUnits(amount, scale), credit: "" } : { debit: "", credit: fromUnits(-amount, scale) }
}
export interface Columns { openingDebit: string; openingCredit: string; debit: string; credit: string; closingDebit: string; closingCredit: string }
/** The six columns of the sheet: «Сальдо на начало периода», «Обороты за период», «Сальдо на конец периода». */
export function columnsOf(kind: AccountKind | null, one: Figures, scale: number = SCALE.money): Columns {
  const [opening, closing] = [sided(kind, one.opening, scale), sided(kind, one.closing, scale)]
  const said = (text: string) => (toUnits(text, scale) === 0n ? "" : text)
  return { openingDebit: opening.debit, openingCredit: opening.credit, debit: said(one.debit), credit: said(one.credit), closingDebit: closing.debit, closingCredit: closing.credit }
}

// The rows

export type RowSubject = { type: "account"; code: string; name: string } | { type: "about"; about: NamedAbout | null; kind: string }
export interface ReportRow {
  key: string
  subject: RowSubject
  /** Which side its balance stands on; null — by its sign. */
  kind: AccountKind | null
  money: Figures
  /** «Кол.» — where the account keeps quantities. */
  pieces: Figures | null
  unit: string
  children: ReportRow[]
}
/** «Итого»: the columns summed as they stand, not the balances set against each other. */
export interface ReportTotal { money: Columns; pieces: Columns | null }

/** One side of an entry on the account asked for. */
interface Move { code: string; about: NamedAbout[]; corr: string; unit: string; sums: Sums }
const quantityOf = (side: BookSide) => (side.quantity === null ? 0n : toUnits(side.quantity, SCALE.quantity))
function movesOf(entries: readonly SummedEntry[], fits: (side: BookSide) => boolean): Move[] {
  return entries.flatMap(({ before, debit, credit, amount }) => {
    const units = toUnits(amount, SCALE.money)
    const move = (side: BookSide, other: BookSide, sign: 1n | -1n): Move => {
      const sums = nothing()
      const quantity = quantityOf(side)
      if (before) { sums.money.opening = sign * units; sums.pieces.opening = sign * quantity }
      else if (sign === 1n) { sums.money.debit = units; sums.pieces.debit = quantity }
      else { sums.money.credit = units; sums.pieces.credit = quantity }
      return { code: side.code ?? "", about: side.about, corr: other.code ?? "", unit: side.unit, sums }
    }
    return [...(debit.code && fits(debit) ? [move(debit, credit, 1n)] : []), ...(credit.code && fits(credit) ? [move(credit, debit, -1n)] : [])]
  })
}
const sumOf = (moves: readonly Move[]): Sums => { const sums = nothing(); for (const one of moves) { add(sums.money, one.sums.money); add(sums.pieces, one.sums.pieces) } return sums }

const valueKey = (value: NamedAbout | null) => (value ? value.id ?? `=${value.text}` : "")
const valueOf = (move: Move, about: string) => move.about.find((one) => one.kind === about) ?? null

export function fitsFilters(side: Pick<BookSide, "about">, filters: readonly ReportFilter[]): boolean {
  return filters.every(({ field, op, values }) => {
    const value = side.about.find((one) => one.kind === field) ?? null
    const listed = value !== null && values.some((one) => (one.id ? one.id === value.id : one.text === value.text))
    if (op === "filled") return value !== null
    if (op === "empty") return value === null
    return op === "equal" || op === "inList" ? listed : !listed
  })
}

const byText = (a: string, b: string) => a.localeCompare(b, "az", { numeric: true, sensitivity: "base" })
const textOf = (row: ReportRow) => (row.subject.type === "account" ? row.subject.code : row.subject.about?.document ? `${row.subject.about.document.date}|${row.subject.about.document.number}` : row.subject.about?.text ?? "")
const size = (row: ReportRow) => { const units = toUnits(row.money.closing, SCALE.money); return units < 0n ? -units : units }
/** Accounts always go by their codes; what stands under them by name — or the largest balance first. A row about nothing stands last. */
function inOrder(rows: ReportRow[], order: ReportSettings["order"]): ReportRow[] {
  const blank = (row: ReportRow) => (row.subject.type === "account" ? 0 : row.subject.about ? 1 : 2)
  return rows.sort((a, b) => blank(a) - blank(b) || (a.subject.type === "account" ? (textOf(a) < textOf(b) ? -1 : 1) : order === "sum" ? (size(b) > size(a) ? 1 : size(b) < size(a) ? -1 : byText(textOf(a), textOf(b))) : byText(textOf(a), textOf(b))))
}

interface Shape { chart: Chart; kindOf: AccountKind | null; order: ReportSettings["order"]; pieces: boolean }
function rowOf(key: string, subject: RowSubject, sums: Sums, shape: Shape, moves: readonly Move[], children: ReportRow[]): ReportRow {
  const units = [...new Set(moves.map((one) => one.unit).filter(Boolean))]
  return {
    key, subject, kind: subject.type === "account" ? shape.chart.get(subject.code)?.kind ?? null : shape.kindOf, money: figures(sums.money, SCALE.money),
    pieces: shape.pieces && !isNothing(sums.pieces) ? figures(sums.pieces, SCALE.quantity) : null, unit: units.length === 1 ? units[0] : "", children: inOrder(children, shape.order),
  }
}
/** The moves told apart by one analytics after another. */
function groupBy(moves: readonly Move[], group: readonly string[], shape: Shape, key: string): ReportRow[] {
  const [first, ...rest] = group
  if (!first) return []
  const parts = new Map<string, Move[]>()
  for (const move of moves) { const id = valueKey(valueOf(move, first)); parts.set(id, [...(parts.get(id) ?? []), move]) }
  return [...parts.entries()].flatMap(([id, some]) => {
    const sums = sumOf(some)
    if (isNothing(sums.money) && isNothing(sums.pieces)) return []
    return [rowOf(`${key}/${first}:${id}`, { type: "about", kind: first, about: valueOf(some[0], first) }, sums, shape, some, groupBy(some, rest, shape, `${key}/${first}:${id}`))]
  })
}
/** The account with its subaccounts — each with its analytics. */
function accountRow(account: string, moves: readonly Move[], group: readonly string[], shape: Shape, bySubaccounts: boolean): ReportRow {
  const mine = shape.chart.get(account)
  const next = (one: string) => { const line = lineOf(shape.chart, one); const at = line.indexOf(account); return at > 0 ? line[at - 1] : null }
  const under = { ...shape, kindOf: mine?.kind ?? null }
  const parts = new Map<string, Move[]>()
  const own: Move[] = []
  for (const move of moves) { const child = bySubaccounts || !account.includes(".") && !next(move.code)?.includes(".") ? next(move.code) : null; if (child) parts.set(child, [...(parts.get(child) ?? []), move]); else own.push(move) }
  const children = [...parts.entries()].map(([child, some]) => accountRow(child, some, group, shape, bySubaccounts))
  return rowOf(account, { type: "account", code: account, name: mine?.name ?? "" }, sumOf(moves), shape, moves, [...children, ...groupBy(own, group, under, account)])
}

function totalOf(rows: readonly ReportRow[], pieces: boolean): ReportTotal {
  const sum = (take: (row: ReportRow) => Columns | null, scale: number): Columns => {
    const all = rows.map(take)
    const of = (column: keyof Columns) => { const units = all.reduce((total, one) => total + (one?.[column] ? toUnits(one[column], scale) : 0n), 0n); return units === 0n ? "" : fromUnits(units, scale) }
    return { openingDebit: of("openingDebit"), openingCredit: of("openingCredit"), debit: of("debit"), credit: of("credit"), closingDebit: of("closingDebit"), closingCredit: of("closingCredit") }
  }
  return { money: sum((row) => columnsOf(row.kind, row.money), SCALE.money), pieces: pieces && rows.some((row) => row.pieces) ? sum((row) => (row.pieces ? columnsOf(row.kind, row.pieces, SCALE.quantity) : null), SCALE.quantity) : null }
}

// The reports

export interface TableReport { rows: ReportRow[]; total: ReportTotal }

/** «Оборотно-сальдовая ведомость» (rule D-7.3): every account that moved or stood, under its sections; `detailed` — what the accounts of «Группировка» are made of. */
export function balanceSheet(chart: Chart, sums: readonly AccountSum[], settings: ReportSettings, detailed: readonly SummedEntry[] = []): TableReport {
  const shape: Shape = { chart, kindOf: null, order: settings.order, pieces: false }
  const perAccount = new Map<string, Sum>()
  for (const { code, opening, debit, credit } of sums) {
    const one: Sum = { opening: toUnits(opening, SCALE.money), debit: toUnits(debit, SCALE.money), credit: toUnits(credit, SCALE.money) }
    if (isNothing(one) || !settings.offBalance && chart.get(code)?.offBalance) continue
    for (const account of lineOf(chart, code)) { const to = perAccount.get(account) ?? { opening: 0n, debit: 0n, credit: 0n }; add(to, one); perAccount.set(account, to) }
  }
  const shown = [...perAccount.keys()].filter((account) => settings.bySubaccounts || !account.includes("."))
  const parentOf = (account: string) => chart.get(account)?.parentCode ?? ""
  const build = (account: string): ReportRow => {
    const asked = settings.detail.find((one) => one.account === account)
    const inside = asked ? movesOf(detailed, (side) => lineOf(chart, side.code ?? "").includes(account)) : []
    const children = shown.filter((one) => parentOf(one) === account).map(build)
    return rowOf(account, { type: "account", code: account, name: chart.get(account)?.name ?? "" }, { money: perAccount.get(account)!, pieces: nothing().pieces }, shape, [], [...children, ...groupBy(inside, asked?.group ?? [], { ...shape, kindOf: chart.get(account)?.kind ?? null }, account)])
  }
  const rows = inOrder(shown.filter((account) => !parentOf(account) || !perAccount.has(parentOf(account))).map(build), "name")
  // The off-balance accounts are kept one-sided: they do not go into «Итого».
  return { rows, total: totalOf(rows.filter((row) => row.subject.type === "account" && !chart.get(row.subject.code)?.offBalance), false) }
}

const onAccount = (chart: Chart, settings: ReportSettings) => {
  const codes = new Set(within(chart, settings.account))
  return (side: BookSide) => codes.has(side.code ?? "") && fitsFilters(side, settings.filters)
}
/** The accounts whose cards keep this analytics. */
export const accountsKeeping = (chart: Chart, about: string): string[] => [...chart.values()].filter((account) => account.subkonto.some((one) => one.kind === about)).map((account) => account.code)
const keepsPieces = (chart: Chart, codes: readonly string[], settings: ReportSettings) => settings.measures.includes("quantity") && codes.some((one) => chart.get(one)?.quantity)

/** «Оборотно-сальдовая ведомость по счету» (rule D-7.4). */
export function accountSheet(chart: Chart, entries: readonly SummedEntry[], settings: ReportSettings): TableReport {
  const pieces = keepsPieces(chart, within(chart, settings.account), settings)
  const shape: Shape = { chart, kindOf: null, order: settings.order, pieces }
  const row = accountRow(settings.account, movesOf(entries, onAccount(chart, settings)), settings.group ?? usualGroup(chart, "account", settings.account), shape, settings.bySubaccounts)
  const empty = row.children.length === 0 && Object.values(row.money).every((one) => toUnits(one, SCALE.money) === 0n) && !row.pieces
  return { rows: empty ? [] : [row], total: totalOf(empty ? [] : [row], pieces) }
}

/** «Анализ субконто» (rule D-7.7): a value of the analytics, under it every account it was met on; last — what stands there without it. */
export function subkontoSheet(chart: Chart, entries: readonly SummedEntry[], settings: ReportSettings): TableReport {
  const keepers = new Set(accountsKeeping(chart, settings.about))
  const pieces = keepsPieces(chart, [...keepers], settings)
  const shape: Shape = { chart, kindOf: null, order: settings.order, pieces }
  const parts = new Map<string, Move[]>()
  for (const move of movesOf(entries, (side) => keepers.has(side.code ?? "") && fitsFilters(side, settings.filters))) { const id = valueKey(valueOf(move, settings.about)); parts.set(id, [...(parts.get(id) ?? []), move]) }
  const rows = [...parts.entries()].flatMap(([id, moves]): ReportRow[] => {
    const accounts = new Map<string, Move[]>()
    for (const move of moves) { const account = settings.bySubaccounts ? move.code : topOf(move.code); accounts.set(account, [...(accounts.get(account) ?? []), move]) }
    const children = [...accounts.entries()].map(([account, some]) => rowOf(`${id}/${account}`, { type: "account", code: account, name: chart.get(account)?.name ?? "" }, sumOf(some), shape, some, []))
      .filter((row) => row.pieces || Object.values(row.money).some((one) => toUnits(one, SCALE.money) !== 0n))
    return children.length ? [rowOf(id, { type: "about", kind: settings.about, about: valueOf(moves[0], settings.about) }, sumOf(moves), shape, moves, children)] : []
  })
  return { rows: inOrder(rows, settings.order), total: totalOf(rows, pieces) }
}

/** «Анализ счета» (rule D-7.6): the opening balance, what came from and went to each account on the other side, the turnover, the closing balance. */
export interface AnalysisRow { key: string; subject: RowSubject; kind: AccountKind | null; money: Figures; pieces: Figures | null; unit: string; corr: { code: string; name: string; debit: string; credit: string }[]; children: AnalysisRow[] }
export function analysisSheet(chart: Chart, entries: readonly SummedEntry[], settings: ReportSettings): { rows: AnalysisRow[] } {
  const pieces = keepsPieces(chart, within(chart, settings.account), settings)
  const group = settings.group ?? usualGroup(chart, "analysis", settings.account)
  const moves = movesOf(entries, onAccount(chart, settings))
  const shape: Shape = { chart, kindOf: null, order: settings.order, pieces }
  const corrOf = (some: readonly Move[]) => {
    const accounts = new Map<string, Sum>()
    for (const { corr, sums } of some) { const account = settings.corrBySubaccounts ? corr : topOf(corr); const one = accounts.get(account) ?? { opening: 0n, debit: 0n, credit: 0n }; add(one, sums.money); accounts.set(account, one) }
    return [...accounts.entries()].filter(([, one]) => one.debit !== 0n || one.credit !== 0n).sort(([a], [b]) => (a < b ? -1 : 1)).map(([account, one]) => ({
      code: account, name: chart.get(account)?.name ?? "", debit: one.debit === 0n ? "" : fromUnits(one.debit, SCALE.money), credit: one.credit === 0n ? "" : fromUnits(one.credit, SCALE.money),
    }))
  }
  // The same tree as the sheet by the account; each of its rows is told apart by the accounts on the other side.
  const said = (row: ReportRow, some: readonly Move[]): AnalysisRow => ({
    key: row.key, subject: row.subject, kind: row.kind, money: row.money, pieces: row.pieces, unit: row.unit, corr: corrOf(some),
    children: row.children.map((child) => said(child, some.filter((move) => { const { subject } = child; return subject.type === "account" ? lineOf(chart, move.code).includes(subject.code) : valueKey(valueOf(move, subject.kind)) === valueKey(subject.about) }))),
  })
  if (!moves.length) return { rows: [] }
  return { rows: [said(accountRow(settings.account, moves, group, shape, settings.bySubaccounts), moves)] }
}

/** «Карточка счета» (rule D-7.5): the entries of the account one by one, after each the balance it left. */
export interface CardSide { code: string; name: string; about: NamedAbout[] }
export interface CardRow {
  documentId: string; document: AboutDocument; reversal: boolean; n: number; date: string; kind: EntryKind; content: string
  debit: CardSide; credit: CardSide
  /** Which side is on the account: both — a move inside it. */
  on: "debit" | "credit" | "both"
  amount: string; pieces: string | null; unit: string
  /** The balance after the entry, the debit less the credit. */
  balance: string; balancePieces: string | null
}
export interface CardReport { kind: AccountKind | null; money: Figures; pieces: Figures | null; unit: string; rows: CardRow[] }
export function accountCard(chart: Chart, before: readonly SummedEntry[], entries: readonly BookEntry[], settings: ReportSettings): CardReport {
  const fits = onAccount(chart, settings)
  const pieces = keepsPieces(chart, within(chart, settings.account), settings)
  const total = sumOf(movesOf(before.filter((one) => one.before), fits))
  const units = new Set<string>()
  let [left, leftPieces] = [total.money.opening, total.pieces.opening]
  const rows = entries.flatMap((entry): CardRow[] => {
    const [debit, credit] = [Boolean(entry.debit.code) && fits(entry.debit), Boolean(entry.credit.code) && fits(entry.credit)]
    if (!debit && !credit) return []
    const amount = toUnits(entry.amount, SCALE.money)
    const [came, went] = [debit ? quantityOf(entry.debit) : 0n, credit ? quantityOf(entry.credit) : 0n]
    if (debit) { total.money.debit += amount; total.pieces.debit += came; left += amount; leftPieces += came; if (entry.debit.unit) units.add(entry.debit.unit) }
    if (credit) { total.money.credit += amount; total.pieces.credit += went; left -= amount; leftPieces -= went; if (entry.credit.unit) units.add(entry.credit.unit) }
    const side = ({ code, name, about }: BookSide): CardSide => ({ code: code ?? "", name, about })
    const moved = debit ? came : went
    return [{
      documentId: entry.documentId, document: entry.document, reversal: entry.reversal, n: entry.n, date: entry.date, kind: entry.kind, content: entry.content, debit: side(entry.debit), credit: side(entry.credit),
      on: debit && credit ? "both" : debit ? "debit" : "credit", amount: entry.amount, pieces: pieces && moved !== 0n ? fromUnits(moved, SCALE.quantity) : null, unit: (debit ? entry.debit : entry.credit).unit,
      balance: fromUnits(left, SCALE.money), balancePieces: pieces ? fromUnits(leftPieces, SCALE.quantity) : null,
    }]
  })
  return { kind: chart.get(settings.account)?.kind ?? null, money: figures(total.money, SCALE.money), pieces: pieces ? figures(total.pieces, SCALE.quantity) : null, unit: units.size === 1 ? [...units][0] : "", rows }
}
