/**
 * «Сверка с прежней программой» for a month (ERP card 048; rules D-8.1–D-8.7, A-38): the accounts of goods, settlements, money and VAT as they stand here and as that
 * program has them, the difference of each, and what explains it. Pure: read by the screen, the file and the server alike. The program evens nothing.
 */
import { z } from "zod"
import type { ChartAccount } from "@/lib/erp/chart"
import { MAX_AMOUNT, SCALE, fromUnits, readNumber, toUnits } from "@/lib/erp/document-math"
import { readAccounts, thingOf, type CheckThing, type StatementProblem } from "@/lib/erp/opening-check"
import { MONTH } from "@/lib/erp/vat-offset"

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)

/** The accounts of the comparison, and no others (rule D-8.2). */
export const COMPARED_ACCOUNTS = ["205.01", "221.01", "223.01", "224.04.1", "211.01", "241.03", "241.04", "217.АВ", "243.01", "531.01", "543.01", "521.02"] as const
/** Where operations that are not kept here reach: services, fixed assets, import (rule D-8.4). The base holds the same list. */
export const OUTSIDE_ACCOUNTS: readonly string[] = ["521.02", "241.03", "241.04", "531.01"]
export const TOLERANCE_ACCOUNT = "205.01"
const OWED: readonly CheckThing[] = ["suppliers", "advanceIn", "budget"]

export const FIGURES = ["opening", "debit", "credit", "closing"] as const
export type Figure = (typeof FIGURES)[number]
/** Opening and closing — the debit less the credit; the two turnovers as they are. */
export type FourFigures = Record<Figure, string>
export type SaidFigures = Record<Figure, string | null>
export const UNSAID: SaidFigures = { opening: null, debit: null, credit: null, closing: null }
export const FIGURE_LINES = ["said", "outside"] as const
export type FigureLine = (typeof FIGURE_LINES)[number]

/** `manual` — it agrees but for what was written here by hand: that is no difference of the comparison (rule D-4.3). */
export type CompareState = "unsaid" | "agreed" | "tolerance" | "manual" | "differs"
export interface CompareRow {
  account: string; name: string; thing: CheckThing | null; side: "has" | "owes"
  here: FourFigures; /** Of them — «Операции, введенные вручную»; null — there are none. */ manual: FourFigures | null
  said: SaidFigures; /** null — the account has no such line. */ outside: SaidFigures | null
  /** What stands here with what is not kept here, less what the previous program says; null — it says nothing of it. */
  difference: SaidFigures; state: CompareState
}
/** What the entries make of an account: before the month and in it. */
export interface HereSum { account: string; manual: boolean; opening: string; debit: string; credit: string }
export interface KeptFigures extends SaidFigures { account: string; line: FigureLine }

const NOTHING = { opening: 0n, debit: 0n, credit: 0n }
const four = (sum: typeof NOTHING): FourFigures => ({ opening: text(sum.opening), debit: text(sum.debit), credit: text(sum.credit), closing: text(sum.opening + sum.debit - sum.credit) })
const said = (figures: SaidFigures) => FIGURES.some((one) => figures[one] !== null)

export function compareRows(chart: readonly Pick<ChartAccount, "code" | "name">[], sums: readonly HereSum[], kept: readonly KeptFigures[], tolerance: string | null): CompareRow[] {
  return COMPARED_ACCOUNTS.map((account): CompareRow => {
    const add = (some: readonly HereSum[]) => some.reduce((all, one) => ({ opening: all.opening + units(one.opening), debit: all.debit + units(one.debit), credit: all.credit + units(one.credit) }), NOTHING)
    const own = sums.filter((one) => one.account === account), byHand = own.filter((one) => one.manual)
    const line = (of: FigureLine): SaidFigures => { const found = kept.find((one) => one.account === account && one.line === of); return found ? { opening: found.opening, debit: found.debit, credit: found.credit, closing: found.closing } : UNSAID }
    const here = four(add(own)), manual = byHand.length ? four(add(byHand)) : null, there = line("said"), outside = OUTSIDE_ACCOUNTS.includes(account) ? line("outside") : null
    const difference = Object.fromEntries(FIGURES.map((one) => [one, there[one] === null ? null : text(units(here[one]) + units(outside?.[one] ?? "0") - units(there[one]))])) as SaidFigures
    const off = FIGURES.filter((one) => difference[one] !== null && units(difference[one]) !== 0n)
    const within = (left: bigint) => tolerance !== null && account === TOLERANCE_ACCOUNT && (left < 0n ? -left : left) <= units(tolerance)
    const thing = thingOf(account)
    return {
      account, name: chart.find((one) => one.code === account)?.name ?? "", thing, side: thing && OWED.includes(thing) ? "owes" : "has", here, manual, said: there, outside, difference,
      state: !said(there) ? "unsaid" : !off.length ? "agreed" : manual && off.every((one) => units(difference[one]!) === units(manual[one])) ? "manual" : off.every((one) => within(units(difference[one]!))) ? "tolerance" : "differs",
    }
  })
}
export const isEmptyRow = (row: Pick<CompareRow, "here" | "state">) => row.state === "unsaid" && FIGURES.every((one) => units(row.here[one]) === 0n)
/** What the signature counts: an account nothing stands on, here or there, is not compared. */
export function countCompared(rows: readonly CompareRow[]): { compared: number; agreed: number; differences: number; unsaid: number } {
  const real = rows.filter((row) => !isEmptyRow(row)), of = (...states: CompareState[]) => real.filter((row) => states.includes(row.state)).length
  return { compared: real.length, agreed: of("agreed", "tolerance", "manual"), differences: of("differs"), unsaid: of("unsaid") }
}
/** «Месяц сверен» without a word is for a month where everything agrees (rule D-8.7). */
export const needsReason = (rows: readonly CompareRow[]) => { const { differences, unsaid } = countCompared(rows); return differences + unsaid > 0 }

