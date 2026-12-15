"use client"

/**
 * The deal page (owner, 2026-11-21: «раздел сделки перегружен, его раздели
 * так, чтоб при желании детали раскрывались… но и чтоб не теряло свою
 * значимость»; the clickable prototype was approved with «Давай»).
 *
 * One column, read top to bottom: what the deal is and where it stands
 * (header, stages), its four numbers, what to do about it now, and the
 * details — four sections that stay closed until asked for. One fact lives in
 * one place: the tiles carry numbers, «What to do now» carries what is wrong,
 * the sections say what is inside. Da Vinci is a panel on the right, opened by
 * its button, not a third column.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { MotionPage } from "@/components/ui/motion"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import {
  FileText,
  ArrowLeft, Pencil, Trash2, AlertCircle, Tag, X, Loader2, Layers3, Banknote, Wallet, UserRound, CalendarClock,
  Building2, Megaphone, Phone, Plus, Sparkles, Package, History, Check, Contact, Copy,
} from "lucide-react"
import { DealCustomerDetails } from "@/components/deals/deal-customer-details"
import { DealForm } from "@/components/deal-form"
import {
  NO_OWN_FIELDS, OwnFieldsPanel, readOwnFieldsAccess, readOwnFieldsSave, type OwnFieldsAccess,
} from "@/components/custom-fields/own-fields-panel"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { QuickActionBar, type DealContact } from "@/components/deals/quick-action-bar"
import { ActivityTimeline } from "@/components/deals/activity-timeline"
import { DealContracts } from "@/components/deals/deal-contracts"
import { DealMeddpicc } from "@/components/deals/deal-meddpicc"
import { AiSuggestions } from "@/components/deals/ai-suggestions"
import { NextBestOffers } from "@/components/deals/next-best-offers"
import { AiFeedbackWidget } from "@/components/adaptive-ai/ai-feedback-widget"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { useFieldPermissions } from "@/hooks/use-field-permissions"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { Hint } from "@/components/hint"
import { RecordDiscussion } from "@/components/discussions/record-discussion"
import { DealLineItems } from "@/components/deals/deal-line-items"
import { DealProcurementTab } from "@/components/deals/deal-procurement-tab"
import { DealProductionTab } from "@/components/deals/deal-production-tab"
import { CardSignatures } from "@/components/signatures/card-signatures"
import { DealFiles } from "@/components/deals/deal-files"
import { DealChangeApprovals } from "@/components/deals/deal-change-approvals"
import { OffersTab } from "@/components/deals/offers-tab"
import { DealQuotes } from "@/components/deals/deal-quotes"
import { QuoteCreateDialog } from "@/components/cpq/quote-create-dialog"
import { InvoicesTab } from "@/components/deals/invoices-tab"
import { DealCompetitorsSection, DealContactRolesSection, DealTeamSection, type DealCompetitor } from "@/components/deals/deal-people"
import { DealStageTrack, type TrackStage } from "@/components/deals/overview/deal-stage-track"
import { DealKpiTile, TileAction, TileBar } from "@/components/deals/overview/deal-kpi-tile"
import { DealNextSteps, dayMonth, money, type PlannedTask } from "@/components/deals/overview/deal-next-steps"
import { PersonSequenceCard } from "@/components/sequences/person-sequence-card"
import { DealSections, type DealSection } from "@/components/deals/overview/deal-sections"
import { DealStageHistory } from "@/components/deals/overview/deal-stage-history"
import { DealFacts } from "@/components/deals/overview/deal-facts"
import { CopyDealPanel, LostReasonForm, ReachPanel, StageGuardNotice, type ReachContact } from "@/components/deals/overview/deal-inline-panels"
import { useOwnFieldProblemText } from "@/components/custom-fields/own-field-inputs"
import { checkPermission, type Role } from "@/lib/permissions"
import { hasModule } from "@/lib/modules"
import { STAGE_COLORS } from "@/lib/constants"
import { formatDate } from "@/lib/format-date"
import { readStageSteps, readStepTicks, stageStepStates, ownStepField } from "@/lib/deals/stage-steps"
import { StageStepsGuide } from "@/components/deals/overview/stage-steps-guide"
import {
  billedInvoices, buildNextSteps, daysUntil, nextStage, paymentSummary, splitStages, stageKind, stageTiming, unmetRules,
  type InvoiceLike, type QuoteLike, type StageRule,
} from "@/lib/deals/deal-overview"
import { VOICE_RECORD_CHANGED_EVENT, type VoiceRecordChangedDetail } from "@/lib/ai/voice/voice-confirmation"

const FALLBACK_STAGE_STYLES = [
  { key: "LEAD",        color: STAGE_COLORS.LEAD,        bg: "bg-indigo-500" },
  { key: "QUALIFIED",   color: STAGE_COLORS.QUALIFIED,   bg: "bg-blue-500" },
  { key: "PROPOSAL",    color: STAGE_COLORS.PROPOSAL,    bg: "bg-amber-500" },
  { key: "NEGOTIATION", color: STAGE_COLORS.NEGOTIATION, bg: "bg-orange-500" },
  { key: "WON",         color: STAGE_COLORS.WON,         bg: "bg-green-500" },
  { key: "LOST",        color: STAGE_COLORS.LOST,        bg: "bg-red-500" },
]

interface Deal {
  id: string
  name: string
  stage: string
  pipelineId: string | null
  meddpicc?: unknown
  valueAmount: number
  currency: string
  probability: number
  confidenceLevel: number
  assignedTo: string | null
  /** The owner's name, when the API could resolve `assignedTo` to a person of the organization. */
  assignedToName?: string | null
  notes: string | null
  expectedClose: string | null
  stageChangedAt: string | null
  createdAt: string
  updatedAt: string
  lostReason: string | null
  tags: string[]
  contactId: string | null
  customerNeed: string | null
  salesChannel: string | null
  /** Values of the organisation's own fields, `{ fieldName: value }`. */
  customFields?: unknown
  /** Steps of a stage ticked by hand (src/lib/deals/stage-steps.ts). */
  stageStepTicks?: unknown
  /** A quote of this deal has gone to the customer (a stage step can wait for it). */
  quoteSent?: boolean
  /** «Код и название сделки» (src/lib/deals/deal-naming.ts): the code, and the note that ends a name assembled by the rule. */
  code?: string | null
  nameNote?: string | null
  company: { id: string; name: string } | null
  campaign: { id: string; name: string } | null
  contact: { id: string; fullName: string; position: string | null; email: string | null; phone: string | null; avatar: string | null } | null
  teamMembers: Array<{
    id: string; userId: string; role: string
    user: { id: string; name: string | null; email: string; avatar: string | null; role: string | null }
  }>
  contactRoles: Array<{
    id: string; contactId: string; role: string; influence: string; decisionFactor: string; loyalty: string
    isPrimary: boolean; cashbackType: string | null; cashbackValue: number | null
    contact: { id: string; fullName: string; position: string | null; email: string | null; phone: string | null }
  }>
}

// ── The deal's code, with «Копировать» (src/lib/deals/deal-naming.ts) ──
function DealCodeChip({ code }: { code: string }) {
  const tn = useTranslations("dealNaming")
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error(tn("copyFailed"))
    }
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pl-2.5 pr-1 text-xs" data-deal-code>
      <span className="font-semibold tabular-nums tracking-wide">{code}</span>
      <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => void copy()}>
        {copied ? tn("copied") : tn("copy")}
      </Button>
    </span>
  )
}

