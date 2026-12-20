"use client"

import { useState, useEffect, useRef } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useStageLabel } from "@/lib/status-labels"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { CURRENCY_SYMBOLS, DEFAULT_PIPELINE_STAGES } from "@/lib/constants"
import { useCurrencyField } from "@/lib/use-org-default-currency"
import { applyOwnFieldPatch, coerceOwnFieldValue, isEmptyOwnValue, ownFieldDefaults, type OwnFieldDef } from "@/lib/custom-fields/own-fields"
import { composeDealName, ownFieldNameText, ownNamePart, readDealNamingView, type DealNamingView } from "@/lib/deals/deal-naming"
import { ArrowRight, Check, Lock, Package, TriangleAlert } from "lucide-react"
import { LOST_REASONS } from "@/components/deals/overview/deal-inline-panels"
import { DealTagsInput } from "@/components/deals/deal-tags-input"
import { CompanyPicker, type PickedCompany } from "@/components/companies/company-picker"
import { ContactPicker, type PickedContact } from "@/components/contacts/contact-picker"
import {
  OwnFieldInputs, emptyRecommendedFields, ownFieldDraft, ownFieldPatch, sameDraftValue, useOwnFieldProblemText, type OwnFieldDraft,
} from "@/components/custom-fields/own-field-inputs"
import {
  NO_OWN_FIELDS, readOwnFieldsAccess, readOwnFieldsSave, type OwnFieldsAccess,
} from "@/components/custom-fields/own-fields-panel"

interface PipelineStage {
  id: string
  name: string
  displayName: string
  probability: number
  isWon: boolean
  isLost: boolean
  sortOrder: number
}

interface DealPipeline {
  id: string
  name: string
  isDefault: boolean
  stages: PipelineStage[]
}

interface DealFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  initialData?: Record<string, any>
  orgId?: string
  pipelineId?: string
  /** The deal has product lines: its amount and currency follow them. */
  amountFromLines?: boolean
}

/** The company the deal opens with: its card, or its id with the name the row carried. */
function initialCompanyOf(initialData?: Record<string, any>): PickedCompany | null {
  const id = initialData?.company?.id ?? initialData?.companyId
  if (!id) return null
  return { id, name: initialData?.company?.name ?? initialData?.companyName ?? "…" }
}

/** The contact the deal opens with; an id alone is named by its card once it is read. */
function initialContactOf(initialData?: Record<string, any>): PickedContact | null {
  const id = initialData?.contactId ?? initialData?.contact?.id
  return id ? { id, name: initialData?.contact?.fullName ?? "" } : null
}

/** A person who may own a deal, as `/api/v1/users?module=sales` lists them. */
interface OwnerOption { id: string; name: string | null; email: string }

/** A value of the form as it was or is now: text, a tick, or the chosen options of an own field. */
type FormValue = string | boolean | string[]

