"use client"

/** On the card of an invoice: whether its e-qaimə is there, and the one press that makes it. */
import Link from "next/link"
import { ArrowRight, Check, FileCheck2, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { maySend, SENDABLE_STATUSES } from "@/lib/finance/e-qaime-send/draft"
import { useSendCards, useSendOn } from "@/lib/finance/e-qaime-send/hooks"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import { sendHref, useSendWords } from "./kit"

export function EQaimeStrip({ invoice }: { invoice: { id: string; status: string; currency: string } }) {
  const { t } = useSendWords()
  const on = useSendOn()
  const { canWrite } = useFinanceAccess()
  const open = on && canWrite && invoice.currency === "AZN" && (SENDABLE_STATUSES as readonly string[]).includes(invoice.status)
  const { data } = useSendCards([invoice.id], open)
  const row = data?.rows[0]
  if (!open || !row || row.inBooks) return null
  const bad = row.stage === "refused" || row.stage === "returned"
  const good = row.stage === "waits" || row.stage === "agreed"
  const Icon = bad ? TriangleAlert : good ? Check : FileCheck2
  return (
    <section data-testid="eqaime-strip" data-stage={row.stage} className={cn("flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[22px] border px-4 py-4 @[760px]:px-5", bad ? "border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/40" : good ? "border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40" : "border-orange-200 bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/15")}>
      <span aria-hidden className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card shadow-sm", bad ? "text-red-700" : good ? "text-emerald-700" : "text-[#a53a06] dark:text-orange-300")}><Icon className="h-5 w-5" /></span>
      <div className="min-w-[200px] flex-1"><b className="block text-[17px] font-semibold leading-snug">{t(`strip.${row.stage}`)}</b><span className="block text-[14.5px] leading-relaxed text-muted-foreground">{good ? row.serial : t(`stripText.${row.stage}`)}</span></div>
      {good ? row.eQaimeId && <Button asChild variant="outline" className="h-11 !rounded-xl max-[480px]:w-full"><Link href={`/finance/e-qaime/${row.eQaimeId}`} data-testid="eqaime-open">{t("strip.open")}</Link></Button>
        : <Button asChild className="h-11 !rounded-xl text-[15px] max-[480px]:w-full"><Link href={sendHref([row.id])} data-testid="eqaime-send-go">{t(maySend(row.stage) ? "strip.send" : "strip.goOn")}<ArrowRight aria-hidden /></Link></Button>}
    </section>
  )
}
