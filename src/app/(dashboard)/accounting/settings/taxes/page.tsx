"use client"

import { useTranslations } from "next-intl"
import { OneLegalEntity } from "@/components/erp/legal-entity-filter"
import { OwnLookSwitch } from "@/components/erp/work-parts"
import { SettingsPage } from "@/components/erp/settings-page"
import { TaxSettings } from "@/components/erp/tax-settings"

/** «Налоги и отчёты» (ERP card 010). */
export default function TaxSettingsPage() {
  const t = useTranslations("erpSettings.taxes")
  return (
    <SettingsPage title={t("title")} description={t("text")}>
      <OneLegalEntity locked={false} aside={<OwnLookSwitch />}>{(organization) => <TaxSettings key={organization.id} organization={organization} />}</OneLegalEntity>
    </SettingsPage>
  )
}
