"use client"

/** A receipt under a contract in another currency (ERP card 047j, rules D-13.2, D-13.3): the rate it stands at — of the Central Bank or a person's own — and what the goods are worth in manats. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { rateText, sumIn } from "@/components/erp/currency-parts"
import type { DocumentWork } from "@/components/erp/document-state"
import { GO, manat } from "@/components/erp/payment-parts"
import { useDays } from "@/components/erp/work-parts"
import { Input } from "@/components/ui/input"
import { shortRate, signOf } from "@/lib/erp/currency"
import type { DocumentCard } from "@/lib/erp/documents-store"
import { cn } from "@/lib/utils"

/** «1 $ = 1,7000 ₼» with where it is from; a person may write the one of the customs or of the bank. */
export function RateField({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.currency")
  const { day } = useDays(undefined, true)
  const { form, currency, change, editable, isProblem } = work
  const [open, setOpen] = useState(false)
  if (!form || !currency) return null
  const sign = signOf(currency.code), link = cn("min-h-9 text-sm font-semibold hover:underline", GO)
  return (
    <div data-testid="document-rate">
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><b className="text-lg font-extrabold tabular-nums">{currency.rate ? `1 ${sign} = ${rateText(currency.rate)} ₼` : currency.waits && !currency.byHand ? "…" : t("noRate")}</b>
        {editable && !currency.byHand && <button type="button" className={link} onClick={() => { change({ ownRate: currency.bank ? shortRate(currency.bank.rate).replace(".", ",") : "" }); setOpen(true) }} data-testid="document-rate-own">{t("change")}</button>}</span>
      {currency.byHand && editable ? (
        <span className="mt-1 flex flex-wrap items-center gap-2"><Input value={form.ownRate ?? ""} autoFocus={open} inputMode="decimal" maxLength={14} autoComplete="off" aria-label={t("oneIs", { currency: currency.code })} onChange={(event) => change({ ownRate: event.target.value })} className={cn("h-11 w-36 rounded-xl text-lg font-bold tabular-nums md:text-lg", isProblem("rate") && PROBLEM_FIELD)} data-testid="document-rate-value" /><b>₼</b>
          <button type="button" className={link} onClick={() => { change({ ownRate: null }); setOpen(false) }} data-testid="document-rate-bank">{t("bankAgain")}</button></span>
      ) : <span className="block text-sm text-muted-foreground">{currency.byHand ? t("byHand") : currency.bank && (currency.bank.source === "hand" ? t("handOf", { day: day(currency.bank.day) }) : t("ofBank", { day: day(currency.bank.day) }))}</span>}
      {isProblem("rate") && <FieldProblem text={t("problems.rate")} testId="problem-document-rate" />}
    </div>
  )
}

/** What the document is in currency and in manats: beside the last button, and on a posted one. */
export function InManats({ sum, code, manats, testId }: { sum: string; code: string; manats: string | null; testId: string }) {
  const t = useTranslations("erpWork.currency")
  return (
    <div className="grid gap-2.5 @[34rem]:grid-cols-2" data-testid={testId}>
      <div className="rounded-2xl bg-muted/60 p-3.5"><span className="block text-sm text-muted-foreground">{t("weWillOwe")}</span><b className="block whitespace-nowrap text-2xl font-extrabold tabular-nums">{sumIn(sum, code)}</b></div>
      <div className="rounded-2xl bg-muted/60 p-3.5"><span className="block text-sm text-muted-foreground">{t("goodsFor")}</span><b className="block whitespace-nowrap text-2xl font-extrabold tabular-nums">{manats === null ? "—" : manat(manats)}</b></div>
    </div>
  )
}
/** The same of a written document. */
export const ofCard = (card: DocumentCard) => (card.currencyTotal === null || card.currencyTotal === undefined ? null : { sum: card.currencyTotal, code: card.currency, manats: card.totals.total })
