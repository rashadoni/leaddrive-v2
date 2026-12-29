"use client"

/** One payment in currency (ERP card 047j, rules D-13.4–D-13.7): what left and what came, which invoices it paid, what the rate did — and what may be done with it. */
import { useCallback, useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, Loader2, Pencil } from "lucide-react"
import { BackTo } from "@/components/erp/asset-parts"
import { CurrencyForm } from "@/components/erp/currency-form"
import { currencyAddress, CurrencySign, rateText, sumIn } from "@/components/erp/currency-parts"
import { EntriesOfDocument } from "@/components/erp/document-entries"
import { pressKey } from "@/components/erp/document-state"
import { GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { BLOCK, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { isExchange, isZero, signOf, type CurrencyPaymentCard } from "@/lib/erp/currency"
import { cn } from "@/lib/utils"

type Action = "post" | "unpost" | "mark" | "unmark"

export function CurrencyPaymentPage({ id }: { id: string }) {
  const t = useTranslations("erpWork.currency")
  const router = useRouter()
  const query = useSearchParams()
  const problemText = useErpProblem()
  const [data, setData] = useState<{ payment: CurrencyPaymentCard; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const [editing, setEditing] = useState(false)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const { day, moment } = useDays()
  const read = useCallback(() => erpRequest<{ payment: CurrencyPaymentCard; mayWrite: boolean }>(`/currency/payments/${encodeURIComponent(id)}`), [id])
  useEffect(() => {
    let live = true
    read().then((next) => { if (live) setData(next) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [read, problemText])
  if (!data) return <div className="space-y-3 p-4 md:p-6"><BackTo href={currencyAddress()}>{t("name")}</BackTo>{failed ? <p className="text-destructive" role="alert" data-testid="currency-failed">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  const { payment, mayWrite } = data
  if (editing) return <CurrencyForm saved={payment} onLeave={() => setEditing(false)} onSaved={(card) => { setData({ ...data, payment: card }); setEditing(false); setFailed("") }} />
  const posted = payment.state === "posted", marked = payment.state === "marked", exchange = isExchange(payment.operation), buys = payment.operation === "currency_buy"
  const press = async (action: Action) => {
    setBusy(true)
    setFailed("")
    try {
      await erpRequest(`/payments/bank_out/${encodeURIComponent(id)}/state`, { method: "POST", body: { action, key: pressKey() } })
      setData(await read())
      setMore(false)
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const sum = sumIn(payment.currencyAmount, payment.currency), manats = manat(payment.amount)
  const quiet: Action[] = marked ? ["unmark"] : posted ? ["unpost", "mark"] : ["mark"]
  const rate = `1 ${signOf(payment.currency)} = ${rateText(payment.rate)} ₼`
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="currency-payment-page">
      <BackTo href={currencyAddress(payment.legalEntityId)}>{t("name")}</BackTo>
      {query.get("done") === "1" && posted && (
        <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-emerald-600/12 p-4 md:p-5" role="status" data-testid="currency-done">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span>
          <p className="min-w-0 flex-1 basis-48 text-xl font-extrabold leading-tight">{t(`done.${payment.operation}`)}</p>
          <Button variant="outline" className="min-h-11 max-sm:w-full" onClick={() => router.push(currencyAddress(payment.legalEntityId))} data-testid="currency-home">{t("toCurrency")}</Button>
        </div>
      )}
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section className={BLOCK}>
          <div className="mb-4 flex flex-wrap items-center gap-x-3.5 gap-y-2">
            <CurrencySign currency={payment.currency} />
            <div className="min-w-0 flex-1 basis-52"><h1 className={cn("break-words text-2xl font-extrabold leading-tight", marked && "text-muted-foreground line-through")} data-testid="currency-payment-title">{t(`did.${payment.operation}`)}{payment.counterpartyName && `: ${payment.counterpartyName}`}</h1><p className="text-sm text-muted-foreground">{[payment.number, moment(payment.date), payment.authorName].filter(Boolean).join(" · ")}</p></div>
            <Tag tone={posted ? "good" : marked ? "bad" : "hot"} testId="currency-state">{t(`states.${payment.state}`)}</Tag>
          </div>
          {failed && <p className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="currency-failed">{failed}</p>}
          <p className={cn("text-4xl font-extrabold leading-tight tabular-nums", !posted ? "text-muted-foreground" : buys && "text-emerald-700 dark:text-emerald-300")} data-testid="currency-sum">{buys ? "+" : payment.operation === "own_transfer" ? "" : "−"}{sum}</p>
          <p className="text-lg text-muted-foreground tabular-nums" data-testid="currency-manats">{t(exchange ? (buys ? "paidFor" : "gotFor") : "equals", { sum: manats })}</p>
          <dl className="mt-4 divide-y border-t">
            {([["from", payment.bankAccountName], ["to", payment.otherBankAccountName], ["rate", `${rate}${payment.rateByHand ? `, ${t("byHand")}` : ""}`], ["purpose", payment.purpose], ["paper", payment.paperNumber], ["comment", payment.comment]] as const).filter(([, value]) => value).map(([name, value]) => <div key={name} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2.5"><dt className="text-muted-foreground">{t(`about.${name}`)}</dt><dd className="min-w-0 break-words text-right font-semibold" data-testid={`about-${name}`}>{value}</dd></div>)}
          </dl>
          {mayWrite && (
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              {!marked && <Button variant={posted ? "outline" : "default"} className="min-h-11 px-6 text-base" onClick={() => setEditing(true)} disabled={busy} data-testid="currency-edit"><Pencil className="size-4" aria-hidden /> {t(posted ? "correct" : "finish")}</Button>}
              <Button variant="ghost" className={cn("min-h-11 px-5 text-base", GO)} aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="currency-more">{t("more")} <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden /></Button>
              {busy && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />}
              {more && <div className="flex w-full flex-wrap gap-2 rounded-2xl bg-muted/60 p-3.5">{quiet.map((one) => <Button key={one} variant="outline" className="min-h-10" disabled={busy} onClick={() => void press(one)} data-testid={`currency-${one}`}>{t(`press.${one}`)}</Button>)}</div>}
            </div>
          )}
        </section>
        <div className="space-y-4">
          {payment.repaid.length > 0 && (
            <section className={BLOCK} data-testid="currency-repaid"><h2 className="mb-1 text-xl font-extrabold leading-snug">{t("whatItPaid")}</h2>
              <ul className="divide-y">{payment.repaid.map((one) => <li key={`${one.documentId}-${one.debtKind}`} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2.5"><b className="min-w-0 break-words font-bold">{one.debtKind === "advance" ? t("aheadText") : t("invoiceOf", { number: one.number.replace(/^.*?-?0*(\d+)$/, "$1"), day: day(one.date) })}</b><span className="text-right"><b className="block whitespace-nowrap tabular-nums">{sumIn(one.currencyAmount, payment.currency)}</b><span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{manat(one.amount)}</span></span></li>)}</ul></section>
          )}
          {posted && (!isZero(payment.difference.gain) || !isZero(payment.difference.loss)) && (
            <section className={BLOCK} data-testid="currency-difference"><h2 className="mb-3 text-xl font-extrabold leading-snug">{t(exchange ? "whatBankDid" : "whatRateDidHere")}</h2>
              <div className="grid grid-cols-2 gap-2.5">{([["gain", "text-emerald-700 dark:text-emerald-300"], ["loss", "text-red-700 dark:text-red-300"]] as const).map(([side, tone]) => <div key={side} className="rounded-2xl bg-muted/60 p-3.5"><span className="block text-muted-foreground">{t(side)}</span><b className={cn("block break-words text-2xl font-extrabold tabular-nums", tone)}>{manat(payment.difference[side])}</b></div>)}</div></section>
          )}
          {!posted && !marked && <p className={cn(BLOCK, "text-muted-foreground")} data-testid="currency-draft">{t("draftMeans")}</p>}
        </div>
      </div>
      {posted && <EntriesOfDocument id={payment.id} version={payment.updatedAt} />}
    </div>
  )
}
