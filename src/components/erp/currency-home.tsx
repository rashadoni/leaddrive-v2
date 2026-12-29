"use client"

/** «Валюта» (ERP card 047j, rule D-13.9; the owner's drawing docs/mockups/erp-currency): our money in dollars and euro, whom we owe in them, today's rate and what the rate did this month. */
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowRight, Loader2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { currencyPaymentAddress, CurrencySign, MoneyRow, newCurrencyAddress, rateText, sumIn } from "@/components/erp/currency-parts"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { BLOCK, Picture, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { added, isZero, readRate, USUAL_CURRENCIES, type CurrencyBoard, type CurrencyDebt, type RateRow } from "@/lib/erp/currency"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
/** Each currency summed by itself: they are never added together. */
function byCurrency(rows: readonly { currency: string; currencyAmount: string }[]) {
  const sums = new Map<string, string[]>()
  for (const { currency, currencyAmount } of rows) sums.set(currency, [...(sums.get(currency) ?? []), currencyAmount])
  return [...sums].map(([currency, all]) => ({ currency, sum: added(all) })).filter((one) => !isZero(one.sum))
}

export function CurrencyPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.currency")
  const guide = useScreenGuide("currency")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [data, setData] = useState<CurrencyBoard | null>(null)
  const [failed, setFailed] = useState("")
  const read = useCallback(() => erpRequest<CurrencyBoard>(`/currency${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`), [organization])
  useEffect(() => {
    let live = true
    read().then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [read, problemText])
  const debts = data?.debts.filter((one) => one.debtKind === "debt") ?? [], advances = data?.debts.filter((one) => one.debtKind === "advance") ?? []
  const have = byCurrency(data?.money ?? []), owe = byCurrency(debts)
  const list = (rows: { currency: string; sum: string }[]) => rows.map((one) => sumIn(one.sum, one.currency).replace(/,00(?=\u00a0\D*$)/, "")).join(", ")
  const title = !data || (!have.length && !owe.length) ? t("name") : owe.length ? t(have.length ? "title" : "titleOwe", { have: list(have), owe: list(owe) }) : t("titleHave", { have: list(have) })
  /** The rate has done something this month: it is said beside, and the operations go under both columns. */
  const moved = Boolean(data && (!isZero(data.month.gain) || !isZero(data.month.loss)))
  const nothing = data && !data.money.length && !data.debts.length
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="currency-page">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="currency" from="accounting" size="lg" />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-balance text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="currency-title">{title}</h1>
          <p className="text-muted-foreground">{t("means")}</p>
          <GuideButton guide={guide} />
        </div>
        {filter}
        {data?.mayWrite && data.money.length > 0 && (
          <div className="flex flex-wrap gap-2.5 max-sm:w-full">
            <Button asChild variant="outline" className="min-h-12 px-5 text-base max-sm:grow"><Link href={newCurrencyAddress("supplier_payment", organization)} data-testid="currency-pay">{t("paySupplier")}</Link></Button>
            <Button asChild className="min-h-12 px-6 text-base font-semibold max-sm:grow"><Link href={newCurrencyAddress("currency_buy", organization)} data-testid="currency-buy">{t("buy")}</Link></Button>
          </div>
        )}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="currency-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : (
        <div className={cn("grid gap-4 @[60rem]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]", !nothing && "items-start")}>
          <div className={cn(nothing ? "grid" : "space-y-4")}>
            {nothing ? <Nothing mayWrite={data.mayWrite} /> : (
              <>
                <section className={BLOCK} data-testid="currency-money">
                  <h2 className="text-xl font-extrabold leading-snug">{t("ourMoney")}</h2>
                  {data.money.length ? <ul className="divide-y">{data.money.map((one) => <MoneyRow key={one.bankAccountId} currency={one.currency} name={one.name} text={t(`names.${one.currency}` as never)} sum={sumIn(one.currencyAmount, one.currency)} manats={manat(one.today)} testId={`money-${one.bankAccountId}`} />)}</ul> : <p className="mt-2 text-muted-foreground">{t("noAccount")} <Link href="/accounting/settings/money" className={cn("font-semibold hover:underline", GO)}>{t("openAccount")}</Link></p>}
                  {data.mayWrite && data.money.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">{([["currency_sell", "sell"], ["own_transfer", "transfer"], ["bank_fee", "fee"]] as const).filter(([operation]) => operation !== "own_transfer" || data.money.some((one) => data.money.some((other) => other !== one && other.currency === one.currency))).map(([operation, word]) => <Button key={operation} asChild variant="outline" className="min-h-10"><Link href={newCurrencyAddress(operation, organization)} data-testid={`currency-${word}`}>{t(word)}</Link></Button>)}</div>
                  )}
                </section>
                <section className={BLOCK} data-testid="currency-debts">
                  <h2 className="text-xl font-extrabold leading-snug">{t("whomWeOwe")}</h2>
                  {debts.length ? <ul className="divide-y">{debts.map((one) => <Debt key={`${one.documentId}-${one.contractId}`} debt={one} today={data.today} organization={organization} mayWrite={data.mayWrite && data.money.length > 0} />)}</ul> : <p className="mt-1.5 text-muted-foreground">{t("oweNobody")}</p>}
                  {advances.length > 0 && <><h3 className="mt-4 border-t pt-3 font-bold">{t("paidAhead")}</h3><ul className="divide-y">{advances.map((one) => <MoneyRow key={`${one.documentId}-${one.contractId}`} currency={one.currency} name={one.counterpartyName} text={t("aheadText")} sum={sumIn(one.currencyAmount, one.currency)} manats={manat(one.amount)} testId={`advance-${one.documentId}`} />)}</ul></>}
                </section>
              </>
            )}
          </div>
          <div className="space-y-4">
            <Rates board={data} onWritten={() => read().then(setData).catch((error) => setFailed(problemText(error)))} />
            {!moved && data.moves.length > 0 && <Moves board={data} />}
            {moved && (
              <section className={BLOCK} data-testid="currency-month">
                <h2 className="mb-3 text-xl font-extrabold leading-snug">{t("whatRateDid")}</h2>
                <div className="grid grid-cols-2 gap-2.5">{([["gain", "text-emerald-700 dark:text-emerald-300"], ["loss", "text-red-700 dark:text-red-300"]] as const).map(([side, tone]) => <div key={side} className="rounded-2xl bg-muted/60 p-3.5"><span className="block text-muted-foreground">{t(side)}</span><b className={cn("block break-words text-2xl font-extrabold tabular-nums", tone)}>{manat(data.month[side])}</b></div>)}</div>
                <p className="mt-3 text-sm leading-snug text-muted-foreground">{t("rateMeans")}</p>
              </section>
            )}
          </div>
          {moved && data.moves.length > 0 && <div className="@[60rem]:col-span-2"><Moves board={data} wide /></div>}
        </div>
      )}
    </div>
  )
}

