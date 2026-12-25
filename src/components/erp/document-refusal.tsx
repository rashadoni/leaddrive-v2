"use client"

/** What the server answered to a press on a document. A sale that waits for the money of its invoice leads to that invoice: it is put right there (ERP card 036, rule CH-08). */
import Link from "next/link"
import { useTranslations } from "next-intl"

export function DocumentRefusal({ text, invoiceId, className = "mb-4 rounded-xl px-4 py-3" }: { text: string; invoiceId?: string | null; className?: string }) {
  const errors = useTranslations("accountingSettings.errors")
  const t = useTranslations("invoices.books")
  if (!text) return null
  return (
    <p className={`border border-destructive/30 bg-destructive/5 text-destructive ${className}`} role="alert" data-testid="document-failed">{text}
      {invoiceId && text === errors("INVOICE_PAYMENTS_WAIT") && <> <Link href={`/invoices/${encodeURIComponent(invoiceId)}`} className="font-semibold underline" data-testid="refusal-invoice">{t("openInvoice")}</Link></>}
    </p>
  )
}
