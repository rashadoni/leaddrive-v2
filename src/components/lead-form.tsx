"use client"

import { useState, useEffect, useRef } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { findSalesPipeline } from "@/lib/pipeline-routing"
import { useCategoryLabel } from "@/lib/status-labels"
import { OwnFieldsFormBlock, OwnFieldsWorthButtons, OwnFieldsWorthNotice, useOwnFieldsForm } from "@/components/custom-fields/own-fields-form"
import { readOwnFieldsSave } from "@/components/custom-fields/own-fields-panel"
import { CompanyPicker, type PickedCompany } from "@/components/companies/company-picker"

interface SalesAssignee {
  id: string
  name: string
  email?: string
}

interface LeadPipeline {
  id: string
  name: string
  isDefault: boolean
  isActive: boolean
}

/** How many of the company's other pipelines the hint names; the rest are a number. */
const PIPELINES_NAMED = 3

/** The pipeline a new lead starts on: the sales one, else the company's default, else the first. */
function startingPipeline(available: LeadPipeline[]): LeadPipeline | undefined {
  return findSalesPipeline(available) ?? available.find((pipeline) => pipeline.isDefault) ?? available[0]
}

interface LeadFormInitialData {
  id?: string
  contactName?: string
  companyName?: string | null
  /** The linked company card (src/lib/leads/lead-company.ts). */
  company?: PickedCompany | null
  email?: string | null
  phone?: string | null
  phoneWhatsApp?: string | null
  telegramHandle?: string | null
  source?: string | null
  sourceDetail?: string | null
  sourceProfileUrl?: string | null
  interest?: string | null
  brand?: string | null
  category?: string | null
  status?: string
  priority?: string
  estimatedValue?: number | null
  assignedTo?: string | null
  pipelineId?: string | null
  notes?: string | null
  /** Values of the organisation's own fields. */
  customFields?: Record<string, unknown> | null
}

/** What the convert window needs of a lead that has just been made. */
export interface CreatedLead {
  id: string
  contactName: string
  companyName: string
  company: PickedCompany | null
  email: string
  phone: string
  estimatedValue?: number
  source: string
  interest: string
  pipelineId: string
}

interface LeadFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A new lead is handed back, so the page can offer its deal at once. */
  onSaved: (created?: CreatedLead) => void
  initialData?: LeadFormInitialData
  orgId?: string
  /**
   * Override the default POST/PUT to /api/v1/leads. Receives the assembled lead
   * payload and must throw on failure (its message is surfaced inline). Used by
   * social-monitoring to route creation through the mention→lead converter so the
   * mention stays atomically linked to the new lead.
   */
  onSubmit?: (payload: Record<string, unknown>) => Promise<void>
}

