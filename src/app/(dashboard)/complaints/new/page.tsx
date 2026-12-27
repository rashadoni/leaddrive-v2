"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ArrowLeft, ChevronDown, Loader2, RefreshCw, Sparkles } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { RISKS, RISK_PICTURE } from "@/components/support/desk/desk-complaints"
import { BIG_BUTTON, DESK_BUTTON, PANEL, Picture } from "@/components/support/desk/parts"
import { Chip } from "@/components/person-card/kit"
import { kindPicture } from "@/lib/ticketing/desk"
import { cn } from "@/lib/utils"
import { SupportPageShell } from "@/components/support/support-page-shell"
import { useOrganizationFeature } from "@/hooks/use-organization-feature"
import { SUPPORT_AI_DISABLED_FEATURE } from "@/lib/ai/feature-keys"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import {
  complaintChildHref,
  safeComplaintReturnTo,
} from "@/lib/complaints/workspace-state"
import {
  complaintDraftStorageKey,
  hasComplaintDraftContent,
  parseComplaintDraft,
  serializeComplaintDraft,
  type ComplaintDraftForm,
} from "@/lib/complaints/complaint-draft"

type Facets = {
  brands: string[]
  productionAreas: string[]
  productCategories: string[]
  complaintObjects: string[]
  departments: string[]
}

