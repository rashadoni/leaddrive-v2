"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { NotebookText } from "lucide-react"
import { LateEqaime } from "@/components/erp/eqaime-report"
import { SectionInProgress } from "@/components/erp/section-in-progress"
import { Button } from "@/components/ui/button"

/** What is there so far: the settings (ERP card 008) and «Наличие e-qaimə» (019), whose late ones are counted here. */
export default function AccountingPage() {
  const t = useTranslations("erpSections.accounting")
  return (
    <SectionInProgress
      section="accounting" icon={NotebookText} above={<LateEqaime />}
      action={(
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild><Link href="/accounting/settings">{t("openSettings")}</Link></Button>
          <Button asChild variant="outline"><Link href="/accounting/eqaime">{t("openEqaime")}</Link></Button>
        </div>
      )} />
  )
}