/** What is owed is read without a minus; a turnover is itself. */
export const shownAs = (row: Pick<CompareRow, "side">, figure: Figure, signed: string): string => (row.side === "owes" && (figure === "opening" || figure === "closing") ? text(-units(signed)) : text(units(signed)))
/** A figure typed into a row, as it is kept; "" — it is no longer said; null — not a number, or too large. */
export function readTyped(row: Pick<CompareRow, "side">, figure: Figure, typed: string): string | "" | null {
  const tidy = typed.trim().replace(/^[−–]/, "-")
  if (!tidy) return ""
  const number = readNumber(tidy.replace(/^-/, ""))
  if (number === null || units(number) > units(MAX_AMOUNT)) return null
  return shownAs(row, figure, `${tidy.startsWith("-") ? "-" : ""}${text(units(number))}`)
}

// The turnover sheet of the previous program

export interface SheetFigures { figures: (SaidFigures & { account: string })[]; /** Of the client's own accounts nobody has said what they are here (rule A-38). */ unknown: { account: string; name: string; closing: string }[] }
/**
 * The accounts of the comparison out of a turnover sheet: with three pairs of columns — the opening, the turnovers and the closing; with fewer — the closing alone.
 * An account of the client's own goes to ours by the table; several of them add up.
 */
export function readTurnovers(grid: readonly (readonly string[])[], table: readonly { theirs: string; ours: string }[]): SheetFigures | { problem: StatementProblem } {
  const read = readAccounts(grid)
  if ("problem" in read) return read
  const ours = new Map(table.map((one) => [one.theirs, one.ours])), sums = new Map<string, Record<Figure, bigint | null>>()
  const unknown: SheetFigures["unknown"] = []
  for (const { account, name, pairs } of read.accounts) {
    const end = pairs[pairs.length - 1], to = ours.get(account) ?? account
    if (!(COMPARED_ACCOUNTS as readonly string[]).includes(to)) {
      // «531.01.2» of the client is asked about; wages and capital are not of this comparison.
      if (end.debit !== end.credit && COMPARED_ACCOUNTS.some((one) => account.startsWith(`${one.split(".")[0]}.`))) unknown.push({ account, name, closing: text(end.debit - end.credit) })
      continue
    }
    const whole = pairs.length >= 3, [start, turn] = pairs.slice(-3)
    const had = sums.get(to) ?? { opening: whole ? 0n : null, debit: whole ? 0n : null, credit: whole ? 0n : null, closing: 0n }
    sums.set(to, { opening: whole && had.opening !== null ? had.opening + start.debit - start.credit : null, debit: whole && had.debit !== null ? had.debit + turn.debit : null, credit: whole && had.credit !== null ? had.credit + turn.credit : null, closing: (had.closing ?? 0n) + end.debit - end.credit })
  }
  return { figures: [...sums].map(([account, sum]) => ({ account, ...(Object.fromEntries(FIGURES.map((one) => [one, sum[one] === null ? null : text(sum[one])])) as SaidFigures) })), unknown }
}

// What a person sends

const place = { legalEntityId: z.string().min(1).max(64), month: z.string().regex(MONTH) }
const sum = z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/)
const compared = z.enum(COMPARED_ACCOUNTS)
const day = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
/** Figures by themselves; `whole` — the sheet of a file: what it does not name is no longer said. */
export const figuresSchema = z.object({
  ...place, whole: z.boolean().default(false),
  rows: z.array(z.object({ account: compared, line: z.enum(FIGURE_LINES), opening: sum.nullable(), debit: sum.nullable(), credit: sum.nullable(), closing: sum.nullable() }).strict().refine((row) => row.line === "said" || OUTSIDE_ACCOUNTS.includes(row.account))).max(40)
    .refine((rows) => new Set(rows.map((row) => `${row.account}|${row.line}`)).size === rows.length),
}).strict()
export type FiguresInput = z.infer<typeof figuresSchema>
export const compareActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sign"), ...place, fingerprint: z.string().length(64), reason: z.string().trim().max(500).default("") }).strict(),
  // «Состояние: Сдано», «Дата отправки», the sum (rule D-8.6); without a day the mark is taken off.
  z.object({ action: z.literal("filing"), ...place, filedOn: day.nullable(), amount: sum.nullable() }).strict().refine((one) => (one.filedOn === null) === (one.amount === null)),
  z.object({ action: z.literal("tolerance"), ...place, amount: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/) }).strict(),
  z.object({ action: z.literal("account"), ...place, theirs: z.string().trim().min(1).max(20), ours: compared.nullable() }).strict(),
])
export type CompareAction = z.infer<typeof compareActionSchema>