export function DealForm({ open, onOpenChange, onSaved, initialData, orgId, pipelineId, amountFromLines }: DealFormProps) {
  const t = useTranslations("forms")
  const tc = useTranslations("common")
  const tl = useTranslations("dealLines")
  const tof = useTranslations("ownFields")
  const tn = useTranslations("dealNaming")
  const tcp = useTranslations("companyPicker")
  const tdp = useTranslations("dealPage")
  const tde = useTranslations("dealEdit")
  const tdeals = useTranslations("deals")
  const ownProblemText = useOwnFieldProblemText()
  const stageLabel = useStageLabel()
  const isEdit = !!initialData?.id
  const [form, setForm] = useState({
    name: initialData?.name || "",
    pipelineId: initialData?.pipelineId || pipelineId || "",
    companyId: initialData?.companyId || "",
    contactId: initialData?.contactId || "",
    campaignId: initialData?.campaignId || "",
    stage: initialData?.stage || "LEAD",
    valueAmount: String(initialData?.valueAmount || "0"),
    probability: String(initialData?.probability || "10"),
    expectedClose: initialData?.expectedClose?.slice(0, 10) || "",
    notes: initialData?.notes || "",
  })
  // A new deal starts in the organisation's currency, not the browser's "USD";
  // an existing deal keeps its own.
  const { currency, setCurrency, resetCurrency } = useCurrencyField(initialData?.currency)
  // The company is searched for, not picked from the first 500 (src/components/companies/company-picker.tsx);
  // `form.companyId` stays the value the form tracks and sends, `company` carries its name.
  const [company, setCompany] = useState<PickedCompany | null>(initialCompanyOf(initialData))
  const [companyText, setCompanyText] = useState("")
  // The contact too is searched for or made here (src/components/contacts/contact-picker.tsx).
  const [contact, setContact] = useState<PickedContact | null>(initialContactOf(initialData))
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([])
  const [pipelines, setPipelines] = useState<DealPipeline[]>([])
  // Pipeline stages — derived from the category selected in this form.
  const [pipelineStages, setPipelineStages] = useState<PipelineStage[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  // The organisation's own fields of a deal (src/lib/custom-fields/own-fields.ts):
  // what they are, what this person may do with them, and what is typed so far.
  const [ownFields, setOwnFields] = useState<OwnFieldsAccess>(NO_OWN_FIELDS)
  const [ownDraft, setOwnDraft] = useState<OwnFieldDraft>({})
  const [ownProblemField, setOwnProblemField] = useState<string | null>(null)
  const storedOwnFields = initialData?.customFields
  // «Код и название сделки» (src/lib/deals/deal-naming.ts): the organisation's rule, and the note
  // that ends a name assembled by it.
  const [naming, setNaming] = useState<DealNamingView | null>(null)
  const [nameNote, setNameNote] = useState<string>(initialData?.nameNote || "")
  // «Желательно заполнить» fields this save would leave empty: asked once, «Сохранить так» saves anyway.
  const [emptyWorth, setEmptyWorth] = useState<OwnFieldDef[]>([])
  // What the person changed: the value each field had before their first change. A field that is
  // back to that value is not a change. Values the form fills in by itself (the pipeline's first
  // stage) never get here — only what a person typed or picked.
  const [baseline, setBaseline] = useState<Record<string, FormValue>>({})
  const [askClose, setAskClose] = useState(false)
  const remember = (key: string, before: FormValue) => setBaseline(b => (key in b ? b : { ...b, [key]: before }))
  // Who leads the deal — the page changes it, and the window did not (owner 2026-12-15: «не все функции есть»).
  const [owners, setOwners] = useState<OwnerOption[] | null>(null)
  const [assignedTo, setAssignedTo] = useState<string>(initialData?.assignedTo || "")
  // «Lost» asks why, as the page does: the reason is what the report on lost deals is made of.
  const [lostReason, setLostReason] = useState<string | null>(null)
  const [lostNote, setLostNote] = useState("")
  const [lostMissing, setLostMissing] = useState(false)
  // The deal's product lines: the amount follows them, and the window names them and where they are changed.
  const [lines, setLines] = useState<string[] | null>(null)
  // The rules of the stage chosen here refused it: their words, as the page shows them.
  const [stageGuard, setStageGuard] = useState<string[]>([])
  // Tags: the page changes them under the deal's name, and now the window too (owner 2026-12-20: «Да, добавить»).
  // A row that came without them (an older caller) leaves them alone: sending [] would take them all off.
  const tagsKnown = !isEdit || Array.isArray(initialData?.tags)
  const initialTags: string[] = Array.isArray(initialData?.tags) ? initialData!.tags : []
  const [tags, setTags] = useState<string[]>(initialTags)
  // «Won» asks first, as the page does: it sets off the company's notifications and the customer survey
  // (owner 2026-12-20: «Спрашивать и в окне»).
  const [askWon, setAskWon] = useState(false)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setNaming(null)
    fetch("/api/v1/deals/naming", {
      headers: orgId ? { "x-organization-id": orgId } : {} as Record<string, string>,
      signal: controller.signal,
    }).then(r => (r.ok ? r.json() : null)).then(j => setNaming(readDealNamingView(j)))
      .catch(() => { /* the name is typed, as before the rule existed */ })
    return () => controller.abort()
  }, [open, orgId])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setOwnFields(NO_OWN_FIELDS)
    setOwnDraft({})
    setOwnProblemField(null)
    fetch("/api/v1/deals/own-fields", {
      headers: orgId ? { "x-organization-id": orgId } : {} as Record<string, string>,
      signal: controller.signal,
    }).then(r => (r.ok ? r.json() : null)).then(j => {
      const access = readOwnFieldsAccess(j)
      setOwnFields(access)
      // A new deal starts with each field's default, as the server would set it.
      setOwnDraft(ownFieldDraft(access.fields, initialData?.id ? storedOwnFields : ownFieldDefaults(access.fields)))
    }).catch(() => { /* no own fields shown; the deal's own fields still save */ })
    return () => controller.abort()
  }, [open, orgId, initialData?.id, storedOwnFields])

  useEffect(() => {
    if (open) {
      setForm({
        name: initialData?.name || "",
        pipelineId: initialData?.pipelineId || pipelineId || "",
        companyId: initialData?.companyId || "",
        contactId: initialData?.contactId || "",
        campaignId: initialData?.campaignId || "",
        stage: initialData?.stage || "LEAD",
        valueAmount: String(initialData?.valueAmount || "0"),
        probability: String(initialData?.probability || "10"),
        expectedClose: initialData?.expectedClose?.slice(0, 10) || "",
        notes: initialData?.notes || "",
      })
      resetCurrency(initialData?.currency)
      setCompany(initialCompanyOf(initialData))
      setCompanyText("")
      setContact(initialContactOf(initialData))
      setNameNote(initialData?.nameNote || "")
      setError("")
      setEmptyWorth([])
      setBaseline({})
      setAskClose(false)
      setAssignedTo(initialData?.assignedTo || "")
      setLostReason(null)
      setLostNote("")
      setLostMissing(false)
      setStageGuard([])
    }
  }, [open, initialData, pipelineId, resetCurrency])

  useEffect(() => {
    if (open && orgId) {
      fetch("/api/v1/campaigns?limit=500", {
        headers: { "x-organization-id": orgId },
      }).then(r => r.json()).then(j => {
        if (j.success) setCampaigns(j.data.campaigns.map((c: any) => ({ id: c.id, name: c.name })))
      }).catch(() => {})
    }
  }, [open, orgId])

  // Load every category/pipeline so a deal can be moved without leaving the
  // edit dialog. AbortController prevents stale responses after closing.
  useEffect(() => {
    if (!open || !orgId) return
    const controller = new AbortController()
    fetch("/api/v1/pipelines", {
      headers: { "x-organization-id": orgId },
      signal: controller.signal,
    }).then(r => r.json()).then(j => {
      if (!j.success || !Array.isArray(j.data)) return
      const available: DealPipeline[] = j.data
      setPipelines(available)
      // Existing deal category wins; new deals inherit the category currently
      // open on the Kanban board, then fall back to the default.
      const requestedId = initialData?.pipelineId || pipelineId
      const match = (requestedId
        ? available.find(p => p.id === requestedId)
        : undefined) ?? available.find(p => p.isDefault) ?? available[0]
      if (!match?.stages?.length) return
      const sorted: PipelineStage[] = [...match.stages].sort(
        (a: PipelineStage, b: PipelineStage) => a.sortOrder - b.sortOrder
      )
      setPipelineStages(sorted)
      setForm(prev => {
        const valid = sorted.some(s => s.name === prev.stage)
        if (valid) return { ...prev, pipelineId: match.id }
        const first = sorted[0]
        return {
          ...prev,
          pipelineId: match.id,
          stage: first.name,
          probability: String(first.probability),
        }
      })
    }).catch(() => { /* keep fallback */ })
    return () => controller.abort()
  }, [open, orgId, pipelineId, initialData?.pipelineId])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const headers = orgId ? { "x-organization-id": orgId } : {} as Record<string, string>
    setOwners(null)
    fetch("/api/v1/users?limit=200&module=sales", { headers, signal: controller.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(j => setOwners(j?.success ? (j.data?.users || j.data || []) : []))
      .catch(() => { /* the owner stays as it is */ })
    setLines(null)
    if (initialData?.id) {
      fetch(`/api/v1/deals/${initialData.id}/line-items`, { headers, signal: controller.signal })
        .then(r => (r.ok ? r.json() : null))
        .then(j => { if (Array.isArray(j?.data?.lines)) setLines(j.data.lines.map((line: { name: string }) => line.name)) })
        .catch(() => { /* the amount stays as the page said */ })
    }
    return () => controller.abort()
  }, [open, orgId, initialData?.id])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void submit()
  }

  const submit = async ({ skipWorth = false, wonSure = false }: { skipWorth?: boolean; wonSure?: boolean } = {}) => {
    setError("")
    setAskClose(false)
    setAskWon(false)
    setOwnProblemField(null)
    setStageGuard([])
    if (askLostReason && !lostReason) {
      setLostMissing(true)
      document.getElementById("deal-form-lost")?.focus()
      return
    }
    // Own fields: sent only when the person may edit them, and checked here
    // first by the rule the server applies, so a missing required field is
    // named without a round trip.
    const sendsOwnFields = ownFields.editable && ownFields.fields.length > 0
    const ownPatch = sendsOwnFields ? ownFieldPatch(ownFields.fields, ownDraft, storedOwnFields, ownFields.mayChangeLocked) : null
    if (ownPatch) {
      const checked = applyOwnFieldPatch({
        defs: ownFields.fields,
        existing: isEdit && storedOwnFields && typeof storedOwnFields === "object" ? storedOwnFields as Record<string, unknown> : {},
        patch: ownPatch,
        mayChangeLocked: ownFields.mayChangeLocked,
        requireAll: !isEdit,
      })
      if (!checked.ok) {
        setOwnProblemField(checked.problem.field)
        setError(ownProblemText(checked.problem))
        return
      }
      const worth = skipWorth ? [] : emptyRecommendedFields(ownFields.fields, ownDraft, ownFields.mayChangeLocked)
      setEmptyWorth(worth)
      if (worth.length > 0) return
    }
    if (asksWon && !wonSure) {
      setAskWon(true)
      return
    }
    setSaving(true)
    try {
      const payload = {
        // While the rule assembles names, a new deal sends the name it showed (the server
        // assembles it again the same way) and an edit sends only the note.
        ...(nameByRule
          ? { ...(isEdit ? {} : { name: namePreview || "—" }), nameNote: nameNote.trim() || (isEdit ? null : undefined) }
          : { name: form.name }),
        // A company, contact or campaign taken off an existing deal is sent as null; an untouched one as it was.
        companyId: form.companyId || (isEdit && initialData?.companyId ? null : undefined),
        contactId: form.contactId || (isEdit && initialData?.contactId ? null : undefined),
        campaignId: form.campaignId || (isEdit && initialData?.campaignId ? null : undefined),
        pipelineId: form.pipelineId || undefined,
        stage: form.stage,
        valueAmount: parseFloat(form.valueAmount) || 0,
        currency,
        probability: parseInt(form.probability) || 0,
        expectedClose: form.expectedClose || (isEdit && initialData?.expectedClose ? null : undefined),
        // An edit sends the note as it stands: emptied, it is taken off the deal.
        notes: isEdit ? (form.notes !== (initialData?.notes || "") ? form.notes : undefined) : form.notes || undefined,
        // Another owner, only when it was changed here; a new deal without one is the creator's.
        ...(assignedTo && assignedTo !== (initialData?.assignedTo || "") ? { assignedTo } : {}),
        ...(askLostReason && lostReason
          ? { lostReason: [tdp(`lostReasons.${lostReason}`), lostNote.trim()].filter(Boolean).join(". ").slice(0, 500) }
          : {}),
        ...(ownPatch ? { customFields: ownPatch } : {}),
        // Tags only when changed here; a new deal sends the ones typed.
        ...(tagsKnown && (isEdit ? !sameDraftValue(tags, initialTags) : tags.length > 0) ? { tags } : {}),
      }
      const url = isEdit ? `/api/v1/deals/${initialData!.id}` : "/api/v1/deals"
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {} as Record<string, string>) },
        body: JSON.stringify(payload),
      })
      if (res.status === 422) {
        // The rules of the chosen stage: said as the page says them, beside the stage.
        const body = await res.clone().json().catch(() => null) as { validationErrors?: { message: string }[] } | null
        if (Array.isArray(body?.validationErrors)) {
          setStageGuard(body.validationErrors.map(item => item.message).filter(Boolean))
          document.getElementById("deal-form-stage")?.focus()
          return
        }
      }
      const saved = await readOwnFieldsSave(res)
      if (!saved.ok) {
        if (saved.problem) {
          setOwnProblemField("field" in saved.problem ? saved.problem.field : null)
          throw new Error(ownProblemText(saved.problem))
        }
        throw new Error(saved.message || tc("errorUpdateFailed"))
      }
      onSaved()
      onOpenChange(false)
    } catch (err: any) { setError(err.message) }
    finally { setSaving(false) }
  }

  const update = (key: string, value: string) => {
    remember(key, form[key as keyof typeof form])
    setForm(f => ({ ...f, [key]: value }))
  }
  const changeCurrency = (value: string) => { remember("currency", currency); setCurrency(value) }
  const changeNameNote = (value: string) => { remember("nameNote", nameNote); setNameNote(value) }
  const changeOwn = (field: string, value: FormValue) => {
    remember(`own:${field}`, ownDraft[field] ?? "")
    setOwnDraft(current => ({ ...current, [field]: value }))
    // A warned field that is filled now is no longer in the warning.
    if (!isEmptyOwnValue(value)) setEmptyWorth(current => current.filter(def => def.fieldName !== field))
  }
  const changeOwner = (value: string) => { remember("assignedTo", assignedTo); setAssignedTo(value) }
  const changeTags = (value: string[]) => { remember("tags", tags); setTags(value) }
  const currentOf = (key: string): FormValue =>
    key === "currency" ? currency
      : key === "nameNote" ? nameNote
        : key === "assignedTo" ? assignedTo
          : key === "tags" ? tags
          : key.startsWith("own:") ? (ownDraft[key.slice(4)] ?? "")
            : form[key as keyof typeof form]
  const changedKeys = Object.keys(baseline).filter(key => !sameDraftValue(currentOf(key), baseline[key]))
  const changedLabel = (key: string): string => {
    if (key.startsWith("own:")) return ownFields.fields.find(def => def.fieldName === key.slice(4))?.fieldLabel ?? key.slice(4)
    const labels: Record<string, string> = {
      name: tc("name"), nameNote: tn("note"), pipelineId: t("dealCategoryPipeline"), companyId: tc("company"),
      campaignId: t("campaignForRoi"), contactId: tc("contact"), stage: tc("stage"), probability: tc("probability"),
      valueAmount: tc("amount"), currency: tc("currency"), expectedClose: tdp("expectedClose"), notes: tc("notes"),
      assignedTo: tde("owner"), tags: tc("tags"),
    }
    return labels[key] ?? key
  }
  // Closing (×, Esc, a press outside, «Отмена») with changes asks first; with none it closes.
  const requestClose = () => {
    if (saving) return
    if (changedKeys.length > 0) { setAskClose(true); return }
    onOpenChange(false)
  }
  const hasChanges = open && changedKeys.length > 0
  useEffect(() => {
    if (!hasChanges) return
    // Closing the tab or reloading with typed changes: the browser's own question.
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [hasChanges])

  const nameByRule = naming?.name.enabled === true
  const namePreview = nameByRule && naming
    ? composeDealName({
        naming,
        values: {
          company: form.companyId ? company?.name ?? null : null,
          contact: form.contactId ? contact?.name || null : null,
          owner: isEdit ? (initialData?.assignedToName ?? null) : naming.actorName,
          pipeline: pipelines.find(p => p.id === form.pipelineId)?.name ?? null,
          ...Object.fromEntries(ownFields.fields.map(def => {
            const value = coerceOwnFieldValue(def, ownDraft[def.fieldName])
            return [ownNamePart(def.fieldName), value.ok ? ownFieldNameText(def, value.value) : null]
          })),
        },
        note: nameNote,
        code: isEdit ? initialData?.code ?? null : naming.code.enabled ? naming.nextCode : null,
        fallback: isEdit ? initialData?.name ?? null : null,
      })
    : null

  // Stages shown in the dropdown — prefer dynamic pipeline data; fall back to defaults.
  const stageOptions: PipelineStage[] = pipelineStages.length > 0
    ? pipelineStages
    : DEFAULT_PIPELINE_STAGES.map((s, i) => ({
        id: s.name,
        name: s.name,
        displayName: s.displayName,
        probability: s.probability,
        isWon: "isWon" in s ? Boolean(s.isWon) : false,
        isLost: "isLost" in s ? Boolean(s.isLost) : false,
        sortOrder: i,
      }))

  // A stage this window moves the deal to that loses it asks why — not a deal that was lost already.
  const chosenStage = stageOptions.find(s => s.name === form.stage)
  const askLostReason = !!chosenStage?.isLost && form.stage !== (initialData?.stage ?? null)
  // Moving the deal to a won stage here asks first; a deal that was won already does not.
  const asksWon = !!chosenStage?.isWon && form.stage !== (initialData?.stage ?? null)
  // The amount follows the product lines when there are any: the page says so, the list did not know.
  const amountFollowsLines = amountFromLines ?? (lines !== null && lines.length > 0)
  // Opened on the deal's own page, the link to it would lead nowhere new.
  const onDealPage = !!initialData?.id && typeof window !== "undefined" && window.location.pathname === `/deals/${initialData.id}`
  // The owner today, named even when they are not among the people of Sales.
  const ownerChoices: OwnerOption[] = owners === null ? [] : [
    ...(initialData?.assignedTo && !owners.some(o => o.id === initialData.assignedTo)
      ? [{ id: initialData.assignedTo as string, name: (initialData.assignedToName as string | undefined) ?? null, email: "" }]
      : []),
    ...owners,
  ]

  // When stage changes, auto-populate probability from the selected stage.
  const handleStageChange = (stageName: string) => {
    remember("probability", form.probability)
    const found = stageOptions.find(s => s.name === stageName)
    setStageGuard([])
    setAskWon(false)
    update("stage", stageName)
    if (found) update("probability", String(found.probability))
  }

  const handlePipelineChange = (nextPipelineId: string) => {
    remember("pipelineId", form.pipelineId)
    remember("stage", form.stage)
    remember("probability", form.probability)
    const nextPipeline = pipelines.find(p => p.id === nextPipelineId)
    const sorted = [...(nextPipeline?.stages || [])].sort(
      (a, b) => a.sortOrder - b.sortOrder,
    )
    setPipelineStages(sorted)
    setForm(prev => {
      const currentStage = sorted.find(stage => stage.name === prev.stage)
      const nextStage = currentStage ?? sorted[0]
      return {
        ...prev,
        pipelineId: nextPipelineId,
        ...(nextStage
          ? {
              stage: nextStage.name,
              probability: String(nextStage.probability),
            }
          : {}),
      }
    })
  }

  // The warning and the refusal stand at the top of the form, and «Создать» is at its bottom: on a long form the person
  // pressed the button and saw only the buttons change (recording the deals guide, 2026-12-07). Bring them into view.
  const noticeRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (emptyWorth.length > 0 || error || askWon) noticeRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
  }, [emptyWorth, error, askWon])

  return (
    <Dialog open={open} onOpenChange={next => (next ? onOpenChange(true) : requestClose())}>
      <DialogHeader><DialogTitle>{isEdit ? t("editDeal") : t("newDeal")}</DialogTitle></DialogHeader>
      <DialogContent>
        <form id="deal-form" onSubmit={handleSubmit}>
          <div ref={noticeRef}>
          {emptyWorth.length > 0 && (
            <div role="alert" data-own-worth-warning className="mb-4 flex gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <ul className="min-w-0 space-y-1">
                {emptyWorth.map(def => (
                  <li key={def.id}>
                    <span className="font-semibold">{tof("worthEmpty", { field: def.fieldLabel })}</span>{" "}
                    {def.description?.trim() || tof("worthEmptyWhy")}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {askWon && chosenStage && (
            <div role="alert" data-deal-won-ask className="mb-4 flex gap-2.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold">{tdp("wonAsk", { stage: stageLabel(chosenStage.name, chosenStage.displayName) })}</p>
                <p>{tdp("wonAskHint")}</p>
              </div>
            </div>
          )}
          {error && <div className="text-sm text-red-500 bg-red-50 dark:bg-red-900/20 p-2 rounded mb-3">{error}</div>}
          </div>
          <div className="grid gap-4">
            {isEdit && (
              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
                <span className="text-muted-foreground">{t("dealOfferStatus")}</span>
                {(initialData?._count?.offers ?? 0) > 0 ? (
                  <span className="rounded-full bg-orange-100 px-2.5 py-1 text-xs font-medium text-orange-700 dark:bg-orange-950/40 dark:text-orange-300">
                    {t("dealHasOffers", { count: initialData?._count?.offers ?? 0 })}
                  </span>
                ) : (
                  <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {t("dealHasNoOffers")}
                  </span>
                )}
              </div>
            )}
            {nameByRule ? (
              <div className="grid gap-3 sm:grid-cols-2" data-deal-name-rule>
                <div className="min-w-0">
                  <p className="mb-1.5 text-sm font-medium">{tc("name")}</p>
                  <div
                    className="flex min-h-10 items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm font-semibold break-words"
                    aria-live="polite"
                    data-deal-name-preview
                  >
                    <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0">{namePreview}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{tn("nameHint")}</p>
                </div>
                <div className="min-w-0">
                  <Label htmlFor="nameNote">{tn("note")}</Label>
                  <Input id="nameNote" value={nameNote} maxLength={120} onChange={e => changeNameNote(e.target.value)} placeholder={tn("notePlaceholder")} />
                  <p className="mt-1 text-xs text-muted-foreground">{tn("noteHint")}</p>
                </div>
              </div>
            ) : (
              <div>
                <Label htmlFor="name">{tc("name")} *</Label>
                <Input id="name" value={form.name} onChange={e => update("name", e.target.value)} required />
              </div>
            )}
            {naming?.code.enabled && (
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" data-deal-code-line>
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {isEdit && initialData?.code
                  ? <>{tn("code")}: <span className="font-semibold tabular-nums text-foreground">{initialData.code}</span></>
                  : isEdit
                    ? tn("codeAfterSettings")
                    : <>{tn("codeOnSave")}: <span className="font-semibold tabular-nums text-foreground">{naming.nextCode}</span></>}
              </p>
            )}
            <fieldset>
              <legend className="mb-2 text-sm font-medium">
                {t("dealCategoryPipeline")} *
              </legend>
              {pipelines.length > 0 ? (
                <div className="flex flex-wrap gap-2" role="radiogroup">
                  {pipelines.map(category => (
                    <label key={category.id} className="cursor-pointer">
                      <input
                        className="peer sr-only"
                        type="radio"
                        name="pipelineId"
                        value={category.id}
                        checked={form.pipelineId === category.id}
                        onChange={() => handlePipelineChange(category.id)}
                        required
                      />
                      <span className="inline-flex min-h-10 items-center rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2">
                        {category.name}
                        {category.isDefault && (
                          <span className="ml-1.5" aria-label={t("defaultPipeline")}>★</span>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <div className="h-10 animate-pulse rounded-xl bg-muted" aria-hidden="true" />
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                {t("dealCategoryPipelineHelp")}
              </p>
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="companyId">{tc("company")}</Label>
                <CompanyPicker
                  id="companyId"
                  orgId={orgId}
                  selected={company}
                  onSelect={(picked) => { setCompany(picked); update("companyId", picked?.id ?? "") }}
                  text={companyText}
                  onTextChange={setCompanyText}
                  unlinkedHint={tcp("notChosen")}
                  allowCreate
                />
              </div>
              <div>
                <Label htmlFor="campaignId">{t("campaignForRoi")}</Label>
                <Select value={form.campaignId} onChange={e => update("campaignId", e.target.value)}>
                  <option value="">{t("noCampaign")}</option>
                  {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="contactId">{tc("contact")}</Label>
              <ContactPicker
                key={open ? "open" : "closed"}
                id="contactId"
                orgId={orgId}
                companyId={company?.id}
                selected={contact}
                onSelect={(picked) => { setContact(picked); update("contactId", picked?.id ?? "") }}
              />
            </div>
            <div>
              <Label htmlFor="deal-form-owner">{tde("owner")}</Label>
              <Select
                id="deal-form-owner"
                value={assignedTo}
                disabled={owners === null}
                onChange={e => changeOwner(e.target.value)}
              >
                {!assignedTo && <option value="">{isEdit ? tde("ownerNone") : tde("ownerMe")}</option>}
                {ownerChoices.map(person => (
                  <option key={person.id} value={person.id}>{person.name || person.email}</option>
                ))}
              </Select>
              <p className="mt-1 text-xs text-muted-foreground">{tde("ownerHint")}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="deal-form-stage">{tc("stage")}</Label>
                <Select
                  id="deal-form-stage"
                  value={form.stage}
                  className={stageGuard.length > 0 ? "border-red-500" : undefined}
                  aria-describedby={stageGuard.length > 0 ? "deal-form-stage-guard" : undefined}
                  onChange={e => handleStageChange(e.target.value)}
                >
                  {stageOptions.map(s => (
                    <option key={s.name} value={s.name}>
                      {stageLabel(s.name, s.displayName)}{s.probability > 0 && s.probability < 100 ? ` (${s.probability}%)` : ""}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="probability">{tc("probability")} %</Label>
                <Input id="probability" type="number" min="0" max="100" value={form.probability} onChange={e => update("probability", e.target.value)} />
              </div>
            </div>
            {stageGuard.length > 0 && (
              <div id="deal-form-stage-guard" role="alert" data-deal-form-stage-guard className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-3 text-sm text-red-800 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-300">
                <p className="font-semibold">{tde("stageRefused", { stage: chosenStage ? stageLabel(chosenStage.name, chosenStage.displayName) : form.stage })}</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {stageGuard.map(message => <li key={message}>{message}</li>)}
                </ul>
              </div>
            )}
            {askLostReason && (
              <fieldset data-deal-form-lost className="space-y-2 rounded-lg border border-border p-3">
                <legend className="px-1 text-sm font-medium">{tdp("lostAsk")} <span className="text-red-600">*</span></legend>
                <p className="text-xs text-muted-foreground">{tdp("lostAskHint")}</p>
                <div id="deal-form-lost" tabIndex={-1} className="flex flex-wrap gap-2" role="group" aria-label={tdp("lostAsk")}>
                  {LOST_REASONS.map(key => (
                    <Button
                      key={key}
                      type="button"
                      size="sm"
                      variant={lostReason === key ? "selected" : "outline"}
                      aria-pressed={lostReason === key}
                      className={cn("h-9", lostMissing && "border-red-500")}
                      onClick={() => { setLostReason(key); setLostMissing(false) }}
                    >
                      {tdp(`lostReasons.${key}`)}
                    </Button>
                  ))}
                </div>
                {lostMissing && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{tdp("errReason")}</p>}
                <div>
                  <Label htmlFor="deal-form-lost-note" className="text-xs text-muted-foreground">{tdp("lostNote")}</Label>
                  <Input id="deal-form-lost-note" maxLength={300} value={lostNote} onChange={e => setLostNote(e.target.value)} placeholder={tdp("lostNotePlaceholder")} />
                </div>
              </fieldset>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="valueAmount">{tc("amount")}</Label>
                <Input id="valueAmount" type="number" min="0" step="0.01" value={form.valueAmount} onChange={e => update("valueAmount", e.target.value)} disabled={amountFollowsLines} />
                {amountFollowsLines ? <p className="mt-1 text-xs text-muted-foreground">{tl("amountFromLines")}</p> : null}
              </div>
              <div>
                <Label htmlFor="currency">{tc("currency")}</Label>
                <Select value={currency} onChange={e => changeCurrency(e.target.value)} disabled={amountFollowsLines}>
                  {Object.entries(CURRENCY_SYMBOLS).map(([code, sym]) => (
                    <option key={code} value={code}>{code} {sym}</option>
                  ))}
                </Select>
              </div>
            </div>
            {isEdit && lines !== null && (
              // Products are the deal's lines, not a field of this window: it names them and says where they change.
              <div data-deal-form-lines className="flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-sm">
                <Package className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{tl("title")}{lines.length > 0 ? `: ${lines.join(", ")}` : ""}</p>
                  <p className="text-xs text-muted-foreground">{lines.length > 0 ? tde("linesWhere") : tde("linesNone")}</p>
                </div>
                {!onDealPage && (
                  <Link href={`/deals/${initialData!.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                    {tde("openDeal")}<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                )}
              </div>
            )}
            <div>
              <Label htmlFor="expectedClose">{tdp("expectedClose")}</Label>
              <Input id="expectedClose" type="date" value={form.expectedClose} onChange={e => update("expectedClose", e.target.value)} />
            </div>
            {tagsKnown && (
              <div>
                <Label htmlFor="deal-form-tags">{tc("tags")}</Label>
                <DealTagsInput id="deal-form-tags" size="form" tags={tags} onChange={changeTags} addTagLabel={tdeals("addTag")} />
              </div>
            )}
            <div>
              <Label htmlFor="notes">{tc("notes")}</Label>
              <Textarea id="notes" value={form.notes} onChange={e => update("notes", e.target.value)} rows={3} />
            </div>
            {ownFields.fields.length > 0 && (
              <div role="group" aria-labelledby="deal-form-own-heading" className="space-y-3 border-t border-border pt-4" data-deal-own-fields>
                <p id="deal-form-own-heading" className="text-sm font-semibold">{tof("formHeading")}</p>
                <OwnFieldInputs
                  defs={ownFields.fields}
                  draft={ownDraft}
                  onChange={changeOwn}
                  mayChangeLocked={ownFields.mayChangeLocked}
                  disabled={saving || !ownFields.editable}
                  problemField={ownProblemField}
                  idPrefix="deal-form-own"
                />
              </div>
            )}
          </div>
        </form>
      </DialogContent>
      <DialogFooter>
        {askClose ? (
          <div data-unsaved-ask className="flex w-full flex-wrap items-center justify-end gap-2">
            <p className="mr-auto min-w-0 basis-full text-sm sm:basis-auto">
              <span className="font-semibold">{tof("unsavedTitle")}</span>{" "}
              <span className="text-muted-foreground">{tof("unsavedChanged", { fields: changedKeys.map(changedLabel).join(", ") })}</span>
            </p>
            <Button type="button" variant="ghost" onClick={() => setAskClose(false)}>{tof("unsavedBack")}</Button>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{tof("unsavedDrop")}</Button>
            <Button type="button" disabled={saving} onClick={() => void submit()}>{saving ? tc("saving") : tc("save")}</Button>
          </div>
        ) : askWon ? (
          <>
            <Button type="button" variant="outline" onClick={() => setAskWon(false)}>{tc("cancel")}</Button>
            <Button type="button" data-deal-won-confirm disabled={saving} onClick={() => void submit({ skipWorth: true, wonSure: true })}>
              {saving ? tc("saving") : tdp("wonConfirm")}
            </Button>
          </>
        ) : emptyWorth.length > 0 ? (
          <>
            <Button type="button" variant="outline" disabled={saving} data-own-worth-save onClick={() => void submit({ skipWorth: true })}>{tof("worthSaveAnyway")}</Button>
            <Button
              type="button"
              data-own-worth-fill
              onClick={() => {
                const first = emptyWorth[0]
                setEmptyWorth([])
                if (first) document.getElementById(`deal-form-own-${first.fieldName}`)?.focus()
              }}
            >
              {tof("worthFill")}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={requestClose}>{tc("cancel")}</Button>
            <Button type="submit" form="deal-form" disabled={saving}>{saving ? tc("saving") : isEdit ? tc("update") : tc("create")}</Button>
          </>
        )}
      </DialogFooter>
    </Dialog>
  )
}
