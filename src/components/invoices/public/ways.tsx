"use client"

/** «Necə ödəyirsiniz?»: by card where the company takes it, and the details of a transfer — each is copied by a press. */
import { useEffect, useRef, useState } from "react"
import { Check, Copy, CreditCard, Loader2, Lock } from "lucide-react"
import { useTranslations } from "next-intl"
import { copyTextWithFallback } from "@/lib/copy-text"
import { accountText, payDetails, PURPOSE } from "@/lib/invoices/answers"
import type { PublicInvoice } from "@/lib/invoices/public-view"
import { sheetLanguage } from "@/lib/invoices/sheet-words"
import { cn } from "@/lib/utils"
import { Card, MAIN, MUTED, PLAIN, RING, usePageWords } from "./kit"

interface Detail { id: string; label: string; shown: string; value: string }

export function Ways({ invoice, paying, payError, onPay }: { invoice: PublicInvoice; paying: boolean; payError: string; onPay: () => void }) {
  const { t, locale, money } = usePageWords()
  const card = useTranslations("onlinePayment")
  const [copied, setCopied] = useState<{ id: string; ok: boolean; text: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const { seller } = invoice
  const pay = payDetails(seller)
  const details: Detail[] = pay ? [
    { id: "payee", label: t("payee"), shown: pay.name, value: pay.name },
    { id: "voen", label: t("voen"), shown: pay.voen, value: pay.voen },
    { id: "account", label: /^[A-Z]{2}\d{2}/i.test(pay.account) ? t("iban") : t("account"), shown: accountText(pay.account), value: pay.account },
    { id: "bank", label: t("bank"), shown: pay.bank, value: pay.bank },
    { id: "code", label: t("code"), shown: pay.bankCode, value: pay.bankCode },
    { id: "swift", label: t("swift"), shown: pay.swift, value: pay.swift },
    // A bank's form takes a bare number: no spaces between thousands, no sign of the currency.
    { id: "amount", label: t("amount"), shown: money(invoice.balanceDue, invoice.currency), value: invoice.balanceDue.toFixed(2) },
    { id: "purpose", label: t("purpose"), shown: PURPOSE[sheetLanguage(locale)](invoice.invoiceNumber), value: PURPOSE[sheetLanguage(locale)](invoice.invoiceNumber) },
  ].filter((one) => one.value) : []

  async function copy(id: string, text: string) {
    const ok = await copyTextWithFallback(text)
    clearTimeout(timer.current)
    setCopied({ id, ok, text })
    if (ok) timer.current = setTimeout(() => setCopied(null), 2500)
  }
  const all = details.map((one) => (one.id === "payee" ? one.value : one.id === "amount" ? `${one.label}: ${one.value} ${invoice.currency}` : `${one.label}: ${one.value}`)).join("\n")
  const mark = (id: string) => (copied?.ok && copied.id === id ? <><Check aria-hidden />{t("copied")}</> : <><Copy aria-hidden />{t("copy")}</>)

  return (
    <Card title={t("how")} testId="invoice-ways">
      {invoice.onlinePayment.available && (
        <>
          <button type="button" className={MAIN} onClick={onPay} disabled={paying} data-testid="pay-by-card">
            {paying ? <><Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />{card("paying")}</> : <><CreditCard aria-hidden />{t("byCard", { sum: money(invoice.onlinePayment.amount, invoice.onlinePayment.currency) })}</>}
          </button>
          <p className={cn("flex items-start gap-2 text-[13.5px] leading-snug", MUTED)}><Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{card("secureNote", { seller: seller.name })}</p>
        </>
      )}
      {payError && <p role="alert" className="font-semibold text-red-700 dark:text-red-300">{payError}</p>}
      {details.length > 0 ? (
        <>
          <p className={cn("text-sm leading-snug", MUTED)}>{invoice.onlinePayment.available ? t("orTransfer") : t("transfer")}</p>
          <ul className="-mx-2 grid">
            {details.map((one) => (
              <li key={one.id} className="[&+li]:border-t [&+li]:border-[var(--ln)]">
                <button type="button" onClick={() => void copy(one.id, one.value)} data-testid={`copy-${one.id}`} className={cn("grid min-h-[54px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-xl px-2 py-1.5 text-left hover:bg-[var(--rw)]", RING)}>
                  <span className="min-w-0"><small className={cn("block text-[13.5px]", MUTED)}>{one.label}</small><b className="block text-[15.5px] font-bold leading-snug [overflow-wrap:anywhere]">{one.shown}</b></span>
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--tx)] [&>svg]:h-[17px] [&>svg]:w-[17px]">{mark(one.id)}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className={PLAIN} onClick={() => void copy("all", all)} data-testid="copy-all">{copied?.ok && copied.id === "all" ? <><Check aria-hidden />{t("copied")}</> : <><Copy aria-hidden />{t("copyAll")}</>}</button>
          <span role="status" className="sr-only">{copied?.ok ? t("copied") : ""}</span>
          {copied && !copied.ok && <p role="alert" className="text-sm">{t("copyBy")} <span className="select-all whitespace-pre-line font-semibold [overflow-wrap:anywhere]">{copied.text}</span></p>}
        </>
      ) : <p className={cn("text-[15px] leading-snug", MUTED)}>{t("noAccount", { name: seller.name, contact: seller.phone || seller.email || "none" })}</p>}
    </Card>
  )
}
