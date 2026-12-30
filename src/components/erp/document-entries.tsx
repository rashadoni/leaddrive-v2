"use client"

/**
 * What a posted document wrote to the accounts (ERP card 026, rules D-2.1–D-2.4, C-02, C-02a, C-03; the owner's mock-up
 * docs/mockups/erp-entries). «Sadə» tells it by sums — what each is and between which accounts it went, in plain words;
 * «Cədvəl» is the program's window «Движения документа» with its tabs and columns. Only read; seen by whoever reads the
 * books. The line of it stands in the posted document itself.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, ArrowRight, Loader2, MoveLeft } from "lucide-react"
import { sumIn } from "@/components/erp/currency-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { BLOCK, KIND_PICTURE, LookSwitch, Picture, Pill, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { WITHOUT_CONTRACT } from "@/lib/erp/contracts"
import { formatFigure, fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES, documentDateText, MONTH_OPERATION_KIND, ofAccounting } from "@/lib/erp/documents"
import { contentWord } from "@/lib/erp/entry-analytics"
import { isMoneyKind } from "@/lib/erp/money-documents"
import { DEPOSIT_VAT_ACCOUNT } from "@/lib/erp/payments"
import type { DocumentGlance, EntryKind, EntrySide, MovementEntry, Movements } from "@/lib/erp/movements-store"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

export const entriesAddress = (id: string) => `/accounting/entries?document=${encodeURIComponent(id)}`
const units = (text: string) => toUnits(text, SCALE.money)
const figure = (text: string) => formatFigure(text, SCALE.money)
/** What a storno takes back stands with a minus, in a colour of its own (rule D-4.5a). */
export const isBelow = (amount: string) => amount.startsWith("-") && /[1-9]/.test(amount)
export const MINUS = "text-orange-800 dark:text-orange-300"
/** «sale.revenue» of the books is `sale_revenue` of the messages. */
const word = <K extends EntryKind>(kind: K) => kind.replace(".", "_") as K extends `${infer A}.${infer B}` ? `${A}_${B}` : K
const MONEY = ["receipt.customer", "receipt.customerAdvance", "receipt.supplier", "receipt.supplierAdvance", "receipt.income", "payment.supplier", "payment.supplierAdvance", "payment.customer", "payment.customerAdvance", "payment.expense", "transfer.money", "vat.due", "vat.back", "vat.offset"] as const satisfies readonly EntryKind[]
/** What follows an invoice (card 040): a return, a correction, and the offset of a month that gives the VAT back. */
const AFTER = ["return.vat", "return.vatExpense", "return.owed", "return.cost", "return.supplierVat", "return.difference", "return.debt", "return.advance", "return.restore", "vat.restore", "vat.writeoff", "vat.cost"] as const satisfies readonly EntryKind[]
/** What an organization began with (card 042): the debts, their VAT, the money, the budget. */
const OPENED = ["opening.supplier", "opening.supplierAdvance", "opening.customer", "opening.customerAdvance", "opening.inputVat", "opening.splitVat", "opening.money", "opening.budget", "opening.budgetOver"] as const satisfies readonly EntryKind[]
/** As a person asks: the money first, then its VAT, then what the goods cost. */
/** What another currency adds (card 047j): what the new rate made of the money and the debts, and an exchange. */
const RATES = ["exchange.in", "exchange.out", "exchange.loss", "exchange.gain", "rate.moneyUp", "rate.moneyDown", "rate.debtDown", "rate.debtUp", "rate.advanceUp", "rate.advanceDown"] as const satisfies readonly EntryKind[]
/** Paid at the border (card 047k): into the price of the goods, and the VAT that comes off the month at once. */
const BORDER = ["customs.cost", "customs.vat", "customs.vatTaken"] as const satisfies readonly EntryKind[]
/** The closing of a month (card 047l): the income and the expenses, the tax, the year. */
const RESULT = ["result.close", "result.tax", "result.year", "result.before"] as const satisfies readonly EntryKind[]
const TOLD: readonly EntryKind[] = [...RESULT, "sale.revenue", "sale.vat", "advance.customer", "advance.vat", "sale.cost", "purchase.goods", "purchase.service", "purchase.vat", "advance.supplier", "adjust.advance", "adjust.advanceOut", "adjust.debts", "adjust.writeoff", "transfer.goods", "surplus.goods", "opening.goods", "writeoff.cost", "requisition.cost", "production.output", "production.material", "production.waste", ...AFTER, ...MONEY, ...RATES, "payment.accountable", "receipt.accountable", "accountable.goods", "accountable.expense", "accountable.supplier", "accountable.supplierAdvance", "accountable.vat", "accountable.vatLost", "asset.taken", "asset.wear", "asset.back", "asset.rest", "asset.wearOff", "asset.opening", "asset.openingWear", ...OPENED, "manual", ...BORDER]
const PICTURES: Record<EntryKind, string> = {
  "sale.revenue": "sale", "sale.vat": "vat", "sale.cost": "cost", "purchase.goods": "receive", "purchase.vat": "vat", "transfer.goods": "transfer",
  "surplus.goods": "surplus", "opening.goods": "opening", "opening.supplier": "party", "opening.supplierAdvance": "accounting/term", "opening.customer": "sale", "opening.customerAdvance": "accounting/term", "opening.inputVat": "vat", "opening.splitVat": "vat", "opening.money": "accounting/bank", "opening.budget": "accounting/tax", "opening.budgetOver": "accounting/tax",
  "writeoff.cost": "writeoff", "requisition.cost": "own", "production.output": "production", "production.material": "own", "production.waste": "surplus", manual: "manual",
  "receipt.customer": "accounting/in", "receipt.customerAdvance": "accounting/in", "receipt.supplier": "accounting/refund", "receipt.supplierAdvance": "accounting/refund", "receipt.income": "accounting/in",
  "payment.supplier": "accounting/pay", "payment.supplierAdvance": "accounting/pay", "payment.customer": "accounting/refund", "payment.customerAdvance": "accounting/refund", "payment.expense": "accounting/other", "transfer.money": "accounting/swap", "vat.due": "vat", "vat.back": "vat", "vat.offset": "vat",
  "advance.customer": "accounting/term", "advance.supplier": "accounting/term", "advance.vat": "vat",
  "return.vat": "vat", "return.vatExpense": "vat", "return.owed": "accounting/refund", "return.cost": "transfer", "return.supplierVat": "vat", "return.difference": "cost", "return.debt": "party", "return.advance": "accounting/term", "return.restore": "accounting/tax", "vat.restore": "accounting/tax", "vat.writeoff": "writeoff", "vat.cost": "cost",
  "payment.accountable": "accounting/accountable", "receipt.accountable": "accounting/cash", "accountable.goods": "receive", "accountable.expense": "accounting/spent-other", "accountable.supplier": "accounting/spent-debt", "accountable.supplierAdvance": "accounting/spent-debt", "accountable.vat": "vat", "accountable.vatLost": "vat",
  "rate.moneyUp": "accounting/currency", "rate.moneyDown": "accounting/currency", "rate.debtUp": "accounting/currency", "rate.debtDown": "accounting/currency", "rate.advanceUp": "accounting/currency", "rate.advanceDown": "accounting/currency",
  "result.close": "accounting/profit", "result.before": "opening", "result.tax": "accounting/tax", "result.year": "reversal",
  "customs.cost": "accounting/customs", "customs.vat": "vat", "customs.vatTaken": "accounting/tax",
  "exchange.out": "accounting/swap", "exchange.in": "accounting/swap", "exchange.gain": "accounting/in", "exchange.loss": "accounting/fee",
  "purchase.service": "accounting/fee", "asset.taken": "accounting/asset-machine", "asset.opening": "accounting/asset-machine", "asset.openingWear": "count", "asset.wear": "count", "asset.wearOff": "writeoff", "asset.rest": "writeoff", "asset.back": "transfer", "adjust.advance": "accounting/term", "adjust.advanceOut": "accounting/term", "adjust.debts": "accounting/swap", "adjust.writeoff": "accounting/fee",
}
/** The accounts a person meets every day have a name of plain words; the others — the one of the chart. */
export const PLAIN_ACCOUNTS = {
  "205.01": "goods", "201.01": "materials", "204.01": "product", "202.03.1": "making", "211.01": "customer", "531.01": "supplier", "601.01.1": "income", "701.01": "expense", "217.АВ": "vatWaits", "521.02": "vatBudget",
  "241.03": "inputVat", "241.04": "inputVat", "731.09": "lost", "611.10": "otherIncome", "721.05": "ownNeeds", "000": "opening",
  "223.21": "bank", "531.21": "supplier", "243.21": "paidAhead", "222.02": "exchanging", "222.22": "exchanging", "611.08": "rateGain", "731.08": "rateLoss",
  "538.01": "customs", "241.05": "importVat",
  "801": "result", "901": "profitTaxCost", "521.04.1": "profitTax", "341": "yearProfit", "342": "retained", "343": "retained",
  "243.01": "paidAhead", "543.01": "gotAhead", "521.10": "taxes", "224.04.1": "vatDeposit",
  "177.02.1": "claims", "701.05.1": "vatCost",
  "221.01": "cash", "223.01": "bank", "244.01": "accountable", "533.01": "wages", "721.03": "wageTaxes", "721.04": "staff", "731.04": "fines", "731.10": "otherExpense", "631.01": "interest", "751.01": "interestPaid",
  "111.02": "equipment", "111.03": "equipment", "111.04": "equipment", "111.05": "equipment", "112.01.1": "equipmentWorn", "112.01.3": "equipmentWorn", "112.01.4": "equipmentWorn", "112.01.5": "equipmentWorn", "113.02.3.1": "equipmentStock", "711.04": "sellingWear", "711.05": "sellingWear", "731.01.1": "equipmentGone",
} as const
export function usePlainAccount() {
  const t = useTranslations("erpWork.entries.plain")
  return useCallback((code: string, name: string) => (code in PLAIN_ACCOUNTS ? t(PLAIN_ACCOUNTS[code as keyof typeof PLAIN_ACCOUNTS]) : name), [t])
}

