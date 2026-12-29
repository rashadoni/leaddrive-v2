"use client"

/**
 * A payment in three questions (ERP card 032; the owner's pictures docs/mockups/erp-money, «Давай»): what the money is for →
 * to whom and for what → is it right. The unpaid invoices are pressed, not typed; the paper and what changes stand beside.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, Loader2, Pencil, Search, Trash2, Undo2 } from "lucide-react"
import { PersonPick } from "@/components/erp/accountable-parts"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { AccountPills, AccountWays, ChartChoice, DepositHint, GO, manat, OPERATION_DRAWING, PaymentChange, PaymentContract, PaymentPaper, PlaceShare, figure, useGlance, usePlaceName } from "@/components/erp/payment-parts"
import { isSum, paymentPage, type FormField, type PaymentWork } from "@/components/erp/payment-state"
import { useContractText } from "@/components/erp/document-contract"
import { EntriesInPlace, EntriesOfDocument, entriesAddress } from "@/components/erp/document-entries"
import { erpRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { PrintCommand } from "@/components/erp/print-parts"
import { Badge, BLOCK, Picture, Pill, StepsBar, Tag, Tile, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { comesIn, type MoneyKind, type MoneyOperation } from "@/lib/erp/money-documents"
import { asksParty, cashMoves, isBank, PURPOSE_MAX, throughDeposit, VAT_KINDS, vatDueOfParts, type PaymentCommand } from "@/lib/erp/payments"
import type { OwedParty, PaymentAction } from "@/lib/erp/payments-store"
import { cn } from "@/lib/utils"

export type PayStep = "what" | "for" | "check"
const STEPS: readonly PayStep[] = ["what", "for", "check"]
const MAIN = "min-h-12 px-7 text-base font-semibold max-sm:grow max-sm:px-4"
const SIDE = "min-h-12 px-5 text-base max-sm:px-3"
/** Money between our own places is one document in words; the program's second one, which moves nothing, is written in the sheet. */
const TILES: Record<MoneyKind, readonly { operation: MoneyOperation; other?: readonly [MoneyKind, MoneyOperation] }[]> = {
  bank_out: [{ operation: "supplier_payment" }, { operation: "tax" }, { operation: "own_transfer" }, { operation: "cash_withdrawal", other: ["cash_in", "from_bank"] }, { operation: "bank_fee" }, { operation: "customer_refund" }, { operation: "other_settlement" }, { operation: "other_out" }],
  bank_in: [{ operation: "customer_payment" }, { operation: "supplier_refund" }, { operation: "from_own_account", other: ["bank_out", "own_transfer"] }, { operation: "cash_deposit", other: ["cash_out", "to_bank"] }, { operation: "other_settlement" }, { operation: "other_in" }],
  cash_in: [{ operation: "customer_payment" }, { operation: "from_bank" }],
  cash_out: [{ operation: "supplier_payment" }, { operation: "to_bank" }, { operation: "customer_refund" }, { operation: "other_out" }],
}
const STEP_OF: Partial<Record<FormField, PayStep>> = { operation: "what" }

const Question = ({ children, second = false }: { children: ReactNode; second?: boolean }) => <h2 className={cn("mb-3 text-xl font-extrabold leading-snug", second && "mt-7")}>{children}</h2>
export function Failed({ text }: { text: string }) {
  return text ? <p className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="payment-failed">{text}</p> : null
}

