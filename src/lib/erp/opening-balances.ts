/**
 * «Помощник ввода остатков» — «Qalıqların daxil edilməsi köməkçisi» (ERP card 042; rules A-77–A-81, A-83–A-86, CH-08): what an organization
 * had and owed on the evening before its books begin. Pure: the sections and what each of their rows is made of, which side of an
 * account is entered, what the two ticks do to the VAT, the table by the chart of accounts and its two totals. Read by the screen and
 * the server alike.
 */
import { z } from "zod"
import { groupCodes } from "@/lib/erp/account-rules"
import type { ChartAccount } from "@/lib/erp/chart"
import { CURRENCIES } from "@/lib/erp/currency"
import { MAX_AMOUNT, SCALE, fromUnits, readNumber, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_LIMITS, type DocumentState } from "@/lib/erp/documents"
import { ITEM_KINDS, type ItemKind } from "@/lib/erp/nomenclature"
import { vatInside, VAT_KINDS, type VatKind } from "@/lib/erp/payments"

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)

// The day

/** «Дата ввода остатков»: the last day of a month, for the VAT is counted by whole months (rules A-77, A-77a). */
export const isMonthEnd = (day: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const at = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day && new Date(at.getTime() + 86_400_000).getUTCDate() === 1
}
export const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
export const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
/** The documents of the balances stand on the last second of the day (rule A-86). */
export const openingMoment = (day: string) => `${day}T23:59:59`
/** The first days offered to begin on: the start of the year that is nearer, and the months about today. */
export function offeredStarts(today: string): string[] {
  const [year, month] = today.split("-").map(Number)
  const first = (by: number) => new Date(Date.UTC(year, month - 1 + by, 1)).toISOString().slice(0, 10)
  const january = month >= 7 ? `${year + 1}-01-01` : `${year}-01-01`
  return [...new Set([january, first(0), first(1), first(2)])].slice(0, 3).sort()
}

// The sections

/** «Uçot bölümü» of the document. The goods have a document of their own (card 017) and are not among these. */
export const OPENING_SECTIONS = ["suppliers", "customers", "vat", "advances_vat", "sales_vat", "money", "budget"] as const
export type OpeningSection = (typeof OPENING_SECTIONS)[number]
export const isOpeningSection = (text: string): text is OpeningSection => (OPENING_SECTIONS as readonly string[]).includes(text)
/** The sections whose rows each stand on a document of settlement (rules A-79, A-80). */
export const WITH_SETTLEMENT: readonly OpeningSection[] = ["suppliers", "customers", "vat", "advances_vat", "sales_vat"]
export const DEBT_SECTIONS = ["suppliers", "customers"] as const
export type DebtSection = (typeof DEBT_SECTIONS)[number]
export const isDebtSection = (section: string): section is DebtSection => section === "suppliers" || section === "customers"
/** The rows of the VAT that go with the rows of debts: of a supplier's invoice «VAT is still to be taken», of a buyer's advance its VAT in the budget. */
export const VAT_OF_DEBTS: Readonly<Record<DebtSection, "vat" | "advances_vat">> = { suppliers: "vat", customers: "advances_vat" }
/** Whose settlements a section keeps. */
export const sideOfSection = (section: OpeningSection): "supplier" | "customer" => (section === "suppliers" || section === "vat" ? "supplier" : "customer")

export type DebtKind = "debt" | "advance"
/** Which side of the account a row is entered on (rules A-79, A-83): 531 and 543 the credit, 211 and 243 the debit; the other is not asked for. */
export const enteredSide = (section: DebtSection, kind: DebtKind): "debit" | "credit" => ((section === "suppliers") === (kind === "debt") ? "credit" : "debit")
/** «Вспомогательный счёт» every balance stands against. */
export const HELPER_ACCOUNT = "000"
export const ADVANCES_VAT_ACCOUNT = "217.АВ"
export const BUDGET_ACCOUNT = "521.02"
export const BUDGET_KINDS = ["tax", "interest", "fine"] as const
export type BudgetKind = (typeof BUDGET_KINDS)[number]
/** «Вид платежа в бюджет» as it stands under the account, in the language of the chart itself. */
export const BUDGET_KIND_NAMES: Readonly<Record<string, string>> = { tax: "Vergi", interest: "Faiz", fine: "Maliyyə sanksiyası" }

/**
 * What a balance of settlements tells the VAT (rules A-83, A-85): «Сумма включает НДС (18 %)» takes 18/118 out of it, «Это полная оплата НДС» calls the
 * whole of it VAT, and without either it is all without VAT — whatever «Вид списания оплаты» says.
 */
