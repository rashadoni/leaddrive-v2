/**
 * The balance sheet and the profit report in the official form (ERP card 047o; rules D-16.1–D-16.8): the forms of the rules Q-15, annexes 1 and 2, made of the entries
 * themselves. A line of the balance sheet is a two-digit section of the chart; a line of the profit report — the turnovers of the accounts of income and expense. Pure:
 * the screen, the printed sheet and the file take their rows from here.
 */
import { z } from "zod"
import type { AccountKind } from "@/lib/erp/chart"
import { SCALE, fromUnits, readNumber, toUnits } from "@/lib/erp/document-math"
import { MONTH } from "@/lib/erp/vat-offset"

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
export const nothing = (sum: string | null) => sum === null || !/[1-9]/.test(sum)

/** The lines by their sections: 1, 2 — what there is; 3 — whose own; 4, 5 — owed. */
export const BALANCE_SECTIONS = {
  1: ["10", "11", "12", "13", "14", "15", "16", "17", "18", "19"], 2: ["20", "21", "22", "23", "24"],
  3: ["30", "31", "32", "33", "34"], 4: ["40", "41", "42", "43", "44"], 5: ["50", "51", "52", "53", "54"],
} as const
export type Section = keyof typeof BALANCE_SECTIONS
export const BALANCE_LINES: readonly string[] = Object.values(BALANCE_SECTIONS).flat()
export const PROFIT_LINES = ["60", "70", "61", "71", "72", "73", "62", "63", "64", "81", "90"] as const
export const NATURE_LINES = ["growth", "materials", "staff", "wear", "other"] as const
/** Written by a person as they are spoken of — «расходы 78 400» — and taken off the profit. */
const TAKEN_OFF: readonly string[] = ["70", "71", "72", "73", "90"]
export const isTakenOff = (line: string) => TAKEN_OFF.includes(line)
export type Sums = Readonly<Record<string, string>>

const isAsset = (section: string) => section[0] === "1" || section[0] === "2"
/**
 * Which line a balance stands in (rule D-16.1): its section, or — where a debt has turned over — the other side: a buyer who has paid too much is owed to, a tax
 * paid too much is ours. A contra account (the wear, the correction of doubtful debts) is passive by itself and lowers its own line. null — no line: the helper account.
 */
export function lineOf(code: string, kind: AccountKind | null, debitLessCredit: bigint): string | null {
  const section = code.slice(0, 2)
  if (/^[6-9]/.test(section)) return "34"
  if (!BALANCE_LINES.includes(section)) return null
  if (isAsset(section)) {
    if (debitLessCredit >= 0n || kind === "P" || !/^(17|18|19|21|23|24)$/.test(section)) return section
    return section[0] === "1" ? "44" : "54"
  }
  if (/^[45]/.test(section) && debitLessCredit > 0n) return section[0] === "4" ? "19" : "24"
  return section
}

/** What an account keeps of one side: with whom, by which contract; "" — nobody has said. */
export interface AccountPiece { code: string; party: string; contract: string; /** The debit less the credit. */ sum: string }
/** What nobody is named for goes against the other side first: a payment without a contract is not a debt of its own. */
function offset(named: readonly bigint[], loose: bigint): bigint[] {
  const left = [...named]
  let rest = loose
  for (let index = 0; index < left.length && rest !== 0n; index += 1) {
    if (left[index] === 0n || left[index] > 0n === rest > 0n) continue
    const size = (one: bigint) => (one < 0n ? -one : one), taken = size(left[index]) < size(rest) ? -left[index] : rest
    left[index] += taken; rest -= taken
  }
  return rest === 0n ? left : [...left, rest]
}
/**
 * What stands on accounts of settlements, each by itself (rule D-16.1): one buyer's advance does not pay another's debt, nor the debt of another contract. What nobody is
 * named for goes against the other side first.
 */