export function PaymentSteps({ work, looks, onDone }: { work: PaymentWork; looks: ReactNode; /** Written; `posted` — into the books, or kept as a draft. */ onDone: (id: string, posted: boolean) => void }) {
  const t = useTranslations("erpWork.payment")
  const steps = useTranslations("erpWork.steps")
  const router = useRouter()
  const guide = useScreenGuide("payment")
  const { kind, form, operation, saved, posted, busy, failed, total, start } = work
  const [step, setStep] = useState<PayStep>(() => (!operation ? "what" : saved && !work.check().length ? "check" : "for"))
  const [reached, setReached] = useState(() => STEPS.indexOf(step))
  const top = useRef<HTMLDivElement>(null)
  const go = (next: PayStep) => {
    setStep(next)
    setReached((before) => Math.max(before, STEPS.indexOf(next)))
    if ((top.current?.getBoundingClientRect().top ?? 0) < 0) top.current?.scrollIntoView?.({ block: "start" })
  }
  const forward = () => {
    const missing = work.check()
    work.setWrong(missing)
    if (!missing.length) go("check")
  }
  const write = async (how: "write" | "post") => {
    const card = await work.write(how)
    if (card) { onDone(card.id, card.state === "posted"); return }
    const [first] = work.check()
    if (first) setStep(STEP_OF[first.field] ?? "for")
  }
  const choose = (one: (typeof TILES)[MoneyKind][number]) => {
    if (one.other) { router.push(`${paymentPage(one.other[0])}?operation=${one.other[1]}${form.bankAccountId ? `&account=${form.bankAccountId}` : ""}`); return }
    if (one.operation !== operation) work.chooseOperation(one.operation)
    go("for")
  }
  const buttons = (main: ReactNode, side?: ReactNode) => (
    <div className="mt-6 flex flex-wrap items-center gap-2.5 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:rounded-b-2xl max-sm:border-t max-sm:bg-card max-sm:p-3" data-testid="payment-buttons">
      {main}{side}<Button variant="ghost" className={cn(SIDE, GO)} onClick={() => go(STEPS[STEPS.indexOf(step) - 1])} disabled={busy} data-testid="payment-back">{steps("back")}</Button>
    </div>
  )
  const draft = !posted && <Button variant="outline" className={SIDE} onClick={() => void write("write")} disabled={busy} data-testid="payment-draft">{steps("draft")}</Button>
  const tiles = TILES[kind].filter((one) => one.other || work.operations.includes(one.operation))
  const wide = step !== "what"
  const [folder, name] = operation ? OPERATION_DRAWING[operation] : (["accounting", comesIn(kind) ? "in" : "pay"] as const)
  return (
    <div ref={top} className={cn("grid scroll-mt-20 items-start gap-4", wide && "@[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]")} data-testid="payment-steps">
      <section className={cn(BLOCK, "@container")}>
        <div className="mb-4 flex flex-wrap items-center gap-3.5">
          <Picture name={step === "what" ? (comesIn(kind) ? "in" : "pay") : name} from={step === "what" ? "accounting" : folder} size={step === "what" ? "lg" : "md"} />
          <div className="min-w-0 flex-1 basis-52">
            <h1 className="text-2xl font-extrabold leading-tight" data-testid="payment-title">{step === "what" || !operation ? t(`${kind}.title`) : t(`titles.${kind}.${operation}` as never)}</h1>
            <p className="text-muted-foreground">{step === "what" || !operation ? t(`${kind}.text`) : `${t(`documents.${kind}`)}${saved ? ` ${saved.number}` : ""}`}</p>
            <GuideButton guide={guide} />
          </div>
          {looks}
        </div>
        {guide.open && <div className="mb-4"><GuidePanel guide={guide} /></div>}
        <StepsBar steps={STEPS.map((key) => ({ key, name: t(`steps.${key}`) }))} at={step} reached={reached} onGo={go} />
        <Failed text={failed} />
        {step === "what" && (
          <div className={cn("grid gap-2.5 @[34rem]:grid-cols-2", tiles.length % 4 === 0 && tiles.length > 4 ? "@[64rem]:grid-cols-4" : tiles.length % 3 === 0 && "@[56rem]:grid-cols-3")} data-testid="payment-kinds">
            {tiles.map((one) => <Tile key={one.operation} picture={OPERATION_DRAWING[one.operation][1]} from={OPERATION_DRAWING[one.operation][0]} name={t(`tiles.${kind}.${one.operation}.name` as never)} text={t(`tiles.${kind}.${one.operation}.text` as never)} on={operation === one.operation} onPress={() => choose(one)} testId={`pay-${one.operation}`} />)}
          </div>
        )}
        {step === "for" && operation && (
          <>
            <Place work={work} />
            <ForStep key={operation} work={work} />
            {buttons(<Button className={MAIN} onClick={forward} disabled={busy} data-testid="payment-next">{steps("toCheck")}</Button>, draft)}
            {work.wrong.length > 0 && <p className="mt-3 text-sm font-semibold text-destructive" role="alert" data-testid="payment-missing">{t("missing")}</p>}
          </>
        )}
        {step === "check" && operation && (
          <>
            <CheckStep work={work} onGo={go} />
            <p className="-mb-2 mt-5 text-sm leading-snug text-muted-foreground" data-testid="post-means">{t(posted ? "postAgainMeans" : "postMeans")}</p>
            {buttons(<Button className={MAIN} onClick={() => void write("post")} disabled={busy} data-testid="payment-post">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {steps("post", { total: figure(total ?? "0") })}</Button>, draft)}
          </>
        )}
      </section>
      {wide && start && <aside className="grid min-w-0 gap-4"><PaymentPaper work={work} /><PaymentChange work={work} /><DepositHint work={work} /></aside>}
    </div>
  )
}