// ── Tags Input ──
function TagsInput({ tags, onChange, addTagLabel }: { tags: string[]; onChange: (tags: string[]) => void; addTagLabel: string }) {
  const [input, setInput] = useState("")
  const TAG_COLORS = ["bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-400", "bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400", "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"]

  const addTag = () => {
    const trimmed = input.trim()
    if (trimmed && !tags.includes(trimmed)) onChange([...tags, trimmed])
    setInput("")
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((tag, i) => (
        <span key={tag} className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${TAG_COLORS[i % TAG_COLORS.length]}`}>
          {tag}
          <button onClick={() => onChange(tags.filter(t => t !== tag))} className="hover:opacity-70">
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      ))}
      <input
        className="h-5 w-20 border border-input rounded-full px-2 text-[11px] bg-background focus:outline-none focus:ring-2 focus:ring-ring/30"
        placeholder={`+ ${addTagLabel}`}
        value={input}
        onChange={e => setInput(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addTag() } }}
        onBlur={addTag}
      />
    </div>
  )
}

// ── AI Prediction Card ──
function AiPredictionCard({ dealId, orgId }: { dealId: string; orgId?: string }) {
  const t = useTranslations("deals")
  const tc = useTranslations("common")
  const [pred, setPred] = useState<any>(null)
  const [nextActions, setNextActions] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const fetchPrediction = () => {
    setLoading(true)
    Promise.all([
      fetch(`/api/v1/analytics/deal-prediction?dealId=${dealId}`).then(r => r.json()),
      fetch(`/api/v1/ai/next-actions?limit=3`).then(r => r.json()),
    ])
      .then(([p, a]) => {
        if (p.success) setPred(p.data)
        if (a.success) {
          // Filter actions related to this deal
          const dealActions = a.data.filter((act: any) => act.entityId === dealId)
          setNextActions(dealActions.length > 0 ? dealActions : a.data.slice(0, 2))
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }

  // Translate a prediction factor { key, params } to localized string
  const translateFactor = (f: any): string => {
    if (typeof f === "string") return f // legacy string format
    const factorKeys: Record<string, string> = {
      dealNotFound: t("factorDealNotFound"),
      noActivityDays: t("factorNoActivityDays", { days: f.params?.days ?? 0 }),
      dealOpenDays: t("factorDealOpenDays", { days: f.params?.days ?? 0 }),
      fewInteractions: t("factorFewInteractions"),
      overdueCloseDate: t("factorOverdueCloseDate"),
      interactionsCount: t("factorInteractionsCount", { count: f.params?.count ?? 0 }),
      recentActivity: t("factorRecentActivity"),
      highProbabilityStage: t("factorHighProbabilityStage", { probability: f.params?.probability ?? 0 }),
    }
    return factorKeys[f.key] || f.key
  }

  useEffect(() => { fetchPrediction() }, [dealId])

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t("aiPredictionLoading")}
        </div>
      </div>
    )
  }

  if (!pred) return null

  const probColor = pred.winProbability >= 70 ? "text-emerald-600" : pred.winProbability >= 40 ? "text-amber-600" : "text-red-600"
  const probBg = pred.winProbability >= 70 ? "bg-emerald-500" : pred.winProbability >= 40 ? "bg-amber-500" : "bg-red-500"

  const translateAction = (key: string, params: Record<string, string | number> = {}) => {
    try { return t(key, params) } catch { return key }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">{t("aiPrediction")}</span>
        <button
          onClick={fetchPrediction}
          className="text-sm text-primary hover:underline"
        >
          {tc("refresh")}
        </button>
      </div>

      {/* Probability */}
      <div className="flex items-center gap-4">
        <div className="relative h-14 w-14">
          <svg className="h-14 w-14 -rotate-90" viewBox="0 0 36 36">
            <circle cx="18" cy="18" r="16" fill="none" stroke="currentColor" strokeWidth="3" className="text-muted/30" />
            <circle
              cx="18" cy="18" r="16" fill="none" strokeWidth="3"
              className={probBg.replace("bg-", "text-")}
              strokeDasharray={`${pred.winProbability} ${100 - pred.winProbability}`}
              strokeLinecap="round"
            />
          </svg>
          <span className={`absolute inset-0 flex items-center justify-center text-sm font-bold ${probColor}`}>
            {pred.winProbability}%
          </span>
        </div>
        <div>
          <p className="text-base font-semibold">{t("winProbabilityFull")}</p>
          <p className="text-sm text-muted-foreground">
            {t("confidenceLabel", { value: pred.confidence })}
          </p>
        </div>
      </div>

      {/* Risk factors */}
      {pred.riskFactors?.length > 0 && (
        <div>
          <p className="text-sm font-medium text-red-600 mb-1">{t("risksTitle")}</p>
          {pred.riskFactors.map((f: any, i: number) => (
            <p key={i} className="text-sm text-muted-foreground flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-red-400 shrink-0" /> {translateFactor(f)}
            </p>
          ))}
        </div>
      )}

      {/* Positive factors */}
      {pred.positiveFactors?.length > 0 && (
        <div>
          <p className="text-sm font-medium text-emerald-600 mb-1">{t("positiveFactorsTitle")}</p>
          {pred.positiveFactors.map((f: any, i: number) => (
            <p key={i} className="text-sm text-muted-foreground flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" /> {translateFactor(f)}
            </p>
          ))}
        </div>
      )}

      {/* Next best actions */}
      {nextActions.length > 0 && (
        <div className="border-t pt-3">
          <p className="text-sm font-medium text-primary mb-2">{t("recommendationsTitle")}</p>
          {nextActions.map((action: any, i: number) => (
            <div key={i} className="flex items-start gap-2 mb-1.5">
              <span className={`h-2 w-2 rounded-full mt-1.5 shrink-0 ${
                action.priority === "high" ? "bg-red-500" : action.priority === "medium" ? "bg-amber-500" : "bg-blue-500"
              }`} />
              <div>
                <p className="text-sm font-medium">{action.titleKey ? translateAction(action.titleKey, action.titleParams) : action.title}</p>
                <p className="text-xs text-muted-foreground">{action.reasonKey ? translateAction(action.reasonKey, action.reasonParams) : action.reason}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* A9 Adaptive AI Models — slice-2 feedback widget.
          predictionValue serialized as decimal in [0,1] per
          PREDICTION_VALUE_FORMAT.prediction_deal_win (slice-3 cron
          parses the same format). pred.winProbability is integer
          percent 0-100, so divide by 100. */}
      <div className="border-t pt-3">
        <AiFeedbackWidget
          predictionType="prediction_deal_win"
          predictionTargetId={dealId}
          predictionValue={(pred.winProbability / 100).toFixed(4)}
          orgId={orgId}
        />
      </div>
    </div>
  )
}

// ── Main page ──
interface PipelineStageRow { id?: string; name: string; displayName: string; color: string; isWon?: boolean | null; isLost?: boolean | null; steps?: unknown }

type InlinePanel =
  | { kind: "guard"; stage: string; messages: string[] }
  | { kind: "lost"; stage: string }
  | { kind: "won"; stage: string }
  | { kind: "reach" }
  | { kind: "copy" }

export default function DealDetailPage() {
  const t = useTranslations("deals")
  const td = useTranslations("dealPage")
  const tcw = useTranslations("contractWizard")
  const tl = useTranslations("dealLines")
  const tc = useTranslations("common")
  const locale = useLocale()
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  useAutoTour("dealDetail")
  const { data: session } = useSession()
  const tp = useTranslations("procurement.dealTab")
  const tf = useTranslations("dealFiles")
  const ta = useTranslations("dealApprovals")
  const tof = useTranslations("ownFields")
  const tdq = useTranslations("dealQuotes")
  // The «Purchasing» part exists only for a tenant with the procurement module
  // and a person who may read purchase requests — the gates of its API.
  const sessionUser = session?.user as { id?: string; role?: string; plan?: string; addons?: string[]; modules?: Record<string, boolean> } | undefined
  const role = sessionUser?.role as Role | undefined
  const may = (scope: Parameters<typeof checkPermission>[1], action: Parameters<typeof checkPermission>[2]) => Boolean(role && checkPermission(role, scope, action))
  const showProcurement = Boolean(
    role
    && checkPermission(role, "purchase-requests", "read")
    && hasModule({ plan: sessionUser?.plan || "", addons: sessionUser?.addons, modules: sessionUser?.modules }, "procurement"),
  )
  // «Production»: the line of the deal goes to the workshop and shows where it stands (docs/module-plans/manufacturing.md).
  const tmfg = useTranslations("manufacturing.deal")
  const showProduction = may("manufacturing", "read")
    && hasModule({ plan: sessionUser?.plan || "", addons: sessionUser?.addons, modules: sessionUser?.modules }, "manufacturing")
  const canWrite = may("deals", "write")
  const canSeeInvoices = may("invoices", "read")
  const orgId = session?.user?.organizationId ? String(session.user.organizationId) : undefined

  const { isVisible } = useFieldPermissions("deal")
  const [deal, setDeal] = useState<Deal | null>(null)
  const [loading, setLoading] = useState(true)
  const [editOpen, setEditOpen] = useState(false)
  // The organisation's own fields of a deal and what this person may do with them.
  const [ownFields, setOwnFields] = useState<OwnFieldsAccess>(NO_OWN_FIELDS)
  // Product lines: a remount key for «Next best offers» adding one, and
  // whether there are any (the edit form then locks amount and currency).
  const [linesKey, setLinesKey] = useState(0)
  const [lineCount, setLineCount] = useState(0)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [timelineKey, setTimelineKey] = useState(0)
  const [moneyKey, setMoneyKey] = useState(0)
  const [offersCount, setOffersCount] = useState(0)
  // The deal's КП (`Quote`). `offersCount` counts the old offers (`Offer`), shown only on a deal that has them.
  const [quotesCount, setQuotesCount] = useState(0)
  // The newest of them: `undefined` until read, `null` — the deal has none.
  const [latestQuote, setLatestQuote] = useState<QuoteLike | null | undefined>(undefined)
  const [quoteOpen, setQuoteOpen] = useState(false)
  const [invoices, setInvoices] = useState<InvoiceLike[]>([])
  const [tasks, setTasks] = useState<PlannedTask[]>([])
  const [completedTasks, setCompletedTasks] = useState(0)
  const [competitors, setCompetitors] = useState<DealCompetitor[]>([])
  const [nextRules, setNextRules] = useState<StageRule[]>([])
  const [stageBusy, setStageBusy] = useState(false)
  const [stageError, setStageError] = useState("")
  const [copyBusy, setCopyBusy] = useState(false)
  const [copyError, setCopyError] = useState("")
  const ownFieldProblemText = useOwnFieldProblemText()
  const [pipelineStages, setPipelineStages] = useState<PipelineStageRow[]>([])
  // «Шаги этапа»: which step is being ticked, and why a tick did not go through.
  const [stepBusy, setStepBusy] = useState<string | null>(null)
  const [stepError, setStepError] = useState("")
  const tst = useTranslations("stageSteps")
  const [pipelineName, setPipelineName] = useState("")
  // What is open on the page: one section, the chosen part of each, one form
  // of «What to do now», one panel under the stages, and Da Vinci.
  const [section, setSection] = useState<string | null>(null)
  const [part, setPart] = useState<Record<string, string>>({})
  const [form, setForm] = useState<string | null>(null)
  const [inline, setInline] = useState<InlinePanel | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const todoRef = useRef<HTMLDivElement>(null)
  const sectionsRef = useRef<HTMLDivElement>(null)
  const inlineRef = useRef<HTMLDivElement>(null)
  const now = useMemo(() => new Date(), [])

  const stageTranslations: Record<string, string> = {
    LEAD: t("stageLead"),
    QUALIFIED: t("stageQualified"),
    PROPOSAL: t("stageProposal"),
    NEGOTIATION: t("stageNegotiation"),
    WON: t("stageWon"),
    LOST: t("stageLost"),
  }
  const stageLabels: Record<string, string> = pipelineStages.length > 0
    ? Object.fromEntries(pipelineStages.map(s => [s.name, stageTranslations[s.name] || s.displayName]))
    : stageTranslations

  const STAGE_STYLES = pipelineStages.length > 0
    ? pipelineStages.map(s => ({ key: s.name, color: s.color, bg: `bg-[${s.color}]` }))
    : FALLBACK_STAGE_STYLES

  const STAGES = STAGE_STYLES.map(s => ({ ...s, label: stageLabels[s.key] || s.key }))
  // The stages as the track reads them: what a stage MEANS comes from the
  // pipeline's flags; without a pipeline the standard names are all there is.
  const trackStages: TrackStage[] = pipelineStages.length > 0
    ? pipelineStages.map(s => ({ name: s.name, label: stageLabels[s.name] || s.name, isWon: s.isWon, isLost: s.isLost }))
    : FALLBACK_STAGE_STYLES.map(s => ({ name: s.key, label: stageLabels[s.key] || s.key }))
  const headers: Record<string, string> = orgId ? { "x-organization-id": orgId } : {} as Record<string, string>

  const fetchDeal = async () => {
    try {
      const res = await fetch(`/api/v1/deals/${id}`, { headers })
      const json = await res.json()
      if (json.success) setDeal(json.data)
    } catch (err) { console.error(err) }
    finally { setLoading(false) }
  }

  // Everything «What to do now» and the tiles are counted from, besides the deal itself.
  const fetchWork = async () => {
    const read = async (url: string) => {
      try { const res = await fetch(url, { headers }); return res.ok ? await res.json() : null } catch { return null }
    }
    const [offersJson, quotesJson, invoicesJson, tasksJson, doneJson, rivalsJson, ownFieldsJson] = await Promise.all([
      read(`/api/v1/deals/${id}/offers`),
      may("offers", "read") ? read(`/api/v1/quotes?dealId=${encodeURIComponent(id)}&limit=1`) : null,
      canSeeInvoices ? read(`/api/v1/invoices?dealId=${id}&limit=100`) : null,
      read(`/api/v1/tasks?relatedType=deal&relatedId=${id}&open=1&sort=due&limit=20`),
      read(`/api/v1/tasks?relatedType=deal&relatedId=${id}&status=completed&limit=1`),
      read(`/api/v1/deals/${id}/competitors`),
      read("/api/v1/deals/own-fields"),
    ])
    setOwnFields(readOwnFieldsAccess(ownFieldsJson))
    setOffersCount(Array.isArray(offersJson?.data) ? offersJson.data.length : offersJson?.data?.offers?.length || 0)
    setQuotesCount(typeof quotesJson?.total === "number" ? quotesJson.total : 0)
    setLatestQuote(Array.isArray(quotesJson?.quotes) ? quotesJson.quotes[0] ?? null : undefined)
    setInvoices(invoicesJson?.data?.invoices || [])
    setTasks(tasksJson?.data?.tasks || [])
    setCompletedTasks(doneJson?.data?.total || 0)
    setCompetitors(Array.isArray(rivalsJson?.data) ? rivalsJson.data : [])
  }
  const refresh = () => { void fetchDeal(); void fetchWork(); setMoneyKey(k => k + 1) }

  const fetchPipelineStages = async (pipelineId?: string) => {
    if (!pipelineId) return
    try {
      const res = await fetch(`/api/v1/pipelines/${pipelineId}`, { headers })
      const json = await res.json()
      if (json.success && json.data.stages) {
        setPipelineStages(json.data.stages)
        setPipelineName(json.data.name || "")
      }
    } catch {}
  }

  /** The rules of a stage: what the server will check when the deal is moved onto it. */
  const fetchRules = async (stageName: string): Promise<StageRule[]> => {
    try {
      let stageId: string | undefined = pipelineStages.find(s => s.name === stageName)?.id
      if (!stageId) {
        const json = await (await fetch(`/api/v1/pipeline-stages?target=${stageName}`, { headers })).json()
        stageId = ((json.data || []) as PipelineStageRow[]).find(s => s.name === stageName)?.id
      }
      if (!stageId) return []
      const json = await (await fetch(`/api/v1/pipeline-stages/${stageId}/rules`, { headers })).json()
      return ((json.data || []) as Array<StageRule & { isActive?: boolean }>).filter(rule => rule.isActive !== false)
    } catch { return [] }
  }

  useEffect(() => { if (session) { fetchDeal(); fetchWork() } }, [session?.user?.id, session?.user?.organizationId, id])
  // A voice edit to THIS deal was just saved: show the new values, so the
  // user can see on the card whether everything is right.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<VoiceRecordChangedDetail>).detail
      if (detail?.entityType === "deal" && detail.entityId === id) void fetchDeal()
    }
    window.addEventListener(VOICE_RECORD_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(VOICE_RECORD_CHANGED_EVENT, onChanged)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, orgId])
  useEffect(() => { if (deal?.pipelineId) fetchPipelineStages(deal.pipelineId) }, [deal?.pipelineId])

  const stageNames = trackStages.map(s => s.name).join("|")
  const following = deal ? nextStage(trackStages, deal.stage) : null
  // What the next stage asks for, read whenever the deal stands somewhere new.
  useEffect(() => {
    let alive = true
    if (!following) { setNextRules([]); return }
    void fetchRules(following.name).then(rules => { if (alive) setNextRules(rules) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following?.name, stageNames, orgId])

  const reveal = (ref: { current: HTMLElement | null }) => {
    requestAnimationFrame(() => ref.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }))
  }
  const openSection = (next: string, nextPart?: string) => {
    setSection(next)
    if (nextPart) setPart(all => ({ ...all, [next]: nextPart }))
    reveal(sectionsRef)
  }
  const openForm = (next: string | null) => {
    setForm(next)
    if (next) { setInline(null); reveal(todoRef) }
  }
  const openInline = (next: InlinePanel | null) => {
    setStageError("")
    setCopyError("")
    setInline(next)
    if (next) reveal(inlineRef)
  }

  // «Сделать копию»: a new deal from this one; it opens as soon as it exists.
  const copyDeal = async () => {
    setCopyBusy(true)
    setCopyError("")
    try {
      const res = await fetch(`/api/v1/deals/${id}/copy`, { method: "POST", headers })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.data?.id) {
        router.push(`/deals/${json.data.id}`)
        return
      }
      setCopyError(json?.ownField ? ownFieldProblemText(json.ownField) : td("copyFailed"))
    } catch {
      setCopyError(td("copyFailed"))
    } finally {
      setCopyBusy(false)
    }
  }

  const saveTags = async (newTags: string[]) => {
    if (!deal) return
    try {
      await fetch(`/api/v1/deals/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ tags: newTags }),
      })
      setDeal({ ...deal, tags: newTags })
    } catch (err) { console.error(err) }
  }

  /**
   * Moves the deal. The server is the authority on a stage's rules: a refusal
   * comes back as the list of what is not met, and is shown in place.
   */
  const moveStage = async (target: string, extra: Record<string, unknown> = {}, undoable = true) => {
    if (!deal) return
    const previous = deal.stage
    setStageBusy(true)
    setStageError("")
    try {
      const res = await fetch(`/api/v1/deals/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ stage: target, ...extra }),
      })
      if (res.ok) {
        setInline(null)
        refresh()
        const label = stageLabels[target] || target
        // A plain step between open stages can be taken back; winning and losing
        // set off what the organization hung on them, so they are asked first instead.
        const plain = undoable && stageKind(trackStages.find(s => s.name === target)) === "open" && stageKind(trackStages.find(s => s.name === previous)) === "open"
        toast.success(td("stageMoved", { stage: label }), plain ? { action: { label: td("undo"), onClick: () => void moveStage(previous, {}, false) } } : undefined)
      } else if (res.status === 422) {
        const json = await res.json().catch(() => ({}))
        const messages: string[] = (json.validationErrors || []).map((e: { message: string }) => e.message)
        openInline({ kind: "guard", stage: stageLabels[target] || target, messages })
      } else {
        setStageError(td("actionFailed"))
        toast.error(td("actionFailed"))
      }
    } catch {
      setStageError(td("actionFailed"))
      toast.error(td("actionFailed"))
    } finally { setStageBusy(false) }
  }

  const pickStage = async (stage: TrackStage) => {
    if (!deal || deal.stage === stage.name || !canWrite) return
    const kind = stageKind(stage)
    if (kind === "lost") { openInline({ kind: "lost", stage: stage.name }); return }
    setStageBusy(true)
    const rules = await fetchRules(stage.name)
    setStageBusy(false)
    const unmet = unmetRules(deal as unknown as Record<string, unknown>, rules, completedTasks)
    if (unmet.length > 0) { openInline({ kind: "guard", stage: stage.label, messages: unmet.map(rule => rule.errorMessage) }); return }
    if (kind === "won") { openInline({ kind: "won", stage: stage.name }); return }
    await moveStage(stage.name)
  }

  const handleDelete = async () => {
    const res = await fetch(`/api/v1/deals/${id}`, {
      method: "DELETE", headers,
    })
    if (res.ok) router.push("/deals")
    else throw new Error(tc("errorDeleteFailed"))
  }

  // ── Loading state ──
  if (loading) {
    return (
      <div className="mx-auto max-w-[1280px] space-y-4 animate-pulse">
        <div className="h-9 w-72 rounded bg-muted" />
        <div className="h-11 rounded-xl bg-muted" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-28 rounded-xl bg-muted" />)}
        </div>
        <div className="h-56 rounded-xl bg-muted" />
      </div>
    )
  }

  if (!deal) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <AlertCircle className="h-12 w-12 text-muted-foreground/40 mb-4" />
        <h2 className="text-lg font-semibold">{t("dealNotFound")}</h2>
        <Button variant="outline" className="mt-4" onClick={() => router.push("/deals")}>
          <ArrowLeft className="h-4 w-4 mr-2" /> {t("backToDeals")}
        </Button>
      </div>
    )
  }

  const stageInfo = STAGES.find(s => s.key === deal.stage)
  const kind = stageKind(trackStages.find(s => s.name === deal.stage), deal.stage)
  const lostStage = trackStages.find(s => stageKind(s) === "lost")
  const summary = paymentSummary(invoices, now)
  // How long it stands where it stands: a number on the current stage, the dates under the cursor.
  const timing = stageTiming({ createdAt: deal.createdAt, stageChangedAt: deal.stageChangedAt, kind, now })
  // The steps of the stage the deal stands on — only while it is open.
  const stageSteps = kind === "open"
    ? stageStepStates(
        readStageSteps(pipelineStages.find(s => s.name === deal.stage)?.steps),
        {
          contactId: deal.contactId, companyId: deal.company?.id ?? null, valueAmount: deal.valueAmount,
          expectedClose: deal.expectedClose, customFields: (deal.customFields ?? {}) as Record<string, unknown>,
          quoteSent: deal.quoteSent,
        },
        readStepTicks(deal.stageStepTicks),
      )
    : []
  const stepFieldLabel = (field: string): string => {
    const own = ownStepField(field)
    if (own !== null) return ownFields.fields.find(f => f.fieldName === own)?.fieldLabel ?? own
    return tst(`field_${field}` as "field_contactId")
  }
  const tickStep = async (stepId: string, done: boolean) => {
    setStepBusy(stepId)
    setStepError("")
    try {
      const res = await fetch(`/api/v1/deals/${id}/stage-steps`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ stepId, done }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) { setStepError(tst("tickFailed")); return }
      setDeal(prev => (prev ? { ...prev, stageStepTicks: json.data.ticks } : prev))
    } catch { setStepError(tst("tickFailed")) }
    finally { setStepBusy(null) }
  }
  const fillStepField = (field: string) => {
    if (ownStepField(field) !== null) openSection("sale", "ownFields")
    else if (field === "contactId") openForm("contact:set")
    else if (field === "quoteSent") openSection("sale", "quotes")
    else setEditOpen(true)
  }
  const stageBadge = timing.closed
    ? (timing.daysInWork === 0 ? td("stageClosedSameDay") : td("stageClosedIn", { days: timing.daysInWork }))
    : (timing.daysOnStage === 0 ? td("stageToday") : td("stageDays", { days: timing.daysOnStage }))
  const stageSinceHint = timing.closed
    ? td(kind === "won" ? "stageHintWonIn" : "stageHintLostIn", { date: formatDate(timing.since, locale), days: timing.daysInWork })
    : td("stageHintSince", { date: formatDate(timing.since, locale), days: timing.daysOnStage, total: timing.daysInWork })
  const steps = buildNextSteps({
    deal: deal as unknown as Record<string, unknown> & { assignedTo?: string | null; contactId?: string | null },
    kind, invoices, nextStageRules: nextRules, completedTasks, quote: latestQuote, now,
  })
  const firstDebt = billedInvoices(invoices).find(invoice => invoice.balanceDue > 0)
  const nextTask = tasks.find(task => task.dueDate) ?? tasks[0]
  const lastOpenStage = [...splitStages(trackStages).track].reverse().find(s => stageKind(s) === "open")

  // Whom the deal can be reached through: its contact first, then the contacts given a role.
  const reachContacts: ReachContact[] = (() => {
    const map = new Map<string, ReachContact>()
    if (deal.contact) map.set(deal.contact.id, { id: deal.contact.id, fullName: deal.contact.fullName, position: deal.contact.position, phone: deal.contact.phone, email: deal.contact.email })
    deal.contactRoles?.forEach(cr => {
      if (cr.contact && !map.has(cr.contactId)) map.set(cr.contactId, { id: cr.contactId, fullName: cr.contact.fullName, position: cr.contact.position, phone: cr.contact.phone, email: cr.contact.email })
    })
    return Array.from(map.values())
  })()

  const payment = summary.byCurrency.length === 1 ? summary.byCurrency[0] : null
  const dueLabel = (iso: string) => {
    const days = daysUntil(iso, now)
    return days === 0 ? td("today") : days === 1 ? td("tomorrow") : dayMonth(iso, locale, now)
  }

  const sections: DealSection[] = [
    {
      id: "client",
      label: td("secClient"),
      icon: <Building2 />,
      summary: td("secClientSummary", { contact: deal.contact?.fullName || td("noContactShort"), team: deal.teamMembers?.length || 0 }),
      hint: td("secClientHint"),
      parts: [
        { id: "company", label: td("partCompany"), render: () => (
          <div className="space-y-4">
            {(deal.contact || deal.company) && <DealCustomerDetails contact={deal.contact} company={deal.company} orgId={orgId} bare />}
            <DealFacts
              empty={td("notSet")}
              facts={[
                { label: t("company"), value: deal.company?.name },
                { label: td("contact"), value: deal.contact?.fullName },
                { label: t("assignedTo"), value: deal.assignedToName ?? deal.assignedTo },
                { label: t("campaign"), value: deal.campaign?.name },
                { label: tc("created"), value: formatDate(deal.createdAt, locale) },
                { label: t("salesChannel"), value: deal.salesChannel },
              ].filter(fact => fact.label !== t("salesChannel") || isVisible("salesChannel"))}
              footer={canWrite && !deal.contact ? <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openForm("contact:set")}><Plus className="h-4 w-4" />{td("addContact")}</Button> : undefined}
            />
          </div>
        ) },
        { id: "team", label: td("partTeam"), count: (deal.teamMembers?.length || 0) + (deal.contactRoles?.length || 0), render: () => (
          <div className="space-y-5">
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{t("team")}</h3>
              <DealTeamSection dealId={id} orgId={orgId} members={deal.teamMembers || []} canWrite={canWrite} emptyHint={td("teamEmpty")} onChanged={fetchDeal} />
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{t("contactRoles")}</h3>
              <DealContactRolesSection dealId={id} orgId={orgId} companyId={deal.company?.id} roles={deal.contactRoles || []} canWrite={canWrite} emptyHint={td("rolesEmpty")} onChanged={fetchDeal} />
            </div>
          </div>
        ) },
        { id: "rivals", label: t("competitors"), count: competitors.length, render: () => (
          <DealCompetitorsSection dealId={id} orgId={orgId} competitors={competitors} canWrite={canWrite} emptyHint={td("rivalsEmpty")} onChanged={() => void fetchWork()} />
        ) },
      ],
    },
    {
      id: "sale",
      label: td("secSale"),
      icon: <Package />,
      summary: td("secSaleSummary", { items: lineCount, offers: quotesCount + offersCount }),
      hint: td("secSaleHint"),
      parts: [
        // Product lines — the deal's amount is their sum (src/lib/deals/line-items.ts).
        // Kept mounted: the page reads how many there are from it.
        { id: "items", label: tl("title"), count: lineCount, keepMounted: true, render: () => (
          <DealLineItems key={linesKey} dealId={id} orgId={orgId} onSaved={fetchDeal} onCountChange={setLineCount} />
        ) },
        ...(may("offers", "read") ? [{ id: "quotes", label: tdq("part"), count: quotesCount, render: () => (
          <DealQuotes
            dealId={id}
            dealName={deal.name}
            companyName={deal.company?.name}
            companyId={deal.company?.id}
            currency={deal.currency}
            orgId={orgId}
            canCreate={may("offers", "write")}
            onCountChange={setQuotesCount}
          />
        ) }] : []),
        // The old offers (`Offer`): the menu has none of them any more, so only a deal that has some shows them.
        ...(offersCount > 0 ? [{ id: "offers", label: tdq("oldOffers"), count: offersCount, render: () => (
          <OffersTab dealId={id} orgId={orgId} companyId={deal.company?.id} contactId={deal.contactId} contactEmail={deal.contact?.email} currency={deal.currency} valueAmount={deal.valueAmount} />
        ) }] : []),
        ...(may("contracts", "read") ? [{ id: "contracts", label: tcw("dealPart"), render: () => (
          <DealContracts dealId={id} canCreate={may("contracts", "write")} />
        ) }] : []),
        { id: "terms", label: td("partTerms"), render: () => (
          <DealFacts
            empty={td("notSet")}
            facts={[
              ...(isVisible("probability") ? [{ label: t("winProbability"), value: `${deal.probability}%` }] : []),
              { label: t("confidenceLevel"), value: `${deal.confidenceLevel ?? 50}%` },
              ...(isVisible("expectedClose") ? [{ label: t("expectedClose"), value: deal.expectedClose ? formatDate(deal.expectedClose, locale) : null }] : []),
              ...(isVisible("customerNeed") ? [{ label: t("customerNeed"), value: deal.customerNeed }] : []),
              ...(deal.lostReason ? [{ label: tc("lostReason"), value: deal.lostReason, wide: true }] : []),
              ...(isVisible("notes") ? [{ label: t("notes"), value: deal.notes, wide: true }] : []),
            ]}
            footer={canWrite ? <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditOpen(true)}><Pencil className="h-4 w-4" />{t("editDeal")}</Button> : undefined}
          />
        ) },
        // The organisation's own fields (src/lib/custom-fields/own-fields.ts). Without any, the part is
        // there only for the person who can add the first one.
        ...((ownFields.fields.length > 0 || ownFields.mayDefine) && isVisible("customFields") ? [{
          id: "ownFields", label: tof("title"), count: ownFields.fields.length, render: () => (
            <OwnFieldsPanel
              {...ownFields}
              values={deal.customFields}
              canWrite={canWrite}
              idPrefix="deal-own"
              onSaved={fetchDeal}
              save={async (patch) => readOwnFieldsSave(await fetch(`/api/v1/deals/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", ...headers },
                body: JSON.stringify({ customFields: patch }),
              }))}
            />
          ),
        }] : []),
        { id: "meddpicc", label: "MEDDPICC", render: () => (
          <DealMeddpicc dealId={id} orgId={orgId} initial={deal.meddpicc} onSaved={fetchDeal} />
        ) },
      ],
    },
    {
      id: "money",
      label: showProcurement ? td("secMoneyBuying") : td("secMoney"),
      icon: <Wallet />,
      // «To production» lives here, and nothing in the section's name says so: the summary does.
      summary: [showProcurement ? td("secMoneyBuyingSummary", { invoices: summary.count }) : td("secMoneySummary", { invoices: summary.count }), showProduction && tmfg("inSection")].filter(Boolean).join(" · "),
      hint: td("secMoneyHint"),
      parts: [
        ...(canSeeInvoices && orgId ? [{ id: "invoices", label: tc("invoicesTitle"), count: summary.count, render: () => <InvoicesTab key={moneyKey} dealId={id} orgId={orgId} /> }] : []),
        // Purchasing (docs/sales-procurement/README.md) — only with the module, mounted on open.
        ...(showProcurement ? [{ id: "procurement", label: tp("tab"), render: () => <DealProcurementTab dealId={id} dealName={deal.name} /> }] : []),
        ...(showProduction ? [{ id: "production", label: tmfg("tab"), render: () => <DealProductionTab dealId={id} /> }] : []),
        // Customer approvals — the journal of agreed changes (task 5.2).
        { id: "approvals", label: ta("tab"), render: () => <DealChangeApprovals dealId={id} canWrite={canWrite} /> },
      ],
    },
    {
      id: "history",
      label: td("secHistory"),
      icon: <History />,
      summary: td("secHistorySummary"),
      hint: td("secHistoryHint"),
      parts: [
        { id: "feed" as const, label: t("toolbarFeed") },
        { id: "stages" as const, label: td("partStages") },
        { id: "files" as const, label: tf("tab") },
      ].map(tab => ({
        ...tab,
        render: () => tab.id === "feed" ? (
          <div className="space-y-4">
            {/* The composer sends a letter to a contact; the timeline under it logs a note, a call, a meeting. */}
            <QuickActionBar
              dealId={id}
              orgId={orgId}
              contacts={(() => {
                const map = new Map<string, DealContact>()
                deal.contactRoles?.forEach(cr => {
                  if (cr.contact) map.set(cr.contactId, { id: cr.contactId, fullName: cr.contact.fullName, email: cr.contact.email, isPrimary: cr.isPrimary })
                })
                if (deal.contact && !map.has(deal.contact.id)) {
                  map.set(deal.contact.id, { id: deal.contact.id, fullName: deal.contact.fullName, email: deal.contact.email, isPrimary: true })
                }
                return Array.from(map.values())
              })()}
              onActivityAdded={() => setTimelineKey(k => k + 1)}
              labels={{
                email: tc("sendEmailAction"),
                send: tc("send"),
              }}
            />
            <div data-tour-id="deal-timeline">
              <ActivityTimeline key={timelineKey} dealId={id} orgId={orgId} />
            </div>
          </div>
        ) : tab.id === "stages" ? (
          <DealStageHistory dealId={id} orgId={orgId} createdAt={deal.createdAt} currentStage={deal.stage} stageLabels={stageLabels} />
        ) : (
          // Layout, PDF, photo of the customer order (docs/sales-procurement/README.md, task 4.1).
          <div className="space-y-4">
            <DealFiles dealId={id} canWrite={canWrite} />
            <CardSignatures dealId={id} />
          </div>
        ),
      })),
    },
  ]

  return (
    <MotionPage className="mx-auto max-w-[1280px] space-y-4 pb-12">
      {/* ── Header: what the deal is, and what can be done with it ── */}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
        <Hint text={t("backToDeals")}>
          <Button variant="outline" size="icon" onClick={() => router.push("/deals")} className="h-9 w-9 shrink-0" aria-label={t("backToDeals")}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Hint>
        <div className="min-w-0 flex-1 basis-[280px]">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="min-w-0 truncate text-xl font-bold tracking-tight">{deal.name}</h1>
            {deal.code && <DealCodeChip code={deal.code} />}
            <Badge data-crm-color-role="status" className="text-white text-[11px]" style={{ backgroundColor: stageInfo?.color }}>
              {stageInfo?.label ?? deal.stage}
            </Badge>
            {pipelineName && (
              <Hint text={t("pipelineCategory")}>
                <Badge variant="outline" className="gap-1 text-[11px]" tabIndex={0}>
                  <Layers3 className="h-3 w-3" />
                  {pipelineName}
                </Badge>
              </Hint>
            )}
            <TourReplayButton tourId="dealDetail" /><HelpButton slug="deal-detail" variant="label" className="shrink-0" />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
            {deal.company && <span className="inline-flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5" />{deal.company.name}</span>}
            {deal.contact && <span className="inline-flex items-center gap-1.5"><Contact className="h-3.5 w-3.5" />{deal.contact.fullName}</span>}
            {deal.campaign && <span className="hidden items-center gap-1.5 sm:inline-flex"><Megaphone className="h-3.5 w-3.5" />{deal.campaign.name}</span>}
            <span className="inline-flex items-center gap-1.5">
              <Tag className="h-3 w-3 shrink-0" />
              <TagsInput tags={deal.tags || []} onChange={saveTags} addTagLabel={t("addTag")} />
            </span>
          </div>
        </div>
        <div data-tour-id="deal-quick-actions" className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {/* The quote is what an open deal is for; it stood two presses below the fold (owner 2026-12-14). */}
          {kind === "open" && may("offers", "write") && (
            <Hint text={td("createQuoteHint")}>
              <Button size="sm" data-testid="deal-create-quote" className="h-9 gap-1.5 max-sm:w-full" onClick={() => setQuoteOpen(true)}>
                <FileText className="h-4 w-4" /> {td("createQuote")}
              </Button>
            </Hint>
          )}
          <RecordDiscussion record="deal" recordId={id} title={deal.name} className="max-sm:flex-1" />
          <Hint text={td("reachHint")}>
            <Button variant="outline" size="sm" className="h-9 gap-1.5 max-sm:flex-1" onClick={() => openInline(inline?.kind === "reach" ? null : { kind: "reach" })}>
              <Phone className="h-4 w-4" /> {td("reach")}
            </Button>
          </Hint>
          <Hint text={td("addRecordHint")}>
            <Button variant="outline" size="sm" className="h-9 gap-1.5" aria-label={td("addRecord")} onClick={() => openSection("history", "feed")}>
              <Plus className="h-4 w-4" /> <span className="hidden sm:inline">{td("addRecord")}</span>
            </Button>
          </Hint>
          <Hint text={td("aiHint")}>
            <Button variant="outline" size="sm" className="h-9 gap-1.5" aria-label="Da Vinci" onClick={() => setAiOpen(true)}>
              <Sparkles className="h-4 w-4 text-[hsl(var(--ai-from))]" /> <span className="hidden sm:inline">Da Vinci</span>
            </Button>
          </Hint>
          {canWrite && (
            <Hint text={td("editHint")}>
              <Button variant="outline" size="sm" onClick={() => setEditOpen(true)} className="h-9 gap-1.5" aria-label={t("editDeal")}>
                <Pencil className="h-4 w-4" /> <span className="hidden sm:inline">{t("editDeal")}</span>
              </Button>
            </Hint>
          )}
          {canWrite && (
            <Hint text={td("copyHintButton")}>
              <Button variant="outline" size="sm" data-testid="deal-copy-open" className="h-9 gap-1.5" aria-label={td("copyDeal")} onClick={() => openInline(inline?.kind === "copy" ? null : { kind: "copy" })}>
                <Copy className="h-4 w-4" /> <span className="hidden sm:inline">{td("copyDeal")}</span>
              </Button>
            </Hint>
          )}
          {may("deals", "delete") && (
            <Hint text={t("deleteDeal")}>
              <Button
                variant="outline" size="icon"
                className="h-9 w-9 text-red-600 hover:border-red-300 hover:text-red-700"
                aria-label={t("deleteDeal")}
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </Hint>
          )}
        </div>
      </div>

      <QuoteCreateDialog
        open={quoteOpen}
        onOpenChange={setQuoteOpen}
        initialCustomer={{ kind: "deal", id, label: deal.company?.name || deal.name, detail: deal.name, companyId: deal.company?.id ?? null }}
        initialCurrency={deal.currency}
        onCreated={quoteId => { setQuoteOpen(false); router.push(`/quotes/${quoteId}`) }}
      />

      {/* ── Stages: one thin track, «lost» apart ── */}
      <div data-tour-id="deal-stage-progress">
        <DealStageTrack
          stages={trackStages}
          current={deal.stage}
          currentBadge={stageBadge}
          busy={stageBusy || !canWrite}
          ariaLabel={td("stagesLabel")}
          hint={(stage, isCurrent) => isCurrent ? stageSinceHint : stageKind(stage) === "lost" ? td("stageHintLost") : td("stageHintMove", { stage: stage.label })}
          onPick={stage => void pickStage(stage)}
        />
      </div>

      {/* ── In place of a modal: why not yet, why lost, how to reach the customer ── */}
      <div ref={inlineRef} className={inline ? "scroll-mt-4" : "hidden"}>
        {inline?.kind === "guard" && <StageGuardNotice stage={inline.stage} messages={inline.messages} onClose={() => openInline(null)} />}
        {inline?.kind === "lost" && (
          <LostReasonForm
            competitors={competitors.map(c => c.name)}
            busy={stageBusy}
            error={stageError}
            onSubmit={reason => void moveStage(inline.stage, { lostReason: reason })}
            onCancel={() => openInline(null)}
          />
        )}
        {inline?.kind === "won" && (
          <div data-testid="deal-won-confirm" className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-xl border border-border bg-card px-4 py-3.5 shadow-[0_1px_3px_rgba(0,0,0,0.05)] sm:px-[18px]">
            <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400"><Check className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1 basis-[240px]">
              <p className="text-sm font-semibold">{td("wonAsk", { stage: stageLabels[inline.stage] || inline.stage })}</p>
              <p className="text-[13px] text-muted-foreground">{td("wonAskHint")}</p>
            </div>
            <Button size="sm" className="h-9" disabled={stageBusy} onClick={() => void moveStage(inline.stage)}>{stageBusy && <Loader2 className="h-4 w-4 animate-spin" />}{td("wonConfirm")}</Button>
            <Button size="sm" variant="ghost" className="h-9" disabled={stageBusy} onClick={() => openInline(null)}>{tc("cancel")}</Button>
          </div>
        )}
        {inline?.kind === "copy" && (
          <CopyDealPanel
            dealName={deal.name}
            busy={copyBusy}
            error={copyError}
            onCopy={() => void copyDeal()}
            onClose={() => openInline(null)}
          />
        )}
        {inline?.kind === "reach" && (
          <ReachPanel
            dealId={id}
            companyId={deal.company?.id}
            contacts={reachContacts}
            debt={firstDebt ? { number: firstDebt.invoiceNumber, amount: money(firstDebt.balanceDue, firstDebt.currency) } : null}
            canWrite={canWrite}
            onAddContact={() => openForm("contact:set")}
            onWriteEmail={() => { openInline(null); openSection("history", "feed") }}
            onClose={() => openInline(null)}
          />
        )}
      </div>

      {/* ── What the organisation wrote to do on this stage ── */}
      <StageStepsGuide
        stageLabel={stageLabels[deal.stage] || deal.stage}
        steps={stageSteps}
        canTick={canWrite}
        busyStepId={stepBusy}
        error={stepError}
        fieldLabel={stepFieldLabel}
        onTick={(stepId, done) => void tickStep(stepId, done)}
        onFill={fillStepField}
      />

      {/* ── Four numbers; each leads to where it is worked on. In a row where the page is wide enough —
             beside «Müzakirə» it is not, and they stand two by two instead of losing their ends. ── */}
      <div className="@container">
      <div data-tour-id="deal-kpi-chips" className="grid grid-cols-2 gap-3 @[900px]:grid-cols-4 @[900px]:gap-4">
        <DealKpiTile
          testId="deal-tile-amount"
          label={td("tileAmount")}
          icon={<Banknote />}
          value={isVisible("valueAmount") ? money(deal.valueAmount, deal.currency) : "—"}
          sub={isVisible("probability") ? td("tileAmountSub", { probability: deal.probability }) : td("tileAmountLines", { count: lineCount })}
          hint={td("tileAmountHint")}
          onClick={() => openSection("sale", "items")}
        />
        <DealKpiTile
          testId="deal-tile-payment"
          label={td("tilePayment")}
          icon={<Wallet />}
          muted={!canSeeInvoices || summary.count === 0}
          value={!canSeeInvoices ? "—" : summary.count === 0 ? td("noInvoices") : payment ? td("paidOf", { paid: payment.paid.toLocaleString("en-US", { maximumFractionDigits: 2 }), total: money(payment.total, payment.currency) }) : td("invoicesCount", { count: summary.count })}
          extra={payment ? <TileBar percent={payment.total > 0 ? (payment.paid / payment.total) * 100 : 0} /> : undefined}
          sub={!canSeeInvoices ? td("tileNoAccess")
            : summary.count === 0 ? <TileAction>{td("issueInvoice")}</TileAction>
              : !payment ? td("mixedCurrencies")
                : payment.due > 0 ? <span className="font-medium text-red-700 dark:text-red-400">{td("debt", { amount: money(payment.due, payment.currency) })}</span>
                  : <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400"><Check className="h-3.5 w-3.5" />{td("paidInFull")}</span>}
          hint={td("tilePaymentHint")}
          onClick={() => openSection("money", canSeeInvoices ? "invoices" : "approvals")}
        />
        <DealKpiTile
          testId="deal-tile-owner"
          label={t("assignedTo")}
          icon={<UserRound />}
          muted={!deal.assignedTo}
          value={deal.assignedTo ? (deal.assignedToName ?? deal.assignedTo) : td("notAssigned")}
          sub={deal.assignedTo ? td("ownerLeads") : canWrite ? <TileAction>{td("assign")}</TileAction> : ""}
          hint={td("tileOwnerHint")}
          onClick={() => { if (canWrite) openForm("owner:set") }}
        />
        <DealKpiTile
          testId="deal-tile-next"
          label={td("tileNext")}
          icon={<CalendarClock />}
          muted={!nextTask}
          value={nextTask ? (nextTask.dueDate ? dueLabel(nextTask.dueDate) : td("planNoDate")) : td("notPlanned")}
          sub={nextTask
            ? <span className={`truncate ${nextTask.dueDate && daysUntil(nextTask.dueDate, now) < 0 ? "font-medium text-red-700 dark:text-red-400" : ""}`}>{nextTask.title}</span>
            : may("tasks", "write") ? <TileAction>{td("plan")}</TileAction> : ""}
          hint={td("tileNextHint")}
          onClick={() => openForm("plan")}
        />
      </div>
      </div>

      {/* ── What to do now ── */}
      <div ref={todoRef} className="scroll-mt-4">
        <DealNextSteps
          dealId={id}
          orgId={orgId}
          currentUserId={sessionUser?.id}
          deal={{ assignedTo: deal.assignedTo, assignedToName: deal.assignedToName, contactId: deal.contactId, contact: deal.contact, companyId: deal.company?.id, expectedClose: deal.expectedClose }}
          kind={kind}
          stageLabel={stageLabels[deal.stage] || deal.stage}
          nextStageLabel={following?.label ?? null}
          lostReason={deal.lostReason}
          result={steps}
          tasks={tasks}
          canWrite={canWrite}
          canInvoice={may("invoices", "write")}
          canTask={may("tasks", "write")}
          form={form}
          onForm={openForm}
          onChanged={refresh}
          onMoveNext={() => { if (following) void pickStage(following) }}
          onReopen={() => { if (lastOpenStage) void moveStage(lastOpenStage.name) }}
          onOpenSection={openSection}
          onEditDeal={() => setEditOpen(true)}
        />
        {/* The plan of touches with the deal's contact: the step to do now, or «что сейчас с клиентом?» with
            the ready plans (mockup «План касаний в сделке», owner 2026-12-13). Part of «what to do now». */}
        <div className="mt-4 empty:hidden">
          <PersonSequenceCard
            mode="deal"
            dealId={id}
            canStart={canWrite}
            closed={kind !== "open"}
            onCloseDeal={lostStage && canWrite ? () => void pickStage(lostStage) : undefined}
            reloadToken={`${deal.stage}|${deal.contactId ?? ""}|${deal.assignedTo ?? ""}`}
          />
        </div>
      </div>

      {/* ── The details: closed until asked for ── */}
      <div ref={sectionsRef} data-tour-id="deal-sidebar" className="scroll-mt-4">
        <DealSections
          sections={sections}
          open={section}
          part={part}
          ariaLabel={td("sectionsLabel")}
          collapseLabel={td("collapse")}
          onOpen={setSection}
          onPart={(sectionId, partId) => setPart(all => ({ ...all, [sectionId]: partId }))}
        />
      </div>

      {/* ── Da Vinci: a panel, not a column ── */}
      <Sheet open={aiOpen} onOpenChange={setAiOpen}>
        <SheetContent side="right" closeLabel={tc("close")} className="w-full overflow-y-auto sm:max-w-[420px]">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-[hsl(var(--ai-from))]" />Da Vinci</SheetTitle>
            <SheetDescription>{td("aiPanelHint")}</SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-4">
            <AdvisorRecordWidget entityType="deal" entityId={id} orgId={orgId} />
            <div data-tour-id="deal-ai-prediction">
              <AiPredictionCard dealId={id} orgId={orgId} />
            </div>
            <div data-tour-id="deal-ai-suggestions">
              <AiSuggestions dealId={id} />
            </div>
            <NextBestOffers dealId={id} orgId={orgId} onAdded={() => { setLinesKey(k => k + 1); fetchDeal() }} />
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Modals ── */}
      <DealForm
        open={editOpen}
        onOpenChange={setEditOpen}
        onSaved={refresh}
        amountFromLines={lineCount > 0}
        initialData={{
          id: deal.id,
          name: deal.name,
          pipelineId: deal.pipelineId,
          companyId: deal.company?.id,
          company: deal.company,
          contactId: deal.contactId ?? deal.contact?.id,
          // The campaign too, or the window shows «no campaign» on a deal that has one.
          campaignId: (deal as { campaignId?: string | null }).campaignId ?? null,
          assignedTo: deal.assignedTo,
          assignedToName: deal.assignedToName,
          code: deal.code,
          nameNote: deal.nameNote,
          stage: deal.stage,
          valueAmount: deal.valueAmount,
          currency: deal.currency,
          probability: deal.probability,
          expectedClose: deal.expectedClose,
          notes: deal.notes,
          customFields: deal.customFields,
        }}
        orgId={orgId}
      />
      <DeleteConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onConfirm={handleDelete}
        title={t("deleteDeal")}
        itemName={deal.name}
      />
    </MotionPage>
  )
}
