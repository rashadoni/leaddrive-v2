"use client"

import { useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ColorStatCard } from "@/components/color-stat-card"
import { JourneyForm } from "@/components/journey-form"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import {
  Plus, Workflow, Users, CheckCircle, Target, Play, Pause, Pencil, Trash2, Eye,
  X, Mail, Clock, GitBranch, MessageSquare, Bell, FileText, UserPlus, Send,
  Loader2, Smartphone, Heart, Settings, Sparkles,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { PageDescription } from "@/components/page-description"
import { DidYouKnow } from "@/components/did-you-know"
import dynamic from "next/dynamic"
import { readStepProblem, TASK_ASSIGNEE_OWNER } from "@/lib/journeys/journey-steps"

const JourneyFlowEditor = dynamic(() => import("@/components/journey-flow-editor").then(m => ({ default: m.JourneyFlowEditor })), { ssr: false })

interface JourneyStep {
  id: string
  stepOrder: number
  stepType: string
  config: any
  statsEntered: number
  statsCompleted: number
  statsSkipped?: number
  statsFailed?: number
  yesNextStepId?: string | null
  noNextStepId?: string | null
  splitPaths?: unknown
}

type EditableJourneyStep = Pick<JourneyStep, "stepType" | "config"> &
  Partial<Pick<JourneyStep, "id" | "statsEntered" | "statsCompleted" | "statsSkipped" | "statsFailed" | "yesNextStepId" | "noNextStepId" | "splitPaths">>

/** Triggers that start the journey by themselves (src/lib/journeys/auto-enroll.ts). */
const AUTO_TRIGGERS = ["lead_created", "contact_created", "deal_stage_change"]

interface Journey {
  id: string
  name: string
  description?: string
  status: string
  triggerType: string
  entryCount: number
  activeCount: number
  completedCount: number
  conversionCount?: number
  goalType?: string
  goalTarget?: number
  goalConditions?: any
  exitOnGoal?: boolean
  maxEnrollmentDays?: number
  activatedAt?: string | null
  triggerConditions?: { stage?: string; stageLabel?: string } | null
  steps?: JourneyStep[]
}

const statusColors: Record<string, string> = {
  draft: "bg-muted text-muted-foreground border-border",
  active: "bg-green-100 text-green-700 border-green-200",
  paused: "bg-yellow-100 text-yellow-700 border-yellow-200",
  completed: "bg-blue-100 text-blue-700 border-blue-200",
}

function getStepInfo(type: string, stepTypesList: { value: string; label: string; icon: any; color: string; borderColor: string }[]) {
  return stepTypesList.find(st => st.value === type) || stepTypesList[0]
}

function getStepSummary(step: { stepType: string; config: any }, t: (key: string, params?: any) => string): string {
  const c = step.config || {}
  switch (step.stepType) {
    case "send_email": return c.subject ? t("summarySubject", { subject: c.subject }) : t("summaryNoSubject")
    case "wait": {
      const summaryKey = c.unit === "minutes" ? "summaryWaitMinutes"
        : c.unit === "hours" ? "summaryWaitHours"
        : c.unit === "weeks" ? "summaryWaitWeeks"
        : "summaryWaitDays"
      return t(summaryKey, { count: c.days || 1 })
    }
    case "condition": {
      const scenario = conditionScenarios.find(s => s.id === c._scenario)
      if (scenario && scenario.id !== "custom") return t(scenario.labelKey)
      if (c.field && c.operator) {
        const fld = t(conditionFields.find(f => f.value === c.field)?.labelKey || c.field)
        const op = t(conditionOperators.find(o => o.value === c.operator)?.labelKey || c.operator)
        return c.operator === "not_empty" ? `${fld} ${op}` : `${fld} ${op} "${c.value}"`
      }
      return t("condition")
    }
    case "create_task": return c.title || t("summaryNewTask")
    case "send_telegram": return c.message ? c.message.slice(0, 40) : t("summaryTelegramMsg")
    case "send_whatsapp": return c.message ? c.message.slice(0, 40) : t("summaryWhatsappMsg")
    case "sms": return c.message ? c.message.slice(0, 40) : t("summarySmsMsg")
    case "update_field": return c.field ? `${c.field} = ${c.value || "..."}` : t("summaryUpdateField")
    default: return ""
  }
}

// Pre-built condition scenarios (intuitive for non-technical users)
const conditionScenarios = [
  { id: "lead_status_new", labelKey: "scenarioLeadNew", descKey: "scenarioLeadNewDesc", icon: "🆕", field: "status", operator: "equals", value: "new" },
  { id: "lead_status_qualified", labelKey: "scenarioLeadQualified", descKey: "scenarioLeadQualifiedDesc", icon: "✅", field: "status", operator: "equals", value: "qualified" },
  { id: "lead_status_lost", labelKey: "scenarioLeadLost", descKey: "scenarioLeadLostDesc", icon: "❌", field: "status", operator: "equals", value: "lost" },
  { id: "has_email", labelKey: "scenarioHasEmail", descKey: "scenarioHasEmailDesc", icon: "📧", field: "email", operator: "not_empty", value: "" },
  { id: "has_phone", labelKey: "scenarioHasPhone", descKey: "scenarioHasPhoneDesc", icon: "📱", field: "phone", operator: "not_empty", value: "" },
  { id: "has_company", labelKey: "scenarioHasCompany", descKey: "scenarioHasCompanyDesc", icon: "🏢", field: "companyName", operator: "not_empty", value: "" },
  { id: "source_website", labelKey: "scenarioSourceWebsite", descKey: "scenarioSourceWebsiteDesc", icon: "🌐", field: "source", operator: "equals", value: "website" },
  { id: "source_referral", labelKey: "scenarioSourceReferral", descKey: "scenarioSourceReferralDesc", icon: "🤝", field: "source", operator: "equals", value: "referral" },
  { id: "custom", labelKey: "scenarioCustom", descKey: "scenarioCustomDesc", icon: "⚙️", field: "", operator: "equals", value: "" },
]
const conditionActions = [
  { value: "continue", labelKey: "actionContinue" },
  { value: "skip_next", labelKey: "actionSkipNext" },
  { value: "skip_2", labelKey: "actionSkip2" },
  { value: "restart", labelKey: "actionRestart" },
  { value: "stop", labelKey: "actionStop" },
]
const conditionFields = [
  { value: "status", labelKey: "fieldStatus" },
  { value: "source", labelKey: "fieldSource" },
  { value: "companyName", labelKey: "fieldCompany" },
  { value: "email", labelKey: "fieldEmail" },
  { value: "phone", labelKey: "fieldPhone" },
  { value: "contactName", labelKey: "fieldName" },
]
const conditionOperators = [
  { value: "equals", labelKey: "opEquals" },
  { value: "not_equals", labelKey: "opNotEquals" },
  { value: "contains", labelKey: "opContains" },
  { value: "not_empty", labelKey: "opNotEmpty" },
]

// Enrollment Management Table component
function EnrollmentTable({ journeyId }: { journeyId: string }) {
  const t = useTranslations("journeys")
  const tc = useTranslations("common")
  const [enrollments, setEnrollments] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/v1/journeys/enroll?journeyId=${journeyId}`)
      const json = await res.json()
      if (json.success) setEnrollments(json.data || [])
    } catch { /* ignore */ }
    finally { setLoading(false); setLoaded(true) }
  }

  useEffect(() => { load() }, [journeyId])

  const handleAction = async (enrollmentId: string, action: "pause" | "resume" | "cancel") => {
    try {
      await fetch(`/api/v1/journeys/enrollments/${enrollmentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      load()
    } catch { /* ignore */ }
  }

  if (!loaded && loading) return <div className="py-4 text-center"><Loader2 className="h-4 w-4 animate-spin mx-auto" /></div>
  if (enrollments.length === 0) return null

  const statusColors: Record<string, string> = {
    active: "bg-green-100 text-green-700",
    paused: "bg-yellow-100 text-yellow-700",
    completed: "bg-muted text-muted-foreground",
    failed: "bg-red-100 text-red-700",
  }
  const statusWords: Record<string, string> = {
    active: t("enrollmentActive"),
    paused: t("enrollmentPaused"),
    completed: t("enrollmentCompleted"),
    failed: t("enrollmentFailed"),
    cancelled: t("enrollmentCancelled"),
  }

  return (
    <div className="mt-4 border-t pt-4">
      <h4 className="text-sm font-semibold mb-3 flex items-center gap-1.5">
        <Users className="h-4 w-4" /> {t("enrollments", { count: enrollments.length })}
      </h4>
      <div className="space-y-2 max-h-48 overflow-y-auto">
        {enrollments.map((e: any) => (
          <div key={e.id} className="flex items-center justify-between p-2 rounded-lg bg-muted/50 text-sm">
            <div className="flex min-w-0 flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <Badge className={`text-[10px] ${statusColors[e.status] || "bg-muted"}`}>{statusWords[e.status] || e.status}</Badge>
                <span className="truncate text-xs">
                  {e.name || (e.leadId ? t("enrollLeadId", { id: e.leadId.slice(0, 8) }) : e.contactId ? t("enrollContactId", { id: e.contactId.slice(0, 8) }) : "—")}
                </span>
              </div>
              {(() => {
                const problem = readStepProblem(e.lastError)
                if (!problem) return null
                return (
                  <span data-testid="enrollment-problem" className="text-[11px] text-red-700 dark:text-red-400">
                    {t("lastNotReached", { reason: t(`problem_${problem.problem}` as any) })}
                    {problem.detail ? ` — ${problem.detail}` : ""}
                  </span>
                )
              })()}
            </div>
            <div className="flex items-center gap-1">
              {e.status === "active" && (
                <Button size="sm" variant="ghost" className="h-6 text-[10px] px-2" onClick={() => handleAction(e.id, "pause")}>
                  <Pause className="h-3 w-3 mr-0.5" /> {t("pause")}
                </Button>
              )}
              {e.status === "paused" && (
                <Button size="sm" variant="ghost" className="h-6 text-[10px] px-2" onClick={() => handleAction(e.id, "resume")}>
                  <Play className="h-3 w-3 mr-0.5" /> {t("resume")}
                </Button>
              )}
              {(e.status === "active" || e.status === "paused") && (
                <Button size="sm" variant="ghost" className="h-6 text-[10px] px-2 text-red-500 hover:text-red-600" onClick={() => handleAction(e.id, "cancel")}>
                  <X className="h-3 w-3 mr-0.5" /> {tc("cancel")}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { PageHeader } from "@/components/page-header"

export default function JourneysPage() {
  const { data: session } = useSession()
  const t = useTranslations("journeys")
  const tc = useTranslations("common")
  const locale = useLocale()
  useAutoTour("journeys")
  const [journeys, setJourneys] = useState<Journey[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editData, setEditData] = useState<Journey | undefined>()
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteName, setDeleteName] = useState("")
  const [stepsJourney, setStepsJourney] = useState<Journey | null>(null)
  const [steps, setSteps] = useState<EditableJourneyStep[]>([])
  const [savingSteps, setSavingSteps] = useState(false)
  const [addStepOpen, setAddStepOpen] = useState(false)
  const [flowView, setFlowView] = useState(false)
  const [newStepType, setNewStepType] = useState("send_email")
  const [newStepConfig, setNewStepConfig] = useState<any>({})
  // The step being changed in place; null — a new step goes to the end.
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [people, setPeople] = useState<{ id: string; name: string | null; email: string }[]>([])
  const [waTemplates, setWaTemplates] = useState<{ name: string; language?: string }[]>([])
  const [enrollError, setEnrollError] = useState("")
  const [enrollOpen, setEnrollOpen] = useState<Journey | null>(null)
  const [enrollLeadId, setEnrollLeadId] = useState("")
  const [enrolling, setEnrolling] = useState(false)
  const [leads, setLeads] = useState<{ id: string; contactName: string; email?: string; companyName?: string; status: string }[]>([])
  const [leadsLoading, setLeadsLoading] = useState(false)
  const [leadSearch, setLeadSearch] = useState("")
  const [selectedLead, setSelectedLead] = useState<{ id: string; contactName: string; email?: string; companyName?: string } | null>(null)
  const [exitReasonCounts, setExitReasonCounts] = useState<Record<string, number>>({})
  const [enrollmentStatusCounts, setEnrollmentStatusCounts] = useState<Record<string, number>>({ active: 0, paused: 0, completed: 0 })
  const orgId = session?.user?.organizationId

  const statusLabels: Record<string, string> = {
    draft: t("statusDraft"),
    active: t("statusActive"),
    paused: t("statusPaused"),
    completed: t("statusCompleted"),
  }
  const triggerLabels: Record<string, string> = {
    lead_created: t("triggerLeadCreated"),
    contact_created: t("triggerContactCreated"),
    deal_stage_change: t("triggerDealStageChange"),
    manual: t("triggerManual"),
  }
  const stepTypes = [
    { value: "send_email", label: t("stepEmail"), icon: Mail, color: "bg-blue-500", borderColor: "border-blue-200 bg-blue-50/50 dark:bg-blue-900/10" },
    { value: "sms", label: t("stepSms"), icon: Smartphone, color: "bg-muted-foreground", borderColor: "border-border bg-muted/50" },
    { value: "wait", label: t("stepWait"), icon: Clock, color: "bg-yellow-500", borderColor: "border-yellow-200 bg-yellow-50/50 dark:bg-yellow-900/10" },
    { value: "condition", label: t("chainStepCondition"), icon: GitBranch, color: "bg-pink-500", borderColor: "border-pink-200 bg-pink-50/50 dark:bg-pink-900/10" },
    { value: "create_task", label: t("stepTask"), icon: FileText, color: "bg-teal-500", borderColor: "border-teal-200 bg-teal-50/50 dark:bg-teal-900/10" },
    { value: "send_telegram", label: t("stepTelegram"), icon: Send, color: "bg-sky-500", borderColor: "border-sky-200 bg-sky-50/50 dark:bg-sky-900/10" },
    { value: "send_whatsapp", label: t("stepWhatsapp"), icon: Heart, color: "bg-green-500", borderColor: "border-green-200 bg-green-50/50 dark:bg-green-900/10" },
    { value: "update_field", label: t("stepUpdateField"), icon: Settings, color: "bg-purple-500", borderColor: "border-purple-200 bg-purple-50/50 dark:bg-purple-900/10" },
  ]

  const fetchJourneys = async () => {
    try {
      const res = await fetch("/api/v1/journeys?limit=500", {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success) setJourneys(json.data.journeys)
      // Fetch enrollment exit reason counts
      fetch("/api/v1/journeys/enroll").then(r => r.json()).then(json => {
        if (json.success) {
          const counts: Record<string, number> = {}
          const sCounts: Record<string, number> = { active: 0, paused: 0, completed: 0 }
          for (const e of (json.data || [])) {
            if (e.exitReason) counts[e.exitReason] = (counts[e.exitReason] || 0) + 1
            if (e.status) sCounts[e.status] = (sCounts[e.status] || 0) + 1
          }
          setExitReasonCounts(counts)
          setEnrollmentStatusCounts(sCounts)
        }
      }).catch(() => {})
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }

  useEffect(() => { fetchJourneys() }, [session?.user?.id, session?.user?.organizationId])

  const handleDelete = async () => {
    if (!deleteId) return
    await fetch(`/api/v1/journeys/${deleteId}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    fetchJourneys()
  }

  const toggleStatus = async (journey: Journey, status?: "active" | "paused") => {
    const newStatus = status ?? (journey.status === "active" ? "paused" : "active")
    await fetch(`/api/v1/journeys/${journey.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
      },
      body: JSON.stringify({ name: journey.name, status: newStatus }),
    })
    fetchJourneys()
  }

  function openSteps(journey: Journey) {
    setStepsJourney(journey)
    // Each step keeps its id and links: saved back, it keeps its participants and counts.
    const existingSteps = [...(journey.steps || [])]
      .sort((a, b) => a.stepOrder - b.stepOrder)
      .map(s => ({
        id: s.id,
        stepType: s.stepType,
        config: s.config || {},
        statsEntered: s.statsEntered,
        statsCompleted: s.statsCompleted,
        statsSkipped: s.statsSkipped,
        statsFailed: s.statsFailed,
        yesNextStepId: s.yesNextStepId,
        noNextStepId: s.noNextStepId,
        splitPaths: s.splitPaths,
      }))
    setSteps(existingSteps)
  }

  // Who a task step can be given to, and the WhatsApp templates a step can fall back to.
  useEffect(() => {
    if (!addStepOpen) return
    if (newStepType === "create_task" && people.length === 0) {
      fetch("/api/v1/users/assignable?module=marketing").then(r => r.json()).then(json => {
        if (json.success) setPeople(json.data || [])
      }).catch(() => {})
    }
    if (newStepType === "send_whatsapp" && waTemplates.length === 0) {
      fetch("/api/v1/whatsapp/templates?status=APPROVED").then(r => r.json()).then(json => {
        if (json.success) setWaTemplates(json.data?.templates || json.data || [])
      }).catch(() => {})
    }
  }, [addStepOpen, newStepType])

  function openAddStep() {
    setEditingIndex(null)
    setNewStepType("send_email")
    setNewStepConfig({})
    setAddStepOpen(true)
  }

  function openEditStep(index: number) {
    const step = steps[index]
    setEditingIndex(index)
    setNewStepType(step.stepType)
    setNewStepConfig({ ...step.config })
    setAddStepOpen(true)
  }

  function confirmAddStep() {
    if (editingIndex !== null) {
      // Changed in place: same position, same id — its type may change, its counts stay with it.
      setSteps(prev => prev.map((step, index) => index === editingIndex
        ? { ...step, stepType: newStepType, config: { ...newStepConfig } }
        : step))
    } else {
      setSteps(prev => [...prev, { stepType: newStepType, config: { ...newStepConfig } }])
    }
    setEditingIndex(null)
    setAddStepOpen(false)
  }

  function removeStep(index: number) {
    setSteps(prev => prev.filter((_, i) => i !== index))
  }

  async function saveSteps() {
    if (!stepsJourney) return
    setSavingSteps(true)
    try {
      await fetch(`/api/v1/journeys/${stepsJourney.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({
          name: stepsJourney.name,
          steps: steps.map((s, i) => ({
            ...(s.id ? { id: s.id } : {}),
            stepType: s.stepType,
            stepOrder: i + 1,
            config: s.config,
            yesNextStepId: s.yesNextStepId ?? null,
            noNextStepId: s.noNextStepId ?? null,
            splitPaths: s.splitPaths ?? null,
          })),
        }),
      })
      setStepsJourney(null)
      fetchJourneys()
    } catch (err) { console.error(err) } finally { setSavingSteps(false) }
  }

  const fetchLeads = async () => {
    setLeadsLoading(true)
    try {
      const res = await fetch("/api/v1/leads?limit=500", {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success) setLeads(json.data.leads || [])
    } catch (err) { console.error(err) } finally { setLeadsLoading(false) }
  }

  // Load leads when enroll dialog opens
  useEffect(() => {
    if (enrollOpen && leads.length === 0) fetchLeads()
  }, [enrollOpen])

  const filteredLeads = leads.filter(l => {
    if (!leadSearch.trim()) return true
    const q = leadSearch.toLowerCase()
    return (
      l.contactName?.toLowerCase().includes(q) ||
      l.email?.toLowerCase().includes(q) ||
      l.companyName?.toLowerCase().includes(q)
    )
  })

  async function handleEnroll() {
    if (!enrollOpen || !selectedLead) return
    setEnrolling(true)
    setEnrollError("")
    try {
      const res = await fetch("/api/v1/journeys/enroll", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({ journeyId: enrollOpen.id, leadId: selectedLead.id }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        setEnrollError(json.code === "JOURNEY_NOT_ACTIVE" ? t("enrollNeedsActive") : json.error || tc("failedToSave"))
        return
      }
      setEnrollOpen(null)
      setSelectedLead(null)
      setLeadSearch("")
      fetchJourneys()
    } catch (err) { console.error(err) } finally { setEnrolling(false) }
  }

  const totalJourneys = journeys.length
  const activeCount = journeys.filter(j => j.status === "active").length
  const totalEntries = journeys.reduce((s, j) => s + j.entryCount, 0)
  const conversionRate = totalEntries > 0
    ? Math.round(journeys.reduce((s, j) => s + j.completedCount, 0) / totalEntries * 100)
    : 0

  if (loading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <div className="animate-pulse space-y-4">
          <div className="grid grid-cols-4 gap-4">{[1, 2, 3, 4].map(i => <div key={i} className="h-24 bg-muted rounded-lg" />)}</div>
          <div className="space-y-3">{[1, 2].map(i => <div key={i} className="h-32 bg-muted rounded-lg" />)}</div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader
        title={
          <>
            <Workflow className="h-6 w-6 text-primary" />
            {t("title")} <TourReplayButton tourId="journeys" /> <HelpButton slug="campaign-orchestrator" variant="label" />
          </>
        }
        titleTourId="journeys-header"
        description={
          <p className="text-sm text-muted-foreground">
            {t("subtitle")}
          </p>
        }
        actions={
          <Button data-tour-id="journeys-new" onClick={() => { setEditData(undefined); setShowForm(true) }} className="gap-1.5">
            <Plus className="h-4 w-4" /> {t("newJourney")}
          </Button>
        }
      />

      <PageDescription text={t("pageDescription")} />
      <DidYouKnow page="journeys" className="mb-4" />

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <ColorStatCard label={t("statTotal")} value={totalJourneys} icon={<Workflow className="h-4 w-4" />} hint={t("hintTotalJourneys")} />
        <ColorStatCard label={t("statActive")} value={activeCount} icon={<CheckCircle className="h-4 w-4" />} hint={t("hintActiveJourneys")} />
        <ColorStatCard label={t("statEntries")} value={totalEntries} icon={<Users className="h-4 w-4" />} hint={t("hintTotalEntries")} />
        <ColorStatCard label={t("statCompleted")} value={`${conversionRate}%`} icon={<Target className="h-4 w-4" />} hint={t("hintCompletionRate")} />
      </div>

      {/* Exit Reason Breakdown */}
      {Object.keys(exitReasonCounts).length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground font-medium">{t("exitReasons")}:</span>
          {Object.entries(exitReasonCounts).map(([reason, count]) => (
            <Badge key={reason} variant="outline" className="text-xs">
              {reason}: {count}
            </Badge>
          ))}
        </div>
      )}

      {/* Journey cards */}
      <div data-tour-id="journeys-list" className="space-y-3">
        {journeys.length === 0 ? (
          <div className="rounded-lg border-2 border-dashed bg-muted/20 py-16 text-center">
            <Workflow className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
            <p className="text-muted-foreground font-medium">{t("noJourneys")}</p>
            <p className="text-sm text-muted-foreground mt-1">{t("noJourneysHint")}</p>
            <Button className="mt-4 gap-1.5" onClick={() => { setEditData(undefined); setShowForm(true) }}>
              <Plus className="h-4 w-4" /> {t("newJourney")}
            </Button>
          </div>
        ) : journeys.map(journey => (
          <div key={journey.id} className="border border-border rounded-lg bg-card hover:shadow-md transition-shadow">
            <div className="p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className={cn("text-xs px-2.5 py-0.5 rounded-full font-medium border border-border", statusColors[journey.status])}>
                    {statusLabels[journey.status] || journey.status}
                  </span>
                  <h3 className="min-w-0 font-semibold truncate">{journey.name}</h3>
                </div>
                {journey.description && (
                  <p className="text-sm text-muted-foreground mb-2 line-clamp-1">{journey.description}</p>
                )}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Target className="h-3 w-3 text-orange-500" /> {triggerLabels[journey.triggerType] || journey.triggerType}
                    {journey.triggerType === "deal_stage_change" && (journey.triggerConditions?.stageLabel || journey.triggerConditions?.stage)
                      ? ` → ${journey.triggerConditions?.stageLabel || journey.triggerConditions?.stage}` : ""}
                  </span>
                  <span className="flex items-center gap-1">
                    <UserPlus className="h-3 w-3" /> {t("entered")}: {journey.entryCount}
                  </span>
                  <span>{t("activeCountLabel")}: {journey.activeCount}</span>
                  <span className="flex items-center gap-1">
                    <CheckCircle className="h-3 w-3 text-green-500" /> {t("completedCountLabel")}: {journey.completedCount}
                  </span>
                  {journey.goalTarget && journey.goalTarget > 0 && (
                    <div className="flex items-center gap-1 text-xs">
                      <Target className="h-3 w-3 text-green-500" />
                      <span>{t("goalLabel")}: {journey.conversionCount || 0}/{journey.goalTarget}</span>
                      <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden ml-1">
                        <div className="h-full bg-green-500 rounded-full" style={{ width: `${Math.min(100, ((journey.conversionCount || 0) / journey.goalTarget) * 100)}%` }} />
                      </div>
                    </div>
                  )}
                </div>
                {journey.status === "active" && AUTO_TRIGGERS.includes(journey.triggerType) && (
                  journey.activatedAt ? (
                    <p data-testid="journey-auto" className="mt-1.5 text-xs text-green-700 dark:text-green-400">
                      {t("autoSince", { date: new Date(journey.activatedAt).toLocaleDateString(locale) })}
                    </p>
                  ) : (
                    <p data-testid="journey-not-armed" className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-yellow-800 dark:text-yellow-300">
                      {t("notArmed")}
                      <Button size="sm" variant="outline" className="h-6 text-[11px] px-2" onClick={() => toggleStatus(journey, "active")}>
                        {t("armButton")}
                      </Button>
                    </p>
                  )
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                <Button size="sm" variant="outline" className="gap-1 text-xs h-8" onClick={() => openSteps(journey)}>
                  <Eye className="h-3 w-3" /> {t("steps")}
                </Button>
                <Button size="sm" variant="outline" className="gap-1 text-xs h-8" onClick={() => { setEditData(journey); setShowForm(true) }}>
                  <Pencil className="h-3 w-3" /> {t("edit")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1 text-xs h-8"
                  disabled={journey.status !== "active"}
                  title={journey.status !== "active" ? t("enrollNeedsActive") : undefined}
                  onClick={() => { setEnrollOpen(journey); setSelectedLead(null); setLeadSearch(""); setEnrollError("") }}
                >
                  <UserPlus className="h-3 w-3" /> {t("enrollLead")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={cn("gap-1 text-xs h-8", journey.status === "active" ? "text-yellow-600" : "text-green-600")}
                  onClick={() => toggleStatus(journey)}
                >
                  {journey.status === "active" ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {journey.status === "active" ? t("pause") : t("switchOn")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-red-500"
                  onClick={() => { setDeleteId(journey.id); setDeleteName(journey.name) }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* ===== STEPS MODAL ===== */}
      {stepsJourney && (
        <Dialog open={!!stepsJourney} onOpenChange={open => { if (!open) setStepsJourney(null) }}>
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <DialogTitle>{stepsJourney.name}</DialogTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {tc("status")}: {statusLabels[stepsJourney.status]} · {t("trigger")}: {triggerLabels[stepsJourney.triggerType]}
                  {stepsJourney.goalType && (
                    <span> · {t("goalLabel")}: {stepsJourney.goalType} ({stepsJourney.conversionCount || 0}/{stepsJourney.goalTarget || "∞"})</span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant={flowView ? "selected" : "outline"}
                  className="gap-1 text-xs h-7"
                  onClick={() => setFlowView(!flowView)}
                >
                  <Workflow className="h-3 w-3" /> {flowView ? t("listView") : t("visualBuilder")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1 text-xs h-7"
                  disabled={stepsJourney.status !== "active"}
                  title={stepsJourney.status !== "active" ? t("enrollNeedsActive") : undefined}
                  onClick={() => { setEnrollOpen(stepsJourney); setSelectedLead(null); setLeadSearch(""); setEnrollError("") }}
                >
                  <UserPlus className="h-3 w-3" /> {t("enrollLead")}
                </Button>
              </div>
            </div>
          </DialogHeader>
          <DialogContent className="max-h-[65vh] overflow-y-auto">
            {/* Visual Flow Builder — Creatio-style workspace: info rail + canvas */}
            {flowView && (
              <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-3 items-start">
                <div className="space-y-3">
                  <div className="rounded-xl border border-border bg-card p-3.5">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t("panelCampaignInfo")}</p>
                    <div className="space-y-2 text-sm">
                      <div>
                        <p className="text-xs text-muted-foreground">{tc("status")}</p>
                        <span className={cn("inline-flex mt-0.5 text-xs px-2.5 py-0.5 rounded-full font-medium border border-border", statusColors[stepsJourney.status])}>
                          {statusLabels[stepsJourney.status] || stepsJourney.status}
                        </span>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">{tc("name")}</p>
                        <p className="font-medium truncate">{stepsJourney.name}</p>
                      </div>
                      {stepsJourney.goalType && (
                        <div>
                          <p className="text-xs text-muted-foreground">{t("goalLabel")}</p>
                          <p className="font-medium">{stepsJourney.goalType} ({stepsJourney.conversionCount || 0}/{stepsJourney.goalTarget || "∞"})</p>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3.5">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t("panelWorkflowSettings")}</p>
                    <div className="space-y-2 text-sm">
                      <div>
                        <p className="text-xs text-muted-foreground">{t("trigger")}</p>
                        <p className="font-medium">{triggerLabels[stepsJourney.triggerType]}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">{t("panelParticipants")}</p>
                        <p className="font-medium">{stepsJourney.activeCount} / {stepsJourney.entryCount}</p>
                      </div>
                    </div>
                  </div>

                  {/* AI launcher — opens the existing Da Vinci assistant with journey context (Creatio campaign-agent rail) */}
                  <div className="crm-panel p-3.5">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-muted-foreground" /> {t("aiLauncherTitle")}
                    </p>
                    <p className="text-xs text-muted-foreground mb-2.5">{t("aiLauncherDesc")}</p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full gap-1.5 text-xs"
                      onClick={() => window.dispatchEvent(new CustomEvent("davinci:open", {
                        detail: { query: t("aiJourneyPrompt", { name: stepsJourney.name }) },
                      }))}
                    >
                      <Sparkles className="h-3 w-3" /> {t("aiLauncherButton")}
                    </Button>
                  </div>
                </div>

                <JourneyFlowEditor
                  steps={stepsJourney?.steps?.map(s => ({ id: s.id, stepOrder: s.stepOrder, stepType: s.stepType, config: s.config })) || []}
                  onSave={async (newSteps) => {
                    await fetch(`/api/v1/journeys/${stepsJourney!.id}`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        name: stepsJourney!.name,
                        steps: newSteps,
                      }),
                    })
                    setStepsJourney(null)
                    setFlowView(false)
                    fetchJourneys()
                  }}
                />
              </div>
            )}
            {/* Linear Steps View */}
            {!flowView && <>
            {/* Trigger node */}
            <div className="flex items-center gap-3 mb-1">
              <div className="flex items-center justify-center w-9 h-9 rounded-full bg-purple-500 text-white shrink-0">
                <Target className="h-4 w-4" />
              </div>
              <div className="flex-1 bg-purple-100 dark:bg-purple-900/30 border border-purple-300 dark:border-purple-700 rounded-lg px-4 py-3">
                <span className="font-semibold text-sm text-purple-800 dark:text-purple-200">
                  {t("trigger")}: {triggerLabels[stepsJourney.triggerType]}
                </span>
              </div>
            </div>

            {/* Steps flow */}
            {steps.map((step, index) => {
              const info = getStepInfo(step.stepType, stepTypes)
              const Icon = info.icon
              const summary = getStepSummary(step, t)
              return (
                <div key={index}>
                  {/* Connector line */}
                  <div className="ml-[17px] h-5 w-0.5 bg-primary/20" />
                  {/* Step node */}
                  <div className="flex items-start gap-3">
                    <div className={cn("flex items-center justify-center w-9 h-9 rounded-full text-white shrink-0 mt-1", info.color)}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className={cn("flex-1 border border-border rounded-lg px-4 py-3", info.borderColor)}>
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-sm">{index + 1}. {info.label}</span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => openEditStep(index)}
                            className="p-1 rounded hover:bg-muted text-muted-foreground"
                            title={t("edit")}
                            aria-label={t("edit")}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button onClick={() => removeStep(index)} className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-muted-foreground hover:text-red-500">
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      {summary && <p className="text-xs text-muted-foreground">{summary}</p>}
                      <p className="text-[11px] text-muted-foreground mt-1">
                        {t("entered")}: {step.statsEntered ?? 0} · {t("passed")}: {step.statsCompleted ?? 0}
                        {((step.statsSkipped ?? 0) + (step.statsFailed ?? 0)) > 0 && (
                          <span className="text-red-700 dark:text-red-400" title={t("hintNotReached")}>
                            {" · "}{t("notReached")}: {(step.statsSkipped ?? 0) + (step.statsFailed ?? 0)}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              )
            })}

            {/* Add step */}
            <div>
              <div className="ml-[17px] h-5 w-0.5 bg-primary/10" />
              <div className="flex items-center gap-3">
                <div className="flex items-center justify-center w-9 h-9 rounded-full bg-primary/10 text-primary shrink-0">
                  <Plus className="h-4 w-4" />
                </div>
                <button
                  onClick={openAddStep}
                  className="flex-1 border-2 border-dashed rounded-lg px-4 py-3 text-sm text-muted-foreground hover:border-primary hover:text-primary transition-colors text-center"
                >
                  + {t("addStep")}
                </button>
              </div>
            </div>
          </>}

          {/* Enrollments Management */}
          {!flowView && (
            <EnrollmentTable journeyId={stepsJourney.id} />
          )}
          </DialogContent>
          <DialogFooter>
            {!flowView && <>
              <Button variant="outline" onClick={() => setStepsJourney(null)}>{tc("close")}</Button>
              <Button onClick={saveSteps} disabled={savingSteps} className="gap-1.5">
                {savingSteps ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {savingSteps ? tc("saving") : t("saveSteps")}
              </Button>
            </>}
          </DialogFooter>
        </Dialog>
      )}

      {/* ===== ADD STEP DIALOG ===== */}
      <Dialog open={addStepOpen} onOpenChange={open => { setAddStepOpen(open); if (!open) setEditingIndex(null) }}>
        <DialogHeader>
          <DialogTitle>{editingIndex !== null ? t("editStepNumber", { number: editingIndex + 1 }) : t("addStepNumber", { number: steps.length + 1 })}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          {/* Step type grid */}
          <div className="grid grid-cols-4 gap-2 mb-4">
            {stepTypes.map(st => {
              const Icon = st.icon
              const selected = newStepType === st.value
              return (
                <button
                  key={st.value}
                  onClick={() => { setNewStepType(st.value); setNewStepConfig({}) }}
                  className={cn(
                    "flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 text-xs font-medium transition-all",
                    selected
                      ? "border-primary bg-primary/5 text-primary"
                      : "border-transparent bg-muted/50 text-muted-foreground hover:border-zinc-300 dark:hover:border-zinc-600 hover:text-foreground"
                  )}
                >
                  <Icon className="h-5 w-5" />
                  {st.label}
                </button>
              )
            })}
          </div>

          {/* Step config per type */}
          <div className="space-y-3">
            {newStepType === "send_email" && (
              <>
                <div>
                  <Label className="text-xs text-muted-foreground">{t("emailSubjectLabel")}</Label>
                  <Input
                    value={newStepConfig.subject || ""}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, subject: e.target.value }))}
                    placeholder={t("emailSubjectPlaceholder")}
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">
                    {t("emailBodyLabel")}
                  </Label>
                  <Textarea
                    value={newStepConfig.body || ""}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, body: e.target.value }))}
                    placeholder={t("emailBodyPlaceholder")}
                    rows={4}
                  />
                </div>
              </>
            )}

            {newStepType === "sms" && (
              <div>
                <Label className="text-xs text-muted-foreground">{t("smsTextLabel")}</Label>
                <Textarea
                  value={newStepConfig.message || ""}
                  onChange={e => setNewStepConfig((c: any) => ({ ...c, message: e.target.value }))}
                  placeholder={t("smsTextPlaceholder")}
                  rows={3}
                />
              </div>
            )}

            {newStepType === "wait" && (
              <div>
                <Label className="text-xs text-muted-foreground">{t("waitDurationLabel")}</Label>
                <div className="flex gap-2">
                  <Input
                    type="number"
                    min={1}
                    value={newStepConfig.days || 1}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, days: parseInt(e.target.value) || 1 }))}
                    className="w-24"
                  />
                  <Select
                    value={newStepConfig.unit || "days"}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, unit: e.target.value }))}
                    className="flex-1"
                  >
                    <option value="minutes">{t("unitMinutes")}</option>
                    <option value="hours">{t("unitHours")}</option>
                    <option value="days">{t("unitDays")}</option>
                    <option value="weeks">{t("unitWeeks")}</option>
                  </Select>
                </div>
              </div>
            )}

            {newStepType === "condition" && (
              <div className="space-y-4">
                {/* Scenario cards */}
                <div>
                  <Label className="text-xs text-muted-foreground mb-2 block">{t("selectCondition")}</Label>
                  <div className="grid grid-cols-3 gap-2">
                    {conditionScenarios.map(sc => {
                      const isSelected = newStepConfig._scenario === sc.id
                      return (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() => setNewStepConfig({
                            _scenario: sc.id,
                            field: sc.field,
                            operator: sc.operator,
                            value: sc.value,
                            onFalse: newStepConfig.onFalse || "continue",
                          })}
                          className={cn(
                            "flex flex-col items-center gap-1 p-3 rounded-lg border-2 text-xs transition-all text-center",
                            isSelected
                              ? "border-primary bg-primary/5 text-primary shadow-sm"
                              : "border-transparent bg-muted/40 text-muted-foreground hover:border-zinc-300 dark:hover:border-zinc-600 hover:bg-muted/60"
                          )}
                        >
                          <span className="text-lg">{sc.icon}</span>
                          <span className="font-medium leading-tight">{t(sc.labelKey)}</span>
                          <span className="text-[10px] opacity-60">{t(sc.descKey)}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Custom fields (only show when "custom" scenario selected) */}
                {newStepConfig._scenario === "custom" && (
                  <div className="space-y-2 p-3 bg-muted/30 rounded-lg border border-border">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-[10px] text-muted-foreground">{t("fieldLabel")}</Label>
                        <Select
                          value={newStepConfig.field || "status"}
                          onChange={e => setNewStepConfig((c: any) => ({ ...c, field: e.target.value }))}
                        >
                          {conditionFields.map(f => <option key={f.value} value={f.value}>{t(f.labelKey)}</option>)}
                        </Select>
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">{t("operatorLabel")}</Label>
                        <Select
                          value={newStepConfig.operator || "equals"}
                          onChange={e => setNewStepConfig((c: any) => ({ ...c, operator: e.target.value }))}
                        >
                          {conditionOperators.map(o => <option key={o.value} value={o.value}>{t(o.labelKey)}</option>)}
                        </Select>
                      </div>
                    </div>
                    {newStepConfig.operator !== "not_empty" && (
                      <div>
                        <Label className="text-[10px] text-muted-foreground">{tc("value")}</Label>
                        <Input
                          value={newStepConfig.value || ""}
                          onChange={e => setNewStepConfig((c: any) => ({ ...c, value: e.target.value }))}
                          placeholder="new, qualified, website..."
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* What to do if condition is FALSE */}
                <div className="p-3 bg-red-50/50 dark:bg-red-900/10 rounded-lg border border-red-200/50 dark:border-red-800/30">
                  <Label className="text-xs font-medium text-red-700 dark:text-red-400 flex items-center gap-1.5 mb-2">
                    <X className="h-3.5 w-3.5" /> {t("conditionFalseLabel")}:
                  </Label>
                  <Select
                    value={newStepConfig.onFalse || "continue"}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, onFalse: e.target.value }))}
                  >
                    {conditionActions.map(a => <option key={a.value} value={a.value}>{t(a.labelKey)}</option>)}
                  </Select>
                </div>
              </div>
            )}

            {newStepType === "create_task" && (
              <>
                <div>
                  <Label className="text-xs text-muted-foreground">{t("taskTitleLabel")}</Label>
                  <Input
                    value={newStepConfig.title || ""}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, title: e.target.value }))}
                    placeholder={t("taskTitlePlaceholder")}
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">{tc("description")}</Label>
                  <Textarea
                    value={newStepConfig.description || ""}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, description: e.target.value }))}
                    placeholder={t("taskDescPlaceholder")}
                    rows={2}
                  />
                </div>
                <div className="grid grid-cols-[1fr_120px] gap-2">
                  <div>
                    <Label htmlFor="journey-task-assignee" className="text-xs text-muted-foreground">{t("taskAssigneeLabel")}</Label>
                    <Select
                      id="journey-task-assignee"
                      value={newStepConfig.assignee || TASK_ASSIGNEE_OWNER}
                      onChange={e => setNewStepConfig((c: any) => ({ ...c, assignee: e.target.value }))}
                    >
                      <option value={TASK_ASSIGNEE_OWNER}>{t("taskAssigneeOwner")}</option>
                      {people.map(person => <option key={person.id} value={person.id}>{person.name || person.email}</option>)}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="journey-task-due" className="text-xs text-muted-foreground">{t("taskDueLabel")}</Label>
                    <Input
                      id="journey-task-due"
                      type="number"
                      min={0}
                      max={365}
                      value={newStepConfig.dueDays ?? 1}
                      onChange={e => setNewStepConfig((c: any) => ({ ...c, dueDays: Math.max(0, parseInt(e.target.value) || 0) }))}
                    />
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">{t("taskAssigneeHint")}</p>
              </>
            )}

            {newStepType === "send_telegram" && (
              <div>
                <Label className="text-xs text-muted-foreground">{t("telegramMsgLabel")}</Label>
                <Textarea
                  value={newStepConfig.message || ""}
                  onChange={e => setNewStepConfig((c: any) => ({ ...c, message: e.target.value }))}
                  placeholder={t("messagePlaceholder")}
                  rows={3}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">{t("telegramHint")}</p>
              </div>
            )}

            {newStepType === "send_whatsapp" && (
              <>
                <div>
                  <Label className="text-xs text-muted-foreground">{t("whatsappMsgLabel")}</Label>
                  <Textarea
                    value={newStepConfig.message || ""}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, message: e.target.value }))}
                    placeholder={t("messagePlaceholder")}
                    rows={3}
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">{t("whatsappTextHint")}</p>
                </div>
                <div>
                  <Label htmlFor="journey-wa-template" className="text-xs text-muted-foreground">{t("whatsappTemplateLabel")}</Label>
                  <Select
                    id="journey-wa-template"
                    value={newStepConfig.templateName || ""}
                    onChange={e => setNewStepConfig((c: any) => {
                      const chosen = waTemplates.find(template => template.name === e.target.value)
                      const next = { ...c, templateName: e.target.value || undefined, languageCode: chosen?.language || undefined }
                      if (!e.target.value) { delete next.templateName; delete next.languageCode }
                      return next
                    })}
                  >
                    <option value="">{t("whatsappTemplateDefault")}</option>
                    {waTemplates.map(template => (
                      <option key={`${template.name}:${template.language || ""}`} value={template.name}>
                        {template.name}{template.language ? ` (${template.language})` : ""}
                      </option>
                    ))}
                  </Select>
                </div>
              </>
            )}

            {newStepType === "update_field" && (
              <>
                <div>
                  <Label className="text-xs text-muted-foreground">{t("fieldLabel")}</Label>
                  <Select
                    value={newStepConfig.field || "lead_status"}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, field: e.target.value }))}
                  >
                    {conditionFields.map(f => <option key={f.value} value={f.value}>{t(f.labelKey)}</option>)}
                  </Select>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">{t("newValueLabel")}</Label>
                  <Input
                    value={newStepConfig.value || ""}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, value: e.target.value }))}
                    placeholder="qualified"
                  />
                </div>
              </>
            )}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => { setAddStepOpen(false); setEditingIndex(null) }}>{tc("cancel")}</Button>
          <Button onClick={confirmAddStep}>{editingIndex !== null ? tc("save") : tc("add")}</Button>
        </DialogFooter>
      </Dialog>

      {/* ===== ENROLL LEAD DIALOG ===== */}
      <Dialog open={!!enrollOpen} onOpenChange={open => { if (!open) { setEnrollOpen(null); setSelectedLead(null); setLeadSearch("") } }}>
        <DialogHeader>
          <DialogTitle>{t("enrollLead")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <p className="text-sm text-muted-foreground mb-3">
            {t("title")}: <strong>{enrollOpen?.name}</strong>
          </p>

          {enrollError && (
            <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
              {enrollError}
            </p>
          )}

          {/* Selected lead chip */}
          {selectedLead && (
            <div className="flex items-center gap-2 p-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg mb-3">
              <CheckCircle className="h-4 w-4 text-green-600 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{selectedLead.contactName}</p>
                <p className="text-xs text-muted-foreground truncate">
                  {[selectedLead.email, selectedLead.companyName].filter(Boolean).join(" · ") || t("noEmail")}
                </p>
              </div>
              <button
                onClick={() => setSelectedLead(null)}
                className="p-1 rounded hover:bg-green-100 dark:hover:bg-green-800 text-muted-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Search input */}
          {!selectedLead && (
            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">{t("searchByNameEmailCompany")}</Label>
              <div className="relative">
                <Users className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={leadSearch}
                  onChange={e => setLeadSearch(e.target.value)}
                  placeholder={t("searchLeadPlaceholder")}
                  className="pl-9"
                  autoFocus
                />
              </div>

              {/* Leads list */}
              <div className="border border-border rounded-lg max-h-[240px] overflow-y-auto">
                {leadsLoading ? (
                  <div className="flex items-center justify-center py-8 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    {t("loadingLeads")}
                  </div>
                ) : filteredLeads.length === 0 ? (
                  <div className="py-8 text-center text-sm text-muted-foreground">
                    {leadSearch ? t("noResults") : t("noLeadsAvailable")}
                  </div>
                ) : (
                  filteredLeads.map(lead => (
                    <button
                      key={lead.id}
                      onClick={() => setSelectedLead(lead)}
                      className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-muted/50 transition-colors text-left border-b last:border-b-0"
                    >
                      <div className="flex items-center justify-center w-8 h-8 rounded-full bg-primary/10 text-primary shrink-0 text-xs font-semibold">
                        {lead.contactName?.charAt(0)?.toUpperCase() || "?"}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{lead.contactName}</p>
                        <p className="text-xs text-muted-foreground truncate">
                          {[lead.email, lead.companyName].filter(Boolean).join(" · ") || t("noData")}
                        </p>
                      </div>
                      <span className={cn(
                        "text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0",
                        lead.status === "new" ? "bg-blue-100 text-blue-700" :
                        lead.status === "qualified" ? "bg-green-100 text-green-700" :
                        lead.status === "contacted" ? "bg-yellow-100 text-yellow-700" :
                        "bg-muted text-muted-foreground"
                      )}>
                        {lead.status === "new" ? t("leadStatusNew") :
                         lead.status === "qualified" ? t("leadStatusQualified") :
                         lead.status === "contacted" ? t("leadStatusContacted") :
                         lead.status === "converted" ? t("leadStatusConverted") :
                         lead.status === "lost" ? t("leadStatusLost") : lead.status}
                      </span>
                    </button>
                  ))
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {t("leadsCount", { filtered: filteredLeads.length, total: leads.length })}
              </p>
            </div>
          )}
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => { setEnrollOpen(null); setSelectedLead(null); setLeadSearch("") }}>{tc("cancel")}</Button>
          <Button onClick={handleEnroll} disabled={enrolling || !selectedLead} className="gap-1.5">
            {enrolling ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            {t("enrollButton")}
          </Button>
        </DialogFooter>
      </Dialog>

      <JourneyForm
        open={showForm}
        onOpenChange={open => { setShowForm(open); if (!open) setEditData(undefined) }}
        onSaved={fetchJourneys}
        initialData={editData}
        orgId={orgId}
      />

      <DeleteConfirmDialog
        open={!!deleteId}
        onOpenChange={open => { if (!open) setDeleteId(null) }}
        onConfirm={handleDelete}
        title={t("deleteJourney")}
        itemName={deleteName}
      />
    </div>
  )
}
