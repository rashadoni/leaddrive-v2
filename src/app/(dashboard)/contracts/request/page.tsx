"use client"

import { useEffect, useState, useCallback } from "react"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { formatDateTime } from "@/lib/format-date"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { ArrowLeft, FileInput, Loader2, CheckCircle, Inbox } from "lucide-react"
import Link from "next/link"
import { PageDescription } from "@/components/page-description"
import { HelpButton } from "@/components/help/help-button"
import { ModuleRequests } from "@/components/contracts/module-requests"
import { contractTypeLabel } from "@/lib/clm/contract-type-label"

// ─── Types ────────────────────────────────────────────────────────────────────

type QuestionType = "text" | "textarea" | "number" | "date" | "select"

type Question = {
  id: string
  label: string
  type: QuestionType
  required: boolean
  options?: string[]
}

type IntakeForm = {
  id: string
  name: string
  description: string | null
  contractType: string | null
  questions: Question[]
  mapping: Record<string, string>
  defaultStages: unknown[]
  isActive: boolean
}

type SubmitResult = {
  submissionId: string
  contractId: string
  contractStatus: string
  autoRouted: boolean
  stagesCreated: number
}

type Submission = {
  id: string
  status: string
  submittedAt: string
  form: { id: string; name: string; contractType: string | null }
  contract: {
    id: string
    contractNumber: string | null
    title: string | null
    status: string
  } | null
  submittedBy?: string | null
  /** who sent it, by name — the id is not for the screen */
  submittedByName?: string | null
}

// ─── Submissions Queue (admin/manager) ────────────────────────────────────────

const STATUS_VARIANTS: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  pending:   "default",
  processing: "secondary",
  completed: "outline",
  rejected:  "destructive",
  // what the server writes when the request made its draft contract
  contract_created: "outline",
}