/** From which account or into which, of whom, on what day: said in a line, asked when a person presses it or when it is not known. */
function Place({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const words = useTranslations("erpDocuments")
  const { kind, start, form, op, has } = work
  const today = start.now.slice(0, 10)
  const { day } = useDays(today, true)
  const placeName = usePlaceName(start.accounts)
  const [open, setOpen] = useState(false)
  const several = start.legalEntities.length > 1
  const bank = isBank(kind)
  const shown = open || (several && !form.legalEntityId) || (bank && Boolean(form.legalEntityId) && !form.bankAccountId)
  const parts = [op?.other === "ourBank" ? "" : bank ? placeName(form.bankAccountId) : t("cashDesk"), several ? start.legalEntities.find((one) => one.id === form.legalEntityId)?.name : "", day(form.date)].filter(Boolean)
  return (
    <div className="mb-6" data-testid="payment-place">
      {!shown ? <p className="flex flex-wrap items-center gap-x-2 rounded-2xl bg-muted/60 px-4 py-2.5"><span className="min-w-0 flex-1 basis-52 break-words font-semibold">{parts.join(" · ")}</span><Button variant="ghost" size="sm" className={cn("min-h-9 text-sm", GO)} onClick={() => setOpen(true)} data-testid="change-place">{t("change")}</Button></p> : (
        <div className="grid gap-4 rounded-2xl bg-muted/60 p-4">
          {several && <div><h3 className="mb-2 font-bold">{t("ofWhom")}</h3><div className="flex flex-wrap gap-2">{start.legalEntities.map((one) => <Pill key={one.id} on={form.legalEntityId === one.id} onPress={() => work.chooseOrganization(one.id)} testId={`pay-entity-${one.id}`}>{one.name}</Pill>)}</div>{has("legalEntityId") && <FieldProblem text={words("problems.legalEntityId")} testId="problem-legalEntityId" />}</div>}
          {bank && op?.other !== "ourBank" && form.legalEntityId && <div><h3 className="mb-2 font-bold">{t(comesIn(kind) ? "toWhich" : "fromWhich")}</h3><AccountPills work={work} field="bankAccountId" /></div>}
          <div><Label htmlFor="payment-day" className="font-bold">{t("day")}</Label><Input id="payment-day" type="date" value={form.date.slice(0, 10)} onChange={(event) => event.target.value && work.change({ date: `${event.target.value}${form.date.slice(10)}` })} className="mt-1.5 h-11 w-44 bg-card tabular-nums" data-testid="payment-day" /></div>
        </div>
      )}
    </div>
  )
}

/** «Счет на оплату» (rule CH-04): the CRM invoice the money is for, and what of it was paid before. */
function OfInvoice({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment.crm")
  const { form, start, saved, operation } = work
  if (operation !== "customer_payment" || !form.invoice) return null
  const crm = !saved && start.crm?.invoice.id === form.invoice.id ? start.crm : null
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl bg-primary/10 p-3.5" data-testid="payment-invoice">
      <Picture name="sale" size="sm" />
      <div className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{t("of", { number: form.invoice.number })}</b>
        <span className="block text-sm leading-snug text-muted-foreground" data-testid="payment-invoice-left">{crm?.takes ? t("takes", { sum: manat(crm.takes.amount) }) : crm ? isSum(crm.paid) ? t("left", { total: manat(crm.invoice.total), paid: manat(crm.paid), left: manat(crm.left) }) : t("whole", { total: manat(crm.invoice.total) }) : t("total", { total: manat(form.invoice.total) })}</span></div>
      {!saved?.invoice?.takes && !crm?.takes && <Button variant="ghost" size="sm" className={cn("min-h-9 text-sm", GO)} onClick={() => work.change({ invoice: null })} data-testid="payment-invoice-clear">{t("clear")}</Button>}
    </div>
  )
}

/** To whom and for what: each kind of payment asks only its own. */
function ForStep({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const { kind, form, operation, op, settles, has } = work
  if (!operation || !op) return null
  const into = comesIn(kind)
  if (settles) {
    const chosen = Boolean(form.counterpartyId)
    return (
      <>
        <OfInvoice work={work} />
        <Party work={work} />
        {chosen && <PaymentContract work={work} />}
        {chosen && (op.back || settles === "other"
          ? <><SumAndVat work={work} />{op.back && <Returned work={work} />}</>
          : into ? <><SumAndVat work={work} /><Invoices work={work} /><AccountWays work={work} /><VatDue work={work} /></> : <><Invoices work={work} /><AccountWays work={work} /><SumAndVat work={work} /></>)}
      </>
    )
  }
  if (op.other) {
    const ours = op.other === "ourBank"
    return (
      <>
        {ours && <><Question>{t("fromWhich")}</Question><AccountPills work={work} field="bankAccountId" /></>}
        <Question second={ours}>{t(ours ? "toWhich" : into ? "fromWhichBank" : "toWhichBank")}</Question><AccountPills work={work} field="otherBankAccountId" without={ours ? form.bankAccountId : undefined} />
        <Question second>{t("howMuch")}</Question><Sum work={work} />
      </>
    )
  }
  if (op.person) return (
    <>
      <Question>{t(into ? "whichEmployeeBack" : "whichEmployee")}</Question>
      <PersonPick people={work.start.people} users={work.start.users} value={form.personId} onPick={(one) => work.change({ personId: one.id, personName: one.name })} wrong={has("personId") ? t("problems.personId") : ""} />
      <Question second>{t(into ? "howMuchCame" : "howMuch")}</Question><Sum work={work} />
    </>
  )
  return (
    <>
      <Question>{t(into ? "howMuchCame" : "howMuch")}</Question><Sum work={work} />
      {operation === "tax" ? <Taxes work={work} /> : operation === "bank_fee" ? <Party work={work} second /> : (
        <><Question second>{t(into ? "whatFrom" : "whatFor")}</Question><p className="-mt-1.5 mb-3 text-muted-foreground">{t("counterText")}</p>
          <div className="max-w-xl"><ChartChoice work={work} value={form.costAccount} first={into ? ["611.09", "611.10", "621.01"] : ["721.05", "731.10", "533.01", "731.09"]} onPick={(costAccount) => work.change({ costAccount })} label={t(into ? "whatFrom" : "whatFor")} invalid={has("costAccount")} testId="counter-account" /></div>
          {has("costAccount") && <FieldProblem text={t("problems.costAccount")} testId="problem-costAccount" />}</>
      )}
    </>
  )
}

const BIG = "h-14 w-full max-w-64 rounded-xl text-2xl font-extrabold tabular-nums md:text-2xl"
function Sum({ work, value, onChange }: { work: PaymentWork; value?: string; onChange?: (text: string) => void }) {
  const t = useTranslations("erpWork.payment")
  const { form, has, problemOf } = work
  return (
    <div>
      <span className="flex items-center gap-2.5"><Input value={value ?? form.amount} inputMode="decimal" placeholder="0,00" maxLength={20} aria-label={t("howMuch")} onChange={(event) => (onChange ? onChange(event.target.value) : work.change({ amount: event.target.value }))} className={cn(BIG, has("amount") && PROBLEM_FIELD)} autoComplete="off" data-testid="payment-amount" /><span className="text-2xl font-bold text-muted-foreground">₼</span></span>
      {has("amount") && <FieldProblem text={t(problemOf("amount") === "number" ? "problems.number" : "problems.amount")} testId="problem-amount" />}
    </div>
  )
}
/** «Neçə?» and «Bu məbləğdə ƏDV var?»: the program does not post a payment that has not said it (rule D-27). */
function SumAndVat({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const { kind, form, op, vat, picked, open, typedTotal, has } = work
  const words = useTranslations("erpDocuments")
  const kindNow = form.lines[0]?.vatKind ?? null
  // The cash desk charges a sum «Без НДС» 18 % on top, as the program does (rule D-26v): said before it is posted.
  const onTop = kind === "cash_in" && work.operation === "customer_payment" && work.start.split && kindNow === "exempt" && isSum(work.total) ? vatDueOfParts("0", "none", [work.total!])[0] : ""
  const inInvoices = (open?.debts ?? []).filter((one) => picked.includes(one.documentId)).reduce((all, one) => all + toUnits(one.vat, SCALE.money), 0n)
  return (
    <div className="mt-7 grid gap-x-8 gap-y-6 @[44rem]:grid-cols-[auto_minmax(0,1fr)]">
      <div><Question>{t(op?.back ? "howMuchBack" : comesIn(kind) ? "howMuchCame" : "howMuch")}</Question><Sum work={work} value={typedTotal} onChange={(total) => work.say({ total })} /></div>
      <div>
        <Question>{t("isVatInside")}</Question>
        {work.mixed ? (
          // The invoice has goods of different rates: each part keeps its own, and a person only says that they are right (rule D-26b).
          <div data-testid="vat-by-rates">
            <ul className="mb-2.5 divide-y rounded-2xl bg-muted/60 px-3.5">{form.lines.map((line) => <li key={line.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2.5"><span>{words(`rates.${line.vatRate}` as never)}</span><b className="tabular-nums">{line.amount} ₼</b></li>)}</ul>
            <Pill on={form.lines.every((line) => line.vatKind)} onPress={work.confirmRates} testId="vat-confirm">{t("ratesRight")}</Pill>
          </div>
        ) : <div className="flex flex-wrap gap-2">{VAT_KINDS.map((one) => <Pill key={one} on={kindNow === one} onPress={() => work.chooseVat(one)} testId={`vat-${one}`}>{t(`vatKinds.${one}`)}</Pill>)}</div>}
        <p className="mt-2 text-sm leading-snug text-muted-foreground" data-testid="vat-says">{isSum(vat) ? t("vatIs", { sum: manat(vat) }) : onTop ? t("vatOnTop", { sum: manat(onTop) }) : inInvoices > 0n && !kindNow ? t("vatInInvoices") : t("vatWhy")}</p>
        {has("vatKind") && <FieldProblem text={t("problems.vatKind")} testId="problem-vatKind" />}
        {has("vatAmount") && <FieldProblem text={t("problems.vatAmount")} testId="problem-vatAmount" />}
      </div>
    </div>
  )
}

const CARD = "flex min-h-[4.25rem] w-full items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-2.5 text-left transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
/** Who is paid or who paid: the ones with a debt first, the nearest day before the others. */
function Party({ work, second = false }: { work: PaymentWork; second?: boolean }) {
  const t = useTranslations("erpWork.payment")
  const steps = useTranslations("erpWork.steps")
  const { kind, form, operation, side, settles, op, start, open, debtNow, advanceNow, has } = work
  const today = start.now.slice(0, 10)
  const { day } = useDays(today, true)
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<{ of: string; parties: OwedParty[] } | null>(null)
  const bySide = settles === "supplier" || settles === "customer" ? side : "supplier"
  const listsDebts = Boolean(settles) && settles !== "other" && !op?.back
  const query = new URLSearchParams({ side: bySide ?? "supplier", ...(form.legalEntityId ? { organization: form.legalEntityId } : {}), ...(search.trim() ? { search: search.trim() } : {}) }).toString()
  const idle = Boolean(form.counterpartyId) || (!listsDebts && !search.trim())
  useEffect(() => {
    if (idle) return
    let live = true
    const timer = setTimeout(() => { erpRequest<{ parties: OwedParty[] }>(`/payments/parties?${query}`).then((read) => { if (live) setFound({ of: query, parties: read.parties }) }).catch(() => { if (live) setFound({ of: query, parties: [] }) }) }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [idle, query, search])
  const parties = !idle && found?.of === query ? found.parties : null
  const into = comesIn(kind)
  const said = (one: Pick<OwedParty, "debt" | "advance" | "due">) => [
    isSum(one.debt) ? t(side === "customer" ? "owesUs" : "weOweThem", { sum: manat(one.debt) }) : "", isSum(one.debt) && one.due ? (one.due < today ? t("late", { day: day(one.due) }) : t("until", { day: day(one.due) })) : "",
    !isSum(one.debt) && isSum(one.advance) ? t(side === "customer" ? "advanceAtUs" : "advanceAtThem", { sum: manat(one.advance) }) : "",
  ].filter(Boolean).join(" · ")
  const title = operation === "bank_fee" ? "whichBank" : op?.back ? (into ? "whoReturned" : "whomReturn") : into ? "whoPaid" : "whom"
  return (
    <section data-testid="payment-party">
      <Question second={second}>{t(title)}</Question>
      {form.counterpartyId ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/60 p-3" data-testid="party-chosen">
          <Badge name={form.counterpartyName} round />
          <span className="min-w-0 flex-1 basis-28"><b className="block break-words leading-snug">{form.counterpartyName}</b>{settles && settles !== "other" && open && <span className="block text-sm leading-snug text-muted-foreground" data-testid="party-owes">{said({ debt: debtNow, advance: advanceNow, due: null }) || t("nothingOwed")}</span>}</span>
          <Button variant="ghost" className={cn("min-h-10", GO)} onClick={() => { setSearch(""); work.chooseParty(null) }} data-testid="party-change">{t("changeParty")}</Button>
        </div>
      ) : (
        <>
          {parties === null && !idle && <Loader2 className="mb-3 size-5 animate-spin text-muted-foreground" aria-label={t(title)} />}
          {parties && parties.length > 0 && (
            <div className="mb-3 grid gap-2.5 @[34rem]:grid-cols-2" data-testid="owed-parties">
              {parties.map((one) => (
                <button key={one.id} type="button" className={CARD} onClick={() => { setSearch(""); work.chooseParty(one) }} data-testid={`party-${one.id}`}>
                  <Badge name={one.name} round />
                  <span className="min-w-0"><span className="block break-words font-bold leading-snug">{one.name}</span>{said(one) && <span className={cn("block text-sm leading-snug text-muted-foreground", isSum(one.debt) && one.due && one.due < today && "font-semibold text-orange-800 dark:text-orange-300")}>{said(one)}</span>}</span>
                </button>
              ))}
            </div>
          )}
          {parties?.length === 0 && <p className="mb-3 text-muted-foreground" data-testid="party-nothing">{search.trim() ? steps("nothingFound", { search: search.trim() }) : t(side === "customer" ? "nobodyOwes" : "oweNobody")}</p>}
          <Label htmlFor="payment-party">{steps(parties?.length && !search ? "otherParty" : "findParty")}</Label>
          <span className="relative mt-1.5 block"><Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input id="payment-party" value={search} onChange={(event) => setSearch(event.target.value)} className={cn("h-12 rounded-xl pl-10 text-base md:text-base", has("counterpartyId") && PROBLEM_FIELD)} autoComplete="off" data-testid="party-search" /></span>
          {has("counterpartyId") && <FieldProblem text={t("problems.counterpartyId")} testId="problem-counterpartyId" />}
        </>
      )}
    </section>
  )
}

/** The unpaid invoices: pressed one by one, or taken by themselves from the oldest. What is more than them is an advance. */
function Invoices({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const { kind, start, open, payFor, picked, repaid, total } = work
  const today = start.now.slice(0, 10)
  const { day } = useDays(today, true)
  const glance = useGlance(today)
  const say = useContractText()
  const contractOf = (id: string, name: string) => { const one = work.contracts.find((row) => row.id === id); return one ? (one.without ? say(one) : t("contractNamed", { name: say(one).replace(/^№\s*/, "") })) : name }
  const [all, setAll] = useState(false)
  if (!open) return <Loader2 className="mt-7 size-5 animate-spin text-muted-foreground" aria-label={t("whatFor")} />
  const into = comesIn(kind)
  const closed = (id: string) => repaid.find((one) => one.documentId === id && one.debtKind === "debt")?.amount.replace("-", "") ?? ""
  const advance = repaid.find((one) => one.documentId === null && one.debtKind === "advance")?.amount ?? ""
  const press = (id: string) => {
    const now = payFor === "picked" ? picked : open.debts.filter((one) => isSum(closed(one.documentId))).map((one) => one.documentId)
    const next = now.includes(id) ? now.filter((one) => one !== id) : [...now, id]
    work.say({ payFor: next.length ? "picked" : "oldest", picked: next })
  }
  const shown = all ? open.debts : open.debts.slice(0, 6)
  const own = payFor === null
  /** Made from an invoice, the payment offers the whole of it (rule D-28b): what was paid before is said, and the rest is one press. */
  const basis = work.saved ? null : work.start.based
  const left = basis ? open.debts.find((one) => one.documentId === basis.documentId)?.left ?? "0.00" : ""
  const based = basis && isSum(total) && toUnits(total!, SCALE.money) > toUnits(left, SCALE.money) ? { left, paid: fromUnits(toUnits(basis.total, SCALE.money) - toUnits(left, SCALE.money), SCALE.money) } : null
  return (
    <section className="mt-7" data-testid="payment-invoices">
      <Question>{t(into ? "whatCloses" : "whatFor")}</Question>
      {based && isSum(based.paid) && (
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-2xl bg-primary/10 p-3.5" data-testid="based-paid">
          <p className="min-w-0 flex-1 basis-56 leading-snug">{isSum(based.left) ? t("basedPaid", { paid: manat(based.paid), left: manat(based.left) }) : t("basedClosed")}</p>
          {isSum(based.left) && <Button variant="outline" className="min-h-10 bg-card max-sm:w-full" onClick={() => work.say({ payFor: "picked", picked: [work.start.based!.documentId], total: null })} data-testid="based-rest">{t("payRest", { sum: manat(based.left) })}</Button>}
        </div>
      )}
      {own && !work.mixed && <p className="mb-3 rounded-2xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="divided-in-sheet">{t("dividedInSheet")}</p>}
      {!open.debts.length && <p className="mb-3 rounded-2xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="no-debts">{t(into ? "noDebtsIn" : "noDebtsOut")}</p>}
      <ul className="grid gap-2.5">
        {shown.map((one) => {
          const part = closed(one.documentId), on = isSum(part)
          const whole = on && toUnits(part, SCALE.money) === toUnits(one.left, SCALE.money)
          const due = one.document.dueDate
          return (
            <li key={one.documentId}>
              <button type="button" aria-pressed={on} disabled={own} onClick={() => press(one.documentId)} data-testid={`invoice-${one.documentId}`} className={cn(CARD, "flex-wrap gap-y-1.5 px-3.5 py-3", on && "border-primary bg-primary/8 hover:border-primary")}>
                <span className={cn("grid size-6 shrink-0 place-items-center rounded-md border-2", on ? "border-primary bg-primary text-white" : "border-muted-foreground/40 bg-card")} aria-hidden>{on && <Check className="size-4" />}</span>
                <span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{glance(one.document)}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{on && !whole ? t("partCloses", { part: manat(part) }) : on && into ? t("closesWhole") : [contractOf(one.contractId, one.contractName), isSum(one.vat) ? t("vatOf", { sum: figure(one.vat) }) : ""].filter(Boolean).join(" · ")}</span></span>
                {due && <Tag tone={due < today ? "hot" : "plain"}>{due < today ? t("late", { day: day(due) }) : t("until", { day: day(due) })}</Tag>}
                <b className="ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(one.left)}</b>
              </button>
            </li>
          )
        })}
        {isSum(advance) && payFor !== "advance" && (
          <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border-2 border-primary bg-primary/8 px-3.5 py-3" data-testid="rest-advance">
            <Picture name="term" from="accounting" size="sm" /><span className="min-w-0 flex-1 basis-44"><b className="block leading-snug">{t(open.debts.length ? "restAdvance" : "isAdvance")}</b><span className="block text-sm leading-snug text-muted-foreground">{t(into ? "restAdvanceIn" : "restAdvanceOut")}</span></span><b className="ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(advance)}</b>
          </li>
        )}
      </ul>
      {open.debts.length > shown.length && <Button variant="ghost" className={cn("mt-1.5 min-h-10", GO)} onClick={() => setAll(true)} data-testid="all-invoices">{t("allInvoices", { count: open.debts.length })}</Button>}
      {open.debts.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Pill on={payFor === "oldest" && isSum(total)} onPress={() => work.say({ payFor: "oldest" })} testId="pay-oldest">{t("fromOldest")}</Pill>
          <Pill on={payFor === "advance"} onPress={() => work.say({ payFor: payFor === "advance" ? "oldest" : "advance" })} testId="pay-advance">{t(into ? "asAdvanceIn" : "asAdvance")}</Pill>
        </div>
      )}
      {work.has("settlementDocumentId") && <FieldProblem text={t("problems.settlementDocumentId")} testId="problem-settlementDocumentId" />}
    </section>
  )
}

/** Money that comes back: from the advances first, then the debt of the invoice that was paid last opens again. */
function Returned({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const { start, open, repaid } = work
  const glance = useGlance(start.now.slice(0, 10))
  if (!open || !repaid.length) return null
  const documentOf = (id: string | null) => [...open.advances, ...open.paid].find((one) => one.documentId === id)?.document
  /** Made from a return, the payment offers the whole of it (rule D-19a): what of it is still to be given back is one press. */
  const basis = work.saved ? null : start.based
  const left = basis ? open.advances.find((one) => one.documentId === basis.documentId)?.left ?? "0.00" : ""
  const over = basis && isSum(work.total) && toUnits(work.total!, SCALE.money) > toUnits(left, SCALE.money)
  return (
    <section className="mt-7" data-testid="payment-returned">
      <Question>{t("whatReturns")}</Question>
      {over && (
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-2xl bg-primary/10 p-3.5" data-testid="returned-over">
          <p className="min-w-0 flex-1 basis-56 leading-snug">{isSum(left) ? t("returnLeft", { left: manat(left) }) : t("returnNone")}</p>
          {isSum(left) && work.form.lines.length === 1 && <Button variant="outline" className="min-h-10 bg-card max-sm:w-full" onClick={() => work.changeLine(work.form.lines[0].key, { amount: figure(left), vatAmount: null })} data-testid="returned-rest">{t("payRest", { sum: manat(left) })}</Button>}
        </div>
      )}
      <ul className="grid gap-2.5">{repaid.map((one) => {
        const document = documentOf(one.documentId)
        return <li key={`${one.documentId}-${one.debtKind}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-muted/60 px-3.5 py-3"><span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{document ? glance(document) : t("noDocument")}</b><span className="block text-sm leading-snug text-muted-foreground">{t(one.debtKind === "advance" ? "advanceTaken" : "debtOpens")}</span></span><b className="ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(one.amount.replace("-", ""))}</b></li>
      })}</ul>
    </section>
  )
}

/** «НДС к начислению» of money from a buyer: never set by itself, and the screen says what that means (rule D-06). */
function VatDue({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const { kind, form, vat } = work
  // Where the VAT is not split off there is nothing to send: the sale has done it (rule S-01b).
  if (kind !== "bank_in" || !isSum(vat) || !work.start.split) return null
  return (
    <section className="mt-7">
      <Question>{t("vat")}</Question>
      <button type="button" role="switch" aria-checked={form.vatDue} onClick={() => work.change({ vatDue: !form.vatDue })} data-testid="vat-due" className={cn(CARD, "px-3.5 py-3", form.vatDue && "border-primary bg-primary/8 hover:border-primary")}>
        <Picture name="vatacc" from="accounting" size="sm" />
        <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{t("vatDue", { sum: manat(vat) })}</b><span className="block text-sm leading-snug text-muted-foreground">{t(form.vatDue ? "vatDueOn" : "vatDueOff")}</span></span>
        <span className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", form.vatDue ? "bg-primary" : "bg-muted-foreground/30")} aria-hidden><span className={cn("absolute top-1 size-5 rounded-full bg-white transition-[left]", form.vatDue ? "left-6" : "left-1")} /></span>
      </button>
    </section>
  )
}

/** «Hansı vergi?»: the taxes of the chart; the program itself puts «other taxes» (rule D-20). */
function Taxes({ work }: { work: PaymentWork }) {
  const t = useTranslations("erpWork.payment")
  const { form, start, has } = work
  const FIRST = ["521.02", "521.04.1", "521.12", "521.10"]
  const known = FIRST.filter((code) => start.chart.some((one) => one.code === code))
  const other = form.costAccount && !known.includes(form.costAccount)
  const [more, setMore] = useState(Boolean(other))
  return (
    <>
      <Question second>{t("whichTax")}</Question>
      <div className="flex flex-wrap gap-2" data-testid="taxes">{known.map((code) => <Pill key={code} on={form.costAccount === code && !more} onPress={() => { setMore(false); work.change({ costAccount: code }) }} testId={`tax-${code}`}>{t(`taxes.${code.replaceAll(".", "_")}` as never)}</Pill>)}<Pill on={more} onPress={() => setMore((before) => !before)} testId="tax-more">{t("otherTax")}</Pill></div>
      {more && <div className="mt-3 max-w-xl"><ChartChoice work={work} value={form.costAccount} first={start.chart.filter((one) => one.code.startsWith("521.") || one.code.startsWith("522.")).map((one) => one.code)} onPick={(costAccount) => work.change({ costAccount })} label={t("whichTax")} invalid={has("costAccount")} testId="tax-account" /></div>}
      {has("costAccount") && <FieldProblem text={t("problems.costAccount")} testId="problem-costAccount" />}
    </>
  )
}

function CheckStep({ work, onGo }: { work: PaymentWork; onGo: (step: PayStep) => void }) {
  const t = useTranslations("erpWork.payment")
  const steps = useTranslations("erpWork.steps")
  const { kind, start, form, operation, settles, repaid, open, total, vat, purpose, divided, places } = work
  const today = start.now.slice(0, 10)
  const { day } = useDays(today, true)
  const glance = useGlance(today)
  const placeName = usePlaceName(start.accounts)
  const [more, setMore] = useState(false)
  const into = comesIn(kind)
  const fact = (name: string, value: ReactNode, change = true, testId?: string) => (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5" data-testid={testId}>
      <dt className="w-36 shrink-0 text-muted-foreground max-sm:w-full max-sm:text-sm">{name}</dt><dd className="m-0 min-w-0 flex-1 break-words font-semibold">{value}</dd>
      {change && <Button variant="ghost" size="sm" className={cn("min-h-10 text-sm", GO)} onClick={() => onGo("for")}>{steps("change")}</Button>}
    </div>
  )
  const documentOf = (id: string | null) => [...(open?.debts ?? []), ...(open?.advances ?? []), ...(open?.paid ?? [])].find((one) => one.documentId === id)?.document
  const counter = start.chart.find((one) => one.code === form.costAccount)
  const article = form.cashFlowItemId === undefined ? "" : form.cashFlowItemId ?? "none"
  return (
    <>
      <Question>{steps("right")}</Question>
      <dl className="divide-y" data-testid="payment-facts">
        {form.counterpartyId && fact(t(into ? "payer" : "payee"), form.counterpartyName, true, "fact-party")}
        {work.op?.person && fact(t(into ? "payer" : "payee"), form.personName, true, "fact-person")}
        {operation === "customer_payment" && form.invoice && fact(t("crm.name"), form.invoice.number, true, "fact-invoice")}
        {settles && settles !== "other" && repaid.length > 0 && fact(t("whatFor"), repaid.map((one) => { const document = documentOf(one.documentId); return <span key={`${one.documentId}-${one.debtKind}`} className="block">{one.documentId === null ? t(one.debtKind === "advance" ? "advance" : "openDebt") : document ? glance(document) : "—"}: {manat(one.amount.replace("-", ""))}</span> }), true, "fact-for")}
        {counter && work.op?.counter && fact(t(into ? "whatFrom" : "whatFor"), `${counter.code} · ${counter.name}`, true, "fact-counter")}
        {fact(t("sum"), <>{manat(total ?? "0")}{isSum(vat) && <span className="block font-normal text-muted-foreground">{t("vatOf", { sum: figure(vat) })}</span>}</>, true, "fact-sum")}
        {divided && places.length === 2 ? fact(t(into ? "ways.in.title" : "ways.title"), places.map((one) => <span key={one.id} className="flex flex-wrap justify-between gap-x-3"><span>{placeName(one.id)}</span><span className="whitespace-nowrap tabular-nums">{manat(one.amount)}</span></span>), true, "fact-place") : fact(t(form.otherBankAccountId ? "way" : isBank(kind) ? "account" : "desk"), form.otherBankAccountId ? [placeName(form.bankAccountId), placeName(form.otherBankAccountId)][into ? "reverse" : "slice"]().join(" → ") : placeName(isBank(kind) ? form.bankAccountId : null), true, "fact-place")}
        {fact(t("day"), day(form.date), true, "fact-day")}
        <div className="flex flex-wrap items-start gap-x-4 gap-y-1 py-3">
          <dt className="w-36 shrink-0 pt-2 text-muted-foreground max-sm:w-full max-sm:text-sm"><Label htmlFor="payment-purpose" className="text-base font-normal">{t("purposeName")}</Label></dt>
          <dd className="m-0 min-w-0 flex-1 basis-60"><Textarea id="payment-purpose" value={purpose} rows={2} maxLength={PURPOSE_MAX} onChange={(event) => work.change({ purpose: event.target.value })} className="rounded-xl text-base md:text-base" data-testid="payment-purpose" /></dd>
        </div>
      </dl>
      <div className="mt-5 rounded-2xl border">
        <button type="button" aria-expanded={more} onClick={() => setMore((before) => !before)} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-4 text-left font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="payment-accountant">{t("forAccountant")} <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", more && "rotate-180")} aria-hidden /></button>
        {more && (
          <div className="grid gap-4 px-4 pb-4 pt-1 @[34rem]:grid-cols-2" data-testid="payment-accountant-fields">
            {isBank(kind) && <><div><Label htmlFor="payment-paper">{t("paperNumber")}</Label><Input id="payment-paper" value={form.paperNumber} maxLength={40} onChange={(event) => work.change({ paperNumber: event.target.value })} className="mt-1.5 h-11" autoComplete="off" data-testid="payment-paperNumber" /></div>
              <div><Label htmlFor="payment-paper-day">{t("paperDate")}</Label><Input id="payment-paper-day" type="date" value={form.paperDate} onChange={(event) => work.change({ paperDate: event.target.value })} className="mt-1.5 h-11 tabular-nums" data-testid="payment-paperDate" /></div></>}
            <div className="@[34rem]:col-span-2"><Label htmlFor="payment-article">{t("article")}</Label>
              <select id="payment-article" value={article} onChange={(event) => work.change({ cashFlowItemId: event.target.value === "" ? undefined : event.target.value === "none" ? null : event.target.value })} className="mt-1.5 h-11 w-full rounded-xl border border-input bg-card px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="payment-article">
                <option value="">{t("articleByKind")}</option><option value="none">{t("articleNone")}</option>{start.items.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </select></div>
            <div className="@[34rem]:col-span-2"><Label htmlFor="payment-comment">{t("comment")}</Label><Textarea id="payment-comment" value={form.comment} rows={2} maxLength={1000} onChange={(event) => work.change({ comment: event.target.value })} className="mt-1.5 rounded-xl" data-testid="payment-comment" /></div>
            <p className="text-sm text-muted-foreground @[34rem]:col-span-2">{t("inSheet")}</p>
          </div>
        )}
      </div>
      {operation && asksParty(operation) && !form.counterpartyId && <p className="mt-4 text-sm text-muted-foreground">{t("noPartyText")}</p>}
    </>
  )
}

/** A written payment as text: what happened in a sentence, what it paid, and the program's other commands under «Daha çox». */
export function PaymentText({ work, looks, fresh, onEdit }: { work: PaymentWork; looks: ReactNode; /** It was posted a moment ago, here. */ fresh: boolean; onEdit: () => void }) {
  const t = useTranslations("erpWork.payment")
  const text = useTranslations("erpWork.text")
  const words = useTranslations("erpDocuments")
  const router = useRouter()
  const { moment } = useDays()
  const { kind, start, saved, posted, marked, busy, failed, commands } = work
  const glance = useGlance(start.now.slice(0, 10))
  const placeName = usePlaceName(start.accounts)
  const [more, setMore] = useState(false)
  if (!saved) return null
  /** The goods through one account, the VAT through the other: two sums of one payment (cards 040a, 047n). */
  const two = throughDeposit(saved) ? cashMoves(kind, saved.operation, saved, saved.amount, saved.lines) : []
  const into = comesIn(kind), quiet = commands.filter((one): one is PaymentAction & PaymentCommand => one === "unpost" || one === "mark" || one === "unmark")
  const [folder, name] = OPERATION_DRAWING[saved.operation]
  const line = (key: string, title: string, under: string, sum: string) => <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5"><span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{title}</b>{under && <span className="block break-words text-sm leading-snug text-muted-foreground">{under}</span>}</span><b className="ml-auto whitespace-nowrap text-lg tabular-nums">{manat(sum.replace("-", ""))}</b></li>
  return (
    <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]" data-testid="payment-text">
      <div className="min-w-0 space-y-4">
        {fresh && posted && (
          <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-emerald-600/12 p-4 md:p-5" role="status" data-testid="payment-done">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span>
            <div className="min-w-0 flex-1 basis-48"><p className="text-xl font-extrabold leading-tight">{t(into ? "doneIn" : "doneOut")}</p><p className="text-sm text-muted-foreground">{text("doneText", { number: saved.number })}</p></div>
            <Button variant="outline" className="min-h-11 max-sm:w-full" onClick={() => router.push(paymentPage(kind))} data-testid="payment-another">{t("another")}</Button>
          </div>
        )}
        <section className={BLOCK}>
          <div className="mb-3 flex flex-wrap items-center gap-x-3.5 gap-y-2">
            <Picture name={name} from={folder} />
            <div className="min-w-0 flex-1 basis-52"><h1 className={cn("break-words text-2xl font-extrabold leading-tight", marked && "text-muted-foreground line-through")} data-testid="payment-said">{t(`titles.${kind}.${saved.operation}` as never)}{saved.counterpartyName && `: ${saved.counterpartyName}`}</h1><p className="text-sm text-muted-foreground">{t(`documents.${kind}`)} {saved.number} · {moment(saved.date)}</p></div>
            <Tag tone={posted ? "good" : marked ? "bad" : "plain"} testId="payment-state">{words(`states.${saved.state}`)}</Tag>{looks}
          </div>
          <Failed text={failed} />
          {marked && <p className="mb-3 rounded-xl bg-muted/60 px-4 py-3 text-muted-foreground">{words("markedHint")}</p>}
          {!work.op?.moves && <p className="mb-3 rounded-xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="moves-nothing">{t(`twins.${saved.operation}` as never)}</p>}
          <p className={cn("text-4xl font-extrabold leading-tight tabular-nums", !posted ? "text-muted-foreground" : into && "text-emerald-700 dark:text-emerald-300")} data-testid="payment-sum">{into ? "+" : "−"}{manat(saved.amount)}</p>
          {two.length === 2 ? <div className="mt-3 grid gap-2.5 @[40rem]:grid-cols-2" data-testid="paid-from">{two.map((one) => <PlaceShare key={one.bankAccountId} part={one.bankAccountId === saved.otherBankAccountId ? "vat" : "goods"} name={placeName(one.bankAccountId)} amount={one.amount} />)}</div> : <p className="text-muted-foreground">{saved.otherBankAccountId ? [placeName(saved.bankAccountId), placeName(saved.otherBankAccountId)][into ? "reverse" : "slice"]().join(" → ") : placeName(isBank(kind) ? saved.bankAccountId : null)}</p>}
          {saved.invoice && <p className="mt-1" data-testid="payment-of-invoice"><Link href={`/invoices/${saved.invoice.id}`} className={cn("font-semibold hover:underline", GO)}>{t("crm.of", { number: saved.invoice.number })}</Link></p>}
          {saved.repaid.length > 0 && work.settles !== "other" && <ul className="mt-3 divide-y border-t" data-testid="payment-repaid">{saved.repaid.map((one) => line(`${one.documentId}-${one.debtKind}`, one.own ? t(one.debtKind === "advance" ? "advance" : "openDebt") : one.document ? glance(one.document) : "—", one.own ? (one.debtKind === "advance" ? t(into ? "restAdvanceIn" : "restAdvanceOut") : "") : t(one.debtKind === "advance" ? "advanceTaken" : one.amount.startsWith("-") ? "paidPart" : "debtOpens"), one.amount))}</ul>}
          {saved.vat && (
            <div className="mt-3 flex items-start gap-3 rounded-2xl bg-muted/60 p-3.5" data-testid="payment-vat">
              <Picture name="vat" size="sm" />
              <div className="min-w-0"><b className="block leading-snug">{t(isSum(saved.vat.due) ? "vatSent" : "vatNotSent", { sum: manat(saved.vat.due) })}</b><span className="block text-sm leading-snug text-muted-foreground">{isSum(saved.vat.left) ? t("vatLeft", { sum: manat(saved.vat.left) }) : t("vatNoneLeft")}</span></div>
            </div>
          )}
          {(saved.purpose || saved.comment || saved.paperNumber) && <div className="mt-3 space-y-1 border-t pt-3">{saved.purpose && <p className="break-words"><span className="text-muted-foreground">{t("purposeName")}:</span> {saved.purpose}</p>}{saved.paperNumber && <p><span className="text-muted-foreground">{t("bankPaper")}</span> {[saved.paperNumber, saved.paperDate && documentDateText(saved.paperDate)].filter(Boolean).join(", ")}</p>}{saved.comment && <p className="break-words">{saved.comment}</p>}</div>}
          <div className="mt-5 flex flex-wrap items-center gap-2.5" data-testid="payment-commands">
            {commands.includes("write") && <Button variant="outline" className="min-h-11 px-6 text-base" onClick={onEdit} disabled={busy} data-testid="payment-edit"><Pencil className="size-4" aria-hidden /> {text("edit")}</Button>}
            {!marked && <PrintCommand kind={kind} id={saved.id} tall />}
            {!posted && commands.includes("post") && <Button className="min-h-11 px-6 text-base" onClick={onEdit} disabled={busy} data-testid="payment-continue">{t("continue")}</Button>}
            {quiet.length > 0 && <Button variant="ghost" className={cn("min-h-11 px-5 text-base", GO)} aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="payment-more">{text("more")} <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden /></Button>}
            {busy && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={words("loading")} />}
          </div>
          {more && <div className="mt-3 rounded-2xl bg-muted/60 p-3.5" data-testid="payment-quiet"><div className="flex flex-wrap gap-2">{quiet.map((one) => <Button key={one} variant="outline" className="min-h-10" onClick={() => void work.press(one)} disabled={busy} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}</div>{posted && <p className="mt-3 text-sm text-muted-foreground">{t("unpostText")}</p>}</div>}
        </section>
        {/* Posted, it says what it wrote (rule D-1.1); the twin of a transfer writes nothing. */}
        {posted && work.op?.moves && (two.length === 2
          ? <EntriesInPlace id={saved.id} version={saved.updatedAt} title={t("written")} side={<Link href={entriesAddress(saved.id)} className={cn("font-semibold hover:underline", GO)} data-testid="document-entries">{t("inBooks")}</Link>} />
          : <EntriesOfDocument id={saved.id} version={saved.updatedAt} />)}
      </div>
      <aside className="min-w-0"><PaymentPaper work={work} /></aside>
    </div>
  )
}