export function vatOfBalance(row: { amount: string; includesVat: boolean; wholeVat: boolean }): { net: string; vat: string } {
  const vat = row.wholeVat ? row.amount : row.includesVat ? vatInside(row.amount, "18") : "0.00"
  return { net: text(units(row.amount) - units(vat)), vat: text(units(vat)) }
}
/** The VAT of a sum without it: 5 000,00 → 900,00 (rule A-83). */
export const vatOn = (net: string, rate: string): string => (rate === "18" ? text((units(net) * 18n * 2n + 100n) / 200n) : "0.00")
/** The VAT of an advance: 18/118 of the sum, 1 000,00 → 152,54 (rules A-84, A-85). */
export const vatOfAdvance = (amount: string): string => vatInside(amount, "18")

// The rows

export interface OpeningLine {
  /** «Документ расчётов» of the row: the program makes it (rule A-80); null — the row is new. */
  settlementDocumentId: string | null
  debtKind: DebtKind | null
  counterpartyId: string | null; contractId: string | null
  paperNumber: string; paperDate: string | null
  vatKind: VatKind | null; includesVat: boolean; wholeVat: boolean
  itemKind: ItemKind | null; vatAccount: string | null; vatRate: string | null
  /** The balance; of the VAT — «без НДС», of the VAT of an advance — the whole advance. */
  amount: string; vat: string
  place: "cash" | "bank" | "owed" | "overpaid" | null; bankAccountId: string | null; budgetKind: BudgetKind | null
  takesPaymentId: string | null
  /** What the balance is in, "" — manats, and how much of it (card 047q, rules D-13.10, D-13.11); `amount` stays in manats, by the rate or as the previous program had it. */
  currency: string; currencyAmount: string
  /** Said by the simple look alone: the VAT of this row has a row of its own in the section of the VAT. */
  vatWaits?: boolean
}
export const NEW_LINE: OpeningLine = {
  settlementDocumentId: null, debtKind: null, counterpartyId: null, contractId: null, paperNumber: "", paperDate: null, vatKind: null, includesVat: false, wholeVat: false,
  itemKind: null, vatAccount: null, vatRate: null, amount: "0.00", vat: "0.00", place: null, bankAccountId: null, budgetKind: null, takesPaymentId: null, currency: "", currencyAmount: "0.00",
}

export type LineField = "counterpartyId" | "contractId" | "amount" | "currencyAmount" | "vat" | "paperNumber" | "paperDate" | "vatKind" | "vatAccount" | "itemKind" | "bankAccountId" | "place"
export type LineProblem = { line: number; field: LineField; problem: "required" | "later" | "twice" | "whole" }
/** What keeps the document of a section from being posted, row by row. `on` — the day of the balances: a paper of a later day is no debt of that day. */
export function openingProblems(section: OpeningSection, lines: readonly OpeningLine[], on: string): LineProblem[] {
  const seen = new Set<string>()
  return lines.flatMap((line, index) => {
    const row = index + 1
    const need = (field: LineField, there: unknown): LineProblem[] => (there ? [] : [{ line: row, field, problem: "required" }])
    const problems: LineProblem[] = []
    if (WITH_SETTLEMENT.includes(section)) problems.push(...need("counterpartyId", line.counterpartyId), ...(line.counterpartyId ? need("contractId", line.contractId) : []))
    // Without the sum in currency its manats are not asked for too.
    const noCurrency = Boolean(line.currency) && units(line.currencyAmount) === 0n
    if (noCurrency) problems.push({ line: row, field: "currencyAmount", problem: "required" })
    if (line.paperDate && line.paperDate > on) problems.push({ line: row, field: "paperDate", problem: "later" })
    switch (section) {
      case "suppliers": case "customers":
        // «Вид списания оплаты» is asked of every row, as in the program (rule A-83).
        problems.push(...need("vatKind", line.vatKind), ...need("amount", units(line.amount) > 0n || noCurrency))
        break
      case "vat": problems.push(...need("itemKind", line.itemKind), ...need("vatAccount", line.vatAccount), ...need("vat", units(line.vat) > 0n)); break
      case "advances_vat": problems.push(...need("vatAccount", line.vatAccount), ...need("amount", units(line.amount) > 0n)); break
      // Without the number and the day of the invoice the program does not post it (rule A-85).
      case "sales_vat": problems.push(...need("itemKind", line.itemKind), ...need("paperNumber", line.paperNumber), ...need("paperDate", line.paperDate), ...need("amount", units(line.amount) > 0n)); break
      case "money": {
        problems.push(...need("place", line.place), ...(line.place === "bank" ? need("bankAccountId", line.bankAccountId) : []), ...need("amount", units(line.amount) > 0n || noCurrency))
        const place = `${line.place}|${line.bankAccountId ?? ""}`
        if (line.place && seen.has(place)) problems.push({ line: row, field: "place", problem: "twice" })
        seen.add(place)
        break
      }
      case "budget": problems.push(...need("place", line.place), ...need("amount", units(line.amount) > 0n)); break
    }
    return problems
  })
}

