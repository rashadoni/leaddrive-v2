"use client"

import { useCallback, useEffect, useId, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"

/**
 * «Организация:» — stands over every list and in the head of every report of the books
 * (ERP card 008). What is chosen lives in the address, so a list opened by a link shows
 * the same organization; the list's route reads it with `legalEntityFilter`.
 */
export function useLegalEntityFilter(): [string, (id: string) => void] {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const chosen = params.get(ORGANIZATION_PARAM) ?? ""
  const choose = useCallback((id: string) => {
    const next = new URLSearchParams(params.toString())
    if (id) next.set(ORGANIZATION_PARAM, id)
    else next.delete(ORGANIZATION_PARAM)
    const query = next.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [params, pathname, router])
  return [chosen, choose]
}

export function LegalEntityFilter() {
  const t = useTranslations("accountingSettings.filter")
  const id = useId()
  const [chosen, choose] = useLegalEntityFilter()
  const [organizations, setOrganizations] = useState<{ id: string; name: string }[] | null>(null)
  useEffect(() => {
    let live = true
    erpRequest<{ organizations: { id: string; name: string }[] }>("/legal-entities")
      .then((data) => { if (live) setOrganizations(data.organizations) })
      .catch(() => { if (live) setOrganizations([]) })
    return () => { live = false }
  }, [])
  const known = organizations?.some((organization) => organization.id === chosen)
  return (
    <label htmlFor={id} className="inline-flex items-center gap-2 text-sm font-medium">
      {t("label")}
      <select
        id={id} value={chosen} onChange={(event) => choose(event.target.value)} data-testid="erp-organization-filter"
        className="h-9 min-w-44 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
      >
        <option value="">{t("all")}</option>
        {organizations?.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
        {/* The address names an organization this person's list does not have: say so, do not show «all». */}
        {chosen && organizations && !known && <option value={chosen}>{t("unknown")}</option>}
      </select>
    </label>
  )
}

/**
 * «Организация:» over a form that belongs to one of them: no «all», the first of the list until another is
 * chosen. While something in the form is being changed the choice is locked, as in 1C.
 */
export function OneLegalEntity({ locked, aside, children }: { locked: boolean; /** Stands at the other end of the same row. */ aside?: ReactNode; children: (organization: { id: string; name: string }) => ReactNode }) {
  const t = useTranslations("accountingSettings")
  const problem = useErpProblem()
  const id = useId()
  const [chosen, choose] = useLegalEntityFilter()
  const [organizations, setOrganizations] = useState<{ id: string; name: string }[] | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async () => {
    try {
      setOrganizations((await erpRequest<{ organizations: { id: string; name: string }[] }>("/legal-entities")).organizations)
      setFailed("")
    } catch (error) {
      setFailed(problem(error))
    }
  }, [problem])
  useEffect(() => { void load() }, [load])

  if (failed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
        {failed}<Button variant="outline" size="sm" onClick={() => void load()}>{t("organizations.retry")}</Button>
      </div>
    )
  }
  if (!organizations) return <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("organizations.loading")} />
  const one = organizations.find((organization) => organization.id === chosen) ?? organizations[0]
  if (!one) {
    return (
      <p className="rounded-xl border border-dashed p-6 text-sm">
        {t("filter.none")} <Link href="/accounting/settings/organizations" className="font-medium underline underline-offset-4">{t("items.organizations.name")}</Link>
      </p>
    )
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3"><label htmlFor={id} className="inline-flex items-center gap-2 text-sm font-medium">
        {t("filter.label")}
        <select
          id={id} value={one.id} disabled={locked} onChange={(event) => choose(event.target.value)} data-testid="erp-one-organization"
          className="h-9 min-w-44 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:opacity-60"
        >
          {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
        </select>
      </label>{aside}</div>
      {children(one)}
    </>
  )
}