/** «Topdan satış» off: the VAT of a sale stands on 521.02 the same day, and the revenue stands with it (rule C-01a). */
const inBudget = (entries: readonly MovementEntry[]) => entries.some((one) => one.kind === "sale.vat" && one.credit.code === "521.02")
/** A payment whose VAT went through the deposit account says two things: what was paid for the goods, and the VAT (rules D-31, D-31a). */
export type EntryPart = "goods" | "vat"
const onDeposit = (one: MovementEntry) => one.credit.code === DEPOSIT_VAT_ACCOUNT || one.debit.code === DEPOSIT_VAT_ACCOUNT
const TWO_ACCOUNTS: readonly EntryKind[] = ["payment.supplier", "payment.supplierAdvance", "receipt.customer", "receipt.customerAdvance"]
const partsOf = (kind: EntryKind, rows: readonly MovementEntry[]): { part?: EntryPart; rows: readonly MovementEntry[] }[] =>
  TWO_ACCOUNTS.includes(kind) && rows.some(onDeposit) && !rows.every(onDeposit) ? [{ part: "goods", rows: rows.filter((one) => !onDeposit(one)) }, { part: "vat", rows: rows.filter(onDeposit) }] : [{ rows }]
/** How much of their one currency the entries are; null — manats alone. */
const ownOf = (rows: readonly MovementEntry[]) => {
  const said = rows.flatMap((one) => (one.currency ? [one.currency] : [])), [first] = said
  return first && said.every((one) => one.code === first.code) ? sumIn(fromUnits(said.reduce((sum, one) => sum + units(one.amount), 0n), SCALE.money), first.code) : null
}
const groupsOf = (entries: readonly MovementEntry[]) => TOLD.flatMap((kind) => partsOf(kind, entries.filter((one) => one.kind === kind))).flatMap(({ part, rows }) => {
  const kind = rows[0]?.kind
  return kind ? [{ kind, part, key: part ? `${kind}-${part}` : kind, rows, sum: fromUnits(rows.reduce((sum, one) => sum + units(one.amount), 0n), SCALE.money), own: ownOf(rows), waits: rows.some((one) => one.debit.code === null || one.credit.code === null) }] : []
})

