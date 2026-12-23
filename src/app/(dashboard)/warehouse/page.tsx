"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { Warehouse } from "lucide-react"
import { SectionInProgress } from "@/components/erp/section-in-progress"
import { Button } from "@/components/ui/button"

/** What is there so far: the directories (ERP cards 012, 013), «Поступление» (015), «Реализация» (016), the documents without a counterparty and «Ввод остатков» (017), «Перемещение» and «Инвентаризация» (018), the reports (019). The panel leads to them. */
const DIRECTORIES = [
  { href: "/warehouse/receipts", key: "openReceipts" },
  { href: "/warehouse/sales", key: "openSales" },
  { href: "/warehouse/requisitions", key: "openRequisitions" },
  { href: "/warehouse/transfers", key: "openTransfers" },
  { href: "/warehouse/stocktakings", key: "openStocktakings" },
  { href: "/warehouse/surpluses", key: "openSurpluses" },
  { href: "/warehouse/write-offs", key: "openWriteoffs" },
  { href: "/warehouse/opening-stock", key: "openOpeningStock" },
  { href: "/warehouse/reports/stock", key: "openStockReport" },
  { href: "/warehouse/reports/turnover", key: "openTurnoverReport" },
  { href: "/warehouse/reports/negative", key: "openNegativeReport" },
  { href: "/warehouse/warehouses", key: "openWarehouses" },
  { href: "/warehouse/counterparties", key: "openCounterparties" },
  { href: "/warehouse/other-income-expenses", key: "openOtherIncomeExpenses" },
  { href: "/warehouse/cost-items", key: "openCostItems" },
] as const

export default function WarehousePage() {
  const t = useTranslations("erpSections.warehouse")
  return (
    <SectionInProgress
      section="warehouse" icon={Warehouse}
      action={(
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild><Link href="/warehouse/nomenclature">{t("openNomenclature")}</Link></Button>
          {DIRECTORIES.map((one) => <Button key={one.href} asChild variant="outline"><Link href={one.href}>{t(one.key)}</Link></Button>)}
        </div>
      )} />
  )
}
