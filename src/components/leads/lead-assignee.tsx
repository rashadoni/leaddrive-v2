"use client"

/**
 * Who answers for the lead. Handing it to another seller is a management decision, so only managers get the list; others
 * see the name. A roster that did not load is said: an empty list would offer one thing — to take the lead away from its
 * seller — and call it reassignment.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Select } from "@/components/ui/select"

export function LeadAssignee({ leadId, orgId, userId, assignedTo, name, mayReassign, onChanged }: { leadId: string; orgId?: string; userId?: string; assignedTo: string | null; name: string | null; mayReassign: boolean; onChanged: () => void }) {
  const tc = useTranslations("common")
  const t = useTranslations("personCard")
  const [people, setPeople] = useState<Array<{ id: string; name: string | null; email: string }> | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!mayReassign || !orgId) return
    let stale = false
    fetch("/api/v1/users?module=sales", { headers: { "x-organization-id": orgId } })
      .then(async (res) => { if (!res.ok) throw new Error(String(res.status)); return res.json() })
      .then((body) => { if (!stale) { setPeople(Array.isArray(body?.data) ? body.data : []); setFailed(false) } })
      .catch(() => { if (!stale) setFailed(true) })
    return () => { stale = true }
  }, [mayReassign, orgId])
  const give = async (to: string) => {
    setSaving(true)
    try {
      const res = await fetch(`/api/v1/leads/${leadId}`, { method: "PATCH", headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {}) }, body: JSON.stringify({ assignedTo: to || null }) })
      if (!res.ok) { toast.error((await res.json().catch(() => ({})))?.error || tc("saveFailed")); return }
      onChanged()
    } finally { setSaving(false) }
  }
  if (!mayReassign || failed || people === null) {
    return <span>{name || t("lead.nobody")}{failed && <span className="block text-[13px] font-normal text-muted-foreground">{tc("loadFailed")}</span>}</span>
  }
  // Whoever holds the lead stays in the list even when sales is no longer open to them.
  const listed = assignedTo && !people.some((one) => one.id === assignedTo) ? [{ id: assignedTo, name, email: "" }, ...people] : people
  return (
    <span className="flex flex-wrap items-center gap-2">
    <Select aria-label={t("lead.owner")} data-testid="lead-assignee" value={assignedTo ?? ""} disabled={saving} onChange={(event) => void give(event.target.value)} className="h-10 min-w-0 flex-[1_1_140px] text-[15px] font-medium">
      <option value="">{t("lead.nobody")}</option>
      {listed.map((one) => <option key={one.id} value={one.id}>{one.name || one.email}</option>)}
    </Select>
    {!assignedTo && userId && people.some((one) => one.id === userId) && <Button variant="outline" size="sm" disabled={saving} data-testid="lead-take" onClick={() => void give(userId)} className="h-10 px-3 text-sm font-semibold">{t("lead.take")}</Button>}
    </span>
  )
}