export function LeadForm({ open, onOpenChange, onSaved, initialData, orgId, onSubmit }: LeadFormProps) {
  const t = useTranslations("forms")
  const tc = useTranslations("common")
  const tl = useTranslations("leads")
  const tcp = useTranslations("companyPicker")
  const categoryLabel = useCategoryLabel("common", ["vip", "regular", "partner", "prospect", "inactive"])
  const isEdit = !!initialData?.id
  const [form, setForm] = useState({
    contactName: initialData?.contactName || "",
    companyName: initialData?.companyName || "",
    email: initialData?.email || "",
    phone: initialData?.phone || "",
    phoneWhatsApp: initialData?.phoneWhatsApp || "",
    telegramHandle: initialData?.telegramHandle || "",
    source: initialData?.source || "",
    sourceDetail: initialData?.sourceDetail || "",
    sourceProfileUrl: initialData?.sourceProfileUrl || "",
    interest: initialData?.interest || "",
    brand: initialData?.brand || "",
    category: initialData?.category || "",
    status: initialData?.status || "new",
    priority: initialData?.priority || "medium",
    estimatedValue: String(initialData?.estimatedValue || ""),
    assignedTo: initialData?.assignedTo || "",
    pipelineId: initialData?.pipelineId || "",
    notes: initialData?.notes || "",
  })
  const initialCompany = initialData?.company ?? null
  const [company, setCompany] = useState<PickedCompany | null>(initialCompany)
  const [salesAssignees, setSalesAssignees] = useState<SalesAssignee[]>([])
  const [pipelines, setPipelines] = useState<LeadPipeline[]>([])
  const [loadingPipelines, setLoadingPipelines] = useState(false)
  const [loadingAssignees, setLoadingAssignees] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (open) {
      setForm({
        contactName: initialData?.contactName || "",
        companyName: initialData?.companyName || "",
        email: initialData?.email || "",
        phone: initialData?.phone || "",
        phoneWhatsApp: initialData?.phoneWhatsApp || "",
        telegramHandle: initialData?.telegramHandle || "",
        source: initialData?.source || "",
        sourceDetail: initialData?.sourceDetail || "",
        sourceProfileUrl: initialData?.sourceProfileUrl || "",
        interest: initialData?.interest || "",
        brand: initialData?.brand || "",
        category: initialData?.category || "",
        status: initialData?.status || "new",
        priority: initialData?.priority || "medium",
        estimatedValue: String(initialData?.estimatedValue || ""),
        assignedTo: initialData?.assignedTo || "",
        pipelineId: initialData?.pipelineId || "",
        notes: initialData?.notes || "",
      })
      setCompany(initialData?.company ?? null)
      setError("")
    }
  }, [open, initialData])

  useEffect(() => {
    if (!open || isEdit) return

    const controller = new AbortController()
    setLoadingAssignees(true)
    fetch("/api/v1/users/assignable?role=sales&module=sales", {
      headers: orgId ? { "x-organization-id": orgId } : {} as Record<string, string>,
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json()
        if (!res.ok || !body?.success) throw new Error(body?.error || "Failed to load sellers")
        return Array.isArray(body.data) ? body.data : []
      })
      .then((users: SalesAssignee[]) => setSalesAssignees(users))
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === "AbortError") return
        setSalesAssignees([])
      })
      .finally(() => setLoadingAssignees(false))

    return () => controller.abort()
  }, [open, isEdit, orgId])

  useEffect(() => {
    if (!open) return

    const controller = new AbortController()
    setLoadingPipelines(true)
    fetch("/api/v1/pipelines", {
      headers: orgId ? { "x-organization-id": orgId } : {} as Record<string, string>,
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json()
        if (!res.ok || !body?.success) throw new Error(body?.error || "Failed to load pipelines")
        return Array.isArray(body.data)
          ? (body.data as LeadPipeline[]).filter((pipeline) => pipeline.isActive !== false)
          : []
      })
      .then((available) => {
        setPipelines(available)
        setForm((current) => {
          if (current.pipelineId) return current
          const preferred = startingPipeline(available)
          return preferred ? { ...current, pipelineId: preferred.id } : current
        })
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === "AbortError") return
        setPipelines([])
      })
      .finally(() => setLoadingPipelines(false))

    return () => controller.abort()
  }, [open, orgId])

  // Own fields belong to the lead's own route; the mention→lead one does not take them.
  const own = useOwnFieldsForm({
    open: open && !onSubmit, api: "/api/v1/leads", recordId: initialData?.id, stored: initialData?.customFields, orgId, idPrefix: "lead-form-own",
  })
  // A refusal and the question about an empty field are said at the top; the button that caused them is at the bottom.
  const noticeRef = useRef<HTMLDivElement>(null)
  const notice = error || own.worth.length > 0
  useEffect(() => { if (notice) noticeRef.current?.scrollIntoView?.({ block: "nearest" }) }, [notice])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void submit(false)
  }

  const submit = async (skipWorth: boolean) => {
    setError("")
    const checked = own.check(skipWorth)
    if (!checked.go) {
      setError(checked.error ?? "")
      return
    }
    setSaving(true)
    try {
      // The link is sent only when it changed: a role that may not edit the company keeps saving
      // the rest of the lead, and «×» on a linked card sends null — the text stays, the link goes.
      // A new lead sends the card it was opened with (the company page's «Новый лид»).
      const sendCompany = isEdit ? (company?.id ?? null) !== (initialCompany?.id ?? null) : Boolean(company)
      const payload = {
        ...form,
        estimatedValue: parseFloat(form.estimatedValue) || undefined,
        assignedTo: isEdit ? undefined : form.assignedTo || undefined,
        ...(sendCompany && !onSubmit ? { companyId: company?.id ?? null } : {}),
        ...(checked.customFields ? { customFields: checked.customFields } : {}),
      }
      let created: CreatedLead | undefined
      if (onSubmit) {
        await onSubmit(payload)
      } else {
        const url = isEdit ? `/api/v1/leads/${initialData!.id}` : "/api/v1/leads"
        const res = await fetch(url, {
          method: isEdit ? "PUT" : "POST",
          headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {} as Record<string, string>) },
          body: JSON.stringify(payload),
        })
        const saved = await readOwnFieldsSave(res)
        if (!saved.ok) throw new Error(saved.problem ? own.refused(saved.problem) : saved.message || tc("failedToSave"))
        const id = isEdit ? null : (await res.json().catch(() => null))?.data?.id
        if (typeof id === "string") {
          created = {
            id, company, contactName: form.contactName, companyName: form.companyName, email: form.email, phone: form.phone,
            estimatedValue: payload.estimatedValue, source: form.source, interest: form.interest, pipelineId: form.pipelineId,
          }
        }
      }
      onSaved(created)
      onOpenChange(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : tc("failedToSave"))
    } finally {
      setSaving(false)
    }
  }

  const u = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))

  // The company's own pipelines: until 2026-12-24 the hint named one client's («Memarlar, Ustalar, SMM») to everybody.
  const pipelineHint = () => {
    const start = isEdit ? undefined : startingPipeline(pipelines)
    if (!start) return null
    const others = pipelines.filter((pipeline) => pipeline.id !== start.id).map((pipeline) => pipeline.name)
    return others.length === 0
      ? t("leadPipelineOnly", { name: start.name })
      : t("leadPipelineHelp", { name: start.name, others: others.slice(0, PIPELINES_NAMED).join(", "), more: Math.max(0, others.length - PIPELINES_NAMED) })
  }
  const hint = pipelineHint()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader><DialogTitle>{isEdit ? t("editLead") : t("newLead")}</DialogTitle></DialogHeader>
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
        <DialogContent>
          <div ref={noticeRef}>
            <OwnFieldsWorthNotice form={own} />
            {error && <div role="alert" className="text-sm text-red-500 bg-red-50 dark:bg-red-900/20 p-2 rounded mb-3">{error}</div>}
          </div>
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div><Label>{tc("name")} *</Label><Input value={form.contactName} onChange={e => u("contactName", e.target.value)} autoComplete={NO_AUTOFILL} required /></div>
              <div>
                <Label htmlFor="lead-company">{tc("company")}</Label>
                {onSubmit ? (
                  // The mention→lead route takes the company as text only.
                  <Input id="lead-company" value={form.companyName} onChange={e => u("companyName", e.target.value)} />
                ) : (
                  <CompanyPicker
                    id="lead-company"
                    orgId={orgId}
                    selected={company}
                    onSelect={setCompany}
                    text={form.companyName}
                    onTextChange={(value) => u("companyName", value)}
                    unlinkedHint={tcp("notLinked")}
                    allowCreate
                  />
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>{tc("email")}</Label><Input type="email" value={form.email} onChange={e => u("email", e.target.value)} autoComplete={NO_AUTOFILL} /></div>
              <div>
                <Label>{tc("phone")} <span className="text-muted-foreground text-[11px]">{t("phoneUseHint")}</span></Label>
                <Input autoComplete={NO_AUTOFILL} value={form.phone} onChange={e => u("phone", e.target.value)} placeholder="+994 ..." />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>WhatsApp <span className="text-muted-foreground text-[11px]">{t("whatsappAltHint")}</span></Label>
                <Input autoComplete={NO_AUTOFILL} value={form.phoneWhatsApp} onChange={e => u("phoneWhatsApp", e.target.value)} placeholder="+994 ..." />
              </div>
              <div>
                <Label>Telegram</Label>
                <Input value={form.telegramHandle} onChange={e => u("telegramHandle", e.target.value)} placeholder={t("telegramPlaceholder")} />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div><Label>{tc("source")}</Label><Select value={form.source} onChange={e => u("source", e.target.value)}><option value="">{tc("select")}...</option><option value="website">{tc("website")}</option><option value="referral">{tc("referral")}</option><option value="cold_call">{tc("coldCall")}</option><option value="inbound_call">{t("sourceInboundCall")}</option><option value="linkedin">LinkedIn</option><option value="tiktok">TikTok</option><option value="facebook">Facebook</option><option value="instagram">Instagram</option><option value="whatsapp">WhatsApp</option><option value="telegram">Telegram</option><option value="vkontakte">VKontakte</option><option value="sms">SMS</option><option value="social">{tc("social")}</option><option value="email">{tc("email")}</option><option value="event">{t("sourceEvent")}</option><option value="other">{t("sourceOther")}</option></Select></div>
              <div><Label>{tc("priority")}</Label><Select value={form.priority} onChange={e => u("priority", e.target.value)}><option value="low">{tl("priorityLow")}</option><option value="medium">{tl("priorityMedium")}</option><option value="high">{tl("priorityHigh")}</option></Select></div>
              <div><Label>{t("estValue")}</Label><Input type="number" value={form.estimatedValue} onChange={e => u("estimatedValue", e.target.value)} placeholder="0" /></div>
            </div>
            <div>
              <Label>{t("leadPipeline")}</Label>
              <Select
                value={form.pipelineId}
                onChange={e => u("pipelineId", e.target.value)}
                disabled={loadingPipelines}
              >
                <option value="">
                  {loadingPipelines ? tc("loading") : tc("select")}
                </option>
                {pipelines.map((pipeline) => (
                  <option key={pipeline.id} value={pipeline.id}>{pipeline.name}</option>
                ))}
              </Select>
              {hint && <p className="mt-1 text-xs text-muted-foreground" data-testid="lead-form-pipeline-hint">{hint}</p>}
            </div>
            {!isEdit && (
              <div>
                <Label>{t("assignSeller")}</Label>
                <Select
                  value={form.assignedTo}
                  onChange={e => u("assignedTo", e.target.value)}
                  disabled={loadingAssignees}
                >
                  <option value="">
                    {loadingAssignees ? t("loadingSellers") : t("automaticSellerAssignment")}
                  </option>
                  {salesAssignees.map(seller => (
                    <option key={seller.id} value={seller.id}>
                      {seller.name}{seller.email ? ` — ${seller.email}` : ""}
                    </option>
                  ))}
                </Select>
                <p className="mt-1 text-xs text-muted-foreground">{t("assignSellerHelp")}</p>
              </div>
            )}
            {(form.source === "event" || form.source === "other") && (
              <div>
                <Label>{form.source === "event" ? t("eventName") : t("sourceDetail")}</Label>
                <Input value={form.sourceDetail} onChange={e => u("sourceDetail", e.target.value)} />
              </div>
            )}
            <div>
              <Label>{t("sourceProfileUrl")}</Label>
              <Input
                type="url"
                value={form.sourceProfileUrl}
                onChange={e => u("sourceProfileUrl", e.target.value)}
                placeholder="https://www.instagram.com/username"
              />
            </div>
            <div>
              <Label>{t("leadInterest")}</Label>
              <Textarea value={form.interest} onChange={e => u("interest", e.target.value)} rows={2} placeholder={t("leadInterestPlaceholder")} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>{tc("brand")}</Label><Input value={form.brand} onChange={e => u("brand", e.target.value)} /></div>
              <div>
                <Label>{tc("category")}</Label>
                <Select value={form.category} onChange={e => u("category", e.target.value)}>
                  <option value="">{tc("select")}...</option>
                  <option value="vip">{categoryLabel("vip")}</option>
                  <option value="regular">{categoryLabel("regular")}</option>
                  <option value="partner">{categoryLabel("partner")}</option>
                  <option value="prospect">{categoryLabel("prospect")}</option>
                  <option value="inactive">{categoryLabel("inactive")}</option>
                </Select>
              </div>
            </div>
            {isEdit && (
              <div><Label>{tc("status")}</Label><Select value={form.status} onChange={e => u("status", e.target.value)}><option value="new">{tl("statusNew")}</option><option value="contacted">{tl("statusContacted")}</option><option value="qualified">{tl("statusQualified")}</option>{initialData?.status === "converted" && <option value="converted">{tl("statusConverted")}</option>}<option value="lost">{tl("statusLost")}</option></Select></div>
            )}
            <OwnFieldsFormBlock form={own} disabled={saving} />
            <div><Label>{tc("notes")}</Label><Textarea value={form.notes} onChange={e => u("notes", e.target.value)} rows={2} /></div>
          </div>
        </DialogContent>
        <DialogFooter>
          {own.worth.length > 0 ? (
            <OwnFieldsWorthButtons form={own} disabled={saving} onSave={() => void submit(true)} />
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{tc("cancel")}</Button>
              <Button type="submit" disabled={saving}>{saving ? tc("saving") : isEdit ? tc("update") : tc("create")}</Button>
            </>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  )
}
