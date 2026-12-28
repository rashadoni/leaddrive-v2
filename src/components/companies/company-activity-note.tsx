"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"

const ACTIVITY_TYPES = ["note", "call", "email", "meeting"] as const

/**
 * «Record» on a company's timeline: a note, a call, a letter or a meeting that
 * happened with the company. The only place this could be written down used to
 * be the old company window; it lives on the company's page now.
 */
export function CompanyActivityNote({
  companyId,
  orgId,
  onSaved,
  open,
  onOpenChange: setOpen,
}: {
  companyId: string
  orgId?: string
  onSaved: () => void | Promise<void>
  /** Kept by the page: the band's «Record» opens the same form. */
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslations("companyActivity")
  const [type, setType] = useState<(typeof ACTIVITY_TYPES)[number]>("note")
  const [subject, setSubject] = useState("")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (!subject.trim()) return
    setSaving(true)
    try {
      const res = await fetch("/api/v1/activities", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {}) },
        body: JSON.stringify({ type, subject: subject.trim(), description, companyId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        toast.error(typeof json?.error === "string" ? `${t("saveError")}: ${json.error}` : t("saveError"))
        return
      }
      setOpen(false)
      setSubject("")
      setDescription("")
      await onSaved()
    } catch {
      toast.error(t("networkError"))
    } finally {
      setSaving(false)
    }
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="company-activity-record">
        <Plus className="h-3.5 w-3.5 mr-1.5" /> {t("record")}
      </Button>
    )
  }

  return (
    <div className="w-full rounded-lg border border-border bg-muted/30 p-3 space-y-3" data-testid="company-activity-form">
      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <div>
          <Label className="text-xs">{t("type")}</Label>
          <Select value={type} onChange={(e) => setType(e.target.value as (typeof ACTIVITY_TYPES)[number])}>
            {ACTIVITY_TYPES.map((value) => <option key={value} value={value}>{t(`types.${value}`)}</option>)}
          </Select>
        </div>
        <div>
          <Label className="text-xs">{t("subject")}</Label>
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={t("subjectPlaceholder")} autoFocus />
        </div>
      </div>
      <div>
        <Label className="text-xs">{t("details")}</Label>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder={t("detailsPlaceholder")} />
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => { void save() }} disabled={saving || !subject.trim()}>
          {saving ? t("saving") : t("save")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
      </div>
    </div>
  )
}