/** The entries of an invoice in a document that follows it say something else: the goods came back, the price is another; of a month — the product got its real price. */
const OF_RETURNS: Partial<Record<string, readonly EntryKind[]>> = { customer_return: ["sale.revenue", "sale.cost"], receipt_correction: ["purchase.goods", "purchase.vat"], landed_cost: ["purchase.goods", "purchase.vat"], month_operation: ["production.output", "sale.cost", "production.material", "writeoff.cost", "requisition.cost"] }
function useGroupWords(document: string | undefined) {
  const t = useTranslations("erpWork.entries")
  return useCallback((kind: EntryKind, field: "name" | "short" | "means", part?: EntryPart): string => (part ? t(`ofTwo.${part}${kind.startsWith("receipt.") ? "In" : ""}${kind.endsWith("Advance") ? "Ahead" : ""}.${field}` as never) : document && OF_RETURNS[document]?.includes(kind) ? t(`ofReturns.${document}.${word(kind)}.${field}` as never) : t(`groups.${word(kind)}.${field}`)), [document, t])
}

export interface RowSide { code: string | null; name: string; lines: readonly string[] }
/** An entry in words: where the sum came to ← where it came from; `foot` — a line under it. */
export function EntryRow({ debit, credit, amount, foot, testId }: { debit: RowSide; credit: RowSide; amount: ReactNode; foot?: ReactNode; testId?: string }) {
  const t = useTranslations("erpWork.entries")
  const plain = usePlainAccount()
  const side = (one: RowSide, letter: "dt" | "ct") => (
    <div className="min-w-0" data-testid={testId && `${testId}-${letter}`}>
      {one.code === null
        ? <span className="inline-block rounded-lg bg-primary/10 px-2 py-0.5 text-sm font-bold text-orange-800 dark:text-orange-300">{t("noAccount")}</span>
        : one.code && <span title={one.name || undefined} className="inline-block whitespace-nowrap rounded-lg border bg-card px-2 py-0.5 text-sm font-bold tabular-nums">{t(letter)} {one.code}</span>}
      <b className="mt-1.5 block break-words leading-snug">{one.code ? plain(one.code, one.name) : one.name}</b>
      {one.lines.map((line, index) => <span key={index} className="block break-words text-sm leading-snug text-muted-foreground">{line}</span>)}
    </div>
  )
  return (
    <li className="grid gap-x-3 gap-y-2 rounded-2xl bg-muted/60 p-3.5 @[40rem]:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)_auto]" data-testid={testId}>
      <b className="order-first whitespace-nowrap text-lg font-extrabold tabular-nums @[40rem]:order-1 @[40rem]:min-w-28 @[40rem]:self-center @[40rem]:text-right">{amount}</b>
      {side(debit, "dt")}
      <MoveLeft className="size-6 self-center text-orange-600 @max-[40rem]:rotate-90" aria-label={t("from")} />
      {side(credit, "ct")}
      {foot && <div className="order-2 col-span-full flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-2">{foot}</div>}
    </li>
  )
}

