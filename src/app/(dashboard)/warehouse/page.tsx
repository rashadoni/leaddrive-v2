"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { Warehouse } from "lucide-react"
import { SectionInProgress } from "@/components/erp/section-in-progress"
import { Button } from "@/components/ui/button"

/** What is there so far is «Номенклатура» (ERP card 012): the panel leads to it. */
export default function WarehousePage() {
  const t = useTranslations("erpSections.warehouse")
  return (
    <SectionInProgress
      section="warehouse" icon={Warehouse}
      action={<Button asChild><Link href="/warehouse/nomenclature">{t("openNomenclature")}</Link></Button>} />
  )
}