function Debt({ debt, today, organization, mayWrite }: { debt: CurrencyDebt; today: string; organization: string; mayWrite: boolean }) {
  const t = useTranslations("erpWork.currency")
  const { day } = useDays(today, true)
  const left = debt.dueDate ? daysBetween(today, debt.dueDate) : null
  const text = <>{t("invoiceOf", { number: debt.number.replace(/^.*?-?0*(\d+)$/, "$1"), day: day(debt.date) })}{left !== null && <> · {left < 0 ? <b className="font-semibold text-red-700 dark:text-red-300">{t("late", { days: -left })}</b> : t("until", { day: day(debt.dueDate!) })}</>}</>
  return <MoneyRow currency={debt.currency} name={debt.counterpartyName} text={text} sum={sumIn(debt.currencyAmount, debt.currency)} manats={manat(debt.today)} testId={`debt-${debt.documentId}`}
    side={mayWrite && <Button asChild variant="outline" className="min-h-11 px-5 max-sm:w-full"><Link href={newCurrencyAddress("supplier_payment", organization, { invoice: debt.documentId })} data-testid={`pay-${debt.documentId}`}>{t("pay")}</Link></Button>} />
}

/** Today's rate of each currency; one written by hand stands above the bank's (rule D-13.2). */
function Rates({ board, onWritten }: { board: CurrencyBoard; onWritten: () => Promise<unknown> }) {
  const t = useTranslations("erpWork.currency")
  const problemText = useErpProblem()
  const { day } = useDays(board.today, true)
  const [open, setOpen] = useState(false)
  const [currency, setCurrency] = useState(board.rates[0]?.currency ?? USUAL_CURRENCIES[0])
  const [text, setText] = useState("")
  const [on, setOn] = useState(board.today)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const rate = readRate(text), bank = board.rates.find((one) => one.source === "bank")
  const write = async (body: { currency: string; day: string; rate: string | null }) => {
    setBusy(true)
    setFailed("")
    try { await erpRequest("/currency/rates", { method: "PUT", body }); await onWritten(); setOpen(false); setText(""); setTried(false) } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const offered = [...new Set([...board.rates.map((one) => one.currency), ...USUAL_CURRENCIES])]
  return (
    <section className={BLOCK} data-testid="currency-rates">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-extrabold leading-snug">{t("rateToday")}</h2>{board.mayWrite && <Button variant="ghost" className={cn("-my-1 min-h-10 px-3 font-semibold", GO)} aria-expanded={open} onClick={() => setOpen((before) => !before)} data-testid="rate-hand">{t("writeOwn")}</Button>}</div>
      {board.rates.length ? <ul className="divide-y">{board.rates.map((one) => <Rate key={one.currency} rate={one} onBack={board.mayWrite && !busy ? () => void write({ currency: one.currency, day: one.day, rate: null }) : undefined} />)}</ul> : <p className="mt-1 text-muted-foreground" data-testid="rates-none">{t("noRates")}</p>}
      {bank && <p className="mt-2 text-sm text-muted-foreground">{t("ofBank", { day: day(bank.day) })}</p>}
      {open && (
        <div className="mt-3 space-y-3 rounded-2xl bg-muted/60 p-3.5" data-testid="rate-form">
          <div className="flex flex-wrap gap-2">{offered.map((one) => <button key={one} type="button" aria-pressed={currency === one} onClick={() => setCurrency(one)} className={cn("min-h-11 rounded-full border-2 px-4 font-bold", currency === one ? "border-primary bg-primary/8" : "border-transparent bg-card")} data-testid={`rate-of-${one}`}>{one}</button>)}</div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block min-w-0 grow basis-36"><span className="mb-1 block font-semibold">{t("oneIs", { currency })}</span><span className="flex items-center gap-2"><Input value={text} inputMode="decimal" placeholder="1,7000" maxLength={14} autoComplete="off" onChange={(event) => setText(event.target.value)} className="h-12 rounded-xl bg-card text-lg font-bold tabular-nums md:text-lg" data-testid="rate-value" /><b>₼</b></span></label>
            <label className="block"><span className="mb-1 block font-semibold">{t("onDay")}</span><input type="date" value={on} onChange={(event) => event.target.value && setOn(event.target.value)} className="h-12 rounded-xl border border-input bg-card px-3 tabular-nums" data-testid="rate-day" /></label>
          </div>
          {tried && !rate && <FieldProblem text={t("problems.rate")} testId="problem-rate" />}
          {failed && <p className="text-sm font-semibold text-red-700 dark:text-red-300" role="alert">{failed}</p>}
          <Button className="min-h-11 w-full text-base font-semibold" disabled={busy} onClick={() => { setTried(true); if (rate) void write({ currency, day: on, rate }) }} data-testid="rate-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("saveRate")}</Button>
        </div>
      )}
    </section>
  )
}
function Rate({ rate, onBack }: { rate: RateRow; onBack?: () => void }) {
  const t = useTranslations("erpWork.currency")
  const change = rate.before === null ? 0 : Number(rate.rate) - Number(rate.before)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5" data-testid={`rate-${rate.currency}`}>
      <CurrencySign currency={rate.currency} size="sm" /><span className="min-w-0 flex-1 basis-24 break-words leading-snug">{t(`names.${rate.currency}` as never)}{rate.source === "hand" && <> <Tag tone="hot">{t("byHand")}</Tag></>}</span>
      <span className="ml-auto text-right"><b className="block whitespace-nowrap text-lg font-extrabold tabular-nums">{rateText(rate.rate)} ₼</b>{change !== 0 && <span className="block whitespace-nowrap text-sm text-muted-foreground">{t(change > 0 ? "dearer" : "cheaper", { by: rateText(Math.abs(change).toFixed(6)) })}</span>}</span>
      {rate.source === "hand" && onBack && <button type="button" onClick={onBack} className={cn("min-h-9 w-full text-left text-sm font-semibold hover:underline", GO)} data-testid={`rate-back-${rate.currency}`}>{t("bankAgain")}</button>}
    </li>
  )
}