/** «Müqaviləsiz» of the books in the reader's language; a contract known by its number is said to be one. */
export function useContractWords() {
  const t = useTranslations("erpWork.entries")
  return useCallback((name: string) => (name === WITHOUT_CONTRACT ? t("withoutContract") : /^\d/.test(name) ? t("contractOf", { name }) : name), [t])
}

/** What stands under an account, for the eye: the goods and where they came from, the counterparty, its contract. */
export function useSideWords(document: Movements["document"] | null) {
  const t = useTranslations("erpWork.entries")
  const parts = useTranslations("erpWork.cost")
  const words = useTranslations("erpDocuments")
  const month = useTranslations("erpWork.monthClose")
  const { day } = useDays(undefined, true)
  const contractOf = useContractWords()
  return (side: EntrySide): RowSide => {
    const batch = side.about.find((one) => one.kind === "batches")?.document
    const own = batch && batch.id === document?.id
    const ofWorkshop = document?.kind === "month_operation" && Boolean(side.code?.startsWith("202"))
    const dayOf = (one: DocumentGlance) => `${day(one.date)}${one.date.slice(0, 4) === document?.date.slice(0, 4) ? "" : ` ${one.date.slice(0, 4)}`}`
    const amount = side.quantity === null ? "" : `${plainQuantity(side.quantity).replace("-", "−")} ${side.unit}`
    const lines = side.about.flatMap((one): string[] => {
      switch (one.kind) {
        // Of a month — whose costs of the workshop these are; elsewhere a group is a word of the table look.
        case "itemGroups": return ofWorkshop ? [one.text] : []
        case "batches": case "cashFlowItems": return []
        // Of a payment — the invoice it paid; the document itself is not named to itself.
        case "settlementDocuments": return one.document && one.document.id !== document?.id && one.document.id !== document?.reversed?.id ? [`${t(`papers.${one.document.kind}`)} ${one.document.number}`] : []
        case "contracts": return [contractOf(one.text)]
        case "vatRates": return one.text === "18" ? [] : [t("rate", { rate: words(`rates.${one.text}` as never) })]
        case "issuedInvoices": case "receivedInvoices": return one.document && !(isMoneyKind(one.document.kind) && one.document.id === document?.id) ? [`${t(`papers.${one.document.kind}`)} ${one.document.number}`] : []
        default: return [one.text]
      }
    })
    if (ofWorkshop && !lines.length) lines.push(month("general"))
    if (amount && (batch || side.role === "stock")) lines.push(!batch || own ? amount : parts(batch.kind === "opening" ? "partOpening" : batch.kind === "surplus" ? "partSurplus" : "part", { amount, day: dayOf(batch) }))
    return { code: side.code, name: side.code === null ? t(`roles.${side.role}` as never) : side.code ? side.name : t("emptySide"), lines }
  }
}

