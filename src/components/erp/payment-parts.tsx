"use client"

/** What both looks of a payment are put together from (ERP card 032): names of its documents, the paper, what changes, a contract written on the way. */
import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, Loader2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { useContractText } from "@/components/erp/document-contract"
import { SearchChoice } from "@/components/erp/operation-parts"
import { isSum, paymentPage, readSum, type PaymentWork } from "@/components/erp/payment-state"
import { Block, Picture, Pill, Tile, useDays, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { bankAccountLabel, shortAccount, type BankAccountRow } from "@/lib/erp/bank-accounts"
import { formatFigure, fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { documentDateText, isReturnKind, LANDED_KIND } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { comesIn, type MoneyKind, type MoneyOperation } from "@/lib/erp/money-documents"
import { isBank, mayDivide } from "@/lib/erp/payments"
import type { SettlementGlance } from "@/lib/erp/payments-store"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

export const GO = "text-orange-800 dark:text-orange-300"
export const manat = (sum: string) => `${formatFigure(sum, SCALE.money).replace("-", "−")} ₼`
export const figure = (sum: string) => formatFigure(sum, SCALE.money).replace("-", "−")
/** The drawing of an operation: the folder and the name in it. */
export const OPERATION_DRAWING: Record<MoneyOperation, readonly [PictureFolder, string]> = {
  customer_payment: ["accounting", "in"], supplier_refund: ["accounting", "refund"], other_settlement: ["warehouse", "party"], from_own_account: ["accounting", "swap"], cash_deposit: ["accounting", "cash"], other_in: ["accounting", "in"],
  supplier_payment: ["warehouse", "receive"], customer_refund: ["accounting", "refund"], tax: ["accounting", "tax"], own_transfer: ["accounting", "swap"], cash_withdrawal: ["accounting", "cash"], bank_fee: ["accounting", "fee"],
  other_out: ["accounting", "other"], from_bank: ["accounting", "bank"], to_bank: ["accounting", "bank"], accountable_given: ["accounting", "accountable"], accountable_back: ["accounting", "accountable"],
  currency_buy: ["accounting", "currency"], currency_sell: ["accounting", "currency"],
}

/** «Вид операции» as the program calls it: two of them the cash desk names its own way (rule D-12). */
export function useOperationName() {
  const t = useTranslations("erpWork.money")
  return useCallback((kind: MoneyKind, operation: MoneyOperation) => (!isBank(kind) && t.has(`operationsOfCash.${operation}` as never) ? t(`operationsOfCash.${operation}` as never) : t(`operations.${operation}`)), [t])
}

/** «Приход NT00-000015 от 2 декабря», «Аванс от 5 декабря»: an invoice or an earlier payment as a person knows it. */
export function useGlance(today?: string) {
  const t = useTranslations("erpWork.payment.glance")
  const { day } = useDays(today, true)
  return useCallback((one: SettlementGlance) => {
    const name = one.kind === "receipt" ? "receipt" : one.kind === "sale" ? "sale" : one.kind === "operation" ? "operation" : one.kind === LANDED_KIND ? "landed" : isReturnKind(one.kind) ? (one.kind === "receipt_correction" ? "correction" : "return") : "payment"
    return t(name, { number: one.number.replace(/^.*?-?0*(\d+)$/, "$1"), day: day(one.date) })
  }, [day, t])
}
/** One of our places as it is called: an account of a bank, or the cash desk. */
export function usePlaceName(accounts: readonly BankAccountRow[]) {
  const t = useTranslations("erpWork.payment")
  return useCallback((id: string | null, long = false) => {
    if (!id) return t("cashDesk")
    const one = accounts.find((row) => row.id === id)
    return one ? (long ? bankAccountLabel(one) : one.kind === "vat_deposit" ? t("vatAccount") : `${one.bankName}, ${shortAccount(one.accountNumber)}`) : ""
  }, [accounts, t])
}

const Said = ({ children }: { children: string }) => <mark className="rounded bg-[#ffe9d9] px-1 font-semibold text-inherit">{children}</mark>
/** The document as it stands on paper: always on white, in both themes. */
export function PaymentPaper({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const documents = useTranslations("erpWork.payment.documents")
  const operationName = useOperationName()
  const { kind, start, saved, form, operation, settles, repaid, total, vat, purpose, open, divided } = work
  const glance = useGlance(start.now.slice(0, 10))
  const placeName = usePlaceName(start.accounts)
  if (!operation) return null
  const into = comesIn(kind)
  const documentOf = (id: string) => [...(open?.debts ?? []), ...(open?.advances ?? []), ...(open?.paid ?? [])].find((one) => one.documentId === id)?.document
  const organization = start.legalEntities.find((one) => one.id === form.legalEntityId)?.name ?? ""
  const row = (key: string, name: string, sum: string) => <tr key={key} className="border-b border-[#ece7e1] align-top"><td className="py-1.5 pr-2">{name}</td><td className="whitespace-nowrap py-1.5 text-right tabular-nums">{figure(sum.replace("-", ""))}</td></tr>
  return (
    <div className="rounded-lg bg-white px-5 py-5 text-[0.82rem] leading-relaxed text-[#26221e] shadow-md ring-1 ring-black/5" data-testid="payment-paper">
      <p className="text-[#7a726a]">{[organization, documentDateText(form.date).slice(0, 16)].filter(Boolean).join(" · ")}</p>
      <p className="mb-2 mt-1.5 text-[0.98rem] font-bold leading-snug">{documents(kind)}{saved ? ` ${saved.number}` : ""}</p>
      <p>{operationName(kind, operation)}</p>
      {(form.counterpartyName || form.personName) && <p>{t(into ? "payer" : "payee")} <Said>{form.counterpartyName || form.personName}</Said></p>}
      <p>{t(isBank(kind) ? "account" : "desk")} <Said>{placeName(isBank(kind) ? form.bankAccountId : null) || "—"}</Said>{form.otherBankAccountId && !divided && <> {into ? "←" : "→"} <Said>{placeName(form.otherBankAccountId)}</Said></>}</p>
      {divided && <p data-testid="paper-deposit">{t(into ? "vatTo" : "vatFrom")} <Said>{placeName(form.otherBankAccountId ?? "-") || "—"}</Said></p>}
      {form.paperNumber && <p>{t("bankPaper")} <Said>{[form.paperNumber, form.paperDate && form.paperDate.split("-").reverse().join(".")].filter(Boolean).join(", ")}</Said></p>}
      {repaid.length > 0 && settles && settles !== "other" && (
        <table className="mt-3 w-full border-collapse"><tbody>{repaid.map((one) => {
          const document = one.documentId ? documentOf(one.documentId) : null
          return row(`${one.contractId}-${one.documentId}-${one.debtKind}`, one.documentId === null ? t(one.debtKind === "advance" ? "advance" : "openDebt") : document ? glance(document) : "—", one.amount)
        })}</tbody></table>
      )}
      <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1 tabular-nums">
        {isSum(vat) && <><dt>{t("vatInside")}</dt><dd className="text-right">{figure(vat)}</dd></>}
        <dt className="pt-1 text-[0.95rem] font-bold">{t(into ? "comes" : "leaves")}</dt><dd className="pt-1 text-right text-[0.95rem] font-bold" data-testid="paper-total">{total === null ? "—" : manat(total)}</dd>
      </dl>
      {purpose && <p className="mt-3 border-t border-[#ece7e1] pt-3"><span className="block text-[#7a726a]">{t("purposeName")}</span><Said>{purpose}</Said></p>}
    </div>
  )
}

/** «Nə dəyişəcək»: the debt, the advance and the money of our places, before and after. */
export function PaymentChange({ work, done = false }: { work: PaymentWork; done?: boolean }) {
  const t = useTranslations("erpWork.payment")
  const { start, form, operation, settles, side, total, open, debtNow, advanceNow, moved, places, taken } = work
  const placeName = usePlaceName(start.accounts)
  if (!operation || total === null || !isSum(total)) return null
  const plus = (one: string, other: string) => fromUnits(toUnits(one, SCALE.money) + toUnits(other, SCALE.money), SCALE.money)
  const rows: { key: string; name: string; before: string; after: string }[] = []
  if (settles && settles !== "other" && open && form.counterpartyId) {
    const party = form.counterpartyName
    if (isSum(debtNow) || isSum(moved.debt)) rows.push({ key: "debt", name: t(side === "supplier" ? "weOwe" : "theyOwe", { party }), before: debtNow, after: plus(debtNow, moved.debt) })
    if (isSum(moved.advance)) rows.push({ key: "advance", name: t(side === "supplier" ? "ourAdvance" : "theirAdvance", { party }), before: advanceNow, after: plus(advanceNow, moved.advance) })
  }
  for (const one of places) rows.push({ key: `place-${one.id}`, name: t(one.id ? "moneyAt" : "moneyInCash", { place: placeName(one.id) }), before: one.before, after: one.after })
  if (taken) rows.push({ key: "vat", name: t("vatToTake"), ...taken })
  if (!rows.length) return null
  return (
    <Block title={t(done ? "changed" : "changes")} testId="payment-change">
      <ul className="grid gap-4">
        {rows.map((one) => {
          const before = Math.max(Number(one.before), 0), after = Math.max(Number(one.after), 0), most = Math.max(before, after, 0.01)
          const less = Number(one.after) < Number(one.before)
          return (
            <li key={one.key} data-change={one.key}>
              <span className="block break-words font-semibold leading-snug">{one.name}</span>
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 tabular-nums"><span className="whitespace-nowrap text-muted-foreground">{figure(one.before)}</span><b className={cn("whitespace-nowrap text-[1.05rem]", Number(one.after) < 0 && "text-destructive")}>→ {manat(one.after)}</b></span>
              <span className="relative mt-1.5 block h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <span className={cn("absolute inset-y-0 left-0 rounded-full", less ? "bg-foreground/15" : "bg-primary")} style={{ width: `${(Math.max(before, after) / most) * 100}%` }} />
                <span className={cn("absolute inset-y-0 left-0 rounded-full transition-[width]", less && "bg-primary")} style={{ width: `${(Math.min(before, after) / most) * 100}%`, ...(less ? {} : { background: "color-mix(in srgb, currentColor 32%, hsl(var(--card)))" }) }} />
              </span>
            </li>
          )
        })}
      </ul>
      {!done && places.some((one) => Number(one.after) < 0) && <p className="mt-3 text-sm leading-snug text-muted-foreground" data-testid="below-zero">{t("belowZero")}</p>}
    </Block>
  )
}

/** «Hansı müqavilə üzrə?»: asked only when it does not stand by itself; a new one is written right here. */
export function PaymentContract({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const words = useTranslations("erpWork.contract")
  const say = useContractText()
  const { contracts, settles, form, open, usual, payFor, busy, has, addContract, say: tell } = work
  const [adding, setAdding] = useState(false)
  const [fresh, setFresh] = useState({ number: "", date: "", validTo: "" })
  const [tried, setTried] = useState(false)
  if (!settles || !form.counterpartyId || !open) return null
  const offered = contracts.filter((one) => !one.closed || form.lines.some((line) => line.contractId === one.id))
  // Several contracts matter to an advance and where nothing is owed: a debt names its own.
  const asks = offered.length > 1 && payFor !== "picked" && !(payFor === "oldest" && open.debts.length > 0 && !work.op?.back)
  if (usual && !adding && offered.length === 1) return null
  if (offered.length > 1 && !asks && !adding) return null
  const stands = form.lines.find((line) => line.repay !== "document")?.contractId ?? null
  const bad = tried && !fresh.number.trim()
  const save = async () => {
    setTried(true)
    if (!fresh.number.trim()) return
    if (await addContract({ number: fresh.number.trim(), date: fresh.date || null, validTo: fresh.validTo || null })) { setAdding(false); setTried(false); setFresh({ number: "", date: "", validTo: "" }) }
  }
  return (
    <section className="mt-7" data-testid="payment-contract">
      <h2 className="mb-1 text-xl font-extrabold leading-snug">{offered.length ? t("whichContract") : words("question")}</h2>
      <p className="mb-3 text-muted-foreground">{t(settles === "other" ? "contractOther" : offered.length ? "contractWhich" : "contractOnce")}</p>
      <div className="flex flex-wrap gap-2">
        {offered.map((one) => <Pill key={one.id} on={stands === one.id && !adding} onPress={() => { setAdding(false); tell({ contractId: one.id }) }} testId={`pay-contract-${one.id}`}>{say(one)}</Pill>)}
        {!offered.some((one) => one.without) && settles !== "other" && <Pill on={false} onPress={() => { if (!busy) void addContract({ without: true }) }} testId="pay-contract-without">{words("none")}</Pill>}
        <Pill on={adding} onPress={() => setAdding((before) => !before)} testId="pay-contract-new">{offered.length ? words("another") : words("yes")}</Pill>
      </div>
      {adding && (
        <div className="mt-3 rounded-2xl bg-muted/60 p-4" data-testid="pay-contract-form">
          <div className="grid gap-3 @[34rem]:grid-cols-3">
            <div><Label htmlFor="pay-contract-number">{words("number")}</Label><Input id="pay-contract-number" value={fresh.number} maxLength={60} onChange={(event) => setFresh((before) => ({ ...before, number: event.target.value }))} className={cn("mt-1.5 h-11 bg-card", bad && PROBLEM_FIELD)} autoComplete="off" data-testid="pay-contract-number" />{bad && <FieldProblem text={t("problems.contractNumber")} />}</div>
            <div><Label htmlFor="pay-contract-date">{words("date")}</Label><Input id="pay-contract-date" type="date" value={fresh.date} onChange={(event) => setFresh((before) => ({ ...before, date: event.target.value }))} className="mt-1.5 h-11 bg-card tabular-nums" /></div>
            <div><Label htmlFor="pay-contract-to">{words("validTo")}</Label><Input id="pay-contract-to" type="date" value={fresh.validTo} onChange={(event) => setFresh((before) => ({ ...before, validTo: event.target.value }))} className="mt-1.5 h-11 bg-card tabular-nums" /></div>
          </div>
          <Button type="button" variant="outline" className="mt-3 min-h-11" disabled={busy} onClick={() => void save()} data-testid="pay-contract-save">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}{t("saveContract")}</Button>
        </div>
      )}
      {has("contractId") && !adding && <FieldProblem text={t("problems.contractId")} testId="problem-contractId" />}
    </section>
  )
}

/** One account of the chart; `first` stand before the others while nothing is searched. */
export function ChartChoice({ work, value, first = [], onPick, label, invalid = false, small = false, usual = "", clears = true, codeOnly = false, testId }: {
  work: { start: Pick<PaymentWork["start"], "chart">; editable: boolean }; value: string | null; first?: readonly string[]; onPick: (code: string | null) => void; label: string; invalid?: boolean; small?: boolean; /** What the program puts when nothing is chosen. */ usual?: string; clears?: boolean; /** In a row of the table: the name is under the cursor. */ codeOnly?: boolean; testId: string
}) {
  const t = useTranslations("erpWork.operations")
  const [search, setSearch] = useState("")
  const chart = work.start.chart
  const { options, more } = useMemo(() => {
    const words = foldWallText(search.trim())
    const found = words ? chart.filter((one) => one.code.startsWith(search.trim()) || foldWallText(one.name).includes(words)) : first.length ? first.flatMap((code) => chart.find((one) => one.code === code) ?? []) : chart
    return { options: found.slice(0, 12).map((one) => ({ key: one.code, name: one.name, lead: one.code })), more: found.length > 12 || (!words && first.length > 0) }
  }, [chart, first, search])
  const chosen = chart.find((one) => one.code === (value ?? usual))
  return (
    <SearchChoice label={label} placeholder={t("pickAccount")} find={t("findAccount")} options={options} more={more} onSearch={setSearch} onPick={onPick} onClear={value && clears ? () => onPick(null) : undefined} invalid={invalid} disabled={!work.editable} small={small} testId={testId}
      chosen={chosen && <span className="flex flex-wrap items-center gap-x-2.5" title={codeOnly ? chosen.name : undefined}><span className="whitespace-nowrap rounded-md border bg-card px-1.5 text-sm font-bold tabular-nums">{chosen.code}</span>{!codeOnly && <span className={cn("min-w-0 break-words", !small && "font-semibold")}>{chosen.name}</span>}</span>} />
  )
}

/** Our accounts as cards to press; of one there is nothing to choose. */
export function AccountPills({ work, field, without }: { work: PaymentWork; field: "bankAccountId" | "otherBankAccountId"; without?: string | null }) {
  const t = useTranslations("erpWork.payment")
  const { start, form, has, change } = work
  const placeName = usePlaceName(start.accounts)
  const ours = start.accounts.filter((one) => one.id !== without && (one.legalEntityId ?? form.legalEntityId) === form.legalEntityId && (!one.closedOn || one.id === form[field]))
  if (!ours.length) return <p className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/60 p-3.5" data-testid="no-account"><Picture name="bank" from="accounting" size="sm" /><span className="min-w-0 flex-1 font-semibold leading-snug">{t("noAccount")}</span><Button asChild variant="outline" className="min-h-10"><Link href="/accounting/settings/money">{t("addAccount")}</Link></Button></p>
  return (
    <>
      <div className="flex flex-wrap gap-2" data-testid={`choose-${field}`}>{ours.map((one) => <Pill key={one.id} on={form[field] === one.id} onPress={() => change({ [field]: one.id })} testId={`${field}-${one.id}`}>{placeName(one.id)}</Pill>)}</div>
      {has(field) && <FieldProblem text={t(work.problemOf(field) === "same" ? "problems.sameAccount" : `problems.${field}`)} testId={`problem-${field}`} />}
    </>
  )
}
/** One of our accounts and what of the payment goes through it: before and after. */
export function PlaceShare({ part, name, amount, before, after, testId }: { part: "goods" | "vat"; name: string; amount: string; before?: string; after?: string; testId?: string }) {
  const t = useTranslations("erpWork.payment.ways")
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl bg-muted/60 p-3" data-testid={testId}>
      <Picture name={part === "vat" ? "vatacc" : "bank"} from="accounting" />
      <div className="min-w-0 flex-1 basis-40">
        <span className="block text-sm leading-snug text-muted-foreground">{t(part)}</span>
        <b className="block break-words leading-snug">{name}</b>
        {before !== undefined && after !== undefined && <span className="block text-sm leading-snug tabular-nums text-muted-foreground">{t("onIt")} <span className="whitespace-nowrap">{figure(before)}</span> → <b className={cn("whitespace-nowrap text-foreground", after.startsWith("-") && "text-destructive")}>{manat(after)}</b></span>}
      </div>
      <b className="ml-auto whitespace-nowrap text-xl font-extrabold tabular-nums">{manat(amount)}</b>
    </div>
  )
}

/**
 * «Hansı hesabdan ödəyirik?» (card 040a, rules D-30–D-31b): the whole sum from one account, or its VAT from the deposit one. One account stands
 * by itself, as in the program; an organization without a deposit account is not asked. What is short there does not keep the payment (rule D-36).
 * Of a buyer's money the same is asked the other way round (card 047n, rule D-31a): the VAT the payment names came to the deposit account.
 */
export function AccountWays({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const router = useRouter()
  const { kind, start, saved, form, operation, divided, deposits, places, total, busy, has } = work
  const placeName = usePlaceName(start.accounts)
  if (!mayDivide(kind, operation) || (!deposits.length && !divided)) return null
  const into = comesIn(kind), said = (key: string) => t(`ways.${into ? "in." : ""}${key}` as never)
  const deposit = places.find((one) => one.id === form.otherBankAccountId)
  const short = divided && !into && deposit?.after.startsWith("-") ? deposit.after.slice(1) : ""
  const fill = async () => {
    // The payment waits as a draft while the money is moved: nothing that was typed is lost.
    const card = await work.write("write")
    if (card) router.push(`${paymentPage("bank_out")}?${new URLSearchParams({ operation: "own_transfer", [ORGANIZATION_PARAM]: form.legalEntityId, to: form.otherBankAccountId ?? "", sum: short, then: card.id })}`)
  }
  return (
    <section className="mt-7" data-testid="payment-ways">
      <h2 className="mb-3 text-xl font-extrabold leading-snug">{said("title")}</h2>
      <div className="grid gap-2.5 @[34rem]:grid-cols-2">
        <Tile picture="vatacc" from="accounting" name={said("two.name")} text={said("two.text")} on={divided} onPress={() => work.takeFromDeposit(true)} testId="way-two" />
        <Tile picture="bank" from="accounting" name={said("one.name")} text={said("one.text")} on={!divided} onPress={() => work.takeFromDeposit(false)} testId="way-one" />
      </div>
      {divided && deposits.length > 1 && <div className="mt-3 flex flex-wrap gap-2" data-testid="choose-deposit">{deposits.map((one) => <Pill key={one.id} on={form.otherBankAccountId === one.id} onPress={() => work.change({ otherBankAccountId: one.id })} testId={`deposit-${one.id}`}>{`${one.bankName}, ${shortAccount(one.accountNumber)}`}</Pill>)}</div>}
      {divided && into && isSum(total) && places.length < 2 && <p className="mt-2.5 rounded-2xl bg-primary/10 p-3.5 leading-snug" data-testid="way-no-vat">{t(form.lines.every((line) => line.vatKind) ? "ways.in.noVat" : "ways.in.sayVat")}</p>}
      {divided && isSum(total) && places.length === 2 && (
        <div className="mt-2.5 grid gap-2.5 @[40rem]:grid-cols-2" data-testid="way-places">
          {places.map((one) => <PlaceShare key={one.id} part={one.id === form.otherBankAccountId ? "vat" : "goods"} name={placeName(one.id)} amount={one.amount} before={one.before} after={one.after} testId={one.id === form.otherBankAccountId ? "from-deposit" : "from-account"} />)}
        </div>
      )}
      {short && isSum(short) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-2.5 rounded-2xl bg-primary/10 p-3.5" data-testid="deposit-short">
          <Picture name="term" from="accounting" size="sm" />
          <p className="min-w-0 flex-1 basis-56 leading-snug"><b className="block">{t("ways.short", { sum: manat(short) })}</b><span className="text-sm text-muted-foreground">{t("ways.shortText")}</span></p>
          {saved?.state !== "posted" && <Button variant="outline" className="min-h-10 bg-card max-sm:w-full" disabled={busy} onClick={() => void fill()} data-testid="deposit-fill">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("ways.fill", { sum: manat(short) })}</Button>}
        </div>
      )}
      {has("otherBankAccountId") && <FieldProblem text={t(work.problemOf("otherBankAccountId") === "same" ? "problems.sameAccount" : "problems.depositAccount")} testId="problem-otherBankAccountId" />}
    </section>
  )
}
/** The rule the program divides by, beside the form (rule D-31b). */
export function DepositHint({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment.ways")
  if (!work.divided) return null
  return <div className="flex items-center gap-3 rounded-2xl border bg-card p-3.5 shadow-xs" data-testid="deposit-hint"><Picture name="tax" from="accounting" size="sm" /><p className="min-w-0 text-sm leading-snug">{t(comesIn(work.kind) ? "in.hint" : "hint")}</p></div>
}

/** Whether the sum that is typed reads as a number. */
export const isNumber = (text: string) => readSum(text) !== null
