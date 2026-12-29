"use client"

/** The rows of «Авансовый отчёт» (ERP card 047i, rules D-12.3–D-12.5, D-12.7): each says in words what the money became, and opens to be corrected where it stands. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Trash2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { SpentPicture } from "@/components/erp/accountable-parts"
import { chosen } from "@/components/erp/document-steps"
import { PartyPick } from "@/components/erp/party-pick"
import { GO, manat } from "@/components/erp/payment-parts"
import { GoodsSearch } from "@/components/erp/production-parts"
import { Picture, Pill } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { goodsFigures, placeOfAccount, SPENT_ACCOUNTS, SPENT_ON, SPENT_PLACES, sumTyped, type ReportCard, type ReportDraft, type ReportPart, type ReportPlace, type SpentOn } from "@/lib/erp/accountable"
import { readNumber } from "@/lib/erp/document-math"
import { vatInside } from "@/lib/erp/payments"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

/** What stands on the screen: the three kinds of rows in the order they were added. */
export interface Row {
  key: string; part: ReportPart; amount: string; paper: string; vat: boolean
  /** Goods. */ itemId: string; itemName: string; unit: string; quantity: string
  /** An expense. */ spentOn: SpentOn; name: string; costAccount: string; costItemId: string | null
  /** A debt of ours. */ counterpartyId: string; counterpartyName: string; contractId: string | null; paid: ReportCard["debts"][number]["paid"]
}
let made = 0
export const freshRow = (part: ReportPart, more: Partial<Row> = {}): Row => ({ key: `row-${++made}`, part, amount: "", paper: "", vat: false, itemId: "", itemName: "", unit: "", quantity: "1", spentOn: "fuel", name: "", costAccount: SPENT_ACCOUNTS.office, costItemId: null, counterpartyId: "", counterpartyName: "", contractId: null, paid: [], ...more })
const typed = (sum: string) => sum.replace(/\.00$/, "").replace(".", ",")
export const rowsOf = (report: ReportCard): Row[] => [
  ...report.goods.map((one) => freshRow("goods", { itemId: one.itemId, itemName: one.name, unit: one.unit, quantity: plainQuantity(one.quantity), amount: typed(one.amount), vat: one.vatRate === "18", paper: one.paper })),
  ...report.expenses.map((one) => freshRow("expenses", { spentOn: one.spentOn, name: one.name, amount: typed(one.amount), vat: one.vatRate === "18", paper: one.paper, costAccount: one.costAccount, costItemId: one.costItemId })),
  ...report.debts.map((one) => freshRow("debts", { counterpartyId: one.counterpartyId, counterpartyName: one.counterpartyName, contractId: one.contractId, amount: typed(one.amount), paper: one.paper, paid: one.paid })),
]
const rate = (row: Row) => (row.vat ? "18" as const : "none" as const)
export const draftOf = (rows: readonly Row[]): Required<Pick<ReportDraft, "goods" | "expenses" | "debts">> => ({
  goods: rows.filter((one) => one.part === "goods").map((one) => ({ itemId: one.itemId, quantity: readNumber(one.quantity) ?? "0", amount: sumTyped(one.amount) ?? "0", vatRate: rate(one), paper: one.paper.trim() })),
  expenses: rows.filter((one) => one.part === "expenses").map((one) => ({ spentOn: one.spentOn, name: one.name.trim(), amount: sumTyped(one.amount) ?? "0", vatRate: rate(one), paper: one.paper.trim(), costAccount: one.costAccount, costItemId: one.costItemId })),
  debts: rows.filter((one) => one.part === "debts").map((one) => ({ counterpartyId: one.counterpartyId, contractId: one.contractId, amount: sumTyped(one.amount) ?? "0", paper: one.paper.trim() })),
})
export const vatOfRow = (row: Row): string => (row.part === "goods" ? goodsFigures({ ...row, vatRate: rate(row) })?.vatEntry : row.part === "expenses" ? vatInside(sumTyped(row.amount) ?? "0", rate(row)) : null) ?? "0.00"

export const ADDS: readonly { part: ReportPart; picture: "goods" | "transport" | "debt" }[] = [{ part: "goods", picture: "goods" }, { part: "expenses", picture: "transport" }, { part: "debts", picture: "debt" }]
const FIELD = "h-12 rounded-xl bg-card text-base md:text-base"

