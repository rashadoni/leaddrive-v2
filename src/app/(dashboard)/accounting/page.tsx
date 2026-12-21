"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { NotebookText } from "lucide-react"
import { SectionInProgress } from "@/components/erp/section-in-progress"
import { Button } from "@/components/ui/button"

/** What is there so far is the settings (ERP card 008): the panel leads to them. */
export default function AccountingPage() {
  const t = useTranslations("erpSections.accounting")
  return (
    <SectionInProgress
      section="accounting" icon={NotebookText}
      action={<Button asChild><Link href="/accounting/settings">{t("openSettings")}</Link></Button>} />
  )
}
