"use client"

/** The goods of an incoming e-qaimə: «Anbara qəbul et», or the receipt they already have (ERP card 024a, rule E-12). */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { PackageCheck, PackagePlus } from "lucide-react"
import { useMayWriteKind } from "@/components/erp/use-may-write"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { receiptRefusalOf } from "@/lib/erp/eqaime-receipt"
import type { EQaimeRowView } from "@/lib/finance/hooks"

export function EQaimeReceiptCell({ row }: { row: EQaimeRowView }) {
  const t = useTranslations("erpWork.incoming")
  const { has } = useOrgModules()
  const mayWrite = useMayWriteKind()
  if (!has("warehouse")) return null
  if (row.receipt) {
    return (
      <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" asChild>
        <Link href={`/warehouse/receipts/${row.receipt.id}`} data-testid="receipt-open"><PackageCheck className="h-3 w-3" />{t("financeReceived", { number: row.receipt.number })}</Link>
      </Button>
    )
  }
  if (!row.goods || receiptRefusalOf(row) || !mayWrite("receipt")) return null
  return (
    <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" asChild>
      <Link href={`/warehouse/eqaime/${row.id}`} data-testid="receipt-make"><PackagePlus className="h-3 w-3" />{t("financeReceive")}</Link>
    </Button>
  )
}