function SimpleEntries({ data }: { data: Movements }) {
  const t = useTranslations("erpWork.entries")
  const sideOf = useSideWords(data.document)
  const [only, setOnly] = useState<string | null>(null)
  const wordOf = useGroupWords(data.document.kind)
  const groups = groupsOf(data.entries)
  const budget = inBudget(data.entries)
  const means = (kind: EntryKind, part?: EntryPart) => data.document.reversed ? t("takenBack") : data.document.kind !== "customer_return" && budget && (kind === "sale.revenue" || kind === "sale.vat") ? t(`budget.${word(kind)}` as never) : wordOf(kind, "means", part)
  return (
    <>
      <div className={cn("grid gap-2.5", groups.length > 1 && "@[34rem]:grid-cols-2", groups.length > 2 && "@[52rem]:grid-cols-3")} data-testid="entry-groups">
        {groups.map(({ kind, part, key, sum, waits }) => {
          const inside = (
            <>
              <Picture name={part ? (part === "vat" ? "accounting/vatacc" : "accounting/bank") : PICTURES[kind]} size="sm" />
              <span className="mt-2 block text-sm leading-snug text-muted-foreground">{wordOf(kind, "name", part)}</span>
              <span className={cn("block whitespace-nowrap text-2xl font-extrabold tabular-nums", isBelow(sum) && MINUS)}>{figure(sum)} ₼</span>
              <span className={cn("block text-sm leading-snug", waits ? "font-semibold text-orange-800 dark:text-orange-300" : "text-muted-foreground")}>{waits ? t("waits") : means(kind, part)}</span>
            </>
          )
          // One sum has nothing to choose from: it is told, not pressed.
          return groups.length === 1 ? <div key={key} className="rounded-2xl bg-muted/60 p-3.5" data-testid={`group-${key}`}>{inside}</div> : (
            <button key={key} type="button" aria-pressed={only === key} onClick={() => setOnly(only === key ? null : key)} data-testid={`group-${key}`}
              className={cn("rounded-2xl border-2 border-transparent bg-muted/60 p-3 text-left transition-colors hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", only === key && "border-primary bg-primary/10 hover:border-primary")}>{inside}</button>
          )
        })}
      </div>
      {groups.filter(({ key }) => !only || only === key).map(({ kind, part, key, rows }) => (
        <section key={key} className="mt-6" data-testid={`entries-${key}`}>
          <h2 className="mb-2.5 text-lg font-bold leading-tight">{wordOf(kind, "name", part)}</h2>
          <ul className="grid gap-2.5">{rows.map((row, index) => <EntryRow key={index} debit={sideOf(row.debit)} credit={sideOf(row.credit)} amount={<span className={cn(isBelow(row.amount) && MINUS)}>{figure(row.amount)} ₼{row.currency && <span className="block text-right text-sm font-normal text-muted-foreground">{sumIn(row.currency.amount, row.currency.code)}</span>}</span>} testId={`entry-${key}-${index + 1}`} />)}</ul>
        </section>
      ))}
    </>
  )
}

interface Column<R> { key: string; value: (row: R, index: number) => ReactNode; right?: true; strong?: true; /** The program writes it in every row the same: shown with the empty ones. */ quiet?: true }
interface Tab { key: string; count: number; table: (all: boolean) => ReactNode; hidden: number }