export function standings(pieces: readonly AccountPiece[]): AccountPiece[] {
  const accounts = new Map<string, Map<string, Map<string, bigint>>>()
  for (const { code, party, contract, sum } of pieces) {
    const parties = accounts.get(code) ?? accounts.set(code, new Map()).get(code)!, own = parties.get(party) ?? parties.set(party, new Map()).get(party)!
    own.set(contract, (own.get(contract) ?? 0n) + units(sum))
  }
  return [...accounts].flatMap(([code, parties]) => {
    const named = [...parties].filter(([party]) => party !== "").flatMap(([party, own]) => {
      const contracts = [...own.keys()].filter((key) => key !== "")
      return offset(contracts.map((key) => own.get(key)!), own.get("") ?? 0n).map((sum, index) => ({ party, contract: contracts[index] ?? "", sum }))
    })
    const all = offset(named.map((one) => one.sum), [...(parties.get("")?.values() ?? [])].reduce((every, sum) => every + sum, 0n))
    return all.map((sum, index) => ({ code, party: named[index]?.party ?? "", contract: named[index]?.contract ?? "", sum: money(sum) }))
  })
}
/** The same by account, as two: what is owed to us and what we owe. */
export function bothSides(pieces: readonly AccountPiece[]): Map<string, { owed: string; owing: string }> {
  const sides = new Map<string, { owed: bigint; owing: bigint }>()
  for (const { code, sum } of standings(pieces)) {
    const own = sides.get(code) ?? sides.set(code, { owed: 0n, owing: 0n }).get(code)!, stands = units(sum)
    if (stands > 0n) own.owed += stands
    else own.owing += stands
  }
  return new Map([...sides].map(([code, own]) => [code, { owed: money(own.owed), owing: money(own.owing) }]))
}

/** Paid to a supplier above what was due: an advance for what is to come (line 24), or his debt, when it is asked back (line 21; the rules of accounts, 26.9). */
export interface Prepaid { counterpartyId: string; contractId: string; name: string; contract: string; sum: string; /** A person has said it is asked back. */ refund: boolean }
export const REFUND_LINE = "21"
export const isSupplierAccount = (code: string) => /^(531|243)/.test(code)

export interface AccountBalance { code: string; name: string; kind: AccountKind | null; /** The debit less the credit. */ sum: string; /** The line it was put in by a person's word. */ line?: string }
/** What a line is made of: an account of three digits; "result" — income and expense that have not been carried away yet. */
export interface LinePart { account: string; name: string; sum: string }
export interface Balance { lines: Sums; parts: Readonly<Record<string, LinePart[]>>; /** The credit left on the helper account «000»: the capital nobody has named (rule D-16.5). */ capital: string; /** Accounts without a line. */ stray: { code: string; name: string; sum: string }[] }

export function balanceOf(accounts: readonly AccountBalance[]): Balance {
  const lines: Record<string, bigint> = Object.fromEntries(BALANCE_LINES.map((line) => [line, 0n]))
  const parts = new Map<string, Map<string, { name: string; sum: bigint }>>()
  const nameOf = new Map(accounts.map((one) => [one.code, one.name]))
  const stray: Balance["stray"] = []
  let capital = 0n
  for (const one of accounts) {
    const sum = units(one.sum)
    if (sum === 0n) continue
    if (one.code === "000") { capital -= sum; continue }
    // An off-balance account stands in no line and owes none.
    if (one.code.startsWith("0")) continue
    const line = one.line ?? lineOf(one.code, one.kind, sum)
    if (line === null) { stray.push({ code: one.code, name: one.name, sum: one.sum }); continue }
    const shown = isAsset(line) ? sum : -sum, account = /^[6-9]/.test(one.code) ? "result" : one.code.split(".")[0]
    lines[line] += shown
    const own = parts.get(line) ?? parts.set(line, new Map()).get(line)!, stood = own.get(account)
    own.set(account, { name: nameOf.get(account) ?? stood?.name ?? one.name, sum: (stood?.sum ?? 0n) + shown })
  }
  return {
    lines: Object.fromEntries(Object.entries(lines).map(([line, sum]) => [line, money(sum)])), capital: money(capital), stray,
    parts: Object.fromEntries([...parts].map(([line, own]) => [line, [...own].filter(([, one]) => one.sum !== 0n).sort(([a], [b]) => (a < b ? -1 : 1)).map(([account, one]) => ({ account, name: one.name, sum: money(one.sum) }))])),
  }
}