function Moves({ board, wide = false }: { board: CurrencyBoard; wide?: boolean }) {
  const t = useTranslations("erpWork.currency")
  const { day } = useDays(board.today)
  return (
    <section className={BLOCK} data-testid="currency-moves">
      <h2 className="mb-1 text-xl font-extrabold leading-snug">{t("whatWas")}</h2>
      <ul className={cn(wide ? "grid gap-x-8 @[60rem]:grid-cols-2" : "divide-y")}>{board.moves.slice(0, wide ? 12 : 6).map((one) => (
        <li key={one.id}><Link href={currencyPaymentAddress(one.id)} className="-mx-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-xl px-2 py-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`move-${one.id}`}>
          <CurrencySign currency={one.currency} size="sm" />
          <span className="min-w-0 flex-1 basis-36"><b className="block break-words font-bold leading-snug">{t(`did.${one.operation}` as never)}{one.counterpartyName && `: ${one.counterpartyName}`}{one.state === "draft" && <> <Tag tone="hot">{t("draft")}</Tag></>}</b><span className="block text-sm text-muted-foreground">{day(one.date)}</span></span>
          <span className="ml-auto text-right"><b className={cn("block whitespace-nowrap text-lg font-bold tabular-nums", one.state === "draft" && "text-muted-foreground")}>{one.operation === "own_transfer" ? "" : one.operation === "currency_buy" ? "+" : "−"}{sumIn(one.currencyAmount, one.currency)}</b><span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{manat(one.amount)}</span></span>
        </Link></li>
      ))}</ul>
    </section>
  )
}

