"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"

/** The form of an invoice opened by somebody who only reads invoices: who writes them, and the way back. */
export function InvoiceReadOnly({ back }: { back: string }) {
  const t = useTranslations("invoices")
  return (
    <div className="mx-auto flex max-w-lg flex-col items-start gap-4 rounded-xl border bg-card p-6" data-testid="invoice-read-only">
      <p>{t("readOnly")}</p>
      <Button asChild variant="outline"><Link href={back}>{t("backToInvoices")}</Link></Button>
    </div>
  )
}
