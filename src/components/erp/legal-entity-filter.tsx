"use client"

import { useCallback, useEffect, useId, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { erpRequest } from "@/components/erp/request"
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