/** The sum of a section as the tiles and the button say it: of the VAT — the VAT itself. */
export const lineSum = (section: OpeningSection, line: Pick<OpeningLine, "amount" | "vat">): string => (section === "vat" || section === "advances_vat" ? line.vat : line.amount)
export const sectionTotal = (section: OpeningSection, lines: readonly Pick<OpeningLine, "amount" | "vat">[]): string => text(lines.reduce((sum, line) => sum + units(lineSum(section, line)), 0n))
/** How much of each currency stands in the rows, the usual ones first; manats are not among them. */
export function currencyTotals(lines: readonly Pick<OpeningLine, "currency" | "currencyAmount">[]): { currency: string; sum: string }[] {
  return CURRENCIES.flatMap((currency) => { const own = lines.filter((line) => line.currency === currency); return own.length ? [{ currency, sum: totalOf(own.map((line) => line.currencyAmount)) }] : [] })
}
export const totalOf = (sums: readonly string[]): string => text(sums.reduce((sum, one) => sum + units(one), 0n))

/**
 * The rows of the VAT after the debts of the simple look were written: a row that says so gets its own, by its sum; one that says no
 * loses it. A row of the VAT whose debt did not change stays as the accountant wrote it, and so does every row of another document.
 */
export function vatRowsAfter(
  section: DebtSection, vat: readonly OpeningLine[], debts: readonly (OpeningLine & { settlementDocumentId: string })[], before: readonly OpeningLine[], accountOf: (itemKind: ItemKind) => string,
): OpeningLine[] {
  const now = new Map(debts.map((one) => [one.settlementDocumentId, one]))
  const was = new Map(before.flatMap((one) => (one.settlementDocumentId ? [[one.settlementDocumentId, one] as const] : [])))
  const same = (id: string) => { const [a, b] = [was.get(id), now.get(id)]; return Boolean(a && b && units(a.amount) === units(b.amount) && a.includesVat === b.includesVat && a.wholeVat === b.wholeVat) }
  const changed = new Set<string>()
  const kept = vat.flatMap((row): OpeningLine[] => {
    const id = row.settlementDocumentId ?? ""
    const debt = now.get(id)
    if (!debt) return was.has(id) ? [] : [row]
    if (debt.vatWaits === false) return []
    const whose = { counterpartyId: debt.counterpartyId, contractId: debt.contractId, paperNumber: debt.paperNumber, paperDate: debt.paperDate }
    if (debt.vatWaits === undefined || same(id)) return [{ ...row, ...whose }]
    // Of an invoice of goods and services the VAT stood on two accounts: with another sum it is one row again.
    if (changed.has(id)) return []
    changed.add(id)
    return [{ ...row, ...whose, ...sums(section, debt) }]
  })
  const there = new Set(kept.map((row) => row.settlementDocumentId))
  return [...kept, ...debts.filter((debt) => debt.vatWaits && !there.has(debt.settlementDocumentId) && units(vatOfBalance(debt).vat) > 0n).map((debt): OpeningLine => ({
    ...NEW_LINE, settlementDocumentId: debt.settlementDocumentId, counterpartyId: debt.counterpartyId, contractId: debt.contractId, paperNumber: debt.paperNumber, paperDate: debt.paperDate,
    vatRate: "18", ...(section === "suppliers" ? { itemKind: "goods" as const, vatAccount: accountOf("goods") } : { vatAccount: ADVANCES_VAT_ACCOUNT }), ...sums(section, debt),
  }))]
}
const sums = (section: DebtSection, debt: OpeningLine) => { const { net, vat } = vatOfBalance(debt); return section === "suppliers" ? { amount: net, vat } : { amount: debt.amount, vat } }

// The table by the chart of accounts