/** Entries by their two accounts. */
export interface Pair { debit: string; credit: string; amount: string }
/** To 801 at the end of a month; straight to 34 — what stood from a year nobody closed here (card 047l). */
const isCarry = ({ debit, credit }: Pair) => /^(80|34)/.test(debit) || /^(80|34)/.test(credit)
/** The VAT inside a revenue is nobody's income (rule C-01a). */
const INSIDE_VAT = "701.05.1"
function profitLine(account: string): string | null {
  if (account === INSIDE_VAT) return "60"
  const section = account.slice(0, 2)
  if (/^(60|70|61|71|72|73|81|90)$/.test(section)) return section
  return ({ 62: "62", 74: "62", 63: "63", 75: "63", 64: "64", 76: "64" } as Record<string, string>)[section] ?? null
}
/** What each line adds to the profit: income above nothing, expense below it (rule D-16.2). What the closing carries to 801 is no turnover of the year. */
export function profitOf(pairs: readonly Pair[]): { lines: Sums; parts: Readonly<Record<string, LinePart[]>> } {
  const lines: Record<string, bigint> = Object.fromEntries(PROFIT_LINES.map((line) => [line, 0n])), parts = new Map<string, bigint>()
  for (const pair of pairs) {
    if (isCarry(pair)) continue
    const sum = units(pair.amount)
    for (const [account, adds] of [[pair.debit, -sum], [pair.credit, sum]] as const) {
      const line = profitLine(account)
      if (!line) continue
      lines[line] += adds
      const key = `${line}|${account.split(".")[0]}`
      parts.set(key, (parts.get(key) ?? 0n) + adds)
    }
  }
  const byLine: Record<string, LinePart[]> = {}
  for (const [key, sum] of [...parts].sort(([a], [b]) => (a < b ? -1 : 1))) if (sum !== 0n) { const [line, account] = key.split("|"); (byLine[line] ??= []).push({ account, name: "", sum: money(sum) }) }
  return { lines: Object.fromEntries(Object.entries(lines).map(([line, sum]) => [line, money(sum)])), parts: byLine }
}

/** «Sair əməliyyat xərcləri» (73) have a line of their own in the form by nature, beside «Digər əməliyyat xərcləri»: they are not told twice. */
const EXPENSE = /^7[0-2]/
const spends = (account: string) => EXPENSE.test(account) && account !== INSIDE_VAT
const OUTPUT = /^20[24]/
/**
 * The expenses of the year by what they are (rule D-16.7). What went into the workshop is counted when it is spent, so the growth of what is made and of what is not
 * finished is taken off; whatever is neither material, people nor wear is the rest, and the whole is the cost of sales, the selling and the office of the report.
 * A product written off or found goes by the other income and expense: nothing was made or used up in the work.
 */
export function natureOf(pairs: readonly Pair[]): Sums {
  let whole = 0n, growth = 0n
  const own = { materials: 0n, staff: 0n, wear: 0n }
  const nature = (account: string): keyof typeof own | null => (/^20[13567]/.test(account) ? "materials" : /^(533|522)/.test(account) ? "staff" : /^(102|112)/.test(account) ? "wear" : null)
  for (const pair of pairs) {
    if (isCarry(pair)) continue
    const sum = units(pair.amount), { debit, credit } = pair
    if (OUTPUT.test(debit) && /^(6|73)/.test(credit) || OUTPUT.test(credit) && /^(6|73)/.test(debit)) continue
    if (spends(debit)) whole += sum
    if (spends(credit)) whole -= sum
    if (credit !== "000" && OUTPUT.test(debit)) growth += sum
    if (debit !== "000" && OUTPUT.test(credit)) growth -= sum
    const [into, outOf] = [spends(debit) || OUTPUT.test(debit), spends(credit) || OUTPUT.test(credit)]
    if (into && !outOf) { const kind = nature(credit); if (kind) own[kind] += sum }
    if (outOf && !into) { const kind = nature(debit); if (kind) own[kind] -= sum }
  }
  return { growth: money(growth), materials: money(own.materials), staff: money(own.staff), wear: money(own.wear), other: money(whole + growth - own.materials - own.staff - own.wear) }
}

