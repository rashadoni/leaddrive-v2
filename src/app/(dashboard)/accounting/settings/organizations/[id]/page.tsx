"use client"

import { use, useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LegalEntityCard, type LegalEntityData } from "@/components/erp/legal-entity-card"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { SettingsPage } from "@/components/erp/settings-page"

/** The card of an organization of the books (ERP card 008); `new` — one being entered. */
export default function OrganizationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const t = useTranslations("accountingSettings.organizations")
  const problem = useErpProblem()
  const [data, setData] = useState<LegalEntityData | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async () => {
    if (id === "new") return
    setFailed("")
    try {
      setData(await erpRequest<LegalEntityData>(`/legal-entities/${encodeURIComponent(id)}`))
    } catch (error) {
      setFailed(problem(error))
    }
  }, [id, problem])
  useEffect(() => { void load() }, [load])

  if (id === "new") return <LegalEntityCard data={null} />
  if (data) return <LegalEntityCard key={data.organization.updatedAt} data={data} onReload={load} />
  return (
    <SettingsPage title={t("card")} back={{ href: "/accounting/settings/organizations", label: t("title") }}>
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
          {failed}<Button variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button>
        </div>
      ) : <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />}
    </SettingsPage>
  )
}
