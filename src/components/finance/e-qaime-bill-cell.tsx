"use client"

/** The supplier's bill of an incoming e-qaimə: «Make a bill», or the bill already there (src/lib/finance/e-qaime-bill.ts). */
import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { CreditCard, FilePlus2 } from "lucide-react"
import { toast } from "sonner"
import { Hint } from "@/components/hint"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { billRefusalOf } from "@/lib/finance/e-qaime-analysis"
import { FinanceApiError, useEQaimeBill, useFinanceAccess, type EQaimeRowView } from "@/lib/finance/hooks"
import { formatDate } from "@/lib/format-date"

interface Similar { id: string; number: string; title: string; day: string }
const SAID = ["BILL_EXISTS", "BILL_TIED", "INVOICE_DEAD", "NOT_A_PURCHASE", "NUMBER_TAKEN"]

export function EQaimeBillCell({ row }: { row: EQaimeRowView }) {
  const t = useTranslations("finance.eqaime.bill")
  const locale = useLocale()
  const { canWrite } = useFinanceAccess()
  const make = useEQaimeBill()
  const [similar, setSimilar] = useState<Similar[] | null>(null)

  if (row.bill) {
    return (
      <Hint text={t("openHint", { number: row.bill.number })}>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" asChild>
          <Link href={`/finance?tab=payables&billId=${row.bill.id}`} data-testid="bill-open"><CreditCard className="h-3 w-3" />{t(row.bill.status === "draft" ? "openDraft" : "open")}</Link>
        </Button>
      </Hint>
    )
  }
  if (!canWrite || billRefusalOf(row)) return null

  const press = async (how: { billId?: string; evenIfSimilar?: boolean } = {}) => {
    try {
      await make.mutateAsync({ id: row.id, ...how })
      setSimilar(null)
      toast.success(t(how.billId ? "tied" : "made"))
    } catch (error) {
      const refusal = error instanceof FinanceApiError ? error : null
      if (refusal?.code === "SIMILAR_BILL") return setSimilar((refusal.details?.bills ?? []) as Similar[])
      setSimilar(null)
      toast.error(refusal?.code && SAID.includes(refusal.code) ? t(`refused.${refusal.code}`) : t("failed"))
    }
  }
  return (
    <>
      <Hint text={t("makeHint")}>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={make.isPending} onClick={() => void press()} data-testid="bill-make"><FilePlus2 className="h-3 w-3" />{t("make")}</Button>
      </Hint>
      <Dialog open={similar !== null} onOpenChange={(open) => { if (!open) setSimilar(null) }} widthClassName="max-w-lg">
        <DialogHeader><DialogTitle>{t("similarTitle")}</DialogTitle></DialogHeader>
        <DialogContent>
          <p className="text-left text-sm text-muted-foreground">{t("similarText", { supplier: row.counterpartyName })}</p>
          <ul className="mt-3 divide-y rounded-lg border">
            {(similar ?? []).map((bill) => (
              <li key={bill.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-left text-sm">
                <span className="min-w-0"><span className="block font-medium">{bill.number}</span><span className="block break-words text-xs text-muted-foreground">{bill.title} · {formatDate(bill.day, locale)}</span></span>
                <Button size="sm" variant="outline" disabled={make.isPending} onClick={() => void press({ billId: bill.id })} data-testid="bill-tie">{t("tie")}</Button>
              </li>
            ))}
          </ul>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setSimilar(null)}>{t("cancel")}</Button>
          <Button disabled={make.isPending} onClick={() => void press({ evenIfSimilar: true })} data-testid="bill-another">{t("another")}</Button>
        </DialogFooter>
      </Dialog>
    </>
  )
}