export const addSums = (a: Sums, b: Sums): Sums => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => [key, money(units(a[key] ?? "0") + units(b[key] ?? "0"))]))
/** The words of a person as the report counts them: an expense is taken off. */
export const typedProfit = (said: Sums): Sums => Object.fromEntries(PROFIT_LINES.map((line) => [line, money((isTakenOff(line) ? -1n : 1n) * units(said[line] ?? "0"))]))

// The rows of the forms

export type RowKind = "head" | "group" | "line" | "total" | "grand"
export interface FormRow { key: string; kind: RowKind; /** «Bölmə №». */ code: string; /** null — a heading, or a year nobody has told. */ now: string | null; before: string | null }
const total = (sums: Sums | null, lines: readonly string[]): string | null => sums && money(lines.reduce((all, line) => all + units(sums[line] ?? "0"), 0n))
type Two = { now: Sums | null; before: Sums | null }

const ASSETS = [...BALANCE_SECTIONS[1], ...BALANCE_SECTIONS[2]], DEBTS = [...BALANCE_SECTIONS[4], ...BALANCE_SECTIONS[5]], SOURCES = [...BALANCE_SECTIONS[3], ...DEBTS]
export const balanceTotals = (sums: Sums) => ({ assets: total(sums, ASSETS)!, own: total(sums, BALANCE_SECTIONS[3])!, debts: total(sums, DEBTS)!, sources: total(sums, SOURCES)! })
/** Assets less capital and debts: nothing, when the sheet is right (rule D-16.3). */
export const unevenBy = (sums: Sums): string => { const { assets, sources } = balanceTotals(sums); return money(units(assets) - units(sources)) }

export function balanceRows({ now, before }: Two): FormRow[] {
  const row = (key: string, kind: RowKind, code: string, lines?: readonly string[]): FormRow => ({ key, kind, code, now: lines ? total(now, lines) : null, before: lines ? total(before, lines) : null })
  const section = (one: Section) => [row(`s${one}`, "group", String(one)), ...BALANCE_SECTIONS[one].map((line) => row(line, "line", line, [line])), row(`t${one}`, "total", "", BALANCE_SECTIONS[one])]
  return [
    row("assets", "head", ""), ...section(1), ...section(2), row("tA", "grand", "", ASSETS),
    row("sources", "head", ""), ...section(3), ...section(4), ...section(5), row("tL", "total", "", DEBTS), row("tP", "grand", "", SOURCES),
  ]
}