function SubmissionsQueue() {
  const t = useTranslations("contractRequest")
  const tc = useTranslations("contracts")
  const locale = useLocale()
  const [submissions, setSubmissions] = useState<Submission[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/v1/contract-intake-submissions?limit=50")
      if (!res.ok) {
        // in our words — the server's English sentence is not for the screen
        setError(t("queueLoadError"))
        return
      }
      const json = await res.json()
      setSubmissions(json.data?.submissions ?? [])
    } catch {
      setError(t("queueLoadError"))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => { load() }, [load])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-40">
        <Loader2 className="animate-spin text-muted-foreground h-6 w-6" />
      </div>
    )
  }

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-destructive/10 text-destructive px-4 py-3 text-sm" data-testid="request-queue-error">
        <span className="min-w-0 flex-1">{error}</span>
        <Button variant="outline" size="sm" onClick={() => void load()} data-testid="request-queue-retry">{tc("retry")}</Button>
      </div>
    )
  }

  if (submissions.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground text-sm">
          {t("noSubmissions")}
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-2">
      {submissions.map((s) => (
        <Card key={s.id}>
          <CardContent className="py-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm truncate">
                {s.form.name}
                {s.form.contractType && (
                  <span className="text-muted-foreground ml-1">({contractTypeLabel(tc, s.form.contractType)})</span>
                )}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {formatDateTime(s.submittedAt, locale)}
                {s.submittedByName && <span className="ml-2" data-testid={`request-sender-${s.id}`}>· {s.submittedByName}</span>}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {/* the status in words; a status this screen does not know is not printed as a code */}
              {STATUS_VARIANTS[s.status] && (
                <Badge variant={STATUS_VARIANTS[s.status]} data-testid={`request-status-${s.id}`}>
                  {t(`status_${s.status}`)}
                </Badge>
              )}
              {s.contract && (
                <Button variant="outline" size="sm" asChild>
                  <Link href={`/contracts/${s.contract.id}`}>
                    {s.contract.contractNumber ?? t("viewDraft")}
                  </Link>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ContractRequestPage() {
  const t = useTranslations("contractRequest")
  const tc = useTranslations("contracts")
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role ?? ""
  const isQueueViewer = role === "superadmin" || role === "admin" || role === "manager"
  const isAdmin = role === "superadmin" || role === "admin"

  const [activeTab, setActiveTab] = useState<"form" | "queue">("form")

  const [forms, setForms] = useState<IntakeForm[]>([])
  const [loadingForms, setLoadingForms] = useState(true)
  /** The forms could not be read: that is not «no forms» (audit 2026-12-05). */
  const [formsFailed, setFormsFailed] = useState(false)
  const [selectedFormId, setSelectedFormId] = useState<string>("")
  const [selectedForm, setSelectedForm] = useState<IntakeForm | null>(null)
  const [responses, setResponses] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SubmitResult | null>(null)

  const loadForms = useCallback(async () => {
    setLoadingForms(true)
    setFormsFailed(false)
    try {
      const res = await fetch("/api/v1/contract-intake-forms?isActive=true")
      if (!res.ok) throw new Error("load")
      const json = await res.json()
      if (!Array.isArray(json?.data)) throw new Error("load")
      setForms(json.data)
    } catch {
      setFormsFailed(true)
    } finally {
      setLoadingForms(false)
    }
  }, [])

  useEffect(() => { loadForms() }, [loadForms])

  useEffect(() => {
    const form = forms.find((f) => f.id === selectedFormId) ?? null
    setSelectedForm(form)
    setResponses({})
    setError(null)
  }, [selectedFormId, forms])

  function setResponse(questionId: string, value: string) {
    setResponses((r) => ({ ...r, [questionId]: value }))
  }

  async function handleSubmit() {
    if (!selectedForm) return
    setError(null)
    // A required answer left empty is said here, by the question's own name — the server would say it in English.
    const missing = selectedForm.questions.find((q) => q.required && !(responses[q.id] ?? "").trim())
    if (missing) {
      setError(t("requiredMissing", { label: missing.label }))
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch(`/api/v1/contract-intake-forms/${selectedForm.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ responses }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.data) {
        setError(t("submitError"))
        return
      }
      setResult(json.data)
    } catch {
      setError(t("submitError"))
    } finally {
      setSubmitting(false)
    }
  }

  // ─── Success state ────────────────────────────────────────────────────────

  if (result) {
    return (
      <div className="max-w-xl mx-auto space-y-6">
        <Card>
          <CardContent className="pt-10 pb-10 flex flex-col items-center gap-4 text-center">
            <CheckCircle className="h-14 w-14 text-green-500" />
            <h2 className="text-xl font-semibold">{t("successTitle")}</h2>
            <p className="text-muted-foreground text-sm">{t("successDescription")}</p>
            {result.autoRouted && (
              <p className="text-sm text-muted-foreground">
                {t("autoRouted", { stages: result.stagesCreated })}
              </p>
            )}
            <div className="flex gap-2 mt-2">
              <Button variant="outline" asChild>
                <Link href="/contracts">{t("viewContracts")}</Link>
              </Button>
              <Button asChild>
                <Link href={`/contracts/${result.contractId}`}>{t("viewDraft")}</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  // ─── Page header ──────────────────────────────────────────────────────────

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/contracts" aria-label={tc("backToContracts")}><ArrowLeft className="h-4 w-4" /></Link>
        </Button>
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FileInput className="h-5 w-5" />
            {t("title")}
            <HelpButton slug="contracts-request" variant="label" />
          </h1>
          <PageDescription text={t("description")} />
        </div>
      </div>

      {/* What other modules asked a contract for (src/lib/clm/contract-requests.ts); below — what people ask by a form. */}
      <ModuleRequests />

      {/* Tab strip — only shown when the user can also see the queue */}
      {isQueueViewer && (
        <div data-crm-tabs="" className="flex gap-1 border-b border-border">
          <button data-crm-tab="" data-state={activeTab === "form" ? "active" : "inactive"}
            onClick={() => setActiveTab("form")}
            className={
              "px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors " +
              (activeTab === "form"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground")
            }
          >
            <span className="flex items-center gap-1.5">
              <FileInput className="h-3.5 w-3.5" />
              {t("tabSubmitRequest")}
            </span>
          </button>
          <button data-crm-tab="" data-state={activeTab === "queue" ? "active" : "inactive"}
            onClick={() => setActiveTab("queue")}
            className={
              "px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors " +
              (activeTab === "queue"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground")
            }
          >
            <span className="flex items-center gap-1.5">
              <Inbox className="h-3.5 w-3.5" />
              {t("tabSubmissionsQueue")}
            </span>
          </button>
        </div>
      )}

      {/* ── Queue tab ────────────────────────────────────────────────────── */}
      {activeTab === "queue" && isQueueViewer && (
        <SubmissionsQueue />
      )}

      {/* ── Submit Request tab (or full page for non-queue-viewers) ─────── */}
      {activeTab === "form" && (
        <>
          {error && (
            <div role="alert" className="rounded-md bg-destructive/10 text-destructive px-4 py-3 text-sm" data-testid="request-error">
              {error}
            </div>
          )}

          {loadingForms ? (
            <div className="flex items-center justify-center h-40">
              <Loader2 className="animate-spin text-muted-foreground h-6 w-6" />
            </div>
          ) : formsFailed ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-destructive/10 text-destructive px-4 py-3 text-sm" data-testid="request-forms-error">
              <span className="min-w-0 flex-1">{t("loadError")}</span>
              <Button variant="outline" size="sm" onClick={() => void loadForms()} data-testid="request-forms-retry">{tc("retry")}</Button>
            </div>
          ) : forms.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground text-sm">
                {/* The administrator was told to ask the administrator (audit 2026-12-03): show them where forms are made. */}
                {isAdmin ? (
                  <div className="space-y-3">
                    <p>{t("noActiveFormsAdmin")}</p>
                    <Button asChild size="sm">
                      <Link href="/settings/intake-forms">{t("createForm")}</Link>
                    </Button>
                  </div>
                ) : (
                  t("noActiveForms")
                )}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="pt-6 space-y-6">
                {/* Form picker */}
                <div className="space-y-1.5">
                  <Label>{t("selectFormType")}</Label>
                  <select
                    value={selectedFormId}
                    onChange={(e) => setSelectedFormId(e.target.value)}
                    className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm"
                  >
                    <option value="">{t("selectFormPlaceholder")}</option>
                    {forms.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}{f.contractType ? ` (${contractTypeLabel(tc, f.contractType)})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedForm && (
                  <>
                    {selectedForm.description && (
                      <p className="text-sm text-muted-foreground -mt-2">{selectedForm.description}</p>
                    )}

                    {/* Dynamic questions */}
                    <div className="space-y-4">
                      {selectedForm.questions.map((q) => (
                        <div key={q.id} className="space-y-1.5">
                          <Label>
                            {q.label}
                            {q.required && <span className="text-destructive ml-1">*</span>}
                          </Label>
                          {q.type === "textarea" ? (
                            <Textarea
                              value={responses[q.id] ?? ""}
                              onChange={(e) => setResponse(q.id, e.target.value)}
                              rows={3}
                            />
                          ) : q.type === "select" ? (
                            <select
                              value={responses[q.id] ?? ""}
                              onChange={(e) => setResponse(q.id, e.target.value)}
                              className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm"
                            >
                              <option value="">{t("selectOption")}</option>
                              {(q.options ?? []).map((opt) => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                            </select>
                          ) : (
                            <Input
                              type={q.type === "number" ? "number" : q.type === "date" ? "date" : "text"}
                              value={responses[q.id] ?? ""}
                              onChange={(e) => setResponse(q.id, e.target.value)}
                            />
                          )}
                        </div>
                      ))}
                    </div>

                    <Button
                      className="w-full"
                      onClick={handleSubmit}
                      disabled={submitting}
                    >
                      {submitting && <Loader2 className="animate-spin h-4 w-4 mr-2" />}
                      {t("submit")}
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