/** «Счёт», «Наименование», «Сальдо Дт», «Сальдо Кт» (rule A-78): what was entered stands on its account and on every group above it. */
export interface AssistantRow { code: string; name: string; debit: string; credit: string; group: boolean; depth: number; section: OpeningSection | "goods" | null }
export function assistantTable(chart: readonly ChartAccount[], entered: readonly { account: string; debit: string; credit: string }[]): AssistantRow[] {
  const accounts = chart.filter((one) => !one.offBalance && one.code !== HELPER_ACCOUNT)
  const parent = new Map(accounts.map((one) => [one.code, one.parentCode]))
  const groups = groupCodes(chart)
  const sum = new Map<string, { debit: bigint; credit: bigint }>()
  for (const one of entered) {
    for (let code: string | undefined = one.account, steps = 0; code && steps < 9; code = parent.get(code), steps += 1) {
      const held = sum.get(code) ?? { debit: 0n, credit: 0n }
      sum.set(code, { debit: held.debit + units(one.debit), credit: held.credit + units(one.credit) })
    }
  }
  const depth = (code: string): number => { const up = parent.get(code); return up && parent.has(up) ? depth(up) + 1 : 0 }
  return accounts.map((one) => ({ code: one.code, name: one.name, group: groups.has(one.code), depth: depth(one.code), section: sectionOfAccount(one.code), ...said(sum.get(one.code)) }))
}
const said = (held?: { debit: bigint; credit: bigint }) => ({ debit: text(held?.debit ?? 0n), credit: text(held?.credit ?? 0n) })
/** «Итого (баланс)»: the two totals; that they differ is said and stops nothing (rule A-78). */
export function assistantTotals(entered: readonly { debit: string; credit: string }[]): { debit: string; credit: string; difference: string } {
  const debit = entered.reduce((sum, one) => sum + units(one.debit), 0n), credit = entered.reduce((sum, one) => sum + units(one.credit), 0n)
  return { debit: text(debit), credit: text(credit), difference: text(debit - credit) }
}
/** «Ввести остатки по счёту»: which document an account is entered by; null — an account the first version has no document for. */
export function sectionOfAccount(code: string): OpeningSection | "goods" | null {
  if (/^(20[1-7])(\.|$)/.test(code)) return "goods"
  if (/^(531|243)(\.|$)/.test(code)) return "suppliers"
  if (/^(211|543)(\.|$)/.test(code)) return "customers"
  if (/^241\./.test(code)) return "vat"
  if (code === ADVANCES_VAT_ACCOUNT) return "advances_vat"
  if (/^22[1-4](\.|$)/.test(code)) return "money"
  return code === BUDGET_ACCOUNT ? "budget" : null
}

// What a person writes

const id = z.string().trim().min(1).max(64)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => { const at = new Date(`${value}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value })
const sum = z.string().max(40).transform((value, ctx) => {
  const read = value.trim() ? readNumber(value) : "0"
  if (read === null || units(read) > units(MAX_AMOUNT)) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "sum" }); return z.NEVER }
  return text(units(read))
})
export const openingLineSchema = z.object({
  settlementDocumentId: id.nullable().default(null), debtKind: z.enum(["debt", "advance"]).nullable().default(null), counterpartyId: id.nullable().default(null), contractId: id.nullable().default(null),
  paperNumber: z.string().trim().max(40).default(""), paperDate: day.nullable().default(null), vatKind: z.enum(VAT_KINDS).nullable().default(null), includesVat: z.boolean().default(false), wholeVat: z.boolean().default(false),
  itemKind: z.enum(ITEM_KINDS).nullable().default(null), vatAccount: z.string().trim().min(1).max(40).nullable().default(null), vatRate: z.enum(["18", "0", "none"]).nullable().default(null),
  amount: sum, vat: sum.default("0"), place: z.enum(["cash", "bank", "owed", "overpaid"]).nullable().default(null), bankAccountId: id.nullable().default(null), budgetKind: z.enum(BUDGET_KINDS).nullable().default(null),
  takesPaymentId: id.nullable().default(null), currency: z.enum(["", ...CURRENCIES]).default(""), currencyAmount: sum.default("0"), vatWaits: z.boolean().optional(),
}).strict().refine((line) => !(line.includesVat && line.wholeVat))
export const openingSchema = z.object({
  legalEntityId: id, comment: z.string().max(DOCUMENT_LIMITS.comment).default(""), lines: z.array(openingLineSchema).max(DOCUMENT_LIMITS.openingLines),
  post: z.boolean().optional(), key: z.string().min(8).max(100).optional(), /** What the screen read; "" — there was no document yet. */ updatedAt: z.string().max(40).default(""),
}).strict()
export type OpeningInput = z.infer<typeof openingSchema>
export const openingPressSchema = z.object({ legalEntityId: id, action: z.enum(["post", "unpost", "mark"]), key: z.string().min(8).max(100).optional() }).strict()
export const openingDaySchema = z.object({ legalEntityId: id, openingOn: day.refine(isMonthEnd) }).strict()

export type OpeningCommand = "write" | "post" | "unpost" | "mark"
export const openingCommands = (state: DocumentState | null): OpeningCommand[] => (state === null ? ["write", "post"] : state === "posted" ? ["write", "post", "unpost", "mark"] : ["write", "post", "mark"])
