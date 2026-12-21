"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Plus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { LeadForm } from "@/components/lead-form"

export interface CompanyLead {
  id: string
  contactName: string
  status: string
  email?: string | null
  phone?: string | null
  createdAt: string
}

const STATUS_COLORS: Record<string, string> = {
  new: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  contacted: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400",
  qualified: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400",
  converted: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  lost: "bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400",
}

const STATUS_KEYS: Record<string, string> = {
  new: "statusNew", contacted: "statusContacted", qualified: "statusQualified", converted: "statusConverted", lost: "statusLost",
}

/**
 * The leads linked to a company card (src/lib/leads/lead-company.ts), converted ones included. `null`
 * while unknown or when the reader may not read leads — the page then shows no «Лиды» tab at all.
 */
export function useCompanyLeads(companyId: string | undefined, orgId: string | undefined) {
  const [leads, setLeads] = useState<CompanyLead[] | null>(null)
  const load = useCallback(async () => {
    if (!companyId) return
    try {
      const q = new URLSearchParams({ companyId, includeConverted: "true", limit: "100" })
      const res = await fetch(`/api/v1/leads?${q.toString()}`, { headers: orgId ? { "x-organization-id": orgId } : {} })
      if (!res.ok) { setLeads(null); return }
      const body = await res.json()
      setLeads(Array.isArray(body?.data?.leads) ? body.data.leads : [])
    } catch {
      setLeads(null)
    }
  }, [companyId, orgId])
  useEffect(() => { void load() }, [load])
  return { leads, reload: load }
}

interface CompanyLeadsProps {
  company: { id: string; name: string }
  leads: CompanyLead[]
  orgId?: string
  onChanged: () => void
}

export function CompanyLeads({ company, leads, orgId, onChanged }: CompanyLeadsProps) {
  const t = useTranslations("leadCompany")
  const tl = useTranslations("leads")
  const [formOpen, setFormOpen] = useState(false)
  // Stable: the form resets itself whenever its initial data changes while it is open.
  const newLead = useMemo(() => ({ companyName: company.name, company }), [company])

  return (
    <>
      <Card className="border-none shadow-sm bg-card">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
              {t("companyLeads", { count: leads.length })}
            </CardTitle>
            <Button size="sm" onClick={() => setFormOpen(true)} data-testid="company-new-lead">
              <Plus className="h-3.5 w-3.5 mr-1.5" /> {t("newLead")}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {leads.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noLeads")}</p>
          ) : (
            <div className="space-y-2">
              {leads.map((lead) => (
                <Link
                  key={lead.id}
                  href={`/leads/${lead.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/50"
                  data-testid="company-lead-row"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{lead.contactName}</div>
                    {(lead.email || lead.phone) && (
                      <p className="truncate text-xs text-muted-foreground">{lead.email || lead.phone}</p>
                    )}
                  </div>
                  <Badge className={`shrink-0 text-xs ${STATUS_COLORS[lead.status] ?? ""}`}>
                    {STATUS_KEYS[lead.status] ? tl(STATUS_KEYS[lead.status]) : lead.status}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <LeadForm
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={onChanged}
        initialData={newLead}
        orgId={orgId}
      />
    </>
  )
}