/** No account in currency and nothing owed: what this page is for, and the two things it begins from. */
function Nothing({ mayWrite }: { mayWrite: boolean }) {
  const t = useTranslations("erpWork.currency")
  return (
    <section className={cn(BLOCK, "flex flex-col gap-4")} data-testid="currency-nothing">
      <div><h2 className="text-xl font-extrabold leading-snug">{t("nothing")}</h2><p className="mt-1 max-w-prose text-muted-foreground">{t("nothingText")}</p></div>
      <ol className="grid gap-2.5 @[34rem]:grid-cols-2">{([["accounting/bank", "account", "/accounting/settings/money"], ["warehouse/party", "contract", "/accounting/contracts"]] as const).map(([picture, step, href]) => (
        <li key={step} className="flex flex-col items-start justify-between gap-3 rounded-2xl bg-muted/60 p-4"><span className="flex items-start gap-3.5"><Picture name={picture} size="sm" /><span className="min-w-0"><b className="block font-bold leading-snug">{t(`first.${step}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`first.${step}.text`)}</span></span></span>
          {mayWrite && <Button asChild variant={step === "account" ? "default" : "outline"} className="min-h-11 w-full"><Link href={href} data-testid={`first-${step}`}>{t(`first.${step}.go`)}</Link></Button>}</li>
      ))}</ol>
      {/* What the program will do by itself, on sums anybody can count in the head. */}
      <div className="flex flex-1 flex-col justify-center gap-2.5 rounded-2xl bg-[#fdf1e7] p-4 dark:bg-orange-950/30" data-testid="currency-example">
        <b className="font-bold">{t("first.example.title")}</b>
        <div className="grid items-center gap-2.5 @[34rem]:grid-cols-[1fr_auto_1fr]">
          {([["bought", "1.7000", "17000.00"], ["grew", "1.7100", "17100.00"]] as const).map(([step, rate, manats], place) => (
            <Fragment key={step}>
              {place > 0 && <ArrowRight className="hidden size-5 text-muted-foreground @[34rem]:block" aria-hidden />}
              <div className="rounded-xl bg-card px-4 py-3"><span className="block font-semibold leading-snug">{t(`first.example.${step}`)}</span><span className="block text-sm text-muted-foreground">{t("first.example.rate", { rate: rateText(rate) })}</span><b className="mt-1 block text-lg font-extrabold tabular-nums">{sumIn(manats, "AZN")}</b></div>
            </Fragment>
          ))}
        </div>
        <p className="text-sm leading-snug">{t("first.example.more")}</p>
      </div>
    </section>
  )
}
