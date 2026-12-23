"use client"

import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { PageHeader } from "@/components/page-header"

/**
 * The way into an ERP module that has no screens yet (scripts/erp/README.md): it says
 * what is coming and invents no figures. A card that brings the module's first screen
 * takes this off the page.
 */
export function SectionInProgress({ section, icon: Icon, action, above }: { section: "warehouse" | "accounting"; icon: LucideIcon; action?: ReactNode; above?: ReactNode }) {
  const t = useTranslations(`erpSections.${section}`)
  return (
    <div className="flex-1 space-y-6 p-4 md:p-6">
      <PageHeader title={t("title")} description={<p className="text-sm text-muted-foreground">{t("subtitle")}</p>} />
      {above}
      <div className="flex flex-col items-center rounded-xl border border-dashed px-6 py-16 text-center" data-testid={`erp-${section}-empty`}>
        <Icon className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
        <p className="mt-4 text-lg font-semibold">{t("emptyTitle")}</p>
        <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">{t("emptyText")}</p>
        {action && <div className="mt-5">{action}</div>}
      </div>
    </div>
  )
}
