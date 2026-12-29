"use client"

/** One rule of the company: order only from suppliers somebody has approved. A closed one gets no order either way. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { BLOCK, Picture, Pill } from "@/components/erp/work-parts"
import { cn } from "@/lib/utils"

export function OnlyApproved({ value, canEdit, onSaved }: { value: boolean; canEdit: boolean; onSaved: (next: boolean) => void }) {
  const t = useTranslations("procurement.supplierCard.only"), [busy, setBusy] = useState(false)
  const save = async (next: boolean) => {
    if (busy || next === value) return
    setBusy(true)
    try { const res = await fetch("/api/v1/procurement/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ onlyApprovedSuppliers: next }) }); if (!res.ok) throw new Error(String(res.status)); onSaved(next); toast.success(t("saved")) } catch { toast.error(t("failed")) } finally { setBusy(false) }
  }
  return (
    <section className={cn(BLOCK, "grid gap-3")} data-testid="only-approved">
      <div className="flex items-center gap-3.5"><Picture name="kabinet/approvals" /><div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{t("title")}</h2><p className="text-sm text-muted-foreground" data-testid="only-approved-now">{t(value ? "on" : "off")}</p></div></div>
      {canEdit && <div className="flex flex-wrap gap-2"><Pill on={!value} onPress={() => void save(false)} testId="only-approved-off">{t("anybody")}</Pill><Pill on={value} onPress={() => void save(true)} testId="only-approved-on">{t("approved")}</Pill></div>}
    </section>
  )
}