/** «Движения документа»: the program's tabs, each with the number of its lines, and its columns by name (rule D-2.4). */
function SheetEntries({ data }: { data: Movements }) {
  const t = useTranslations("erpWork.entries")
  const words = useTranslations("erpDocuments")
  const kinds = useTranslations("erpWork.rules.kinds")
  const [tab, setTab] = useState("entries")
  const [all, setAll] = useState(false)
  const contractOf = useContractWords()
  const paper = (one: DocumentGlance) => `${words(`kinds.${one.kind}`)} ${words("numberOfDate", { number: one.number, date: documentDateText(one.date) })}`
  const rate = (value: string) => words(`rates.${value}` as never)
  const side = (one: EntrySide) => (
    <>
      <b className="block whitespace-nowrap tabular-nums" title={one.name || undefined}>{one.code === null ? t("noAccount") : one.code || "—"}</b>
      {one.about.map((each, index) => <span key={index} className="block text-muted-foreground">{each.document ? paper(each.document) : each.kind === "vatRates" ? rate(each.text) : each.kind === "contracts" ? contractOf(each.text) : each.text}</span>)}
    </>
  )
  const tabOf = <R,>(key: string, rows: readonly R[], columns: readonly Column<R>[]): Tab => {
    const drawn = columns.map((column) => ({ column, cells: rows.map(column.value) }))
    const spare = drawn.filter(({ column, cells }) => column.quiet || cells.every((cell) => cell === ""))
    return {
      key, count: rows.length, hidden: spare.length,
      table: (whole) => {
        const shown = whole ? drawn : drawn.filter((one) => !spare.includes(one))
        return (
          <table className="w-full text-sm" data-testid={`movements-${key}`}>
            <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold leading-snug text-muted-foreground">{shown.map(({ column }) => <th key={column.key} className={cn("px-3 py-2.5 align-bottom", column.right && "text-right")}>{t(`columns.${column.key}` as never)}</th>)}</tr></thead>
            <tbody>{rows.map((_row, index) => <tr key={index} className="border-b align-top last:border-b-0">{shown.map(({ column, cells }) => <td key={column.key} className={cn("px-3 py-2.5", column.right && "whitespace-nowrap text-right tabular-nums", column.strong && "font-bold", column.right && isBelow(String(cells[index])) && MINUS)} data-cell={column.key}>{cells[index]}</td>)}</tr>)}</tbody>
          </table>
        )
      },
    }
  }
  const no = { key: "n", value: (_row: unknown, index: number) => String(index + 1) }
  const move = { key: "move", value: (row: { out?: true }) => t(row.out ? "goes" : "comes") }
  const tabs: Tab[] = [
    tabOf("entries", data.entries, [
      { key: "date", value: (row) => documentDateText(row.date) }, { key: "debit", value: (row) => side(row.debit) }, { key: "credit", value: (row) => side(row.credit) },
      { key: "quantity", right: true, value: (row) => { const kept = row.credit.quantity ?? row.debit.quantity; return kept === null ? "" : formatFigure(kept, SCALE.quantity) } },
      { key: "amount", right: true, strong: true, value: (row) => figure(row.amount) }, { key: "content", value: (row) => row.content ?? t(`content.${contentWord(row.kind, (data.document.reversed ?? data.document).kind)}` as never) },
    ]),
    tabOf("owed", data.owed, [
      no, move, { key: "supplier", value: (row) => row.party }, { key: "contract", value: (row) => (row.contract ? contractOf(row.contract) : "") }, { key: "document", value: (row) => paper(row.document) },
      { key: "net", right: true, value: (row) => figure(row.net) }, { key: "vat", right: true, value: (row) => figure(row.vat) },
    ]),
    tabOf("due", data.due, [
      no, move, { key: "buyer", value: (row) => row.party }, { key: "contract", value: (row) => (row.contract ? contractOf(row.contract) : "") }, { key: "document", value: (row) => paper(row.document) },
      ...([["netNone", "none"], ["net0", "0"], ["net18", "18"], ["net20", "20"]] as const).map(([key, of]) => ({
        key, right: true as const, value: (row: Movements["due"][number]) => { const found = row.byRate.find((one) => one.rate === of); return found ? figure(found.net) : "" },
      })),
      { key: "simplified", value: () => "" }, { key: "vat", right: true, value: (row) => figure(row.vat) },
    ]),
    tabOf("vatOffsets", data.vatOffsets, [
      no, move, { key: "supplier", value: (row) => row.party }, { key: "document", value: (row) => paper(row.document) },
      ...(["charged", "chargedVat", "paid", "paidVat"] as const).map((key) => ({ key, right: true as const, value: (row: Movements["vatOffsets"][number]) => figure(row[key]) })),
    ]),
    tabOf("saleVat", data.saleVat, [
      no, { key: "buyer", value: (row) => row.party }, { key: "invoice", value: () => paper(data.document.reversed ?? data.document) }, { key: "valueKind", value: (row) => kinds(`${row.itemKind}.name`) }, { key: "rate", value: (row) => rate(row.rate) },
      { key: "payDay", value: () => "" }, { key: "payDocument", value: () => "" }, { key: "event", value: () => t("sold") }, { key: "eventDay", value: (row) => documentDateText(row.date) },
      { key: "extraSheet", quiet: true, value: () => t("no") }, { key: "corrected", value: () => "" }, { key: "reversal", quiet: true, value: () => t("no") }, { key: "contract", value: (row) => (row.contract ? contractOf(row.contract) : "") },
      { key: "correctedInvoice", value: () => "" }, { key: "net", right: true, value: (row) => figure(row.net) }, { key: "vatOnly", right: true, value: (row) => figure(row.vat) },
      { key: "payNumber", value: () => "" }, { key: "payDate", value: () => "" }, { key: "operationCode", value: () => "" },
    ]),
    tabOf("vatPresented", data.vatPresented, [
      no, ...(data.vatPresented.some((row) => row.out) ? [move] : []), { key: "supplier", value: (row) => row.party }, { key: "invoice", value: (row) => paper(row.document) }, { key: "valueKind", value: (row) => (row.itemKind ? kinds(`${row.itemKind}.name`) : t("returnedGoods")) }, { key: "rate", value: (row) => rate(row.rate) }, { key: "vatAccount", value: (row) => row.account },
      { key: "event", value: (row) => t(row.out ? "vatIntoCost" : "presented") }, { key: "eventDay", value: (row) => documentDateText(row.date) }, { key: "contract", value: (row) => (row.contract ? contractOf(row.contract) : "") },
      { key: "net", right: true, value: (row) => figure(row.net) }, { key: "vat", right: true, value: (row) => figure(row.vat) },
    ]),
    tabOf("saleSettlements", data.saleSettlements, [
      no, move, { key: "buyer", value: (row) => row.party }, { key: "contract", value: (row) => (row.contract ? contractOf(row.contract) : "") }, { key: "document", value: (row) => paper(row.document) },
      { key: "net", right: true, value: (row) => figure(row.charged) }, { key: "vat", right: true, value: (row) => figure(row.chargedVat) },
    ]),
  ].filter((one) => one.key === "entries" || one.count > 0)
  const open = tabs.find((one) => one.key === tab) ?? tabs[0]
  return (
    <div data-testid="movements">
      <div className="mb-3.5 flex flex-wrap gap-2" role="group">{tabs.map((one) => <Pill key={one.key} on={one.key === open.key} onPress={() => setTab(one.key)} testId={`tab-${one.key}`}>{t("tab", { name: t(`tabs.${one.key}` as never), count: one.count })}</Pill>)}</div>
      <div className="overflow-x-auto rounded-xl border">{open.table(all)}</div>
      {open.hidden > 0 && <button type="button" className="mt-2.5 min-h-9 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300" aria-pressed={all} onClick={() => setAll((shown) => !shown)} data-testid="all-columns">{t(all ? "fewColumns" : "allColumns", { count: open.hidden })}</button>}
    </div>
  )
}

