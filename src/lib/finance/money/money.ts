/**
 * The company's money, movement by movement (owner 2026-12-27, docs/mockups/finance-bank — «Давай, строй»): what came,
 * what went and what the bank says of each. The months of the panel, the list of «Bank» and the figures above it are all
 * counted here from the same rows, so a figure and the payments it opens can never disagree. No database and no React.
 */
import { cents } from "@/lib/finance/open-items"

/**
 * - `bank` — the bank's statement has it and a person confirmed what it is;
 * - `new` — the statement has it and nobody has said yet what it is (or that it is the payment written down by hand);
 * - `cash` — written down as paid in cash;
 * - `hand` — written down by hand, and no statement covers its day yet;
 * - `missing` — written down by hand, though a statement of that day is here and does not have it;
 * - `nodate` — the document says «paid», the payment itself was never written: the day is the document's;
 * - `skipped` — a line of the statement a person said to leave out.
 */
export const MONEY_STATES = ["bank", "new", "cash", "hand", "missing", "nodate", "skipped"] as const
export type MoneyState = (typeof MONEY_STATES)[number]

/** What takes the payment back, for whoever may delete in «Finance». */
export type MoneyUndo =
  | { kind: "line"; id: string }
  | { kind: "invoicePayment"; id: string; of: string }
  | { kind: "billPayment"; id: string; of: string }
  | { kind: "order"; id: string }

export interface MoneyRow {
  key: string
  /** YYYY-MM-DD: the day the money moved. */
  on: string
  /** Came — above zero, went — below. */
  amount: number
  currency: string
  who: string | null
  what: string | null
  doc: { kind: "invoice" | "bill" | "order" | "books"; number: string; href: string } | null
  /** One transfer for several documents: the bank's line it is a part of. */
  split?: string | null
  /** Of such a transfer shown as one row: what it was divided between. */
  parts?: MoneyPart[]
  /** What it went on: a bill's category, else the supplier; a bank line's own word is `bank:<what>`; not said yet — `bank:new`. */
  category: string | null
  /** Our account in the bank, or `cash`; null — nobody said. */
  account: string | null
  state: MoneyState
  /** A transfer between the company's own accounts and a line left out are in the list, and in no figure. */
  counted: boolean
  /** The statement's line that waits for a word. */
  line: { id: string; sure: boolean } | null
  /** Who wrote it down, or confirmed the bank's line. */
  by: string | null
  undo: MoneyUndo | null
  /**
   * «Бухгалтерия» has to do with it: it was written there; the bank's line is to be answered there (`answer`); or the
   * customer paid here and the books are to take the payment (`take`). `href` — where that is done.
   */
  books: { wants: "answer" | "take" | null; href: string } | null
}

export interface MoneyPart { key: string; number: string | null; href: string | null; category: string | null; amount: number }

/**
 * The parts of one transfer are one row of the list, where the bank has one movement (owner 2026-12-28, docs/mockups/
 * bank-many). Only the list is put together so: every figure counts the parts, each under what it was for.
 */
export function joinSplits(rows: readonly MoneyRow[]): MoneyRow[] {
  const joined = new Map<string, MoneyRow>()
  return rows.flatMap((row): MoneyRow[] => {
    if (!row.split) return [row]
    const part: MoneyPart = { key: row.key, number: row.doc?.number ?? null, href: row.doc?.href ?? null, category: row.category, amount: row.amount }
    const whole = joined.get(row.split)
    if (whole) {
      whole.amount = cents(whole.amount + row.amount)
      whole.parts!.push(part)
      if (whole.category !== row.category) whole.category = null
      return []
    }
    const first: MoneyRow = { ...row, key: `split:${row.split}`, what: null, doc: null, parts: [part] }
    joined.set(row.split, first)
    return [first]
  })
}

/** The rows a figure is made of. */
export const moneyOf = (rows: readonly Pick<MoneyRow, "amount" | "counted">[]): { came: number; went: number; left: number } => {
  let came = 0, went = 0
  for (const row of rows) if (row.counted) { if (row.amount > 0) came += row.amount; else went -= row.amount }
  return { came: cents(came), went: cents(went), left: cents(came - went) }
}

export interface MonthMoney { came: number; went: number; plan: number | null; noDay: number }
export interface MoneyYear {
  year: number
  currency: string
  months: MonthMoney[]
  /** What the money went on, the largest first; twelve figures each. `null` — nobody said. */
  went: { category: string | null; months: number[] }[]
}

