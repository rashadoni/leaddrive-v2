"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Building2, ChevronRight, Loader2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { SettingsPage } from "@/components/erp/settings-page"
import type { LegalEntity } from "@/lib/erp/legal-entity"

type Row = Pick<LegalEntity, "id" | "name" | "voen" | "prefix" | "state">

/** The organizations the books are kept for (ERP card 008). */
export default function OrganizationsPage() {
  const t = useTranslations("accountingSettings.organizations")
  const problem = useErpProblem()
  const [data, setData] = useState<{ organizations: Row[]; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async () => {
    setFailed("")
    try {
      setData(await erpRequest("/legal-entities"))
    } catch (error) {
      setFailed(problem(error))
    }
  }, [problem])
  useEffect(() => { void load() }, [load])

  const add = data?.mayWrite && (
    <Button asChild><Link href="/accounting/settings/organizations/new"><Plus className="mr-1.5 size-4" aria-hidden />{t("add")}</Link></Button>
  )
  return (
    <SettingsPage title={t("title")} description={t("text")} actions={data && data.organizations.length > 0 ? add : undefined}>
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
          {failed}<Button variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button>
        </div>
      ) : !data ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />
      ) : data.organizations.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-dashed px-6 py-14 text-center">
          <Building2 className="size-10 text-muted-foreground" aria-hidden />
          <p className="mt-4 text-lg font-semibold">{t("emptyTitle")}</p>
          <p className="mb-5 mt-1 max-w-md text-sm leading-6 text-muted-foreground">{data.mayWrite ? t("emptyText") : t("emptyReader")}</p>
          {add}
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.organizations.map((row) => (
            <li key={row.id}>
              <Link href={`/accounting/settings/organizations/${row.id}`} className="flex flex-wrap items-center gap-x-6 gap-y-1 p-4 hover:bg-muted/40">
                <span className="min-w-0 grow basis-52 font-semibold">{row.name}</span>
                <span className="w-44 text-sm text-muted-foreground">VÖEN: {row.voen || "—"}</span>
                <span className="w-32 text-sm text-muted-foreground">{t("prefix")}: {row.prefix || "—"}</span>
                <span className="whitespace-nowrap rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium">{t(`state.${row.state}` as never)}</span>
                <ChevronRight className="size-5 text-muted-foreground max-sm:hidden" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SettingsPage>
  )
}