export default function NewComplaintPage() {
  const t = useTranslations("complaints")
  const td = useTranslations("serviceDesk.complaint")
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const router = useRouter()
  const searchParams = useSearchParams()
  const returnTo = safeComplaintReturnTo(searchParams.get("returnTo"))
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId
  const {
    enabled: supportAiDisabled,
    hasLoaded: supportAiHasLoaded,
    loading: supportAiLoading,
    error: supportAiStateError,
  } = useOrganizationFeature(SUPPORT_AI_DISABLED_FEATURE, orgId)
  const supportAiEnabled = Boolean(orgId && supportAiHasLoaded && !supportAiLoading && !supportAiStateError && !supportAiDisabled)
  const [submitting, setSubmitting] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [validationError, setValidationError] = useState("")
  const [aiError, setAiError] = useState("")
  const [facetsError, setFacetsError] = useState("")
  const [facetsRetry, setFacetsRetry] = useState(0)
  const [draftReady, setDraftReady] = useState(false)
  const [draftRecovered, setDraftRecovered] = useState(false)
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(null)
  const [facets, setFacets] = useState<Facets>({
    brands: [],
    productionAreas: [],
    productCategories: [],
    complaintObjects: [],
    departments: [],
  })

  const SOURCES = [
    { value: "hotline", label: t("sourceHotline") },
    { value: "email", label: t("sourceEmail") },
    { value: "sales_rep", label: t("sourceSalesRep") },
    { value: "whatsapp", label: t("sourceWhatsapp") },
    { value: "instagram", label: t("sourceInstagram") },
    { value: "facebook", label: t("sourceFacebook") },
    { value: "web_chat", label: t("sourceWebChat") },
  ]

  const [form, setForm] = useState<ComplaintDraftForm>({
    customerName: "",
    phone: "",
    source: "hotline",
    complaintType: "complaint",
    brand: "",
    productionArea: "",
    productCategory: "",
    complaintObject: "",
    complaintObjectDetail: "",
    content: "",
    responsibleDepartment: "",
    riskLevel: "medium",
  })
  const draftKey = orgId ? complaintDraftStorageKey(String(orgId)) : ""
  const detailHref = useMemo(() => (id: string) => complaintChildHref(`/complaints/${id}`, returnTo), [returnTo])

  function setField<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setValidationError("")
  }

  useEffect(() => {
    setDraftReady(false)
    setDraftRecovered(false)
    if (!draftKey) return
    try {
      const draft = parseComplaintDraft(localStorage.getItem(draftKey))
      if (draft) {
        setForm(draft.form)
        setDraftRecovered(true)
      }
    } catch {
      // Storage availability must not block complaint creation.
    } finally {
      setDraftReady(true)
    }
  }, [draftKey])

  useEffect(() => {
    if (!draftReady || !draftKey) return
    const timeout = window.setTimeout(() => {
      try {
        if (hasComplaintDraftContent(form)) localStorage.setItem(draftKey, serializeComplaintDraft(form))
        else localStorage.removeItem(draftKey)
      } catch {}
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [draftKey, draftReady, form])

  useEffect(() => {
    if (!hasComplaintDraftContent(form)) return
    const protectDraft = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", protectDraft)
    return () => window.removeEventListener("beforeunload", protectDraft)
  }, [form])

  useEffect(() => {
    setFacetsError("")
    const controller = new AbortController()
    const timeout = window.setTimeout(async () => {
      const params = new URLSearchParams()
      if (form.brand) params.set("brand", form.brand)
      if (form.productionArea) params.set("productionArea", form.productionArea)
      if (form.productCategory) params.set("productCategory", form.productCategory)
      try {
        const response = await fetch(`/api/v1/complaints/facets?${params.toString()}`, {
          headers: orgId ? { "x-organization-id": String(orgId) } : ({} as Record<string, string>),
          signal: controller.signal,
        })
        const json = await response.json().catch(() => null)
        if (!response.ok || !json?.success) throw new Error("facets")
        if (!controller.signal.aborted) setFacets(json.data)
      } catch {
        if (!controller.signal.aborted) setFacetsError(t("facetsLoadError"))
      }
    }, 250)
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [facetsRetry, orgId, form.brand, form.productionArea, form.productCategory, t])

  function navigateSafely(target: string) {
    if (hasComplaintDraftContent(form)) {
      setPendingNavigation(target)
      return
    }
    router.push(target)
  }

  async function aiSuggest() {
    if (!form.content.trim()) return
    setAiLoading(true)
    setAiError("")
    try {
      const res = await fetch("/api/v1/complaints/ai-categorize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
        body: JSON.stringify({
          content: form.content,
          brand: form.brand || undefined,
          productCategory: form.productCategory || undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json?.data) throw new Error(t("aiUnavailable"))
      if (json?.data) {
        setForm((f) => ({
          ...f,
          riskLevel: json.data.riskLevel || f.riskLevel,
          responsibleDepartment:
            json.data.department && json.data.department !== "other"
              ? json.data.department
              : f.responsibleDepartment,
          complaintType: json.data.complaintType || f.complaintType,
        }))
      }
    } catch (failure) {
      setAiError(failure instanceof Error ? failure.message : t("aiUnavailable"))
    } finally {
      setAiLoading(false)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setValidationError("")
    if (!form.content.trim()) {
      setValidationError(t("contentRequired"))
      return
    }
    if (form.content.trim().length > 10000) {
      setValidationError(t("contentTooLong"))
      return
    }
    // The same button carries on through the questions; only the last one writes.
    if (step < 3) {
      setStep(step === 1 ? 2 : 3)
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch("/api/v1/complaints", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
        body: JSON.stringify({
          ...form,
          phone: form.phone || null,
          brand: form.brand || null,
          productionArea: form.productionArea || null,
          productCategory: form.productCategory || null,
          complaintObject: form.complaintObject || null,
          complaintObjectDetail: form.complaintObjectDetail || null,
          responsibleDepartment: form.responsibleDepartment || null,
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(res.status === 403 ? t("permissionError") : t("errorSave"))
        return
      }
      try { if (draftKey) localStorage.removeItem(draftKey) } catch {}
      router.push(detailHref(json.data.id))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("errorNetwork"))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <SupportPageShell
      data-testid="complaint-new-workspace"
      width="narrow"
      title={t("newTitle")}
      leading={<Button data-testid="complaint-new-back" type="button" variant="ghost" size="icon" className="h-11 w-11 sm:h-9 sm:w-9" aria-label={t("backToRegistry")} onClick={() => navigateSafely(returnTo)}>
          <ArrowLeft className="h-4 w-4" />
        </Button>}
      utilities={<HelpButton slug="complaint-new" variant="icon" />}
    >

      {draftRecovered && <p data-testid="complaint-new-draft-recovered" role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{t("draftRecovered")}</p>}

      <form data-testid="complaint-new-form" onSubmit={submit} className="space-y-4">
        <section className={cn(PANEL, "grid gap-5 sm:p-7")} data-testid="complaint-new-question" data-step={step}>
          <div className="flex items-center gap-3 text-sm text-muted-foreground"><span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><i className="block h-full rounded-full bg-orange-600 transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(step / 3) * 100}%` }} /></span><span className="tabular-nums">{step} / 3</span></div>
          <h2 className="text-balance text-2xl font-extrabold leading-tight tracking-tight">{td(`q${step}`)}</h2>
          {step === 1 && <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("fieldFullName")}>
              <Input data-testid="complaint-new-customer" value={form.customerName} onChange={(e) => setField("customerName", e.target.value)} />
            </Field>
            <Field label={t("fieldPhone")}>
              <Input value={form.phone} onChange={(e) => setField("phone", e.target.value)} placeholder={t("phonePlaceholder")} />
            </Field>
          </div>
          <Field label={td("said")} required>
            <Textarea
              data-testid="complaint-new-content"
              required
              rows={5}
              className="rounded-xl bg-card text-[15px]"
              value={form.content}
              onChange={(e) => setField("content", e.target.value)}
              placeholder={t("contentPlaceholder")}
              aria-invalid={Boolean(validationError)}
              aria-describedby={validationError ? "complaint-content-error" : undefined}
            />
          </Field>
          {validationError && <p id="complaint-content-error" role="alert" className="text-xs text-red-700 dark:text-red-300">{validationError}</p>}
          {supportAiEnabled && <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={aiSuggest}
              disabled={aiLoading || form.content.trim().length < 20}
              title={t("aiTooltip")}
              className="h-11 sm:h-9"
            >
              {aiLoading ? <Loader2 className="mr-1 h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Sparkles className="mr-1 h-4 w-4" />}
              {aiLoading ? t("aiAnalyzing") : t("aiSuggest")}
            </Button>
          </div>}
          {supportAiLoading && <p role="status" className="text-xs text-muted-foreground">{t("aiChecking")}</p>}
          {supportAiHasLoaded && supportAiDisabled && <p className="text-xs text-muted-foreground">{t("aiDisabled")}</p>}
          {supportAiStateError && <p role="status" className="text-xs text-muted-foreground">{t("aiUnavailableManual")}</p>}
          {aiError && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{aiError}</p>}
          <div className="grid gap-2"><p className="text-sm font-semibold">{t("fieldSource")}</p><div className="flex flex-wrap gap-2">{SOURCES.map((source) => <Chip key={source.value} pressed={form.source === source.value} onClick={() => setField("source", source.value)}>{source.label}</Chip>)}</div></div>
          <details className="group rounded-2xl bg-muted/50 px-4">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">{td("product")}<ChevronDown aria-hidden className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" /></summary>
            <div className="space-y-3 pb-4">
          {facetsError && <div data-testid="complaint-new-facets-error" role="alert" className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50/60 p-2.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"><span>{facetsError}</span><Button data-testid="complaint-new-retry-facets" type="button" size="sm" variant="outline" className="h-11 sm:h-9" onClick={() => setFacetsRetry(value => value + 1)}><RefreshCw className="h-3.5 w-3.5" />{t("retry")}</Button></div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("fieldBrand")}>
              <InputWithDatalist
                id="brand-list"
                options={facets.brands}
                value={form.brand}
                onChange={(v) => {
                  setField("brand", v)
                  if (v !== form.brand) {
                    setField("productionArea", "")
                    setField("productCategory", "")
                    setField("complaintObject", "")
                  }
                }}
              />
            </Field>
            <Field label={t("fieldProductionArea")}>
              <InputWithDatalist
                id="area-list"
                options={facets.productionAreas}
                value={form.productionArea}
                onChange={(v) => {
                  setField("productionArea", v)
                  if (v !== form.productionArea) {
                    setField("productCategory", "")
                    setField("complaintObject", "")
                  }
                }}
              />
            </Field>
            <Field label={t("fieldProductCategory")}>
              <InputWithDatalist
                id="cat-list"
                options={facets.productCategories}
                value={form.productCategory}
                onChange={(v) => {
                  setField("productCategory", v)
                  if (v !== form.productCategory) setField("complaintObject", "")
                }}
              />
            </Field>
            <Field label={t("fieldComplaintObject")}>
              <InputWithDatalist
                id="obj-list"
                options={facets.complaintObjects}
                value={form.complaintObject}
                onChange={(v) => setField("complaintObject", v)}
              />
            </Field>
            <Field label={t("fieldComplaintObjectDetail")}>
              <Input value={form.complaintObjectDetail} onChange={(e) => setField("complaintObjectDetail", e.target.value)} />
            </Field>
          </div>
            </div>
          </details>
          </>}
          {step === 2 && <>
            <div className="grid gap-3 sm:grid-cols-3">{RISKS.map((risk) => <PickTile key={risk} testId={`complaint-risk-${risk}`} picture={RISK_PICTURE[risk]} title={t(`${({ high: "riskHighOption", medium: "riskMediumOption", low: "riskLowOption" } as const)[risk]}`)} hint={td(`risk.${risk}`)} pressed={form.riskLevel === risk} onClick={() => setField("riskLevel", risk)} />)}</div>
            <div className="grid gap-2"><p className="text-sm font-semibold">{t("fieldType")}</p><div className="flex flex-wrap gap-2"><Chip pressed={form.complaintType === "complaint"} onClick={() => setField("complaintType", "complaint")}>{t("typeComplaint")}</Chip><Chip pressed={form.complaintType === "suggestion"} onClick={() => setField("complaintType", "suggestion")}>{t("typeSuggestion")}</Chip></div></div>
          </>}
          {step === 3 && <>
            {facets.departments.length > 0 && <div className="grid gap-3 sm:grid-cols-3">{facets.departments.slice(0, 6).map((department) => <PickTile key={department} picture={kindPicture(department)} title={department} pressed={form.responsibleDepartment === department} onClick={() => setField("responsibleDepartment", form.responsibleDepartment === department ? "" : department)} />)}</div>}
            <Field label={td(facets.departments.length ? "otherDepartment" : "department")}><InputWithDatalist id="dept-list" options={facets.departments} value={form.responsibleDepartment} onChange={(v) => setField("responsibleDepartment", v)} placeholder={t("departmentPlaceholder")} /></Field>
          </>}
        </section>

        {error && <div data-testid="complaint-new-error" role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/20 dark:text-red-300">{error}</div>}

        <div className="sticky bottom-2 flex justify-end gap-2 rounded-xl border bg-background/95 p-2 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-background/85">
          <Button data-testid="complaint-new-cancel" type="button" variant="ghost" className={cn(DESK_BUTTON, "mr-auto min-h-[52px]")} disabled={submitting} onClick={() => navigateSafely(returnTo)}>
            {t("cancel")}
          </Button>
          {step > 1 && <Button data-testid="complaint-new-previous" type="button" variant="outline" className={cn(BIG_BUTTON, "px-4")} disabled={submitting} onClick={() => setStep(step === 3 ? 2 : 1)}><ArrowLeft aria-hidden />{td("back")}</Button>}
          <Button data-testid="complaint-new-submit" type="submit" data-crm-accent="" className={BIG_BUTTON} disabled={submitting || !form.content.trim()}>
            {submitting && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />}{submitting ? t("saving") : td(step < 3 ? "next" : "write")}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={Boolean(pendingNavigation)}
        onOpenChange={open => { if (!open) setPendingNavigation(null) }}
        title={t("leaveDraftTitle")}
        description={t("leaveDraftHint")}
        confirmLabel={t("leaveKeepDraft")}
        confirmVariant="default"
        onConfirm={async () => {
          const target = pendingNavigation
          if (!target) return
          try { if (draftKey) localStorage.setItem(draftKey, serializeComplaintDraft(form)) } catch {}
          setPendingNavigation(null)
          router.push(target)
        }}
      />
    </SupportPageShell>
  )
}

function PickTile({ picture, title, hint, pressed, onClick, testId }: { picture: string; title: string; hint?: string; pressed: boolean; onClick: () => void; testId?: string }) {
  return (
    <button type="button" data-crm-color-role="toggle" data-testid={testId} aria-pressed={pressed} onClick={onClick} className={cn("grid min-h-11 content-start justify-items-start gap-2 rounded-2xl border bg-card p-4 text-left transition-colors motion-reduce:transition-none hover:border-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", pressed && "border-orange-600 ring-2 ring-orange-600 dark:border-orange-500 dark:ring-orange-500")}>
      <Picture name={picture} className="h-14 w-14" />
      <span className="font-bold leading-tight">{title}</span>
      {hint && <span className="text-sm leading-snug text-muted-foreground">{hint}</span>}
    </button>
  )
}

function Field({
  label,
  children,
  required,
}: {
  label: string
  children: React.ReactNode
  required?: boolean
}) {
  return (
    <Label className="grid gap-1.5 text-sm font-semibold [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-card [&_input]:text-[15px]">
      <span>{label} {required && <span className="text-red-600">*</span>}</span>
      {children}
    </Label>
  )
}

function InputWithDatalist({
  id,
  options,
  value,
  onChange,
  placeholder,
}: {
  id: string
  options: string[]
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <>
      <Input
        list={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
      <datalist id={id}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  )
}