/** Twelve months of one currency and what each of them went on. */
export function moneyYear(rows: readonly MoneyRow[], year: number, currency: string, plan: readonly { month: number; amount: number }[] = []): MoneyYear {
  const months: MonthMoney[] = Array.from({ length: 12 }, (_, index) => ({ came: 0, went: 0, noDay: 0, plan: cents(plan.filter((row) => row.month === index + 1).reduce((sum, row) => sum + row.amount, 0)) || null }))
  const went = new Map<string | null, number[]>()
  for (const row of rows) {
    if (!row.counted || row.currency !== currency || Number(row.on.slice(0, 4)) !== year) continue
    const index = Number(row.on.slice(5, 7)) - 1
    if (row.state === "nodate") months[index].noDay += 1
    if (row.amount > 0) months[index].came += row.amount
    else {
      months[index].went -= row.amount
      const of = went.get(row.category) ?? Array<number>(12).fill(0)
      of[index] -= row.amount
      went.set(row.category, of)
    }
  }
  const total = (list: readonly number[]) => list.reduce((sum, one) => sum + one, 0)
  return {
    year, currency,
    months: months.map((month) => ({ ...month, came: cents(month.came), went: cents(month.went) })),
    went: [...went].map(([category, list]) => ({ category, months: list.map(cents) })).sort((a, b) => total(b.months) - total(a.months)),
  }
}

/** How many categories the panel names; the rest is one line under them. */
export const NAMED_CATEGORIES = 5
/** What a month — or the whole year, `null` — went on: the largest by name, what is not checked yet, and the rest. */
export function wentOn(year: MoneyYear, month: number | null): { named: { category: string; amount: number }[]; unchecked: number; rest: number } {
  const amounts = year.went.map((row) => ({ category: row.category, amount: cents(month === null ? row.months.reduce((sum, one) => sum + one, 0) : row.months[month]) })).filter((row) => row.amount > 0)
  const unchecked = amounts.find((row) => row.category === NOT_CHECKED)?.amount ?? 0
  const said = amounts.filter((row): row is { category: string; amount: number } => row.category !== null && row.category !== NOT_CHECKED).sort((a, b) => b.amount - a.amount)
  const named = said.slice(0, NAMED_CATEGORIES)
  const all = cents(amounts.reduce((sum, row) => sum + row.amount, 0))
  return { named, unchecked, rest: cents(all - unchecked - named.reduce((sum, row) => sum + row.amount, 0)) }
}

/** The category of a statement's line nobody has named yet. */
export const NOT_CHECKED = "bank:new"

// ─── The list ────────────────────────────────────────────────────────────────

/** Written as people type it: without case, without the marks of Azerbaijani letters. */
export const foldText = (text: string): string => text.toLocaleLowerCase("tr").replace(/[əä]/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ё/g, "е")

export interface MoneyFilter {
  currency: string
  account: string | null
  category: string | null
  search: string
}

const inWords = (row: MoneyRow): string => {
  const sum = Math.abs(row.amount).toFixed(2)
  return foldText(`${row.who ?? ""} ${row.what ?? ""} ${row.doc?.number ?? ""} ${sum} ${sum.replace(".", ",")}`)
}

export function pickMoney(rows: readonly MoneyRow[], filter: MoneyFilter): MoneyRow[] {
  const words = foldText(filter.search).split(/\s+/).filter(Boolean)
  return rows.filter((row) => row.currency === filter.currency && (!filter.account || row.account === filter.account) && (!filter.category || row.category === filter.category)
    && (words.length === 0 || ((text) => words.every((word) => text.includes(word)))(inWords(row))))
}

export type MoneySide = "in" | "out" | "missing" | "take"
export const ofSide = (rows: readonly MoneyRow[], side: MoneySide | null): MoneyRow[] =>
  side === null ? [...rows] : rows.filter((row) => (side === "missing" ? row.state === "missing" : side === "take" ? row.books?.wants === "take" : side === "in" ? row.amount > 0 : row.amount < 0))

/** `2026-12` — a month, `2026` — a year; anything else is this month. */
export function readPeriod(asked: string | null, today: Date): { id: string; from: Date; to: Date } {
  const month = /^(20\d\d)-(0[1-9]|1[0-2])$/.exec(asked ?? "")
  const year = /^(20\d\d)$/.exec(asked ?? "")
  if (year) return { id: year[1], from: new Date(Date.UTC(Number(year[1]), 0, 1)), to: new Date(Date.UTC(Number(year[1]) + 1, 0, 1) - 1) }
  const id = month ? month[0] : today.toISOString().slice(0, 7)
  const [y, m] = id.split("-").map(Number)
  return { id, from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1) - 1) }
}

/** This month and the three before it, the whole year, and the period somebody came with. */
export function periodChips(today: Date, chosen: string): string[] {
  const months = [0, 1, 2, 3].map((back) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1)).toISOString().slice(0, 7))
  return [...new Set([...months, ...(chosen.length === 7 ? [chosen] : []), String(today.getUTCFullYear()), ...(chosen.length === 4 ? [chosen] : [])])]
}
