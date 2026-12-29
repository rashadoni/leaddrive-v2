"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { AccountingPolicy } from "@/components/erp/accounting-policy"
import { OneLegalEntity } from "@/components/erp/legal-entity-filter"
import { OwnLookSwitch } from "@/components/erp/work-parts"
import { SettingsPage } from "@/components/erp/settings-page"

/** «Учётная политика» (ERP card 010). */
export default function AccountingPolicyPage() {
  const t = useTranslations("erpSettings.policy")
  const [editing, setEditing] = useState(false)
  return (
    <SettingsPage title={`${t("title")}${editing ? " *" : ""}`} description={t("text")}>
      <OneLegalEntity locked={editing} aside={<OwnLookSwitch />}>
        {(organization) => <AccountingPolicy key={organization.id} organization={organization} onEditing={setEditing} />}
      </OneLegalEntity>
    </SettingsPage>
  )
}