const CODES: Record<string, string> = { "61": "61, 73", "73": "73, 61", "62": "62, 74", "63": "63, 75", "64": "64, 76" }
export const PROFIT_STEPS = { gross: ["60", "70"], operating: ["60", "70", "61", "71", "72", "73", "62"], beforeTax: ["60", "70", "61", "71", "72", "73", "62", "63", "64", "81"], net: PROFIT_LINES } as const
export const netOf = (sums: Sums): string => total(sums, PROFIT_LINES)!
export function profitRows({ now, before }: Two): FormRow[] {
  const line = (key: string): FormRow => ({ key, kind: "line", code: CODES[key] ?? key, now: total(now, [key]), before: total(before, [key]) })
  const step = (key: keyof typeof PROFIT_STEPS, kind: RowKind = "total", code = ""): FormRow => ({ key, kind, code, now: total(now, PROFIT_STEPS[key]), before: total(before, PROFIT_STEPS[key]) })
  const net = step("net", "grand", "341"), none = (key: string): FormRow => ({ key, kind: "line", code: "", now: now && "0.00", before: before && "0.00" })
  const owners = (key: string): FormRow => ({ ...net, key, kind: "line", code: "" })
  return [
    line("60"), line("70"), step("gross"), line("61"), line("71"), line("72"), line("73"), line("62"), step("operating"), line("63"), line("64"), line("81"), step("beforeTax"), line("90"), net,
    // The books are of one company: it has no other owners of its profit, and nothing is revalued in them.
    none("minority"), owners("owners"), none("otherIncome"), { ...net, key: "comprehensive", kind: "total", code: "" }, none("minorityAll"), owners("ownersAll"),
  ]
}
/** «Xərclərin xüsusiyyətləri üzrə təsnifat»: the growth is taken off the expenses. */
export function natureRows({ now, before }: Two): FormRow[] {
  const less = (sums: Sums | null) => sums && money(-units(sums.growth ?? "0"))
  const line = (key: string): FormRow => ({ key, kind: "line", code: "", now: total(now, [key]), before: total(before, [key]) })
  const all = (sums: Sums | null) => sums && money(units(total(sums, ["materials", "staff", "wear", "other"])!) - units(sums.growth ?? "0"))
  return [
    { key: "growth", kind: "line", code: "", now: less(now), before: less(before) }, { key: "capitalized", kind: "line", code: "", now: now && "0.00", before: before && "0.00" },
    line("materials"), line("staff"), line("wear"), line("other"), { key: "expenses", kind: "grand", code: "", now: all(now), before: all(before) },
  ]
}
/** The other form of annex 2, «xərclərin xarakteri üzrə»: the same year, its expenses by what they are. Its net profit is the net profit of the first (rule D-16.7). */
export function profitByNatureRows(profit: Two, nature: Two): FormRow[] {
  const spent = ["materials", "staff", "wear", "other"] as const
  const join = (sums: Sums | null, kinds: Sums | null): Sums | null => {
    if (!sums || !kinds) return null
    const less = Object.fromEntries(spent.map((key) => [key, money(-units(kinds[key] ?? "0"))]))
    return { ...sums, ...less, growth: money(units(kinds.growth ?? "0")), capitalized: "0.00" }
  }
  const now = join(profit.now, nature.now), before = join(profit.before, nature.before)
  const own = ["60", "61", "growth", "capitalized", ...spent, "73", "62"]
  const steps: Record<string, readonly string[]> = { operating: own, beforeTax: [...own, "63", "64", "81"], net: [...own, "63", "64", "81", "90"] }
  const rows = profitRows({ now, before }).filter((row) => !["70", "gross", "71", "72"].includes(row.key))
  const after = (key: string) => rows.findIndex((row) => row.key === key) + 1
  rows.splice(after("61"), 0, ...["growth", "capitalized", ...spent].map((key): FormRow => ({ key, kind: "line", code: "", now: total(now, [key]), before: total(before, [key]) })))
  const net = { now: total(now, steps.net), before: total(before, steps.net) }
  return rows.map((row) => (row.key in steps ? { ...row, now: total(now, steps[row.key]), before: total(before, steps[row.key]) } : ["owners", "comprehensive", "ownersAll"].includes(row.key) ? { ...row, ...net } : row))
}
/** The screen leaves out a line that has nothing in either year; the paper never does. */
export const isEmptyRow = (row: FormRow) => row.kind === "line" && nothing(row.now) && nothing(row.before)

// The view