function useMovements(id: string | null, version = ""): { data: Movements | null; failed: string } {
  const problemText = useErpProblem()
  const [answer, setAnswer] = useState<{ of: string; data: Movements | null; failed: string } | null>(null)
  const of = `${id}|${version}`
  useEffect(() => {
    if (!id) return
    let live = true
    erpRequest<{ movements: Movements }>(`/movements?document=${encodeURIComponent(id)}`)
      .then(({ movements }) => { if (live) setAnswer({ of, data: movements, failed: "" }) })
      .catch((error) => { if (live) setAnswer({ of, data: null, failed: problemText(error) }) })
    return () => { live = false }
  }, [id, of, problemText])
  return answer?.of === of ? answer : { data: null, failed: "" }
}

export function DocumentEntriesPage() {
  const t = useTranslations("erpWork.entries")
  const words = useTranslations("erpDocuments")
  const waiting = useTranslations("erpWork.missing")
  const guide = useScreenGuide("entries")
  const modules = useOrgModules()
  const [look, setLook] = useLook()
  const id = useSearchParams()?.get("document") ?? null
  const { data, failed } = useMovements(id)
  const document = data?.document
  const sheet = look === "sheet"
  const missing = (data?.entries ?? []).flatMap((one) => [one.debit, one.credit]).filter((one) => one.code === null)
  /** The account is chosen in the document itself: that is where the button leads (rules B-444a, B-454). */
  const inItself = missing.every((one) => one.role === "ownIncome" || one.role === "ownCost" || one.role === "counter")
  const back = document && (ofAccounting(document.kind) || modules.has("warehouse")) ? { href: `${BOOK_PAGES[document.kind]}/${document.id}`, label: `${t(`papers.${document.kind}`)} ${document.number}` } : { href: "/accounting", label: t("back") }
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="document-entries-page">
      <Link href={back.href} className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300" data-testid="entries-back"><ArrowLeft className="size-4 shrink-0" aria-hidden /> {back.label}</Link>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="entries-failed">{failed}</p>}
      {!id ? (
        <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")} data-testid="entries-none">
          <Picture name="documents" size="lg" /><div className="min-w-0 flex-1 basis-56"><h1 className="text-2xl font-extrabold leading-tight">{t("noDocument")}</h1><p className="text-muted-foreground">{t("noDocumentText")}</p></div>
          <Button asChild className="min-h-11 max-sm:w-full"><Link href="/warehouse/documents">{t("toDocuments")}</Link></Button>
        </section>
      ) : !data || !document || !look ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={words("loading")} /></div> : (
        <section className={BLOCK}>
          <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
            <Picture name={ofAccounting(document.kind) && document.kind !== "operation" ? KIND_PICTURE[document.kind] : "documents"} size="lg" />
            <div className="min-w-0 flex-1 basis-64">
              <h1 className={cn("break-words font-extrabold leading-tight max-sm:text-2xl", sheet ? "text-2xl" : "text-3xl")} data-testid="entries-title">{sheet
                ? t("title", { document: `${words(`kinds.${document.kind}`)} ${words("numberOfDate", { number: document.number, date: documentDateText(document.date) })}` })
                : document.reversed ? t("asks.reversal") : t(`asks.${document.kind}`)}</h1>
              <p className="text-muted-foreground">{[document.counterpartyName || document.legalEntityName, documentDateText(document.date).slice(0, 10), t("readOnly")].join(" · ")}</p>
              <GuideButton guide={guide} />
            </div>
            <LookSwitch look={look} onChange={setLook} />
          </div>
          {data.entries.length === 0 ? <p className="rounded-2xl bg-muted/60 p-4 text-muted-foreground" data-testid="entries-empty">{t(document.kind === "stocktaking" ? "emptyCount" : document.kind === MONTH_OPERATION_KIND ? "emptyMonth" : data.twin ? "emptyTwin" : "empty")}</p> : sheet ? <SheetEntries data={data} /> : <SimpleEntries data={data} />}
          {missing.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-primary/10 p-4" data-testid="entries-wait">
              <p className="min-w-0 flex-1 basis-56 leading-snug"><b>{t("waitTitle")}</b> {t("waitText")}</p>
              <Button asChild className="min-h-11 max-sm:w-full">{inItself && back.href !== "/accounting" ? <Link href={back.href}>{waiting("toDocument")}</Link> : <Link href="/accounting/not-reflected">{t("toMissing")}</Link>}</Button>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

/** The line of a posted document: what it wrote, in a few sums, and the way to the whole of it. */
export function EntriesOfDocument({ id, version }: { id: string; version: string }) {
  const t = useTranslations("erpWork.entries")
  const { data } = useMovements(id, version)
  const groups = useMemo(() => groupsOf(data?.entries ?? []), [data])
  const wordOf = useGroupWords(data?.document.kind)
  const waits = groups.some((one) => one.waits)
  return (
    <Link href={entriesAddress(id)} data-testid="document-entries"
      className={cn(BLOCK, "flex flex-wrap items-center gap-x-3.5 gap-y-2 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
      <Picture name="documents" />
      <span className="min-w-0 flex-1 basis-48">
        <b className="block text-lg leading-tight">{t("inDocument")}</b>
        <span className={cn("mt-0.5 block text-sm leading-snug", waits ? "font-semibold text-orange-800 dark:text-orange-300" : "text-muted-foreground")} data-testid="document-entries-sums">
          {!data ? t("forBooks") : waits ? t("waitTitle") : groups.length ? groups.map(({ kind, part, sum }) => `${wordOf(kind, "short", part)} ${figure(sum)}`).join(" · ") : t("nothing")}
        </span>
      </span>
      <span className="inline-flex items-center gap-1.5 font-semibold text-orange-800 dark:text-orange-300">{t("open")} <ArrowRight className="size-4" aria-hidden /></span>
    </Link>
  )
}

/** «Что записано?» on the page of a return (card 040): each sum with its two accounts, the whole of it — by «ДтКт». */
export function EntriesInPlace({ id, version, title, side }: { id: string; version: string; title: string; side?: ReactNode }) {
  const t = useTranslations("erpWork.entries")
  const { data, failed } = useMovements(id, version)
  const wordOf = useGroupWords(data?.document.kind)
  const groups = useMemo(() => groupsOf(data?.entries ?? []), [data])
  const code = (rows: readonly MovementEntry[], of: "debit" | "credit") => [...new Set(rows.map((one) => one[of].code))]
  const chips = (codes: readonly (string | null)[]) => codes.slice(0, 2).map((one) => <span key={one ?? "none"} className={cn("whitespace-nowrap rounded-lg border bg-card px-2 py-0.5 text-sm font-bold tabular-nums", one === null && "border-primary text-orange-800 dark:text-orange-300")}>{one ?? t("noAccount")}</span>)
  return (
    <section className={BLOCK} data-testid="entries-in-place">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5"><h2 className="text-xl font-extrabold leading-tight">{title}</h2>{side}</div>
      {failed ? <p className="text-destructive" role="alert">{failed}</p> : !data ? <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden /></div> : !groups.length ? <p className="rounded-2xl bg-muted/60 p-4 text-muted-foreground">{t("nothing")}</p> : (
        <ul className="grid gap-2">{groups.map(({ kind, part, key, rows, sum, own }) => (
          <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-muted/60 px-3.5 py-3" data-testid={`written-${key}`}>
            <span className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{wordOf(kind, "name", part)}</b><span className="block text-sm leading-snug text-muted-foreground">{wordOf(kind, "means", part)}</span></span>
            <span className="flex flex-wrap items-center gap-2" aria-label={t("between", { debit: code(rows, "debit").join(", "), credit: code(rows, "credit").join(", ") })}>{chips(code(rows, "debit"))}<MoveLeft className="size-5 text-orange-600" aria-hidden />{chips(code(rows, "credit"))}</span>
            <b className="ml-auto min-w-28 whitespace-nowrap text-right text-lg font-extrabold tabular-nums">{figure(sum).replace("-", "−")} ₼{own && <span className="block text-sm font-normal text-muted-foreground" data-testid={`own-${key}`}>{own}</span>}</b>
          </li>
        ))}</ul>
      )}
    </section>
  )
}
