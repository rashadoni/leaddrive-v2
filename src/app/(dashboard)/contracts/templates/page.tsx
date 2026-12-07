"use client"

/**
 * CLM Slice 1b — Templates & Clauses management page.
 *
 * Two tabs:
 *  - Templates: the ready-made templates and the organization's own as one list
 *               (src/components/contracts/template-library-list.tsx); a template is written on its own page
 *  - Clauses:   CRUD for the governed ContractClause library
 */
import { useEffect, useState, useCallback } from "react"
import { useTranslations } from "next-intl"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { checkPermission, type Role } from "@/lib/permissions"
import { Plus, Pencil, Trash2, Loader2, FileText, FileUp, Library, Sparkles, ChevronDown, ChevronUp, CheckCircle2, Archive } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { DidYouKnow } from "@/components/did-you-know"
import { TemplateLibraryList } from "@/components/contracts/template-library-list"

// ─── Types ───────────────────────────────────────────────────────────────────

interface ContractClause {
  id: string
  title: string
  body: string
  category?: string
  riskLevel: string
  governingLaw?: string
  fallbackOfClauseId?: string
  ownerUserId?: string
  status: string
  version: number
  createdAt: string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const riskColors: Record<string, string> = {
  standard: "bg-green-100 text-green-700",
  fallback: "bg-yellow-100 text-yellow-700",
  high_risk: "bg-red-100 text-red-600",
}

const statusColors: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  approved: "bg-green-100 text-green-700",
  retired: "bg-gray-100 text-gray-500",
}

/** Why a clause was not saved, as a key of `contractTemplates` — the server's own sentence never reaches the screen. */
function clauseRefusalKey(status: number): "clauseStatusAdminOnly" | "clauseSaveConflict" | "clauseSaveError" {
  if (status === 403) return "clauseStatusAdminOnly"
  if (status === 409) return "clauseSaveConflict"
  return "clauseSaveError"
}

/** Why the AI did not draft a clause. */
function aiDraftRefusalKey(status: number): "aiDraftOff" | "aiDraftLimit" | "aiDraftTooLong" | "aiDraftNotConnected" | "aiDraftError" {
  if (status === 403) return "aiDraftOff"
  if (status === 429) return "aiDraftLimit"
  if (status === 413) return "aiDraftTooLong"
  if (status === 503) return "aiDraftNotConnected"
  return "aiDraftError"
}

// ─── Clause Editor Dialog ────────────────────────────────────────────────────

interface ClauseEditorProps {
  open: boolean
  onClose: () => void
  initial?: ContractClause
  onSaved: () => void
  /** Approving and retiring a clause is the administrator's (the server refuses anyone else): others see the status as text. */
  isAdmin: boolean
}

