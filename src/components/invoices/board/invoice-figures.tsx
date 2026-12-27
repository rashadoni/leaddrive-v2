"use client"

/** «Rəqəmlər»: the charts of the page before it, over the last 500 invoices — one press away, not above the list. */
import { useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { Loader2 } from "lucide-react"
import { InvoicesAnalytics } from "@/components/invoices/invoices-analytics"
import { askInvoices, useInvoiceWords } from "./kit"

interface Listed { id: string; status: string; totalAmount: number; paidAmount: number; currency: string; issueDate: string; dueDate: string | null; createdAt: string; payments?: { amount: number; paymentDate: string }[] }

export function InvoiceFigures() {
  const { t } = useInvoiceWords()
  const { data: session } = useSession()
  const [answer, setAnswer] = useState<{ invoices: Listed[]; total: number } | null | "failed">(null)
  useEffect(() => { askInvoices<{ invoices: Listed[]; total: number }>("/api/v1/invoices?limit=500&include=payments").then(setAnswer, () => setAnswer("failed")) }, [])
  if (answer === "failed") return <p role="alert" className="py-10 text-center text-muted-foreground">{t("failed")}</p>
  if (!answer) return <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />{t("loading")}</p>
  return (
    <InvoicesAnalytics
      total={answer.total} orgId={(session?.user as { organizationId?: string } | undefined)?.organizationId}
      invoices={answer.invoices.map((one) => ({ id: one.id, status: one.status, amount: Number(one.totalAmount) || 0, paidAmount: Number(one.paidAmount) || 0, currency: one.currency, issueDate: one.issueDate, dueDate: one.dueDate ?? undefined, createdAt: one.createdAt, payments: one.payments }))}
    />
  )
}