export const FORM_STEPS = ["month", "capital", "before", "earlier", "details", "waiting", "stray", "helper"] as const
export type FormStep = (typeof FORM_STEPS)[number]
export interface FormsHead { voen: string; name: string; activity: string; ownership: string; address: string; email: string; director: string; accountant: string }
export interface FormsView {
  legalEntityId: string; head: FormsHead
  /** The last month taken in; the balance is of its last day, the profit since January. */ month: string; day: string
  /** The first month of the books; null — there are none. */ begins: string | null
  balance: Two; profit: Two; nature: Two
  parts: { balance: Balance["parts"]; profit: Balance["parts"] }
  /** What is still to be done before the report is given to anybody (rule D-16.6). */ steps: FormStep[]
  closing: "done" | "repeat" | "open" | "uncounted"
  /** The suppliers who were paid above what was due, by contract. */ prepaid: Prepaid[]
  capital: { sum: string; day: string } | null
  /** What still stands on «000» after the capital was named: no capital, but a balance somebody has missed. The debit less the credit. */ helper: string | null
  waiting: number
  stray: Balance["stray"]
  /** What a person has written: the balance of last year's end, the year before, the part of this year before the books. */ typed: { before: TypedYear | null; earlier: TypedYear | null }
  /** Which of them the books have by themselves. */ own: { balance: boolean; profit: boolean; thisYear: boolean }
}
export interface TypedYear { balance: Sums | null; profit: Sums | null; nature: Sums | null }

/** A sum as a person writes it; "" — nothing. null — no sum. */
export function sumIn(text: string): string | null {
  const tidy = text.trim().replace(/^[−–]/, "-")
  if (!tidy) return "0"
  const number = readNumber(tidy.replace(/^-/, ""))
  return number === null || !/^\d{1,12}(\.\d{1,2})?$/.test(number) ? null : `${tidy.startsWith("-") && /[1-9]/.test(number) ? "-" : ""}${number}`
}
const amount = z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/)
const figures = <L extends string>(lines: readonly L[]) => z.record(z.string(), amount).refine((said) => Object.keys(said).every((line) => (lines as readonly string[]).includes(line)))
const legalEntityId = z.string().min(1).max(64), short = z.string().trim().max(200)
export const formsActionSchema = z.discriminatedUnion("action", [
  /** `month` — of the report: last year is the one before it. The balance is asked only where the books have none. */
  z.object({ action: z.literal("before"), legalEntityId, month: z.string().regex(MONTH), balance: figures(BALANCE_LINES).optional(), profit: figures(PROFIT_LINES).optional(), nature: figures(NATURE_LINES).optional() }).strict(),
  z.object({ action: z.literal("earlier"), legalEntityId, month: z.string().regex(MONTH), profit: figures(PROFIT_LINES), nature: figures(NATURE_LINES).optional() }).strict(),
  z.object({ action: z.literal("details"), legalEntityId, activity: short, ownership: short, email: z.union([z.literal(""), z.string().trim().email().max(200)]) }).strict(),
  /** `sum` — what the screen has shown as the capital; `nominal` — how much of it the founders put in. */
  z.object({ action: z.literal("capital"), legalEntityId, month: z.string().regex(MONTH), sum: amount, nominal: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/), key: z.string().min(8).max(100) }).strict(),
  /** Of what a supplier holds above his bills: asked back, or an advance again — from the month of the report on. */
  z.object({ action: z.literal("refund"), legalEntityId, month: z.string().regex(MONTH), counterpartyId: z.string().min(1).max(64), contractId: z.string().max(64), back: z.boolean() }).strict(),
])
export type FormsAction = z.infer<typeof formsActionSchema>

/** The two entries of the capital (rule D-16.5): what the founders put in, and what was earned — or lost — before the books. */
export function capitalLines(sum: string, nominal: string): { debit: string; credit: string; amount: string }[] {
  const put = units(nominal), rest = units(sum) - put
  return [
    ...(put > 0n ? [{ debit: "000", credit: "301.09", amount: money(put) }] : []),
    ...(rest > 0n ? [{ debit: "000", credit: "343", amount: money(rest) }] : rest < 0n ? [{ debit: "343", credit: "000", amount: money(-rest) }] : []),
  ]
}
/** Which month the reports open on: until the end of April — December, the year that is to be reported; then the month that goes. */
export const usualMonth = (today: string) => (Number(today.slice(5, 7)) <= 4 ? `${Number(today.slice(0, 4)) - 1}-12` : today.slice(0, 7))
