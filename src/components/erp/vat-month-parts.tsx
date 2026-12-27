"use client"

/** What both looks of «НДС за месяц» take (ERP card 039): a month inside a sentence, an invoice by its name, the search of an invoice. */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { figure } from "@/components/erp/payment-parts"
import { useInvoiceSearch, type VatWork } from "@/components/erp/vat-month-state"
import { useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { capitalMonth, monthCase, type MonthCase } from "@/lib/erp/month-cases"
import type { OffsetRow } from "@/lib/erp/vat-offset-store"

/** «LD00-000036» — «36»: the number as a person says it. */
export const shortNumber = (number: string) => number.replace(/^.*?-?0*(\d+)$/, "$1")
/** The words of a month in the reader's language; another year is said. */
export function useMonthWords(now: string) {
  const locale = useLocale()
  return (month: string, as: MonthCase, first = false) => {
    const text = monthCase(locale, month, as)
    return `${first ? capitalMonth(locale, text) : text}${month.slice(0, 4) === now.slice(0, 4) ? "" : ` ${month.slice(0, 4)}`}`
  }
}

/** «накладная № 36 · 4 ноября»; a day and its month stay on one line. */
export function useInvoiceName(now: string) {
  const t = useTranslations("erpWork.vatMonth")
  const { day } = useDays(now.slice(0, 10), true)
  return (of: { number: string; date: string }) => t("invoice", { number: shortNumber(of.number), day: day(of.date).replace(/ /g, "\u00a0") })
}

/** «Добавить накладную»: a search among the invoices whose VAT is not taken yet. */
export function InvoicePick({ work, onPick, onClose }: { work: VatWork; onPick: (row: OffsetRow) => void; onClose: () => void }) {
  const t = useTranslations("erpWork.vatMonth")
  const nameOf = useInvoiceName(work.answer.now)
  const [text, setText] = useState("")
  const rows = useInvoiceSearch(work.month, work.balancesOn, text)
  const free = rows?.filter((row) => !work.rows.some((one) => one.row?.settlementDocumentId === row.settlementDocumentId))
  return (
    <div className="mt-3 rounded-2xl bg-muted/60 p-3.5" data-testid="vat-pick">
      <div className="flex flex-wrap items-center gap-2.5"><Input value={text} autoFocus onChange={(event) => setText(event.target.value)} placeholder={t("find")} aria-label={t("find")} className="h-11 min-w-0 flex-1 basis-56 bg-card" autoComplete="off" data-testid="vat-find" /><Button variant="ghost" className="min-h-11" onClick={onClose}>{t("close")}</Button></div>
      {!free ? <Loader2 className="mt-3 size-5 animate-spin text-muted-foreground" aria-hidden /> : !free.length ? <p className="mt-3 text-muted-foreground" data-testid="vat-found-none">{t("foundNone")}</p> : (
        <ul className="mt-2.5 grid gap-1.5">{free.slice(0, 8).map((row) => (
          <li key={row.settlementDocumentId}><button type="button" onClick={() => onPick(row)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-card px-3.5 py-2.5 text-left hover:ring-2 hover:ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`vat-found-${row.settlementDocumentId}`}>
            <span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{row.counterpartyName}</b><span className="text-sm text-muted-foreground">{nameOf(row.document)}</span></span><span className="text-sm tabular-nums text-muted-foreground">{t("vatPaidOf", { paid: figure(row.paidVat), vat: figure(row.chargedVat) })}</span>
          </button></li>
        ))}</ul>
      )}
    </div>
  )
}