function ClauseEditor({ open, onClose, initial, onSaved, isAdmin }: ClauseEditorProps) {
  const t = useTranslations("contractTemplates")
  const tc = useTranslations("common")

  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [category, setCategory] = useState("")
  const [riskLevel, setRiskLevel] = useState<"standard" | "fallback" | "high_risk">("standard")
  const [governingLaw, setGoverningLaw] = useState("")
  const [status, setStatus] = useState<"draft" | "approved" | "retired">("draft")
  const [fallbackOfClauseId, setFallbackOfClauseId] = useState("")
  const [ownerUserId, setOwnerUserId] = useState("")
  const [saving, setSaving] = useState(false)
  // Governance pickers (L2): org users for Owner, the clause library for the
  // fallback-of combobox (was a raw free-text ID input). Fetched on open.
  const [orgUsers, setOrgUsers] = useState<{ id: string; name: string }[]>([])
  const [clauseOpts, setClauseOpts] = useState<{ id: string; title: string }[]>([])

  useEffect(() => {
    if (open) {
      setTitle(initial?.title ?? "")
      setBody(initial?.body ?? "")
      setCategory(initial?.category ?? "")
      setRiskLevel((initial?.riskLevel as any) ?? "standard")
      setGoverningLaw(initial?.governingLaw ?? "")
      setStatus((initial?.status as any) ?? "draft")
      setFallbackOfClauseId(initial?.fallbackOfClauseId ?? "")
      setOwnerUserId(initial?.ownerUserId ?? "")
      setSaving(false)
    }
  }, [open, initial])

  useEffect(() => {
    if (!open) return
    // the contracts module's own list (not the boards'): those who open Contracts, and whoever already owns the clause
    fetch("/api/v1/contracts/people", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j?.success) return
        const a: Array<{ id: string; name?: string | null; email?: string; opens?: boolean }> = Array.isArray(j.data) ? j.data : []
        setOrgUsers(
          a
            .filter((u) => u.opens !== false || u.id === (initial?.ownerUserId ?? ""))
            .map((u) => ({ id: u.id, name: u.name || u.email || u.id })),
        )
      })
      .catch(() => {})
    fetch("/api/v1/contract-clauses?limit=100", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.success) setClauseOpts((j.data.clauses ?? []).map((c: { id: string; title: string }) => ({ id: c.id, title: c.title })))
      })
      .catch(() => {})
  }, [open, initial?.ownerUserId])

  const handleSave = async () => {
    if (!title.trim()) { toast.error(t("clauseTitleRequired")); return }
    if (!body.trim()) { toast.error(t("clauseBodyRequired")); return }

    setSaving(true)
    // On update, empty owner/fallback must be sent as null to CLEAR the value
    // (PUT schema is nullable); on create, omit (POST schema is optional-only).
    const payload = {
      title: title.trim(),
      body: body.trim(),
      category: category.trim() || undefined,
      riskLevel,
      governingLaw: governingLaw.trim() || undefined,
      // The status is the administrator's to set. Anyone else saves the text and leaves the status where it
      // is: sending an approved clause's own «approved» back was refused with 403 (audit 2026-12-05).
      ...(isAdmin ? { status } : initial ? {} : { status: "draft" as const }),
      ...(initial
        ? { fallbackOfClauseId: fallbackOfClauseId || null, ownerUserId: ownerUserId || null }
        : { fallbackOfClauseId: fallbackOfClauseId || undefined, ownerUserId: ownerUserId || undefined }),
    }

    try {
      const url = initial ? `/api/v1/contract-clauses/${initial.id}` : "/api/v1/contract-clauses"
      const method = initial ? "PUT" : "POST"
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        // in our words — never the server's English sentence, never the word «Error»
        toast.error(t(clauseRefusalKey(res.status)))
        return
      }
      toast.success(initial ? t("clauseUpdated") : t("clauseCreated"))
      onSaved()
      onClose()
    } catch {
      toast.error(t("clauseSaveError"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogHeader>
        <DialogTitle>{initial ? t("editClause") : t("newClause")}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        <div className="space-y-4">
          <div>
            <Label>{t("clauseTitle")}</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("clauseTitlePlaceholder")} />
          </div>

          <div>
            <Label>{t("clauseBody")}</Label>
            <p className="text-xs text-muted-foreground mb-1">{t("clauseBodyHint")}</p>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={6}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm resize-y focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              placeholder={t("clauseBodyPlaceholder")}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>{t("category")}</Label>
              <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder={t("categoryPlaceholder")} />
            </div>
            <div>
              <Label>{t("riskLevel")}</Label>
              <select
                value={riskLevel}
                onChange={(e) => setRiskLevel(e.target.value as any)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="standard">{t("riskStandard")}</option>
                <option value="fallback">{t("riskFallback")}</option>
                <option value="high_risk">{t("riskHighRisk")}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>{t("governingLaw")}</Label>
              <Input value={governingLaw} onChange={(e) => setGoverningLaw(e.target.value)} placeholder={t("governingLawPlaceholder")} />
            </div>
            <div>
              <Label>{t("status")}</Label>
              {isAdmin ? (
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as "draft" | "approved" | "retired")}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  data-testid="clause-status-select"
                >
                  <option value="draft">{t("statusDraft")}</option>
                  <option value="approved">{t("statusApproved")}</option>
                  <option value="retired">{t("statusRetired")}</option>
                </select>
              ) : (
                <p className="flex min-h-9 flex-wrap items-center gap-x-2 text-sm" data-testid="clause-status-text">
                  <span className="font-medium">{status === "approved" ? t("statusApproved") : status === "retired" ? t("statusRetired") : t("statusDraft")}</span>
                  <span className="text-xs text-muted-foreground">{t("clauseStatusAdminOnly")}</span>
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>{t("clauseOwner")}</Label>
              <select
                value={ownerUserId}
                onChange={(e) => setOwnerUserId(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="">{t("clauseOwnerNone")}</option>
                {orgUsers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </div>
            <div>
              <Label>{t("fallbackOfClauseId")}</Label>
              <select
                value={fallbackOfClauseId}
                onChange={(e) => setFallbackOfClauseId(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="">{t("fallbackNone")}</option>
                {clauseOpts.filter((c) => c.id !== initial?.id).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
              <p className="text-xs text-muted-foreground mt-1">{t("fallbackHint")}</p>
            </div>
          </div>
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          {tc("cancel")}
        </Button>
        <Button onClick={handleSave} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          {tc("save")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

// ─── AI Draft Dialog ──────────────────────────────────────────────────────────

interface AiDraftResult {
  title: string
  body: string
  category: string
  riskLevel: "standard" | "fallback" | "high_risk"
}

interface AiDraftDialogProps {
  open: boolean
  onClose: () => void
  onSaved: () => void
}

function AiDraftDialog({ open, onClose, onSaved }: AiDraftDialogProps) {
  const t  = useTranslations("contractTemplates")
  const tc = useTranslations("common")

  const [instruction, setInstruction] = useState("")
  const [category, setCategory]       = useState("")
  const [generating, setGenerating]   = useState(false)
  const [saving, setSaving]           = useState(false)
  const [draft, setDraft]             = useState<AiDraftResult | null>(null)
  // Editable fields after generation
  const [editTitle, setEditTitle]     = useState("")
  const [editBody, setEditBody]       = useState("")
  const [editCategory, setEditCategory] = useState("")
  const [editRiskLevel, setEditRiskLevel] = useState<"standard" | "fallback" | "high_risk">("standard")
  const [showPreview, setShowPreview] = useState(false)

  useEffect(() => {
    if (open) {
      setInstruction("")
      setCategory("")
      setGenerating(false)
      setSaving(false)
      setDraft(null)
      setEditTitle("")
      setEditBody("")
      setEditCategory("")
      setEditRiskLevel("standard")
      setShowPreview(false)
    }
  }, [open])

  const handleGenerate = async () => {
    if (!instruction.trim()) {
      toast.error(t("aiDraftInstructionRequired"))
      return
    }
    setGenerating(true)
    setDraft(null)
    try {
      const res  = await fetch("/api/v1/contract-clauses/draft", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({
          instruction: instruction.trim(),
          category:    category.trim() || undefined,
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.data) {
        toast.error(t(aiDraftRefusalKey(res.status)))
        return
      }
      const result: AiDraftResult = json.data
      setDraft(result)
      setEditTitle(result.title)
      setEditBody(result.body)
      setEditCategory(result.category)
      setEditRiskLevel(result.riskLevel)
      setShowPreview(true)
    } catch {
      toast.error(t("aiDraftError"))
    } finally {
      setGenerating(false)
    }
  }

  const handleSave = async () => {
    if (!editTitle.trim()) { toast.error(t("clauseTitleRequired")); return }
    if (!editBody.trim())  { toast.error(t("clauseBodyRequired"));  return }
    setSaving(true)
    try {
      const res  = await fetch("/api/v1/contract-clauses", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({
          title:    editTitle.trim(),
          body:     editBody.trim(),
          category: editCategory.trim() || undefined,
          riskLevel: editRiskLevel,
          status:   "draft",
        }),
      })
      if (!res.ok) {
        toast.error(t(clauseRefusalKey(res.status)))
        return
      }
      toast.success(t("aiDraftSaved"))
      onSaved()
      onClose()
    } catch {
      toast.error(t("clauseSaveError"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} widthClassName="max-w-[50rem]">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          {t("aiDraftTitle")}
        </DialogTitle>
        <p className="text-sm text-muted-foreground mt-1">{t("aiDraftSubtitle")}</p>
      </DialogHeader>
      <DialogContent>
        <div className="space-y-4">
          {/* Instruction */}
          <div>
            <Label className="text-sm font-medium">{t("aiDraftInstruction")}</Label>
            <p className="text-xs text-muted-foreground mb-1">{t("aiDraftInstructionHint")}</p>
            <textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder={t("aiDraftInstructionPlaceholder")}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm resize-y focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              disabled={generating}
            />
            <p className="text-xs text-muted-foreground mt-0.5 text-right">{instruction.length}/2000</p>
          </div>

          {/* Category hint */}
          <div>
            <Label className="text-sm font-medium">{t("category")}</Label>
            <Input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder={t("categoryPlaceholder")}
              disabled={generating}
            />
          </div>

          {/* Generate button */}
          <Button
            onClick={handleGenerate}
            disabled={generating || !instruction.trim()}
            className="w-full"
            variant={draft ? "outline" : "default"}
          >
            {generating
              ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />{t("aiDraftGenerating")}</>
              : <><Sparkles className="h-4 w-4 mr-2" />{draft ? t("aiDraftRegenerate") : t("aiDraftGenerate")}</>
            }
          </Button>

          {/* Generated draft — editable review panel */}
          {draft && (
            <div className="rounded-lg border bg-muted/20 p-4 space-y-3">
              <button
                type="button"
                className="flex items-center justify-between w-full text-sm font-medium"
                onClick={() => setShowPreview((p) => !p)}
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  {t("aiDraftResult")}
                </span>
                {showPreview
                  ? <ChevronUp className="h-4 w-4 text-muted-foreground" />
                  : <ChevronDown className="h-4 w-4 text-muted-foreground" />
                }
              </button>

              {showPreview && (
                <div className="space-y-3 pt-1">
                  <div>
                    <Label className="text-xs">{t("clauseTitle")}</Label>
                    <Input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      disabled={saving}
                      className="mt-0.5"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">{t("clauseBody")}</Label>
                    <textarea
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      rows={8}
                      disabled={saving}
                      className="mt-0.5 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm resize-y focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs">{t("category")}</Label>
                      <Input
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        disabled={saving}
                        className="mt-0.5"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">{t("riskLevel")}</Label>
                      <select
                        value={editRiskLevel}
                        onChange={(e) => setEditRiskLevel(e.target.value as any)}
                        disabled={saving}
                        className="mt-0.5 flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      >
                        <option value="standard">{t("riskStandard")}</option>
                        <option value="fallback">{t("riskFallback")}</option>
                        <option value="high_risk">{t("riskHighRisk")}</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={generating || saving}>
          {tc("cancel")}
        </Button>
        {draft && (
          <Button onClick={handleSave} disabled={saving || generating}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {t("aiDraftSaveAsDraft")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  )
}

// ─── Main page ───────────────────────────────────────────────────────────────

export default function ContractTemplatesPage() {
  const t = useTranslations("contractTemplates")
  const tc = useTranslations("common")
  useAutoTour("contractTemplates")
  // What this person may do with the clause library — the server's own rules (audit 2026-12-05): a clause is
  // written with the right to write contracts, deleted with the right to delete, approved and retired by an
  // administrator. A button the server would refuse is not drawn.
  const { data: session } = useSession()
  const role = session?.user?.role as string | undefined
  const isAdmin = role === "admin" || role === "superadmin"
  const canWrite = Boolean(role && checkPermission(role as Role, "contracts", "write"))
  const canDelete = Boolean(role && checkPermission(role as Role, "contracts", "delete"))

  // Templates state
  // The list itself — ready-made and the organization's own, one list — is src/components/contracts/template-library-list.tsx.
  const [templatesTotal, setTemplatesTotal] = useState(0)
  const [templateSearch, setTemplateSearch] = useState("")
  // A template is written on its own page (src/components/contracts/template-page.tsx).
  const router = useRouter()

  // Clauses state
  const [clauses, setClauses] = useState<ContractClause[]>([])
  const [clausesTotal, setClausesTotal] = useState(0)
  const [clausesLoading, setClausesLoading] = useState(true)
  const [clauseSearch, setClauseSearch] = useState("")
  const [clauseStatusFilter, setClauseStatusFilter] = useState("")
  const [clauseRiskFilter, setClauseRiskFilter] = useState("")
  const [clauseCategoryFilter, setClauseCategoryFilter] = useState("")
  // Category options accumulate across fetches (a filtered fetch must not
  // shrink the dropdown back to the filtered subset's categories).
  const [clauseCats, setClauseCats] = useState<string[]>([])
  const [clauseEditorOpen, setClauseEditorOpen] = useState(false)
  const [editClause, setEditClause] = useState<ContractClause | undefined>()
  const [deleteClauseId, setDeleteClauseId] = useState<string | null>(null)
  const [deleteClauseName, setDeleteClauseName] = useState("")
  // AI drafting co-pilot state
  const [aiDraftOpen, setAiDraftOpen] = useState(false)

  // ── Fetch clauses ────────────────────────────────────────────────────
  const fetchClauses = useCallback(async () => {
    setClausesLoading(true)
    try {
      const params = new URLSearchParams()
      if (clauseSearch) params.set("search", clauseSearch)
      if (clauseStatusFilter) params.set("status", clauseStatusFilter)
      if (clauseRiskFilter) params.set("riskLevel", clauseRiskFilter)
      if (clauseCategoryFilter) params.set("category", clauseCategoryFilter)
      const res = await fetch(`/api/v1/contract-clauses?${params}`)
      const json = await res.json()
      if (json.success) {
        setClauses(json.data.clauses)
        setClausesTotal(json.data.total)
        const cats = (json.data.clauses as ContractClause[]).map((c) => c.category).filter((c): c is string => !!c)
        setClauseCats((prev) => [...new Set([...prev, ...cats])].sort())
      }
    } catch {
      toast.error(tc("errorFetchFailed"))
    } finally {
      setClausesLoading(false)
    }
  }, [clauseSearch, clauseStatusFilter, clauseRiskFilter, clauseCategoryFilter, tc])

  useEffect(() => { fetchClauses() }, [fetchClauses])

  // ── Delete clause ────────────────────────────────────────────────────
  const handleDeleteClause = async () => {
    if (!deleteClauseId) return
    try {
      const res = await fetch(`/api/v1/contract-clauses/${deleteClauseId}`, { method: "DELETE" })
      if (!res.ok) throw new Error()
      toast.success(t("clauseDeleted"))
      setDeleteClauseId(null)
      fetchClauses()
    } catch {
      toast.error(tc("errorOccurred"))
    }
  }

  // ── Clause governance: one-click approve / retire ────────────────────
  // Status change is admin-gated SERVER-SIDE (the PUT route 403s non-admins), so the buttons are drawn for an
  // administrator only; we refetch in `finally` (every outcome — see below) so the badge/filters re-sync and a
  // stale 409 row can't loop.
  const [clauseStatusBusy, setClauseStatusBusy] = useState<string | null>(null)
  const handleClauseStatus = async (clauseId: string, status: "approved" | "retired") => {
    setClauseStatusBusy(clauseId)
    try {
      const res = await fetch(`/api/v1/contract-clauses/${clauseId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) {
        // 403 (admin gate) / 409 (version conflict) / 404 — said in our words.
        toast.error(t(res.status === 403 ? "clauseStatusAdminOnly" : res.status === 409 ? "clauseSaveConflict" : "actionFailed"))
        return
      }
      toast.success(status === "approved" ? t("clauseApproved") : t("clauseRetired"))
    } catch {
      toast.error(tc("errorOccurred"))
    } finally {
      setClauseStatusBusy(null)
      // Re-sync on EVERY outcome (success AND 409/403/error) so a stale row
      // can't be re-clicked into a 409 loop — the version + badge refresh.
      fetchClauses()
    }
  }

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      {/* On a phone the title, the tour link and «Помощь» do not fit one row: they wrap instead of running off the edge. */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2" data-tour-id="ct-header">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight flex flex-wrap items-center gap-2">
            <FileText className="h-6 w-6 text-primary" />
            {t("pageTitle")}
            <TourReplayButton tourId="contractTemplates" />
          </h1>
          <p className="text-muted-foreground text-sm mt-1">{t("pageSubtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <HelpButton slug="contract-templates" variant="label" />
        </div>
      </div>

      <DidYouKnow page="contract-templates" className="mb-4" />

      <Tabs defaultValue="templates">
        <TabsList data-tour-id="ct-tabs">
          <TabsTrigger value="templates">
            <FileText className="h-4 w-4 mr-1.5" />
            {t("tabTemplates")}
            {templatesTotal > 0 && (
              <span className="ml-1.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                {templatesTotal}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="clauses">
            <Library className="h-4 w-4 mr-1.5" />
            {t("tabClauses")}
            {clausesTotal > 0 && (
              <span className="ml-1.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                {clausesTotal}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        {/* ── Templates tab ─────────────────────────────────────────── */}
        <TabsContent value="templates" className="mt-4">
          <div className="flex flex-wrap gap-3 mb-4">
            <Input
              placeholder={t("searchTemplates")}
              value={templateSearch}
              onChange={(e) => setTemplateSearch(e.target.value)}
              className="max-w-xs"
            />
            {/* a template is written by those who write contracts */}
            {canWrite && (
              <>
                <Button
                  data-tour-id="ct-new-template"
                  onClick={() => router.push("/contracts/templates/new")}
                >
                  <Plus className="h-4 w-4 mr-1.5" />
                  {t("newTemplate")}
                </Button>
                {/* The company's own Word contract becomes a template (template-page.tsx, «Загрузить из Word»). */}
                <Button variant="outline" data-testid="ct-template-from-word" onClick={() => router.push("/contracts/templates/new?from=word")}>
                  <FileUp className="h-4 w-4 mr-1.5" />
                  {t("uploadFromWord")}
                </Button>
              </>
            )}
          </div>

          <TemplateLibraryList search={templateSearch} onCount={setTemplatesTotal} />
        </TabsContent>

        {/* ── Clauses tab ───────────────────────────────────────────── */}
        <TabsContent value="clauses" className="mt-4" data-tour-id="ct-clause-library">
          <div className="flex flex-wrap gap-3 mb-4">
            <Input
              placeholder={t("searchClauses")}
              value={clauseSearch}
              onChange={(e) => setClauseSearch(e.target.value)}
              className="max-w-xs"
            />
            <select
              value={clauseStatusFilter}
              onChange={(e) => setClauseStatusFilter(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
            >
              <option value="">{t("allStatuses")}</option>
              <option value="draft">{t("statusDraft")}</option>
              <option value="approved">{t("statusApproved")}</option>
              <option value="retired">{t("statusRetired")}</option>
            </select>
            <select
              value={clauseRiskFilter}
              onChange={(e) => setClauseRiskFilter(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
            >
              <option value="">{t("allRisks")}</option>
              <option value="standard">{t("riskStandard")}</option>
              <option value="fallback">{t("riskFallback")}</option>
              <option value="high_risk">{t("riskHighRisk")}</option>
            </select>
            {clauseCats.length > 0 && (
              <select
                value={clauseCategoryFilter}
                onChange={(e) => setClauseCategoryFilter(e.target.value)}
                className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
              >
                <option value="">{t("allCategories")}</option>
                {clauseCats.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
            {canWrite && (
              <>
                <Button
                  onClick={() => {
                    setEditClause(undefined)
                    setClauseEditorOpen(true)
                  }}
                  data-testid="clause-new"
                >
                  <Plus className="h-4 w-4 mr-1.5" />
                  {t("newClause")}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setAiDraftOpen(true)}
                  data-tour-id="ct-ai-draft"
                >
                  <Sparkles className="h-4 w-4 mr-1.5 text-primary" />
                  {t("aiDraftButton")}
                </Button>
              </>
            )}
          </div>

          {clausesLoading ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin mr-2" />
              {tc("loading")}
            </div>
          ) : clauses.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
              <Library className="h-10 w-10 opacity-30" />
              <p className="text-sm">{t("noClauses")}</p>
              {canWrite && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { setEditClause(undefined); setClauseEditorOpen(true) }}
                >
                  <Plus className="h-3 w-3 mr-1" />
                  {t("createFirstClause")}
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {clauses.map((clause) => (
                <div
                  key={clause.id}
                  className="flex items-center justify-between rounded-lg border bg-card px-4 py-3 hover:bg-muted/30 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="min-w-0">
                      <p className="font-medium text-sm truncate">{clause.title}</p>
                      {clause.category && (
                        <p className="text-xs text-muted-foreground">{clause.category}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-4">
                    <Badge className={`text-xs ${riskColors[clause.riskLevel] ?? ""}`}>
                      {clause.riskLevel === "high_risk" ? t("riskHighRisk") : clause.riskLevel === "fallback" ? t("riskFallback") : t("riskStandard")}
                    </Badge>
                    <Badge className={`text-xs ${statusColors[clause.status] ?? ""}`}>
                      {clause.status === "approved" ? t("statusApproved") : clause.status === "retired" ? t("statusRetired") : t("statusDraft")}
                    </Badge>
                    <Badge variant="outline" className="text-xs">v{clause.version}</Badge>
                    {/* Governance: one-click approve (draft/retired) or retire (approved) — the administrator's */}
                    {!isAdmin ? null : clause.status !== "approved" ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-green-600 hover:text-green-700"
                        title={t("approveClause")}
                        aria-label={t("approveClause")}
                        disabled={clauseStatusBusy === clause.id}
                        onClick={() => handleClauseStatus(clause.id, "approved")}
                        data-testid={`clause-approve-${clause.id}`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-foreground"
                        title={t("retireClause")}
                        aria-label={t("retireClause")}
                        disabled={clauseStatusBusy === clause.id}
                        onClick={() => handleClauseStatus(clause.id, "retired")}
                        data-testid={`clause-retire-${clause.id}`}
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {canWrite && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={tc("edit")}
                        onClick={() => { setEditClause(clause); setClauseEditorOpen(true) }}
                        data-testid={`clause-edit-${clause.id}`}
                      >
                        <Pencil className="h-3 w-3" />
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive hover:text-destructive"
                        aria-label={tc("delete")}
                        onClick={() => { setDeleteClauseId(clause.id); setDeleteClauseName(clause.title) }}
                        data-testid={`clause-delete-${clause.id}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Editors */}
      <ClauseEditor
        open={clauseEditorOpen}
        onClose={() => setClauseEditorOpen(false)}
        initial={editClause}
        onSaved={fetchClauses}
        isAdmin={isAdmin}
      />
      {/* AI Drafting Co-Pilot */}
      <AiDraftDialog
        open={aiDraftOpen}
        onClose={() => setAiDraftOpen(false)}
        onSaved={fetchClauses}
      />

      {/* Delete confirmations */}
      <DeleteConfirmDialog
        open={!!deleteClauseId}
        onOpenChange={(o) => !o && setDeleteClauseId(null)}
        title={t("deleteClause")}
        description={t("deleteClauseConfirm", { name: deleteClauseName })}
        onConfirm={handleDeleteClause}
      />
    </div>
  )
}