/** One row: said in a line, or open. `wrong` — the field the books will not take it without. */
export function ReportRow({ row, place, organization, open, editable, arrived, wrong, onOpen, onChange, onRemove }: {
  row: Row; place: ReportPlace; organization: string; open: boolean; editable: boolean; /** The report is taken: the goods are on the warehouse already. */ arrived: boolean; wrong: string; onOpen: (open: boolean) => void; onChange: (next: Partial<Row>) => void; onRemove: () => void
}) {
  const t = useTranslations("erpWork.accountable")
  const sum = sumTyped(row.amount), vat = vatOfRow(row)
  const title = row.part === "goods" ? row.itemName ? `${row.itemName}, ${plainQuantity(readNumber(row.quantity) ?? "0")} ${row.unit}`.trim() : t("rows.goods") : row.part === "expenses" ? row.name.trim() || t(`spent.${row.spentOn}`) : row.counterpartyName || t("rows.debts")
  const place_ = placeOfAccount(row.costAccount)
  const notes = [
    row.paper.trim() && t("paperNo", { number: row.paper.trim() }), row.part === "goods" ? t(arrived ? "onStock" : "toStock") : row.part === "debts" ? row.paid.length ? row.paid.map((one) => (one.advance ? t("paidAdvance", { sum: manat(one.amount) }) : t("paidInvoice", { number: one.number.replace(/^.*?-?0*(\d+)$/, "$1"), sum: manat(one.amount) }))).join(", ") : t("debtFalls") : place_ ? place_ === "office" ? "" : t(`places.${place_}`) : row.costAccount,
    Number(vat) > 0 && t("vatLost", { sum: manat(vat) }),
  ].filter(Boolean).join(" · ")
  const picture = row.part === "goods" ? "goods" : row.part === "debts" ? "debt" : row.spentOn
  const line = (
    <>
      <SpentPicture on={picture} />
      <span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{title}</b>{notes && <span className="block text-sm leading-snug text-muted-foreground">{notes}</span>}</span>
      <strong className="ml-auto whitespace-nowrap font-extrabold tabular-nums sm:text-lg">{sum ? manat(sum) : "—"}</strong>
    </>
  )
  if (!open || !editable) return (
    <li data-testid={`row-${row.part}`}>
      {editable ? <button type="button" onClick={() => onOpen(true)} className="flex w-full items-center gap-3 rounded-2xl p-2 sm:gap-3.5 sm:p-2.5 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="row-open">{line}</button> : <div className="flex items-center gap-3 py-2 sm:gap-3.5 sm:p-2.5">{line}</div>}
      {wrong && <FieldProblem text={t(`problems.${wrong}` as never)} testId="row-problem" />}
    </li>
  )
  return (
    <li className="@container space-y-4 rounded-2xl border-2 border-primary/50 bg-muted/40 p-3.5" data-testid={`row-${row.part}-form`}>
      <Asks row={row} place={place} organization={organization} wrong={wrong} onChange={onChange} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="ghost" className="min-h-11 text-muted-foreground" onClick={onRemove} data-testid="row-remove"><Trash2 className="size-4" aria-hidden /> {t("remove")}</Button>
        <Button type="button" variant="outline" className="min-h-11 bg-card px-6 font-semibold" onClick={() => onOpen(false)} data-testid="row-done">{t("done")}</Button>
      </div>
    </li>
  )
}

function Asks({ row, place, organization, wrong, onChange }: { row: Row; place: ReportPlace; organization: string; wrong: string; onChange: (next: Partial<Row>) => void }) {
  const t = useTranslations("erpWork.accountable")
  const [accounts, setAccounts] = useState(false)
  if (row.part === "goods" && !row.itemId) return <><GoodsSearch label={t("findGoods")} makes="goods" onPick={(one) => onChange({ itemId: one.id, itemName: one.name, unit: one.unit })} testId="report-goods" />{wrong === "itemId" && <FieldProblem text={t("problems.itemId")} testId="row-problem" />}</>
  if (row.part === "debts" && !row.counterpartyId) return <PartyPick side="supplier" organization={organization} problem={wrong === "counterpartyId" ? t("problems.counterpartyId") : ""} onPick={(one) => onChange({ counterpartyId: one.id, counterpartyName: one.name })} />
  const vat = vatOfRow(row)
  const field = (name: string, label: string, input: React.ReactNode) => <label className="block"><span className="mb-1.5 block font-semibold">{label}</span>{input}{wrong === name && <FieldProblem text={t(`problems.${name}` as never)} testId="row-problem" />}</label>
  return (
    <>
      {row.part === "expenses" ? (
        <div className="grid grid-cols-2 gap-2 @[26rem]:grid-cols-4" role="group" aria-label={t("onWhat")}>{SPENT_ON.map((one) => (
          <button key={one} type="button" aria-pressed={row.spentOn === one} onClick={() => onChange({ spentOn: one, costItemId: null })} className={cn(chosen(row.spentOn === one), "min-h-14 gap-2.5 bg-card p-2", row.spentOn === one && "bg-primary/8")} data-testid={`spent-${one}`}><SpentPicture on={one} size="sm" /><b className="min-w-0 break-words text-sm font-bold leading-snug">{t(`spent.${one}`)}</b></button>
        ))}</div>
      ) : (
        <div className="flex flex-wrap items-center gap-3"><SpentPicture on={row.part === "goods" ? "goods" : "debt"} size="sm" /><b className="min-w-0 flex-1 basis-40 break-words text-lg font-bold leading-snug">{row.part === "goods" ? row.itemName : row.counterpartyName}</b>
          <button type="button" className={cn("min-h-10 text-sm font-semibold hover:underline", GO)} onClick={() => onChange(row.part === "goods" ? { itemId: "", itemName: "", unit: "" } : { counterpartyId: "", counterpartyName: "", contractId: null })} data-testid="row-other">{t("other")}</button></div>
      )}
      <div className={cn("grid gap-3", row.part === "goods" ? "grid-cols-2 @[30rem]:grid-cols-3" : "@[30rem]:grid-cols-2")}>
        {row.part === "goods" && field("quantity", t("quantity", { unit: row.unit || "—" }), <Input value={row.quantity} inputMode="decimal" onChange={(event) => onChange({ quantity: event.target.value })} className={cn(FIELD, "tabular-nums", wrong === "quantity" && PROBLEM_FIELD)} autoComplete="off" data-testid="row-quantity" />)}
        {field("amount", t("paidSum"), <Input value={row.amount} inputMode="decimal" placeholder="0,00" onChange={(event) => onChange({ amount: event.target.value })} className={cn(FIELD, "font-bold tabular-nums", wrong === "amount" && PROBLEM_FIELD)} autoComplete="off" data-testid="row-amount" />)}
        {field("paper", t("paperAsk"), <Input value={row.paper} maxLength={40} onChange={(event) => onChange({ paper: event.target.value })} className={FIELD} autoComplete="off" data-testid="row-paper" />)}
      </div>
      {row.part === "expenses" && field("name", t("nameAsk"), <Input value={row.name} maxLength={200} placeholder={t(`spent.${row.spentOn}`)} onChange={(event) => onChange({ name: event.target.value })} className={FIELD} autoComplete="off" data-testid="row-name" />)}
      {row.part !== "debts" && (
        <label className="flex min-h-11 items-start gap-2.5"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#ea580c]" checked={row.vat} onChange={(event) => onChange({ vat: event.target.checked })} data-testid="row-vat" /><span><b className="block font-semibold leading-snug">{t("hasVat")}</b><span className="block text-sm leading-snug text-muted-foreground">{Number(vat) > 0 ? t("vatGoes", { sum: manat(vat) }) : t("vatWhy")}</span></span></label>
      )}
      {row.part === "expenses" && (
        <div><span className="mb-2 block font-semibold">{t("whose")}</span>
          <div className="flex flex-wrap items-center gap-2">{SPENT_PLACES.map((one) => <Pill key={one} on={row.costAccount === SPENT_ACCOUNTS[one]} onPress={() => onChange({ costAccount: SPENT_ACCOUNTS[one] })} testId={`place-${one}`}>{t(`places.${one}`)}</Pill>)}
            <button type="button" aria-expanded={accounts} className={cn("min-h-10 text-sm font-semibold hover:underline", GO)} onClick={() => setAccounts(!accounts)} data-testid="row-accounts">{t("accounts")}</button></div>
          {accounts && (
            <div className="mt-3 grid gap-3 @[30rem]:grid-cols-2">
              <Select label={t("account")} value={row.costAccount} onChange={(costAccount) => onChange({ costAccount })} options={place.chart.map((one) => ({ value: one.code, text: `${one.code} ${one.name}` }))} testId="row-account" />
              <Select label={t("article")} value={row.costItemId ?? ""} onChange={(costItemId) => onChange({ costItemId: costItemId || null })} options={[{ value: "", text: t("articleUsual") }, ...place.costItems.map((one) => ({ value: one.id, text: one.name }))]} testId="row-article" />
            </div>
          )}
        </div>
      )}
    </>
  )
}

export function Select({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (value: string) => void; options: readonly { value: string; text: string }[]; testId: string }) {
  return <label className="block"><span className="mb-1.5 block font-semibold">{label}</span><select value={value} onChange={(event) => onChange(event.target.value)} className="h-12 w-full rounded-xl border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={testId}>{options.map((one) => <option key={one.value} value={one.value}>{one.text}</option>)}</select></label>
}
export const AddTile = ({ part, picture, onPress }: { part: ReportPart; picture: "goods" | "transport" | "debt"; onPress: () => void }) => {
  const t = useTranslations("erpWork.accountable")
  return (
    <button type="button" onClick={onPress} className={cn(chosen(false), "min-h-20 border-dashed border-border bg-transparent p-3 hover:border-primary hover:bg-primary/5")} data-testid={`add-${part}`}>
      <Picture name={`spent-${picture}`} from="accounting" /><span className="min-w-0"><b className="block font-bold leading-snug">{t(`adds.${part}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`adds.${part}.text`)}</span></span>
    </button>
  )
}
