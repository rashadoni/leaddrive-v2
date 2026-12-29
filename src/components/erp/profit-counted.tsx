"use client"

/** «Прибыль и налог» seen from the closing of a month (ERP card 047l): where the page is, and — while the profit is not counted here — who counts it and the way to begin. */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { GO } from "@/components/erp/payment-parts"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

export const PROFIT_PAGE = "/accounting/profit"
interface OfMonth { legalEntityId: string; month: string }
export const profitAddress = (of: OfMonth) => `${PROFIT_PAGE}?${new URLSearchParams({ month: of.month, [ORGANIZATION_PARAM]: of.legalEntityId })}`

export function CountedElsewhere({ month, className }: { month: OfMonth; className?: string }) {
  const t = useTranslations("erpWork.monthClose")
  return <p className={cn("text-sm leading-snug text-muted-foreground", className)}><span data-testid="month-elsewhere">{t("elsewhere")}</span> <Link href={profitAddress(month)} className={cn("font-semibold underline underline-offset-4", GO)} data-testid="month-count-profit">{t("countHere")}</Link></p>
}
